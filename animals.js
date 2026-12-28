import * as THREE from 'three';
import { makeWounds } from './blood.js?v=26';
import { Skewer, TABLE, keepOffTable } from './weapons.js?v=26';

// The chicken and the snake. They can do everything the game expects of somebody who walks around: be hit, cut, stabbed, kicked, shot,
// picked up and torn apart. Everything is in metres and seconds.
const GRAVITY = 9.8;
const UP = new THREE.Vector3(0, 1, 0);
const random = (a, b) => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const floorAt = (at) => (Math.abs(at.x - TABLE.x) < TABLE.width / 2 && Math.abs(at.z - TABLE.z) < TABLE.depth / 2 && at.y > TABLE.height - 0.12 ? TABLE.height : 0);

const p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), between = new THREE.Vector3();
/** The two closest points of the lines a-b and c-d. */
function closest(a, b, c, d) {
  p1.subVectors(b, a); p2.subVectors(d, c); between.subVectors(a, c);
  const aa = Math.max(p1.dot(p1), 1e-9), ee = Math.max(p2.dot(p2), 1e-9), f = p2.dot(between), cc = p1.dot(between), bb = p1.dot(p2), under = aa * ee - bb * bb;
  let s = under > 1e-9 ? clamp((bb * f - cc * ee) / under, 0, 1) : 0, t = (bb * s + f) / ee;
  if (t < 0) { t = 0; s = clamp(-cc / aa, 0, 1); } else if (t > 1) { t = 1; s = clamp((bb - cc) / aa, 0, 1); }
  const onBlade = a.clone().addScaledVector(p1, s), onBody = c.clone().addScaledVector(p2, t);
  return { onBlade, onBody, gap: onBlade.distanceTo(onBody), t };
}

/** What both animals have in common. `parts()` gives their body as thick lines: { name, a, b, thick }. */
function makeBeast({ person, scene, blood, sound, size }) {
  const object = new THREE.Group();
  scene.add(object);
  const one = {
    person, size, object, animal: person.animal, wounds: makeWounds(), pieces: [], holds: [], blades: [], broken: {}, gone: new Set(), actions: ['Idle'],
    seen: { fresh: false, state: 'hunting', action: '', at: new THREE.Vector3(), yaw: 0, health: 1, pain: 0, joints: new Float32Array(72), count: 0 },
    state: 'hunting', health: person.health, clock: 0, lived: 0, yaw: 0, painful: 0, puppet: false, player: false, sinkFor: 0, goal: null, isUp: false, action: 'Idle', waits: 0,
    share: null, quiet: false,
    tell(what, ...args) { if (one.share && !one.quiet) one.share(what, args); },
    noise(kind, at, loud = 1, pitch = 1) { sound?.play(kind, at, loud, pitch); one.tell('noise', kind, at.clone(), loud, pitch); },
    get held() { return one.holds.length > 0; },
    get sinking() { return one.sinkFor > 0; },
    get sunk() { return one.sinkFor > 2.5; },
    get deadFor() { return one.state === 'dead' ? one.clock : 0; },
    get reeling() { return false; }, get knocked() { return false; }, get choking() { return 0; }, get resting() { return one.state === 'dead' && one.clock > 3; },
    sink() { if (!one.held) one.sinkFor ||= 0.001; },
    aim() {}, warm() {}, sayDying() {}, contacts() {}, catches: () => false, draw: () => 0, keepOut() {},
    hide(yes) { object.visible = !yes; },
    wait(seconds) { one.waits = seconds; },
    shareWith(work) { one.share = work; },
    becomePuppet() { one.puppet = true; },
    takeOver() { one.puppet = false; },
    enter(state) { one.state = state; one.clock = 0; },
    isNear: (at) => at.distanceTo(object.position) < 2.2,

    /** What a hit does. `where` is the name of the part. */
    hurt(where, amount, way, power) {
      if (one.puppet) return void one.tell('!hurt', where === 'head' || where === 'neck' ? 'head' : 'pelvis', amount, way.clone(), power, false, null);
      one.wake?.(way, power);
      if (one.state === 'dead') return;
      one.painful = 1;
      one.health -= amount;
      if (one.health <= 0 && one.state !== 'dying') one.die();
    },

    hitWith(path, weapon) {
      const { damage = 1, slice = 1, blunt = false, thick = 0, heft = 1 } = weapon;
      weapon.goesOn = false;
      if (one.sinking || !one.isNear(path.to)) return 0;
      if (weapon.throttle > 0.5) { // a chainsaw
        for (const part of one.parts()) {
          const near = closest(path.from, path.to, part.a, part.b);
          if (near.gap > part.thick) continue;
          weapon.goesOn = true;
          return one.cutAt(part, near, new THREE.Vector3(0, -1, 0), 0.9, 1.2) ? 0.9 : 0.5;
        }
        return 0;
      }
      const stabs = one.pierce(weapon);
      if (stabs) return stabs;
      for (let step = 1; step <= 5; step++) {
        const from = new THREE.Vector3().lerpVectors(path.oldFrom, path.from, step / 5), to = new THREE.Vector3().lerpVectors(path.oldTo, path.to, step / 5);
        let best = null;
        for (const part of one.parts()) {
          const near = closest(from, to, part.a, part.b);
          if (near.gap < part.thick + thick + 0.012 && (!best || near.gap - part.thick < best.near.gap - best.part.thick)) best = { part, near };
        }
        if (!best) continue;
        const speed = path.speedAt(best.near.onBlade, new THREE.Vector3()), quick = speed.length();
        if (quick < 1.2) return 0;
        const power = Math.min(quick * heft / 6, 1), way = speed.divideScalar(quick);
        if (blunt || slice < 0.3) one.struck(best.part, best.near, way, power, damage * heft);
        else { one.cutAt(best.part, best.near, way, power, slice * damage); weapon.goesOn = quick > 2.4; weapon.passing = 0.2; }
        return power;
      }
      return 0;
    },

    /** The point of a blade goes into it: it hangs on the blade from then on. */
    pierce(weapon) {
      const point = weapon.point ?? weapon.path;
      if (!point || weapon.stuck && (weapon.stuck.chop || weapon.stuck.has(one)) || one.puppet) return 0;
      const way = new THREE.Vector3().subVectors(point.to, point.from).normalize(), along = point.speedAt(point.to, v1).dot(way);
      if (along < (weapon.blunt ? 1.2 : 0.05) || along < v1.length() * 0.6) return 0;
      for (const part of one.parts()) {
        const near = closest(point.oldTo.clone().addScaledVector(way, -0.02), point.to, part.a, part.b);
        if (near.gap > part.thick * 0.9) continue;
        one.stab(part, near, way, weapon);
        return 0.6;
      }
      return 0;
    },
    stab(part, near, way, weapon) {
      blood.spray(near.onBlade, way, way.clone().negate(), 0.6, 'stab');
      one.noise('stab', near.onBlade, 0.7);
      const hold = { blade: true, bone: part.name, at: near.onBody.clone(), offset: new THREE.Vector3(), pulling: 0, torn: 0, link: { at: near.onBody.clone() }, t: near.t, get owner() { return one; }, letGo() {} };
      const it = {
        weapon, hold, chop: false, left: false, bone: object, boneName: part.name, deepest: 0.05, through: true, last: 0.03,
        update(seconds, blade) {
          if (it.left) return;
          v1.subVectors(blade.to, blade.from).normalize();
          const slides = blade.speedAt(blade.to, v2).dot(v1); // a hard pull back, and it slides off
          it.last = clamp(it.last + (slides > 0 ? slides * seconds * 0.6 : Math.min(slides + 1.1, 0) * seconds), 0, 0.5);
          if (it.last <= 0) return it.free();
          hold.link.at.copy(blade.to).addScaledVector(v1, -it.last);
          hold.at.copy(hold.link.at);
          one.painful = 1;
          one.health -= seconds * 30;
          if (one.health <= 0 && one.state === 'hunting') one.die();
        },
        leave(left) { it.left = left; },
        free() { one.holds.splice(one.holds.indexOf(hold), 1); weapon.stuck?.drop(it); weapon.cooling = 0.3; one.dropped?.(); },
      };
      one.holds.push(hold);
      (weapon.stuck ??= new Skewer(weapon)).add(it);
      one.hurt(part.name, 30, way, 0.4);
    },

    punchWith(path) {
      if (!one.isNear(path.to) || one.sinking) return 0;
      for (const part of one.parts()) {
        const near = closest(path.oldTo, path.to, part.a, part.b);
        if (near.gap > part.thick + 0.05) continue;
        const speed = path.speedAt(path.to, new THREE.Vector3()), quick = speed.length();
        if (quick < 1.2) return 0;
        const power = Math.min(quick / 5, 1);
        one.struck(part, near, speed.divideScalar(quick), power, 0.7);
        return power;
      }
      return 0;
    },
    kickWith(path) {
      if (!one.isNear(path.to) || one.sinking) return 0;
      for (const part of one.parts()) {
        const near = closest(path.oldTo, path.to, part.a, part.b);
        if (near.gap > part.thick + 0.09) continue;
        const speed = path.speedAt(path.to, new THREE.Vector3()), quick = speed.length();
        if (quick < 1) return 0;
        one.struck(part, near, speed.divideScalar(quick), 1, 1.1);
        return 1;
      }
      return 0;
    },
    /** A bullet. Returns how far away it hits, or null. `really` false only looks. */
    shootAt(from, way, far, really = true) {
      if (one.sinking) return null;
      let best = null;
      const to = from.clone().addScaledVector(way, far);
      for (const part of one.parts()) {
        const near = closest(from, to, part.a, part.b), at = near.onBlade.distanceTo(from);
        if (near.gap < part.thick && (!best || at < best.at)) best = { part, near, at };
      }
      if (!best) return null;
      if (really) one.shot(best.part, best.near, way);
      return best.at;
    },
    touch(weapon) {
      if (weapon.blunt || weapon.stuck?.has(one) || !one.isNear(weapon.path.to) || one.lived - (one.touched ?? -9) < 0.12) return false;
      for (const part of one.parts()) {
        const near = closest(weapon.path.from, weapon.path.to, part.a, part.b);
        if (near.gap > part.thick) continue;
        one.touched = one.lived;
        blood.drop(near.onBlade, v1.set(0, -0.2, 0), 0.003);
        one.hurt(part.name, 2, UP, 0.05);
        return true;
      }
      return false;
    },
    shove(name, out, into) { one.wake?.(v1.copy(out).negate(), Math.min(into / 9, 0.6)); },

    near(at, reach) {
      if (one.sinking) return null;
      let best = null;
      for (const part of one.parts()) {
        const near = closest(at, v1.copy(at).setY(at.y + 0.001).clone(), part.a, part.b), gap = near.gap - part.thick;
        if (gap < reach && (!best || gap < best.gap)) best = { gap, part, near };
      }
      if (!best) return null;
      return { gap: best.gap, take: () => {
        const hold = { hand: null, at: best.near.onBody.clone(), offset: new THREE.Vector3(), bone: best.part.name, t: best.near.t, pulling: 0, torn: 0, bending: 0, link: { at: best.near.onBody.clone() }, get owner() { return one; },
          letGo() { if (one.holds.includes(hold)) one.holds.splice(one.holds.indexOf(hold), 1); hold.link = null; one.dropped?.(); } };
        hold.offset.copy(hold.at).sub(at).multiplyScalar(0.35);
        one.holds.push(hold);
        one.taken?.(hold);
        return hold;
      } };
    },
    /** Another player holds it. */
    heldFromAfar({ bone, blade }, at) {
      if (one.puppet) return null;
      const hold = one.near(at, 9)?.take() ?? null;
      if (hold) hold.blade = !!blade;
      return hold;
    },
    replay(what, args) {
      one.quiet = true;
      try {
        if (what === 'noise') sound?.play(args[0], args[1], Math.min(args[2], 1.2), clamp(args[3], 0.5, 2));
        else if (what === 'spray') blood.spray(...args);
        else if (what === 'beast') one.did(args[0], args[1], args[2] ?? 0);
        else if (what === '!hurt' && !one.puppet) { one.quiet = false; one.hurt(args[0] === 'head' ? 'head' : 'body', clamp(args[1], 0, 200), args[2].clampLength(0, 1), clamp(args[3], 0, 1)); }
        else if (what === '!beast' && !one.puppet) { one.quiet = false; one.does(args[0], args[1], args[2] ?? 0); }
      } catch (error) { console.warn('That did not work here:', what, error); }
      one.quiet = false;
    },
    /** Something that changes how it looks happens on every headset. */
    does(what, index = 0, more = 0) {
      if (one.puppet) return void one.tell('!beast', what, index, more);
      one.tell('beast', what, index, more);
      one.did(what, index, more);
    },
    replayed: null,
  };
  return one;
}

// ---------------------------------------------------------------- the chicken

export function makeChicken(options) {
  const { gltf, blood, effects, floorSize, gore } = options;
  const one = makeBeast(options), { object, wounds } = one, S = one.size;
  const bones = {}, rest = {}, at = object.position, speed = new THREE.Vector3();
  let mesh = null;
  gltf.scene.traverse((part) => {
    if (part.isBone) { bones[part.name] = part; rest[part.name] = { at: part.position.clone(), turn: part.quaternion.clone() }; }
    if (part.isSkinnedMesh) mesh = part;
  });
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  wounds.paintOn(mesh.material);
  gltf.scene.scale.setScalar(S);
  object.add(gltf.scene);
  const { skinIndex, skinWeight, position } = mesh.geometry.attributes, names = mesh.skeleton.bones.map((bone) => bone.name);
  const inverse = Object.fromEntries(mesh.skeleton.bones.map((bone, i) => [bone.name, mesh.skeleton.boneInverses[i]]));

  let mode = 'idle', left = random(1, 3), goalYaw = random(-3, 3), step = 0, peck = 0, flap = 0, wants = 0, pace = 0, clucks = random(1, 5), lying = 0, spin = 0, scared = 0, headless = false, air = false, blink = 0;
  const tilt = new THREE.Quaternion(), pose = {}, turn = (name, x = 0, y = 0, z = 0) => { (pose[name] ??= new THREE.Euler()).set(x, y, z); };
  const head = { group: null, at: new THREE.Vector3(), speed: new THREE.Vector3(), spin: new THREE.Vector3(), rest: false };
  const spot = (name, target) => target.setFromMatrixPosition(bones[name].matrixWorld);

  one.parts = () => {
    const parts = [{ name: 'body', a: at.clone().add(v1.set(0, 0.20, -0.07).multiplyScalar(S).applyQuaternion(object.quaternion)), b: at.clone().add(v1.set(0, 0.215, 0.075).multiplyScalar(S).applyQuaternion(object.quaternion)), thick: 0.082 * S }];
    if (!headless) {
      const neck = spot('neck1', new THREE.Vector3()), top = spot('head', new THREE.Vector3());
      parts.unshift({ name: 'neck', a: neck, b: top, thick: 0.034 * S }, { name: 'head', a: top, b: top.clone().add(v1.set(0, 0.025, 0.02).multiplyScalar(S).applyQuaternion(object.quaternion)), thick: 0.032 * S });
    }
    for (const s of ['l', 'r']) parts.push({ name: `leg_${s}`, a: spot(`leg_${s}`, new THREE.Vector3()), b: spot(`foot_${s}`, new THREE.Vector3()), thick: 0.014 * S });
    return parts;
  };
  one.flesh = { places(target) { object.updateMatrixWorld(true); at.toArray(target, 0); q1.copy(object.quaternion); [target[3], target[4], target[5]] = [at.x + q1.x, q1.y, at.z + q1.z]; [target[6], target[7], target[8]] = [at.x + q1.w, flap, at.z + pace]; [target[9], target[10], target[11]] = [at.x + peck, lying, at.z]; return 4; } }; // sent like joints, so seen from where it is

  one.appear = (from, angle, distance) => {
    const limit = floorSize / 2 - 1;
    at.set(clamp(from.x + Math.sin(angle) * distance, -limit, limit), 0, clamp(from.z + Math.cos(angle) * distance, -limit, limit));
    one.yaw = goalYaw = Math.random() * 6.28;
    speed.set(0, 0, 0);
    object.quaternion.setFromAxisAngle(UP, one.yaw);
    object.updateMatrixWorld(true);
  };
  one.wake = (way, power) => { speed.addScaledVector(way, 5.5 * power).y += 2.2 * power; air = true; spin = random(-9, 9) * power; scared = 5; flap = 1; effects?.feathers(v1.copy(at).setY(at.y + 0.2), Math.round(2 + 9 * power)); };
  one.die = () => { one.noise('squawk', at, 0.9, 0.9); one.health = 0; one.enter('dead'); };
  one.dropped = () => { air = true; scared = 4; if (!one.holds.length) speed.clampLength(0, 7); };
  one.taken = () => { one.noise('squawk', at, 0.8, random(0.95, 1.1)); scared = 6; };

  /** A wound that you see, on a part of it. */
  const wound = (bone, place, out, much) => {
    const back = new THREE.Matrix4().copy(bones[bone].matrixWorld).multiply(inverse[bone]).invert();
    const inRest = place.clone().applyMatrix4(back), way = out.clone().transformDirection(back);
    wounds.add(bones[bone], inverse[bone], inRest.clone().add(v1.set(0.012, 0, 0)), inRest.clone().add(v1.set(-0.012, 0, 0)), way, 0.02, 0.02, much, false);
  };
  one.cutAt = (part, near, way, power, sharp) => {
    blood.spray(near.onBlade, way, UP, 0.35 + 0.5 * power, 'cut');
    one.noise('cut', near.onBlade, 0.7, 1.2);
    effects?.feathers(near.onBlade, Math.round(3 + 8 * power));
    if ((part.name === 'neck' || part.name === 'head') && !headless && power * sharp > 0.2) { one.does('headoff'); return true; }
    wound('body', near.onBlade, UP, 0.8);
    one.hurt(part.name, 18 + 45 * power * sharp, way, power * 0.6);
    if (power * sharp > 0.75 && part.name === 'body') { blood.chunks(near.onBlade, way, UP, 7, 0.012, 2); one.does('burst'); }
    return true;
  };
  one.struck = (part, near, way, power, heavy) => {
    one.noise('punch', near.onBody, 0.5 + 0.4 * power, 1.2);
    one.hurt(part.name, 32 * power * heavy, way, Math.min(power * (0.6 + 0.5 * heavy), 1.6));
    if (power * heavy > 1.1) { blood.spray(near.onBody, way, UP, 0.9, 'smash'); one.noise('smash', near.onBody, 0.8); one.does('burst'); }
  };
  one.shot = (part, near, way) => {
    blood.spray(near.onBlade, way, way.clone().negate(), 0.8, 'through');
    blood.spray(near.onBody, way, way, 0.9, 'sever');
    effects?.feathers(near.onBody, 14);
    if (part.name === 'head' || part.name === 'neck') return void one.does('headoff');
    wound('body', near.onBlade, way.clone().negate(), 1);
    one.hurt(part.name, 90, way, 0.5);
  };

  one.did = (what) => {
    if (what === 'headoff' && !headless) {
      headless = true;
      // its own head comes off as a loose thing
      object.updateMatrixWorld(true);
      const index = mesh.geometry.index.array, stays = [], off = [];
      const isHead = (i) => { let n = 0; for (let k = 0; k < 4; k++) if (/head|neck2/.test(names[skinIndex.getComponent(i, k)])) n += skinWeight.getComponent(i, k); return n > 0.5; };
      for (let i = 0; i < index.length; i += 3) (isHead(index[i]) && isHead(index[i + 1]) && isHead(index[i + 2]) ? off : stays).push(index[i], index[i + 1], index[i + 2]);
      mesh.geometry.setIndex(stays);
      const middle = new THREE.Vector3(0, 0.355, 0.135), shape = new THREE.BufferGeometry(), where = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) v1.fromBufferAttribute(position, i).sub(middle).toArray(where, i * 3);
      shape.setAttribute('position', new THREE.BufferAttribute(where, 3));
      shape.setAttribute('normal', mesh.geometry.attributes.normal);
      shape.setAttribute('uv', mesh.geometry.attributes.uv);
      shape.setIndex(off);
      const look = mesh.material.clone();
      look.onBeforeCompile = () => {};
      look.customProgramCacheKey = () => 'loose';
      head.group = new THREE.Group();
      const loose = new THREE.Mesh(shape, look);
      loose.castShadow = true;
      head.group.add(loose);
      head.group.scale.setScalar(S);
      options.scene.add(head.group);
      spot('head', head.at);
      head.speed.copy(speed).multiplyScalar(0.4).add(v1.set(random(-0.8, 0.8), 2.2, random(-0.8, 0.8)));
      head.spin.set(random(-9, 9), random(-9, 9), random(-9, 9));
      let raw = null;
      gore?.traverse((part) => { if (part.material?.name === 'Flesh') raw ??= part.material; });
      for (const [parent, place] of [[bones.neck2, [0, 0.004, 0]], [head.group, [0, -0.028, -0.012]]]) {
        const stump = new THREE.Mesh(new THREE.SphereGeometry(0.021, 10, 7), raw ?? look);
        stump.scale.set(1, 0.45, 1);
        stump.position.set(...place);
        parent.add(stump);
      }
      blood.spray(head.at, UP, UP, 0.8, 'sever');
      one.noise('crunch', head.at, 0.6, 1.4);
      if (one.state === 'hunting') { one.enter('dying'); lastsFor = random(4.5, 7.5); scared = 9; } // it runs on for a while
    }
    if (what === 'burst') {
      effects?.feathers(v1.copy(at).setY(at.y + 0.2), 34);
      blood.pool(at.x, at.z, 0.35);
      if (one.state !== 'dead') one.enter('dead');
      one.health = 0;
      gltf.scene.scale.set(S * 1.15, S * 0.62, S * 1.1);
    }
  };
  let lastsFor = 6;

  function live(seconds, headAt) {
    const away = v1.set(at.x - headAt.x, 0, at.z - headAt.z), far = away.length();
    scared -= seconds;
    if (one.state === 'dying') { // without a head it runs in circles
      goalYaw += random(-7, 7) * seconds;
      wants = 2.1 * (1 - one.clock / lastsFor * 0.6);
      flap = Math.max(flap, 0.6 * (1 - one.clock / lastsFor));
      if (one.clock > lastsFor) { one.enter('dead'); one.health = 0; }
      return;
    }
    if (scared > 0) {
      goalYaw = Math.atan2(away.x, away.z) + Math.sin(one.lived * 3) * 0.5;
      wants = 2.6;
      flap = Math.max(flap, 0.35);
      return;
    }
    if (far < 0.55 && mode !== 'walk') { mode = 'walk'; left = 1.5; goalYaw = Math.atan2(away.x, away.z) + random(-0.6, 0.6); }
    if ((left -= seconds) < 0) {
      mode = mode === 'walk' ? (Math.random() < 0.6 ? 'peck' : 'idle') : 'walk';
      left = mode === 'walk' ? random(1.5, 4.5) : mode === 'peck' ? random(1.8, 4) : random(1, 2.5);
      if (mode === 'walk') goalYaw = Math.hypot(at.x, at.z) > 14 ? Math.atan2(-at.x, -at.z) : one.yaw + random(-1.6, 1.6);
    }
    wants = mode === 'walk' ? 0.42 : 0;
    if ((clucks -= seconds) < 0) { clucks = random(2, 7); one.noise('cluck', at, 0.7, random(0.92, 1.1)); }
  }

  one.update = (seconds, headAt) => {
    if (seconds <= 0) return;
    one.clock += seconds;
    one.lived += seconds;
    one.painful = Math.max(one.painful - seconds, 0);
    if (one.waits > 0) one.waits -= seconds;
    if (one.puppet) {
      if (one.seen.fresh) {
        const j = one.seen.joints;
        at.set(j[0], j[1], j[2]);
        object.quaternion.set(j[3] - j[0], j[4], j[5] - j[2], j[6] - j[0]).normalize();
        flap = j[7]; pace = j[8] - j[2]; peck = j[9] - j[0]; lying = j[10];
        if (one.seen.state !== one.state) one.enter(one.seen.state);
        one.health = one.seen.health * one.person.health;
      }
    } else if (one.sinking) { one.sinkFor += seconds; at.y -= seconds * 0.12; } else {
      wants = 0;
      const alive = one.state !== 'dead', held = one.holds.filter((hold) => hold.link);
      if (alive && !held.length && !air && !(one.waits > 0)) live(seconds, headAt);
      if (held.length) { // it hangs in your hand, or on your blade
        air = true;
        const [hold, other] = held, part = one.parts().find(({ name }) => name === hold.bone) ?? one.parts()[0];
        const now = v1.lerpVectors(part.a, part.b, hold.t), goal = hold.blade ? hold.link.at : hold.at;
        const by = v2.subVectors(goal, now);
        speed.copy(by).divideScalar(Math.max(seconds, 0.008)).clampLength(0, 8);
        at.add(by);
        const legs = /leg/.test(hold.bone), hang = legs ? Math.PI * 0.94 : /neck|head/.test(hold.bone) ? -0.9 : 0;
        tilt.setFromEuler(new THREE.Euler(hang + (alive ? Math.sin(one.lived * 13) * 0.10 : 0), one.yaw, alive ? Math.sin(one.lived * 9) * 0.12 : 0, 'YXZ'));
        object.quaternion.slerp(tilt, 1 - Math.exp(-seconds * 9));
        if (alive) { flap = Math.min(flap + seconds * 5, 1); if (Math.random() < seconds * 1.4) { one.noise(Math.random() < 0.5 ? 'squawk' : 'flap', at, 0.6, random(0.9, 1.15)); effects?.feathers(at, 1); } }
        // two hands that pull: it comes apart
        if (other && !headless && hold.at.distanceTo(other.at) > 0.30 * S) { one.noise('rip', at, 0.8, 1.3); one.does('headoff'); }
        if (/neck/.test(hold.bone) && !hold.blade && alive) one.health -= seconds * 12;         // it gets no air
        if (one.health <= 0 && alive) one.die();
      } else {
        speed.y -= GRAVITY * seconds * (flap > 0.4 && alive ? 0.45 : 1);                          // it flutters down
        const ground = floorAt(at);
        at.addScaledVector(speed, seconds);
        if (at.y <= ground) {
          if (speed.y < -2.5 && one.lived - lastThud > 0.2) { lastThud = one.lived; one.noise('thud', at, clamp(-speed.y / 9, 0.1, 0.7), 1.4); if (speed.y < -7) one.hurt('body', -speed.y * 4, UP, 0.1); }
          at.y = ground;
          speed.y = Math.abs(speed.y) > 1.5 ? -speed.y * 0.25 : 0;
          speed.x *= Math.exp(-seconds * 7); speed.z *= Math.exp(-seconds * 7);
          air = speed.length() > 0.5;
        } else air = at.y > ground + 0.03;
        pace = THREE.MathUtils.damp(pace, air ? 0 : wants, 8, seconds);
        const gap = THREE.MathUtils.euclideanModulo(goalYaw - one.yaw + Math.PI, Math.PI * 2) - Math.PI;
        if (!air && alive) one.yaw += clamp(gap, -seconds * 5, seconds * 5);
        if (air) one.yaw += spin * seconds;
        at.x += Math.sin(one.yaw) * pace * seconds;
        at.z += Math.cos(one.yaw) * pace * seconds;
        const limit = floorSize / 2 - 0.4;
        at.x = clamp(at.x, -limit, limit); at.z = clamp(at.z, -limit, limit);
        if (at.y < 0.5) keepOffTable(at, at, 0.12);
        lying = THREE.MathUtils.damp(lying, alive ? 0 : 1, 6, seconds);
        tilt.setFromEuler(new THREE.Euler(air && !alive ? one.lived * 5 : 0, one.yaw, lying * 1.45, 'YXZ'));
        object.quaternion.slerp(tilt, 1 - Math.exp(-seconds * 12));
      }
      flap = Math.max(flap - seconds * (air ? 0.4 : 1.6), 0);
      peck = THREE.MathUtils.damp(peck, mode === 'peck' && alive && scared <= 0 && !held.length && !air ? 1 : 0, 7, seconds);
      if (!alive) flap = 0;
    }
    // how it holds itself
    step += pace * seconds * 15 / S;
    const swing = Math.sin(step) * clamp(pace * 1.1, 0, 0.75), bob = Math.sin(step * 2) * clamp(pace, 0, 0.5), pecks = peck * (0.62 + 0.38 * Math.sin(one.lived * 9)), dead = one.state === 'dead' ? 1 : 0;
    const beats = flap > 0.02 ? Math.sin(one.lived * 34) : 0;
    turn('neck1', 1.05 * pecks + bob * 0.35 + dead * 0.8); turn('neck2', 0.55 * pecks - bob * 0.35 + dead * 0.5); turn('head', -0.35 * pecks + dead * 0.3, Math.sin(one.lived * 1.7) * 0.3 * (1 - peck) * (1 - dead));
    turn('body', 0.35 * pecks);
    turn('leg_l', swing - 0.35 * pecks - lying * 0.7); turn('leg_r', -swing - 0.35 * pecks - lying * 0.5); turn('shin_l', Math.max(-Math.cos(step), 0) * clamp(pace, 0, 0.8) + lying * 0.8); turn('shin_r', Math.max(Math.cos(step), 0) * clamp(pace, 0, 0.8) + lying * 0.7); turn('foot_l'); turn('foot_r');
    turn('wing_l', 0, -flap * 0.4, flap * (0.95 + 0.75 * beats)); turn('wing_r', 0, flap * 0.4, -flap * (0.95 + 0.75 * beats)); turn('tail', Math.sin(one.lived * 2.3) * 0.06);
    for (const name in pose) if (bones[name]) bones[name].quaternion.copy(rest[name].turn).premultiply(q1.setFromEuler(pose[name]));
    object.updateMatrixWorld(true);
    // a fountain where its head was
    if (headless && one.state === 'dying' && Math.random() < seconds * 26 * (1 - one.clock / lastsFor)) { spot('neck2', v3); blood.drop(v3, v4.set(random(-0.5, 0.5), random(0.8, 1.9), random(-0.5, 0.5)).add(speed), random(0.003, 0.006)); }
    if (one.state === 'dead' && !pooled && one.clock > 1 && !air) { pooled = true; blood.pool(at.x, at.z, 0.28); }
    if (head.group && !head.rest) {
      head.speed.y -= GRAVITY * seconds;
      head.at.addScaledVector(head.speed, seconds);
      const ground = floorAt(head.at) + 0.026 * S;
      if (head.at.y < ground) { head.at.y = ground; head.speed.multiplyScalar(0.45).y *= -0.6; head.spin.multiplyScalar(0.5); if (head.speed.length() < 0.25) head.rest = true; }
      head.group.position.copy(head.at);
      head.group.rotation.x += head.spin.x * seconds; head.group.rotation.y += head.spin.y * seconds; head.group.rotation.z += head.spin.z * seconds;
    }
    if (head.group && one.sinking) head.group.position.y -= seconds * 0.05;
    wounds.update(seconds, blood, one.state !== 'dead', one);
  };
  let pooled = false, lastThud = -9;
  one.remove = () => { options.scene.remove(object); if (head.group) { options.scene.remove(head.group); head.group.children[0].geometry.dispose(); } mesh.geometry.dispose(); mesh.material.dispose(); mesh.skeleton.dispose(); };
  one.appear(new THREE.Vector3(), 0, 0);
  void blink;
  return one;
}

// ---------------------------------------------------------------- the snake

const JOINTS = 20, ROUND = 14, SCALES = 10;       // the picture of the scales repeats this often along the whole snake
let skin = null;
function snakeSkin() {
  if (skin) return skin;
  const loader = new THREE.TextureLoader(), get = (name, color) => { const one = loader.load(`./textures/${name}.webp`); one.wrapS = one.wrapT = THREE.RepeatWrapping; one.anisotropy = 4; if (color) one.colorSpace = THREE.SRGBColorSpace; return one; };
  const scales = get('snake_normal', false);
  scales.repeat.set(1, SCALES);
  return (skin = new THREE.MeshStandardMaterial({ map: get('snake', true), normalMap: scales, roughness: 0.52, envMapIntensity: 0.8, color: '#d9d2c8' }));
}

/** A long soft body: points on a line, with a skin around them. */
class Tube {
  constructor(scene, count, gap, thick, from = 0, all = count) {
    this.points = Array.from({ length: count }, () => ({ at: new THREE.Vector3(), old: new THREE.Vector3() }));
    this.gap = gap;
    // a thin neck, a heavy middle, and a tail that gets thin quickly
    this.thick = (i) => { const f = (i + from) / (all - 1); return thick * (0.52 + 0.56 * THREE.MathUtils.smoothstep(f, 0.02, 0.36)) * (1 - 0.66 * THREE.MathUtils.smoothstep(f, 0.58, 0.98)); };
    const shape = this.shape = new THREE.BufferGeometry();
    const rows = count * 2 - 1;
    this.rows = rows;
    shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * (ROUND + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    shape.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(rows * (ROUND + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const uv = [], index = [];
    for (let r = 0; r < rows; r++) for (let k = 0; k <= ROUND; k++) uv.push(k / ROUND, 1 - (from + r / 2) / (all - 1));
    for (let r = 0; r < rows - 1; r++) for (let k = 0; k < ROUND; k++) { const a = r * (ROUND + 1) + k, b = a + 1, c = a + ROUND + 1; index.push(a, c, b, b, c, c + 1); }
    shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    shape.setIndex(index);
    this.mesh = new THREE.Mesh(shape, snakeSkin());
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }
  /** Keeps the points at the right distance, and off the floor. `held` are points that don't move: { i, at }. */
  settle(seconds, held, drag) {
    const { points, gap } = this, steps = Math.min(Math.ceil(seconds * 90), 4), dt = seconds / steps;
    for (let s = 0; s < steps; s++) {
      points.forEach((p, i) => {
        v1.subVectors(p.at, p.old).multiplyScalar(0.985).clampLength(0, 0.12);
        p.old.copy(p.at);
        p.at.add(v1);
        p.at.y -= GRAVITY * dt * dt;
      });
      for (let round = 0; round < 8; round++) {
        for (const { i, at } of held) points[i].at.copy(at);
        for (let i = 0; i + 1 < points.length; i++) {
          v1.subVectors(points[i + 1].at, points[i].at);
          const now = v1.length() || 1e-4;
          v1.multiplyScalar((now - gap) / now * 0.5);
          points[i].at.add(v1); points[i + 1].at.sub(v1);
        }
        for (let i = 0; i + 2 < points.length; i++) { // it doesn't fold sharply
          v1.subVectors(points[i + 2].at, points[i].at);
          const now = v1.length() || 1e-4, least = gap * 1.62;
          if (now >= least) continue;
          v1.multiplyScalar((now - least) / now * 0.35);
          points[i].at.add(v1); points[i + 2].at.sub(v1);
        }
        points.forEach((p, i) => {
          const low = floorAt(p.at) + this.thick(i) * 0.9;
          if (p.at.y >= low) return;
          p.at.y = low;
          p.old.y = Math.min(p.old.y, p.at.y + 0.0004);
          p.old.x += (p.at.x - p.old.x) * drag; p.old.z += (p.at.z - p.old.z) * drag;
        });
      }
    }
  }
  draw() {
    const { points, rows } = this, { position, normal } = this.shape.attributes, side = v2, up = v3, way = v4;
    for (let r = 0; r < rows; r++) {
      const i = Math.floor(r / 2), half = r % 2, a = points[Math.max(i - 1, 0)].at, b = points[i].at, c = points[Math.min(i + 1, points.length - 1)].at, d = points[Math.min(i + 2, points.length - 1)].at;
      const here = half ? v1.copy(b).add(c).multiplyScalar(0.5625).addScaledVector(a, -0.0625).addScaledVector(d, -0.0625) : v1.copy(b);
      way.subVectors(half ? c : c, half ? b : a).normalize();
      side.crossVectors(UP, way);
      if (side.lengthSq() < 0.02) side.set(1, 0, 0);
      side.normalize();
      up.crossVectors(way, side);
      const fat = Math.max(half ? (this.thick(i) + this.thick(Math.min(i + 1, points.length - 1))) / 2 : this.thick(i), 0.002);
      for (let k = 0; k <= ROUND; k++) { // it starts under its belly
        const angle = k / ROUND * Math.PI * 2, x = -Math.sin(angle), y = -Math.cos(angle), n = r * (ROUND + 1) + k;
        const nx = side.x * x + up.x * y, ny = side.y * x + up.y * y, nz = side.z * x + up.z * y;
        // flat below, and a bit of a ridge on its back
        const wide = fat * (1 - 0.13 * Math.max(y, 0)), high = y * fat * (y < 0 ? 0.80 : 1.02);
        position.setXYZ(n, here.x + side.x * x * wide + up.x * high, here.y + side.y * x * wide + up.y * high, here.z + side.z * x * wide + up.z * high);
        normal.setXYZ(n, nx, ny, nz);
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
  remove(scene) { scene.remove(this.mesh); this.shape.dispose(); }
}

export function makeSnake(options) {
  const { gltf, scene, blood, floorSize, gore } = options;
  const one = makeBeast(options), { object } = one, S = one.size;
  const gap = 0.066 * S, thick = 0.027 * S;
  const body = new Tube(scene, JOINTS, gap, thick);
  const headModel = new THREE.Group(), headPart = gltf.scene.getObjectByName('Head'), jaw = gltf.scene.getObjectByName('Jaw'), rattle = gltf.scene.getObjectByName('Rattle');
  const pivot = new THREE.Group();
  pivot.position.set(0, -0.001, 0.012);
  jaw.position.set(0, 0.001, -0.012);
  pivot.add(jaw);
  headModel.add(headPart, pivot);
  headModel.scale.setScalar(S * 1.12);
  const tongue = new THREE.Mesh(new THREE.PlaneGeometry(0.004, 0.05).rotateX(-Math.PI / 2).translate(0, 0.0005, 0.085), new THREE.MeshStandardMaterial({ color: '#2a0d12', roughness: 0.5, side: THREE.DoubleSide }));
  headModel.add(tongue);
  const looks = one.looks = new THREE.Group();  // everything you see of it
  scene.add(looks);
  looks.add(headModel, rattle);
  for (const model of [headModel, rattle]) model.traverse((part) => { if (part.isMesh) { part.castShadow = part.receiveShadow = true; part.frustumCulled = false; } });
  looks.add(body.mesh);
  let raw = null;
  gore?.traverse((part) => { if (part.material?.name === 'Flesh') raw ??= part.material; });
  const loose = [];            // pieces that were cut off: { tube, left, caps }
  const caps = [];             // red ends: { mesh, tube, i, way }
  let length = JOINTS, slide = 0, mode = 'crawl', left = random(2, 5), goalYaw = random(-3, 3), rise = 0, open = 0, strikes = 0, lunge = 0, bit = false, hisses = 1, flick = 0, headAlive = true;
  const nose = new THREE.Vector3(), target = new THREE.Vector3(), headTurn = new THREE.Quaternion(), look = new THREE.Matrix4();
  const at = object.position;

  one.isNear = (place) => body.points.some((p) => p.at.distanceTo(place) < 1.3) || loose.some(({ tube }) => tube.points[0].at.distanceTo(place) < 1.3);
  one.parts = () => {
    const list = [];
    for (let i = 0; i + 1 < length; i++) list.push({ name: i < 2 ? 'head' : 'body', i, a: body.points[i].at.clone(), b: body.points[i + 1].at.clone(), thick: body.thick(i) + 0.006 });
    return list;
  };
  one.flesh = { places(joints) { body.points.forEach((p, i) => p.at.toArray(joints, i * 3)); [joints[60], joints[61], joints[62]] = [at.x + open, rise, at.z]; return JOINTS + 1; } };
  one.appear = (from, angle, distance) => {
    const limit = floorSize / 2 - 2, x = clamp(from.x + Math.sin(angle) * distance, -limit, limit), z = clamp(from.z + Math.cos(angle) * distance, -limit, limit);
    one.yaw = goalYaw = angle + Math.PI + random(-0.6, 0.6);
    body.points.forEach((p, i) => { p.at.set(x - Math.sin(one.yaw) * i * gap + Math.cos(one.yaw) * Math.sin(i * 0.8) * 0.06, thick, z - Math.cos(one.yaw) * i * gap - Math.sin(one.yaw) * Math.sin(i * 0.8) * 0.06); p.old.copy(p.at); });
    at.set(x, 0, z);
  };
  one.wake = (way, power) => { for (const p of body.points) p.old.addScaledVector(way, -0.03 * power).y -= 0.02 * power; };
  one.die = () => { one.health = 0; one.enter('dying'); };                                                  // it goes on wriggling for a while
  one.dropped = () => {};
  one.taken = () => { one.noise('hiss', nose, 0.9); strikes = 0.8; };

  const cap = (tube, i, forward) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), raw ?? snakeSkin());
    mesh.castShadow = true;
    scene.add(mesh);
    caps.push({ mesh, tube, i, forward });
  };
  one.cutAt = (part, near, way, power, sharp) => {
    blood.spray(near.onBlade, way, UP, 0.4 + 0.5 * power, 'cut');
    one.noise('cut', near.onBlade, 0.7, 1.2);
    if (power * sharp > 0.22 && part.i >= 1 && part.i < length - 2) one.does('cut', part.i);
    one.hurt(part.name, 25 * power, way, power * 0.4);
    return true;
  };
  one.struck = (part, near, way, power, heavy) => {
    one.noise('punch', near.onBody, 0.4 + 0.4 * power, 1.3);
    if (power * heavy > 0.9) { blood.spray(near.onBody, way, UP, 0.7, 'smash'); one.noise('smash', near.onBody, 0.7); if (part.i < 3) one.does('squash'); }
    one.hurt(part.name, 30 * power * heavy * (part.i < 3 ? 2.2 : 1), way, power * 1.4);
  };
  one.shot = (part, near, way) => { blood.spray(near.onBody, way, way, 0.9, 'sever'); if (part.i >= 1 && part.i < length - 2) one.does('cut', part.i); one.hurt(part.name, part.i < 3 ? 200 : 45, way, 0.8); };

  one.did = (what, i) => {
    i = Math.round(i);
    if (what === 'squash') { headPart.scale.set(1.25, 0.45, 1.1); headAlive = false; if (one.state === 'hunting') one.enter('dying'); }
    if (what !== 'cut' || i < 1 || i >= length - 1) return;
    // everything past the cut goes its own way
    const count = length - i, tube = new Tube(scene, count, gap, thick, i, JOINTS);
    tube.points.forEach((p, k) => { p.at.copy(body.points[i + k].at); p.old.copy(body.points[i + k].old); });
    loose.push({ tube, left: random(3.5, 7), beat: random(0, 6), end: rattleOn === body });
    if (rattleOn === body) rattleOn = tube;
    length = i + 1;
    body.shape.setDrawRange(0, (length * 2 - 2) * ROUND * 6);
    cap(body, i, 1);
    cap(tube, 0, -1);
    blood.spray(body.points[i].at, UP, UP, 0.7, 'sever');
    one.noise('crunch', body.points[i].at, 0.5, 1.5);
    if (i < 9) { headAlive = i > 3; if (one.state === 'hunting') { one.health = 0; one.enter('dying'); } }
    else one.health -= 25;
  };
  let rattleOn = body;

  function live(seconds, headAt) {
    const to = v1.set(headAt.x - body.points[0].at.x, 0, headAt.z - body.points[0].at.z), far = to.length();
    const angry = far < 1.7 || one.painful > 0.2;
    if (lunge > 0) return;
    if (angry && far < 2.2) { // it lifts its head, hisses and rattles, and then it strikes
      mode = 'coil';
      goalYaw = Math.atan2(to.x, to.z);
      rise = Math.min(rise + seconds * 1.8, 1);
      strikes += seconds;
      if ((hisses -= seconds) < 0) { hisses = random(1.6, 3); one.noise('hiss', nose, 0.9, random(0.9, 1.1)); }
      if (strikes > 1.6 && rise > 0.9 && far < 1.35) { lunge = 0.34; bit = false; strikes = random(-1.5, 0); target.copy(headAt).setY(clamp(headAt.y - 0.95, 0.35, 0.9)); one.noise('hiss', nose, 1, 1.3); }
      return;
    }
    rise = Math.max(rise - seconds * 1.5, 0);
    if (mode === 'coil') { mode = 'crawl'; left = 2; }
    if ((left -= seconds) < 0) { mode = mode === 'crawl' && Math.random() < 0.35 ? 'rest' : 'crawl'; left = random(2, 6); goalYaw = Math.hypot(at.x, at.z) > 14 ? Math.atan2(-at.x, -at.z) : one.yaw + random(-1.3, 1.3); }
  }

  const turnTo = new THREE.Vector3(), trail = [];
  one.update = (seconds, headAt) => {
    if (seconds <= 0) return;
    one.clock += seconds;
    one.lived += seconds;
    one.painful = Math.max(one.painful - seconds * 0.5, 0);
    if (one.waits > 0) one.waits -= seconds;
    const alive = one.state === 'hunting', P = body.points;
    if (one.puppet) {
      if (one.seen.fresh) {
        P.forEach((p, i) => { p.old.copy(p.at); p.at.fromArray(one.seen.joints, i * 3); });
        open = one.seen.joints[60] - one.seen.at.x; rise = one.seen.joints[61];
        if (one.seen.state !== one.state) one.enter(one.seen.state);
        one.health = one.seen.health * one.person.health;
      }
    } else if (one.sinking) {
      one.sinkFor += seconds;
      for (const tube of [body, ...loose.map((other) => other.tube)]) for (const p of tube.points) p.at.y -= seconds * 0.06;
    } else {
      const held = one.holds.filter((hold) => hold.link).map((hold) => {
        if (hold.i === undefined) { let least = 9; P.slice(0, length).forEach((p, i) => { const far = p.at.distanceTo(hold.at); if (far < least) { least = far; hold.i = i; } }); }
        return { i: Math.min(hold.i, length - 1), at: hold.blade ? hold.link.at : hold.at };
      });
      if (alive && !(one.waits > 0)) live(seconds, headAt);
      const pins = [...held], crawls = alive && !held.length && mode === 'crawl' && lunge <= 0;
      if (!crawls && (held.length || mode === 'coil')) trail.length = 0;
      if (crawls) { // the head finds its way, and the body follows in waves
        slide += seconds * 5.0;
        const gapTo = THREE.MathUtils.euclideanModulo(goalYaw - one.yaw + Math.PI, Math.PI * 2) - Math.PI;
        one.yaw += clamp(gapTo, -seconds * 1.6, seconds * 1.6);
        const way = one.yaw + Math.sin(slide) * 0.95;
        v2.copy(P[0].at).add(v1.set(Math.sin(way), 0, Math.cos(way)).multiplyScalar(0.62 * S * seconds)).setY(thick * 1.05 + 0.012);
        keepOffTable(v2, v2, 0.05);
        const limit = floorSize / 2 - 0.5;
        if (Math.abs(v2.x) > limit || Math.abs(v2.z) > limit) goalYaw = Math.atan2(-v2.x, -v2.z);
        pins.push({ i: 0, at: v2.clone().clamp(v3.set(-limit, 0, -limit), v4.set(limit, 3, limit)) });
        // no sliding sideways: every part goes exactly where the part before it was
        if (!trail.length) for (let i = length - 1; i >= 0; i--) trail.push(P[i].at.clone());
        if (trail.at(-1).distanceTo(pins[0].at) > 0.012) trail.push(pins[0].at.clone());
        let k = trail.length - 1, last = pins[0].at, far = 0;
        for (let i = 1; i < length; i++) {
          while (k > 0 && far + last.distanceTo(trail[k]) < i * gap) { far += last.distanceTo(trail[k]); last = trail[k]; k -= 1; }
          const piece = Math.max(last.distanceTo(trail[k]), 1e-5);
          v1.lerpVectors(last, trail[k], clamp((i * gap - far) / piece, 0, 1));
          P[i].at.x = v1.x; P[i].at.z = v1.z;
          P[i].old.x = v1.x; P[i].old.z = v1.z;
        }
        if (k > 40) trail.splice(0, k - 20);
      } else if (alive && !held.length && (rise > 0 || lunge > 0)) {
        const base = P[Math.min(6, length - 1)].at, front = v3.set(Math.sin(goalYaw), 0, Math.cos(goalYaw)).clone();
        one.yaw = goalYaw;
        if (lunge > 0) lunge -= seconds;
        const out = lunge > 0 ? Math.sin(clamp(1 - lunge / 0.34, 0, 1) * Math.PI) : 0;
        const up = v2.copy(base).addScaledVector(front, 0.10 * S * rise).setY(0.30 * S * rise + Math.sin(one.lived * 2.2) * 0.012).clone();
        if (out > 0) up.lerp(turnTo.copy(target).sub(base).clampLength(0, 0.40 * S).add(base).setY(clamp(target.y, 0.2, 0.42 * S)), out);
        pins.push({ i: 0, at: P[0].at.clone().lerp(up, 1 - Math.exp(-seconds * (lunge > 0 ? 40 : 7))) });
        if (lunge > 0 && !bit && out > 0.75) {
          v1.copy(headAt).setY(P[0].at.y);
          if (v1.distanceTo(P[0].at) < 0.62) { bit = true; one.noise('bite', P[0].at, 1); options.hitPlayer?.(7, 'belly', P[0].at.clone(), 0); }
        }
      }
      if ((held.length && alive) || one.state === 'dying') { // it wriggles
        const much = one.state === 'dying' ? Math.max(1 - one.clock / 6, 0) : 1;
        P.forEach((p, i) => { if (i < length) { v1.set(Math.sin(one.lived * 11 + i * 0.9), Math.cos(one.lived * 8 + i * 1.3) * 0.6, Math.cos(one.lived * 10 + i)).multiplyScalar(0.0016 * much); p.old.sub(v1); } });
        if (one.state === 'dying' && one.clock > 6) one.enter('dead');
      }
      body.settle(seconds, pins, crawls ? 0.5 : 0.25);
      for (let i = length; i < JOINTS; i++) P[i].at.copy(P[length - 1].at);
      if (one.holds.length > 1) { // two hands that pull hard: it tears
        const [x, y] = held, far = x.at.distanceTo(y.at), long = Math.abs(x.i - y.i) * gap;
        if (long > 0.05 && far > long * 1.35 + 0.05) { one.noise('rip', x.at, 0.8, 1.3); one.does('cut', Math.round((x.i + y.i) / 2)); }
      }
    }
    for (const other of loose) {
      other.left -= seconds;
      if (one.sinking) { other.tube.draw(); continue; }
      const much = clamp(other.left / 4, 0, 1);
      if (much > 0) other.tube.points.forEach((p, i) => { v1.set(Math.sin(one.lived * 12 + i * 1.1 + other.beat), 0.25 * Math.sin(one.lived * 17 + i), Math.cos(one.lived * 11 + i * 0.9 + other.beat)).multiplyScalar(0.0022 * much); p.old.sub(v1); });
      if (other.left > -1.5) { other.tube.settle(seconds, [], 0.18); other.tube.draw(); }
    }
    at.copy(P[0].at).setY(0);
    body.draw();
    // the head
    open = one.puppet ? open : THREE.MathUtils.damp(open, lunge > 0 ? 1 : alive && rise > 0.6 ? 0.35 : one.state === 'dying' ? 0.5 : 0, 16, seconds);
    nose.subVectors(P[0].at, P[1].at).normalize();
    if (rise > 0.3 && alive) nose.lerp(v1.set(Math.sin(one.yaw), -0.1, Math.cos(one.yaw)), 0.75).normalize();
    headModel.position.copy(P[0].at);
    headTurn.setFromRotationMatrix(look.lookAt(nose, v1.set(0, 0, 0), UP));
    headModel.quaternion.slerp(headTurn, 1 - Math.exp(-seconds * 22));
    pivot.rotation.x = open * 0.75;
    flick = Math.max(flick - seconds, 0);
    if (alive && flick === 0 && Math.random() < seconds * 0.9) flick = 0.45;
    tongue.visible = flick > 0 && open < 0.3;
    tongue.position.y = Math.sin(flick * 60) * 0.002;
    nose.copy(P[0].at);
    // the rattle
    const points = rattleOn.points, n = rattleOn === body ? length : points.length, last = points[n - 1].at, before = points[n - 2].at;
    rattle.visible = rattleOn !== body || length === JOINTS;
    rattle.position.copy(last);
    v1.subVectors(before, last).normalize();
    rattle.quaternion.setFromRotationMatrix(look.lookAt(v1, v2.set(0, 0, 0), UP));
    if (alive && rise > 0.5) rattle.rotateZ(Math.sin(one.lived * 90) * 0.35);
    rattle.scale.setScalar(S * 0.8);
    for (const { mesh, tube, i, forward } of caps) {
      const k = tube === body ? Math.min(i, length - 1) : 0, fat = tube.thick(k);
      mesh.position.copy(tube.points[k].at);
      v1.subVectors(tube.points[clamp(k + forward, 0, tube.points.length - 1)].at, tube.points[clamp(k - forward, 0, tube.points.length - 1)].at);
      if (v1.lengthSq() < 1e-8) v1.set(0, 0, 1);
      mesh.quaternion.setFromUnitVectors(v2.set(0, 0, 1), v1.normalize());
      mesh.scale.set(fat * 0.93, fat * 0.84, fat * 0.4);
    }
  };
  one.hide = (yes) => { looks.visible = !yes; };
  one.remove = () => { scene.remove(object, looks); body.remove(looks); for (const { tube } of loose) tube.remove(scene); for (const { mesh } of caps) { scene.remove(mesh); mesh.geometry.dispose(); } };
  one.appear(new THREE.Vector3(), 0, 0);
  void headAlive;
  return one;
}

export const makeAnimal = (options) => (options.person.animal === 'snake' ? makeSnake : makeChicken)(options);
