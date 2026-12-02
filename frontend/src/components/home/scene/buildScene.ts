import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Theme } from "@/components/ThemeToggle";
import { buildFabric } from "./fabric";
import { buildMachine, roll, scanLens } from "./machine";
import { contactTexture } from "./materials";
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
    map: contactTexture(), transparent: true, depthWrite: false, opacity: .58,
  }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = .005;
  scene.add(contact);

  const rear = new THREE.Group();
  // A muted workshop behind the equipment gives it scale and keeps the product in focus.
  rear.position.set(.4, 0, -6.3);
  scene.add(rear);
  const wall = new THREE.MeshBasicMaterial({ color: "#c7bead" });
  const frame = new THREE.MeshBasicMaterial({ color: "#a5aeab" });
  const window = new THREE.MeshBasicMaterial({ color: "#eee6ce" });
  const spools = new THREE.MeshBasicMaterial({ color: "#b4af9e" });
  function beam(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) {
    const item = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    item.position.set(x, y, z);
    rear.add(item);
  }
  beam(32, 8, .12, 0, 4, 0, wall);
  beam(30, .16, .23, 0, 4.53, .15, frame);
  beam(30, .085, .21, 0, 1.57, .15, frame);
  for (const x of [-8, -4.8, -1.6, 1.6, 4.8, 8]) {
    beam(.11, 5.2, .18, x + 1.56, 2.61, .16, frame);
    beam(2.64, 2.05, .03, x, 3.28, .126, window);
    beam(2.69, .036, .035, x, 3.28, .151, frame);
    beam(.036, 2.06, .035, x, 3.28, .151, frame);
  }
  for (const y of [.76, 1.49]) {
    beam(4.8, .09, .7, 4.7, y - .31, .95, frame);
    for (const x of [3.1, 4.13, 5.16, 6.19]) {
      const spool = new THREE.Mesh(new THREE.CylinderGeometry(.28, .28, .55, 24), spools);
      spool.rotation.x = Math.PI / 2;
      spool.position.set(x, y, 1);
      rear.add(spool);
    }
  }

  return { floorMaterial, wall, frame, window, spools };
}

export function buildScene(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const fog = new THREE.Fog("#d6cabb", 10.2, 17.4);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(31, 7 / 4, .15, 120);
  camera.position.set(-5.26, 4.1, 8.1);
  camera.lookAt(-.11, 1.53, .04);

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
    const hemi = new THREE.HemisphereLight("#edf3ec", "#9e8771", 1.25);
    const key = new THREE.DirectionalLight("#fff2de", 3.25);
    key.position.set(-3.4, 7, 3.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: .5, far: 15 });
    key.shadow.normalBias = .021;
    key.shadow.bias = -.00015;
    const rim = new THREE.DirectionalLight("#d5eeff", 1.45);
    rim.position.set(2, 5, -4);
    const lamp = new THREE.SpotLight("#64fff1", 3.6, 4, Math.PI / 4.3, .68, 2);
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
        workshop.wall.color.set(dark ? "#253b47" : "#c4b9a6");
        workshop.frame.color.set(dark ? "#395460" : "#a2a9a1");
        workshop.window.color.set(dark ? "#57727c" : "#ede3c9");
        workshop.spools.color.set(dark ? "#3b5460" : "#a7a99a");
        key.intensity = dark ? 2.2 : 3.25;
        hemi.intensity = dark ? .85 : 1.25;
        rim.intensity = dark ? 2.2 : 1.45;
      },
      animate(elapsed: number, phase: InspectionPhase, timeInPhase: number) {
        const distance = elapsed * fabricSpeed;
        const scan = phase === "scan"
          ? THREE.MathUtils.smoothstep(timeInPhase, 0, .25) * (1 - THREE.MathUtils.smoothstep(timeInPhase, 1.75, 2))
          : 0;
        lamp.intensity = 3.6 + 2.3 * scan;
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
