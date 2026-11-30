import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { labelTexture, machineMaterials, textileTextures } from "./materials";

export const roll = { y: 1.45, z: -1.38, radius: .65, width: 3.75 };
export const guide = { y: .98, z: 1.65, radius: .23 };
export const scanLens = new THREE.Vector3(0, 2.986, .42);

export function buildMachine(scene: THREE.Scene) {
  const machine = new THREE.Group();
  scene.add(machine);
  const { steel, satin, dark, paint, rubber, brass, light } = machineMaterials();

  function box(parent: THREE.Object3D, x: number, y: number, z: number, w: number, h: number, d: number, material: THREE.Material, bevel = .025) {
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, bevel), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  function cylinder(parent: THREE.Object3D, x: number, y: number, z: number, radius: number, length: number, material: THREE.Material, segments = 32) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, segments), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  function axle(parent: THREE.Object3D, x: number, y: number, z: number, radius: number, length: number, material: THREE.Material, segments?: number) {
    const mesh = cylinder(parent, x, y, z, radius, length, material, segments);
    mesh.rotation.z = -Math.PI / 2;
    return mesh;
  }

  const boltGeometry = new THREE.CylinderGeometry(.042, .047, .028, 6);
  function bolt(x: number, y: number, z: number, normal: "x" | "y" | "z") {
    const mesh = new THREE.Mesh(boltGeometry, satin);
    mesh.position.set(x, y, z);
    if (normal === "x") mesh.rotation.z = Math.PI / 2;
    if (normal === "z") mesh.rotation.x = Math.PI / 2;
    machine.add(mesh);
  }

  box(machine, 0, .96, -.19, 4.38, .22, 3.25, steel);
  box(machine, 0, 1.087, .02, 4.23, .069, 2.85, dark);
  box(machine, 0, .76, 1.71, 4.4, .13, .13, satin);
  for (const x of [-2.06, 2.06]) {
    box(machine, x, .54, .04, .15, .16, 3.71, dark);
    box(machine, x, 1.13, .35, .12, .075, 2.92, satin);
    box(machine, x, 1.35, roll.z, .21, .71, .61, steel, .06);
    axle(machine, x, roll.y, roll.z, .294, .29, dark);
    axle(machine, x * 1.07, roll.y, roll.z, .238, .14, satin);
    axle(machine, x * 1.117, roll.y, roll.z, .102, .11, dark);
    for (const z of [-1.63, 1.67]) {
      box(machine, x, .44, z, .18, .86, .23, steel);
      box(machine, x, .04, z, .33, .075, .39, rubber);
      box(machine, x, .78, z, .32, .28, .35, dark);
      bolt(x + Math.sign(x) * .172, .81, z, "x");
    }
    bolt(x, 1.162, 1.64, "y");
    bolt(x, 1.162, .98, "y");
    bolt(x, 1.162, -.45, "y");
  }
  for (const z of [-1.63, 1.67]) box(machine, 0, .49, z, 4.1, .12, .12, steel);

  const rollGroup = new THREE.Group();
  rollGroup.position.set(0, roll.y, roll.z);
  machine.add(rollGroup);
  const woven = textileTextures();
  for (const texture of [woven.color, woven.bump]) texture.repeat.set(6.4, 7);
  const textile = new THREE.MeshStandardMaterial({
    map: woven.color, bumpMap: woven.bump, bumpScale: .021, roughness: .92,
  });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(roll.radius, roll.radius, roll.width, 64, 1, true), textile);
  body.rotation.z = Math.PI / 2;
  rollGroup.add(body);

  for (const side of [-1, 1]) {
    const layers = ["#1b5051", "#406764", "#799388", "#68796a", "#a99976"].map(color =>
      new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: .98 }));
    const layerCount = 44;
    const positions = new Map<THREE.Material, number[]>();
    for (let layer = 0; layer < layerCount; layer++) {
      const radius = THREE.MathUtils.lerp(.236, .65, layer / layerCount);
      const material = layers[(layer * 23 ^ layer >> 1) % layers.length];
      const vertices = positions.get(material) ?? [];
      const tilt = Math.sin(layer * 3) * .003;
      for (let segment = 0; segment < 64; segment++) {
        const a = segment / 64 * Math.PI * 2;
        const b = (segment + 1) / 64 * Math.PI * 2;
        const point = (angle: number, r: number) => [
          side * (roll.width / 2 + .004), Math.cos(angle) * r + tilt, Math.sin(angle) * r,
        ];
        vertices.push(...point(a, radius), ...point(b, radius), ...point(a, radius + .011),
          ...point(b, radius), ...point(b, radius + .011), ...point(a, radius + .011));
      }
      positions.set(material, vertices);
    }
    for (const [material, vertices] of positions) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
      geometry.computeVertexNormals();
      rollGroup.add(new THREE.Mesh(geometry, material));
    }
    const lip = new THREE.Mesh(new THREE.TorusGeometry(.208, .026, 8, 36), brass);
    lip.position.x = side * (roll.width / 2 + .018);
    lip.rotation.y = Math.PI / 2;
    rollGroup.add(lip);
    axle(rollGroup, side * 1.65, 0, 0, .21, .37, dark);
    axle(rollGroup, side * 1.97, 0, 0, .085, .39, satin);
  }

  const rollers = [guide, { y: 1.21, z: -.06, radius: .18 }].map(spec => {
    const group = new THREE.Group();
    group.position.set(0, spec.y, spec.z);
    machine.add(group);
    axle(group, 0, 0, 0, spec.radius, 4.26, satin, 48);
    for (const side of [-1, 1]) {
      axle(group, side * 2.07, 0, 0, spec.radius * 1.05, .11, dark);
      box(group, side * 2.075, spec.radius, 0, .085, .009, .028, brass, .002);
      axle(machine, side * 2.2, spec.y, spec.z, .064, .18, satin);
    }
    return { group, radius: spec.radius };
  });

  // Cantilevered camera head, anchored to the far side of the frame.
  const cameraZ = scanLens.z;
  box(machine, 2.2, 2.075, cameraZ, .24, 2.49, .27, steel);
  box(machine, 2.2, 3.39, cameraZ, .34, .32, .37, dark);
  box(machine, 1.02, 3.44, cameraZ, 2.62, .19, .21, steel, .038);
  box(machine, 1.02, 3.494, cameraZ + .105, 2.63, .035, .021, satin, .008);
  box(machine, 0, 3.38, cameraZ, 1.15, .43, .69, paint, .07);
  box(machine, 0, 3.585, cameraZ, 1.09, .043, .63, steel, .018);
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(.88, .32),
    new THREE.MeshBasicMaterial({ map: labelTexture("brand") }));
  badge.position.set(-.05, 3.38, cameraZ + .347);
  machine.add(badge);
  cylinder(machine, 0, 3.12, cameraZ, .252, .095, dark, 48);
  cylinder(machine, 0, 3.049, cameraZ, .208, .065, satin, 48);
  cylinder(machine, 0, 3.01, cameraZ, .166, .023, dark, 48);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.176, .017, 10, 48), light);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, 2.995, cameraZ);
  machine.add(ring);
  const lens = new THREE.MeshStandardMaterial({ color: "#0e5d68", metalness: .45, roughness: .15, emissive: "#128683", emissiveIntensity: .42 });
  cylinder(machine, 0, 2.993, cameraZ, .143, .016, lens, 48);
  bolt(-.48, 3.49, cameraZ + .347, "z");
  bolt(.49, 3.49, cameraZ + .347, "z");
  const indicator = new THREE.Mesh(new THREE.SphereGeometry(.026, 12, 8), light);
  indicator.position.set(.48, 3.29, cameraZ + .346);
  machine.add(indicator);

  function cable(points: THREE.Vector3[], color: THREE.Material, radius: number) {
    const curve = new THREE.CatmullRomCurve3(points);
    machine.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, radius, 7, false), color));
  }
  cable([
    new THREE.Vector3(-.48, 3.56, cameraZ - .13), new THREE.Vector3(-.55, 3.81, cameraZ - .14),
    new THREE.Vector3(-.21, 3.83, cameraZ - .22), new THREE.Vector3(1.8, 3.57, cameraZ - .22),
    new THREE.Vector3(2.2, 3.48, cameraZ - .18), new THREE.Vector3(2.2, 2.47, cameraZ - .18),
  ], rubber, .033);

  const tag = new THREE.Group();
  tag.position.set(-2.29, 1.16, -.98);
  tag.rotation.set(-.13, -.43, -.11);
  machine.add(tag);
  box(tag, 0, -.13, 0, .40, .50, .026, brass, .012);
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(.381, .48),
    new THREE.MeshBasicMaterial({ map: labelTexture("tag") }));
  paper.position.set(0, -.13, .018);
  tag.add(paper);
  cable([
    new THREE.Vector3(-2.28, 1.46, -1.39), new THREE.Vector3(-2.36, 1.39, -1.36),
    new THREE.Vector3(-2.38, 1.24, -1.19), new THREE.Vector3(-2.31, 1.26, -.974),
  ], brass, .015);

  return { rollGroup, rollers };
}
