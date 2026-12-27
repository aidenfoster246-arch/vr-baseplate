import * as THREE from 'three';

// How thick somebody really is, at every place and in every direction. It is measured once from his own skin and clothes, so a blade
// touches him exactly where you see him. Everything is in the rest pose, in metres.
const LONG = 14, ROUND = 20;             // how many places along a body part, and around it
const BEFORE = -0.35, AFTER = 1.35;      // it also goes on a bit past both ends
const a = new THREE.Vector3(), b = new THREE.Vector3();

const kindOf = (name) => (/^(pelvis|spine|clavicle)/.test(name) ? 'torso' : /^(index|middle|ring|pinky|thumb)/.test(name) ? 'finger' : /^ball/.test(name) ? name.replace('ball', 'foot') : name);

export class Shape {
  /** `segments` are his body parts: { key, bone, from, to, thick }. */
  constructor(meshes, segments) {
    this.parts = new Map();
    const byKind = new Map();
    for (const one of segments) {
      const axis = one.to.clone().sub(one.from), long = Math.max(axis.length(), 0.02);
      axis.divideScalar(axis.length() || 1);
      const front = new THREE.Vector3(0, 0, 1).addScaledVector(axis, -axis.z);
      if (front.lengthSq() < 0.05) front.set(1, 0, 0).addScaledVector(axis, -axis.x);
      front.normalize();
      const part = { ...one, axis, long, front, side: new THREE.Vector3().crossVectors(axis, front), table: new Float32Array(LONG * ROUND) };
      this.parts.set(one.key, part);
      const kind = kindOf(one.bone);
      if (!byKind.has(kind)) byKind.set(kind, []);
      byKind.get(kind).push(part);
    }
    for (const mesh of meshes) {
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes, { array } = position;
      const kinds = mesh.skeleton.bones.map((bone) => byKind.get(kindOf(bone.name)) ?? null);
      const count = mesh.userData.room?.used ?? position.count;
      for (let i = 0; i < count; i++) {
        let most = 0, at = 0;
        for (let k = 0; k < 4; k++) {
          const weight = skinWeight.getComponent(i, k);
          if (weight > most) { most = weight; at = skinIndex.getComponent(i, k); }
        }
        const parts = kinds[at];
        if (!parts) continue;
        a.set(array[i * 3], array[i * 3 + 1], array[i * 3 + 2]);
        for (const part of parts) this.widen(part, a);
      }
    }
    for (const part of this.parts.values()) this.fill(part);
  }

  /** One corner of his skin: he is at least this thick here. */
  widen(part, point) {
    b.subVectors(point, part.from);
    const along = b.dot(part.axis), t = along / part.long;
    if (t < BEFORE || t > AFTER) return;
    b.addScaledVector(part.axis, -along);
    const far = b.length();
    if (far > part.thick * 2.6) return;
    const row = Math.min(Math.floor((t - BEFORE) / (AFTER - BEFORE) * LONG), LONG - 1);
    const turn = Math.floor((Math.atan2(b.dot(part.side), b.dot(part.front)) / (Math.PI * 2) + 1) * ROUND) % ROUND;
    const i = row * ROUND + turn;
    if (far > part.table[i]) part.table[i] = far;
  }

  /** Places without a corner get what is next to them. */
  fill(part) {
    const { table, thick } = part;
    for (let round = 0; round < 4; round++) {
      const old = table.slice();
      for (let row = 0; row < LONG; row++) {
        for (let turn = 0; turn < ROUND; turn++) {
          const i = row * ROUND + turn;
          if (old[i]) continue;
          let sum = 0, n = 0;
          for (const j of [row * ROUND + (turn + 1) % ROUND, row * ROUND + (turn + ROUND - 1) % ROUND, row > 0 ? i - ROUND : i, row < LONG - 1 ? i + ROUND : i]) if (old[j]) { sum += old[j]; n += 1; }
          if (n) table[i] = sum / n;
        }
      }
    }
    for (let i = 0; i < table.length; i++) table[i] = THREE.MathUtils.clamp(table[i] || thick * 0.8, thick * 0.35, thick * 2.2);
  }

  /** How thick this part is at a place in the rest pose, measured from its middle line. */
  at(key, point) {
    const part = this.parts.get(key);
    if (!part) return null;
    b.subVectors(point, part.from);
    const along = b.dot(part.axis);
    b.addScaledVector(part.axis, -along);
    const y = THREE.MathUtils.clamp((along / part.long - BEFORE) / (AFTER - BEFORE) * LONG - 0.5, 0, LONG - 1.001);
    const x = ((Math.atan2(b.dot(part.side), b.dot(part.front)) / (Math.PI * 2) + 1) * ROUND - 0.5 + ROUND) % ROUND;
    const row = Math.floor(y), turn = Math.floor(x), v = y - row, u = x - turn, next = (turn + 1) % ROUND, { table } = part;
    const low = table[row * ROUND + turn] * (1 - u) + table[row * ROUND + next] * u, high = table[(row + 1) * ROUND + turn] * (1 - u) + table[(row + 1) * ROUND + next] * u;
    return low * (1 - v) + high * v;
  }
}
