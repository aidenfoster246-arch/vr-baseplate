import * as THREE from 'three';

// A part that came off: it falls, rolls, bends at its joints, and you can pick it up. Everything is in metres.
const GRAVITY = 9.8;
const STEP = 1 / 90;
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const m1 = new THREE.Matrix4();

/**
 * `bones` are his bones as they are now, `chain` the places (in the room) from the cut to the far end, `names` the bone that
 * moves with each stretch between them, and `follow(name)` tells which of those a bone belongs to.
 */
export class Piece {
  constructor({ scene, skeleton, chain, names, thick, follow, speed, floorAt }) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    scene.add(this.group);
    this.floorAt = floorAt;
    this.points = [];
    this.links = [];
    this.parts = [];
    this.holds = [];
    this.caps = [];           // the raw flesh on its ends: { model, bone }
    this.left = 0;
    this.still = 0;
    this.age = 0;

    const point = (at, size) => {
      const p = { at: at.clone(), old: at.clone().addScaledVector(speed, -STEP), thick: size };
      p.old.addScaledVector(v1.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5), STEP * 0.6);
      this.points.push(p);
      return p;
    };
    const link = (a, b, stiff = 1, only = false) => this.links.push({ a, b, long: a.at.distanceTo(b.at), stiff, only });
    const joints = chain.map((at, i) => point(at, thick[i]));
    for (let i = 0; i + 1 < joints.length; i++) {
      const [a, b] = [joints[i], joints[i + 1]];
      // two more points beside it, so it has a front and a back and can roll
      v1.subVectors(b.at, a.at);
      const long = v1.length();
      v1.normalize();
      v2.set(0, 0, 1).addScaledVector(v1, -v1.z);
      if (v2.lengthSq() < 0.05) v2.set(1, 0, 0).addScaledVector(v1, -v1.x);
      v2.normalize();
      v3.crossVectors(v1, v2);
      const wide = Math.max(Math.min(thick[i], thick[i + 1]) * 0.9, 0.006);
      const middle = a.at.clone().lerp(b.at, 0.5);
      const side = point(middle.clone().addScaledVector(v2, wide), 0.004);
      const up = point(middle.addScaledVector(v3, wide), 0.004);
      link(a, b);
      for (const p of [side, up]) { link(a, p); link(b, p); }
      link(side, up);
      this.parts.push({ name: names[i], a, b, side, up, long, start: this.frame({ a, b, side, up }, new THREE.Matrix4()).invert() });
      if (i > 0) link(joints[i - 1], b, 0.25, true); // it can bend, but not fold flat
    }
    for (const one of this.links) if (one.only) one.long *= 0.62;

    // Its own copy of the bones, so it moves without him.
    this.bones = skeleton.bones.map((bone) => {
      const own = new THREE.Bone();
      own.name = bone.name;
      own.matrixAutoUpdate = false;
      this.group.add(own);
      const part = this.parts.find((one) => one.name === follow(bone.name)) ?? this.parts[0];
      return { own, part, place: new THREE.Matrix4().multiplyMatrices(part.start, bone.matrixWorld) };
    });
    this.skeleton = new THREE.Skeleton(this.bones.map((one) => one.own), skeleton.boneInverses);
    this.pose();
  }

  add(mesh) { this.group.add(mesh); }

  /** Puts something on it that has to move with one of its bones. */
  attach(object, boneName) { this.bones.find((one) => one.own.name === boneName).own.add(object); }

  frame({ a, b, side, up }, target) {
    v1.subVectors(b.at, a.at).normalize();
    v3.subVectors(up.at, a.at).addScaledVector(v2.subVectors(side.at, a.at), -1); // from side to up
    v2.addScaledVector(v1, -v2.dot(v1)).normalize();
    v3.crossVectors(v1, v2);
    return target.makeBasis(v1, v2, v3).setPosition(v2.addVectors(a.at, b.at).multiplyScalar(0.5));
  }

  update(seconds) {
    this.age += seconds;
    if (this.still > 0.7 && !this.holds.length) return;
    this.left = Math.min(this.left + seconds, 0.05);
    while (this.left >= STEP) {
      this.left -= STEP;
      this.step();
    }
    this.pose();
    this.wobble?.(seconds);
    this.spine?.follow(seconds);
  }

  step() {
    let moving = 0;
    for (const p of this.points) {
      v1.subVectors(p.at, p.old).multiplyScalar(0.994).clampLength(0, 0.14);
      moving = Math.max(moving, v1.lengthSq());
      p.old.copy(p.at);
      p.at.add(v1);
      p.at.y -= GRAVITY * STEP * STEP;
    }
    for (let round = 0; round < 6; round++) {
      for (const { a, b, long, stiff, only } of this.links) {
        v1.subVectors(b.at, a.at);
        const now = v1.length() || 0.0001;
        if (only && now >= long) continue;
        v1.multiplyScalar((now - long) / now * 0.5 * stiff);
        a.at.add(v1);
        b.at.sub(v1);
      }
      for (const { a, b, t, at } of this.holds) {
        v1.lerpVectors(a.at, b.at, t);
        v2.subVectors(at, v1);
        const sum = (1 - t) ** 2 + t ** 2;
        a.at.addScaledVector(v2, (1 - t) / sum);
        b.at.addScaledVector(v2, t / sum);
      }
      for (const p of this.points) {
        const floor = this.floorAt(p.at) + p.thick;
        if (p.at.y >= floor) continue;
        p.at.y = floor;
        const fall = p.old.y - p.at.y;
        p.old.y = p.at.y - Math.min(fall * 0.18, 0.012); // a small bounce
        p.old.x += (p.at.x - p.old.x) * 0.12;
        p.old.z += (p.at.z - p.old.z) * 0.12;
      }
    }
    this.still = moving < 0.0000016 ? this.still + STEP : 0;
  }

  pose() {
    for (const part of this.parts) this.frame(part, (part.now ??= new THREE.Matrix4()));
    for (const { own, part, place } of this.bones) own.matrix.multiplyMatrices(part.now, place);
    this.group.updateMatrixWorld(true);
  }

  /** The nearest spot on it to a hand, or null if it is too far. */
  near(at, reach) {
    let best = null;
    for (const part of this.parts) {
      v1.subVectors(part.b.at, part.a.at);
      const t = THREE.MathUtils.clamp(v2.subVectors(at, part.a.at).dot(v1) / Math.max(v1.lengthSq(), 1e-6), 0, 1);
      const gap = v2.copy(part.a.at).addScaledVector(v1, t).distanceTo(at) - Math.min(part.a.thick, part.b.thick);
      if (gap < reach && (!best || gap < best.gap)) best = { piece: this, a: part.a, b: part.b, t, gap };
    }
    return best;
  }

  sink(amount) {
    this.group.position.y = -amount;
    this.group.updateMatrix();
  }

  remove() {
    this.scene.remove(this.group);
    this.skeleton.dispose();
    this.spine?.spine.dispose();
    this.group.traverse((part) => { if (part.isSkinnedMesh) part.geometry.dispose(); });
  }
}
