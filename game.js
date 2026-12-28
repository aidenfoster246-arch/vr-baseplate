import * as THREE from 'three';
import { makeBlood } from './blood.js?v=26';
import { Chest } from './chest.js?v=26';
import { makeRocks } from './rocks.js?v=26';
import { MAPS, makeMaps } from './maps.js?v=26';
import { torn } from './limbs.js?v=26';
import { blocks, hits as hitsWall, into, keepOut } from './solids.js?v=26';
import { makeCrowd } from './crowd.js?v=26';
import { makeHands } from './hands.js?v=26';
import { makeHealth } from './health.js?v=26';
import { dress, makeAvatars } from './avatar.js?v=26';
import { makeGiant, palmOf } from './giant.js?v=26';
import { makeGuns } from './guns.js?v=26';
import { makeHint } from './hint.js?v=26';
import { makeMe } from './me.js?v=26';
import { makeMenu } from './menu.js?v=26';
import { cleanName, makeNames } from './names.js?v=26';
import { makeOnly } from './only.js?v=26';
import { makeOnline } from './online.js?v=26';
import { EDGE_TURNED } from './enemy.js?v=26';
import { ANIMALS, EVERYONE, GIANT, PEOPLE } from './people.js?v=26';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeRealHands } from './realhands.js?v=26';
import { drawOnce, sendNext } from './smooth.js?v=26';
import { makeSound } from './sound.js?v=26';
import { makeSparks } from './sparks.js?v=26';
import { KINDS, TABLE, crossing, edgeFirst, keepOffTable, makeWeapons, moveTable } from './weapons.js?v=26';
import { SUN, makeWorld } from './world.js?v=26';

// Change these to tune how the game feels. Everything is in metres.
const WALK_SPEED = 7.5;       // metres per second at full thumbstick
const RUN_SPEED = 14;         // the same, while you hold the left trigger
const TURN_SPEED = 190;       // degrees per second at full right thumbstick
const SPEED_UP = 11;          // how quickly you get going: higher is snappier
const SLOW_DOWN = 16;         // and how quickly you stop
const BASEPLATE_SIZE = 100;   // how wide the baseplate is
const STICK_DEAD_ZONE = 0.15;  // ignore tiny thumbstick drift
const EDGE_DISTANCE = 0.3;    // stop this far from the edge
const TABLE_GAP = 0.16;       // how close you can walk to the table
const LOST_HAND = 1.1;         // seconds a bare hand that the cameras lost goes on holding what it has
const BODY_REACH = 0.07;      // how close your hand must be to an enemy to grab him

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.debug.checkShaderErrors = location.hostname === 'localhost'; // asking for errors makes every new shader wait
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor'); // you are your real height
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const world = makeWorld(scene, renderer, BASEPLATE_SIZE);

// The player is a group: moving it moves your head and both hands together.
const player = new THREE.Group();
const head = new THREE.PerspectiveCamera(60, 1, 0.05, 1000);
head.position.set(0, 1.7, 0);
player.add(head);
scene.add(player);

const sound = makeSound(head);
const sparks = makeSparks(scene);
const weapons = makeWeapons(scene, player, BASEPLATE_SIZE, runsInto);
const grips = [0, 1].map((i) => {
  const grip = renderer.xr.getControllerGrip(i); // follows your controller
  player.add(grip);
  grip.addEventListener('connected', ({ data }) => {
    if (grip.userData.lostAt && (grip.userData.side !== data?.handedness || !data?.hand)) letGo(grip, true); // another hand comes back
    grip.userData.lostAt = 0;
    grip.userData.gamepad = data?.gamepad;
    grip.userData.side = data?.handedness;
  });

  // Squeeze the grip button to grab: any part of your weapon, or any part of an enemy. With nothing near, it makes a fist.
  grip.addEventListener('squeezestart', () => grab(grip));
  grip.addEventListener('squeezeend', () => letGo(grip));
  // Two bare hands close together: the cameras lose one of them for a moment. It doesn't let go of anything yet.
  grip.addEventListener('disconnected', () => { if (grip.userData.isHand && (grip.userData.holding || grip.userData.weapon)) grip.userData.lostAt = performance.now(); else letGo(grip, true); });
  return grip;
});
const hands = makeHands(grips, player, () => me.gloved);
const hint = makeHint(head);
// Where you point, for the menu and the gun
const rays = [0, 1].map((i) => { const ray = renderer.xr.getController(i); player.add(ray); return ray; });

/** Makes a controller vibrate. */
function buzz(hand, strength, milliseconds) {
  hand?.userData.gamepad?.hapticActuators?.[0]?.pulse?.(strength, milliseconds);
}

const palm = new THREE.Vector3();
const headPosition = new THREE.Vector3();
const facing = new THREE.Euler(0, 0, 0, 'YXZ');
const turn = new THREE.Quaternion();
const pace = new THREE.Vector3();       // how fast you are going right now

function grab(grip, reach = BODY_REACH) {
  if (grip.userData.lost) return; // there is no hand
  weapons.firm(grip); // a weapon that just appeared in your hand: now you really hold it
  if (grip.userData.holding || grip.userData.weapon || grip.userData.table) return;
  if (giant?.on) { grabBig(grip); return; }
  const weapon = weapons.near(grip);
  const body = crowd.near(grip.getWorldPosition(palm), reach);
  if (!weapon && !body && reach === BODY_REACH) { // the table: hold on to it
    const spot = tableSpot(palm);
    if (spot) {
      grip.userData.table = { at: spot, offset: palm.clone().sub(spot).multiplyScalar(0.3), speed: new THREE.Vector3() };
      buzz(grip, 0.4, 45);
      return;
    }
  }
  // with a bare hand you can also take something that lies further away: reach out to it, and close your hand
  if (!weapon && !body && grip.userData.isHand && reach === BODY_REACH) {
    const far = reachedFor(grip);
    if (far) { far.take(grip); return; }
  }
  if (weapon && (!body || weapon.gap < Math.max(body.gap, 0) + 0.03)) {
    weapon.take();
    buzz(grip, 0.6, 60);
  } else if (body) {
    grip.userData.holding = body.take(grip);
    grip.userData.holdAt = grip.worldToLocal(palm.add(grip.userData.holding.offset));
    buzz(grip, 0.7, 70);
  }
}

const BIG_REACH = 0.30;        // how close his palm has to be to somebody
const preyAt = new THREE.Vector3(), preyWay = new THREE.Vector3();
// Where a limb of another player tears off when Bigfoot holds it there: from 0 (at his body) to 1
const TEARS_AT = { upperarm: 0.17, lowerarm: 0.42, hand: 0.76, thigh: 0.17, calf: 0.47, foot: 0.84 };
const YANKS = 3.8, YANKS_HARD = 1.2;   // this fast your hand yanks a limb off, in metres a second (you are big, so everything goes twice as fast)
const LIFTED = 0.5, HANGS = 0.4;       // once he hangs in the air for a moment you swing him around, and don't yank any more
const CALM = 0.08;                     // the first moment after you grab doesn't count: your hand was still coming
const MIGHT = 6;                       // how many times stronger Bigfoot is than you

/** You are Bigfoot: you pick up whoever is near your palm, also another player. With your other hand you get an arm or a leg of him. */
function grabBig(grip) {
  giant.palm(grip.userData.side, palm) ?? grip.getWorldPosition(palm);
  grip.userData.calm = CALM;
  grip.userData.jerk = 0;
  const twin = grips.find((one) => one !== grip)?.userData ?? {};
  let best = null;
  for (const other of online.others.values()) {
    if (!other.alive || !other.target?.carry || !other.avatar?.seen.fresh || other.target.big?.()) continue;
    const held = twin.prey?.other === other && !twin.prey.torn;
    let far = 9;
    for (const name of ['chest', 'belly', 'head']) far = Math.min(far, other.target.zone(name, preyAt)?.distanceTo(palm) ?? 9);
    const part = other.avatar.partAt(palm, BIG_REACH, held ? 2.4 : 2.2), [, kind, s] = part?.bone.match(/^(upperarm|lowerarm|hand|thigh|calf|foot)_([lr])$/) ?? [];
    const limb = kind && `${/arm|hand/.test(kind) ? 'arm' : 'leg'}_${s}`, whole = limb && other.avatar.limbs?.has(limb);
    if (whole) far = Math.min(far, part.at.distanceTo(palm));
    if (far < BIG_REACH + 0.32 && (!best || held || far < best.far)) best = { far, target: other.target, other, limb: whole ? limb : null, cut: TEARS_AT[kind] ?? 0.17 };
    if (held && best?.other === other) break;
  }
  if (best) {
    const chest = best.limb && best.target.zone('chest', preyAt);
    const prey = grip.userData.prey = { ...best, was: palm.clone(), from: palm.clone(), speed: new THREE.Vector3(), way: chest ? chest.clone().sub(palm).clampLength(0, 1.1) : null, since: performance.now(), wear: 0, hung: 0, apart: null, torn: false, taken: false };
    if (twin.prey?.other === prey.other) prey.apart = twin.prey.apart = twin.prey.was.distanceTo(palm);
    buzz(grip, 1, 120);
    if (!prey.apart) sound.play('growl', palm, 1, 0.85);
    return;
  }
  const mine = twin.holding && [...crowd.people, ...crowd.bodies].find((one) => one.holds?.includes(twin.holding)); // whom your other hand holds
  const body = crowd.near(palm, BIG_REACH, mine, 2.2) ?? crowd.near(grip.getWorldPosition(palm), BIG_REACH, mine, 2.2);
  if (!body) return;
  grip.userData.strong = MIGHT;
  grip.userData.holding = body.take(grip);
  grip.userData.holdAt = grip.worldToLocal(palm.add(grip.userData.holding.offset));
  buzz(grip, 0.8, 90);
}
/** How fast your big hand goes, without your walking and turning. */
function feelJerk(grip, seconds) {
  const { userData } = grip;
  if (!giant.palm(userData.side, preyAt)) return;
  player.worldToLocal(preyAt).multiplyScalar(player.scale.x);
  if ((userData.calm = (userData.calm ?? 0) - seconds) > 0) userData.jerk = 0;
  else if (userData.palmWas) userData.jerk = THREE.MathUtils.lerp(userData.jerk ?? 0, Math.min(preyAt.distanceTo(userData.palmWas) / Math.max(seconds, 0.004), 12), Math.min(seconds * 22, 1));
  (userData.palmWas ??= new THREE.Vector3()).copy(preyAt);
}
/** The other hand, when that holds the same player. */
const twinOf = (grip, prey) => grips.find((one) => one !== grip && one.userData.prey?.other === prey.other && !one.userData.prey.torn) ?? null;
/** Whom you hold goes where your hand goes. */
function carryPrey(grip, seconds) {
  const { prey } = grip.userData;
  if (!prey) return;
  if (!giant.on) { grip.userData.prey = null; return; }
  if (!giant.palm(grip.userData.side, preyAt)) return;
  prey.speed.lerp(preyWay.subVectors(preyAt, prey.was).divideScalar(seconds).clampLength(0, 16), Math.min(seconds * 12, 1));
  prey.was.copy(preyAt);
  if (prey.torn) return;                 // only his arm or his leg is left in your hand
  if (!prey.other.alive || !online.others.has(prey.other.id)) { grip.userData.prey = null; return; }
  const twin = twinOf(grip, prey);
  if (prey.limb && tearOff(grip, prey, twin, seconds)) return;
  if (twin && twin.userData.prey.since < prey.since) return; // the hand that had him first carries him
  if (prey.way) preyAt.add(prey.way);
  prey.target.carry(preyAt, null);
}
/** You hold him by an arm or a leg: pull it away from your other hand, or yank at it, and it comes off. Returns whether it did. */
function tearOff(grip, prey, twin, seconds) {
  prey.hung = prey.was.y - prey.from.y > LIFTED ? prey.hung + seconds : 0;
  const pulling = twin && prey.apart !== null ? THREE.MathUtils.clamp((prey.was.distanceTo(twin.userData.prey.was) - prey.apart - 0.25) / 0.45, 0, 1) : 0;
  const yank = prey.hung < HANGS ? THREE.MathUtils.clamp(((grip.userData.jerk ?? 0) - YANKS) / YANKS_HARD, 0, 1) : 0;
  prey.wear = Math.max(prey.wear + (pulling + 3 * yank) * MIGHT * seconds / 2 - (pulling || yank ? 0 : seconds * 0.3), 0);
  if (pulling || yank) for (const one of [grip, twin]) buzz(one, 0.3 + 0.7 * Math.min(prey.wear, 1), 40);
  if (prey.wear < 1) return false;
  prey.torn = true;
  prey.since = performance.now();
  if (!prey.other.avatar?.limbs?.has(prey.limb)) return true; // it was gone already
  prey.target.tear(prey.was, prey.limb, prey.cut, grip.userData.side === 'left' ? 'l' : 'r');
  if (!twin) prey.target.carry(null, preyWay.copy(prey.speed).multiplyScalar(0.25).clampLength(0, 4)); // the rest of him falls down
  sound.play('rip', prey.was, 1.3, 0.85);
  sound.play('growl', headAt, 0.8, 0.9);
  for (const one of [grip, twin]) buzz(one, 1, 300);
  maps.cheer(0.9, 'ooh');
  return true;
}
function letGoPrey(grip) {
  const { prey } = grip.userData;
  if (!prey) return;
  grip.userData.prey = null;
  if (prey.torn) return void (prey.speed.length() > 3 && sound.play('swish', prey.was, 1, 0.8)); // you throw his arm away
  const twin = twinOf(grip, prey)?.userData.prey;
  if (twin) { // your other hand still has him
    const chest = twin.limb && twin.target.zone('chest', preyAt);
    twin.way = chest ? chest.clone().sub(twin.was).clampLength(0, 1.1) : null;
    twin.from.copy(twin.was);
    twin.apart = null;
    return;
  }
  prey.target.carry(null, prey.speed.multiplyScalar(1.15).clampLength(0, 12));
  if (prey.speed.length() > 3) sound.play('swish', prey.was, 1.2, 0.6);
}

const TABLE_REACH = 0.085;     // how close your hand has to be to the table to hold on to it
/** The place on the table top that is nearest to your hand, or null when it is too far. */
function tableSpot(at) {
  const spot = new THREE.Vector3(THREE.MathUtils.clamp(at.x, TABLE.x - TABLE.width / 2, TABLE.x + TABLE.width / 2), THREE.MathUtils.clamp(at.y, TABLE.height - 0.05, TABLE.height), THREE.MathUtils.clamp(at.z, TABLE.z - TABLE.depth / 2, TABLE.z + TABLE.depth / 2));
  return spot.distanceTo(at) < TABLE_REACH ? spot : null;
}

const tug = new THREE.Vector3(), handAt = new THREE.Vector3();
/** You hold on to the table: your hand stays there, and when you pull or push, you move. Returns false when you don't. */
function pullAlong(seconds) {
  const on = grips.filter((grip) => grip.userData.table && grip.visible);
  if (!on.length) return false;
  tug.set(0, 0, 0);
  for (const grip of on) tug.add(grip.userData.table.at).add(grip.userData.table.offset).sub(grip.getWorldPosition(handAt));
  tug.divideScalar(on.length).setY(0).clampLength(0, 0.3);
  player.position.add(tug);
  player.updateMatrixWorld(true);
  if (keepOffTable(head.getWorldPosition(headPosition), player.position, TABLE_GAP * 0.8)) player.updateMatrixWorld(true);
  for (const grip of on) grip.userData.table.speed.lerp(handAt.copy(tug).divideScalar(seconds).clampLength(0, 4), Math.min(seconds * 14, 1));
  pace.set(0, 0, 0);
  thrown.set(0, 0, 0);
  return true;
}
/** The hand you see stays at the table. When yours is too far away from it, it slips off. */
function stayOnTable(grip) {
  const { table } = grip.userData;
  tug.copy(table.at).add(table.offset).sub(grip.getWorldPosition(handAt));
  if (tug.length() > 0.42 || !grip.visible) return void letGo(grip, true);
  (grip.userData.carried ??= new THREE.Matrix4()).multiplyMatrices(offHim.makeTranslation(tug), grip.matrixWorld);
}

const reachWay = new THREE.Vector3(), reachAt = new THREE.Vector3();
/** What you reach for with a bare hand: something that lies there, right behind your hand when you look at it. */
function reachedFor(grip) {
  head.getWorldPosition(headPosition);
  grip.getWorldPosition(palm);
  if (palm.distanceTo(headPosition) < 0.34) return null;      // your arm isn't stretched out
  reachWay.subVectors(palm, headPosition).normalize();
  let best = null;
  for (const weapon of weapons.all) {
    if (weapon.hands.length || weapon.leaving || weapon.stuck) continue;
    const far = weapon.object.getWorldPosition(reachAt).distanceTo(palm);
    if (far > 4 || far < 0.15) continue;
    const angle = reachAt.sub(headPosition).normalize().angleTo(reachWay);
    if (angle < 0.20 + 0.10 / far && (!best || angle < best.angle)) best = { angle, weapon };
  }
  return best && { weapon: best.weapon, take: (hand) => { weapons.fetch(best.weapon, hand); buzz(hand, 0.6, 60); } };
}
/** A ring around what your bare hand would take. */
const reachRing = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.004, 6, 36), new THREE.MeshBasicMaterial({ color: '#c4e06a', transparent: true, opacity: 0.8, depthTest: false, toneMapped: false, fog: false }));
reachRing.visible = false;
reachRing.renderOrder = 5;
scene.add(reachRing);
function showReach() {
  let found = null;
  for (const grip of grips) if (grip.userData.isHand && grip.visible && !grip.userData.weapon && !grip.userData.holding && !grip.userData.lost && !menu.open && (realHands.of(grip.userData.side)?.curl ?? 1) < 0.5) found ??= weapons.near(grip) ? null : reachedFor(grip);
  reachRing.visible = !!found;
  if (!found) return;
  found.weapon.object.getWorldPosition(reachRing.position);
  reachRing.quaternion.copy(head.getWorldQuaternion(turn));
}

function letGo(grip, always = false) {
  weapons.letGo(grip, always);
  letGoPrey(grip);
  if (grip.userData.holding || grip.userData.table) grip.userData.carried = null;
  if (grip.userData.table) thrown.add(tug.copy(grip.userData.table.speed).multiplyScalar(0.6)).clampLength(0, 3); // you pulled yourself along: you go on for a bit
  grip.userData.table = null;
  grip.userData.holding?.letGo();
  grip.userData.holding = null;
}

const onHim = new THREE.Vector3(), offHim = new THREE.Matrix4();
/** The hand you see stays on what it holds, also when he is too heavy to come along at once. */
function stayOn(grip, hold) {
  if (hold.piece || !hold.link?.soft) { grip.userData.carried = null; return; }
  onHim.lerpVectors(hold.link.a.at, hold.link.b.at, hold.link.t).sub(hold.at);
  if (!Number.isFinite(onHim.x) || onHim.length() > 0.7) { grip.userData.carried = null; return; }
  (grip.userData.carried ??= new THREE.Matrix4()).multiplyMatrices(offHim.makeTranslation(onHim), grip.matrixWorld);
}

/** What you hold of an enemy follows your hand. The harder you pull and the looser it gets, the more you feel it. */
function holdOn(time, seconds) {
  if (giant.on) for (const grip of grips) feelJerk(grip, seconds);
  for (const grip of grips) {
    carryPrey(grip, seconds);
    if (grip.userData.lostAt && performance.now() - grip.userData.lostAt > LOST_HAND * 1000) { grip.userData.lostAt = 0; letGo(grip, true); }
    if (grip.userData.table) { stayOnTable(grip); continue; }
    const hold = grip.userData.holding;
    if (!hold) continue;
    hold.at.copy(grip.userData.holdAt);
    grip.localToWorld(hold.at);
    stayOn(grip, hold);
    if (hold.ripped) { // it came off
      hold.ripped = false;
      buzz(grip, 1, 260);
      me.stain(grip.userData.side, 'palm', 1);
      me.stain(grip.userData.side, 'palm', 1);
    } else if (hold.cracked) { // a bone broke
      hold.cracked = false;
      buzz(grip, 1, 200);
    } else if (hold.bending > 0.25 && time > (grip.userData.nextBuzz ?? 0)) { // it is about to break
      grip.userData.nextBuzz = time + 0.05;
      buzz(grip, 0.2 + 0.7 * hold.bending, 40);
    } else if (hold.pulling > 0.05 && time > (grip.userData.nextBuzz ?? 0)) {
      grip.userData.nextBuzz = time + 0.06;
      buzz(grip, Math.min(0.12 + 0.35 * hold.pulling + 0.5 * hold.torn, 1), 45);
    }
  }
}

// --- The enemies, the blood and your own health
const headAt = new THREE.Vector3();
const dropAt = new THREE.Vector3();
const dropSpeed = new THREE.Vector3(0, -0.2, 0);
const hitFrom = new THREE.Vector3();
const bladeSpeed = new THREE.Vector3();
const sheet = (name) => {
  const picture = new THREE.TextureLoader().load(`./textures/${name}.webp`, (texture) => renderer.initTexture(texture));
  picture.anisotropy = 4;
  return picture;
};
let giant = null;              // you, when you are Bigfoot (see giant.js)
const me = makeMe({ scene, renderer, head, grips, blood: () => blood, noise: (kind, at, loud) => { if (giant?.on && kind === 'step') { sound.play('hoof', at, 0.55 + loud, 0.6); sparks.dust(at.x, at.z, 0.45); } else sound.play(kind, at, loud); } });
const blood = makeBlood({
  scene,
  floorSize: BASEPLATE_SIZE,
  sheets: { splash: sheet('splash'), marks: sheet('splats') },
  sun: SUN,
  catchers: () => [me, ...crowd.people, ...crowd.bodies, ...crowd.players], // drops can land on you too
});
// Everything that makes blood fly also makes a sound.
const HEARD = { cut: ['cut', 1], sever: ['cut', 0.85], stab: ['stab', 1], pull: ['stab', 0.8], through: ['stab', 0.9], smash: ['smash', 1], slit: ['cut', 1.2], cough: ['gurgle', 1] };
const splash = blood.spray;
blood.spray = (at, swing, outward, power, kind = 'cut') => {
  splash(at, swing, outward, power, kind);
  const [what, pitch] = HEARD[kind] ?? [];
  if (what) sound.play(what, at, 0.35 + 0.65 * Math.min(power, 1.2), pitch);
  if (kind === 'sever' || (kind === 'smash' && power > 0.95)) sound.play('crunch', at, 0.8);
};

// --- Metal on metal, and things that shake
let lastClang = -1;
/** Two weapons hit each other. `hard` is 0 to 1. */
function clang(at, hard, heavy, weapon) {
  const now = performance.now() / 1000;
  if (now - lastClang < 0.07) return;
  lastClang = now;
  sound.play(heavy ? 'clang' : 'clash', at, 0.35 + 0.8 * hard, heavy ? 0.85 : 1);
  sparks.burst(at, clangWay.set(Math.random() - 0.5, 1, Math.random() - 0.5), hard);
  for (const { hand: grip } of weapon?.hands ?? []) buzz(grip, 0.35 + 0.65 * hard, 50 + 110 * hard);
}
const clangWay = new THREE.Vector3();

/** You feel something heavy, more when it is close. */
function shake(much, from) {
  const near = Math.max(1 - from.distanceTo(headAt) / 11, 0) * much;
  if (near > 0.05) for (const grip of grips) buzz(grip, Math.min(near * 1.1, 1), 60 + 140 * near);
}

const lineFrom = new THREE.Vector3(), lineTo = new THREE.Vector3(), swingSpeed = new THREE.Vector3(), swingWay = new THREE.Vector3();
/** What a weapon in your hands runs into: enemies, the axes of the Minotaur, and the weapons of other players. See `lean` in weapons.js. */
function runsInto(weapon, a, b, fat, list, line) {
  const met = (name) => ((weapon.met ??= {})[`${line} ${name}`] ??= { side: 0, seen: 0, since: 0 });
  const { path } = weapon;
  path.speedAt(path.to, swingSpeed);
  if (weapon.swing.lengthSq() > swingSpeed.lengthSq() * 1.5) swingSpeed.copy(weapon.swing); // a swing that just started
  const quick = swingSpeed.length();
  swingWay.subVectors(path.to, path.from).normalize();
  const thrusts = quick > (weapon.blunt ? 0.25 : 0.05) && swingSpeed.dot(weapon.point === path ? swingWay : swingWay.subVectors(weapon.point.to, weapon.point.from).normalize()) > quick * (quick < 0.4 ? 0.75 : 0.55);
  const cuts = !weapon.blunt && ((quick > 1.2 && edgeFirst(path, weapon, swingSpeed, EDGE_TURNED)) || weapon.throttle > 0.4);
  for (const one of [...crowd.people, ...crowd.players, ...crowd.bodies]) one.contacts(a, b, fat, list, met);
  if (thrusts || cuts) for (let i = list.length - 1; i >= 0; i--) if (!list[i].metal && (thrusts || offLine(list[i].at, path.from, path.to) < 0.34)) list.splice(i, 1); // it goes in, but its handle doesn't
  for (const other of online.others.values()) {
    const theirs = other.weapon;
    if (!theirs || theirs.leaving) continue;
    theirs.line(lineFrom, lineTo);
    const hit = crossing(a, b, lineFrom, lineTo, fat + 0.018, met(other.id));
    if (hit) list.push({ ...hit, hard: 1, metal: true, speed: theirs.path.speedAt(theirs.path.to, new THREE.Vector3()) });
  }
  const world_ = list.length;
  blocks(a, b, Math.max(fat, 0.006), BASEPLATE_SIZE / 2, list);
  const board = into(a, b, TABLE.x - TABLE.width / 2, TABLE.x + TABLE.width / 2, TABLE.height - 0.045, TABLE.height, TABLE.z - TABLE.depth / 2, TABLE.z + TABLE.depth / 2, Math.max(fat, 0.006));
  if (board) list.push({ ...board, hard: 1, ground: true, wood: true });
  for (let i = world_; i < list.length; i++) list[i].push = (into_) => knocksOn(weapon, list[i], into_);
  for (const contact of list) if (contact.ground) continue; else if (contact.metal) contact.push = (into) => { if (into > 0.7) clang(contact.at, Math.min(into / 7, 1), weapon.mass > 1.7 || quick > 9, weapon); };
  else if (contact.haft && !(weapon.knocks > 0) && offLine(contact.at, path.from, path.to) > 0.13) { // not with the end that is meant for it
    const { push } = contact;
    contact.push = (into, seconds) => {
      push(into, seconds);
      if (into < 2.4 || weapon.knocks > 0) return;
      const power = Math.min(into * (0.5 + 0.35 * Math.sqrt(weapon.mass)) / 9, 0.8);
      contact.haft(power);
      weapon.knocks = 0.4;
      for (const { hand: grip } of weapon.hands) buzz(grip, 0.3 + 0.6 * power, 80);
    };
  }
}

let lastKnock = -1;
/** Your weapon hits the ground, a wall or the table: you hear and feel it, and iron on stone makes sparks. */
function knocksOn(weapon, { at, out, wood }, hard) {
  const now = performance.now() / 1000;
  if (hard < 0.9 || now - lastKnock < 0.12) return;
  lastKnock = now;
  const much = Math.min(hard / 8, 1), big = weapon.mass > 4;
  if (wood || weapon.blunt) sound.play(big ? 'thud' : 'haft', at, 0.3 + 0.7 * much, big ? 0.8 : 1);
  else sound.play('clash', at, 0.25 + 0.5 * much, 0.92);
  if (!wood && !/bat|spear|shovel/.test(weapon.kind) && hard > 2) sparks.burst(at, out, much * 0.7);
  if (big && hard > 2.5) { sparks.dust(at.x, at.z, 0.4 + 0.5 * much); shake(0.5 * much, at); }
  for (const { hand: grip } of weapon.hands) buzz(grip, 0.25 + 0.6 * much, 40 + 70 * much);
}

/** How far `at` is from the line a-b. */
function offLine(at, a, b) {
  c1.subVectors(b, a);
  return c2.subVectors(at, a).addScaledVector(c1, -THREE.MathUtils.clamp(c2.dot(c1) / Math.max(c1.lengthSq(), 1e-8), 0, 1)).length();
}

const c1 = new THREE.Vector3(), c2 = new THREE.Vector3(), c3 = new THREE.Vector3();
/** The weapons you hold up in front of a boss: how much they can stop depends on how heavy they are, and on two hands. */
const guards = [];
function yourGuards() {
  guards.length = 0;
  for (const weapon of weapons.all) {
    if (!weapon.hands.length || weapon.leaving || weapon.stuck) continue;
    const guard = (weapon.guard ??= { from: new THREE.Vector3(), to: new THREE.Vector3(), strength: 0, weapon });
    weapon.line(guard.from, guard.to);
    const quick = weapon.path.speedAt(weapon.path.to, swingSpeed).length();
    guard.strength = (weapon.hands.length > 1 ? 1.12 : 0.66) * (0.55 + 0.35 * Math.sqrt(weapon.mass)) + (quick > 2.5 ? 0.22 : 0); // hitting back at the right moment helps
    guards.push(guard);
  }
  return guards;
}

// --- The maps
const maps = makeMaps({ scene, renderer, head, world, sound, shake, dust: sparks.dust });
const STARTS = { airfield: [0, 0], city: [0, 4], coliseum: [0, 8] }, TABLES = { airfield: [-0.1, -1.2], city: [6.6, 1.2], coliseum: [-7.5, 9.5] };
/** Everybody goes to another map. `mine` is whether you picked it: then the others in your room come along. */
function changeMap(key, mine = true) {
  if (key === maps.current && !maps.busy) return;
  maps.go(key, () => {
    crowd.sweep();                                  // everybody sends his own away
    rocks.clear();
    blood.clear();
    moveTable(...TABLES[key]);
    carried.on = carried.flies = false;
    pace.set(0, 0, 0); thrown.set(0, 0, 0);
    const [x, z] = STARTS[key], aside = online.net.room ? (Math.random() - 0.5) * 5 : 0;
    putYou(headAt.set(x + aside, 0, z), { x: x + aside, z: z - 1 });
    player.position.y = 0;
    for (const weapon of weapons.all) if (!weapon.hands.length) weapon.vanish(); // what lies around stays behind
  });
  if (mine) online.mapChosen();
}
/** Puts you somewhere else, looking at a place. */
function putYou(place, look) {
  player.updateMatrixWorld(true);
  facing.setFromQuaternion(head.getWorldQuaternion(turn));
  player.rotation.y += Math.atan2(place.x - look.x, place.z - look.z) - facing.y;
  player.updateMatrixWorld(true);
  head.getWorldPosition(headPosition);
  player.position.x += place.x - headPosition.x;
  player.position.z += place.z - headPosition.z;
  player.updateMatrixWorld(true);
  if (keepOffTable(head.getWorldPosition(headPosition), player.position, 0.4)) player.updateMatrixWorld(true);
  pace.set(0, 0, 0);
  me.jump();
  for (const hand of hands) hand.path.restart();
}
const gateAt = new THREE.Vector3(0, 1.7, -1);
/** In the coliseum the Minotaur waits behind the iron gate. */
function enters(enemy) {
  if (maps.current !== 'coliseum' || enemy.person.name !== 'Minotaur' || enemy.puppet || !maps.openGate(enemy)) return;
  enemy.appear(gateAt, Math.PI, -maps.GATE.z - 1);
  enemy.wait(maps.GATE.wait);
  online.gate();
}
const wallHit = { at: new THREE.Vector3(), out: new THREE.Vector3() };
const rocks = makeRocks({ stops: (from, to, wide) => (hitsWall(from, to, wide, wallHit.at, wallHit.out) ? wallHit : null), scene, sound, dust: sparks.dust, shake, edge: BASEPLATE_SIZE / 2, you: () => (health.knockedOut ? null : yourself), hit: (...how) => hitYou(...how) });
const yourself = { at: headAt, zone: me.zone };
const crowd = makeCrowd({
  scene,
  renderer,
  blood,
  floorSize: BASEPLATE_SIZE,
  you: me,
  hitPlayer: hitYou,
  sound,
  effects: {
    drop: (at, speed) => weapons.lay('minoaxe', at, speed),
    dust: sparks.dust, feathers: sparks.feathers, shake,
    holdRock: rocks.hold, throwRock: rocks.throw,
    clash(at, hard, guard, speed) {
      clang(at, hard, true, guard.weapon);
      guard.weapon?.knock(speed);
      guard.blocked?.(at);
    },
  },
  targets: () => online.targets(headAt, hitYou, yourGuards, carryYou, pace, { big: () => giant.on, rip: ripYou, arms: () => ['arm_l', 'arm_r'].filter((limb) => me.limbs?.has(limb)).length }),
  most: (n) => online.room(n),
  came: (enemy) => { online.came(enemy); enters(enemy); },
  killed: (one) => { maps.cheer(1); if (one.person.name === 'Bigfoot') youKilledHim(one); },
  sinks: (enemy) => online.sinks(enemy),
  goes: (enemy) => online.goes(enemy),
});

const thrown = new THREE.Vector3();     // how fast a really hard hit throws you back

// --- Bigfoot picks you up and throws you. `carried.at` is where his hand is
const carried = { on: false, flies: false, at: new THREE.Vector3(), speed: new THREE.Vector3(), seen: 0 };
/** Somebody carries you at a place, or (without a place) lets go of you with a speed. */
function carryYou(at, speed = null) {
  if (at && giant.on) return; // you are too big for that
  if (at) { carried.on = true; carried.flies = false; carried.at.copy(at); carried.seen = 0; return; }
  if (!carried.on) return;
  carried.on = false;
  carried.flies = true;
  carried.speed.copy(speed ?? carried.speed.set(0, 0, 0)).clampLength(0, 12);
}
/** Moves you while you hang in his hand or fly through the air. Returns whether you do. */
function fly(seconds) {
  if (!carried.on && !carried.flies) return false;
  head.getWorldPosition(headPosition);
  const limit = BASEPLATE_SIZE / 2 - EDGE_DISTANCE;
  if (carried.on) {
    if ((carried.seen += seconds) > 0.8 || health.knockedOut) { carryYou(null); return true; }
    // your chest is in his hand. It follows softly, so it doesn't shake
    const by = 1 - Math.exp(-seconds * 9);
    player.position.x += THREE.MathUtils.clamp((carried.at.x - headPosition.x) * by, -0.35, 0.35);
    player.position.z += THREE.MathUtils.clamp((carried.at.z - headPosition.z) * by, -0.35, 0.35);
    player.position.y = Math.max(player.position.y + THREE.MathUtils.clamp((carried.at.y + 0.36 - headPosition.y) * by, -0.35, 0.35), 0);
    pace.set(0, 0, 0);
    return true;
  }
  carried.speed.y -= 9.8 * seconds;
  for (const axis of ['x', 'z']) {
    const step = carried.speed[axis] * seconds;
    if (Math.abs(headPosition[axis] + step) < limit) player.position[axis] += step; else carried.speed[axis] = 0;
  }
  player.updateMatrixWorld(true);
  if (keepOut(head.getWorldPosition(headPosition), player.position, 0.3, player.position.y)) { carried.speed.x *= 0.3; carried.speed.z *= 0.3; } // against a wall
  player.position.y += carried.speed.y * seconds;
  if (player.position.y > 0) return true;
  const fell = -carried.speed.y;                                  // and you hit the ground
  player.position.y = 0;
  carried.flies = false;
  thrown.copy(carried.speed).setY(0).multiplyScalar(0.6).clampLength(0, 6);
  if (fell > 3) {
    health.hit(THREE.MathUtils.clamp((fell - 2.5) * 4, 4, 24));
    sound.play('fall', headAt, 1.2);
    sound.play('thud', headAt, 1, 0.8);
    sparks.dust(headAt.x, headAt.z, 0.8);
    for (const grip of grips) buzz(grip, 1, 220);
  }
  player.updateMatrixWorld(true);
  keepOffTable(head.getWorldPosition(headPosition), player.position, TABLE_GAP);
  return true;
}

/** Something hits you. `zone` is where, `from` where it came from, and `throws` how hard it throws you back. */
function hitYou(damage, zone, from, throws = 0, axe = false) {
  if (giant.on) { damage *= 0.3; throws *= 0.15; axe = false; } // you hardly feel it
  // the axe of the Minotaur can take an arm or a leg. That doesn't kill you
  if (axe && Math.random() < 0.5) {
    const left = ['arm_l', 'arm_r', 'leg_l', 'leg_r'].filter((limb) => me.limbs?.has(limb) && (/head|chest/.test(zone) ? limb.startsWith('arm') : true));
    if (left.length && loseLimb(left[Math.floor(Math.random() * left.length)], 0.2 + Math.random() * 0.5, from)) damage = Math.min(damage * 0.4, Math.max(health.health - 15, 5));
  }
  if (throws > 0) thrown.set(headAt.x - from.x, 0, headAt.z - from.z).setLength(Math.min(throws, 7));
  const onHead = /head|chin|jaw/.test(zone);
  // which side it came from: a hook lands on the side of your head
  hitFrom.copy(from).setY(headAt.y - (onHead ? 0 : 0.6));
  if (zone === 'chin') hitFrom.y -= 0.9;
  head.worldToLocal(hitFrom);
  if (zone.endsWith('L')) hitFrom.x -= hitFrom.length() * 1.3;
  if (zone.endsWith('R')) hitFrom.x += hitFrom.length() * 1.3;
  health.hit(damage, hitFrom);
  maps.cheer(Math.min(damage / 60, 0.6), 'ooh');
  for (const grip of grips) buzz(grip, onHead ? 1 : 0.7, onHead ? 160 : 110);
}

const health = makeHealth(head, () => {
  me.limbs?.reset(); // you wake up in one piece
  me.open(null);
  for (const grip of grips) letGo(grip, true);
  if (!online.wokeUp()) crowd.stepBack(head); // when you play together, you wake up somewhere else
});

// --- The owner of the game: only this player can be Bigfoot
const owner = makeOnly('owner', { changed: () => { avatars.owned(); menu.change(AVATAR, avatars.items()); online.renamed(); }, signed: () => online.renamed() });
// The king's crown is for one player
const crown = makeOnly('crown', { changed: () => { avatars.crowned(); menu.change(AVATAR, avatars.items()); online.renamed(); }, signed: () => online.renamed() });

// --- Your own name
const names = makeNames({ changed: () => { online.renamed(); if (nameField.value !== names.name && document.activeElement !== nameField) nameField.value = names.name; } });
const nameField = document.getElementById('name');
nameField.value = names.name;
nameField.addEventListener('input', () => names.set(nameField.value));
nameField.addEventListener('change', () => { nameField.value = cleanName(nameField.value); });
nameField.addEventListener('keydown', (event) => { if (event.key === 'Enter') nameField.blur(); });

// --- Playing together
const online = makeOnline({
  myName: () => names.name, proof: (what, id) => (what === 'owner' ? owner : crown).proof(id), askMic: () => turnOnMic(),
  scene, head, player, me, grips, weapons, crowd, health,
  struck: hitYou,
  blockedAt: (at) => { const [weapon] = weapons.all.filter((one) => one.hands.length); clang(at, 1, true, weapon); weapon?.knock(clangWay.subVectors(headAt, at).setLength(5)); },
  noise: (...what) => sound.play(...what),
  say: (text) => { menu.say(text); if (!menu.open) hint.say(text); },
  carry: carryYou, rip: ripYou,
  map: { get now() { return maps.wanted; }, go: (key) => changeMap(key, false), gate: () => maps.openGate(null) },
  changed: () => menu.change(ONLINE, online.items()),
  maimed: loseLimb,
  bang: (from, way) => guns.bang(from, way),
  /** Puts you somewhere else, looking at a place. */
  moveTo: putYou,
});

// --- Who you are
const avatars = makeAvatars({
  renderer, head, scene, owner, crown,
  say: (text) => menu.say(text),
  async changed(look, wear) {
    menu.change(AVATAR, avatars.items());
    online.become(look, wear);
    const mine = (avatars.wanted = `${look} ${wear}`);
    giant.want(look === GIANT);
    if (look === GIANT) return void me.wear(null);
    try {
      const gltf = await dress(await new GLTFLoader().loadAsync(`./models/enemies/${PEOPLE[look].file}.glb`), wear);
      if (mine === avatars.wanted) me.wear(gltf);
    } catch (error) { console.warn('That avatar could not be loaded.', error); menu.say('That did not load. Try again'); }
  },
});

// --- You are Bigfoot: you can be him after you killed him
giant = makeGiant({
  player, head, me, fetch: (...args) => crowd.fetch(...args),
  changes(on) {
    for (const grip of grips) { letGo(grip, true); grip.userData.strong = 1; }
    if (!on) return;
    weapons.choose(null);
    me.glove(false);
    me.limbs?.reset();
    me.open(null);
    online.limbs();
    sound.play('roar', headAt, 1.2, 0.85);
    for (const grip of grips) buzz(grip, 1, 500);
    hint.say('You are Bigfoot! Grab somebody, and rip him apart', 7);
  },
});
/** How far the fingers of a hand are closed. */
const squeezes = (grip) => ({ all: grip?.userData.holding || grip?.userData.prey ? 0.62 : 0.12 + 0.88 * (grip?.userData.gamepad?.buttons?.[1]?.value ?? 0), index: grip?.userData.gamepad?.buttons?.[0]?.value ?? 0, fingers: grip?.userData.isHand && !grip.userData.holding && !grip.userData.prey ? grip.userData.fingers : null });
/** Bigfoot is dead, and you had a part in it: from now on you can be him. */
function youKilledHim(one) {
  if (!one.yours || !avatars.unlock()) return;
  menu.change(AVATAR, avatars.items());
  hint.say('You killed Bigfoot! Now you can be him: menu, Avatar', 9);
  for (const grip of grips) buzz(grip, 1, 400);
}

// --- Losing an arm or a leg, and growing it back
const flies = new THREE.Vector3();
/** You lose a part of an arm or a leg. `cut` is where, from 0 (at your body) to 1, and `from` where it came from. */
function loseLimb(limb, cut, from) {
  if (health.knockedOut || !me.limbs || giant.on) return false;
  flies.set(headAt.x - from.x, 0, headAt.z - from.z).setLength(1.4).setY(2);
  if (!me.limbs.lose(limb, THREE.MathUtils.clamp(cut, 0.14, 0.86), flies.clone())) return false;
  if (limb.startsWith('arm')) { const grip = gripOf(limb === 'arm_l' ? 'left' : 'right'); if (grip) { letGo(grip, true); grip.userData.lost = true; } }
  for (const grip of grips) buzz(grip, 1, 350);
  hint.say(`Hold a trigger to grow your ${limb.startsWith('arm') ? 'arm' : 'leg'} back`, 6);
  online.limbs(torn.who, torn.hand);
  return true;
}
const shoulder = new THREE.Vector3();
/** Bigfoot tears your arm off, the one that is nearest to his fist. `from` is where that is. A player who is Bigfoot (`who`) chooses which
 * `one` himself, also a leg, and where it comes off. */
function ripYou(from, one = null, cut = 0.17, who = null, hand = 'r') {
  const far = (limb) => me.limbs.endOf(limb, shoulder, null, 0.4).distanceTo(from);
  const limb = one ?? ['arm_l', 'arm_r'].filter((each) => me.limbs?.has(each)).sort((a, b) => far(a) - far(b))[0];
  if (!limb || !me.limbs?.has(limb)) return;
  Object.assign(torn, { who, hand });
  const off = loseLimb(limb, cut, from);
  torn.who = null;
  if (!off) return;
  sound.play('rip', from, 1.3, 0.9);
  sound.play('crunch', from, 1);
  blood.spray(shoulder.copy(from).lerp(headAt, 0.5).clone(), new THREE.Vector3().subVectors(from, headAt).normalize(), new THREE.Vector3(0, 1, 0), 1, 'sever');
  health.hit(Math.min(16, Math.max(health.health - 12, 0)), hitFrom.set(0, -0.3, -0.5));
  maps.cheer(0.9, 'ooh');
}
torn.by = (at) => { // whoever is just doing that, close to it
  if (torn.who && torn.who === online.net.me) { // you
    const grip = grips.filter((one) => one.userData.prey?.torn && !one.userData.prey.taken).sort((a, b) => a.userData.prey.was.distanceTo(at) - b.userData.prey.was.distanceTo(at))[0], { prey, side } = grip?.userData ?? {};
    if (!prey || !giant.body) return null;
    prey.taken = true;
    return { bone: giant.body.flesh.bones[side === 'left' ? 'hand_l' : 'hand_r'], palm: (target) => giant.palm(side, target) ?? target, closed: () => giant.on && !!giant.body && grip.userData.prey === prey };
  }
  if (torn.who) { // another player
    const { avatar } = online.others.get(torn.who) ?? {}, s = torn.hand;
    return avatar?.seen?.fresh && avatar.seen.hands[s].curl > 0.4 ? { bone: avatar.flesh.bones[`hand_${s}`], palm: (target) => palmOf(avatar, s, target), closed: () => online.others.get(avatar.playedBy)?.avatar === avatar && avatar.seen.hands[s].curl > 0.4 } : null;
  }
  for (const one of crowd.people) {
    if (one.person.name !== 'Bigfoot' || one.action !== 'Rip' || !one.flesh) continue;
    const { hand_l: bone, middle_02_l: finger } = one.flesh.bones, palm = (target) => target.setFromMatrixPosition(bone.matrixWorld).lerp(shoulder.setFromMatrixPosition(finger.matrixWorld), 0.8);
    if (palm(dropAt).distanceTo(at) < 3.2) return { bone, palm };
  }
  return null;
};

/** How far the trigger of a hand is pulled. A real hand pinches. */
const triggerOf = (grip) => (grip?.userData.isHand ? (realHands.of(grip.userData.side)?.pinching ? 1 : 0) : grip?.userData.gamepad?.buttons[0]?.value ?? 0);
let growingFor = 0;
function growLimbs(seconds) {
  const { limbs } = me;
  if (!limbs) return;
  for (const [side, limb] of [['left', 'arm_l'], ['right', 'arm_r']]) { const grip = gripOf(side); if (grip) grip.userData.lost = !limbs.has(limb); }
  if (!limbs.any) return;
  if (!menu.open && !health.knockedOut && grips.some((grip) => triggerOf(grip) > 0.5)) {
    limbs.grow(seconds);
    growingFor += seconds;
    if (growingFor > 0.12) { growingFor = 0; for (const grip of grips) buzz(grip, 0.25, 40); online.limbs(); }
    if (!limbs.any) { hint.say('As good as new'); online.limbs(); }
  }
}

// --- The guns
const guns = makeGuns({
  scene, weapons, sound, sparks,
  targets: () => [...crowd.players, ...crowd.people, ...crowd.bodies],
  buzz: (grip, strength, milliseconds) => buzz(grip, strength, milliseconds),
  fired: (from, way) => online.fired(from, way),
  hint: (text) => hint.say(text),
});
const aimWay = new THREE.Vector3();
/** Tells both hands where their controller points, seen from the hand. The barrel of a gun follows that. */
function aimHands() {
  grips.forEach((grip, i) => {
    if (grip.userData.isHand) { grip.userData.aim = (grip.userData.aim ?? new THREE.Vector3()).set(0, -0.94, -0.34); return; }
    if (!grip.visible || !rays[i].visible) return;
    aimWay.set(0, 0, -1).applyQuaternion(rays[i].quaternion).applyQuaternion(turn.copy(grip.quaternion).invert());
    (grip.userData.aim ??= new THREE.Vector3()).copy(aimWay);
  });
}

// --- The menu: choose a weapon, who comes, who you are, or play online
const [, , , AVATAR, CODES, ONLINE] = [0, 1, 2, 3, 4, 5];
const gripOf = (side) => grips.find((grip) => grip.userData.side === side);
const share = (key) => { // how much of something he has, compared to the others
  const all = EVERYONE.filter((person) => !person.boss).map((person) => person[key]);
  const least = Math.min(...all), most = Math.max(...all);
  return (person) => (person.boss ? (key === 'speed' ? 0.55 : 1) : 0.15 + 0.85 * (person[key] - least) / (most - least));
};
const healthOf = share('health'), speedOf = share('speed'), powerOf = share('power');
const FRIENDS = [
  { key: 'friend', name: 'Friend', note: 'walks around, does not fight' },
  { key: 'dummy', name: 'Dummy', note: 'only stands there' },
  { key: 'chicken', name: 'Chicken', note: 'friendly' },
  { key: 'snake', name: 'Snake', note: 'it bites when you come close' },
  { key: 'sweep', name: 'Clean up', note: 'everybody goes away', wide: 2 },
];
const tips = [new THREE.Vector3(), new THREE.Vector3()];
const menu = makeMenu({
  scene, player, head,
  buzz: (side, strength, milliseconds) => buzz(gripOf(side), strength, milliseconds),
  pages: [
    { title: 'Weapons', sheet: './textures/arms.webp', across: 3, down: 4, sheetAcross: 3, cell: [384, 128], items: Object.entries(KINDS).filter(([, kind]) => !kind.hidden).map(([key, { name, note }]) => ({ key, name, note })) },
    { title: 'Enemies', sheet: './textures/people.webp', across: 6, down: 3, sheetAcross: 5, cell: [160, 160], items: EVERYONE.map((person) => ({ person, name: person.name, bars: [['health', healthOf(person)], ['speed', speedOf(person)], ['power', powerOf(person)]] })) },
    { title: 'Friends', across: 2, down: 3, items: FRIENDS },
    { title: 'Avatar', sheet: './textures/people.webp', across: 6, down: 3, sheetAcross: 5, cell: [160, 160], items: avatars.items() },
    { title: 'Codes', across: 10, down: 4, keyboard: true, hint: 'type a code', items: avatars.keys },
    { title: 'Online', across: 2, down: 4, items: online.items() },
    { title: 'Maps', sheet: './textures/maps.webp', across: 3, down: 1, sheetAcross: 3, cell: [384, 640], items: MAPS },
  ],
  typed: () => (names.typing ? names.typed : avatars.typed),
  fingers: () => ['l', 'r'].map((s) => { // a hand that holds something can't tap
    const grip = gripOf(s === 'l' ? 'left' : 'right');
    if (!me.ready || !grip || grip.userData.weapon || grip.userData.holding || grip.userData.lost) return null;
    const at = tips[s === 'l' ? 0 : 1];
    return grip.userData.isHand ? realHands.tipOf(grip.userData.side, at) : at.set(0, 0.022, 0).applyMatrix4(me.bones[`index_03_${s}`].matrixWorld);
  }),
  reach: () => (grips.some((grip) => grip.userData.isHand) ? 0.46 : 0.66), // with bare hands you want to touch it
  click: () => sound.play('click', null, 0.45, 1.5),
  pointed(page, item) { if (page === 0) weapons.prepare(item.key); },
  picked: (page, item) => [pickWeapon, pickEnemy, pickFriend, avatars.picked, pressKey, pickOnline, pickMap][page](item),
});
avatars.stand.position.set(-0.43, -0.23, 0.04);
avatars.stand.rotation.y = 0.35;
menu.board.add(avatars.stand);
avatars.start();
owner.start();
crown.start();

// Without controllers: your real hands. They do everything a controller does.
const realHands = makeRealHands({
  renderer, player, head, grips, grab, letGo,
  gripIn: (side) => me.gripIn(side),
  near: (grip) => (weapons.near(grip)?.gap ?? 9) < 0.09 || !!crowd.near(grip.getWorldPosition(palm), 0.11),
  busy: () => menu.open,
  opens: () => menu.toggle(),
});

/** The weapon you had disappears, and the new one appears in the same hand. Picking what you already hold puts it away. */
function pickWeapon({ key, name }) {
  if (giant.on) return 'Bigfoot fights with his fists';
  if (key === 'gloves') { // on both hands
    const on = !me.gloved;
    if (on) weapons.choose(null);
    me.glove(on);
    return on ? 'Boxing gloves on' : 'Boxing gloves off';
  }
  me.glove(false);
  const old = weapons.current;
  if (old?.kind === key && old.hands.length) {
    weapons.choose(null);
    return `${name} put away`;
  }
  let hand = old?.hands[0]?.hand ?? gripOf('right');
  if (hand?.userData.holding) hand = grips.find((grip) => grip.userData.side && !grip.userData.holding) ?? hand; // that hand is holding somebody
  if (!hand) return 'No controller found';
  if (hand.userData.holding) letGo(hand);
  weapons.choose(key, hand);
  if (hand.userData.gamepad?.buttons[1]?.value > 0.5) weapons.firm(hand); // you are squeezing already
  return `${name}: in your ${hand.userData.side} hand`;
}

/** The keyboard of the menu is for the codes, and for your name. */
let afterName = null;           // what you wanted to do before the game asked for your name
let askedName = false;
function typeName() {
  names.start();
  menu.pages[CODES].hint = 'type your VR name';
  menu.change(CODES, names.keys());
  menu.turnPage(CODES);
  menu.redraw();
}
function nameDone() {
  names.stop();
  menu.pages[CODES].hint = 'type a code';
  menu.change(CODES, avatars.keys);
}
function pressKey(item) {
  if (!names.typing) return avatars.pressed(item);
  if (!names.pressed(item)) { menu.change(CODES, names.keys()); menu.redraw(); return null; }
  const next = afterName;
  afterName = null;
  nameDone();
  menu.turnPage(ONLINE);
  if (next) return online.picked(next);
  return names.name ? `Hello ${names.name}!` : 'Without a name you are a player with a number';
}
function pickOnline(item) {
  if (item.key === 'name') { typeName(); return 'Type your name, then OK'; }
  if (!names.name && !askedName && /^(create|type|public)$/.test(item.key)) { // the first time you play with others
    askedName = true;
    afterName = item;
    typeName();
    return 'First type your VR name, then OK';
  }
  return online.picked(item);
}

/** Another place to fight. */
function pickMap({ key, name }) {
  if (key === maps.current) return `You are in the ${name.toLowerCase()} already`;
  changeMap(key);
  return `${name}: here we go`;
}

/** Somebody who doesn't fight, or an animal. */
function pickFriend({ key, name }) {
  if (key === 'sweep') { const n = crowd.sweep(); return n ? 'Everybody is gone' : 'Nobody is here'; }
  const animal = ANIMALS.find((one) => one.animal === key), person = animal ?? PEOPLE[Math.floor(Math.random() * PEOPLE.length)];
  if (!crowd.pick(person, animal ? 'friend' : key)) return `${online.room(6)} at once is the most`;
  return animal ? `The ${name.toLowerCase()} is coming` : `${key === 'dummy' ? 'A dummy' : 'A friend'} is coming: the ${person.name.toLowerCase()}`;
}

function pickEnemy({ person, name }) {
  if (person.boss && crowd.people.some((one) => one.person.boss)) return 'He is already here!';
  return crowd.pick(person) ? person.boss ? 'The Minotaur is coming!' : `${name} is coming` : `${{ 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six' }[online.room(6)]} at once is the most`;
}

/** Tries one of your attacks on everyone who can be hit, and returns how hard it landed. */
function attack(tryOn) {
  for (const target of [...crowd.players, ...crowd.people, ...crowd.bodies]) {
    const power = tryOn(target);
    if (power > 0) { target.yours = true; maps.cheer(0.12 + 0.4 * power); return power; }
  }
  return 0;
}

/** Something you let go of hits the ground: you hear how heavy it is. */
function dropped(at, hard, kind) {
  const heavy = kind.mass > 2.4, wood = /bat|shovel|spear|scythe|pickaxe/i.test(kind.name);
  sound.play(wood ? 'haft' : heavy ? 'clang' : 'clash', at, (0.25 + 0.55 * hard) * (heavy ? 1.1 : 0.7), heavy ? 0.7 : 1.15);
  if (heavy) { sound.play('thud', at, 0.4 + 0.6 * hard, 0.8); if (hard > 0.4) sparks.dust(at.x, at.z, 0.25 + 0.08 * Math.min(kind.mass, 8)); shake(Math.min(kind.mass / 20, 0.6) * hard, at); }
}
const inFrom = new THREE.Vector3(), inTo = new THREE.Vector3();
/** Whether a weapon that just appeared in your hand is inside somebody. Then it can't do anything yet, and it stays clean. */
function comesInside(weapon) {
  weapon.line(inFrom, inTo);
  for (const one of [...crowd.people, ...crowd.bodies, ...crowd.players]) {
    touched.length = 0;
    one.contacts?.(inFrom, inTo, 0.02, touched);
    if (touched.length) return true;
  }
  return false;
}
const touched = [], looking_ = new THREE.Vector3();
let beats = 0, breaths = 0;
function fight(seconds) {
  head.getWorldPosition(headAt);

  for (const weapon of weapons.all) {
    weapon.landed ??= dropped;
    if (weapon.fresh > 0 && comesInside(weapon)) weapon.fresh = 0.12;
    if (weapon.saw) { // the trigger of a hand that holds it
      weapon.running = !menu.open && weapon.hands.some(({ hand: grip }) => (grip.userData.gamepad?.buttons[0]?.value ?? 0) > 0.4 || grip.userData.isHand);
      for (const { hand: grip } of weapon.hands) if (weapon.throttle > 0.3) buzz(grip, 0.25 + 0.2 * weapon.throttle, 30);
    }
    if (weapon.stuck) { // it is in him: he moves with your hand
      weapon.stuck.update(seconds, weapon.stuck.chop ? weapon.bite : weapon.point);
      weapon.dripping = 6;
      for (const { hand: grip } of weapon.hands) if (Math.random() < seconds * 9) buzz(grip, 0.25, 40);
      if (weapon.stuck && !weapon.stuck.chop && weapon.hands.length) { // push on, and it goes into the next one too
        const power = attack((target) => target.pierce(weapon));
        if (power > 0) for (const { hand: grip } of weapon.hands) buzz(grip, 0.5 + 0.5 * power, 110);
      }
    } else if (weapon.dangerous && weapon.cooling <= 0 && !(weapon.fresh > 0)) {
      const power = attack((target) => target.hitWith(weapon.path, weapon));
      if (power > 0) {
        weapon.cooling = weapon.goesOn ? 0 : weapon.wait; // a hard swing goes on through whatever comes next
        weapon.dripping = 6;
        weapon.coat.add(0.16 + 0.22 * power);
        weapon.chain?.rope.bounce();
        for (const { hand: grip } of weapon.hands) buzz(grip, 0.5 + 0.5 * power, weapon.blunt ? 140 : 90);
      }
    }
    // Every touch of a sharp blade leaves a cut
    if (weapon.hands.length && !weapon.leaving && !weapon.blunt && !(weapon.fresh > 0)) {
      for (const one of [...crowd.people, ...crowd.players, ...crowd.bodies]) if (one.touch(weapon)) { weapon.dripping = Math.max(weapon.dripping, 2); for (const { hand: grip } of weapon.hands) buzz(grip, 0.3, 40); }
    }
    // A sharp blade on his throat: draw it across, and it opens.
    if (weapon.hands.length && !weapon.stuck && !weapon.blunt && weapon.slice > 0.3 && !(weapon.fresh > 0)) {
      for (const person of [...crowd.people, ...crowd.players]) {
        const touch = person.draw(weapon.path, weapon, seconds);
        if (touch > 0) for (const { hand: grip } of weapon.hands) if (touch === 1 || Math.random() < seconds * 20) buzz(grip, touch === 1 ? 1 : touch, touch === 1 ? 180 : 30);
        if (touch === 1) weapon.dripping = 6;
      }
    }
    // A bloody weapon drips, and a fast swing flings the blood off it.
    if (weapon.dripping > 0 && !weapon.leaving) {
      weapon.dripping -= seconds;
      const along = 0.35 + 0.65 * Math.random() ** 0.5;
      if (Math.random() < seconds * weapon.dripping * 2.6) blood.drop(dropAt.lerpVectors(weapon.path.from, weapon.path.to, along), dropSpeed, 0.0022 + Math.random() * 0.0022);
      const quick = weapon.path.speedAt(weapon.path.to, bladeSpeed).length();
      if (quick > 3.2 && weapon.hands.length && !weapon.stuck) {
        for (let left = seconds * weapon.dripping * quick * 1.6; left > Math.random(); left--) {
          dropAt.lerpVectors(weapon.path.from, weapon.path.to, 0.3 + 0.7 * Math.random());
          blood.fling(dropAt, weapon.path.speedAt(dropAt, bladeSpeed), weapon.coat.level);
        }
      }
    }
  }

  // a fast swing makes the air hiss, and a chainsaw makes a lot of noise
  for (const weapon of weapons.all) {
    if (weapon.saw) (weapon.engine ??= sound.engine()).set(weapon.leaving || weapon.finished ? 0 : weapon.throttle, weapon.object.getWorldPosition(dropAt), weapon.stuck || weapon.cooling > 0 ? 1 : 0);
    const quick = weapon.hands.length ? weapon.path.speedAt(weapon.path.to, bladeSpeed).length() : 0;
    if (quick > 5.5 && weapon.swished > 0.32) { weapon.swished = 0; sound.play('swish', weapon.path.to, Math.min((quick - 3) / 9, 1), weapon.mass > 3 ? 0.7 : 1.1); }
  }

  // your foot
  const foot = me.kicking;
  if (foot) {
    for (const target of [...crowd.players, ...crowd.people, ...crowd.bodies]) {
      if (foot.met.has(target)) continue;
      const power = giant.on ? target.bash(foot.path, 0.20, 85) : target.kickWith(foot.path);
      if (!power) continue;
      foot.met.add(target);
      for (const grip of grips) buzz(grip, 0.4 + 0.5 * power, 90);
      if (target.isUp) thrown.addScaledVector(looking_.set(headAt.x - target.object.position.x, 0, headAt.z - target.object.position.z).normalize(), 0.7 * power);
    }
  }

  for (const hand of hands) {
    // an open hand pushes them away
    if (hand.grip.visible && !hand.weapon && !hand.grip.userData.holding) {
      for (const one of [...crowd.people, ...crowd.bodies]) {
        touched.length = 0;
        one.contacts(hand.path.to, looking_.copy(hand.path.to).setY(hand.path.to.y + 0.01), 0.04, touched);
        touched.sort((x, y) => y.deep - x.deep);
        if (!touched[0] || touched[0].metal || hand.isFist) continue;
        const push = -hand.path.speedAt(hand.path.to, bladeSpeed).dot(touched[0].out);
        if (push > 2.2 && push < 12 && !((hand.grip.userData.gamepad?.buttons[1]?.value ?? 0) > 0.25)) one.shove(touched[0].bone, touched[0].out, push * 1.7, seconds); // only a real push, not when you reach out to grab him
      }
    }
    // holding something that bleeds makes your hand red
    if ((hand.grip.userData.holding || hand.grip.userData.prey?.torn) && Math.random() < seconds * 1.5) me.stain(hand.side, 'palm', 0.25);
    if (!hand.isFist || hand.cooling > 0 || hand.grip.userData.prey) continue; // whom he holds, Bigfoot doesn't punch
    const power = attack((target) => (giant.on ? target.bash(hand.path, 0.17, 60) : target.punchWith(hand.path, me.gloved)));
    if (power > 0) {
      hand.cooling = 0.24;
      me.stain(hand.side, 'fist', 0.45 * power);
      buzz(hand.grip, 0.6 + 0.4 * power, 110);
    }
  }

  // badly hurt: you hear your own heart and your breath
  const weak = health.knockedOut ? 0 : 1 - health.health / 45;
  if (weak > 0 && renderer.xr.isPresenting) {
    if ((beats -= seconds) < 0) { beats = 0.95 - 0.35 * weak; sound.play('heart', null, 0.35 + 0.6 * weak); }
    if ((breaths -= seconds) < 0) { breaths = 2.6 - weak; sound.play('breath', null, 0.25 + 0.4 * weak); }
  }

  online.update(seconds);
  crowd.update(seconds, head, headAt, renderer.xr.isPresenting && !health.knockedOut);
  weapons.settle();
  crowd.keepOut(headAt, player.position);
  health.update(seconds);
  online.send(seconds);
  world.follow(headAt);
}

/** One hand's thumbstick (or trackpad), from -1 to 1, whether its trigger is held, and whether its X (or A) button is. */
function readStick(hand) {
  const real = realHands.of(hand);
  if (real) return { x: real.axes[2], y: real.axes[3], trigger: real.buttons[0].value > 0.5, button: false };
  for (const source of renderer.xr.getSession()?.inputSources ?? []) {
    const axes = source.gamepad?.axes;
    if (source.handedness !== hand || !axes) continue;
    const [x, y] = axes.length >= 4 ? [axes[2], axes[3]] : [axes[0] ?? 0, axes[1] ?? 0];
    return { x, y, trigger: source.gamepad.buttons[0]?.value > 0.5, button: !!source.gamepad.buttons[4]?.pressed, click: !!source.gamepad.buttons[3]?.pressed };
  }
  return { x: 0, y: 0, trigger: false, button: false };
}

const buttonOf = (hand, i) => { for (const source of renderer.xr.getSession()?.inputSources ?? []) if (source.handedness === hand && source.gamepad) return !!source.gamepad.buttons[i]?.pressed; return false; };
/** The three-line button on your left controller, or X. Most headsets keep the three lines for themselves, so X always works. */
function menuButton() {
  if (buttonOf('left', 4) || buttonOf('left', 12)) return true;
  for (const source of renderer.xr.getSession()?.inputSources ?? []) if (source.handedness === 'left' && source.gamepad?.buttons.length > 6) for (let i = 7; i < source.gamepad.buttons.length; i++) if (source.gamepad.buttons[i]?.pressed) return true;
  return false;
}
let reloadHeld = true;
/** A or B: reload. In your left hand it is Y. */
function reloads() {
  const now = buttonOf('right', 4) || buttonOf('right', 5) || buttonOf('left', 5), yes = now && !reloadHeld;
  reloadHeld = now;
  return yes;
}
const pointing = [0, 1].map(() => ({ side: 'left', from: new THREE.Vector3(), way: new THREE.Vector3(), trigger: false, bare: false, seen: -1 }));
const rayFrom = new THREE.Vector3(), rayWay = new THREE.Vector3();
/** Where both hands point, for the menu. */
function pointers() {
  const list = [];
  if (!renderer.xr.isPresenting || !menu.open) return list;
  rays.forEach((ray, i) => {
    const grip = grips[i], one = pointing[i];
    if (!ray.visible || !grip.userData.side || grip.userData.lost) return;
    one.side = grip.userData.side;
    ray.updateWorldMatrix(true, false);
    one.bare = !!grip.userData.isHand;
    rayFrom.setFromMatrixPosition(ray.matrixWorld);
    rayWay.set(0, 0, -1).transformDirection(ray.matrixWorld);
    // a bare hand is never quite still, so what it points at is smoothed
    const now = performance.now() / 1000, by = one.bare && now - one.seen < 0.2 ? 1 - Math.exp(-(now - one.seen) * (6 + 60 * Math.min(one.way.angleTo(rayWay), 0.5))) : 1;
    one.seen = now;
    one.from.lerp(rayFrom, by);
    one.way.lerp(rayWay, by).normalize();
    one.trigger = triggerOf(grip) > 0.55;
    list.push(one);
  });
  return list;
}

const looking = new THREE.Vector3();
let turning = 0;

/** A small push of the stick is slow and precise, all the way is full speed. */
const soften = (amount) => Math.sign(amount) * (Math.max(Math.abs(amount) - STICK_DEAD_ZONE, 0) / (1 - STICK_DEAD_ZONE)) ** 1.4;

let clicked = false;
/** Press the right thumbstick in to kick. */
function kick() {
  const now = !!readStick('right').click;
  if (now && !clicked && !health.knockedOut && me.kick()) sound.play('swish', headAt, 0.7, 0.8);
  clicked = now;
}

/** With one leg you hop, and with none you pull yourself along. */
const legsLost = () => (me.limbs ? ['leg_l', 'leg_r'].filter((limb) => !me.limbs.has(limb)).length : 0);
const legSpeed = () => [1, 0.36, 0.14][legsLost()];
let hops = 0;
/** Without legs you are much lower. With one leg you bob up and down while you hop. */
function sink(seconds) {
  const lost = legsLost(), quick = Math.min(pace.length() / 2.5, 1);
  hops = lost === 1 && quick > 0.15 ? hops + seconds * 7.5 : 0;
  const wanted = lost === 2 ? -0.66 * me.size : lost === 1 ? -0.03 + 0.05 * Math.abs(Math.sin(hops)) * quick : 0;
  player.position.y = THREE.MathUtils.damp(player.position.y, wanted, lost === 1 ? 14 : 5, seconds);
  if (!lost && Math.abs(player.position.y) < 0.002) player.position.y = 0;
}

function walk(seconds) {
  const stick = readStick('left');
  const amount = Math.min(Math.hypot(stick.x, stick.y), 1);
  looking.set(0, 0, 0);
  if (amount > STICK_DEAD_ZONE) {
    // Walk the way you are looking, staying flat even when you look up or down.
    facing.setFromQuaternion(head.getWorldQuaternion(turn));
    looking.set(stick.x, 0, stick.y).normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, facing.y)
      .multiplyScalar(soften(amount) * (stick.trigger && !menu.open && !guns.inHand(gripOf('left')) ? RUN_SPEED : WALK_SPEED) * legSpeed() * (giant.on ? 1.35 : 1));
  }
  // You speed up and stop smoothly, but quickly.
  pace.lerp(looking, 1 - Math.exp(-seconds * (looking.lengthSq() >= pace.lengthSq() ? SPEED_UP : SLOW_DOWN)));
  thrown.multiplyScalar(Math.exp(-seconds * 4.5));
  if (thrown.lengthSq() < 0.01) thrown.set(0, 0, 0);
  if (looking.lengthSq() === 0 && pace.lengthSq() < 0.0004) pace.set(0, 0, 0);
  if (pace.lengthSq() + thrown.lengthSq() === 0) return;

  // Don't walk through the table, and don't walk off the edge of the baseplate.
  const limit = BASEPLATE_SIZE / 2 - EDGE_DISTANCE;
  head.getWorldPosition(headPosition);
  const steps = Math.ceil((pace.length() + thrown.length()) * seconds / 0.1); // small steps, so you can't run through the table
  for (let i = 0; i < steps; i++) {
    for (const axis of ['x', 'z']) {
      const step = (pace[axis] + thrown[axis]) * seconds / steps;
      const next = headPosition[axis] + step;
      if (Math.abs(next) < limit || Math.abs(next) < Math.abs(headPosition[axis])) {
        player.position[axis] += step;
        headPosition[axis] = next;
      } else pace[axis] = thrown[axis] = 0;
    }
    if (keepOffTable(headPosition, player.position, TABLE_GAP)) {
      player.updateMatrixWorld(true);
      head.getWorldPosition(headPosition);
    }
  }
}

/** The right thumbstick turns you around, spinning about your own head. */
function turnAround(seconds) {
  const wanted = menu.open ? 0 : soften(readStick('right').x) * TURN_SPEED; // it turns the pages of your menu when that is open
  turning += (wanted - turning) * (1 - Math.exp(-seconds * 18));
  if (Math.abs(turning) < 0.5) return;

  const before = head.getWorldPosition(headPosition).clone();
  player.rotation.y -= THREE.MathUtils.degToRad(turning) * seconds;
  player.updateMatrixWorld(true);
  head.getWorldPosition(headPosition);
  player.position.x += before.x - headPosition.x;
  player.position.z += before.z - headPosition.z;
}

/** If the headset can't keep up, the shadows get simpler until it can. */
const SLOW = 'vr-baseplate slow';
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* it isn't kept */ } };
const remembered = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const steady = { frames: 0, time: 0, level: 0, slow: 0 };
function stayFast(delta) {
  if (!renderer.xr.isPresenting || delta > 0.25) return;
  steady.frames += 1;
  steady.time += delta;
  if (steady.time < 2.5) return;
  const wanted = 1 / (renderer.xr.getSession()?.frameRate || 72);
  if (steady.time / steady.frames > wanted * 1.22) {
    if (steady.level < 3) world.setDetail(++steady.level);
    else if (++steady.slow === 4) remember(SLOW, 'yes');   // ten seconds: next time the picture is a bit less sharp
  } else steady.slow = 0;
  steady.frames = steady.time = 0;
}

/** Draws everything that only appears later (wounds, raw flesh, a weapon) once, so nothing has to be prepared during the fight. */
let warm = false;
function warmUp() {
  if (warm || !crowd.gore) return;
  warm = true;
  blood.warmUp();
  sparks.warmUp();
  const bone = crowd.gore.getObjectByName('Vertebra');
  drawOnce(renderer, head, scene, [crowd.gore.clone(), new THREE.InstancedMesh(bone.geometry, bone.material, 1), Chest.sample()]);
  renderer.compile(scene, head);
  crowd.rehearse();
}

let last = 0;
renderer.setAnimationLoop((time) => {
  sendNext(renderer);
  warmUp();
  const seconds = THREE.MathUtils.clamp((time - last) / 1000, 0.002, 0.1);     // never 0: speeds are divided by it
  stayFast((time - last) / 1000);
  last = time;
  if (renderer.xr.isPresenting) {
    realHands.update(seconds);
    giant.grow(seconds, true);
    turnAround(seconds);
    if (!fly(seconds)) { if (!pullAlong(seconds)) walk(seconds); sink(seconds); }
    kick();
    player.updateMatrixWorld(true);
  }
  holdOn(time / 1000, seconds);
  weapons.update(seconds);
  for (const hand of hands) hand.update(seconds);
  me.update(seconds, renderer.xr.isPresenting);
  giant.update(seconds, headAt, squeezes);
  growLimbs(seconds);
  aimHands();
  showReach();
  menu.update(seconds, renderer.xr.isPresenting, pointers(), realHands.of('right') ? { x: 0, y: 0 } : readStick('right'), menuButton());
  if (names.typing && (menu.page !== CODES || !menu.open)) { afterName = null; nameDone(); } // you went to another page
  avatars.update(seconds, menu.visible && menu.page === AVATAR);
  hint.update(seconds);
  fight(seconds);
  guns.update(seconds, (grip) => (menu.open ? 0 : triggerOf(grip)));
  if (reloads()) for (const grip of grips) { const gun = guns.inHand(grip); if (gun) guns.reload(gun); }
  blood.update(seconds);
  rocks.update(seconds);
  maps.update(seconds, headAt);
  sparks.update(seconds, headAt);
  sound.update();
  renderer.render(scene, head);
});

function fitWindow() {
  if (renderer.xr.isPresenting) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  head.aspect = innerWidth / innerHeight;
  head.updateProjectionMatrix();
}
addEventListener('resize', fitWindow);
fitWindow();

/** While you look at the menu, one of the enemies stands next to it. When the game starts he is gone. */
function showEnemyAtMenu() {
  crowd.welcome(headAt.set(0, 1.7, 0), Math.PI - 0.5, 3.6);
}
showEnemyAtMenu();

// --- The Enter VR button
const start = document.getElementById('menu');
const enter = document.getElementById('enter');
const help = document.getElementById('help');
const controls = help.innerHTML;

async function checkForVR() {
  const ready = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  enter.disabled = !ready;
  enter.textContent = ready ? 'Enter VR' : 'No VR headset found';
  help.innerHTML = ready ? controls : 'Open this page in the web browser inside your VR headset.';
}

// --- Your microphone, for playing online. The browser asks you once whether it is allowed: when you press the button, or else when you enter VR.
// The others only hear you when you are in a room with them.
const micButton = document.getElementById('mic');
let askedMic = false;
async function turnOnMic() {
  if (online.net.hasMic) return true;
  askedMic = true;
  micButton.disabled = true;
  try {
    online.setMic(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }));
    micButton.textContent = 'Microphone is on: players in your room hear you';
    return true;
  } catch {
    micButton.disabled = false;
    micButton.textContent = 'The microphone was not allowed. Try again';
    return false;
  }
}
micButton.addEventListener('click', turnOnMic);
navigator.permissions?.query({ name: 'microphone' }).then(({ state }) => { if (state === 'granted') turnOnMic(); }, () => {}); // you allowed it another time

enter.addEventListener('click', async () => {
  enter.disabled = true;
  sound.start();
  if (!online.net.hasMic && !askedMic) { // first the microphone: in VR you can't see that question
    const could = navigator.userActivation?.isActive;
    enter.textContent = 'Allow your microphone?';
    await turnOnMic();
    enter.disabled = false;
    enter.textContent = 'Enter VR';
    if (could && !navigator.userActivation.isActive) return; // that took a while, and the browser wants another click
    enter.disabled = true;
  }
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] });
    session.addEventListener('end', () => {
      giant.grow(0, false);
      online.leave();
      for (const grip of grips) letGo(grip, true);
      weapons.choose(null);
      health.reset();
      me.limbs?.reset();
      me.open(null);
      me.glove(false);
      player.position.set(0, 0, 0);
      carried.on = carried.flies = false;
      rocks.clear();
      pace.set(0, 0, 0);
      turning = 0;
      player.rotation.set(0, 0, 0);
      me.jump();
      showEnemyAtMenu();
      start.hidden = false;
      head.position.set(0, 1.7, 0);
      head.rotation.set(0, 0, 0);
      fitWindow();
      checkForVR();
    });
    renderer.xr.setFramebufferScaleFactor(remembered(SLOW) ? 0.85 : 1);
    await renderer.xr.setSession(session);
    start.hidden = true;
    crowd.clear(); // you pick who comes in the menu
    menu.toggle(false);
    hint.say('Press X for the menu', 6);
    blood.warmUp();
    renderer.compile(scene, head); // get everything ready, also what is behind you
    health.reset();
  } catch (error) {
    if (error.name === 'SecurityError') enter.textContent = 'Press again to enter VR';
    else help.textContent = `VR could not start: ${error.message}`;
    enter.disabled = false;
  }
});

navigator.xr?.addEventListener('devicechange', checkForVR);
checkForVR();
