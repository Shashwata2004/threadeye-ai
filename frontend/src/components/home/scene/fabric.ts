import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { guide, roll, scanLens } from "./machine";
import { textileTextures } from "./materials";
import { fabricSpeed, inspectionCycleSeconds } from "./timeline";

const tau = Math.PI * 2;
const scanStart = .45;
const scanEnd = .8;
const scanHalfWidth = 1.56;

export function buildFabric(scene: THREE.Scene) {
  // The web leaves the top of the feed roll, passes the guide and wraps the front roller.
  const path = new THREE.CatmullRomCurve3([
    [roll.y + roll.radius, roll.z], [2.065, -1.12], [1.86, -.77],
    [1.43, -.07], [1.265, .32], [1.224, .79], [1.218, guide.z - .18],
    [1.214, guide.z], [1.144, guide.z + .165], [.985, guide.z + .235],
    [.786, guide.z + .25], [.68, guide.z + .26],
  ].map(([y, z]) => new THREE.Vector3(0, y, z)));
  const length = path.getLength();
  // Repeat the sample defects after a full story cycle. Every wrap is beyond
  // the visible fabric. The weave and rollers use the full accumulated travel.
  const sampleSpacing = fabricSpeed * inspectionCycleSeconds / length;
  const point = (along: number, x: number, lift = 0) => {
    const value = path.getPointAt(along);
    value.x = x;
    value.y += lift;
    return value;
  };

  function ribbon(start: number, end: number, left: number, right: number, lift: number, segments = 48) {
    const positions: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    for (let index = 0; index <= segments; index++) {
      const t = THREE.MathUtils.lerp(start, end, index / segments);
      const p = point(t, left, lift);
      positions.push(left, p.y, p.z, right, p.y, p.z);
      uv.push(0, t, 1, t);
      if (index < segments) {
        const a = index * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  const textures = textileTextures();
  const textureFrequency = 1.8;
  for (const texture of [textures.color, textures.bump]) texture.repeat.set(5.5, length * textureFrequency);
  const cloth = new THREE.Mesh(ribbon(0, 1, -roll.width / 2, roll.width / 2, 0), new THREE.MeshStandardMaterial({
    map: textures.color, bumpMap: textures.bump, bumpScale: .012, roughness: .95, side: THREE.DoubleSide,
  }));
  cloth.receiveShadow = true;
  cloth.castShadow = true;
  scene.add(cloth);

  const selvage = new THREE.MeshStandardMaterial({ color: "#669a8c", roughness: 1, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const edge = side * 1.81;
    scene.add(new THREE.Mesh(ribbon(0, 1, edge - .012, edge + .012, .003), selvage));
  }

  const scanColor = new THREE.Color("#48e9d9");
  const tint = new THREE.MeshBasicMaterial({ color: scanColor, side: THREE.DoubleSide, transparent: true, opacity: .09, depthWrite: false });
  const scanSurface = new THREE.Mesh(ribbon(scanStart, scanEnd, -scanHalfWidth, scanHalfWidth, .008, 16), tint);
  scanSurface.renderOrder = 1;
  scene.add(scanSurface);

  const grid = new THREE.LineBasicMaterial({ color: "#59dace", transparent: true, opacity: .26, depthWrite: false });
  const outline = new THREE.LineBasicMaterial({ color: "#9bfff0", transparent: true, opacity: .76, depthWrite: false });
  function line(vertices: THREE.Vector3[], material: THREE.LineBasicMaterial) {
    const item = new THREE.Line(new THREE.BufferGeometry().setFromPoints(vertices), material);
    item.renderOrder = 2;
    scene.add(item);
  }
  for (const x of [-scanHalfWidth, -.78, 0, .78, scanHalfWidth]) {
    const vertices = Array.from({ length: 17 }, (_, i) => point(THREE.MathUtils.lerp(scanStart, scanEnd, i / 16), x, .015));
    line(vertices, Math.abs(x) === scanHalfWidth ? outline : grid);
  }
  for (let i = 0; i <= 5; i++) {
    const t = THREE.MathUtils.lerp(scanStart, scanEnd, i / 5);
    line([point(t, -scanHalfWidth, .015), point(t, scanHalfWidth, .015)], i === 0 || i === 5 ? outline : grid);
  }

  const corners = [
    point(scanStart, -scanHalfWidth, .019), point(scanStart, scanHalfWidth, .019),
    point(scanEnd, scanHalfWidth, .019), point(scanEnd, -scanHalfWidth, .019),
  ];
  const positions: number[] = [];
  const strength: number[] = [];
  for (let i = 0; i < corners.length; i++) {
    const next = (i + 1) % corners.length;
    positions.push(...scanLens, ...corners[i], ...corners[next]);
    strength.push(.24, .036, .036);
  }
  const beamGeometry = new THREE.BufferGeometry();
  beamGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  beamGeometry.setAttribute("strength", new THREE.Float32BufferAttribute(strength, 1));
  const beam = new THREE.Mesh(beamGeometry, new THREE.ShaderMaterial({
    uniforms: { beamColor: { value: scanColor }, emphasis: { value: 0 } },
    vertexShader: [
      "attribute float strength;", "varying float intensity;",
      "void main() { intensity = strength; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    ].join("\n"),
    fragmentShader: [
      "uniform vec3 beamColor;", "uniform float emphasis;", "varying float intensity;",
      "void main() { gl_FragColor = vec4(beamColor, intensity * (.76 + .61 * emphasis));",
      "#include <colorspace_fragment>", "}",
    ].join("\n"),
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
  }));
  beam.renderOrder = 4;
  scene.add(beam);

  const ray = new THREE.Mesh(new THREE.PlaneGeometry(scanHalfWidth * 2, .025), new THREE.MeshBasicMaterial({
    color: "#bbfff5", transparent: true, opacity: .59, side: THREE.DoubleSide, depthWrite: false,
  }));
  ray.rotation.x = -Math.PI / 2;
  ray.renderOrder = 3;
  const rayGroup = new THREE.Group();
  rayGroup.add(ray);
  scene.add(rayGroup);

  const defects = [
    { x: -.82, start: .51, width: .44, type: "snag" },
    { x: .81, start: .72, width: .39, type: "hole" },
    { x: .25, start: .32, width: .44, type: "snag", storyFinding: true },
  ].map((spec, i) => {
    const group = new THREE.Group();
    const mark = new THREE.Group();
    scene.add(group);
    group.add(mark);
    const border = new THREE.MeshBasicMaterial({
      color: i === 2 ? "#f7ac30" : "#e24932", toneMapped: false, depthWrite: false, side: THREE.DoubleSide,
    });
    function flat(w: number, h: number, x: number, z: number, material: THREE.Material) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(x, .01, z);
      strip.renderOrder = 5;
      mark.add(strip);
    }
    const boxDepth = .28;
    for (const side of [-1, 1]) {
      flat(spec.width + .012, .014, 0, side * boxDepth / 2, border);
      flat(.014, boxDepth, side * spec.width / 2, 0, border);
    }
    if (spec.type === "hole") {
      const geometry = new THREE.CircleGeometry(.112, 17);
      const p = geometry.getAttribute("position");
      for (let v = 1; v < p.count; v++) {
        const offset = 1 + Math.sin(v * 11) * .17;
        p.setXY(v, p.getX(v) * offset, p.getY(v) * offset * .65);
      }
      const hole = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: "#0a2931", side: THREE.DoubleSide }));
      hole.rotation.x = -Math.PI / 2;
      group.add(hole);
    }
    const strands = new THREE.MeshStandardMaterial({ color: spec.type === "hole" ? "#a4b797" : "#e9bc9a", roughness: .95 });
    const fibres: THREE.BufferGeometry[] = [];
    for (let strand = 0; strand < (spec.type === "hole" ? 9 : 16); strand++) {
      const angle = strand * 2.4;
      const radius = .076 + Math.sin(strand * 6) * .03;
      const patch = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(angle) * radius, .001, Math.sin(angle) * radius * .64),
        new THREE.Vector3(Math.cos(angle + .6) * radius * .42, .021 + .017 * Math.sin(strand) ** 2, Math.sin(angle + .6) * radius),
        new THREE.Vector3(Math.cos(angle + 2.7) * radius * 1.37, .004, Math.sin(angle + 1.1) * radius * .6),
      ]);
      fibres.push(new THREE.TubeGeometry(patch, 7, .0037, 4, false));
    }
    group.add(new THREE.Mesh(mergeGeometries(fibres), strands));
    for (const fibre of fibres) fibre.dispose();
    return { ...spec, group, mark };
  });

  function place(group: THREE.Group, along: number, x: number, lift: number) {
    group.position.copy(point(along, x, lift));
    const tangent = path.getTangentAt(along);
    group.rotation.x = -Math.atan2(tangent.y, tangent.z);
  }

  return (distance: number, elapsed: number, scanEmphasis: number, highlightDefect: boolean) => {
    for (const texture of [textures.color, textures.bump]) {
      texture.offset.y = -(distance * textureFrequency % 1);
    }
    const scan = (Math.sin(elapsed * tau / 2.8 - 1.1) + 1) / 2;
    tint.opacity = .09 + .10 * scanEmphasis;
    grid.opacity = .26 + .22 * scanEmphasis;
    beam.material.uniforms.emphasis.value = scanEmphasis;
    place(rayGroup, THREE.MathUtils.lerp(scanStart + .006, scanEnd - .006, scan), 0, .02);
    for (const { x, start, group, mark, storyFinding } of defects) {
      const along = (start + distance / length) % sampleSpacing;
      group.visible = along > .045 && along < .955;
      if (group.visible) {
        place(group, along, x, .013);
        const flagged = highlightDefect && storyFinding && along > scanStart + .045;
        mark.visible = flagged || (along > scanStart + .045 && along < scanEnd - .015);
        mark.scale.set(flagged ? 1.12 : 1, 1, flagged ? 1.12 : 1);
      }
    }
  };
}
