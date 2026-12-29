import * as THREE from 'three';
import * as xb from 'xrblocks';

function mesh(parent, geometry, color, y, emissive = 0) {
  const part = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({color, emissive})
  );
  part.position.y = y;
  parent.add(part);
  return part;
}

function cylinder(parent, top, bottom, height, color, y) {
  return mesh(
    parent,
    new THREE.CylinderGeometry(top, bottom, height, 48),
    color,
    y
  );
}

function lamp(group) {
  const base = cylinder(group, 0.076, 0.085, 0.022, 0xff8235, 0.011);
  cylinder(group, 0.018, 0.028, 0.18, 0xd8af7a, 0.11);
  mesh(
    group,
    new THREE.SphereGeometry(0.056, 32, 20),
    0xffe6a6,
    0.19,
    0xffb34a
  );
  const shade = mesh(
    group,
    new THREE.SphereGeometry(0.132, 48, 28, 0, Math.PI * 2, 0, Math.PI / 2),
    0xff8235,
    0.205
  );
  base.material.color = shade.material.color;
  mesh(
    group,
    new THREE.TorusGeometry(0.13, 0.006, 12, 64),
    0xffce68,
    0.205,
    0xff8e24
  ).rotation.x = Math.PI / 2;
  const light = new THREE.PointLight(0xff9b39, 0.09, 0.54);
  light.position.y = 0.145;
  group.add(light);
  return shade;
}

function vase(group) {
  const profile = [
    [0, -0.16],
    [0.068, -0.16],
    [0.14, -0.05],
    [0.112, 0.025],
    [0.044, 0.096],
    [0.045, 0.14],
    [0.06, 0.16],
    [0.049, 0.16],
    [0.035, 0.12],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const curve = new THREE.SplineCurve(profile);
  const body = mesh(
    group,
    new THREE.LatheGeometry(curve.getPoints(64), 64),
    0x21d9ca,
    0.16
  );
  body.material.side = THREE.DoubleSide;
  return body;
}

function knot(group) {
  const loop = mesh(
    group,
    new THREE.TorusKnotGeometry(0.085, 0.031, 128, 20),
    0xff489e,
    0.18
  );
  loop.rotation.z = Math.PI / 2;
  return loop;
}

// Keep each model's decorative meshes out of the ray resolver.
export function createStage(parent) {
  const light = new THREE.DirectionalLight(0xfff4de, 2.4);
  light.position.set(-2, 4, 3);
  parent.add(light, new THREE.HemisphereLight(0xe4eeff, 0x6765ae, 1.8));
  const art = new THREE.Group();
  art.xb = {pointerEvents: 'none'};
  parent.add(art);
  return [lamp, vase, knot].map((build, index) => {
    const x = (index - 1) * 0.48;
    const target = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.44, 0.26),
      new THREE.MeshBasicMaterial({colorWrite: false, depthWrite: false})
    );
    const name = ['Lamp', 'Vase', 'Knot'][index];
    target.name = `${name} target`;
    target.position.set(x, -0.12, 0);
    parent.add(target);
    const pad = new THREE.Group();
    pad.position.set(x, -0.26, 0);
    art.add(pad);
    cylinder(pad, 0.163, 0.143, 0.082, 0x292943, -0.043);
    cylinder(pad, 0.16, 0.16, 0.008, 0x474863, -0.004);
    const rim = mesh(
      pad,
      new THREE.TorusGeometry(0.156, 0.004, 8, 72),
      0x000000,
      0.001
    );
    rim.rotation.x = Math.PI / 2;
    const piece = build(pad);
    piece.name = name;
    piece.material.roughness = 0.31;
    const color = piece.material.color;
    piece.material.emissive = color;
    piece.material.emissiveIntensity = 0.28;
    const progress = new THREE.Mesh(
      new THREE.RingGeometry(0.185, 0.193, 80, 1, Math.PI / 2),
      new THREE.MeshBasicMaterial({color: 0x62f6ce})
    );
    progress.position.y = 0.163;
    progress.geometry.setDrawRange(0, 0);
    pad.add(progress);
    const label = new xb.UIText({
      text: name,
      style: {fontSize: 36, textAlign: 'center', color: '#e1e4ff'},
    });
    const caption = new xb.UICard({
      size: {width: 0.36},
      appearance: 'none',
      pointerEvents: 'none',
      style: {backgroundColor: '#161c32', borderRadius: 24, padding: 9},
      children: [label],
    });
    caption.position.set(0, -0.16, 0.06);
    pad.add(caption);
    return {target, name, color, original: color.clone(), rim, progress, label};
  });
}
