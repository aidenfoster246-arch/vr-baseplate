import * as THREE from 'three';
import { makeWounds } from './blood.js?v=7';
import { Body } from './body.js?v=7';
import { cutMesh, getReadyToCut, measureEdge, pieceOf } from './cutting.js?v=7';
import { makePersonLookReal } from './looks.js?v=7';
import { Piece } from './piece.js?v=7';
import { TABLE, aroundTable, keepOffTable } from './weapons.js?v=7';

// One enemy: how he moves, fights, gets hurt, loses body parts and dies. Everything is in metres, seconds and health points.
// The sizes and speeds are for a man of 1.86 m, and change with each one's own height and speed.
const NORMAL_HEIGHT = 1.86;
const PUNCH_DAMAGE = 12;
const WALK_SPEED = 1.55;        // these two match how fast his feet move in the animations
const RUN_SPEED = 2.75;
const CRAWL_SPEED = 0.5;
const RUN_FROM = 3.5;           // he runs when you are further away than this
const PUNCH_FROM = 1.05;        // and punches when you are this close
const TOO_CLOSE = 0.55;         // you can't walk through him
const SINKS_FOR = 2.5;          // seconds it takes a body to sink into the floor
const SLOWEST_PUNCH = 1.4;
const FIST_SIZE = 0.045;
const SLOWEST_CUT = 1.3;        // how fast a blade must move to cut, in metres per second
const SLOWEST_SMASH = 1.6;      // the same for the hammer

/*
 * The parts that can come off.
 * tough: how much cutting it takes (one hard swing of the sword is about 1)
 * pull:  how many seconds of pulling as hard as you can it takes to rip it off
 * bleed: how much of his health he loses every second without it
 * hurts: how much health it costs at once
 */
const PARTS = {
  finger: { tough: 0.12, pull: 3, bleed: 0.004, hurts: 5, bone: 'Finger', stub: 'Finger' },
  hand: { tough: 0.45, pull: 7, bleed: 0.024, hurts: 14, bone: 'Two', stub: 'Two' },
  lowerarm: { tough: 0.6, pull: 8, bleed: 0.034, hurts: 20, bone: 'Two', stub: 'One' },
  upperarm: { tough: 0.85, pull: 9, bleed: 0.055, hurts: 26, bone: 'One', stub: 'One' },
  foot: { tough: 0.5, pull: 7, bleed: 0.024, hurts: 14, bone: 'Two', stub: 'Two' },
  calf: { tough: 0.8, pull: 9, bleed: 0.05, hurts: 22, bone: 'Two', stub: 'One' },
  thigh: { tough: 0.95, pull: 11, bleed: 0.085, hurts: 30, bone: 'One', stub: 'One' },
  neck: { tough: 1.0, pull: 11, bleed: 1, hurts: 999, bone: 'Neck', stub: 'Neck' },
};
const FINGERS = ['index', 'middle', 'ring', 'pinky', 'thumb'];
const kindOf = (bone) => (/^(index|middle|ring|pinky|thumb)/.test(bone) ? 'finger' : /^(neck|head)/.test(bone) ? 'neck' : bone.replace(/_[lr]$/, ''));

// Where he can be hit: from one joint to another, how thick he is there, and how much a hit there counts.
// What sticks out comes first, so a swing meets an arm before the chest behind it.
const BODY_PARTS = [
  ['hand_l', 'middle_01_l', 0.05, 0.5], ['hand_r', 'middle_01_r', 0.05, 0.5],
  ['lowerarm_l', 'hand_l', 0.045, 0.6], ['lowerarm_r', 'hand_r', 0.045, 0.6], ['upperarm_l', 'lowerarm_l', 0.06, 0.7], ['upperarm_r', 'lowerarm_r', 0.06, 0.7],
  ['foot_l', 'ball_l', 0.045, 0.5], ['foot_r', 'ball_r', 0.045, 0.5],
  ['calf_l', 'foot_l', 0.06, 0.6], ['calf_r', 'foot_r', 0.06, 0.6], ['thigh_l', 'calf_l', 0.09, 0.8], ['thigh_r', 'calf_r', 0.09, 0.8],
  ['neck_01', 'head', 0.07, 1.6], ['head', 'head', 0.105, 1.6], ['spine_03', 'neck_01', 0.165, 1], ['spine_02', 'spine_03', 0.16, 1], ['pelvis', 'spine_02', 0.155, 1],
];
const STRAIGHT_AT = [...BODY_PARTS].reverse();   // a punch or a stab goes past his arms to his head and body
const FINGER_PARTS = ['l', 'r'].flatMap((s) => FINGERS.map((f) => [`${f}_01_${s}`, `${f}_03_${s}`, 0.012, 0.3]));
// When each punch can land, in seconds from its start.
const PUNCHES = { Jab: { from: 0.2, to: 0.36, side: 'l' }, Cross: { from: 0.36, to: 0.54, side: 'r' } };

const UP = new THREE.Vector3(0, 1, 0);
const random = (a, b) => a + Math.random() * (b - a);
const turnTowards = (from, to, most) => {
  const gap = THREE.MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
  return from + THREE.MathUtils.clamp(gap, -most, most);
};
const floorAt = (at) => (Math.abs(at.x - TABLE.x) < TABLE.width / 2 && Math.abs(at.z - TABLE.z) < TABLE.depth / 2 && at.y > TABLE.height - 0.12 ? TABLE.height : 0);

/**
 * `person` is one of the PEOPLE, `gltf` his loaded model, `gore` the loaded models of raw flesh and bone,
 * and `hitPlayer(damage)` is called when a punch lands.
 */
export function makeEnemy({ person, gltf, gore, scene, blood, floorSize, hitPlayer }) {
  const size = person.height / NORMAL_HEIGHT;
  const walkSpeed = WALK_SPEED * size * person.speed;
  const runSpeed = RUN_SPEED * size * person.speed;
  const punchFrom = PUNCH_FROM * size;
  const body = new THREE.Group();
  const wounds = makeWounds();
  const shadow = makeShadow(size);
  scene.add(body, shadow);

  const bones = {};
  const rest = {};            // each bone's place in the rest pose
  const restInverse = {};
  const meshes = [];
  const faces = [];           // the parts of him that can blink and show pain
  const actions = {};
  const { scene: model, animations } = gltf;
  const mixer = new THREE.AnimationMixer(model);
  let skeleton = null;
  let playing = null;

  let state = 'waiting';      // waiting, hunting, punching, hurt, down, rising, crawling or dead
  let clock = 0;              // seconds in this state
  let breather = 0;           // seconds until he may punch again
  let health = person.health;
  let punch = null;
  let landed = false;
  let yaw = 0;
  let pace = 0;
  let aim = 0;
  let pooled = false;
  let sinking = 0;
  let stays = 0;              // how long he stays down
  let pain = 0, blink = 0, nextBlink = 2;
  const push = new THREE.Vector3();

  // Physics: used while you hold him, when he is hit, when he falls, and when he is dead.
  let flesh = null;
  let loose = 0;              // 0: only the animation moves him, 1: only the physics
  let moving = false;
  let reacting = 0;           // seconds he still shakes from a hit
  let asleep = false;         // a dead body that lies still
  let crawl = 0;
  const before = {};
  const holds = [];

  // What he has lost
  const gone = new Set();     // bones that are not on him any more
  const ends = {};            // for a bone that was cut through: where it ends now, seen from that bone
  const wear = {};            // how far each part has been cut or pulled loose
  const stumps = [];          // where he bleeds from
  const pieces = [];
  let losing = 0;             // the part of his health he loses every second

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const toPlayer = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  makePersonLookReal(model, person.grime);
  body.add(model);
  model.traverse((part) => {
    if (part.isBone) bones[part.name] = part;
    if (!part.isMesh) return;
    part.frustumCulled = false;
    if (!/Eyes|Teeth|Eyelashes/.test(part.material.name)) wounds.paintOn(part.material);
    if (!part.isSkinnedMesh) return;
    getReadyToCut(part);
    meshes.push(part);
    if (part.morphTargetInfluences?.length > 1) faces.push(part);
    skeleton ??= part.skeleton;
    part.skeleton.bones.forEach((bone, i) => {
      restInverse[bone.name] = part.skeleton.boneInverses[i];
      rest[bone.name] = part.skeleton.boneInverses[i].clone().invert();
    });
  });
  for (const clip of animations) actions[clip.name] = mixer.clipAction(clip);
  for (const name of ['Jab', 'Cross', 'Flinch', 'Death']) {
    actions[name].setLoop(THREE.LoopOnce);
    actions[name].clampWhenFinished = true;
  }
  flesh = new Body(bones, rest, size);
  const moved = Object.values(bones);                       // the animation's own pose, without what the physics did to it
  const clean = moved.map((bone) => ({ turn: bone.quaternion.clone(), at: bone.position.clone() }));

  function play(name, fade = 0.18, speed = 1) {
    const action = actions[name];
    if (!action) return;
    action.timeScale = speed;
    if (playing === action && action.loop !== THREE.LoopOnce) return;
    action.reset().setEffectiveWeight(1).play();
    if (playing && playing !== action) action.crossFadeFrom(playing, fade, false);
    playing = action;
  }

  function enter(next) {
    state = next;
    clock = 0;
  }

  const has = (bone) => !gone.has(bone) && !ends[bone];
  const canStand = () => ['l', 'r'].every((s) => has(`thigh_${s}`) && has(`calf_${s}`));
  const canPunch = (s) => has(`upperarm_${s}`) && has(`lowerarm_${s}`) && has(`hand_${s}`);
  const isUp = () => state === 'waiting' || state === 'hunting' || state === 'punching' || state === 'hurt';

  /** Puts him down at a distance from you, in a direction (0 is towards +Z). He waits until `update` says he may fight. */
  function appear(playerAt, angle, distance) {
    const limit = floorSize / 2 - 1;
    body.position.set(
      THREE.MathUtils.clamp(playerAt.x + Math.sin(angle) * distance, -limit, limit), 0,
      THREE.MathUtils.clamp(playerAt.z + Math.cos(angle) * distance, -limit, limit));
    yaw = Math.atan2(playerAt.x - body.position.x, playerAt.z - body.position.z);
    body.rotation.y = yaw;
    breather = 0.4;
    moving = false;
    loose = reacting = pace = 0;
    push.set(0, 0, 0);
    play('Idle', 0);
    enter('waiting');
    if (!canStand()) fall();
  }

  const place = (name, target) => target.setFromMatrixPosition(bones[name].matrixWorld);

  function think(seconds, headAt) {
    toPlayer.set(headAt.x - body.position.x, 0, headAt.z - body.position.z);
    const distance = toPlayer.length();
    const facing = Math.atan2(toPlayer.x, toPlayer.z);
    const held = holds.length > 0;
    const limps = !has('foot_l') || !has('foot_r');
    breather -= seconds;
    let wanted = 0;

    if (state === 'hunting') {
      const stop = distance <= punchFrom ? headAt : aroundTable(body.position, headAt, d);
      yaw = turnTowards(yaw, Math.atan2(stop.x - body.position.x, stop.z - body.position.z), seconds * (held ? 2 : 6));
      const lookingAtYou = Math.abs(turnTowards(yaw, facing, 9) - yaw) < 0.45;
      const hands = ['Jab', 'Cross'].filter((name) => canPunch(PUNCHES[name].side));
      if (!hands.length) wanted = distance < 3 ? -1.1 * size : 0;               // without hands he backs away from you
      else if (distance > RUN_FROM) wanted = limps ? walkSpeed * 0.6 : runSpeed;
      else if (distance > punchFrom) wanted = limps ? walkSpeed * 0.6 : walkSpeed;
      if (held) wanted = 0;
      if (hands.length && wanted === 0 && distance < punchFrom * 1.2 && lookingAtYou && breather <= 0) {
        startPunch(hands.length === 1 ? hands[0] : Math.random() < 0.55 ? 'Jab' : 'Cross');
      } else if (wanted === runSpeed) play('Run', 0.25, person.speed * (pace / runSpeed * 0.4 + 0.6));
      else if (wanted !== 0) play('Walk', 0.25, person.speed * (wanted < 0 ? -0.7 : limps ? 0.6 : 1));
      else play('Idle', 0.2, held ? 1.9 : 1.15);
    }

    if (state === 'punching') {
      const { side } = PUNCHES[punch];
      const from = PUNCHES[punch].from / person.speed;
      const to = PUNCHES[punch].to / person.speed;
      if (clock < from) yaw = turnTowards(yaw, facing, seconds * 4); // he can't turn once he swings
      if (clock < to && distance > 0.86 * size && !held) wanted = 1.1;
      if (!landed && clock >= from && clock - seconds <= to + 0.02 && canPunch(side)) { // also when the game runs slowly
        place(`middle_01_${side}`, a);
        const headGap = b.copy(headAt).setY(headAt.y - 0.04).distanceTo(a);
        const bodyGap = a.y < headAt.y && a.y > headAt.y - 0.75 ? Math.hypot(a.x - headAt.x, a.z - headAt.z) : 9;
        if (headGap < 0.24 || bodyGap < 0.24) {
          landed = true;
          hitPlayer(PUNCH_DAMAGE * person.power * (punch === 'Cross' ? 1.5 : 1));
        }
      }
      if (clock >= actions[punch].getClip().duration / actions[punch].timeScale) {
        if (punch === 'Jab' && distance < 1.25 * size && canPunch('r') && Math.random() < 0.6) startPunch('Cross'); // one-two
        else {
          breather = random(0.25, 0.95) / person.speed;
          enter('hunting');
        }
      }
    }

    if (state === 'hurt' && clock > 0.5) {
      breather = random(0.05, 0.4);
      enter('hunting');
    }

    if (state === 'crawling') {
      const arms = ['l', 'r'].filter((s) => has(`upperarm_${s}`) && has(`lowerarm_${s}`)).length;
      yaw = turnTowards(yaw, facing, seconds * 1.1);
      crawl += seconds * 3.1;
      const go = arms && !held && clock > 1.4 && distance > 0.85 ? CRAWL_SPEED * size * arms / 2 * (0.35 + 0.65 * Math.abs(Math.sin(crawl))) : 0;
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), go * seconds);
    }

    if (state === 'down' && clock > stays && !held) enter('rising');
    if (state === 'rising' && clock > 1.25) {
      breather = random(0.2, 0.6);
      enter('hunting');
    }

    if (isUp()) {
      pace += THREE.MathUtils.clamp(wanted - pace, -seconds * 9, seconds * 5);
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), pace * seconds);
    }
    body.position.addScaledVector(push, seconds);
    push.multiplyScalar(Math.exp(-seconds * 5));
    const limit = floorSize / 2 - 0.3;
    body.position.x = THREE.MathUtils.clamp(body.position.x, -limit, limit);
    body.position.z = THREE.MathUtils.clamp(body.position.z, -limit, limit);
    if (!held) keepOffTable(body.position, body.position, 0.28 * person.girth); // he walks around the table
    body.rotation.y = yaw;
  }

  function startPunch(name) {
    punch = name;
    landed = false;
    play(name, 0.1, person.speed);
    enter('punching');
  }

  /** Turns a bone by a turn given in world space. */
  function turnBone(bone, turn) {
    bone.parent.getWorldQuaternion(q2);
    bone.quaternion.premultiply(turn.premultiply(q2.clone().invert()).multiply(q2));
    bone.updateMatrixWorld(true);
  }

  /** On top of the animation: he keeps his eyes on you, and aims punches at your height. */
  function aimAt(seconds, headAt) {
    const wanted = state === 'punching' ? THREE.MathUtils.clamp(Math.atan2(1.57 * size - headAt.y, 0.9), -0.3, 0.85) : 0;
    aim += (wanted - aim) * Math.min(seconds * 12, 1);
    if (Math.abs(aim) > 0.01) turnBone(bones.spine_02, q.setFromAxisAngle(a.set(Math.cos(yaw), 0, -Math.sin(yaw)), aim));

    // Which way his face points: how far his head has turned from the rest pose.
    matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head);
    b.set(0, 0, 1).transformDirection(matrix);
    place('head', c).y += 0.08 * size;
    d.copy(headAt).sub(c).normalize();
    const gap = b.angleTo(d);
    if (gap > 0.02) turnBone(bones.head, q.setFromAxisAngle(a.crossVectors(b, d).normalize(), Math.min(gap, 0.6)));
  }

  // ---------------------------------------------------------------- physics

  function wake() {
    asleep = false;
    if (moving) return;
    moving = true;
    flesh.readGoals();
    flesh.start(before.seconds ?? 0, before.places);
  }

  /** He falls over. Without a leg he can't get up any more, so he crawls. */
  function fall() {
    if (state === 'dead') return;
    wake();
    pace = 0;
    stays = random(1.2, 2.2);
    crawl = random(0, 6);
    if (canStand()) enter('down');
    else if (state !== 'crawling') enter('crawling');
  }

  /** Where his joints go while he crawls on his belly. */
  function crawlGoals() {
    const P = flesh.points;
    const front = a.set(Math.sin(yaw), 0, Math.cos(yaw));
    const left = b.set(front.z, 0, -front.x);
    const to = (name, forward, aside, up) => P[name].goal.copy(body.position).addScaledVector(front, forward * size).addScaledVector(left, aside * size).setY(up * size);
    to('pelvis', 0, 0, 0.12);
    to('chest', 0.38, 0, 0.17);
    to('neck', 0.58, 0, 0.27);
    to('top', 0.70, 0, 0.50);
    for (const [s, side, late] of [['l', 1, 0], ['r', -1, Math.PI]]) {
      const reach = Math.sin(crawl + late);
      const lift = Math.max(Math.cos(crawl + late), 0) * 0.09;
      to('shoulder_' + s, 0.46, 0.18 * side, 0.21);
      to('elbow_' + s, 0.58 + 0.10 * reach, 0.30 * side, 0.08 + lift * 0.6);
      to('wrist_' + s, 0.78 + 0.17 * reach, 0.20 * side, 0.05 + lift);
      to('fingers_' + s, 0.86 + 0.17 * reach, 0.19 * side, 0.03 + lift * 0.8);
      to('hip_' + s, -0.04, 0.10 * side, 0.11);
      to('knee_' + s, -0.44 + 0.05 * reach, 0.15 * side, 0.08);
      to('ankle_' + s, -0.86 + 0.03 * reach, 0.12 * side, 0.06);
      to('toes_' + s, -0.98, 0.13 * side, 0.03);
    }
  }

  function physics(seconds) {
    const limp = state === 'down' || state === 'crawling' || state === 'dead' || state === 'rising';
    const wants = holds.length > 0 || reacting > 0 || limp;
    reacting -= seconds;
    if (wants && !moving) wake();
    if (!moving) {
      // remember where his joints are, so he keeps his speed when the physics takes over
      if (state !== 'waiting') {
        flesh.readGoals();
        before.places ??= {};
        before.seconds = seconds;
        for (const p of flesh.list) (before.places[p.name] ??= new THREE.Vector3()).copy(p.anim);
      }
      return;
    }
    flesh.readGoals();
    let muscle = 0.95;                                                    // back into the animation
    if (state === 'dead') muscle = Math.max(0.34 - clock * 0.5, 0);
    else if (state === 'down') muscle = Math.max(0.2 - clock * 0.4, 0.02);
    else if (state === 'rising') muscle = 0.06 + 0.8 * THREE.MathUtils.smoothstep(clock, 0, 1.1);
    else if (state === 'crawling') {
      crawlGoals();
      muscle = clock < 0.9 ? 0.02 : Math.min((clock - 0.9) * 0.7, holds.length ? 0.35 : 0.55);
    } else if (holds.length) muscle = 0.42;
    else if (reacting > 0) muscle = 0.62;

    if (holds.length && state !== 'dead' && state !== 'down' && Math.random() < seconds * 7) { // he struggles
      const p = flesh.list[Math.floor(Math.random() * flesh.list.length)];
      if (p.on) flesh.push(p.name, a.set(random(-1, 1), random(-0.5, 0.8), random(-1, 1)).multiplyScalar(1.1));
    }
    for (const hold of holds) hold.link.at.copy(hold.at);
    flesh.update(seconds, muscle);
    loose = THREE.MathUtils.clamp(loose + (wants ? seconds / 0.07 : -seconds / 0.3), 0, 1);
    if (loose === 0) moving = false;
    else flesh.pose(loose);

    // his place on the floor follows his hips
    const hips = flesh.points.pelvis;
    if (state !== 'dead') {
      a.subVectors(hips.at, state === 'crawling' ? body.position : hips.anim).setY(0);
      const far = a.length();
      const rate = state === 'down' ? 1 : holds.length ? 1 - Math.exp(-seconds * 3.5) : state === 'crawling' ? 1 - Math.exp(-seconds * 0.8) : 0;
      // he digs in his heels, but when you drag him his feet have to come along
      body.position.addScaledVector(a, holds.length && far > 0 ? Math.max(rate, 1 - 0.32 / Math.max(far, 0.32)) : rate);
      if (isUp() && holds.length && clock > 0.2 && (hips.at.y < hips.anim.y * 0.66 || flesh.points.neck.at.y < flesh.points.neck.anim.y * 0.62)) fall();
    } else if (flesh.still > 0.8 && !holds.length && clock > 2) asleep = true;
  }

  // ---------------------------------------------------------------- grabbing and ripping

  /** The spot on him that is nearest to a hand, or null if nothing is in reach. */
  function near(at, reach) {
    let best = null;
    const look = (first, thick) => {
      a.subVectors(d, c);
      const t = THREE.MathUtils.clamp(b.subVectors(at, c).dot(a) / Math.max(a.lengthSq(), 1e-6), 0, 1);
      const far = b.copy(c).addScaledVector(a, t).distanceTo(at);
      const isFinger = kindOf(first) === 'finger';
      if (isFinger && far > 0.032) return false;       // you only get a finger when you really go for it
      const gap = far - thick;
      const aim = isFinger ? far * 11 : far / thick;   // how close to the middle of this part your hand is
      if (gap < reach && (!best || aim < best.aim)) best = { bone: first, gap, aim, at: b.clone() };
      return false;
    };
    eachPart(look);
    eachPart(look, FINGER_PARTS);
    for (const piece of pieces) {
      const spot = piece.near(at, reach);
      if (spot && (!best || spot.gap < best.gap)) best = spot;
    }
    if (!best) return null;
    return { gap: best.gap, take: (hand) => take(hand, at, best) };
  }

  /** A hand takes hold of him, or of a part that came off. Returns the hold; move its `at` along with your hand. */
  function take(hand, handAt, spot) {
    const hold = {
      hand, at: new THREE.Vector3(), offset: new THREE.Vector3(), bone: spot.bone ?? null, piece: spot.piece ?? null,
      pulling: 0, torn: 0, link: null,
      get owner() { return enemy; },
      letGo() { drop(hold); },
    };
    if (hold.piece) {
      hold.at.lerpVectors(spot.a.at, spot.b.at, spot.t);
      hold.link = { a: spot.a, b: spot.b, t: spot.t, at: hold.at };
      hold.piece.holds.push(hold.link);
      hold.piece.still = 0;
    } else {
      wake();
      const [from, to] = flesh.ends(hold.bone);
      const end = to.on ? to : from;
      hold.at.copy(spot.at);
      a.subVectors(end.at, from.at);
      const t = THREE.MathUtils.clamp(b.subVectors(spot.at, from.at).dot(a) / Math.max(a.lengthSq(), 1e-6), 0, 1);
      hold.link = { a: from, b: end, t: end === from ? 0 : t, at: hold.at.clone() };
      flesh.holds.push(hold.link);
      holds.push(hold);
      if (state === 'waiting' && health > 0) enter('hunting');
      pain = Math.max(pain, 0.35);
    }
    hold.offset.copy(hold.at).sub(handAt).multiplyScalar(0.35); // the grip closes most of the gap
    return hold;
  }

  function drop(hold) {
    if (hold.piece) hold.piece.holds = hold.piece.holds.filter((one) => one !== hold.link);
    else {
      flesh.holds = flesh.holds.filter((one) => one !== hold.link);
      const i = holds.indexOf(hold);
      if (i >= 0) holds.splice(i, 1);
      if (!holds.length && isUp()) reacting = 0.35;
    }
    hold.link = null;
  }

  /** The bone that comes off when you pull at this one. His chest, belly and hips stay together. */
  function ripsAt(bone) {
    const kind = kindOf(bone);
    if (kind === 'finger') return bone.replace(/_0\d/, '_01');
    if (kind === 'neck') return 'neck_01';
    return PARTS[kind] ? bone : null;
  }

  function pull(seconds) {
    for (const hold of [...holds]) {
      const bone = ripsAt(hold.bone);
      hold.pulling = 0;
      if (!bone || !hold.link) continue;
      // How hard you pull: how far your hands are ahead of him, and how far he is dragged away from where he wants to be.
      const { a: from, b: to, t } = hold.link;
      const apart = flesh.stretch(hold.link) * 2.4;
      const dragged = state === 'dead' || state === 'down' ? 0 : a.lerpVectors(from.goal, to.goal, t).distanceTo(hold.at) - 0.3;
      const alone = holds.length < 2;
      hold.pulling = THREE.MathUtils.clamp((Math.max(apart, dragged * (alone ? 1 : 1.6)) - 0.1) / 0.4, 0, alone ? 0.45 : 1);
      const { pull: need } = PARTS[kindOf(bone)];
      const last = wear[bone] ?? 0;
      wear[bone] = Math.max(last + (hold.pulling * seconds) / (need * person.girth) - (hold.pulling ? 0 : seconds * 0.01), 0);
      hold.torn = Math.min(wear[bone], 1);
      if (hold.pulling > 0.2) pain = 1;
      // the skin tears open at the joint before it comes off
      for (const step of [0.4, 0.62, 0.82]) {
        if (last < step && wear[bone] >= step) tear(bone, step);
      }
      if (wear[bone] >= 1) {
        a.subVectors(hold.at, place(bone, b)).normalize();
        sever(bone, null, a.multiplyScalar(1.6), true);
      }
    }
  }

  function tear(bone, how) {
    place(bone, a);
    const outward = b.set(random(-1, 1), random(-0.4, 0.4), random(-1, 1)).normalize();
    const thick = PARTS[kindOf(bone)].bone === 'Finger' ? 0.01 : 0.05 * size;
    const at = a.clone().addScaledVector(outward, thick);
    matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone]);
    const way = new THREE.Vector3().crossVectors(outward, UP).normalize();
    wounds.add(bones[bone], restInverse[bone], at.clone().addScaledVector(way, -thick * 0.9).applyMatrix4(matrix), at.clone().addScaledVector(way, thick * 0.9).applyMatrix4(matrix),
      outward.clone().transformDirection(matrix), Math.min(thick * 0.3, 0.012) * (0.6 + how), 0.4 + how * 0.5, false);
    blood.spray(at, outward, outward, 0.12 + 0.25 * how);
    health -= 2;
  }

  // ---------------------------------------------------------------- losing a part

  const bonesPast = {};
  /** Every bone that hangs on this one. */
  function past(name) {
    if (!bonesPast[name]) {
      bonesPast[name] = new Set();
      bones[name].traverse((bone) => { if (bone.name !== name && bone.isBone) bonesPast[name].add(bone.name); });
    }
    return bonesPast[name];
  }

  const NEXT = { upperarm: 'lowerarm', lowerarm: 'hand', hand: 'middle_01', thigh: 'calf', calf: 'foot', foot: 'ball' };
  function farEnd(name) {
    const [, bone, s] = name.match(/^(.*?)(?:_([lr]))?$/);
    if (kindOf(name) === 'finger') return bones[name.replace(/_01/, '_02')];
    if (kindOf(name) === 'neck') return bones.head;
    return bones[`${NEXT[bone]}_${s}`];
  }

  /**
   * A part comes off. `bone` is where it breaks, and `at` the place in the room where the cut goes through it,
   * or null when it comes off at the joint. `fly` is the speed it gets.
   */
  function sever(bone, at, fly, ripped = false, tilt = null) {
    if (gone.has(bone) || (ends[bone] && !at) || !skeleton) return false;
    const kind = kindOf(bone);
    const part = PARTS[kind];
    const start = new THREE.Vector3().setFromMatrixPosition(rest[bone]);
    const far = new THREE.Vector3().setFromMatrixPosition(rest[farEnd(bone).name]);
    const way = far.clone().sub(start);
    const long = way.length();
    way.normalize();

    // --- where the cut goes, in the rest pose
    let along = 0.07;
    if (at) {
      a.copy(at).applyMatrix4(matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone]));
      along = THREE.MathUtils.clamp(a.sub(start).dot(way) / long, 0.1, 0.9);
      if (ends[bone]) along = Math.min(along, b.copy(ends[bone]).applyMatrix4(rest[bone]).sub(start).dot(way) / long - 0.1);
      if (along < 0.1) return false;
    }
    const middleOfBone = kind !== 'finger' && kind !== 'neck' && along > 0.2;
    const cutAt = start.clone().addScaledVector(way, long * along);
    const flat = way.clone();
    if (tilt) flat.addScaledVector(b.copy(tilt).transformDirection(matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone])), 0.45).normalize();

    // --- split every layer: skin, clothes, shoes, hair
    const beyond = new Set();
    const mine = new Set([bone, ...past(bone)]);
    skeleton.bones.forEach((one, i) => { if (past(bone).has(one.name)) beyond.add(i); });
    const number = skeleton.bones.findIndex((one) => one.name === bone);
    const skinEdge = [];
    const otherEdge = [];
    const cutOff = [];
    for (const mesh of meshes) {
      const triangles = cutMesh(mesh, beyond, number, cutAt, flat, mesh.material.name === 'Skin' ? skinEdge : otherEdge);
      if (triangles) cutOff.push([mesh, triangles]);
    }
    if (!cutOff.length) return false;
    const guess = { finger: 0.009, hand: 0.03, lowerarm: 0.038, upperarm: 0.052, foot: 0.04, calf: 0.05, thigh: 0.085, neck: 0.062 }[kind] * size;
    const edge = measureEdge(skinEdge.length > 8 ? skinEdge : otherEdge, flat, guess, cutAt);
    const thick = (edge.wide + edge.deep) / 2;

    // --- the part itself, with its own physics
    const [, limb, s] = bone.match(/^(.*?)(?:_([lr]))?$/);
    const world = (point, name) => point.clone().applyMatrix4(matrix.multiplyMatrices(bones[name].matrixWorld, restInverse[name]));
    const chain = [world(cutAt, bone)];
    const names = [];
    const thicks = [Math.max(thick * 0.8, 0.006)];
    let next = bone;
    const lastEnd = (name) => (ends[name] ? ends[name].clone().applyMatrix4(bones[name].matrixWorld) : null);
    if (kind === 'finger') {
      chain.push(place(bone.replace('_01', '_03'), new THREE.Vector3()).lerp(chain[0], -0.35));
      names.push(bone);
      thicks.push(0.006);
    } else if (kind === 'neck') {
      chain.push(world(b.setFromMatrixPosition(rest.head).setY(b.y + 0.12 * size), 'head'));
      names.push(bone);
      thicks[0] = 0.05 * size;
      thicks.push(0.085 * size);
    } else {
      for (let name = limb; name; name = NEXT[name]) {
        if (!PARTS[name]) break;
        next = `${name}_${s}`;
        if (gone.has(next)) break;
        names.push(next);
        const stop = lastEnd(next);
        const last = name === 'hand' ? place(`middle_02_${s}`, new THREE.Vector3()) : name === 'foot' ? place(`ball_${s}`, new THREE.Vector3()) : place(`${NEXT[name]}_${s}`, new THREE.Vector3());
        chain.push(stop ?? last);
        thicks.push({ upperarm: 0.045, lowerarm: 0.03, hand: 0.02, thigh: 0.06, calf: 0.045, foot: 0.03 }[name] * size);
        if (stop) break;
      }
    }
    const follow = (name) => [...names].reverse().find((one) => one === name || past(one).has(name));
    const piece = new Piece({ scene, skeleton, chain, names, thick: thicks, follow, speed: fly, floorAt });
    for (const [mesh, triangles] of cutOff) {
      const off = pieceOf(mesh, triangles, piece.skeleton);
      if (mesh.morphTargetInfluences && kind === 'neck') {
        off.geometry.morphAttributes = mesh.geometry.morphAttributes;
        off.geometry.morphTargetsRelative = mesh.geometry.morphTargetsRelative;
        off.updateMorphTargets();
        off.morphTargetInfluences = [0.5, 0.45];
      }
      piece.add(off);
    }
    pieces.push(piece);

    // --- raw flesh with the broken bone, on both sides
    const cap = (type, outwards, holder, owner) => {
      const model = gore?.getObjectByName(`Stump${type}`)?.clone();
      if (!model) return;
      const x = edge.across.clone(), z = flat.clone().multiplyScalar(outwards);
      const y = new THREE.Vector3().crossVectors(z, x);
      const tall = thick;
      const bone = { finger: 1.5, hand: 1.7, foot: 1.5, neck: 1.2 }[kind] ?? 1.9; // how far the bone sticks out
      model.matrixAutoUpdate = false;
      model.matrix.makeBasis(x.multiplyScalar(edge.wide * 1.0), y.multiplyScalar(edge.deep * 1.0), z.multiplyScalar(tall)).setPosition(edge.middle).premultiply(restInverse[holder]);
      model.traverse((one) => {
        one.castShadow = one.receiveShadow = true;
        one.frustumCulled = false;
        if (/Bone|Marrow/.test(one.material?.name)) one.scale.z = outwards > 0 ? bone : bone * 0.55;
      });
      owner.attach(model, holder);
    };
    const parent = middleOfBone || kind === 'neck' && along > 0.5 ? bone : bones[bone].parent.name;
    cap(middleOfBone ? part.bone : part.stub, 1, parent, { attach: (object, name) => bones[name].add(object) });
    cap(part.bone, -1, bone, piece);
    wounds.addStump(edge.middle, flat, Math.max(thick, 0.008));

    // --- what it does to him
    for (const name of past(bone)) gone.add(name);
    if (middleOfBone) ends[bone] = cutAt.clone().applyMatrix4(restInverse[bone]);
    else gone.add(bone);
    if (kind !== 'finger') flesh.lose(bone, middleOfBone ? cutAt : null);
    for (let i = stumps.length - 1; i >= 0; i--) if (mine.has(stumps[i].bone)) stumps.splice(i, 1); // it was further down the same limb
    stumps.push({ bone: parent, at: edge.middle.clone().applyMatrix4(restInverse[parent]), way: flat.clone().transformDirection(restInverse[parent]), part: kind, thick, age: 0, wait: 0, bleed: part.bleed });
    stumps.push({ piece, bone, at: edge.middle.clone().applyMatrix4(restInverse[bone]), way: flat.clone().negate().transformDirection(restInverse[bone]), part: kind, thick, age: 0, wait: 0, bleed: 0 });
    losing = stumps.reduce((sum, one) => sum + one.bleed, 0);

    // whoever held that part now holds the loose part
    for (const hold of [...holds]) {
      if (!mine.has(hold.bone)) continue;
      flesh.holds = flesh.holds.filter((one) => one !== hold.link);
      holds.splice(holds.indexOf(hold), 1);
      const spot = piece.near(hold.at, 9);
      hold.piece = piece;
      hold.link = { a: spot.a, b: spot.b, t: spot.t, at: hold.at };
      hold.pulling = 0;
      hold.ripped = true;
      piece.holds.push(hold.link);
    }

    const from = chain[0];
    const burst = b.copy(fly).normalize();
    blood.spray(from, burst, flat.clone().transformDirection(matrix.multiplyMatrices(bones[parent].matrixWorld, restInverse[parent])), Math.min(0.35 + thick * 11, 1.2));
    pain = 1;
    if (state !== 'dead') {
      health -= part.hurts;
      if (kind === 'neck' || health <= 0) die();
      else if (!canStand()) fall();
      else if (isUp() && kind !== 'finger') { play('Flinch', 0.07, 1); enter('hurt'); reacting = 0.6; }
    } else wake();
    return true;
  }

  /** Blood that pumps out of every place where a part came off. A thicker part bleeds more. */
  function pump(seconds) {
    for (const stump of stumps) {
      stump.age += seconds;
      stump.wait -= seconds;
      const alive = state !== 'dead' && !stump.piece;
      const strength = stump.piece ? Math.exp(-stump.age * 1.1) * 0.5 : alive ? 0.45 + 0.55 * Math.exp(-stump.age * 0.12) : Math.exp(-stump.age * 0.25) * 0.4;
      if (stump.wait > 0 || strength < 0.03 || (stump.piece && stump.age > 5)) continue;
      const wide = THREE.MathUtils.clamp(stump.thick / 0.06, 0.12, 1.4);
      const beat = Math.max(Math.sin(stump.age * 9), 0) ** 2;      // his heartbeat
      stump.wait = random(0.6, 1.3) / (4 + 95 * wide * strength * (0.15 + 0.85 * beat));
      const bone = stump.piece ? stump.piece.bones.find((one) => one.own.name === stump.bone).own : bones[stump.bone];
      a.copy(stump.at).applyMatrix4(bone.matrixWorld);
      b.copy(stump.way).transformDirection(bone.matrixWorld);
      a.x += random(-0.5, 0.5) * stump.thick;
      a.y += random(-0.5, 0.5) * stump.thick;
      a.z += random(-0.5, 0.5) * stump.thick;
      b.multiplyScalar((0.2 + 2.3 * beat * strength) * random(0.5, 1.1) * Math.min(0.6 + wide * 0.5, 1.1));
      b.x += random(-0.16, 0.16);
      b.y += random(0, 0.35) * beat;
      b.z += random(-0.16, 0.16);
      blood.drop(a, b, random(0.0025, 0.0065) * (0.6 + wide * 0.5));
    }
  }

  // ---------------------------------------------------------------- getting hit

  function die() {
    if (state === 'dead') return;
    if (health > 0) health = 0;
    wake();
    enter('dead');
    pace = 0;
    pain = 0.7;
  }

  /** Goes over his body parts and calls `test(first, thick, weight)` with the ends of each one in `c` and `d`. */
  function eachPart(test, list = BODY_PARTS) {
    for (const [first, second, thick, weight] of list) {
      if (gone.has(first)) continue;
      place(first, c);
      if (ends[first]) d.copy(ends[first]).applyMatrix4(bones[first].matrixWorld);
      else if (first === second) d.set(0, 0.17 * size, 0.02).applyMatrix4(matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head).setPosition(0, 0, 0)).add(c);
      else place(second, d);
      if (test(first, thick * size * (first === 'head' || list === FINGER_PARTS ? 1 : person.girth), weight)) return true;
    }
    return false;
  }

  const isNear = (point) => place('spine_01', c).distanceTo(point) < 2.4;

  /**
   * Checks a blade or a hammer against his body. `path` knows where it is and was, and how fast it moves.
   * Returns how hard it hit, from 0 to 1.
   */
  function hitWith(path, { damage = 1, slice = 1, blunt = false, thick: fat = 0 }) {
    if (!isNear(path.to)) return 0;
    let power = 0;
    for (let step = 1; step <= 5 && !power; step++) {
      a.lerpVectors(path.oldFrom, path.from, step / 5);
      b.lerpVectors(path.oldTo, path.to, step / 5);
      const from = a.clone(), to = b.clone();
      path.speedAt(to, a);
      const stabs = !blunt && a.normalize().dot(b.copy(to).sub(from).normalize()) > 0.75;
      const stop = eachPart((first, thick, weight) => {
        const near = closest(from, to, c, d);
        if (near.gap > thick + fat + 0.02) return false;
        const speed = path.speedAt(near.onBlade, new THREE.Vector3());
        const quick = speed.length();
        if (quick < (blunt ? SLOWEST_SMASH : SLOWEST_CUT)) return false; // it only touches him there
        power = Math.min(quick / (blunt ? 6 : 7), 1);
        if (blunt) smash(first, near, thick, weight * damage, speed.divideScalar(quick), power);
        else cut(first, near, thick, weight * damage, speed, power, to.clone().sub(from).normalize(), slice, from, to);
        return true;
      }, stabs || blunt ? STRAIGHT_AT : BODY_PARTS);
      if (stop) break;
    }
    return power;
  }

  /** Checks one of your fists against his body. Returns how hard it hit, from 0 to 1. */
  function punchWith(path, dusters) {
    if (!isNear(path.to)) return 0;
    let power = 0;
    for (let step = 1; step <= 4; step++) {
      const fist = new THREE.Vector3().lerpVectors(path.oldFrom, path.from, step / 4);
      const stop = eachPart((first, thick, weight) => {
        const near = closest(fist, b.copy(fist).addScaledVector(UP, 0.001), c, d);
        if (near.gap > thick + FIST_SIZE) return false;
        const speed = path.speedAt(fist, new THREE.Vector3());
        const quick = speed.length();
        if (quick < SLOWEST_PUNCH || speed.dot(near.onBody.clone().sub(fist)) <= 0) return false; // too slow, or pulling back
        power = Math.min(quick / 5, 1);
        bruise(first, near, thick, weight, speed.divideScalar(quick), power, dusters);
        return true;
      }, STRAIGHT_AT);
      if (stop) break;
    }
    return power;
  }

  /** Marks a place on his body and returns where it is in the room. */
  function mark(boneName, near, thick, outward, line, half, width, strength, blunt) {
    const limb = d.clone().sub(c).normalize();
    outward.addScaledVector(limb, -outward.dot(limb));
    if (outward.lengthSq() < 0.001) outward.set(Math.sin(yaw), 0, Math.cos(yaw));
    outward.normalize();
    const at = near.onBody.clone().addScaledVector(outward, thick);
    const way = line(outward);
    // Remember it in the rest pose, on the bone that was hit.
    matrix.copy(bones[boneName].matrixWorld).invert().premultiply(rest[boneName]);
    const start = at.clone().addScaledVector(way, -half).applyMatrix4(matrix);
    const end = at.clone().addScaledVector(way, half).applyMatrix4(matrix);
    wounds.add(bones[boneName], restInverse[boneName], start, end, outward.clone().transformDirection(matrix), width, strength, blunt);
    return at;
  }

  /** What every hit does: hurt him, push him, and make him flinch, fall or die. */
  function hurt(boneName, amount, swing, power, heavy = false) {
    wake();
    // the part that was hit really moves
    for (const p of flesh.ends(boneName)) if (p.on) flesh.push(p.name, a.copy(swing).multiplyScalar((heavy ? 4.2 : 2.4) * power));
    if (state === 'dead') return;
    pain = 1;
    health -= amount;
    if (isUp()) push.set(swing.x, 0, swing.z).multiplyScalar(1.1 * power).addScaledVector(a.set(-Math.sin(yaw), 0, -Math.cos(yaw)), 0.7).divideScalar(Math.max(person.girth, 0.9) * size);
    if (health <= 0) return die();
    if (!isUp()) return;
    reacting = 0.4;
    if (heavy && power > 0.72 && Math.random() < 0.75 / person.girth) return fall();
    play('Flinch', 0.07, 1.15);
    enter('hurt');
    pace = 0;
  }

  const sideways = (out) => new THREE.Vector3().crossVectors(out, UP).normalize();

  function bruise(boneName, near, thick, weight, swing, power, dusters) {
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    const onHead = boneName === 'head' || boneName === 'neck_01';
    let at = near.onBlade.clone();
    if (onHead || dusters) {
      at = mark(boneName, near, thick, outward, sideways, 0.012, dusters ? 0.022 + 0.014 * power : 0.012 + 0.010 * power, (dusters ? 0.45 : 0.16) * power, true);
      blood.spray(at, swing, outward.normalize(), (dusters ? 0.32 : 0.06) * power);
    }
    hurt(boneName, (dusters ? 10 + 22 * power : 5 + 12 * power) * (onHead ? 1.5 : weight), swing, power, dusters && onHead);
  }

  /** The hammer: it crushes, so there is a big bruised wound, and the part gets easier to take off. */
  function smash(boneName, near, thick, weight, swing, power) {
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    const at = mark(boneName, near, thick, outward, sideways, 0.018, 0.028 + 0.020 * power, 0.75 * power, true);
    blood.spray(at, swing, outward.normalize(), 0.2 + 0.5 * power);
    const loosens = ripsAt(boneName);
    if (loosens && boneName !== 'head') wear[loosens] = Math.min((wear[loosens] ?? 0) + 0.3 * power, 0.9);
    hurt(boneName, (16 + 38 * power) * Math.min(weight, 1.35), swing, power, true);
  }

  function cut(boneName, near, thick, weight, speed, power, bladeWay, slice, from, to) {
    const swing = speed.clone().normalize();
    const hitAt = near.onBody.clone();
    // The side that gets cut: the one facing the handle, turned a bit to where the swing came from.
    const outward = near.onBlade.clone().sub(near.onBody).divideScalar(thick).multiplyScalar(0.35).addScaledVector(bladeWay, -1).addScaledVector(swing, -0.4);
    // A blade leaves a line where the flat path of the swing meets the skin. A stab leaves a short, deep hole.
    const isStab = swing.dot(bladeWay) > 0.75;
    const plane = new THREE.Vector3().crossVectors(bladeWay, swing);
    const line = (out) => {
      const way = new THREE.Vector3().crossVectors(out, plane);
      return (way.lengthSq() < 0.01 ? way.crossVectors(out, UP) : way).normalize();
    };
    const half = isStab ? 0.018 : Math.min(0.055 + 0.10 * power, thick * 1.25);
    const at = mark(boneName, near, thick, outward, line, half, isStab ? 0.011 : 0.005 + 0.007 * power, isStab ? 1 : 0.25 + 0.75 * power, false);
    blood.spray(at, swing, outward, power);
    hurt(boneName, (12 + 34 * power) * weight * (isStab ? 1.35 : 1), swing, power);

    // Does it go all the way through?
    let target = boneName === 'head' ? null : ripsAt(boneName);
    let through = hitAt;
    if (kindOf(boneName) === 'hand') { // a blade that meets his fingers takes those
      let closestFinger = 0.03 * size;
      eachPart((finger, fat) => {
        const gap = closest(from, to, c, d).gap - fat;
        if (gap < closestFinger && (power < 0.7 || slice < 0.7)) {
          closestFinger = gap;
          target = finger;
          through = null;
        }
        return false;
      }, FINGER_PARTS);
    }
    if (!target) return;
    const { tough } = PARTS[kindOf(target)];
    wear[target] = (wear[target] ?? 0) + power * slice * (isStab ? 0.3 : 1) / (tough * Math.max(person.girth, 0.85));
    if (wear[target] < 1) return;
    // the cut follows the swing, unless the swing went along the limb
    plane.normalize();
    const limb = bones[target] && farEnd(target) ? place(farEnd(target).name, a).sub(place(target, b)).normalize().clone() : null;
    if (limb && plane.dot(limb) < 0) plane.negate();
    const tilt = !isStab && limb && plane.dot(limb) > 0.45 ? plane : null;
    if (!sever(target, through, swing.clone().multiplyScalar(0.8 + 1.7 * power).addScaledVector(UP, 0.7), false, tilt)) wear[target] = 0.6;
  }

  /** Blinking, and a face full of pain when he is hurt. */
  function moveFace(seconds) {
    pain = Math.max(pain - seconds * (losing > 0.01 ? 0.25 : 1.1), state === 'dead' ? 0.35 : losing > 0.01 ? 0.45 : 0);
    nextBlink -= seconds;
    if (nextBlink < 0) nextBlink = random(1.6, 5);
    const closed = state === 'dead' ? 0.62 : nextBlink < 0.14 ? 1 : 0;
    blink = THREE.MathUtils.damp(blink, closed, 30, seconds);
    for (const face of faces) {
      const { Blink = 0, Pain = 1 } = face.morphTargetDictionary ?? {};
      face.morphTargetInfluences[Blink] = Math.min(blink, 1 - pain * 0.35);
      face.morphTargetInfluences[Pain] = THREE.MathUtils.damp(face.morphTargetInfluences[Pain], pain, 14, seconds);
    }
  }

  function update(seconds, headAt, active) {
    if (seconds <= 0) return;
    clock += seconds;
    if (active && state === 'waiting' && clock > 0) enter('hunting');
    if (state !== 'dead' && state !== 'waiting') think(seconds, headAt);

    if (state !== 'dead' && losing > 0) {
      health -= losing * person.health * seconds;
      if (health <= 0) die();
    }

    if (state === 'dead') {
      if (!pooled && clock > 1.3) {
        pooled = true;
        place('spine_02', a);
        blood.pool(a.x, a.z, 1.5 * size);
        for (const stump of stumps) {
          if (stump.piece || stump.part === 'finger') continue;
          a.copy(stump.at).applyMatrix4(bones[stump.bone].matrixWorld);
          blood.pool(a.x, a.z, 0.5 + stump.thick * 9);
        }
      }
      if (sinking > 0) {
        sinking += seconds;
        body.position.y = -(sinking / SINKS_FOR) * 0.4;
        for (const piece of pieces) piece.sink((sinking / SINKS_FOR) * 0.4);
        body.updateMatrixWorld(true);
      }
    }

    if (!asleep && sinking === 0) {
      moved.forEach((bone, i) => { bone.quaternion.copy(clean[i].turn); bone.position.copy(clean[i].at); });
      if (state !== 'dead') mixer.update(seconds);
      moved.forEach((bone, i) => { clean[i].turn.copy(bone.quaternion); clean[i].at.copy(bone.position); });
      body.updateMatrixWorld(true);
      if (isUp()) aimAt(seconds, headAt);
      physics(seconds);
      pull(seconds);
    }
    moveFace(seconds);
    wounds.update(seconds, blood);
    pump(seconds);
    if (sinking === 0) for (const piece of pieces) piece.update(seconds);

    place('pelvis', a);
    shadow.position.set(a.x, 0.0015, a.z);
    shadow.rotation.y = yaw;
    shadow.visible = isUp();
  }

  /** Stops you from walking through him: moves `position` out of his body if `headAt` is inside it. */
  function keepOut(headAt, position) {
    if (!isUp()) return;
    const x = headAt.x - body.position.x;
    const z = headAt.z - body.position.z;
    const distance = Math.hypot(x, z);
    if (distance >= TOO_CLOSE || distance < 0.001) return;
    position.x += x / distance * (TOO_CLOSE - distance);
    position.z += z / distance * (TOO_CLOSE - distance);
  }

  const enemy = {
    object: body, wounds, person, pieces, holds, appear, update, hitWith, punchWith, keepOut, near, sever, wear, gone, ends,
    wait(seconds) { if (isUp()) { enter('waiting'); clock = -seconds; } },
    /** Lets a dead body sink into the floor. Not while you hold it. */
    sink() { if (!enemy.held) sinking ||= 0.001; },
    get held() { return holds.length > 0 || pieces.some((piece) => piece.holds.length > 0); },
    get sunk() { return sinking > SINKS_FOR; },
    get state() { return state; },
    get health() { return health; },
    get losing() { return losing; },
    get flesh() { return flesh; },
    get deadFor() { return state === 'dead' ? clock : 0; },
    /** Takes him out of the game and frees the memory he used. */
    remove() {
      for (const piece of pieces) piece.remove();
      scene.remove(body, shadow);
      mixer.stopAllAction();
      for (const part of meshes) {
        part.geometry.dispose();
        part.skeleton.dispose();
        for (const value of Object.values(part.material)) if (value?.isTexture) value.dispose();
        part.material.dispose();
      }
      shadow.geometry.dispose();
      shadow.material.dispose();
    },
  };
  return enemy;
}

const p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), between = new THREE.Vector3();
const nearest = { onBlade: new THREE.Vector3(), onBody: new THREE.Vector3(), gap: 0 };

/** The two closest points of the lines a-b and c-d. */
function closest(a, b, c, d) {
  p1.subVectors(b, a);
  p2.subVectors(d, c);
  between.subVectors(a, c);
  const aa = p1.dot(p1), ee = p2.dot(p2), f = p2.dot(between), cc = p1.dot(between), bb = p1.dot(p2);
  const under = aa * ee - bb * bb;
  let s = under > 1e-8 ? THREE.MathUtils.clamp((bb * f - cc * ee) / under, 0, 1) : 0;
  let t = (bb * s + f) / Math.max(ee, 1e-8);
  if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-cc / aa, 0, 1); }
  else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((bb - cc) / aa, 0, 1); }
  nearest.onBlade.copy(a).addScaledVector(p1, s);
  nearest.onBody.copy(c).addScaledVector(p2, t);
  nearest.gap = nearest.onBlade.distanceTo(nearest.onBody);
  return nearest;
}

/** A soft dark patch under his feet, so he stands on the floor instead of floating. */
let shadowPicture = null;
function makeShadow(size) {
  if (!shadowPicture) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const draw = canvas.getContext('2d');
  const fade = draw.createRadialGradient(64, 64, 4, 64, 64, 62);
  fade.addColorStop(0, 'rgba(0,0,0,0.5)');
  fade.addColorStop(0.45, 'rgba(0,0,0,0.24)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  draw.fillStyle = fade;
  draw.fillRect(0, 0, 128, 128);
  shadowPicture = new THREE.CanvasTexture(canvas);
  }
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95 * size, 0.95 * size).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shadowPicture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  return patch;
}
