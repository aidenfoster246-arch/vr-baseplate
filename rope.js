import * as THREE from 'three';

// Something long that hangs, swings and pulls: a chain, or a bowel. Everything is in metres and seconds.
const GRAVITY = 9.8;
const STEP = 1 / 120;
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();

export class Rope {
  /** `count` points with `gap` between them. `heavy` is how much heavier the last one is, `thick` how thick it is on the floor. */
  constructor({ count, gap, thick = 0.01, heavy = 1, endThick = thick, damp = 0.995, floorAt = () => 0 }) {
    this.gap = gap;
    this.damp = damp;
    this.floorAt = floorAt;
    this.points = Array.from({ length: count }, (_, i) => ({ at: new THREE.Vector3(), old: new THREE.Vector3(), light: i === count - 1 ? 1 / heavy : 1, thick: i === count - 1 ? endThick : thick }));
    this.first = null;         // a place in the room where it is fixed
    this.last = null;
    this.held = null;         // a hand that holds it somewhere: { index, at }
    this.left = 0;
    this.tight = 0;            // how hard it is pulled
  }

  /** Hangs it straight, in a direction. */
  hang(from, way) {
    this.points.forEach((p, i) => { p.at.copy(from).addScaledVector(way, i * this.gap); p.old.copy(p.at); });
  }

  update(seconds) {
    const steps = Math.min(Math.floor((this.left + seconds) / STEP), 12);
    this.left = Math.min(this.left + seconds - steps * STEP, STEP);
    const list = this.points, end = list[list.length - 1];
    // a fast hand: the fixed end goes along in small steps
    const from = v3.copy(list[0].at).clone(), to = this.last && end.at.clone(), grab = this.held && list[this.held.index], was = grab?.at.clone();
    for (let s = 1; s <= steps; s++) {
      for (const p of list) {
        v1.subVectors(p.at, p.old).multiplyScalar(this.damp).clampLength(0, 0.22);
        p.old.copy(p.at);
        p.at.add(v1);
        p.at.y -= GRAVITY * STEP * STEP;
      }
      for (let round = 0; round < 10; round++) {
        if (this.first) list[0].at.lerpVectors(from, this.first, s / steps);
        if (this.last) end.at.lerpVectors(to, this.last, s / steps);
        if (grab) grab.at.lerpVectors(was, this.held.at, s / steps);
        for (let i = 0; i + 1 < list.length; i++) {
          const a = list[i], b = list[i + 1];
          v1.subVectors(b.at, a.at);
          const now = v1.length() || 0.0001;
          if (now < this.gap) continue;       // it can be slack, but not longer
          const wa = (i === 0 && this.first) || a === grab ? 0 : a.light, wb = (b === end && this.last) || b === grab ? 0 : b.light;
          v1.multiplyScalar((now - this.gap) / now / (wa + wb || 1));
          a.at.addScaledVector(v1, wa);
          b.at.addScaledVector(v1, -wb);
        }
      }
      for (const p of list) {
        const low = this.floorAt(p.at) + p.thick;
        if (p.at.y >= low) continue;
        p.at.y = low;
        p.old.y = p.at.y;
        p.old.x += (p.at.x - p.old.x) * 0.2;
        p.old.z += (p.at.z - p.old.z) * 0.2;
      }
    }
    let long = 0;
    for (let i = 0; i + 1 < list.length; i++) long += list[i].at.distanceTo(list[i + 1].at);
    this.tight = long / (this.gap * (list.length - 1));
  }

  /** The end hit something: it bounces back. */
  bounce(much = 0.35) {
    const end = this.points[this.points.length - 1];
    v2.subVectors(end.at, end.old);
    end.old.copy(end.at).addScaledVector(v2, much);
  }
}

const up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(), other = new THREE.Vector3(), way = new THREE.Vector3();
const ROUND = 7;
/** Draws a rope as a soft tube: a bowel. `thick` is half of how thick it is. */
export function makeTube(rope, material, thick) {
  const count = rope.points.length;
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * ROUND * 3), 3));
  shape.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * ROUND * 3), 3));
  shape.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count * ROUND * 2 }, (_, i) => (i % 2 ? Math.floor(i / 2 / ROUND) * 0.21 : (Math.floor(i / 2) % ROUND) / ROUND * 0.5))), 2));
  const index = [];
  for (let i = 0; i < count - 1; i++) for (let j = 0; j < ROUND; j++) { const a = i * ROUND + j, b = i * ROUND + (j + 1) % ROUND; index.push(a, b, a + ROUND, b, b + ROUND, a + ROUND); }
  shape.setIndex(index);
  const mesh = new THREE.Mesh(shape, material);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  return {
    mesh,
    draw() {
      const { position, normal } = shape.attributes, list = rope.points;
      side.set(1, 0, 0);
      for (let i = 0; i < count; i++) {
        way.subVectors(list[Math.min(i + 1, count - 1)].at, list[Math.max(i - 1, 0)].at);
        if (way.lengthSq() < 1e-9) way.copy(up);
        way.normalize();
        side.addScaledVector(way, -side.dot(way));
        if (side.lengthSq() < 1e-4) side.crossVectors(way, up).lengthSq() < 1e-4 ? side.set(1, 0, 0) : 0;
        side.normalize();
        other.crossVectors(way, side);
        const fat = thick * (1 + 0.16 * Math.sin(i * 2.3)) * (i === 0 || i === count - 1 ? 0.55 : 1);
        for (let j = 0; j < ROUND; j++) {
          const t = j / ROUND * Math.PI * 2, x = Math.cos(t), y = Math.sin(t), n = i * ROUND + j, p = list[i].at;
          const nx = side.x * x + other.x * y, ny = side.y * x + other.y * y, nz = side.z * x + other.z * y;
          position.setXYZ(n, p.x + nx * fat, p.y + ny * fat, p.z + nz * fat);
          normal.setXYZ(n, nx, ny, nz);
        }
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
    dispose() { shape.dispose(); },
  };
}
