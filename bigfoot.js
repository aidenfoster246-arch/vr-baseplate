import * as THREE from 'three';

// How Bigfoot fights: a boss of four metres, without weapons. He runs at you as soon as he sees you. He punches, kicks and stamps,
// picks you up and throws you away, and throws rocks when you stay far away. His head is out of reach, so you hit his legs, until
// one of them gives way: then he comes down on his hands for a while, and his head is right in front of you.
// `makeBrain` gives the same things as the one of the Minotaur. Everything is in metres and seconds.
const UNIT = 2.008;                   // how much bigger he is than the man his moves were made for
const WALKS = 1.15 * UNIT, RUNS = 2.95 * UNIT; // these match his steps in the animations
const TURNS = 2.6;                    // how quickly he turns to you (radians per second)
const LEGS = 210;                     // how much his legs can take before he goes down
const HEALS = 5;                      // how much of that comes back every second
const RAGES_AT = 0.5;                 // below this part of his health he gets faster, and rests less
const HOLDS = 1.35;                   // seconds he looks at you before he tears your arm off,
const TEARS = 0.86, TORN = 1.62;      // when it comes off, and when he throws you away
const LETS_GO = 60;                   // hurt him this much while he holds you, and he drops you
const DOWN_FROM = 0.75, DOWN_TO = 5.4; // the part of `Down` in which he lies on his hands

/*
 * from, to: when it can hit    limb: with what         damage: of 100, without a block     throws: how hard it throws you back
 * near, far: how far away you are when he does this    force: how hard it is to stop       often: how much he likes it    ideal: how far away he wants you
 */
export const MOVES = {
  PunchR: { limb: 'hand_r', from: 0.50, to: 0.80, damage: 34, throws: 4.5, near: 1.2, far: 3.8, force: 0.95, often: 3, ideal: 2.25 },
  PunchL: { limb: 'hand_l', from: 0.50, to: 0.80, damage: 34, throws: 4.5, near: 1.2, far: 3.8, force: 0.95, often: 3, ideal: 2.25 },
  SwingR: { limb: 'hand_r', from: 0.64, to: 1.00, damage: 28, throws: 5.5, near: 1.0, far: 3.6, force: 0.80, often: 2, ideal: 2.10 },
  SwingL: { limb: 'hand_l', from: 0.64, to: 1.00, damage: 28, throws: 5.5, near: 1.0, far: 3.6, force: 0.80, often: 2, ideal: 2.10 },
  Kick: { limb: 'foot_r', from: 0.54, to: 0.90, damage: 36, throws: 7, near: 0.8, far: 3.3, force: 9, often: 3, ideal: 1.85 },
  Stomp: { limb: '', from: 0.80, to: 0.90, damage: 44, throws: 3, near: 0, far: 2.4, force: 9, often: 2.4, ideal: 1.10, ground: 0.82 },
  Grab: { limb: 'hand_r', from: 0.54, to: 0.92, damage: 0, throws: 0, near: 1.0, far: 3.4, force: 1.1, often: 1.7, ideal: 2.05, grabs: true },
  Rock: { limb: '', from: 9, to: 9, damage: 0, throws: 0, near: 6.5, far: 34, force: 9, often: 1, ideal: 0 },
};
const PICKS = 0.62, THROWS = 1.47;    // when he has the rock in his hand, and when he lets go of it
const FLINGS = 0.67;                  // and when he lets go of you

const p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), between = new THREE.Vector3();
/** The two nearest points of the lines a-b and c-d, and how far apart they are. */
function nearest(a, b, c, d, onOne, onTwo) {
  p1.subVectors(b, a); p2.subVectors(d, c); between.subVectors(a, c);
  const aa = Math.max(p1.dot(p1), 1e-8), ee = Math.max(p2.dot(p2), 1e-8), f = p2.dot(between), cc = p1.dot(between), bb = p1.dot(p2), under = aa * ee - bb * bb;
  let s = under > 1e-8 ? THREE.MathUtils.clamp((bb * f - cc * ee) / under, 0, 1) : 0, t = (bb * s + f) / ee;
  if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-cc / aa, 0, 1); } else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((bb - cc) / aa, 0, 1); }
  onOne.copy(a).addScaledVector(p1, s);
  onTwo.copy(c).addScaledVector(p2, t);
  return onOne.distanceTo(onTwo);
}

/** `him` is what he can use of enemy.js: his bones, and what he can do. */
export function makeBrain(him) {
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3(), way = new THREE.Vector3();
  const line = () => ({ from: new THREE.Vector3(), to: new THREE.Vector3(), was: { from: new THREE.Vector3(), to: new THREE.Vector3() }, speed: new THREE.Vector3(), fresh: 0 });
  const limbs = { hand_l: line(), hand_r: line(), foot_l: line(), foot_r: line() };
  let attack = null, next = null, last = null;
  let done = false;              // this attack hit you, or was stopped
  let grounded = false;
  let breather = 0.2, legs = LEGS, raging = false, greeted = false, reels = 0, growls = 2, since = 0, sinceRock = 0, runs = false;
  let foe = null;               // whom he fights
  let prey = null, squeezed = 0, heldFor = 0, struggle = 0, tore = false; // whom he holds
  const feet = { l: 0, r: 0 };
  him.glow(1.1);                // his eyes are always a bit bright, deep under his brow

  /** Where his fists and feet are now. A fist goes from his wrist to his knuckles, a foot from his ankle to his toes. */
  function follow(seconds) {
    for (const [name, one] of Object.entries(limbs)) {
      const s = name.at(-1);
      one.was.from.copy(one.from); one.was.to.copy(one.to);
      him.place(name, one.from);
      him.place(name.startsWith('hand') ? `middle_02_${s}` : `ball_${s}`, one.to);
      if (++one.fresh < 3) { one.was.from.copy(one.from); one.was.to.copy(one.to); }
      one.speed.subVectors(one.to, one.was.to).divideScalar(Math.max(seconds, 0.004));
      if (one.speed.length() > 9 && since > 0.35) { since = 0; him.noise('swish', one.to, 1.3, 0.5); }
    }
    since += seconds;
    // the rock in his hand. Other players see it too: it follows from what he is doing
    const rock = him.actions.Rock, busy = rock?.isRunning() && rock.getEffectiveWeight() > 0.5 && rock.time > PICKS && rock.time < THROWS;
    him.rock(busy ? palm(v1) : null);
  }
  /** The middle of his right hand. */
  const palm = (target) => target.lerpVectors(limbs.hand_r.from, limbs.hand_r.to, 0.85);

  function start(name) {
    attack = last = name;
    done = grounded = false;
    him.play(name, name === 'Down' ? 0.08 : 0.14, raging && name !== 'Down' ? 1.15 : 1);
    him.enter('punching');
    if (name === 'Down') { him.say('beastpain', him.place('head', v1), 1.4, 0.85); him.face(1); }
    else if (Math.random() < 0.6) him.say('growl', him.place('head', v1), 1, 0.85);
  }

  function choose(distance, aside) {
    if (Math.abs(aside) > 1.1) return distance < 2.2 ? 'Stomp' : null;
    const fits = Object.entries(MOVES).filter(([name, one]) => name !== 'Rock' && name !== last && distance >= one.near && distance <= one.far && (!one.limb.startsWith('hand') || !him.broken(one.limb.at(-1))) && !(name === 'Grab' && (!him.canGrab() || foe?.big?.())));
    if (!fits.length) return null;
    let left = Math.random() * fits.reduce((sum, [, one]) => sum + one.often, 0);
    return (fits.find(([, one]) => (left -= one.often) <= 0) ?? fits[0])[0];
  }

  /** Whether a line hits somebody: his head, his body or his legs. */
  function meets(a, b, thick, target) {
    const { at, zone } = target;
    if (nearest(a, b, v2.copy(at).setY(at.y - 0.04), v3.copy(at).setY(at.y + 0.06), v4, v5) < thick + 0.12) return 'head';
    const chest = zone('chest', v2)?.clone() ?? v2.copy(at).setY(at.y - 0.35).clone(), belly = zone('belly', v3)?.clone() ?? v3.copy(at).setY(at.y - 0.7).clone();
    if (nearest(a, b, chest, belly, v4, v5) < thick + 0.17) return v5.distanceTo(chest) < v5.distanceTo(belly) ? 'chest' : 'belly';
    if (nearest(a, b, belly, chest.set(belly.x, 0.1, belly.z), v4, v5) < thick + 0.13) return 'belly';
    return null;
  }

  function strike(how, time, target) {
    if (done || !how.limb || time < how.from || time > how.to) return;
    const one = limbs[how.limb], thick = how.limb.startsWith('hand') ? 0.20 : 0.24;
    if (one.speed.length() < 2 && !how.grabs) return;
    if (how.force < 5) for (const guard of target.guards?.() ?? []) { // a weapon you hold in its way
      for (let k = 1; k <= 3; k++) {
        const a = v1.lerpVectors(one.was.from, one.from, k / 3), b = way.lerpVectors(one.was.to, one.to, k / 3);
        if (nearest(a, b, guard.from, guard.to, v4, v5) > thick * 0.75) continue;
        const holds = guard.strength + Math.random() * 0.18 >= how.force;
        him.clash(v4.clone(), holds ? 0.6 : 0.4, guard, one.speed);
        him.say('punch', v4, 1.2, 0.7);
        done = true;
        if (holds) { legs -= 25; next = null; him.play('Flinch', 0.06); reels = 0.5; attack = null; return him.enter('hurt'); }
        if (!how.grabs) target.hit(how.damage * 0.45 * him.person.power, 'chest', him.body.position, how.throws * 0.6);
        return;
      }
    }
    if (how.grabs) {
      const chest = target.zone('chest', v2) ?? v2.copy(target.at).setY(target.at.y - 0.35);
      if (palm(v1).distanceTo(chest) < 0.62 || Math.hypot(v1.x - target.at.x, v1.z - target.at.z) < 0.5 && v1.y < target.at.y + 0.4) seize(target);
      return;
    }
    for (let k = 1; k <= 4; k++) {
      const where = meets(v1.lerpVectors(one.was.from, one.from, k / 4).clone(), way.lerpVectors(one.was.to, one.to, k / 4).clone(), thick, target);
      if (!where) continue;
      done = true;
      target.hit(how.damage * him.person.power * (where === 'head' ? 1.2 : 1), where, him.body.position, how.throws);
      him.say('punch', target.at, 1.4, 0.65);
      him.say('smash', target.at, 0.8, 0.7);
      him.shake(0.7);
      return;
    }
  }

  // ---- he picks you up
  function seize(target) {
    done = true;
    prey = target;
    heldFor = struggle = squeezed = 0;
    tore = false;
    him.play('Lift', 0.10);
    attack = 'Hold';
    him.enter('punching');
    him.say('growl', him.place('head', v1), 1.3, 0.8);
  }
  function release(speed = null) {
    prey?.carry?.(null, speed ?? v3.set(0, 0, 0));
    prey = null;
  }
  function holds(seconds, facing) {
    turnTo(seconds, facing, 0.6);
    if (!him.alive(prey) || him.broken('r')) { release(); attack = null; breather = 0.6; return him.enter('hunting'); }
    heldFor += seconds;
    prey.carry?.(palm(v1), null);
    if (attack === 'Hold' || attack === 'Rip') {
      if (attack === 'Hold' && him.clock > 0.5 && him.clock - seconds <= 0.5) { him.play('Hold', 0.2); him.say('roar', him.place('head', v1), 1.3, 0.85); him.shake(0.6); }
      if (him.clock > 0.5 && him.clock < 1.7) him.face(1);
      if (attack === 'Rip' && !tore && him.clock >= TEARS) { // and off it comes
        tore = true;
        him.place('hand_l', v1).lerp(him.place('middle_02_l', v2), 0.85);
        prey.rip?.(v1.clone());
        him.say('roar', him.place('head', v1), 1.4, 0.9);
        him.shake(0.8);
      }
      if ((squeezed += seconds) > 0.8) { squeezed = 0; prey.hit(5 * him.person.power, 'belly', him.body.position, 0); }
      if (struggle > LETS_GO && !tore) { // you hurt him too much
        release();
        him.play('Stagger', 0.08);
        him.say('beastpain', him.place('head', v1), 1.2, 0.85);
        reels = 1.1;
        attack = null;
        return him.enter('hurt');
      }
      if (attack === 'Hold' && heldFor > HOLDS) {
        if (him.actions.Rip && prey.arms?.() !== 0 && !him.broken('l')) { attack = 'Rip'; him.play('Rip', 0.14); him.enter('punching'); return; }
        tore = true;
      }
      if (tore && (attack === 'Hold' || him.clock > TORN)) { attack = 'Throw'; him.play('Throw', 0.12); him.enter('punching'); }
      return;
    }
    if (him.clock >= FLINGS) { // and away you go
      way.set(Math.sin(him.yaw), 0, Math.cos(him.yaw));
      him.say('swish', palm(v1), 1.4, 0.6);
      release(v3.copy(way).multiplyScalar(8.5).setY(3.4));
    }
  }

  function pound(target) {
    grounded = true;
    him.place('ball_r', v1);
    him.pound(v1, 1.7, 1);
    him.say('crunch', v1, 0.8, 0.5);
    const far = Math.hypot(target.at.x - v1.x, target.at.z - v1.z);
    if (far < 0.62) target.hit(MOVES.Stomp.damage * him.person.power, 'head', him.body.position, 3);    // right under his foot
    else if (far < 2.5) target.hit(15 * him.person.power * (1.2 - 0.35 * far), 'belly', him.body.position, 3.4);
  }

  const turnTo = (seconds, facing, quick) => {
    const gap = THREE.MathUtils.euclideanModulo(facing - him.yaw + Math.PI, Math.PI * 2) - Math.PI;
    him.yaw += THREE.MathUtils.clamp(gap, -seconds * quick, seconds * quick);
    return gap;
  };

  /** What he does while he stands. Returns how fast he wants to walk. */
  function think(seconds, distance, facing, target) {
    foe = target;
    const angry = raging ? 1.15 : 1;
    breather -= seconds * angry;
    sinceRock += seconds;
    legs = Math.min(legs + HEALS * seconds, LEGS);
    if ((growls -= seconds) < 0) { growls = 3 + Math.random() * 4; if (!attack) him.say('growl', him.place('head', v1), 0.9, 0.85); }
    if (!raging && him.health < him.person.health * RAGES_AT) { raging = true; him.glow(2.4); him.say('roar', him.place('head', v1), 1.3, 0.85); }
    if (prey) { holds(seconds, facing); return 0; }
    if (him.state === 'hurt') {
      if (him.clock > (reels || 0.3)) { reels = 0; breather = 0.2; him.enter('hunting'); }
      return 0;
    }
    if (him.state === 'hunting') {
      const aside = turnTo(seconds, facing, TURNS * angry * (runs ? 0.8 : 1));
      if (!greeted) { greeted = true; breather = 0; him.say('roar', him.place('head', v1), 1.3, 0.85); } // he has seen you, and here he comes
      if (next && distance < MOVES[next].far + 0.3) { const now = next; next = null; start(now); return 0; }
      next = null;
      if (distance > MOVES.Rock.near && sinceRock > 5 && breather < 0 && him.free && Math.abs(aside) < 0.3 && !him.broken('r') && Math.random() < seconds * (distance > 11 ? 1.1 : 0.4)) { sinceRock = 0; start('Rock'); return 0; }
      if (breather < 0) {
        const name = choose(distance, aside);
        if (name) {
          start(name);
          if (Math.random() < (raging ? 0.55 : 0.30)) next = choose(Math.min(distance, 2.6), 0);
          return runs ? RUNS * 0.5 : 0;
        }
      }
      runs = distance > (runs ? 3.0 : 4.2);
      const wanted = runs ? RUNS * angry : distance > 2.7 ? WALKS * angry : distance < 1.3 ? -1.0 : 0;
      if (runs) him.play('Run', 0.2, angry); else if (wanted) him.play('Walk', 0.22, wanted / WALKS); else him.play('Idle', 0.3, angry);
      return wanted;
    }
    if (him.state !== 'punching') return 0;
    const speed = raging && attack !== 'Down' ? 1.15 : 1, time = him.clock * speed;
    if (attack === 'Down') {
      if (him.clock > DOWN_FROM - 0.1 && !grounded) { grounded = true; for (const s of ['l', 'r']) { him.place(`hand_${s}`, v1).setY(0); him.pound(v1, 1.2, 0.8); } }
      if (him.clock > 1 && him.clock < 5) him.face(0.35 + 0.2 * Math.sin(him.clock * 4));
      if (him.clock > 6.5) { attack = null; legs = LEGS; breather = 0.2; him.enter('hunting'); }
      return 0;
    }
    if (attack === 'Rock') {
      turnTo(seconds, facing, time < THROWS - 0.15 ? 1.8 : 0);
      if (time > 1.3) him.face(0.8);
      if (!done && time >= THROWS) { done = true; hurl(target); }
    }
    const how = MOVES[attack];
    if (!how) { attack = null; him.enter('hunting'); return 0; }
    if (attack !== 'Rock' && time < how.from - 0.04) turnTo(seconds, facing, time < how.from * 0.7 ? 2.4 : 1.2);
    if (time > how.from - 0.15 && time < how.to) him.face(0.75);
    strike(how, time, target);
    if (him.state !== 'punching' || prey) return 0;
    if (how.ground && !grounded && time >= how.ground) pound(target);
    const long = him.actions[attack].getClip().duration;
    if (time >= long * (next ? 0.76 : 0.96)) {
      attack = null;
      breather = next ? 0 : 0.25 + Math.random() * (raging ? 0.3 : 0.7);
      him.enter('hunting');
      return 0;
    }
    return how.ideal && time < how.from + 0.05 ? THREE.MathUtils.clamp((distance - how.ideal) * 3.4, -1.2, 4.2) : 0;
  }

  /** He throws the rock at where you will be. */
  function hurl(target) {
    const from = palm(v1).clone(), goal = v2.copy(target.at).setY(target.at.y - 0.35), flat = Math.hypot(goal.x - from.x, goal.z - from.z), quick = THREE.MathUtils.clamp(9 + flat * 0.42, 10, 19), t = Math.max(flat / quick, 0.15);
    if (target.moves) goal.addScaledVector(target.moves, t * 0.7);
    const speed = v3.subVectors(goal, from).divideScalar(t);
    speed.y += 9.8 * t / 2;
    speed.x += (Math.random() - 0.5) * 0.9; speed.z += (Math.random() - 0.5) * 0.9;
    him.hurl(from, speed.clone());
    him.say('swish', from, 1.4, 0.6);
  }

  return {
    axes: {}, think, follow, limbs,
    reel(long = 1.1) { attack = next = null; release(); reels = long; him.play('Stagger', 0.1); him.enter('hurt'); },
    letGo() {},
    get attack() { return attack; },
    get raging() { return raging; },
    get poise() { return legs; },
    get prey() { return prey; },
    /** On his hands and knees: his head is easy to hit now, and it hurts. */
    get open() { return attack === 'Down' && him.clock > DOWN_FROM && him.clock < DOWN_TO; },
    /** Something hit him, on `bone`. Mostly he just goes on, but his legs can't take everything. */
    hit(level, amount, bone = '') {
      if (Math.random() < 0.45) him.say('beastpain', him.place('head', v1), 1, 0.85);
      if (prey) { struggle += amount * (/hand|arm|head|neck/.test(bone) ? 1.5 : 1); return; }
      if (attack === 'Down') return;
      const leg = /thigh|calf|foot|ball/.test(bone);
      legs -= amount * (leg ? 1.15 : 0.35) + (leg ? level * 6 : 0);
      if (legs <= 0) { next = null; legs = LEGS; return start('Down'); }
      if (level > 2.4 && him.state === 'hunting' && reels <= 0) { him.play('Flinch', 0.07); reels = 0.3; him.enter('hurt'); }
    },
    /** He starts again, a few steps away. */
    calm() { release(); attack = next = null; reels = 0; breather = 0.4; legs = LEGS; runs = false; for (const one of Object.values(limbs)) one.fresh = 0; },
    /** He falls or dies: whatever he holds is free. */
    drop() { release(); him.rock(null); },
    /** His steps, which you hear and feel from far away. */
    steps(standing) {
      for (const s of ['l', 'r']) {
        const { y } = him.place(`ball_${s}`, v1), before = feet[s];
        feet[s] = y;
        if (!standing || !(before > 0.20 && y <= 0.20)) continue;
        him.noise('hoof', v1, 1, 0.6);
        him.dust(v1.x, v1.z, 0.6);
        him.shake(0.35);
      }
    },
    contacts() {},
  };
}
