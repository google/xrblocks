/**
 * GNMBodyAvatar.js: draws a GNMBodyModel with three.js.
 *
 * Skin, eyes, teeth and tongue share one set of vertex buffers, and three.js
 * skins them on the GPU with matrices that the model's own solver writes. A
 * posed frame therefore uploads 88 matrices and no vertices.
 */

import * as THREE from 'three';

/** The blue that the GNM project uses for its body renders. */
const CLAY_COLOR = '#2686da';

/** sRGB colors for the inner anatomy, by region index in the model data. */
const INNER_COLORS = [
  '#d7d7d7', // Outer eye.
  '#f2f2f0', // Sclera.
  '#40668a', // Iris.
  '#121418', // Pupil.
  '#eeeae0', // Teeth.
  '#cc7e86', // Gums.
  '#c06c76', // Tongue.
  '#4a262a', // Mouth lining.
];

/** Part of the head whose inside can be seen through an open mouth. */
const HEAD_INTERIOR = {minY: 1.42, maxY: 1.66, halfWidth: 0.13};

/** Generous bounds in metres, valid for every motion and body shape. */
const BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.45);

export const VIEWS = {
  clay: {label: 'Clay'},
  topology: {label: 'Mesh'},
  rig: {label: 'Rig'},
  xray: {label: 'X-ray'},
};

/** A skeleton without bone objects: the solver already has every matrix. */
class SolverSkeleton extends THREE.Skeleton {
  constructor(model) {
    super(new Array(model.deformationJointCount));
    this.model = model;
  }

  update() {
    this.boneMatrices.set(this.model.skinMatrices);
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

export class GNMBodyAvatar extends THREE.Group {
  constructor(model, textureUrl) {
    super();
    this.name = 'GNMBodyAvatar';
    this.model = model;
    this.textureUrl = textureUrl;
    this._disposables = [];
    this._createBuffers();
    this._createMaterials();

    this.skeleton = new SolverSkeleton(model);
    this.skin = this._createMesh(model.skinTriangles, this.materials.clay);
    const firstInner = model.skinVertices.length;
    this.inner = this._createMesh(
      model.innerTriangles.map((i) => i + firstInner),
      this.materials.inner
    );
    this.interior = this._createMesh(
      this._findHeadInterior(),
      this.materials.interior
    );
    this.rig = new RigOverlay(model);
    this.rig.visible = false;
    this.shadow = new ContactShadow(model);
    this.add(this.skin, this.inner, this.interior, this.rig, this.shadow);
    this.setView('clay');
    this.sync('body');
  }

  /** Switches between the clay, mesh, rig and X-ray views. */
  async setView(view) {
    this.view = view;
    if (view === 'topology') await this._loadTopology();
    // Another view may have been picked while the texture was loading.
    if (this.view !== view) return;
    const seeThrough = view === 'xray';
    this.skin.material = this.materials[view];
    this.skin.geometry.setAttribute(
      'color',
      view === 'rig' ? this.attributes.color : this._shade
    );
    this.interior.visible = !seeThrough;
    this.rig.visible = seeThrough || view === 'rig';
    this.rig.setOnTop(view === 'rig');
    if (this.rig.visible) this.rig.sync();
  }

  /**
   * Brings the drawing up to date after `GNMBodyAnimator.update`, which reports
   * whether the 'body', only the 'face' or 'none' of the vertices changed.
   */
  sync(changed) {
    if (changed === 'body') {
      this._upload(0, this.sources.length);
    } else if (changed === 'face') {
      const {order, start, count} = this._face;
      this._upload(start, count, order);
    }
    if (this.rig.visible) this.rig.sync();
    this.shadow.sync();
  }

  dispose() {
    this.skeleton.dispose();
    this.rig.dispose();
    this.shadow.dispose();
    for (const item of this._disposables) item.dispose();
    this._disposables.length = 0;
    this.removeFromParent();
  }

  /**
   * Copies vertices into the buffers and marks their range for the GPU. three.js
   * sends nothing while the body is out of view. A change of the whole body that
   * is still waiting then must not shrink to the face with the next blink.
   */
  _upload(start, count, order) {
    const {position, normal} = this.attributes;
    copyVertices(this.sources, this.model, position.array, normal.array, order);
    for (const attribute of [position, normal]) {
      const [waiting] = attribute.updateRanges;
      if (!waiting || waiting.count < count * 3) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(start * 3, count * 3);
      }
      attribute.needsUpdate = true;
    }
  }

  _createBuffers() {
    const {model} = this;
    const {skinVertices, innerVertices, innerRegions} = model;
    const count = skinVertices.length + innerVertices.length;
    /** Model vertex behind every drawn vertex: skin first, then inner parts. */
    this.sources = new Uint16Array(count);
    this.sources.set(skinVertices);
    this.sources.set(innerVertices, skinVertices.length);

    const uv = new Float32Array(count * 2);
    const skinIndex = new Uint8Array(count * 4);
    const skinWeight = new Uint16Array(count * 4);
    const color = new Uint8Array(count * 4).fill(255);
    const shade = new Uint8Array(count * 4).fill(255);
    uv.set(model.skinUVs);
    const shades = createCavityShades(model);
    const jointColors = createJointColors(model);
    const innerColors = INNER_COLORS.map((hex) => new THREE.Color(hex));
    const mixed = new THREE.Color();
    for (let i = 0; i < count; ++i) {
      const from = this.sources[i] * 4;
      for (let k = 0; k < 4; k++) {
        skinIndex[i * 4 + k] = model.skinIndices[from + k];
        skinWeight[i * 4 + k] = model.skinWeights[from + k];
      }
      if (i < skinVertices.length) {
        shade.fill(Math.round(shades[from / 4] * 255), i * 4, i * 4 + 3);
        // Skin vertices carry their blended joint colors for the rig view.
        mixed.setRGB(0, 0, 0);
        for (let k = 0; k < 4; k++) {
          const share = model.skinWeights[from + k] / 65535;
          const joint = jointColors[model.skinIndices[from + k]];
          mixed.r += joint.r * share;
          mixed.g += joint.g * share;
          mixed.b += joint.b * share;
        }
      } else {
        mixed.copy(innerColors[innerRegions[i - skinVertices.length]]);
      }
      color[i * 4] = Math.round(mixed.r * 255);
      color[i * 4 + 1] = Math.round(mixed.g * 255);
      color[i * 4 + 2] = Math.round(mixed.b * 255);
    }

    const dynamic = () =>
      new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(
        THREE.DynamicDrawUsage
      );
    this.attributes = {
      position: dynamic(),
      normal: dynamic(),
      uv: new THREE.BufferAttribute(uv, 2),
      color: new THREE.BufferAttribute(color, 4, true),
      skinIndex: new THREE.BufferAttribute(skinIndex, 4),
      skinWeight: new THREE.BufferAttribute(skinWeight, 4, true),
    };
    /** Darkens creases on the skin; used by every view except the rig. */
    this._shade = new THREE.BufferAttribute(shade, 4, true);

    const isFace = new Uint8Array(model.vertexCount);
    for (const v of model.faceVertices) isFace[v] = 1;
    const order = [];
    for (let i = 0; i < count; ++i) if (isFace[this.sources[i]]) order.push(i);
    this._face = {
      order: Uint16Array.from(order),
      start: order[0],
      count: order.at(-1) - order[0] + 1,
    };
  }

  _createMaterials() {
    const surface = {roughness: 0.62, metalness: 0.03, vertexColors: true};
    this.materials = {
      clay: new THREE.MeshStandardMaterial({color: CLAY_COLOR, ...surface}),
      topology: new THREE.MeshStandardMaterial({color: CLAY_COLOR, ...surface}),
      rig: new THREE.MeshStandardMaterial(surface),
      // Dark in the middle and bright at the rim, added to what is behind it.
      // Addition needs no sorting, so limbs can cross without artifacts.
      xray: new THREE.MeshMatcapMaterial({
        matcap: createRimMatcap(),
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
      inner: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.35,
        metalness: 0,
      }),
      interior: new THREE.MeshBasicMaterial({
        color: '#260b0f',
        side: THREE.BackSide,
      }),
    };
    this._disposables.push(
      ...Object.values(this.materials),
      this.materials.xray.matcap
    );
  }

  _createMesh(triangles, material) {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(this.attributes)) {
      geometry.setAttribute(name, attribute);
    }
    geometry.setIndex(new THREE.BufferAttribute(triangles, 1));
    geometry.boundingSphere = BOUNDS.clone();
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.boundingSphere = BOUNDS.clone();
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(this.skeleton, new THREE.Matrix4());
    this._disposables.push(geometry);
    return mesh;
  }

  _findHeadInterior() {
    const {templateVertices, skinTriangles, skinVertices} = this.model;
    const {minY, maxY, halfWidth} = HEAD_INTERIOR;
    const inside = (i) => {
      const v = skinVertices[i] * 3;
      const y = templateVertices[v + 1];
      return y > minY && y < maxY && Math.abs(templateVertices[v]) < halfWidth;
    };
    const kept = [];
    for (let i = 0; i < skinTriangles.length; i += 3) {
      const [a, b, c] = skinTriangles.subarray(i, i + 3);
      if (inside(a) && inside(b) && inside(c)) kept.push(a, b, c);
    }
    return Uint16Array.from(kept);
  }

  /** The 4K texture is only downloaded the first time it is shown. */
  _loadTopology() {
    this._topology ??= new THREE.TextureLoader()
      .loadAsync(this.textureUrl)
      .then((texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 8;
        const {topology} = this.materials;
        topology.map = texture;
        topology.color.set('#ffffff');
        topology.wireframe = false;
        topology.needsUpdate = true;
        this._disposables.push(texture);
      })
      .catch((error) => {
        // Triangles still show the mesh; the next visit tries again.
        this._topology = undefined;
        this.materials.topology.wireframe = true;
        console.warn('The topology texture could not be loaded.', error);
      });
    return this._topology;
  }
}

/** Joints, bones and twist helpers, drawn as three instanced meshes. */
class RigOverlay extends THREE.Group {
  constructor(model) {
    super();
    this.model = model;
    const {jointNames, jointParents} = model;
    const isEye = (j) => jointNames[j].endsWith('_eye');
    this.joints = jointNames.map((_, j) => j).filter((j) => !isEye(j));
    this.bones = this.joints.filter((j) => jointParents[j] >= 0);
    this.twists = this._findTwistHelpers();

    const material = (color) =>
      new THREE.MeshStandardMaterial({color, roughness: 0.45});
    // Tapers from the parent joint at y = 0 to the child joint at y = 1.
    const bone = new THREE.CylinderGeometry(0.35, 1, 1, 8).translate(0, 0.5, 0);
    this.jointMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 12, 8),
      material('#f4f6fb'),
      this.joints.length
    );
    this.boneMesh = new THREE.InstancedMesh(
      bone,
      material('#aebbd0'),
      this.bones.length
    );
    this.twistMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 0.09, 0.09),
      material('#ffb454'),
      this.twists.length
    );
    for (const mesh of [this.boneMesh, this.jointMesh, this.twistMesh]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.add(mesh);
    }
  }

  /** Draws over the skin, for views in which the skin is opaque. */
  setOnTop(onTop) {
    this.children.forEach((mesh, order) => {
      mesh.material.depthTest = !onTop;
      mesh.material.transparent = onTop;
      mesh.renderOrder = onTop ? 5 + order : 0;
    });
  }

  sync() {
    const {model} = this;
    this.joints.forEach((joint, i) => {
      readJoint(model, joint, _position);
      _matrix.makeScale(...new Array(3).fill(this._radius(joint) * 1.35));
      this.jointMesh.setMatrixAt(i, _matrix.setPosition(_position));
    });
    this.bones.forEach((joint, i) => {
      const parent = model.jointParents[joint];
      readJoint(model, parent, _position);
      readJoint(model, joint, _direction).sub(_position);
      const length = _direction.length();
      const radius = this._radius(joint);
      _quaternion.setFromUnitVectors(UP, _direction.divideScalar(length));
      _scale.set(radius, length, radius);
      _matrix.compose(_position, _quaternion, _scale);
      this.boneMesh.setMatrixAt(i, _matrix);
    });
    this.twists.forEach(({helper, joint, child, fraction}, i) => {
      readJoint(model, joint, _position);
      readJoint(model, child, _direction);
      _position.lerp(_direction, fraction);
      _matrix.fromArray(model.skinMatrices, helper * 16);
      _quaternion.setFromRotationMatrix(_matrix);
      _matrix.compose(_position, _quaternion, _scale.setScalar(0.07));
      this.twistMesh.setMatrixAt(i, _matrix);
    });
    for (const mesh of this.children) mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const mesh of this.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }

  _radius(joint) {
    return /_hand_|toe/.test(this.model.jointNames[joint]) ? 0.0042 : 0.0088;
  }

  /** Helpers are listed after the control joints, spread along one bone each. */
  _findTwistHelpers() {
    const {model} = this;
    const helpers = [];
    for (let d = model.jointCount; d < model.deformationJointCount; d++) {
      const joint = model.rigJoints[d];
      helpers.push({
        helper: d,
        joint,
        child: model.jointParents.indexOf(joint),
        fraction: model.rigTwistFractions[d],
      });
    }
    return helpers;
  }
}

/** Soft blobs under the feet that fade as a foot leaves the floor. */
class ContactShadow extends THREE.Group {
  constructor(model) {
    super();
    this.model = model;
    this.texture = createBlobTexture();
    this.geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const blob = (width, length, strength) => {
      const material = new THREE.MeshBasicMaterial({
        color: '#000000',
        alphaMap: this.texture,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.scale.set(width, 1, length);
      mesh.position.y = 0.003;
      mesh.renderOrder = -1;
      mesh.userData.strength = strength;
      this.add(mesh);
      return mesh;
    };
    this.body = blob(0.95, 0.7, 0.42);
    this.feet = ['left', 'right'].map((side) => ({
      blob: blob(0.2, 0.4, 0.72),
      ankle: model.jointIndex.get(`${side}_foot`),
      toe: model.jointIndex.get(`${side}_toe_base`),
    }));
    this.hips = model.jointIndex.get('hips');
  }

  sync() {
    const {model} = this;
    readJoint(model, this.hips, _position);
    this._place(this.body, _position, 0, 1);
    for (const {blob, ankle, toe} of this.feet) {
      readJoint(model, ankle, _position);
      readJoint(model, toe, _direction);
      const heading = Math.atan2(
        _direction.x - _position.x,
        _direction.z - _position.z
      );
      _position.lerp(_direction, 0.55);
      // Joints sit a few centimetres above the sole of a planted foot.
      const lift = Math.max(_position.y - 0.05, 0);
      this._place(blob, _position, heading, Math.max(1 - lift / 0.22, 0));
    }
  }

  dispose() {
    this.geometry.dispose();
    this.texture.dispose();
    for (const mesh of this.children) mesh.material.dispose();
  }

  _place(mesh, position, heading, contact) {
    mesh.position.x = position.x;
    mesh.position.z = position.z;
    mesh.rotation.y = heading;
    mesh.material.opacity = mesh.userData.strength * contact;
    mesh.visible = contact > 0.01;
  }
}

// -------------------------------------------------------------------- helpers

const UP = new THREE.Vector3(0, 1, 0);
const _position = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();

function readJoint(model, joint, target) {
  return target.fromArray(model.jointPositions, joint * 3);
}

/** Copies model vertices into draw order, for all or for the listed ones. */
function copyVertices(sources, model, positions, normals, order) {
  const {bindVertices, bindNormals} = model;
  const count = order ? order.length : sources.length;
  for (let k = 0; k < count; k++) {
    const i = order ? order[k] : k;
    const from = sources[i] * 3;
    const to = i * 3;
    positions[to] = bindVertices[from];
    positions[to + 1] = bindVertices[from + 1];
    positions[to + 2] = bindVertices[from + 2];
    normals[to] = bindNormals[from];
    normals[to + 1] = bindNormals[from + 1];
    normals[to + 2] = bindNormals[from + 2];
  }
}

/**
 * Brightness per model vertex from the curvature of the skin: creases get
 * darker and ridges stay bright, like clay in soft light. It is computed once
 * for the average body, which is close enough for every shape.
 */
function createCavityShades(model) {
  const {templateVertices: p, bindNormals: n, vertexCount} = model;
  const {skinTriangles, skinVertices} = model;
  const edges = new Uint16Array(skinTriangles.length * 2);
  const valence = new Uint8Array(vertexCount);
  const bend = new Float32Array(vertexCount);
  for (let i = 0; i < skinTriangles.length; ++i) {
    const next = i % 3 === 2 ? i - 2 : i + 1;
    const a = skinVertices[skinTriangles[i]];
    const b = skinVertices[skinTriangles[next]];
    edges[i * 2] = a;
    edges[i * 2 + 1] = b;
    const x = p[b * 3] - p[a * 3];
    const y = p[b * 3 + 1] - p[a * 3 + 1];
    const z = p[b * 3 + 2] - p[a * 3 + 2];
    bend[a] +=
      (n[a * 3] * x + n[a * 3 + 1] * y + n[a * 3 + 2] * z) /
      (x * x + y * y + z * z + 1e-9);
    valence[a]++;
  }
  for (let v = 0; v < vertexCount; v++) if (valence[v]) bend[v] /= valence[v];

  const blur = (values) => {
    const sums = new Float32Array(vertexCount);
    for (let e = 0; e < edges.length; e += 2) {
      sums[edges[e]] += values[edges[e + 1]];
    }
    for (let v = 0; v < vertexCount; v++) {
      if (valence[v]) sums[v] = 0.4 * values[v] + (0.6 * sums[v]) / valence[v];
    }
    return sums;
  };
  const fine = blur(bend);
  let broad = fine;
  for (let pass = 0; pass < 14; pass++) broad = blur(broad);
  // Curvature is in 1/m: a crease 1 cm wide measures around 100.
  const {smoothstep} = THREE.MathUtils;
  return fine.map(
    (value, v) =>
      0.95 -
      0.3 * smoothstep(value, 0, 90) -
      0.2 * smoothstep(broad[v], 0, 14) +
      0.05 * smoothstep(-value, 10, 120)
  );
}

/** Neighbouring joints get distant hues; twist helpers get lighter shades. */
function createJointColors(model) {
  const colors = [];
  for (let d = 0; d < model.deformationJointCount; d++) {
    const joint = model.rigJoints[d];
    const hue = (joint * 0.381966 + 0.56) % 1;
    const helper = d >= model.jointCount;
    const light = helper ? 0.56 + 0.16 * model.rigTwistFractions[d] : 0.54;
    colors.push(new THREE.Color().setHSL(hue, helper ? 0.5 : 0.62, light));
  }
  return colors;
}

function createCanvas(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  return new THREE.CanvasTexture(canvas);
}

function createBlobTexture() {
  return createCanvas(128, (context, size) => {
    const half = size / 2;
    const fill = context.createRadialGradient(half, half, 0, half, half, half);
    // Alpha maps read the green channel, so this is white on black.
    fill.addColorStop(0, '#ffffff');
    fill.addColorStop(0.35, '#b4b4b4');
    fill.addColorStop(0.7, '#2e2e2e');
    fill.addColorStop(1, '#000000');
    context.fillStyle = fill;
    context.fillRect(0, 0, size, size);
  });
}

function createRimMatcap() {
  const texture = createCanvas(256, (context, size) => {
    const half = size / 2;
    const fill = context.createRadialGradient(half, half, 0, half, half, half);
    fill.addColorStop(0, '#06111f');
    fill.addColorStop(0.55, '#0d2947');
    fill.addColorStop(0.82, '#2f7fc6');
    fill.addColorStop(1, '#c9ecff');
    context.fillStyle = fill;
    context.fillRect(0, 0, size, size);
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
