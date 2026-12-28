import * as THREE from 'three';

// What you see when somebody's chest is beaten open: the wall of raw flesh, ribs, lungs and a heart that beats. The hole itself is
// made in the shader (see `opening` in blood.js). Everything is in metres, in the rest pose.
const RIBS = 5;
const v1 = new THREE.Vector3(), m1 = new THREE.Matrix4();

let wall = null, ribs = null;
/** The inside of his chest: a hollow half ball with folds, seen from the inside. */
function wallShape() {
  if (wall) return wall;
  wall = new THREE.SphereGeometry(1, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.80).rotateX(-Math.PI / 2); // closed at the back (-Z), open in front
  const { position } = wall.attributes;
  for (let i = 0; i < position.count; i++) {
    v1.fromBufferAttribute(position, i);
    if (v1.z > 0.5) { const wide = Math.hypot(v1.x, v1.y), t = (v1.z - 0.5) / 0.31; v1.x *= 0.85 / wide; v1.y *= 0.85 / wide; v1.z = 0.5 + 0.42 * t; } // its edge goes on up to the skin
    v1.multiplyScalar(1 + 0.03 * Math.sin(v1.x * 19 + v1.y * 7) * Math.sin(v1.y * 23) + 0.02 * Math.sin(v1.z * 31 + v1.x * 11));
    position.setXYZ(i, v1.x, v1.y, v1.z);
  }
  wall.computeVertexNormals();
  return wall;
}

/** Ribs from his breastbone around to the side. `broken` leaves out the middle, with splintered ends. */
function ribShapes() {
  if (ribs) return ribs;
  const make = (broken) => {
    const parts = [];
    for (let k = 0; k < RIBS; k++) for (const side of [-1, 1]) {
      const high = (k / (RIBS - 1) - 0.5) * 1.55, round = Math.sqrt(Math.max(1 - (high * 0.62) ** 2, 0.2));
      const from = broken ? 0.42 + 0.20 * Math.abs(Math.sin(k * 2.7 + side)) : 0.10, points = [];
      for (let i = 0; i <= 9; i++) {
        const angle = from + (1.75 - from) * i / 9;
        points.push(new THREE.Vector3(side * Math.sin(angle) * 0.93 * round, high - 0.20 * Math.sin(angle) + (broken && i === 0 ? 0.03 * side : 0), Math.cos(angle) * 0.93 * round + (broken && i < 2 ? 0.10 * (1 - i) : 0)));
      }
      const curve = new THREE.CatmullRomCurve3(points), tube = new THREE.TubeGeometry(curve, 12, 0.046, 6);
      const { position } = tube.attributes;                            // flat like a rib, and a pointed end where it broke
      for (let i = 0; i < position.count; i++) {
        const ring = Math.floor(i / 7), middle = curve.getPointAt(ring / 12);
        v1.fromBufferAttribute(position, i).sub(middle);
        v1.y *= 1.35;
        if (broken && ring === 0) v1.multiplyScalar(0.25);
        position.setXYZ(i, middle.x + v1.x, middle.y + v1.y, middle.z + v1.z);
      }
      parts.push(tube);
    }
    if (!broken) parts.push(new THREE.CapsuleGeometry(0.085, 1.15, 3, 8).scale(1, 1, 0.5).translate(0, 0.02, 0.92));
    let n = 0, m = 0;
    for (const one of parts) { n += one.attributes.position.count; m += one.index.count; }
    const all = new THREE.BufferGeometry(), place = new Float32Array(n * 3), index = new Uint16Array(m);
    let i = 0, j = 0;
    for (const one of parts) {
      place.set(one.attributes.position.array, i * 3);
      for (const x of one.index.array) index[j++] = x + i;
      i += one.attributes.position.count;
      one.dispose();
    }
    all.setAttribute('position', new THREE.BufferAttribute(place, 3));
    all.setIndex(new THREE.BufferAttribute(index, 1));
    all.computeVertexNormals();
    return all;
  };
  return (ribs = [make(false), make(true)]);
}

let looks = null;
function getLooks() {
  return (looks ??= {
    flesh: new THREE.MeshStandardMaterial({ name: 'Inside', color: new THREE.Color(0.17, 0.012, 0.010), roughness: 0.26, side: THREE.BackSide, envMapIntensity: 0.8 }),
    bone: new THREE.MeshStandardMaterial({ name: 'Rib', color: new THREE.Color(0.40, 0.23, 0.155), roughness: 0.34, envMapIntensity: 0.9 }),
  });
}

/**
 * The inside of one chest. `gore` has the organs, `middle` is the middle of his chest and `half` how wide, high and deep it is
 * inside. It is added to `bone`, and `inverse` takes the rest pose to that bone.
 */
export class Chest {
  constructor({ gore, bone, inverse, middle, half, side = 1 }) {
    const { flesh, bone: hard } = getLooks();
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    const place = new THREE.Object3D();
    place.position.copy(middle);
    place.scale.copy(half);
    if (side < 0) place.rotation.y = Math.PI;
    place.updateMatrix();
    this.group.matrix.multiplyMatrices(inverse, place.matrix);
    const add = (shape, look) => { const mesh = new THREE.Mesh(shape, look); mesh.frustumCulled = false; mesh.receiveShadow = true; this.group.add(mesh); return mesh; };
    add(wallShape(), flesh);
    this.ribs = ribShapes().map((shape) => add(shape, hard));
    this.organs = {};
    const box = new THREE.Box3(), size = new THREE.Vector3(), centre = new THREE.Vector3();
    for (const [name, x, y, z, high] of [['LungL', 0.46, 0.08, -0.05, 1.25], ['LungR', -0.46, 0.08, -0.05, 1.25], ['Heart', 0.10, -0.14, 0.30, 0.72]]) {
      const from = gore?.getObjectByName(name);
      if (!from) continue;
      const organ = from.clone(), holder = new THREE.Group();
      organ.position.set(0, 0, 0); organ.rotation.set(0, 0, 0); organ.scale.set(1, 1, 1);
      organ.updateMatrixWorld(true);
      box.setFromObject(organ).getSize(size);
      box.getCenter(centre);
      organ.position.sub(centre);
      organ.traverse((part) => { part.frustumCulled = false; part.receiveShadow = true; });
      const by = high * half.y / Math.max(size.y, 1e-3);                 // as big as it is in a real chest
      holder.add(organ);
      holder.scale.set(by / half.x, by / half.y, by / half.z);
      holder.position.set(x, y, z);
      this.group.add(holder);
      this.organs[name] = { holder, scale: holder.scale.clone(), home: holder.position.clone() };
    }
    this.beat = Math.random();
    bone.add(this.group);
    this.set(0);
  }

  /** How far it is open, from 0 to 1: later the ribs are broken too. */
  set(open) {
    this.open = open;
    this.group.visible = open > 0;
    this.ribs[0].visible = open < 0.55;
    this.ribs[1].visible = open >= 0.55;
  }

  /** `lives` is how strong he still is, from 0 to 1. */
  update(seconds, lives) {
    if (!this.open || !this.group.visible) return;
    this.beat += seconds * (1.3 + 1.1 * lives);
    const t = this.beat % 1, push = lives > 0 ? (Math.exp(-(((t - 0.08) / 0.05) ** 2)) + 0.6 * Math.exp(-(((t - 0.26) / 0.06) ** 2))) * 0.13 * (0.4 + 0.6 * lives) : 0;
    const { Heart, LungL, LungR } = this.organs;
    Heart?.holder.scale.copy(Heart.scale).multiplyScalar(1 + push);
    const breath = lives > 0 ? 1 + 0.045 * Math.sin(this.beat * 1.9) : 0.94;
    for (const lung of [LungL, LungR]) lung?.holder.scale.copy(lung.scale).multiplyScalar(breath);
  }

  /** Where one of his organs belongs, in the room. */
  placeOf(name, target) { return target.copy(this.organs[name].home).applyMatrix4(this.group.matrixWorld); }
  /** Somebody pulls at an organ: it comes along this far (in the room), and without that it goes back. */
  pullAt(name, by = null) {
    const organ = this.organs[name];
    if (!organ) return;
    if (by) organ.holder.position.copy(this.placeOf(name, v1).add(by)).applyMatrix4(m1.copy(this.group.matrixWorld).invert());
    else organ.holder.position.copy(organ.home);
  }
  /** It is taken out. */
  take(name) {
    this.organs[name]?.holder.removeFromParent();
    delete this.organs[name];
  }

  remove() { this.group.removeFromParent(); }

  /** Everything it is made of, once, so the shaders are ready. */
  static sample() {
    const { flesh, bone } = getLooks(), all = new THREE.Group();
    all.add(new THREE.Mesh(wallShape(), flesh), ...ribShapes().map((shape) => new THREE.Mesh(shape, bone)));
    return all;
  }
}
