import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { labelTexture, machineMaterials, rollLayersTexture, textileTextures } from "./materials";

export const roll = { y: 1.45, z: -1.38, radius: .65, width: 3.75 };
export const guide = { y: .98, z: 1.65, radius: .23 };
export const scanLens = new THREE.Vector3(0, 2.986, .42);

export function buildMachine(scene: THREE.Scene) {
  const machine = new THREE.Group();
  scene.add(machine);
  const { steel, satin, dark, paint, rubber, brass, card, light } = machineMaterials();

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

  box(machine, 0, .96, -.19, 4.38, .20, 3.25, steel, .015);
  box(machine, 0, .91, 1.464, 4.12, .055, .027, dark, .007);
  box(machine, 0, 1.087, .02, 4.23, .069, 2.85, dark);
  box(machine, 0, .76, 1.71, 4.4, .13, .13, satin);
  for (const x of [-2.06, 2.06]) {
    box(machine, x, .54, .04, .15, .16, 3.71, dark);
    box(machine, x, 1.13, .35, .12, .075, 2.92, satin);
    box(machine, x, 1.35, roll.z, .21, .71, .61, steel, .06);
    axle(machine, x, roll.y, roll.z, .294, .29, dark);
    axle(machine, x * 1.07, roll.y, roll.z, .238, .14, satin);
    axle(machine, x * 1.107, roll.y, roll.z, .175, .027, dark, 24);
    axle(machine, x * 1.117, roll.y, roll.z, .102, .11, steel, 24);
    for (const angle of [Math.PI / 3, Math.PI, Math.PI * 5 / 3]) {
      bolt(x * 1.11, roll.y + Math.cos(angle) * .195, roll.z + Math.sin(angle) * .195, "x");
    }
    for (const z of [-1.63, 1.67]) {
      box(machine, x, .44, z, .18, .86, .23, steel);
      box(machine, x, .055, z, .36, .042, .41, dark, .008);
      box(machine, x, .021, z, .31, .04, .36, rubber, .012);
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
  for (const texture of [woven.color, woven.bump]) texture.repeat.set(5.5, 6);
  const textile = new THREE.MeshStandardMaterial({
    map: woven.color, bumpMap: woven.bump, bumpScale: .012, roughness: .92,
  });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(roll.radius, roll.radius, roll.width, 64, 1, true), textile);
  body.rotation.z = Math.PI / 2;
  rollGroup.add(body);

  const layers = new THREE.MeshStandardMaterial({ map: rollLayersTexture(), roughness: .97 });
  const layersGeometry = new THREE.RingGeometry(.215, roll.radius, 56);
  for (const side of [-1, 1]) {
    const edge = new THREE.Mesh(layersGeometry, layers);
    edge.position.x = side * (roll.width / 2 + .004);
    edge.rotation.y = side * Math.PI / 2;
    rollGroup.add(edge);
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
    axle(group, 0, 0, 0, spec.radius, 4.26, spec === guide ? satin : rubber, 48);
    for (const side of [-1, 1]) {
      axle(group, side * 2.07, 0, 0, spec.radius * 1.05, .11, dark);
      box(group, side * 2.075, spec.radius, 0, .085, .009, .028, brass, .002);
      box(machine, side * 2.16, spec.y - .08, spec.z, .22, .29, .34, dark, .04);
      axle(machine, side * 2.25, spec.y, spec.z, .125, .10, steel, 24);
      axle(machine, side * 2.32, spec.y, spec.z, .067, .07, satin, 24);
    }
    return { group, radius: spec.radius };
  });

  // Cantilevered camera head, anchored to the far side of the frame.
  const cameraZ = scanLens.z;
  box(machine, 2.2, 2.075, cameraZ, .24, 2.49, .27, steel);
  box(machine, 2.2, 1.152, cameraZ, .35, .08, .40, satin, .012);
  box(machine, 2.2, 3.39, cameraZ, .34, .32, .37, dark);
  box(machine, 1.02, 3.44, cameraZ, 2.62, .19, .21, steel, .038);
  box(machine, 1.02, 3.494, cameraZ + .105, 2.63, .035, .021, satin, .008);
  box(machine, 0, 3.58, cameraZ, .26, .07, .72, dark, .011);
  box(machine, 0, 3.38, cameraZ, 1.18, .43, .69, paint, .042);
  box(machine, 0, 3.19, cameraZ, 1.14, .07, .65, dark, .016);
  for (const y of [3.32, 3.38, 3.44]) {
    box(machine, -.594, y, cameraZ, .026, .024, .45, dark, .006);
  }
  box(machine, 0, 3.585, cameraZ, 1.09, .043, .63, steel, .018);
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(.88, .32),
    new THREE.MeshBasicMaterial({ map: labelTexture("brand") }));
  badge.position.set(-.05, 3.38, cameraZ + .347);
  machine.add(badge);
  cylinder(machine, 0, 3.12, cameraZ, .252, .095, dark, 48);
  cylinder(machine, 0, 3.061, cameraZ, .228, .043, satin, 48);
  cylinder(machine, 0, 3.033, cameraZ, .223, .031, rubber, 48);
  cylinder(machine, 0, 3.01, cameraZ, .166, .023, dark, 48);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.176, .017, 10, 48), light);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, 2.995, cameraZ);
  machine.add(ring);
  const lens = new THREE.MeshStandardMaterial({ color: "#0e5d68", metalness: .45, roughness: .15, emissive: "#128683", emissiveIntensity: .42 });
  cylinder(machine, 0, 2.993, cameraZ, .143, .016, lens, 48);
  cylinder(machine, -.48, 3.61, cameraZ - .13, .071, .086, satin, 16);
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
  box(tag, 0, -.13, 0, .40, .50, .026, card, .012);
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
