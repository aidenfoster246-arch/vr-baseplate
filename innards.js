import * as THREE from 'three';
import { Piece } from './piece.js?v=26';

// What is inside: a spine that hangs on a torn off head, and organs that fall out of somebody who is torn in half. In metres.
const GRAVITY = 9.8;
const STEP = 1 / 90;
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const m1 = new THREE.Matrix4(), q1 = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);

/** A spine: vertebrae on a chain that bends, but not much. The first one follows `at` and `way`. */
export class Spine {
  constructor({ group, vertebra, cord, size = 1, count = 18, floorAt }) {
    this.floorAt = floorAt;
    this.points = [];
    this.gaps = [];
    this.scales = [];
    for (let i = 0; i < count; i++) {
      const big = THREE.MathUtils.lerp(0.60, 1.12, Math.min(i / 13, 1)) * size;     // the ones in the neck are small
      this.scales.push(big);
      this.gaps.push(0.0288 * big);
      this.points.push({ at: new THREE.Vector3(), old: new THREE.Vector3(), thick: 0.024 * big });
    }
    this.mesh = new THREE.InstancedMesh(vertebra.geometry, vertebra.material, count);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    group.add(this.mesh);
    // the cord and some flesh that still hangs on it
    this.strings = [0.013, -0.010].map((aside, k) => {
      const long = count + 4, shape = new THREE.BufferGeometry(), round = 5;
      shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(long * round * 3), 3));
      shape.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(long * round * 3), 3));
      shape.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(Array.from({ length: long * round * 2 }, (_, i) => (i % 2 ? Math.floor(i / 2 / round) * 0.12 : (i / 2 % round) / round * 0.4))), 2));
      const index = [];
      for (let i = 0; i < long - 1; i++) for (let j = 0; j < round; j++) { const a = i * round + j, b = i * round + (j + 1) % round; index.push(a, b, a + round, b, b + round, a + round); }
      shape.setIndex(index);
      const mesh = new THREE.Mesh(shape, cord);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      group.add(mesh);
      return { mesh, long, round, aside: aside * size, back: (k ? 0.012 : 0.021) * size, thick: (k ? 0.0045 : 0.0062) * size };
    });
    this.left = 0;
    this.front = new THREE.Vector3(0, 0, 1);
    this.start = new THREE.Vector3();
    this.way = new THREE.Vector3(0, -1, 0);
  }

  /** Puts it straight down from a place. */
  hang(at, way, speed) {
    let far = 0;
    this.points.forEach((p, i) => {
      p.at.copy(at).addScaledVector(way, far);
      p.old.copy(p.at).addScaledVector(speed, -STEP * Math.max(1 - i * 0.05, 0));
      far += this.gaps[i];
    });
  }

  update(seconds, at, way, front) {
    const steps = Math.min(Math.floor((this.left + seconds) / STEP), 5);
    this.left = Math.min(this.left + seconds - steps * STEP, STEP);
    const list = this.points, from = v3.copy(this.start.lengthSq() ? this.start : at).clone();
    for (let s = 1; s <= steps; s++) {
      for (let i = 2; i < list.length; i++) {
        const p = list[i];
        v1.subVectors(p.at, p.old).multiplyScalar(0.968).clampLength(0, 0.16);
        p.old.copy(p.at);
        p.at.add(v1);
        p.at.y -= GRAVITY * STEP * STEP;
      }
      list[0].at.lerpVectors(from, at, s / steps);
      list[1].at.copy(list[0].at).addScaledVector(way, this.gaps[0]);
      for (let round = 0; round < 9; round++) {
        for (let i = 1; i + 1 < list.length; i++) this.tie(list[i], list[i + 1], this.gaps[i], i === 1 ? 0 : 1, 1, 1);
        // every joint only bends a little
        for (let i = 0; i + 2 < list.length; i++) {
          const long = this.gaps[i] + this.gaps[i + 1];
          v1.subVectors(list[i + 2].at, list[i].at);
          if (v1.length() < long * 0.955) this.tie(list[i], list[i + 2], long * 0.955, i < 2 ? 0 : 1, 1, 0.7);
        }
        for (let i = 2; i < list.length; i++) {
          const p = list[i], low = this.floorAt(p.at) + p.thick;
          if (p.at.y >= low) continue;
          p.at.y = low;
          p.old.y = Math.min(p.old.y, p.at.y + 0.0006);
          p.old.x += (p.at.x - p.old.x) * 0.14;
          p.old.z += (p.at.z - p.old.z) * 0.14;
        }
      }
    }
    this.start.copy(at);
    this.draw(front);
  }

  tie(a, b, long, wa, wb, stiff) {
    v1.subVectors(b.at, a.at);
    const now = v1.length() || 0.0001;
    v1.multiplyScalar((now - long) / now / (wa + wb) * stiff);
    a.at.addScaledVector(v1, wa);
    b.at.addScaledVector(v1, -wb);
  }

  draw(front) {
    const list = this.points, look = this.front.copy(front), side = v2;
    this.places ??= list.map(() => ({ way: new THREE.Vector3(), look: new THREE.Vector3(), side: new THREE.Vector3() }));
    list.forEach((p, i) => {
      const up = v1.subVectors(list[Math.max(i - 1, 0)].at, list[Math.min(i + 1, list.length - 1)].at).normalize();
      look.addScaledVector(up, -look.dot(up));
      if (look.lengthSq() < 1e-5) look.set(up.y, -up.x, 0);
      look.normalize();
      side.crossVectors(up, look);
      m1.makeBasis(side, up, look);
      this.mesh.setMatrixAt(i, m1.compose(p.at, q1.setFromRotationMatrix(m1), v3.copy(ONE).multiplyScalar(this.scales[i])));
      const place = this.places[i];
      place.way.copy(up); place.look.copy(look); place.side.copy(side);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const { mesh, long, round, aside, back, thick } of this.strings) {
      const { position, normal } = mesh.geometry.attributes;
      for (let i = 0; i < long; i++) {
        const k = Math.min(i, list.length - 1), { way, look: front_, side: side_ } = this.places[k], past = i - k;
        v1.copy(list[k].at).addScaledVector(side_, aside + Math.sin(i * 1.9) * 0.004).addScaledVector(front_, -back * this.scales[k]);
        if (past) v1.addScaledVector(way, -past * 0.022).setY(Math.max(v1.y, this.floorAt(v1) + 0.006));
        const fat = thick * (0.75 + 0.35 * Math.sin(i * 2.7)) * (i === long - 1 ? 0.2 : 1);
        for (let j = 0; j < round; j++) {
          const t = j / round * Math.PI * 2, x = Math.cos(t), y = Math.sin(t), n = i * round + j;
          const nx = side_.x * x + front_.x * y, ny = side_.y * x + front_.y * y, nz = side_.z * x + front_.z * y;
          position.setXYZ(n, v1.x + nx * fat, v1.y + ny * fat, v1.z + nz * fat);
          normal.setXYZ(n, nx, ny, nz);
        }
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
  }

  dispose() { this.mesh.dispose(); for (const { mesh } of this.strings) mesh.geometry.dispose(); }
}

/** The organs, and where they sit: the bone they are near, and the place from there (to his left, up, to the front) for a normal man. */
export const ORGANS = {
  Bowels: { bone: 'spine_01', at: [0, -0.04, 0.03], half: [0.10, 0.075, 0.045], round: 0.050 },
  Stomach: { bone: 'spine_02', at: [0.055, 0.02, 0.03], half: [0.07, 0.08, 0.035], round: 0.034 },
  Liver: { bone: 'spine_02', at: [-0.055, 0.05, 0.025], half: [0.12, 0.05, 0.06], round: 0.044 },
  Kidney: { bone: 'spine_01', at: [0.055, 0.08, -0.035], half: [0.025, 0.05, 0.02], round: 0.022 },
  LungL: { bone: 'spine_03', at: [0.075, 0.03, 0.0], half: [0.05, 0.10, 0.06], round: 0.045 },
  LungR: { bone: 'spine_03', at: [-0.075, 0.03, 0.0], half: [0.05, 0.10, 0.06], round: 0.045 },
  Heart: { bone: 'spine_03', at: [0.02, -0.01, 0.045], half: [0.035, 0.055, 0.035], round: 0.034 },
  Brain: { bone: 'head', at: [0, 0.10, 0], half: [0.062, 0.050, 0.078], round: 0.050 },
};

/** An organ on its own: it falls, rolls, wobbles, and you can pick it up like any other loose part. */
export function makeOrgan({ scene, model, name, place, speed, size, floorAt, tag }) {
  const { half, round } = ORGANS[name];
  const holder = new THREE.Bone();
  holder.name = 'organ';
  holder.matrixWorld.copy(place);
  const axis = half.indexOf(Math.max(...half)), reach = Math.max(half[axis] - round * 0.7, 0.012) * size;
  const chain = [-1, 1].map((end) => v1.set(0, 0, 0).setComponent(axis, reach * end).applyMatrix4(place).clone());
  const piece = new Piece({ scene, skeleton: { bones: [holder], boneInverses: [new THREE.Matrix4()] }, chain, names: ['organ'], thick: [round * size, round * size], follow: () => 'organ', speed, floorAt });
  const mesh = new THREE.Mesh(model.geometry, model.material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.scale.setScalar(size);
  piece.attach(mesh, 'organ');
  piece.organ = name;
  piece.tag = tag;
  piece.from = [0];
  piece.to = [1];
  // it is soft: when it lands it gets flat for a moment
  let squash = 0, going = 0, last = 0;
  piece.wobble = (seconds, held) => {
    const p = piece.points[0], now = (p.at.y - p.old.y) / piece.dt, hit = THREE.MathUtils.clamp((now - last) * (held ? 0.012 : 0.05), -0.3, 0.3);
    last = now;
    going += hit * 9 - squash * 420 * seconds - going * (held ? 16 : 9) * seconds;
    squash = THREE.MathUtils.clamp(squash + going * seconds, -0.22, 0.30);
    mesh.scale.set(size * (1 + squash * 0.5), size * (1 + squash * 0.5), size * (1 + squash * 0.5)).setComponent(axis === 1 ? 2 : 1, size * (1 - squash));
  };
  return piece;
}
