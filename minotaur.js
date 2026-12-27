import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { TABLE, crossing } from './weapons.js?v=23';

// How the Minotaur fights: a boss of three metres with an axe in each hand. The rest of him (bleeding, wounds, falling, dying) works
// like everybody else, in enemy.js. Everything is in metres and seconds.
const WALKS = 1.18, CHARGES = 5.0;    // these match his steps in the animations
const TURNS = 2.3;                    // how quickly he turns to you (radians per second)
const POISE = 150;                    // how much he can take before he loses his balance
const RECOVERS = 13;                  // how much of that comes back every second
const RAGES_AT = 0.55;                // below this part of his health he gets angry: faster, and more attacks in a row
const GRIP = 0.56;                    // where he holds the axe, from its lower end
const HEAD_AT = 1.42;                 // and where its blades are
const BLADE = 0.345;                  // how far a blade reaches to the side

/*
 * from, to: when the axes (or his horns) can hit    sides: with which hands     damage: of 100, without a block
 * near, far: how far away you are when he does this  force: how hard it is to stop    often: how much he likes it
 */
export const ATTACKS = {
  ChopR: { sides: 'r', from: 0.92, to: 1.24, damage: 40, near: 1.3, far: 3.2, force: 0.86, often: 3 },
  ChopL: { sides: 'l', from: 0.92, to: 1.24, damage: 40, near: 1.3, far: 3.2, force: 0.86, often: 3 },
  SweepR: { sides: 'r', from: 0.82, to: 1.16, damage: 32, near: 1.2, far: 3.1, force: 0.74, often: 3 },
  SweepL: { sides: 'l', from: 0.82, to: 1.16, damage: 32, near: 1.2, far: 3.1, force: 0.74, often: 3 },
  CrossB: { sides: 'lr', from: 0.92, to: 1.20, damage: 46, near: 1.5, far: 3.0, force: 1.05, often: 1.6 },
  Slam: { sides: 'lr', from: 1.12, to: 1.36, damage: 54, near: 1.4, far: 3.1, force: 1.25, often: 1.4, ground: 1.30 },
  Toss: { sides: '', from: 0.58, to: 0.92, damage: 32, near: 0, far: 1.75, force: 9, often: 2.4, horns: true },
  Stomp: { sides: '', from: 0.78, to: 0.86, damage: 20, near: 0, far: 1.9, force: 9, often: 1.6, ground: 0.80 },
};

let model = null;
const loadAxe = () => (model ??= new GLTFLoader().loadAsync('./models/weapons/minoaxe.glb').then(({ scene }) => scene));

const p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), between = new THREE.Vector3();
/** The two nearest points of the lines a-b and c-d, and how far apart they are. */
function nearest(a, b, c, d, onOne, onTwo) {
  p1.subVectors(b, a);
  p2.subVectors(d, c);
  between.subVectors(a, c);
  const aa = Math.max(p1.dot(p1), 1e-8), ee = Math.max(p2.dot(p2), 1e-8), f = p2.dot(between), cc = p1.dot(between), bb = p1.dot(p2), under = aa * ee - bb * bb;
  let s = under > 1e-8 ? THREE.MathUtils.clamp((bb * f - cc * ee) / under, 0, 1) : 0, t = (bb * s + f) / ee;
  if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-cc / aa, 0, 1); } else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((bb - cc) / aa, 0, 1); }
  onOne.copy(a).addScaledVector(p1, s);
  onTwo.copy(c).addScaledVector(p2, t);
  return onOne.distanceTo(onTwo);
}

/** `him` is what he can use of enemy.js: his bones, and what he can do. */
export function makeBrain(him) {
  const { bones, rest, restInverse } = him;
  const axes = {};
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3(), way = new THREE.Vector3();
  let attack = null;             // the name of what he is doing
  let hits = null;               // who was hit by this attack already
  let grounded = false;
  let breather = 1.2;
  let poise = POISE;
  let raging = false, greeted = false;
  let next = null, last = null;
  let reels = 0;                 // seconds he is open, after a good block or a lot of damage
  let growls = 3;
  let steady = 0;                // seconds he can't lose his balance again
  let slack = 0;                 // this attack was blocked: it does nothing any more
  let ran = 0, since = 0;
  const hooves = { l: 0, r: 0 };

  // ---- his axes hang on the bones of his hands
  for (const s of ['l', 'r']) {
    const at = (name) => new THREE.Vector3().setFromMatrixPosition(rest[`${name}_${s}`]);
    const wrist = at('hand'), index = at('index_01'), pinky = at('pinky_01'), middle = at('middle_01');
    const fingers = middle.clone().sub(wrist).normalize(), across = index.clone().sub(pinky);
    across.addScaledVector(fingers, -across.dot(fingers)).normalize();
    const palm = new THREE.Vector3().crossVectors(across, fingers);
    if (at('index_03').sub(index).dot(palm) + at('ring_03').sub(at('ring_01')).dot(palm) < 0) palm.negate();
    const grip = index.add(pinky).multiplyScalar(0.5).addScaledVector(palm, 0.050).addScaledVector(fingers, 0.018);
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.matrix.makeBasis(fingers, across, new THREE.Vector3().crossVectors(fingers, across)).setPosition(grip.addScaledVector(across, -GRIP)).premultiply(restInverse[`hand_${s}`]);
    bones[`hand_${s}`].add(holder);
    const line = () => ({ low: new THREE.Vector3(), high: new THREE.Vector3(), one: new THREE.Vector3(), two: new THREE.Vector3() });
    axes[s] = { holder, now: line(), was: line(), speed: new THREE.Vector3(), held: true, fresh: 0 };
  }
  loadAxe().then((axe) => {
    for (const one of Object.values(axes)) {
      const copy = axe.clone();
      copy.traverse((part) => { if (part.isMesh) { part.castShadow = part.receiveShadow = true; part.frustumCulled = false; } });
      one.holder.add(copy);
    }
  });

  /** Where the axes are now: the handle from `low` to `high`, and the blades from `one` to `two`. */
  function follow(seconds) {
    for (const [s, axe] of Object.entries(axes)) {
      if (!axe.held) continue;
      const { now, was, holder } = axe;
      for (const key of ['low', 'high', 'one', 'two']) was[key].copy(now[key]);
      holder.updateWorldMatrix(true, false);
      now.low.set(0, GRIP + 0.14, 0).applyMatrix4(holder.matrixWorld);
      now.high.set(0, HEAD_AT + 0.30, 0).applyMatrix4(holder.matrixWorld);
      now.one.set(-BLADE, HEAD_AT, 0).applyMatrix4(holder.matrixWorld);
      now.two.set(BLADE, HEAD_AT, 0).applyMatrix4(holder.matrixWorld);
      axe.fresh += 1;
      if (axe.fresh < 3) for (const key of ['low', 'high', 'one', 'two']) was[key].copy(now[key]);
      axe.speed.subVectors(now.one, was.one).add(v1.subVectors(now.two, was.two)).multiplyScalar(0.5 / Math.max(seconds, 0.004));
      const quick = axe.speed.length();
      if (quick > 7 && since > 0.3) { since = 0; him.noise('swish', now.high, 1.4, 0.55); }
      if (him.broken(s)) letGo(s);
    }
    since += seconds;
  }

  /** He loses an axe. It falls, and you can pick it up. */
  function letGo(s) {
    const axe = axes[s];
    if (!axe.held) return;
    axe.held = false;
    axe.holder.updateWorldMatrix(true, false);
    him.drop(axe.holder.matrixWorld.clone(), axe.speed.clone().clampLength(0, 4));
    axe.holder.parent?.remove(axe.holder);
  }

  function start(name) {
    attack = last = name;
    hits = new Set();
    grounded = false;
    slack = 0;
    ran = 0;
    him.play(name, 0.16, raging && name !== 'Roar' ? 1.2 : 1);
    him.enter('punching');
    if (name === 'Roar') him.say('roar', him.place('head', v1), 1.4);
    else if (name === 'Run') him.say('roar', him.place('head', v1), 1.1, 1.25);
    else if (Math.random() < 0.6) him.say('growl', him.place('head', v1), 0.9);
  }

  function choose(distance, aside) {
    const fits = Object.entries(ATTACKS).filter(([name, one]) => distance >= one.near && distance <= one.far && name !== last && [...one.sides].every((s) => axes[s].held));
    if (Math.abs(aside) > 0.9) return distance < 2 ? 'Stomp' : null;
    if (!fits.length) return null;
    let left = Math.random() * fits.reduce((sum, [, one]) => sum + one.often, 0);
    return (fits.find(([, one]) => (left -= one.often) <= 0) ?? fits[0])[0];
  }

  /** He loses his balance: he reels, and his head comes down to where you can reach it. */
  function reel(long = 2.2) {
    poise = POISE;
    attack = next = null;
    steady = long + 6;
    reels = long;
    him.play('Stagger', 0.10);
    him.enter('hurt');
    him.say('beastpain', him.place('head', v1), 1.3);
    him.shake(0.35);
  }

  /** Whether a line hits somebody: his head, his body or his legs. Returns the place, or null. */
  function meets(a, b, thick, target) {
    const { at, zone } = target;
    if (nearest(a, b, v2.copy(at).setY(at.y - 0.04), v3.copy(at).setY(at.y + 0.06), v4, v5) < thick + 0.12) return 'head';
    const chest = zone('chest', v2)?.clone() ?? v2.copy(at).setY(at.y - 0.35).clone(), belly = zone('belly', v3)?.clone() ?? v3.copy(at).setY(at.y - 0.7).clone();
    if (nearest(a, b, chest, belly, v4, v5) < thick + 0.17) return v5.distanceTo(chest) < v5.distanceTo(belly) ? 'chest' : 'belly';
    if (nearest(a, b, belly, chest.set(belly.x, 0.1, belly.z), v4, v5) < thick + 0.13) return 'belly';
    return null;
  }

  /** One of his axes meets a weapon you hold in its way. Returns how much of the hit still gets through, or null if it met nothing. */
  function blocked(line, before, how, target) {
    for (const guard of target.guards?.() ?? []) {
      for (let k = 1; k <= 4; k++) {
        for (const [one, two, thick] of [['low', 'high', 0.05], ['one', 'two', 0.10]]) {
          const a = v1.lerpVectors(before[one], line[one], k / 4), b = way.lerpVectors(before[two], line[two], k / 4);
          if (nearest(a, b, guard.from, guard.to, v4, v5) > thick + 0.045) continue;
          const strength = guard.strength + Math.random() * 0.18;
          const held = strength >= how.force;
          him.clash(v4.clone(), held ? 1 : 0.8, guard, line === axes.l.now ? axes.l.speed : axes.r.speed);
          return held ? 0 : THREE.MathUtils.clamp(1 - 0.75 * strength / how.force, 0.2, 0.7);
        }
      }
    }
    return null;
  }

  function strike(name, how, time, target, seconds) {
    if (slack || time < how.from || time - seconds > how.to || hits.has(target)) return;
    for (const s of how.sides) {
      const { now, was, speed, held } = axes[s];
      if (!held || speed.length() < 2.2) continue;
      const through = blocked(now, was, how, target);
      if (through === 0) { // stopped: the axe bounces off, and that costs him his balance
        slack = 1;
        poise -= 62;
        if (poise <= 0 && steady <= 0) return reel(2.4);
        next = null;
        him.play('Flinch', 0.06, 0.9);
        reels = 0.55;
        attack = null;
        return him.enter('hurt');
      }
      for (let k = 1; k <= 4; k++) {
        const where = meets(v1.lerpVectors(was.low, now.low, k / 4).clone(), way.lerpVectors(was.high, now.high, k / 4).clone(), 0.05, target)
          ?? meets(v1.lerpVectors(was.one, now.one, k / 4).clone(), way.lerpVectors(was.two, now.two, k / 4).clone(), 0.09, target);
        if (!where) continue;
        hits.add(target);
        target.hit(how.damage * (through ?? 1) * him.person.power * (where === 'head' ? 1.25 : 1), where, him.body.position, 2.6 * (through ?? 1), true);
        him.say('cut', target.at, 1.2, 0.8);
        return;
      }
      if (through !== null) { // the block was too weak: it only slowed the axe down
        hits.add(target);
        target.hit(how.damage * through * him.person.power, 'chest', him.body.position, 3);
        return;
      }
    }
    if (how.horns) {
      him.horn(v1);
      if (v1.distanceTo(v2.copy(target.at).setY(Math.min(target.at.y - 0.3, v1.y))) < 0.72) {
        hits.add(target);
        target.hit(how.damage * him.person.power, 'chest', him.body.position, 5);
        him.say('smash', target.at, 1.3, 0.8);
      }
    }
  }

  /** The ground shakes: from an axe, or from his hoof. */
  function pound(name, target) {
    grounded = true;
    if (name === 'Slam') v1.addVectors(axes.l.now.high, axes.r.now.high).multiplyScalar(0.5);
    else him.place('ball_r', v1);
    him.pound(v1, name === 'Slam' ? 1.5 : 1.2, name === 'Slam' ? 1 : 0.7);
    him.say('crunch', v1, 0.7, 0.6);
    const far = Math.hypot(target.at.x - v1.x, target.at.z - v1.z), wide = name === 'Slam' ? 1.7 : 2.0;
    if (far < wide && !hits.has(target)) {
      hits.add(target);
      target.hit((name === 'Slam' ? 26 : ATTACKS.Stomp.damage) * him.person.power * (1.15 - 0.6 * far / wide), 'belly', him.body.position, 3.6);
    }
  }

  const turnTo = (seconds, facing, quick) => {
    const gap = THREE.MathUtils.euclideanModulo(facing - him.yaw + Math.PI, Math.PI * 2) - Math.PI;
    him.yaw += THREE.MathUtils.clamp(gap, -seconds * quick, seconds * quick);
    return gap;
  };

  /** What he does while he stands. Returns how fast he wants to walk. */
  function think(seconds, distance, facing, target) {
    const angry = raging ? 1.2 : 1;
    breather -= seconds * angry;
    steady -= seconds;
    poise = Math.min(poise + RECOVERS * seconds, POISE);
    if ((growls -= seconds) < 0) { growls = 3 + Math.random() * 5; if (!attack) him.say('growl', him.place('head', v1), 0.7); }
    if (!raging && him.health < him.person.health * RAGES_AT && him.state === 'hunting') {
      raging = true;
      him.glow(1);
      start('Roar');
    }
    if (him.state === 'hurt') {
      if (him.clock > (reels || 0.3)) { reels = 0; breather = 0.25; him.enter('hunting'); }
      return 0;
    }
    if (him.state === 'hunting') {
      const aside = turnTo(seconds, facing, TURNS * angry);
      if (!greeted) { greeted = true; start('Roar'); return 0; }
      if (next && distance < ATTACKS[next].far + 0.3) { const now = next; next = null; start(now); return 0; }
      next = null;
      if (him.free !== false && distance > 4.2 && breather < 0 && Math.abs(aside) < 0.35 && Math.random() < seconds * (distance > 7 ? 1.4 : 0.5)) { start('Run'); return CHARGES; }
      if (breather < 0 && Math.abs(aside) < 1.2) {
        const name = choose(distance, aside);
        if (name) {
          start(name);
          if (Math.random() < (raging ? 0.65 : 0.25)) next = choose(Math.min(distance, 2.4), 0);
          return 0;
        }
      }
      const wanted = distance > 2.35 ? WALKS * (distance > 5 ? 1.35 : 1) * angry : distance < 1.25 ? -0.7 : 0;
      if (wanted) him.play('Walk', 0.25, wanted / WALKS); else him.play('Idle', 0.3, angry);
      return wanted;
    }
    if (him.state !== 'punching') return 0;

    const speed = raging && attack !== 'Roar' ? 1.2 : 1, time = him.clock * speed;
    if (attack === 'Run') { // his horns first
      ran += CHARGES * seconds;
      const aside = turnTo(seconds, facing, 0.75);
      him.horn(v1);
      if (!hits.has(target) && v1.distanceTo(v2.copy(target.at).setY(v1.y)) < 0.85) {
        hits.add(target);
        target.hit(44 * him.person.power, 'chest', him.body.position, 7);
        him.say('smash', target.at, 1.4, 0.75);
        him.shake(0.8);
      }
      const { x, z } = him.body.position;
      if (Math.abs(x - TABLE.x) < TABLE.width / 2 + 0.55 && Math.abs(z - TABLE.z) < TABLE.depth / 2 + 0.55) { // straight into the table
        him.say('crunch', v1, 1.2, 0.7);
        reel(2.4);
        return 0;
      }
      if (Math.abs(aside) > 1.4 || him.clock > 3.4 || him.atEdge()) { attack = null; breather = 0.7; him.enter('hunting'); }
      return CHARGES * angry;
    }
    if (attack === 'Roar') {
      him.face(him.clock > 0.7 && him.clock < 2.3 ? 1 : 0);
      if (him.clock > 0.8 && him.clock - seconds <= 0.8) him.shake(0.5);
      if (him.clock > 2.6) { attack = null; breather = 0.2; him.enter('hunting'); }
      return 0;
    }
    const how = ATTACKS[attack];
    if (time < how.from - 0.10) turnTo(seconds, facing, time < how.from * 0.6 ? 2.2 : 1.1);
    if (time > how.from - 0.15 && time < how.to) him.face(0.7);
    strike(attack, how, time, target, seconds * speed);
    if (him.state !== 'punching') return 0;
    if (how.ground && !grounded && time >= how.ground) pound(attack, target);
    const long = him.actions[attack].getClip().duration;
    if (time >= (next ? long * 0.72 : long * 0.97)) {
      attack = null;
      breather = next ? 0 : 0.45 + Math.random() * (raging ? 0.5 : 1.0);
      him.enter('hunting');
      return 0;
    }
    const ideal = how.horns || attack === 'Stomp' ? 1.0 : 2.05;
    return time < how.from + 0.05 ? THREE.MathUtils.clamp((distance - ideal) * 2.4, -0.7, 1.9) : 0;
  }

  return {
    axes, think, follow, reel, letGo,
    get attack() { return attack; },
    get raging() { return raging; },
    get poise() { return poise; },
    get open() { return reels > 1; },
    /** Something hit him. He mostly just goes on, but it adds up. */
    hit(level, amount) {
      poise -= amount * 0.55 + level * 9;
      if (Math.random() < 0.45) him.say('beastpain', him.place('head', v1), 1);
      if (poise <= 0 && reels <= 0 && steady <= 0) return reel();
      poise = Math.max(poise, 0);
      if (level > 2.2 && him.state === 'hunting' && steady <= 0) { him.play('Flinch', 0.07); reels = 0.35; him.enter('hurt'); }
    },
    /** He starts again, a few steps away. */
    calm() { attack = next = null; reels = 0; breather = 1; poise = POISE; for (const axe of Object.values(axes)) axe.fresh = 0; },
    /** He falls or dies: his axes fall too. */
    drop() { for (const s of ['l', 'r']) letGo(s); },
    /** His steps, which you hear and feel. Also for a Minotaur that somebody else's headset moves. */
    steps(standing) {
      for (const s of ['l', 'r']) {
        const { y } = him.place(`ball_${s}`, v1), before = hooves[s];
        hooves[s] = y;
        if (!standing || !(before > 0.150 && y <= 0.150)) continue;
        him.noise('hoof', v1, 0.8);
        him.dust(v1.x, v1.z, 0.45);
        him.shake(0.22);
      }
    },
    /** Puts everything that the line a-b of a weapon runs into in `list`: he can stop your weapon with his axes too. */
    contacts(a, b, fat, list, met) {
      for (const [s, axe] of Object.entries(axes)) {
        if (!axe.held || axe.fresh < 3) continue;
        for (const [one, two, thick] of [['low', 'high', 0.032], ['one', 'two', 0.045]]) {
          const hit = crossing(a, b, axe.now[one], axe.now[two], thick + fat, met?.(s + one));
          if (hit) list.push({ ...hit, hard: 1, speed: axe.speed, metal: true });
        }
      }
    },
  };
}
