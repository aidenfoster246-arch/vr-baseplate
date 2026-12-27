import * as THREE from 'three';

// A part that came off: it falls, rolls, bends at its joints, and you can pick it up. Everything is in metres.
const GRAVITY = 9.8;
const STEP = 1 / 90;           // the numbers below are for steps of this long
const SHORT = 1 / 100;         // no step is longer than this
const CLOSES = 0.13;           // seconds until it lies in your hand
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();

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
    this.dt = STEP;           // how long the last step was
    this.still = 0;
    this.age = 0;

    const point = (at, size) => {
      const p = { at: at.clone(), old: at.clone().addScaledVector(speed, -STEP), thick: size, fixed: 0 };
      p.old.addScaledVector(v1.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5), STEP * 0.25);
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
    // Whole steps in every frame: with steps of a fixed length some frames get one more than others, and that shakes.
    seconds = Math.min(seconds, 0.05);
    const steps = Math.max(Math.ceil(seconds / SHORT - 0.01), 1);
    for (const hold of this.holds) this.follow(hold, seconds);
    for (let i = 1; i <= steps; i++) this.step(seconds / steps, i / steps);
    this.pose();
    this.wobble?.(seconds, this.holds.length > 0);
    this.spine?.follow(seconds);
  }

  /**
   * A hand takes it: `link` has the place (`a`, `b` and `t`) and `at`, where that hand is. From now on the part in your hand keeps the
   * place and the turn it had when you took it, like something you really hold. The rest hangs on it.
   */
  hold(link, hand = null) {
    link.part = this.parts.find((one) => one.a === link.a && one.b === link.b) ?? this.parts[0];
    link.hand = hand?.getWorldQuaternion ? hand : null;
    const place = v1.lerpVectors(link.a.at, link.b.at, link.t), back = link.hand ? link.hand.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion();
    link.grip = [link.part.a, link.part.b, link.part.side, link.part.up].map((p) => ({ p, from: p.at.clone().sub(place).applyQuaternion(back), was: p.at.clone(), goal: p.at.clone() }));
    link.slack = place.clone().sub(link.at).applyQuaternion(back); // the last bit between it and your hand, which closes quickly
    link.closed = 0;
    this.holds.push(link);
    this.still = 0;
  }

  /** Where the part in this hand has to be at the end of this frame. */
  follow(link, seconds) {
    link.closed = Math.min(link.closed + seconds / CLOSES, 1);
    const open = (1 - link.closed) ** 2;
    if (link.hand) link.hand.getWorldQuaternion(q1);
    for (const one of link.grip) {
      one.was.copy(one.p.at);
      one.goal.copy(link.slack).multiplyScalar(open).add(one.from);
      if (link.hand) one.goal.applyQuaternion(q1);
      else one.goal.subVectors(one.p.at, v1.lerpVectors(link.a.at, link.b.at, link.t)); // nobody knows how that hand is turned: it hangs
      one.goal.add(link.at);
      one.goal.y = Math.max(one.goal.y, this.floorAt(one.goal) + Math.min(one.p.thick, 0.012));
    }
  }

  step(dt, part) {
    let moving = 0;
    const quick = dt / this.dt, q = dt / STEP, held = this.holds.length > 0;
    this.dt = dt;
    const slows = (held ? 0.975 : 0.992) ** q, drags = 1 - 0.70 ** q;
    for (const p of this.points) {
      p.fixed = 0;
      v1.subVectors(p.at, p.old).multiplyScalar(quick * slows).clampLength(0, 0.14 * q);
      moving = Math.max(moving, v1.lengthSq());
      p.old.copy(p.at);
      p.at.add(v1);
      p.at.y -= GRAVITY * dt * dt;
    }
    // what is in your hand goes where your hand goes. With a second hand on it, that one pulls as well as it can
    this.holds.forEach(({ grip }, i) => {
      for (const { p, was, goal } of grip) {
        v1.lerpVectors(was, goal, part);
        if (i === 0) { p.at.copy(v1); p.fixed = 1; } else if (!p.fixed) p.at.lerp(v1, 0.8);
      }
    });
    // joints of flesh and bone don't swing freely
    for (const { a, b, only } of this.links) {
      if (only) continue;
      v1.subVectors(a.at, a.old).sub(b.at).add(b.old).multiplyScalar((held ? 0.10 : 0.03) * q);
      if (!a.fixed) a.old.add(v1);
      if (!b.fixed) b.old.sub(v1);
    }
    for (let round = 0; round < 7; round++) {
      for (const { a, b, long, stiff, only } of this.links) {
        const wa = a.fixed ? 0 : 1, wb = b.fixed ? 0 : 1;
        if (!wa && !wb) continue;
        v1.subVectors(b.at, a.at);
        const now = v1.length() || 0.0001;
        if (only && now >= long) continue;
        v1.multiplyScalar((now - long) / now / (wa + wb) * stiff);
        a.at.addScaledVector(v1, wa);
        b.at.addScaledVector(v1, -wb);
      }
      for (const p of this.points) {
        if (p.fixed) continue;
        const floor = this.floorAt(p.at) + p.thick;
        if (p.at.y >= floor) continue;
        p.at.y = floor;
        const fall = p.old.y - p.at.y;
        p.old.y = p.at.y - Math.min(fall * 0.12, 0.008 * q); // a small bounce
        const slides = round ? 0 : Math.hypot(p.at.x - p.old.x, p.at.z - p.old.z) < 0.0028 * q ? 1 : drags; // it grips the ground
        p.old.x += (p.at.x - p.old.x) * slides;
        p.old.z += (p.at.z - p.old.z) * slides;
      }
    }
    this.still = moving < 0.0000022 * q * q ? this.still + dt : 0;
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
