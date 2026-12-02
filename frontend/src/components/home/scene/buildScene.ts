import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Theme } from "@/components/ThemeToggle";
import { buildFabric } from "./fabric";
import { buildMachine, roll, scanLens } from "./machine";
import { contactTexture, wallTexture } from "./materials";
import { fabricSpeed, type InspectionPhase } from "./timeline";

function disposeScene(scene: THREE.Scene) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  scene.traverse(object => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
      geometries.add(object.geometry);
      for (const material of [object.material].flat()) materials.add(material);
    }
    if (object instanceof THREE.DirectionalLight || object instanceof THREE.SpotLight) object.shadow.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
  for (const geometry of geometries) geometry.dispose();
  scene.clear();
}

function buildWorkshop(scene: THREE.Scene) {
  const floorMaterial = new THREE.MeshStandardMaterial({ color: "#b4aa98", roughness: .94 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const contact = new THREE.Mesh(new THREE.PlaneGeometry(7.1, 5.7), new THREE.MeshBasicMaterial({
    map: contactTexture(), transparent: true, depthWrite: false, opacity: .68,
  }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = .005;
  scene.add(contact);

  const rear = new THREE.Group();
  // The rear wall and two rows of fixtures give the bay depth behind the machine.
  rear.position.set(0, 0, -7.6);
  scene.add(rear);
  const wall = new THREE.MeshBasicMaterial({ color: "#c5b9a4", map: wallTexture() });
  const trim = new THREE.MeshBasicMaterial({ color: "#969b90" });
  const window = new THREE.MeshBasicMaterial({ color: "#e9ddca" });
  const lamp = new THREE.MeshBasicMaterial({ color: "#fff1d8" });
  const spools = ["#b2a08b", "#9a9c8b", "#9aada8"].map(color =>
    new THREE.MeshBasicMaterial({ color }));
  const geometryByMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  function collect(geometry: THREE.BufferGeometry, material: THREE.Material) {
    const batch = geometryByMaterial.get(material) ?? [];
    batch.push(geometry);
    geometryByMaterial.set(material, batch);
  }
  function beam(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) {
    collect(new THREE.BoxGeometry(w, h, d).translate(x, y, z), material);
  }
  beam(30, 7.8, .15, 0, 3.9, 0, wall);
  beam(28, .78, .12, 0, .46, .095, trim);
  beam(28, .17, .31, 0, 4.78, .22, trim);
  for (const x of [-10, -5, 0, 5, 10]) {
    beam(.23, 6.9, .53, x - 2.38, 3.44, .2, trim);
    beam(4.3, 1.25, .035, x, 4.04, .10, window);
    beam(4.3, .09, .065, x, 3.42, .13, trim);
    for (const z of [1.4, 5.1]) {
      beam(4.1, .15, .29, x, 4.68, z, trim);
      beam(1.7, .045, .38, x + .7, 4.58, z, lamp);
    }
  }
  for (const y of [.78, 1.63, 2.48]) {
    beam(5.7, .085, .9, 2.7, y - .30, 1.15, trim);
    for (const [index, x] of [.25, 1.22, 2.19, 3.16, 4.13, 5.1].entries()) {
      const spool = new THREE.CylinderGeometry(.28, .28, .78, 16);
      spool.rotateX(Math.PI / 2 + (index % 2) * .12).translate(x, y, 1.12);
      collect(spool, spools[index % spools.length]);
      const core = new THREE.CircleGeometry(.11, 12);
      core.translate(x, y, 1.52);
      collect(core, trim);
    }
  }
  for (const x of [-.16, 2.7, 5.57]) beam(.10, 2.75, .88, x, 1.375, 1.14, trim);
  for (const [material, batch] of geometryByMaterial) {
    const geometry = mergeGeometries(batch);
    for (const part of batch) part.dispose();
    rear.add(new THREE.Mesh(geometry, material));
  }

  return { floorMaterial, wall, trim, window, lamp, spools };
}

export function buildScene(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const fog = new THREE.Fog("#d6cabb", 9.5, 19.3);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(31, 7 / 4, .15, 120);
  camera.position.set(-5.35, 3.93, 8.1);
  camera.lookAt(-.04, 1.56, .04);

  let reflections: THREE.WebGLRenderTarget | undefined;
  function dispose() {
    disposeScene(scene);
    reflections?.dispose();
  }

  try {
    const room = new RoomEnvironment();
    const generator = new THREE.PMREMGenerator(renderer);
    try {
      reflections = generator.fromScene(room, .05, .1, 40);
      scene.environment = reflections.texture;
      scene.environmentIntensity = .68;
    } finally {
      room.dispose();
      generator.dispose();
    }

    const workshop = buildWorkshop(scene);
    const hemi = new THREE.HemisphereLight("#edf4ee", "#a89985", 1.38);
    const key = new THREE.DirectionalLight("#fff1dd", 2.95);
    key.position.set(-5, 8, 5.4);
    key.shadow.radius = 2.5;
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: .5, far: 15 });
    key.shadow.normalBias = .021;
    key.shadow.bias = -.00015;
    const rim = new THREE.DirectionalLight("#d5eeff", 1.45);
    rim.position.set(2, 5, -4);
    const lamp = new THREE.SpotLight("#63ffef", 4.5, 4, Math.PI / 4.3, .76, 2);
    lamp.position.copy(scanLens);
    lamp.target.position.set(0, 1.25, .59);
    scene.add(hemi, key, rim, lamp, lamp.target);

    const { rollGroup, rollers } = buildMachine(scene);
    const machine = rollGroup.parent;
    machine?.traverse(item => {
      if (item instanceof THREE.Mesh && item.material instanceof THREE.MeshStandardMaterial) {
        item.castShadow = true;
        item.receiveShadow = true;
      }
    });
    const advanceFabric = buildFabric(scene);

    return {
      scene, camera, dispose,
      setTheme(theme: Theme) {
        const dark = theme === "dark";
        scene.background = new THREE.Color(dark ? "#223847" : "#d9ceba");
        fog.color.copy(scene.background);
        workshop.floorMaterial.color.set(dark ? "#293f4b" : "#bdb09b");
        workshop.wall.color.set(dark ? "#435b64" : "#dccdb9");
        workshop.trim.color.set(dark ? "#395460" : "#aea99b");
        workshop.window.color.set(dark ? "#57727c" : "#ede3c9");
        workshop.lamp.color.set(dark ? "#9aaeb0" : "#fff1d8");
        const spoolColors = dark ? ["#4f5556", "#3f5760", "#43646c"] : ["#b2a08b", "#9a9c8b", "#8fa8a2"];
        workshop.spools.forEach((material, index) => material.color.set(spoolColors[index]));
        key.intensity = dark ? 2.0 : 2.95;
        hemi.intensity = dark ? 1.04 : 1.38;
        rim.intensity = dark ? 2.2 : 1.45;
      },
      animate(elapsed: number, phase: InspectionPhase, timeInPhase: number) {
        const distance = elapsed * fabricSpeed;
        const scan = phase === "scan"
          ? THREE.MathUtils.smoothstep(timeInPhase, 0, .25) * (1 - THREE.MathUtils.smoothstep(timeInPhase, 1.75, 2))
          : 0;
        lamp.intensity = 4.5 + 3.1 * scan;
        rollGroup.rotation.x = distance / roll.radius;
        for (const { group, radius } of rollers) group.rotation.x = distance / radius;
        advanceFabric(distance, elapsed, scan, phase === "defect");
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
