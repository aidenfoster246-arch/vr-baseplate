import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { handFrame } from './realhands.js?v=26';
import { TABLE } from './weapons.js?v=26';
import { reach } from './solids.js?v=26';

// The Glock 19 and the boxing gloves. Everything is in metres and seconds. Seen from the gun, X is where it points, Y is up and Z is right.
const ROUNDS = 15;
const WAIT = 0.11;                              // seconds between two shots
const FAR = 90;
const MUZZLE = [0.137, 0.1123], PORT = [0.046, 0.117, 0.013]; // where the bullet and the empty casing come out
const SLIDES = 0.031;                           // how far the slide goes back
const RELOADS_IN = 1.05;
const CASINGS = 24;
const GRAVITY = 9.8;

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();
const random = (a, b) => a + Math.random() * (b - a);
const floorAt = (at) => (Math.abs(at.x - TABLE.x) < TABLE.width / 2 && Math.abs(at.z - TABLE.z) < TABLE.depth / 2 && at.y > TABLE.height - 0.1 ? TABLE.height : 0);

/**
 * `targets()` gives everybody who can be hit, `fired(from, way)` tells the other players, and `hint(text)` shows a few words.
 * `noTable` is where nothing stops a bullet.
 */
const wallOut = new THREE.Vector3();
export function makeGuns({ scene, weapons, targets, sound, sparks, buzz, fired = () => {}, hint = () => {} }) {
  const casings = [];
  let shells = null, next = 0;
  const mags = [];

  function stateOf(weapon) {
    return (weapon.gun_ ??= { rounds: ROUNDS, back: 0, cool: 0, pulled: true, reload: 0, dry: 0, kick: 0, parts: null });
  }
  function partsOf(weapon) {
    const one = stateOf(weapon);
    if (one.parts) return one.parts;
    const find = (name) => weapon.object.getObjectByName(name);
    if (!find('Slide')) return null;
    const parts = one.parts = Object.fromEntries(['Slide', 'Barrel', 'Trigger', 'Mag', 'Casing', 'Bullet'].map((name) => [name, find(name)]));
    parts.Casing.visible = parts.Bullet.visible = false;
    if (!shells) {
      shells = new THREE.InstancedMesh(parts.Casing.geometry, parts.Casing.material.clone(), CASINGS);
      shells.material.onBeforeCompile = () => {};
      shells.frustumCulled = false;
      shells.castShadow = true;
      for (let i = 0; i < CASINGS; i++) { shells.setMatrixAt(i, m1.makeScale(0, 0, 0)); casings.push({ at: new THREE.Vector3(), speed: new THREE.Vector3(), turn: new THREE.Quaternion(), spin: new THREE.Vector3(), age: 99, rests: true, rang: false }); }
      scene.add(shells);
    }
    return parts;
  }
  const local = (weapon, x, y, z, target) => weapon.object.localToWorld(target.set(x + weapon.shift, y - weapon.handle, z));

  /** Where it points: the end of the barrel, and the way out of it. */
  function aimOf(weapon, from, way) {
    weapon.object.updateWorldMatrix(true, false);
    local(weapon, MUZZLE[0], MUZZLE[1], 0, from);
    way.set(1, 0, 0).transformDirection(weapon.object.matrixWorld);
  }

  function eject(from, way, right, up) {
    if (!shells) return;
    const one = casings[next++ % CASINGS];
    one.at.copy(from);
    one.speed.copy(right).multiplyScalar(random(1.3, 2.1)).addScaledVector(up, random(1.2, 2.0)).addScaledVector(way, random(-0.7, 0.1));
    one.turn.setFromUnitVectors(v3.set(1, 0, 0), way);
    one.spin.set(random(-20, 20), random(-30, 30), random(-20, 20));
    one.age = 0;
    one.rests = one.rang = false;
  }

  /** What you see and hear of a shot, also of somebody else's. */
  function bang(from, way) {
    sound.play('shot', from, 1.35, random(0.97, 1.03));
    sparks.muzzle(from, way);
  }

  const from = new THREE.Vector3(), way = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), end = new THREE.Vector3();
  function shoot(weapon) {
    const one = stateOf(weapon), parts = partsOf(weapon);
    if (!parts) return;
    aimOf(weapon, from, way);
    one.rounds -= 1;
    one.cool = WAIT;
    one.back = 1;
    one.kick = Math.min(one.kick + (weapon.hands.length > 1 ? 0.10 : 0.17), 0.4);
    bang(from, way);
    right.set(0, 0, 1).transformDirection(weapon.object.matrixWorld);
    up.set(0, 1, 0).transformDirection(weapon.object.matrixWorld);
    eject(local(weapon, ...PORT, v2), way, right, up);
    for (const { hand } of weapon.hands) buzz(hand, 1, 70);
    // who is in the way? It starts a bit behind the muzzle, so you can also press the gun against somebody
    const start = v1.copy(from).addScaledVector(way, -0.12).clone(), hits = [];
    for (const target of targets()) {
      const far = target.shootAt?.(start, way, FAR, false);
      if (far !== null && far !== undefined) hits.push({ target, far });
    }
    hits.sort((a, b) => a.far - b.far);
    // the floor and the table stop it
    let stops = FAR;
    if (way.y < -0.001) stops = Math.min(stops, -start.y / way.y);
    end.copy(start).addScaledVector(way, (TABLE.height - start.y) / way.y);
    const onTable = Math.abs(way.y) > 0.001 && (TABLE.height - start.y) / way.y > 0 && Math.abs(end.x - TABLE.x) < TABLE.width / 2 && Math.abs(end.z - TABLE.z) < TABLE.depth / 2 && (TABLE.height - start.y) / way.y < stops;
    if (onTable) stops = (TABLE.height - start.y) / way.y;
    const wall = reach(start, way, stops, wallOut), onWall = wall < stops;
    if (onWall) stops = wall;
    let power = 1;
    for (const { target, far } of hits) {
      if (far > stops || power < 0.4) break;
      target.shootAt(start, way, FAR, true, power);
      target.yours = true;
      power -= 0.35;                                                                   // it goes on into whoever stands behind him
    }
    if (power > 0.6 && stops < FAR) {
      end.copy(start).addScaledVector(way, stops);
      if (onWall) { sparks.burst(end, wallOut, 0.3); sound.play('crunch', end, 0.5, 1.5); }
      else if (onTable) sparks.burst(end, v3.set(0, 1, 0), 0.12);
      else sparks.dust(end.x, end.z, 0.28);
    }
    fired(from.clone(), way.clone());
    if (one.rounds <= 0) hint('Empty! Press A or B to reload');
  }

  function reload(weapon) {
    const one = stateOf(weapon), parts = partsOf(weapon);
    if (!parts || one.reload > 0 || one.rounds >= ROUNDS) return false;
    one.reload = RELOADS_IN;
    one.swapped = false;
    sound.play('magout', weapon.object.getWorldPosition(v1), 0.9);
    // the empty one falls out
    const mag = new THREE.Mesh(parts.Mag.geometry, parts.Mag.material);
    parts.Mag.updateWorldMatrix(true, false);
    parts.Mag.matrixWorld.decompose(mag.position, mag.quaternion, mag.scale);
    mag.castShadow = true;
    mag.speed = new THREE.Vector3(0, -0.8, 0).add(v2.set(0, -1, 0).transformDirection(weapon.object.matrixWorld));
    mag.age = 0;
    scene.add(mag);
    mags.push(mag);
    parts.Mag.visible = false;
    return true;
  }

  function handle(weapon, seconds, trigger) {
    const one = stateOf(weapon), parts = partsOf(weapon);
    if (!parts) return;
    one.cool -= seconds;
    one.kick *= Math.exp(-seconds * 13);
    weapon.kick = one.kick;
    const pull = weapon.hands.length ? trigger(weapon.hands[0].hand) : 0;
    if (pull < 0.35) one.pulled = false;
    else if (pull > 0.6 && !one.pulled && weapon.hands.length && !weapon.leaving) {
      one.pulled = true;
      if (one.reload > 0) { /* not now */ } else if (one.rounds > 0) { if (one.cool <= 0) shoot(weapon); } else if (one.dry++ > 0) { one.dry = 0; reload(weapon); } else sound.play('click', weapon.object.getWorldPosition(v1), 0.8);
    }
    if (one.reload > 0) {
      const before = one.reload;
      one.reload -= seconds;
      const done = 1 - one.reload / RELOADS_IN;
      if (done > 0.42) {
        parts.Mag.visible = true;
        parts.Mag.position.set(-0.022, -0.066, 0).multiplyScalar(1.2 * (1 - THREE.MathUtils.smoothstep(done, 0.42, 0.66)));
        if (!one.swapped) { one.swapped = true; sound.play('magin', weapon.object.getWorldPosition(v1), 0.9); }
      }
      if (before > RELOADS_IN * 0.16 && one.reload <= RELOADS_IN * 0.16) {
        one.rounds = ROUNDS;
        one.back = 1;
        sound.play('slide', weapon.object.getWorldPosition(v1), 0.9);
        for (const { hand } of weapon.hands) buzz(hand, 0.6, 60);
      }
    }
    const open = one.rounds <= 0;                                                         // empty: the slide stays back
    one.back = open ? Math.max(one.back, 1) : Math.max(one.back - seconds / 0.075, 0);
    parts.Slide.position.x = -SLIDES * Math.min(one.back * 1.4, 1);
    parts.Trigger.position.x = -0.0045 * Math.min(pull * 1.3, 1);
  }

  function fall(seconds) {
    if (shells) {
      let moved = false;
      casings.forEach((one, i) => {
        if (one.age > 60) return;
        one.age += seconds;
        if (one.rests && one.age < 14) return;
        moved = true;
        if (one.age > 14) { shells.setMatrixAt(i, m1.makeScale(0, 0, 0)); one.age = 99; return; }
        one.speed.y -= GRAVITY * seconds;
        one.at.addScaledVector(one.speed, seconds);
        const far = one.spin.length();
        if (far > 0.01) one.turn.premultiply(q1.setFromAxisAngle(v1.copy(one.spin).divideScalar(far), far * seconds)).normalize();
        const floor = floorAt(one.at) + 0.005;
        if (one.at.y < floor) {
          if (!one.rang) { one.rang = true; sound.play('casing', one.at, 0.5, random(0.9, 1.15)); }
          one.at.y = floor;
          one.speed.y = one.speed.y < -0.7 ? -one.speed.y * 0.38 : 0;
          one.speed.x *= 0.6; one.speed.z *= 0.6;
          one.spin.multiplyScalar(0.6);
          // it lies on its side
          v1.set(1, 0, 0).applyQuaternion(one.turn);
          one.turn.premultiply(q1.setFromUnitVectors(v1, v2.copy(v1).setY(v1.y * 0.4).normalize()));
          if (one.speed.length() < 0.06) one.rests = true;
        }
        shells.setMatrixAt(i, m1.compose(one.at, one.turn, v1.set(1, 1, 1)));
      });
      if (moved) shells.instanceMatrix.needsUpdate = true;
    }
    for (const mag of [...mags]) {
      mag.age += seconds;
      if (mag.age > 12) { scene.remove(mag); mags.splice(mags.indexOf(mag), 1); continue; }
      if (mag.rests) continue;
      mag.speed.y -= GRAVITY * seconds;
      mag.position.addScaledVector(mag.speed, seconds);
      mag.rotateZ(seconds * 2);
      const floor = floorAt(mag.position) + 0.012;
      if (mag.position.y < floor) {
        mag.position.y = floor;
        if (mag.speed.y < -1) sound.play('casing', mag.position, 0.6, 0.6);
        mag.speed.multiplyScalar(0.3).y *= -1;
        // flat on its side
        v1.set(0, 0, 1).applyQuaternion(mag.quaternion);
        mag.quaternion.premultiply(q1.setFromUnitVectors(v1, v2.set(0, v1.y < 0 ? -1 : 1, 0)));
        if (Math.abs(mag.speed.y) < 0.4) mag.rests = true;
      }
    }
  }

  return {
    ROUNDS, stateOf, aimOf, bang, casings,
    /** The gun in one of your hands, or null. */
    inHand: (hand) => (hand?.userData.weapon?.gun ? hand.userData.weapon : null),
    reload,
    /** `trigger(hand)` is how far a trigger is pulled. */
    update(seconds, trigger) {
      if (seconds <= 0) return;
      for (const weapon of weapons.all) if (weapon.gun) handle(weapon, seconds, trigger);
      fall(seconds);
    },
  };
}

// ---------------------------------------------------------------- boxing gloves

let glove = null;
const getGlove = () => (glove ??= new GLTFLoader().loadAsync('./models/weapons/gloves.glb').then(({ scene }) => { let mesh; scene.traverse((part) => { if (part.isMesh) mesh = part; }); return mesh; }, (error) => { glove = null; throw error; }));

/**
 * Gloves on two hands. `bones` are the bones of that body, `rest` gives their places in the rest pose and `restInverse` the way back.
 */
export function makeGloves({ bones, rest, restInverse }) {
  const pair = [];
  let on = false;
  const home = (name) => new THREE.Vector3().setFromMatrixPosition(rest[name]);
  return {
    get on() { return on; },
    wear(yes) {
      if (yes === on) return;
      on = yes;
      if (!yes) { for (const mesh of pair) mesh.visible = false; return; }
      if (pair.length) { for (const mesh of pair) mesh.visible = true; return; }
      getGlove().then((from) => {
        if (pair.length) return;
        for (const s of ['l', 'r']) {
          const mesh = new THREE.Mesh(from.geometry, from.material), [wrist, index, middle, pinky] = ['hand', 'index_01', 'middle_01', 'pinky_01'].map((name) => home(`${name}_${s}`));
          const long = wrist.distanceTo(middle), wide = index.distanceTo(pinky), big = Math.max((long / 0.092 + wide / 0.062) / 2, 0.85);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.multiplyMatrices(restInverse[`hand_${s}`], handFrame(wrist, index, middle, pinky, new THREE.Matrix4())).multiply(m1.makeScale(s === 'l' ? big : -big, big, big));
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          mesh.visible = on;
          bones[`hand_${s}`].add(mesh);
          pair.push(mesh);
        }
      }, (error) => console.warn('The gloves could not be loaded.', error));
    },
  };
}
