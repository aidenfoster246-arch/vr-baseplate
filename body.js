import * as THREE from 'three';
import { TABLE } from './weapons.js?v=27';
import { nearby, solids } from './solids.js?v=27';

// Physics for bodies: joints that pull on each other, fall, and can be grabbed. Everything is in metres and seconds.
const GRAVITY = 9.8;
const STEP = 1 / 90;           // the numbers below are for steps of this long
const SHORT = 1 / 100;         // no step is longer than this
const ROUNDS = 7;              // how often the joints are pulled straight in every step
const SLIPS = 0.55;            // your hand can be this far ahead of what it holds, not more
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const m1 = new THREE.Matrix4(), turning = new THREE.Matrix3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();

/** The joints: name, bone it sits at, how thick he is there, and how heavy it is. */
export const JOINTS = [
  ['pelvis', 'pelvis', 0.13, 5], ['chest', 'spine_03', 0.15, 5], ['neck', 'neck_01', 0.08, 2], ['top', 'head', 0.10, 2.2],
  ['shoulder_l', 'upperarm_l', 0.08, 2.5], ['elbow_l', 'lowerarm_l', 0.05, 1.1], ['wrist_l', 'hand_l', 0.035, 0.7], ['fingers_l', 'middle_02_l', 0.022, 0.6],
  ['shoulder_r', 'upperarm_r', 0.08, 2.5], ['elbow_r', 'lowerarm_r', 0.05, 1.1], ['wrist_r', 'hand_r', 0.035, 0.7], ['fingers_r', 'middle_02_r', 0.022, 0.6],
  ['hip_l', 'thigh_l', 0.11, 3], ['knee_l', 'calf_l', 0.07, 1.8], ['ankle_l', 'foot_l', 0.05, 1.1], ['toes_l', 'ball_l', 0.03, 1.0],
  ['hip_r', 'thigh_r', 0.11, 3], ['knee_r', 'calf_r', 0.07, 1.8], ['ankle_r', 'foot_r', 0.05, 1.1], ['toes_r', 'ball_r', 0.03, 1.0],
];
/** Bones that follow two joints: bone, from, to, and the bone it hangs on. */
const LIMBS = [
  ['upperarm', 'shoulder', 'elbow', 'spine_03'], ['lowerarm', 'elbow', 'wrist', 'upperarm'], ['hand', 'wrist', 'fingers', 'lowerarm'],
  ['thigh', 'hip', 'knee', 'pelvis'], ['calf', 'knee', 'ankle', 'thigh'], ['foot', 'ankle', 'toes', 'calf'],
];
const TORSO = ['pelvis', 'chest', 'neck', 'shoulder_l', 'shoulder_r', 'hip_l', 'hip_r'];
const HEAD_TOP = 0.19;

export class Body {
  /** `rest` has the place of every bone in the rest pose, `size` is how tall he is compared to normal. */
  constructor(bones, rest, size) {
    this.bones = bones;
    this.rest = rest;
    this.size = size;
    this.points = {};
    this.list = [];
    this.links = [];
    this.holds = [];          // { a, b, t, at, power }: a place on his body that follows a point in the room
    this.dt = STEP;           // how long the last step was
    this.still = 0;
    this.light = 1;           // less than 1: he is easier to lift
    this.broken = {};         // 'l' and 'r' arms and legs that bend every way: { arm_l: true, leg_r: true }
    this.halved = false;
    this.walls = [];          // houses and cars close to him
    this.inner = false;       // he only moves himself: muscles can't lift a whole body off the floor
    this.bumps = [];          // joints that hit something hard: { name, speed, table, way }
    this.folded = false;      // his hands are at his own throat, so his elbows point down and to the front
    this.turns = Object.fromEntries(ORDER.map((name) => [name, new THREE.Quaternion()]));
    this.known = {};          // which of those were worked out before, so a limb can go on from there
    this.q = 1;
    this.quiet = 0;
    const half = () => ({ weight: 0, speed: new THREE.Vector3(), middle: new THREE.Vector3(), spin: new THREE.Vector3(), turning: new THREE.Vector3(), heavy: new Float64Array(9) });
    this.whole = [half()];
    this.sides = [half(), half()];   // the upper and the lower half
    this.calm = 0;            // more than 0: somebody holds him, so he swings less
    for (const [name, bone, thick, weight] of JOINTS) {
      const home = new THREE.Vector3().setFromMatrixPosition(rest[bone]);
      if (name === 'top') home.y += HEAD_TOP * size;
      const point = { name, bone, home, at: new THREE.Vector3(), old: new THREE.Vector3(), goal: new THREE.Vector3(), anim: new THREE.Vector3(), thick: thick * size, loose: 1 / weight, on: true, strong: 1, whole: 1 };
      this.points[name] = point;
      this.list.push(point);
    }
    const P = this.points;
    const link = (a, b, stiff = 1, least = 1) => this.links.push({ a: P[a], b: P[b], long: P[a].home.distanceTo(P[b].home), stiff, least, on: true });
    for (let i = 0; i < TORSO.length; i++) for (let j = i + 1; j < TORSO.length; j++) link(TORSO[i], TORSO[j], /hip|pelvis/.test(TORSO[i]) !== /hip|pelvis/.test(TORSO[j]) ? 0.55 : 1);
    link('neck', 'top');
    link('chest', 'top', 0.35, 0.86);
    for (const s of ['l', 'r']) {
      link('shoulder_' + s, 'top', 0.3, 0.8);
      for (const [a, b] of [['shoulder', 'elbow'], ['elbow', 'wrist'], ['wrist', 'fingers'], ['hip', 'knee'], ['knee', 'ankle'], ['ankle', 'toes']]) link(`${a}_${s}`, `${b}_${s}`);
      // these only stop him from folding up too far
      for (const [a, b, least] of [['shoulder', 'wrist', 0.36], ['hip', 'ankle', 0.38], ['elbow', 'fingers', 0.55], ['knee', 'toes', 0.62]]) {
        this.links.push({ a: P[`${a}_${s}`], b: P[`${b}_${s}`], long: P[`${a}_${s}`].home.distanceTo(P[`${b}_${s}`].home), stiff: 0.8, least, on: true, only: 'push' });
      }
      this.links.push({ a: P['elbow_' + s], b: P.chest, long: 0.21 * size, stiff: 0.6, least: 1, on: true, only: 'push' });
      this.links.push({ a: P['wrist_' + s], b: P.chest, long: 0.19 * size, stiff: 0.5, least: 1, on: true, only: 'push' });
      // arms and legs lie against his body, not in it
      for (const [a, b, far] of [['wrist', 'pelvis', 0.13], ['elbow', 'pelvis', 0.15], ['wrist', 'top', 0.13], ['knee', 'chest', 0.23], ['ankle', 'pelvis', 0.20]]) this.links.push({ a: P[`${a}_${s}`], b: P[b], long: far * size, stiff: 0.4, least: 1, on: true, only: 'push' });
    }
    this.links.push({ a: P.knee_l, b: P.knee_r, long: 0.15 * size, stiff: 0.5, least: 1, on: true, only: 'push' });
    this.links.push({ a: P.wrist_l, b: P.wrist_r, long: 0.075 * size, stiff: 0.4, least: 1, on: true, only: 'push' });
    this.links.push({ a: P.ankle_l, b: P.ankle_r, long: 0.11 * size, stiff: 0.5, least: 1, on: true, only: 'push' });
    this.animTurn = {};
  }

  /** Reads where the animation has his joints and bones right now. */
  readGoals() {
    for (const p of this.list) {
      if (!p.on) continue;
      if (p.end) p.anim.copy(p.end).applyMatrix4(this.bones[p.bone].matrixWorld);
      else if (p.name === 'top') p.anim.copy(p.home).applyMatrix4(m1.multiplyMatrices(this.bones.head.matrixWorld, this.inverse('head')));
      else p.anim.setFromMatrixPosition(this.bones[p.bone].matrixWorld);
      p.goal.copy(p.anim);
    }
    for (const name of ORDER) (this.animTurn[name] ??= new THREE.Quaternion()).setFromRotationMatrix(this.bones[name].matrixWorld);
  }

  inverse(name) {
    this.inverses ??= {};
    return (this.inverses[name] ??= this.rest[name].clone().invert());
  }

  /** Starts the physics from how he stands now. `seconds` ago his joints were at the last goals, so he keeps his speed. */
  start(seconds, before) {
    for (const p of this.list) {
      p.at.copy(p.goal);
      p.old.copy(p.goal);
      if (before && seconds > 0) p.old.addScaledVector(v1.subVectors(p.goal, before[p.name] ?? p.goal).clampLength(0, 5 * seconds), -this.dt / seconds);
    }
    this.still = 0;
    this.known = {};
  }

  /** Puts the joints where somebody else's headset says they are. They keep their speed, for when the physics takes over. */
  show(values, count, seconds) {
    this.list.forEach((p, i) => {
      if (!p.on || i >= count) return;
      v1.fromArray(values, i * 3);
      p.old.copy(v1).addScaledVector(v2.subVectors(v1, p.at).clampLength(0, 6 * seconds), -this.dt / seconds);
      p.at.copy(v1);
    });
  }

  /** Pulls what somebody holds to his hand, and the rest along with it. */
  nudge(seconds = STEP) {
    for (const hold of this.holds) this.reach(hold, Math.min(seconds, 0.05));
    for (let round = 0; round < ROUNDS; round++) {
      for (const link of this.links) if (link.on) this.solve(link);
      for (const hold of this.holds) this.pullHold(hold);
    }
  }

  /** Where the joints are right now, also when only the animation moves him. Three numbers for each. */
  places(target) {
    this.list.forEach((p, i) => {
      if (p.end) v1.copy(p.end).applyMatrix4(this.bones[p.bone].matrixWorld);
      else if (p.name === 'top') v1.copy(p.home).applyMatrix4(m1.multiplyMatrices(this.bones.head.matrixWorld, this.inverse('head')));
      else v1.setFromMatrixPosition(this.bones[p.bone].matrixWorld);
      v1.toArray(target, i * 3);
    });
    return this.list.length;
  }

  /** Gives a joint a push, in metres per second. */
  push(name, speed) {
    const p = this.points[name];
    if (p?.on) p.old.addScaledVector(speed, -this.dt);
    this.still = 0;
  }

  /**
   * Moves everything on. `muscle` (0 to 1) is how hard his joints pull towards the animation: 0 is a limp body.
   */
  update(seconds, muscle, floor = 0) {
    nearby((this.points.pelvis ?? this.list[0]).at, 3, this.walls);
    // whole steps in every frame: with steps of a fixed length some frames get one more than others, and then he shakes
    seconds = Math.min(seconds, 0.05);
    const steps = Math.max(Math.ceil(seconds / SHORT - 0.01), 1);
    for (let i = 0; i < steps; i++) this.step(muscle, floor, seconds / steps);
  }

  step(muscle, floor, dt = STEP) {
    let moving = 0, heavy = 0;
    const quick = dt / this.dt, q = dt / STEP;
    this.dt = dt;
    this.q = q;
    // How his whole body moves and turns. Arms and legs calm down compared to that, so he falls like anything else but doesn't flap around
    const parts = this.halved ? this.sides : this.whole;
    this.measure(parts);
    const limp = muscle < 0.05, all = (muscle > 0.05 ? 0.965 - 0.030 * this.calm : this.quiet > 0.25 ? 0.80 : 0.998 - 0.008 * this.calm) ** q, own = (limp ? 0.965 - 0.045 * this.calm : 1 - 0.02 * this.calm) ** q;
    v4.set(0, 0, 0);
    for (const p of this.list) {
      if (!p.on) continue;
      const part = this.halved && p.low ? parts[1] : parts[0];
      v2.subVectors(p.at, part.middle);
      v5.crossVectors(part.turning, v2).add(part.speed);          // how it would move if he were stiff
      v1.subVectors(p.at, p.old).sub(v5).multiplyScalar(own).add(v5).multiplyScalar(all * quick).clampLength(0, 0.16 * q);
      moving = Math.max(moving, v1.lengthSq());
      p.away = (p.away ?? 9) + dt;
      p.old.copy(p.at);
      p.at.add(v1);
      const pull = muscle * p.strong * p.whole;
      if (this.inner) {
        p.at.y -= GRAVITY * dt * dt * this.light;
        heavy += 1 / p.loose;
        if (pull > 0) { v1.subVectors(p.goal, p.at).multiplyScalar(1 - (1 - pull * pull * 0.42) ** q); p.at.add(v1); v4.addScaledVector(v1, 1 / p.loose); }
        continue;
      }
      p.at.y -= GRAVITY * dt * dt * (1 - Math.min(pull * 1.4, 1)) * this.light;
      if (pull > 0) p.at.lerp(p.goal, 1 - (1 - pull * pull * 0.42) ** q);
    }
    if (this.inner && heavy) for (const p of this.list) if (p.on) p.at.addScaledVector(v4, -1 / heavy); // every push has a push back
    if (muscle < 0.7) this.stiffen();
    for (const hold of this.holds) { this.reach(hold, dt); if (hold.grip) this.steer(hold); }
    const pulled = this.holds.length > 0;
    if (pulled) for (const p of this.list) (p.free ??= new THREE.Vector3()).copy(p.at);
    for (let round = 0; round < (pulled ? ROUNDS + 4 : ROUNDS); round++) {
      for (const link of this.links) if (link.on) this.solve(link);
      for (const hold of this.holds) this.pullHold(hold);
      this.bendRight();
      if (muscle < 0.7 && round % 2 === 0) this.limits();
      for (const p of this.list) if (p.on) this.collide(p, floor);
    }
    // flesh gives way: a pull at his joints doesn't make them jump like a spring
    if (pulled) for (const p of this.list) if (p.on) p.old.addScaledVector(v1.subVectors(p.at, p.free), 0.35);
    this.still = moving < 0.0000016 * q * q ? this.still + dt : 0;
    this.quiet = moving < 0.0000045 * q * q && parts.every((part) => !part.weight || part.middle.y < 0.36 * this.size) ? this.quiet + dt : 0; // nearly, and he lies down: then he settles
  }

  /** For each part: where its middle is, how fast that moves, and how it turns as a whole. (All per step.) */
  measure(parts) {
    for (const part of parts) { part.weight = 0; part.speed.set(0, 0, 0); part.middle.set(0, 0, 0); part.spin.set(0, 0, 0); part.turning.set(0, 0, 0); part.heavy.fill(0); }
    const of = (p) => (this.halved && p.low ? parts[1] : parts[0]);
    for (const p of this.list) {
      if (!p.on) continue;
      const part = of(p), m = 1 / p.loose;
      part.weight += m;
      part.speed.addScaledVector(v1.subVectors(p.at, p.old), m);
      part.middle.addScaledVector(p.at, m);
    }
    for (const part of parts) if (part.weight) { part.speed.divideScalar(part.weight); part.middle.divideScalar(part.weight); }
    for (const p of this.list) {
      if (!p.on) continue;
      const part = of(p), m = 1 / p.loose, { x, y, z } = v2.subVectors(p.at, part.middle), h = part.heavy;
      part.spin.addScaledVector(v3.crossVectors(v2, v1.subVectors(p.at, p.old).sub(part.speed)), m);
      h[0] += m * (y * y + z * z); h[1] -= m * x * y; h[2] -= m * x * z; h[4] += m * (x * x + z * z); h[5] -= m * y * z; h[8] += m * (x * x + y * y);
    }
    for (const part of parts) {
      const h = part.heavy;
      if (!part.weight) continue;
      turning.set(h[0] + 0.01, h[1], h[2], h[1], h[4] + 0.01, h[5], h[2], h[5], h[8] + 0.01).invert();
      part.turning.copy(part.spin).applyMatrix3(turning);
    }
  }

  /** Joints of flesh and bone don't swing freely like a puppet's: they slow each other down. */
  stiffen() {
    for (const { a, b, only, on } of this.links) {
      if (!on || only) continue;
      v1.subVectors(a.at, a.old).sub(b.at).add(b.old).multiplyScalar((0.035 + 0.05 * this.calm) * this.q);
      a.old.addScaledVector(v1, a.loose / (a.loose + b.loose));
      b.old.addScaledVector(v1, -b.loose / (a.loose + b.loose));
    }
  }

  solve(link) {
    const { a, b } = link;
    v1.subVectors(b.at, a.at);
    const now = v1.length() || 0.0001;
    let want = link.long;
    if (link.only === 'push') {
      want = link.long * link.least;
      if (now >= want) return;
      const by = Math.min((want - now) * link.stiff, 0.010 * this.q) / now / (a.loose + b.loose); // it gives way softly
      a.at.addScaledVector(v1, -by * a.loose);
      b.at.addScaledVector(v1, by * b.loose);
      return;
    } else if (link.least < 1) {
      if (now >= link.long * link.least && now <= link.long) return;
      want = now < link.long ? link.long * link.least : link.long;
    }
    v1.multiplyScalar((now - want) / now * link.stiff / (a.loose + b.loose));
    a.at.addScaledVector(v1, a.loose);
    b.at.addScaledVector(v1, -b.loose);
  }

  /**
   * A hand that holds him also turns him: what is near your hand keeps the place it had in your hand. `grip` has those joints:
   * { list: [[joint, offset, strength]], turn }, and `turn` is how far your hand has turned since you grabbed him.
   */
  steer(hold) {
    for (const [p, offset, strength] of hold.grip.list) {
      if (!p.on) continue;
      v1.copy(offset).applyQuaternion(hold.grip.turn).add(hold.soft).sub(p.at).multiplyScalar(1 - (1 - strength) ** this.q).clampLength(0, (hold.grip.firm ?? 0.012) * this.q);
      p.at.add(v1);
    }
  }

  /**
   * He is heavy: what you hold doesn't jump to your hand, but comes along as fast as your arms can pull it. `soft` is where that place is
   * now. `strength` is how hard you can pull there, and `sinks` how far his weight pulls your hands down when he hangs on them.
   */
  reach(hold, dt) {
    if (!hold.soft) { hold.soft = new THREE.Vector3().lerpVectors(hold.a.at, hold.b.at, hold.t); hold.going = new THREE.Vector3(); }
    v1.copy(hold.at);
    v1.y -= hold.sinks ?? 0;
    v1.sub(hold.soft);
    if (hold.strength === undefined) { hold.soft.add(v1); return; }            // a blade: exactly where it is
    const far = v1.length();
    if (far > SLIPS) { hold.soft.addScaledVector(v1, 1 - SLIPS / far); v1.multiplyScalar(SLIPS / far); }
    const slow = 0.030 + 0.030 / hold.strength, most = 45 * hold.strength;
    v2.copy(v1).multiplyScalar(1 / (slow * slow)).addScaledVector(hold.going, -2 / slow).clampLength(0, most);
    hold.going.addScaledVector(v2, dt).clampLength(0, 7);
    hold.soft.addScaledVector(hold.going, dt);
    hold.lag = hold.going.length() * 2.2 * slow;                              // it is always this far behind a hand that moves
  }

  /** How fast a joint moves right now. */
  speedOf(name) {
    const p = this.points[name];
    return p.at.distanceTo(p.old) / this.dt;
  }

  /** How far a held point is from the hand that holds it. */
  stretch(hold) {
    return v1.lerpVectors(hold.a.at, hold.b.at, hold.t).distanceTo(hold.at);
  }

  /** Something holds him at a point between two joints. */
  pullHold(hold) {
    const { a, b, t } = hold;
    v1.lerpVectors(a.at, b.at, t);
    v2.subVectors(hold.soft ?? hold.at, v1).multiplyScalar(hold.power ?? 1);
    const wa = (1 - t) * a.loose, wb = t * b.loose;
    const sum = (1 - t) * wa + t * wb || 1;
    a.at.addScaledVector(v2, wa / sum);
    b.at.addScaledVector(v2, wb / sum);
  }

  /** Knees and elbows only bend one way. */
  bendRight() {
    const P = this.points;
    this.frontOf(v3);
    for (const s of ['l', 'r']) {
      if (!this.broken['leg_' + s] && P['ankle_' + s].on && P['knee_' + s].on) this.keepSide(P['hip_' + s], P['knee_' + s], P['ankle_' + s], v3, 1);
      if (!this.folded && !this.broken['arm_' + s] && P['wrist_' + s].on && P['elbow_' + s].on) this.keepSide(P['shoulder_' + s], P['elbow_' + s], P['wrist_' + s], v3, -1);
    }
  }

  /**
   * How far a real person can bend: a thigh goes up to his chest but hardly backwards, legs don't do the splits, an arm doesn't go
   * through his back, and a head stays on its neck. `v3` is the way his body faces.
   */
  limits() {
    const P = this.points;
    this.frontOf(v3);
    v4.subVectors(P.shoulder_l.at, P.shoulder_r.at).normalize();
    for (const s of ['l', 'r']) {
      const side = s === 'l' ? 1 : -1;
      if (!this.broken.spine && !this.halved && P['knee_' + s].on) {
        this.hold(P['hip_' + s], P['knee_' + s], v3, -0.30, 9);
        v5.subVectors(P.hip_l.at, P.hip_r.at).normalize().multiplyScalar(side);
        this.hold(P['hip_' + s], P['knee_' + s], v5, -0.35, 0.72);
      }
      if (P['elbow_' + s].on) {
        this.hold(P['shoulder_' + s], P['elbow_' + s], v3, -0.62, 9);
        v5.copy(v4).multiplyScalar(side);
        this.hold(P['shoulder_' + s], P['elbow_' + s], v5, -0.62, 9);
      }
    }
    if (P.top.on && !this.broken.neck) {
      this.hold(P.neck, P.top, v3, -0.62, 0.78);
      this.hold(P.neck, P.top, v4, -0.62, 0.62);
    }
  }

  /** Keeps joint `b` between `least` and `most` along a direction, seen from joint `a`. Both are parts of the length between them. */
  hold(a, b, way, least, most) {
    v1.subVectors(b.at, a.at);
    const long = a.home.distanceTo(b.home), along = v1.dot(way) / long;
    const off = along < least ? least - along : along > most ? most - along : 0;
    if (!off) return;
    const by = THREE.MathUtils.clamp(off * long * 0.28, -0.006 * this.q, 0.006 * this.q), sum = a.loose + b.loose;
    b.at.addScaledVector(way, by * b.loose / sum);
    a.at.addScaledVector(way, -by * a.loose / sum);
  }

  /** The way his body faces. */
  frontOf(target) {
    const P = this.points;
    v1.subVectors(P.shoulder_l.at, P.shoulder_r.at);
    v2.subVectors(P.neck.at, this.halved ? P.chest.at : P.pelvis.at);
    return target.crossVectors(v1, v2).normalize();
  }

  keepSide(a, b, c, front, side) {
    v1.lerpVectors(a.at, c.at, 0.5);
    v2.subVectors(b.at, v1);
    const out = v2.dot(front) * side;
    if (out >= -0.004) return;
    b.at.addScaledVector(front, Math.min(-out * 0.22, 0.0028 * this.q) * side); // quickly, but not in one jump
  }

  collide(p, floor) {
    for (const box of this.walls) { // houses and cars: he can lie on top of a car too
      const left = p.at.x - box.x0 + p.thick, right = box.x1 + p.thick - p.at.x, near = p.at.z - box.z0 + p.thick, far = box.z1 + p.thick - p.at.z, up = box.high + p.thick - p.at.y;
      if (left <= 0 || right <= 0 || near <= 0 || far <= 0 || up <= 0) continue;
      const least = Math.min(left, right, near, far);
      if (up < 0.14 || (up < least && box.high < 2)) { this.touch(p, box.high, true); continue; }
      if (least === left) p.at.x -= left; else if (least === right) p.at.x += right; else if (least === near) p.at.z -= near; else p.at.z += far;
    }
    if (solids.ring && p.at.y < solids.ring.high) {
      const far = Math.hypot(p.at.x, p.at.z), most = solids.ring.r - p.thick;
      if (far > most && !(solids.ring.doors ?? []).some((door) => Math.abs(p.at.x - door.x) < door.half + 0.3 && p.at.z * door.side > (door.open ? 0 : solids.ring.r + 0.4))) { p.at.x *= most / far; p.at.z *= most / far; }
    }
    const x = p.at.x - TABLE.x, z = p.at.z - TABLE.z;
    const overX = TABLE.width / 2 + p.thick - Math.abs(x), overZ = TABLE.depth / 2 + p.thick - Math.abs(z);
    if (overX > 0 && overZ > 0 && p.at.y < TABLE.height + p.thick) {
      const up = TABLE.height + p.thick - p.at.y;
      if (up < 0.14 || (up < overX && up < overZ)) this.touch(p, TABLE.height, true);
      else if (overX < overZ) { this.bump(p, 'x', -Math.sign(x)); p.at.x += Math.sign(x) * overX; }
      else { this.bump(p, 'z', -Math.sign(z)); p.at.z += Math.sign(z) * overZ; }
    }
    if (p.at.y < floor + p.thick) this.touch(p, floor);
  }

  /** Remembers how hard a joint runs into something. It counts once, until it has been away from it for a moment. */
  bump(p, axis, sign) {
    const speed = (p.at[axis] - p.old[axis]) * sign / this.dt;
    if (speed > 1 && (p.away ?? 9) > 0.05 && this.bumps.length < 12) this.bumps.push({ name: p.name, speed, table: axis !== 'y' || p.at.y > TABLE.height * 0.7, way: new THREE.Vector3().setComponent('xyz'.indexOf(axis), sign) });
    p.away = 0;
  }

  touch(p, height, table = false) {
    this.bump(p, 'y', -1);
    p.at.y = height + p.thick;
    p.old.y = Math.min(p.old.y, p.at.y + 0.0004); // hardly any bounce
    // it scrapes over the ground, and when it is slow it stays where it is
    const slides = Math.hypot(p.at.x - p.old.x, p.at.z - p.old.z) < 0.0032 * this.q ? 0.9 : 1 - 0.74 ** this.q;
    p.old.x += (p.at.x - p.old.x) * slides;
    p.old.z += (p.at.z - p.old.z) * slides;
  }

  /** A bone breaks: from there on he can't use it any more, and it bends every way. `part` is arm_l, arm_r, leg_l, leg_r or spine. */
  snap(part) {
    this.broken[part] = true;
    const [kind, s] = part.split('_');
    const limp = kind === 'arm' ? ['wrist_' + s, 'fingers_' + s] : kind === 'leg' ? ['ankle_' + s, 'toes_' + s] : ['hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r', 'toes_l', 'toes_r'];
    for (const name of limp) this.points[name].whole = 0.03;
    if (kind !== 'spine') this.points[(kind === 'arm' ? 'elbow_' : 'knee_') + s].whole = 0.4;
    for (const link of this.links) { // nothing stops it from folding any more
      if (link.only && ((kind === 'arm' && [link.a.name, link.b.name].join() === `shoulder_${s},wrist_${s}`) || (kind === 'leg' && [link.a.name, link.b.name].join() === `hip_${s},ankle_${s}`))) link.on = false;
      const across = /pelvis|hip/.test(link.a.name) !== /pelvis|hip/.test(link.b.name) && TORSO.includes(link.a.name) && TORSO.includes(link.b.name);
      if (kind === 'spine' && across) { link.stiff = 0.3; link.least = 0.42; }
    }
  }

  /** He is cut in half. `low` and `high` are the two ends in the rest pose, on the bones `lowBone` and `highBone`. */
  halve(low, high, lowBone, highBone) {
    const isLow = (name) => /pelvis|hip|knee|ankle|toes/.test(name);
    for (const p of this.list) p.low = isLow(p.name);
    for (const link of this.links) if (isLow(link.a.name) !== isLow(link.b.name)) link.on = false;
    for (const [name, home, bone, tied] of [['waist_low', low, lowBone, ['pelvis', 'hip_l', 'hip_r']], ['waist_high', high, highBone, ['chest', 'neck', 'shoulder_l', 'shoulder_r']]]) {
      const end = home.clone().applyMatrix4(this.inverse(bone));
      const at = end.clone().applyMatrix4(this.bones[bone].matrixWorld);
      const near = this.points[tied[0]];
      const point = { name, bone, home: home.clone(), end, at, old: at.clone().sub(near.at).add(near.old), goal: at.clone(), anim: at.clone(), thick: 0.11 * this.size, loose: 1 / 4, on: true, strong: 0, whole: 1, low: name === 'waist_low' };
      this.points[name] = point;
      this.list.push(point);
      for (const other of tied) this.links.push({ a: point, b: this.points[other], long: home.distanceTo(this.points[other].home), stiff: 1, least: 1, on: true });
    }
    this.halved = true;
    this.highBone = highBone;
    this.still = 0;
  }

  /** Puts the bones where the joints are. `amount` mixes between the animation (0) and the physics (1). */
  pose(amount) {
    const P = this.points;
    const D = this.turns;       // how far each bone has turned away from the animation
    this.torso(P.hip_l, P.hip_r, P.pelvis, this.halved ? P.waist_low : P.chest, D.pelvis);
    this.torso(P.shoulder_l, P.shoulder_r, P.chest, P.neck, D.spine_03);
    if (this.halved) {
      D.spine_01.copy(this.highBone === 'spine_01' ? D.spine_03 : D.pelvis);
      D.spine_02.copy(D.spine_03);
    } else {
      D.spine_01.slerpQuaternions(D.pelvis, D.spine_03, 0.33);
      D.spine_02.slerpQuaternions(D.pelvis, D.spine_03, 0.68);
    }
    if (P.top.on) {
      this.aim(D.head, D.spine_03, P.neck, P.top, 'head');
      D.neck_01.slerpQuaternions(D.spine_03, D.head, 0.5);
    } else D.neck_01.copy(D.spine_03);
    for (const s of ['l', 'r']) {
      for (const [bone, from, to, parent] of LIMBS) {
        const a = P[`${from}_${s}`], b = P[`${to}_${s}`];
        const hangsOn = D[parent.startsWith('spine') || parent === 'pelvis' ? parent : `${parent}_${s}`];
        if (a.on && b.on) this.aim(D[`${bone}_${s}`], hangsOn, a, b, `${bone}_${s}`);
        else D[`${bone}_${s}`].copy(hangsOn);
      }
    }
    // write them into the skeleton, from the hips outwards
    const pelvis = this.bones.pelvis;
    m1.copy(pelvis.parent.matrixWorld).invert();
    pelvis.position.lerp(v1.copy(P.pelvis.at).applyMatrix4(m1), amount);
    pelvis.updateMatrixWorld(true);
    for (const name of ORDER) {
      const bone = this.bones[name];
      q1.setFromRotationMatrix(bone.parent.matrixWorld).invert();
      q2.multiplyQuaternions(D[name], this.animTurn[name]);
      bone.quaternion.slerp(q3.multiplyQuaternions(q1, q2), amount);
      if (this.halved && name === this.highBone) { // the upper half goes its own way
        bone.updateMatrixWorld(true);
        v1.setFromMatrixPosition(this.bones.spine_03.matrixWorld).sub(v2.setFromMatrixPosition(bone.matrixWorld));
        bone.position.copy(v2.copy(P.chest.at).sub(v1).applyMatrix4(m1.copy(bone.parent.matrixWorld).invert()));
      }
      bone.updateMatrixWorld(true);
    }
  }

  /** How far a part of his body with a left and a right side has turned away from the animation. */
  torso(left, right, low, high, target) {
    this.frame(left.at, right.at, low.at, high.at, q1);
    this.frame(left.anim, right.anim, low.anim, high.anim, q2);
    return target.multiplyQuaternions(q1, q2.invert());
  }

  frame(left, right, low, high, target) {
    v1.subVectors(left, right).normalize();
    v2.subVectors(high, low);
    v3.crossVectors(v1, v2).normalize();
    v2.crossVectors(v3, v1);
    return target.setFromRotationMatrix(m1.makeBasis(v1, v2, v3));
  }

  /** Turns a bone along with the one it hangs on, and then so it points from joint `a` to `b`. */
  aim(target, hangsOn, a, b, name = null) {
    v1.subVectors(b.anim, a.anim).normalize();
    v2.subVectors(b.at, a.at).normalize();
    v3.copy(v1).applyQuaternion(hangsOn);
    const same = v3.dot(v2);
    q1.setFromUnitVectors(v3, v2).multiply(hangsOn);                       // the shortest way from the bone it hangs on
    if (!name || !this.known[name]) { if (name) this.known[name] = true; return target.copy(q1); }
    // When it points nearly the other way, the shortest way can suddenly be another one, and his foot would flip around. So it goes
    // on from where it was, and only slowly turns around its own length to where it should be.
    v3.copy(v1).applyQuaternion(target);
    target.premultiply(q2.setFromUnitVectors(v3, v2));
    q3.copy(q1).multiply(q2.copy(target).invert());                         // what is left is a turn around its own length
    if (q3.w < 0) q3.set(-q3.x, -q3.y, -q3.z, -q3.w);
    const twist = 2 * Math.atan2(q3.x * v2.x + q3.y * v2.y + q3.z * v2.z, q3.w), quick = THREE.MathUtils.smoothstep(same, -0.75, 0.1);
    return target.premultiply(q2.setFromAxisAngle(v2, THREE.MathUtils.clamp(twist * 0.22, -0.16, 0.16) * quick)).normalize();
  }

  /**
   * Takes off everything past a cut. `bone` is the bone that is cut and `home` where the cut is in the rest pose,
   * or null if it came off right at the joint.
   */
  lose(boneName, home) {
    const [, bone, s] = boneName.match(/^(.*?)(?:_([lr]))?$/);
    const off = (point) => {
      point.on = false;
      for (const link of this.links) if (link.a === point || link.b === point) link.on = false;
      this.holds = this.holds.filter((hold) => hold.a !== point && hold.b !== point);
    };
    if (bone === 'head' || bone === 'neck_01') off(this.points.top);
    const chain = CHAINS.find((one) => one.includes(bone));
    if (!chain) return;
    const joints = bone in ARM ? ['shoulder', 'elbow', 'wrist', 'fingers'] : ['hip', 'knee', 'ankle', 'toes'];
    const i = chain.indexOf(bone);
    const end = this.points[`${joints[i + 1]}_${s}`];
    for (let k = i + (home ? 2 : 1); k < joints.length; k++) off(this.points[`${joints[k]}_${s}`]);
    if (home && end.on) {
      const from = this.points[`${joints[i]}_${s}`];
      end.bone = boneName;
      end.home = home.clone();
      end.end = home.clone().applyMatrix4(this.inverse(boneName));
      end.thick = Math.min(end.thick, 0.05);
      const way = end.at.clone().sub(from.at).setLength(from.home.distanceTo(home));
      const moving = end.at.clone().sub(end.old);
      end.at.copy(from.at).add(way);
      end.old.copy(end.at).sub(moving);
      for (const link of this.links) {
        if (link.a !== end && link.b !== end) continue;
        if (link.only) link.on = false;
        else link.long = link.a.home.distanceTo(link.b.home);
      }
    }
    this.still = 0;
  }

  /** The two joints a bone runs between, or null. */
  ends(boneName) {
    const [, bone, s] = boneName.match(/^(.*?)(?:_([lr]))?$/);
    if (/^(index|middle|ring|pinky|thumb)/.test(bone)) return [this.points['wrist_' + s], this.points['fingers_' + s]];
    const limb = LIMBS.find((one) => one[0] === bone);
    if (limb) return [this.points[`${limb[1]}_${s}`], this.points[`${limb[2]}_${s}`]];
    if (bone === 'head' || bone === 'neck_01' || bone === 'neck') return [this.points.neck, this.points.top];
    if (this.halved && /pelvis|spine_01/.test(boneName)) return [this.points.pelvis, this.points.waist_low];
    if (/clavicle/.test(bone)) return [this.points.chest, this.points['shoulder_' + s]];
    return /pelvis|spine_01/.test(boneName) ? [this.points.pelvis, this.points.chest] : [this.points.chest, this.points.neck];
  }
}

const ARM = { upperarm: 1, lowerarm: 1, hand: 1 };
const CHAINS = [['upperarm', 'lowerarm', 'hand'], ['thigh', 'calf', 'foot']];
const ORDER = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  ...['l', 'r'].flatMap((s) => ['upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot'].map((bone) => `${bone}_${s}`))];
