import * as THREE from 'three';
import { makeWounds } from './blood.js?v=11';
import { Body } from './body.js?v=11';
import { FROM_BACK, FROM_BELLY, shiftAt, stepAt } from './getup.js?v=11';
import { cutMesh, getReadyToCut, measureEdge, pieceOf } from './cutting.js?v=11';
import { makePersonLookReal } from './looks.js?v=11';
import { Piece } from './piece.js?v=11';
import { flightHits, reachTo } from './reach.js?v=11';
import { Soak } from './soak.js?v=11';
import { TABLE, aroundTable, keepOffTable } from './weapons.js?v=11';

// One enemy: how he moves, fights, gets hurt, loses body parts and dies. Everything is in metres, seconds and health points.
// The sizes and speeds are for a man of 1.86 m, and change with each one's own height and speed.
const NORMAL_HEIGHT = 1.86;
const PUNCH_DAMAGE = 10;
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
const SLOWEST_SMASH = 1.6;      // the same for something blunt
const THROWN_AT = 1.3;          // let go of him while he moves faster than this, and he is thrown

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
/*
 * His punches. from: when the fist starts to fly      hit: when it lands      to: until when it can still land (all in seconds)
 * zones: where he aims, on you                        power: how hard it is   range: how close he has to be
 */
const PUNCHES = {
  Jab: { side: 'l', from: 0.14, hit: 0.27, to: 0.36, zones: ['head', 'chin', 'head'], power: 0.8, range: 1.06 },
  Cross: { side: 'r', from: 0.30, hit: 0.44, to: 0.54, zones: ['head', 'chin', 'jawL'], power: 1.35, range: 1.08 },
  HookL: { side: 'l', from: 0.20, hit: 0.40, to: 0.50, zones: ['jawR', 'head'], power: 1.25, range: 0.92 },
  HookR: { side: 'r', from: 0.26, hit: 0.48, to: 0.58, zones: ['jawL', 'head'], power: 1.5, range: 0.95 },
  UpperL: { side: 'l', from: 0.24, hit: 0.43, to: 0.53, zones: ['chin', 'chest'], power: 1.2, range: 0.88 },
  UpperR: { side: 'r', from: 0.28, hit: 0.49, to: 0.59, zones: ['chin'], power: 1.6, range: 0.88 },
  BodyL: { side: 'l', from: 0.17, hit: 0.31, to: 0.40, zones: ['belly', 'chest', 'ribsR'], power: 0.75, range: 1.08 },
  BodyR: { side: 'r', from: 0.29, hit: 0.44, to: 0.54, zones: ['belly', 'chest', 'ribsL'], power: 1.15, range: 1.08 },
  RibsL: { side: 'l', from: 0.22, hit: 0.42, to: 0.52, zones: ['ribsR', 'belly'], power: 1.05, range: 0.92 },
  OverR: { side: 'r', from: 0.30, hit: 0.52, to: 0.62, zones: ['head', 'jawL'], power: 1.6, range: 1.02 },
};
// Punches he throws in a row. Quick men jab more, strong men swing more.
const COMBOS = [
  { quick: 2, list: ['Jab'] }, { quick: 2, list: ['Jab', 'Jab'] }, { quick: 1.5, list: ['Jab', 'Cross'] }, { quick: 1.4, list: ['Jab', 'Jab', 'Cross'] },
  { quick: 1.2, list: ['Jab', 'BodyR', 'HookL'] }, { quick: 1.1, list: ['BodyL', 'Cross'] }, { quick: 1, list: ['BodyL', 'UpperR'] }, { quick: 1, list: ['Cross', 'HookL', 'Cross'] },
  { quick: 1, list: ['UpperL', 'Cross'] }, { quick: 1, list: ['RibsL', 'HookL'] }, { quick: 0.9, list: ['Jab', 'UpperR', 'HookL'] }, { quick: 0.7, list: ['HookL', 'HookR'] },
  { quick: 0.7, list: ['Jab', 'OverR'] }, { quick: 0.5, list: ['OverR'] }, { quick: 0.6, list: ['HookR'] }, { quick: 0.6, list: ['BodyR', 'OverR'] }, { quick: 0.8, list: ['RibsL', 'UpperR'] },
];
const BLADE_STAYS = 0.17;       // how far you have to pull a blade sideways before it tears out of him

const UP = new THREE.Vector3(0, 1, 0);
const random = (a, b) => a + Math.random() * (b - a);
const turnTowards = (from, to, most) => {
  const gap = THREE.MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
  return from + THREE.MathUtils.clamp(gap, -most, most);
};
const floorAt = (at) => (Math.abs(at.x - TABLE.x) < TABLE.width / 2 && Math.abs(at.z - TABLE.z) < TABLE.depth / 2 && at.y > TABLE.height - 0.12 ? TABLE.height : 0);

/**
 * `person` is one of the PEOPLE, `gltf` his loaded model, `gore` the loaded models of raw flesh and bone,
 * `you` is your own body, so he knows where to punch, and `hitPlayer(damage, zone, from)` is called when a punch lands.
 */
export function makeEnemy({ person, gltf, gore, scene, renderer, blood, floorSize, you = null, hitPlayer }) {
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
  let combo = [];             // the punches that still come
  let lastCombo = null;
  let zone = 'head';          // where this punch goes
  let lands = 0;              // how much his arm is steered to that place, from 0 to 1
  const goal = new THREE.Vector3();
  const fistAt = {};          // where each punch would land by itself
  let yaw = 0;
  let pace = 0;
  let aim = 0;
  let pooled = false;
  let sinking = 0;
  let stays = 0;              // how long he stays down
  let lying = 0;              // how long he has been lying still
  let riseTime = 3;           // how long it takes him to stand up again
  let steps = FROM_BELLY;     // the way he gets up
  let tries = false;          // he will try to get up too early, and drop back
  let trying = 9;             // seconds since he tried
  let risen = 0;              // how far he has moved while he got up
  const going = new THREE.Vector3(), wasAt = new THREE.Vector3(); // how fast his whole body flies through the air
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
  const blades = [];          // weapons that are stuck in him
  const dragged = { at: new THREE.Vector3(), ready: false };
  let losing = 0;             // the part of his health he loses every second

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const toPlayer = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  makePersonLookReal(model, person.grime);
  body.add(model);
  const layers = [];
  model.traverse((part) => {
    if (part.isBone) bones[part.name] = part;
    if (!part.isMesh) return;
    part.frustumCulled = false;
    const picture = /^(Skin|Clothes)$/.test(part.material.name);
    if (!picture && !/Eyes|Teeth|Eyelashes/.test(part.material.name)) wounds.paintOn(part.material);
    if (!part.isSkinnedMesh) return;
    getReadyToCut(part);
    meshes.push(part);
    if (picture) layers.push({ mesh: part, cloth: part.material.name === 'Clothes' });
    if (part.morphTargetInfluences?.length > 1) faces.push(part);
    skeleton ??= part.skeleton;
    part.skeleton.bones.forEach((bone, i) => {
      restInverse[bone.name] = part.skeleton.boneInverses[i];
      rest[bone.name] = part.skeleton.boneInverses[i].clone().invert();
    });
  });
  // The blood on him, and the pictures it is painted in
  const homeOf = (name) => new THREE.Vector3().setFromMatrixPosition(rest[name]);
  const soak = new Soak({
    renderer, layers, bones, rest,
    parts: [...BODY_PARTS.map(([first, second, thick]) => ({ bone: first, from: homeOf(first), to: first === second ? homeOf('head').add(new THREE.Vector3(0, 0.17 * size, 0.02)) : homeOf(second), thick: thick * size * (first === 'head' ? 1 : person.girth) }))],
    drip: (at) => blood.drop(at, a.set(random(-0.1, 0.1), -0.1, random(-0.1, 0.1)), random(0.0022, 0.0036)),
  });
  layers.forEach(({ mesh, cloth }, i) => wounds.paintOn(mesh.material, soak.layers[i].texture, cloth));

  // Where does each punch land by itself? He steers from there to the place he aims at.
  {
    const look = new THREE.AnimationMixer(model);
    for (const clip of animations) {
      const one = PUNCHES[clip.name];
      if (!one) continue;
      const action = look.clipAction(clip).play();
      look.setTime(one.hit);
      model.updateMatrixWorld(true);
      fistAt[clip.name] = new THREE.Vector3().setFromMatrixPosition(bones[`middle_01_${one.side}`].matrixWorld);
      action.stop();
    }
    look.uncacheRoot(model);
  }
  for (const clip of animations) actions[clip.name] = mixer.clipAction(clip);
  for (const name of [...Object.keys(PUNCHES), 'Flinch']) {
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
    combo = [];
    for (const one of [...blades]) one.free();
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
      const hands = ['l', 'r'].filter(canPunch);
      if (!hands.length) wanted = distance < 3 ? -1.1 * size : 0;               // without hands he backs away from you
      else if (distance > RUN_FROM) wanted = limps ? walkSpeed * 0.6 : runSpeed;
      else if (distance > punchFrom) wanted = limps ? walkSpeed * 0.6 : walkSpeed;
      if (held) wanted = 0;
      if (hands.length && wanted === 0 && distance < punchFrom * 1.2 && lookingAtYou && breather <= 0) {
        combo = chooseCombo(hands, distance);
        startPunch(combo.shift());
      } else if (wanted === runSpeed) play('Run', 0.25, person.speed * (pace / runSpeed * 0.4 + 0.6));
      else if (wanted !== 0) play('Walk', 0.25, person.speed * (wanted < 0 ? -0.7 : limps ? 0.6 : 1));
      else play('Idle', 0.2, held ? 1.9 : 1.15);
    }

    if (state === 'punching') {
      const { side, range } = PUNCHES[punch];
      const [from, hit, to] = ['from', 'hit', 'to'].map((when) => PUNCHES[punch][when] / person.speed);
      if (clock < from) yaw = turnTowards(yaw, facing, seconds * 5); // he can't turn once he swings
      // he steps in or out, so the distance is right for this punch
      const ideal = range * size * 0.86;
      if (clock < hit && !held) wanted = THREE.MathUtils.clamp((distance - ideal) * 6, -0.9, 1.7);
      // he picks the place, follows it while he winds up, and can't change it any more when his fist is on its way
      if (clock < from * 0.85) aimPunch(headAt); // so you can still get out of the way
      lands = clock < hit ? THREE.MathUtils.smoothstep(clock, from * 0.8, hit) : 1 - THREE.MathUtils.smoothstep(clock, to, to + 0.16);
      if (!landed && clock >= hit - 0.07 && clock - seconds <= to + 0.02 && canPunch(side)) { // also when the game runs slowly
        const where = meets(place(`middle_01_${side}`, a), headAt);
        if (where) {
          landed = true;
          const onHead = where === 'head';
          hitPlayer(PUNCH_DAMAGE * person.power * PUNCHES[punch].power * (onHead ? 1 : 0.7), onHead ? zone : where, body.position);
        }
      }
      const next = combo[0];
      if (next && clock > to + 0.05 / person.speed) { // straight into the next one
        combo.shift();
        if (distance < PUNCHES[next].range * size * 1.35 && canPunch(PUNCHES[next].side) && !held) startPunch(next);
        else combo = [];
      } else if (clock >= actions[punch].getClip().duration / actions[punch].timeScale) {
        breather = random(0.3, 1.05) / person.speed;
        enter('hunting');
      }
    } else lands = Math.max(lands - seconds * 6, 0);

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

    if (state === 'down') {
      // the time starts when he lies on the floor and nobody holds him
      if (held || (lying < 0.5 && flesh.speedOf('pelvis') > 0.6)) lying = 0;
      else lying += seconds;
      if (tries && lying > stays * 0.5) {
        tries = false;
        trying = 0;
        turnOver();
      }
      trying += seconds;
      if (lying > stays || (clock > stays + 9 && !held)) {
        turnOver();
        risen = 0;
        play('Idle', 0.2);
        enter('rising');
      }
    }
    if (state === 'rising') {
      const now = shiftAt(steps, clock / riseTime) * size;
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), now - risen);
      risen = now;
      pain = Math.max(pain, 0.3);
      if (clock > riseTime) {
        breather = random(0.5, 1.2);
        enter('hunting');
      }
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
    zone = PUNCHES[name].zones[Math.floor(Math.random() * PUNCHES[name].zones.length)];
    play(name, 0.11, person.speed);
    enter('punching');
  }

  /** Which punches he throws now: what fits the distance, his hands and the kind of man he is. */
  function chooseCombo(hands, distance) {
    const fits = COMBOS.filter((one) => one !== lastCombo && one.list.every((name) => hands.includes(PUNCHES[name].side)));
    const strong = person.power / person.speed;                   // above 1: he hits hard, below 1: he is quick
    const chance = fits.map((one) => (strong > 1.15 ? 1 / one.quick : strong < 0.95 ? one.quick : 1) * (distance < PUNCHES[one.list[0]].range * size * 1.12 ? 1 : 0.25));
    let left = Math.random() * chance.reduce((sum, one) => sum + one, 0);
    const choice = fits[chance.findIndex((one) => (left -= one) <= 0)] ?? fits[0];
    lastCombo = choice;
    return choice ? [...choice.list] : [hands[0] === 'l' ? 'Jab' : 'Cross'];
  }

  /** The place in the room he punches at. */
  function aimPunch(headAt) {
    if (you?.zone(zone, goal)) return;
    const low = { chest: 0.36, belly: 0.62, ribsL: 0.52, ribsR: 0.52, chin: 0.11 }[zone] ?? 0.05; // nobody's body is there, so he guesses
    goal.set(headAt.x, headAt.y - low, headAt.z);
  }

  /** What a fist meets of you: your head, your body, or nothing. */
  function meets(fist, headAt) {
    if (b.copy(headAt).setY(headAt.y - 0.05).distanceTo(fist) < 0.23) return 'head';
    if (you?.zone('chest', b) && you.zone('belly', c)) {
      d.subVectors(c, b);
      const t = THREE.MathUtils.clamp(c.subVectors(fist, b).dot(d) / Math.max(d.lengthSq(), 1e-6), 0, 1);
      return b.addScaledVector(d, t).distanceTo(fist) < 0.25 ? (t > 0.55 ? 'belly' : 'chest') : null;
    }
    return fist.y < headAt.y && fist.y > headAt.y - 0.8 && Math.hypot(fist.x - headAt.x, fist.z - headAt.z) < 0.26 ? 'chest' : null;
  }

  /** Turns a bone by a turn given in world space. */
  function turnBone(bone, turn) {
    bone.parent.getWorldQuaternion(q2);
    bone.quaternion.premultiply(turn.premultiply(q2.clone().invert()).multiply(q2));
    bone.updateMatrixWorld(true);
  }

  /** On top of the animation: he keeps his eyes on you, and steers his fist to the place he aims at. */
  function aimAt(seconds, headAt) {
    const up = punch && lands > 0 ? THREE.MathUtils.clamp(Math.atan2(fistAt[punch].y - goal.y, 0.9), -0.3, 0.75) * 0.75 * lands : 0;
    aim += (up - aim) * Math.min(seconds * 14, 1);
    if (Math.abs(aim) > 0.01) turnBone(bones.spine_02, q.setFromAxisAngle(a.set(Math.cos(yaw), 0, -Math.sin(yaw)), aim));
    if (punch && lands > 0.01) {
      const { side } = PUNCHES[punch];
      if (canPunch(side)) {
        // his whole arm goes to the goal, as far as it can reach
        const fist = place(`middle_01_${side}`, a), wrist = place(`hand_${side}`, b);
        const by = clock < PUNCHES[punch].hit / person.speed ? body.localToWorld(c.copy(fistAt[punch])).lerp(fist, lands * lands) : fist;
        const change = d.subVectors(goal, by).clampLength(0, 0.55).multiplyScalar(lands);
        reachTo(bones[`upperarm_${side}`], bones[`lowerarm_${side}`], bones[`hand_${side}`], wrist.add(change));
      }
    }

    // Which way his face points: how far his head has turned from the rest pose.
    matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head);
    b.set(0, 0, 1).transformDirection(matrix);
    place('head', c).y += 0.08 * size;
    d.copy(headAt).sub(c).normalize();
    const gap = b.angleTo(d);
    if (gap > 0.02) turnBone(bones.head, q.setFromAxisAngle(a.crossVectors(b, d).normalize(), Math.min(gap, 0.6)));
  }

  // ---------------------------------------------------------------- physics

  /** The middle of his body. */
  function middle(target) {
    const { pelvis, chest, neck } = flesh.points;
    return target.copy(pelvis.at).add(chest.at).add(neck.at).divideScalar(3);
  }

  function wake() {
    asleep = false;
    if (moving) return;
    moving = true;
    flesh.readGoals();
    flesh.start(before.seconds ?? 0, before.places);
    middle(wasAt);
    going.set(0, 0, 0);
  }

  /**
   * He falls over. Without a leg he can't get up any more, so he crawls.
   * `thrown` is how hard you threw him, from 0 to 1: then he stays down much longer, and has a hard time getting up.
   */
  function fall(thrown = null) {
    if (state === 'dead') return;
    wake();
    pace = 0;
    combo = [];
    lying = 0;
    trying = 9;
    if (thrown === null) {
      stays = random(1.6, 2.6);
      riseTime = random(2.8, 3.3);
      tries = false;
    } else {
      stays = 3.4 + 3 * thrown + random(0, 0.8);
      riseTime = 4.6 + 1.2 * thrown + random(0, 0.4);
      tries = true;
    }
    crawl = random(0, 6);
    if (canStand()) enter('down');
    else if (state !== 'crawling') enter('crawling');
  }

  /** Looks how he lies, and picks the way to get up that fits. */
  function turnOver() {
    const onBack = flesh.frontOf(a).y > 0.1;
    steps = onBack ? FROM_BACK : FROM_BELLY;
    a.subVectors(flesh.points.neck.at, flesh.points.pelvis.at);
    if (Math.hypot(a.x, a.z) > 0.05) yaw = Math.atan2(a.x, a.z) + (onBack ? Math.PI : 0);
    body.rotation.y = yaw;
  }

  /** Where his joints go while he gets up. `time` goes from 0 to 1. */
  function riseGoals(time) {
    const { from, to, mix, first } = stepAt(steps, time);
    const front = a.set(Math.sin(yaw), 0, Math.cos(yaw));
    const left = b.set(front.z, 0, -front.x);
    const swaying = Math.sin(clock * 5.3) * 0.012 * size;       // he is not steady
    const put = (joint, [forward, aside, up]) => joint.copy(body.position).addScaledVector(front, forward * size - risen)
      .addScaledVector(left, aside * size + swaying * up).setY(up * size);
    for (const p of flesh.list) {
      if (!to) p.goal.lerpVectors(put(c, from.joints[p.name]), p.anim, mix);
      else if (first) put(p.goal, to.joints[p.name]);
      else p.goal.lerpVectors(put(c, from.joints[p.name]), put(d, to.joints[p.name]), mix);
    }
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
    else if (state === 'down') {
      muscle = Math.max(0.2 - clock * 0.4, 0.02);
      if (trying < 1.1 && !holds.length) { // he tries to get up, and drops back
        risen = 0;
        riseGoals(0);
        muscle = Math.max(0.36 * THREE.MathUtils.smoothstep(trying, 0, 0.8) * (1 - THREE.MathUtils.smoothstep(trying, 0.85, 1.1)), 0.02);
      }
    } else if (state === 'rising') {
      const time = clock / riseTime;
      riseGoals(time);
      muscle = 0.08 + 0.42 * THREE.MathUtils.smoothstep(time, 0, 0.16) + 0.38 * THREE.MathUtils.smoothstep(time, 0.55, 0.98);
    }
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
    middle(a);
    going.lerp(b.subVectors(a, wasAt).divideScalar(seconds), 1 - Math.exp(-seconds * 16));
    wasAt.copy(a);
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
      if (state === 'rising') fall(); // he can't get up while you hold him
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
      if (!holds.length && state !== 'dead' && state !== 'crawling') {
        const { pelvis, ankle_l, ankle_r } = flesh.points;
        const speed = going.length();
        const lifted = Math.min(ankle_l.at.y, ankle_r.at.y) > 0.24 * size || pelvis.at.y > pelvis.anim.y + 0.2 * size;
        if (speed > THROWN_AT || (isUp() && lifted)) fall(THREE.MathUtils.clamp((speed - THROWN_AT) / 3, 0, 1));
        else if (isUp()) reacting = 0.35;
      }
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
    const yours = holds.filter((hold) => !hold.blade).length;
    for (const hold of [...holds]) {
      if (hold.blade) continue;
      const bone = ripsAt(hold.bone);
      hold.pulling = 0;
      if (!bone || !hold.link) continue;
      // How hard you pull: how far your hands are ahead of him, and how far he is dragged away from where he wants to be.
      const { a: from, b: to, t } = hold.link;
      const apart = flesh.stretch(hold.link) * 2.4;
      const dragged = state === 'dead' || state === 'down' ? 0 : a.lerpVectors(from.goal, to.goal, t).distanceTo(hold.at) - 0.3;
      const alone = yours < 2;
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
      outward.clone().transformDirection(matrix), Math.min(thick * 0.16, 0.008) * (0.6 + how), 0.010, 0.4 + how * 0.5, false);
    const inRest = at.clone().applyMatrix4(matrix), outRest = outward.clone().transformDirection(matrix);
    soak.soakFrom(bone, inRest, inRest, outRest, 0.03 + 0.05 * how, 0.6);
    for (let i = 0; i < 2; i++) soak.stream(inRest, outRest, 0.0035, random(0.08, 0.25));
    blood.spray(at, outward, outward, 0.2 + 0.35 * how, 'punch');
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
    // the clothes above it soak full, and it runs over his skin
    if (kind !== 'finger') {
      const around = soak.nearest(edge.middle, bone) ?? soak.nearest(edge.middle);
      for (let i = 0; i < 5; i++) {
        const angle = i / 5 * 6.28, out = edge.across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(new THREE.Vector3().crossVectors(flat, edge.across), Math.sin(angle)).normalize();
        const spot = edge.middle.clone().addScaledVector(out, thick * 0.9).addScaledVector(flat, -0.015);
        if (i < 3) soak.soakFrom(around?.part.bone ?? bone, spot, spot, out, 0.05 + thick * 1.3, 0.35);
        soak.stream(spot, out, 0.005, random(0.12, 0.5));
      }
    }

    // --- what it does to him
    for (const name of past(bone)) gone.add(name);
    for (const part_ of soak.parts) if (past(bone).has(part_.bone) || (part_.bone === bone && !middleOfBone)) part_.gone = true;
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
    blood.spray(from, burst, flat.clone().transformDirection(matrix.multiplyMatrices(bones[parent].matrixWorld, restInverse[parent])), Math.min(0.35 + thick * 11, 1.2), kind === 'finger' ? 'punch' : 'sever');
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
   * Checks a weapon against his body. `path` knows where it is and was, and how fast it moves.
   * Returns how hard it hit, from 0 to 1.
   */
  function hitWith(path, weapon) {
    const { damage = 1, slice = 1, blunt = false, thick: fat = 0, stabs: pointed = !blunt, flat = false } = weapon;
    if (!isNear(path.to)) return 0;
    let power = 0;
    for (let step = 1; step <= 5 && !power; step++) {
      a.lerpVectors(path.oldFrom, path.from, step / 5);
      b.lerpVectors(path.oldTo, path.to, step / 5);
      const from = a.clone(), to = b.clone();
      path.speedAt(to, a);
      const stabs = pointed && a.normalize().dot(b.copy(to).sub(from).normalize()) > 0.75;
      const stop = eachPart((first, thick, weight) => {
        const near = closest(from, to, c, d);
        if (near.gap > thick + fat + 0.02) return false;
        const speed = path.speedAt(near.onBlade, new THREE.Vector3());
        const quick = speed.length();
        if (quick < (blunt ? SLOWEST_SMASH : SLOWEST_CUT)) return false; // it only touches him there
        const smacks = blunt || (flat && !stabs && Math.abs(path.face.dot(speed)) > quick * 0.6); // with the flat side
        power = Math.min(quick / (smacks ? 6 : 7), 1);
        if (smacks) smash(first, near, thick, weight * damage, speed.divideScalar(quick), power);
        else if (stabs && path.edge) stab(first, near, thick, weight * damage, speed, power, to.clone().sub(from).normalize(), path, weapon);
        else cut(first, near, thick, weight * damage, speed, power, to.clone().sub(from).normalize(), slice, from, to);
        return true;
      }, stabs || blunt ? STRAIGHT_AT : BODY_PARTS);
      if (stop) break;
    }
    return power;
  }

  /** Checks one of your fists against his body. Returns how hard it hit, from 0 to 1. */
  function punchWith(path) {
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
        bruise(first, near, thick, weight, speed.divideScalar(quick), power);
        return true;
      }, STRAIGHT_AT);
      if (stop) break;
    }
    return power;
  }

  /**
   * Opens a wound on his body. `half` is half of how long it is, `width` half of how far it is open and `depth` how deep.
   * Returns where it is in the room, where it is in the rest pose, and the wound itself.
   */
  function mark(boneName, near, thick, outward, line, half, width, depth, strength, blunt) {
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
    const out = outward.clone().transformDirection(matrix);
    const wound = wounds.add(bones[boneName], restInverse[boneName], start, end, out, width, depth, strength, blunt);
    soak.mark(start, end, out, blunt ? 0.075 : 0.016, 0, blunt ? 0.06 : 1);   // blood is there at once, and the wound is only drawn where there is some
    return { at, start, end, out, wound };
  }

  /** Blood comes out of a wound: it soaks into his clothes and runs down. */
  function bleed(boneName, { start, end, out }, reach, quick, streams) {
    soak.soakFrom(boneName, start, end, out, reach, quick);
    for (let i = 0; i < streams; i++) soak.stream(start.clone().lerp(end, Math.random()), out, random(0.0026, 0.0052), random(0.12, 0.65));
  }

  /** What every hit does: hurt him, push him, and make him flinch, fall or die. */
  function hurt(boneName, amount, swing, power, heavy = false) {
    wake();
    // the part that was hit really moves
    for (const p of flesh.ends(boneName)) if (p.on) flesh.push(p.name, a.copy(swing).multiplyScalar((heavy ? 4.2 : 2.4) * power));
    if (state === 'dead') return;
    pain = 1;
    health -= amount;
    combo = [];
    if (isUp()) push.set(swing.x, 0, swing.z).multiplyScalar(1.1 * power).addScaledVector(a.set(-Math.sin(yaw), 0, -Math.cos(yaw)), 0.7).divideScalar(Math.max(person.girth, 0.9) * size);
    if (health <= 0) return die();
    if (state === 'rising' && power > 0.3) return fall(); // and down he goes again
    if (!isUp()) return;
    reacting = 0.4;
    if (heavy && power > 0.72 && Math.random() < 0.75 / person.girth) return fall();
    play('Flinch', 0.07, 1.15);
    enter('hurt');
    pace = 0;
  }

  const sideways = (out) => new THREE.Vector3().crossVectors(out, UP).normalize();

  function bruise(boneName, near, thick, weight, swing, power) {
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    const onHead = boneName === 'head' || boneName === 'neck_01';
    if (onHead) {
      const hit = mark(boneName, near, thick, outward, sideways, 0.012, 0.012 + 0.010 * power, 0.004, 0.16 * power, true);
      bleed(boneName, hit, 0.012 * (0.5 + power), 1.2, 1);
      blood.spray(hit.at, swing, outward.normalize(), 0.28 * power, 'punch');
    }
    hurt(boneName, (5 + 12 * power) * (onHead ? 1.5 : weight), swing, power);
  }

  /** Something blunt: it crushes, so there is a big bruised wound, and the part gets easier to take off. */
  function smash(boneName, near, thick, weight, swing, power) {
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    const hit = mark(boneName, near, thick, outward, sideways, 0.018, 0.030 + 0.022 * power, 0.006, 0.8 * power, true);
    bleed(boneName, hit, 0.05 + 0.05 * power, 0.9, 4);
    blood.spray(hit.at, swing, outward.normalize(), 0.45 + 0.75 * power, 'smash');
    const loosens = ripsAt(boneName);
    if (loosens && boneName !== 'head') wear[loosens] = Math.min((wear[loosens] ?? 0) + 0.3 * power, 0.9);
    hurt(boneName, (16 + 38 * power) * Math.min(weight, 1.35), swing, power, true);
  }

  // ---------------------------------------------------------------- a blade that goes in

  /** Stabs him. The blade stays in, and he hangs on it until you pull it out, or tear it out sideways. */
  function stab(boneName, near, thick, weight, speed, power, bladeWay, path, weapon) {
    const swing = speed.clone().normalize();
    const outward = bladeWay.clone().negate();
    const flat = new THREE.Vector3().subVectors(path.edge, path.from).normalize();       // the slit is as long as the blade is wide
    const half = weapon.bladeWide ?? 0.02;
    const line = (out) => {
      const way = flat.clone().addScaledVector(out, -flat.dot(out));
      return (way.lengthSq() < 0.01 ? way.crossVectors(out, UP) : way).normalize();
    };
    const hit = mark(boneName, near, thick, outward, line, half, 0.0024, 0.020, 0.55 + 0.45 * power, false);
    hit.wound.plugged = true;                                                                  // the blade itself keeps it closed
    bleed(boneName, hit, 0.035, 0.7, 1);
    blood.spray(hit.at, swing, outward, 0.4 + 0.5 * power, 'stab');
    hurt(boneName, (13 + 20 * power) * weight, swing, power * 0.5);
    push.multiplyScalar(0.15);                                                                  // he doesn't fly back: he is stuck on it
    if (weapon.stuck || !weapon.path) return;

    // from now on he hangs on the blade
    const [from, to] = flesh.ends(boneName);
    const end = to.on ? to : from;
    a.subVectors(end.at, from.at);
    const t = end === from ? 0 : THREE.MathUtils.clamp(b.subVectors(hit.at, from.at).dot(a) / Math.max(a.lengthSq(), 1e-6), 0, 1);
    const inBone = hit.at.clone().applyMatrix4(matrix.copy(bones[boneName].matrixWorld).invert());
    const hold = { blade: true, bone: boneName, at: hit.at.clone(), offset: new THREE.Vector3(), pulling: 0, torn: 0, link: { a: from, b: end, t, at: hit.at.clone(), power: 0.8 }, letGo() {} };
    const offset = new THREE.Vector3();
    flesh.holds.push(hold.link);
    holds.push(hold);
    const one = { weapon, boneName, bone: bones[boneName], inBone, hit, thick, hold, deepest: 0, last: 0, carry: 0, age: 0, through: false, half, left: false };

    const entry = new THREE.Vector3(), way = new THREE.Vector3(), on = new THREE.Vector3(), was = new THREE.Vector3();
    const move = new THREE.Vector3(), change = new THREE.Vector3(), drift = new THREE.Vector3(), aside = new THREE.Vector3();
    one.update = (seconds, bladeNow) => {
      one.age += seconds;
      if (one.left) { // you let go of it, so it just sits there
        if (gone.has(boneName)) one.free();
        return;
      }
      entry.copy(inBone).applyMatrix4(bones[boneName].matrixWorld);
      way.subVectors(bladeNow.to, bladeNow.from);
      const long = way.length();
      way.divideScalar(long);
      if (one.age <= seconds) one.last = Math.max(on.subVectors(bladeNow.to, entry).dot(way), 0.01);
      // How does the blade move? He is heavy: he comes along when you pull slowly, but a quick pull slides it out.
      on.copy(bladeNow.to).addScaledVector(way, -one.last);                                     // the place on the blade that is in the wound
      if (one.age > seconds) {
        move.subVectors(on, was).divideScalar(seconds);
        const inwards = move.dot(way);
        move.addScaledVector(way, -inwards);
        if (inwards > 0) {
          one.last += inwards * seconds * 0.92;                                                    // it goes in easily
          one.carry *= Math.exp(-seconds * 8);
        } else {
          one.carry = Math.min(one.carry + THREE.MathUtils.clamp(-inwards - one.carry, -seconds * 20, seconds * 2.2), 1);
          one.last -= Math.max(-inwards - one.carry, 0) * seconds;
        }
        drift.add(change.subVectors(move, drift).clampLength(0, seconds * 6));
        aside.addScaledVector(move.sub(drift), seconds).multiplyScalar(Math.exp(-seconds * 5));
      }
      one.last = Math.min(one.last, long);
      if (one.last < 0.004 || gone.has(boneName)) return void pullOut(one, way);
      if (aside.length() > BLADE_STAYS) return void tearOut(one, way, aside.clone().normalize());
      was.copy(bladeNow.to).addScaledVector(way, -one.last);
      offset.lerpVectors(hold.link.a.at, hold.link.b.at, t).sub(entry);                          // from the wound to the line between his joints
      hold.at.copy(was).sub(aside).add(offset);
      hold.link.at.copy(hold.at);
      const depth = one.last;
      if (depth > one.deepest) {
        if (state !== 'dead') health -= (depth - one.deepest) * 95 * weight;
        one.deepest = depth;
        weapon.coat.add(seconds * 1.5);
        pain = 1;
        if (health <= 0 && state !== 'dead') die();
      }
      // it comes out at his back
      if (!one.through && depth > thick * 2 + 0.03) {
        one.through = true;
        const back = way.clone();
        const far = { onBody: entry.clone().addScaledVector(way, thick), onBlade: entry };
        eachPart((name) => name === boneName); // puts the ends of this part back in c and d
        const exit = mark(boneName, { ...far, onBody: closest(entry, b.copy(entry).addScaledVector(way, 0.5), c, d).onBody.clone() }, thick, back, line, half * 0.85, 0.003, 0.016, 0.7, false);
        bleed(boneName, exit, 0.09, 0.4, 2);
        blood.spray(exit.at, way, way, 0.8, 'through');
      }
    };
    /** You let go of the weapon and it stays in him, or you take it again. */
    one.leave = (left) => {
      if (one.left === left) return;
      one.left = left;
      one.age = 0;
      one.carry = 0;
      aside.set(0, 0, 0);
      drift.set(0, 0, 0);
      if (left) {
        flesh.holds = flesh.holds.filter((link) => link !== hold.link);
        if (holds.includes(hold)) holds.splice(holds.indexOf(hold), 1);
      } else {
        wake();
        flesh.holds.push(hold.link);
        holds.push(hold);
      }
    };
    one.free = () => {
      flesh.holds = flesh.holds.filter((link) => link !== hold.link);
      if (holds.includes(hold)) holds.splice(holds.indexOf(hold), 1);
      if (blades.includes(one)) blades.splice(blades.indexOf(one), 1);
      if (weapon.stuck === one) weapon.stuck = null;
      weapon.cooling = 0.3;
      hit.wound.plugged = false;
    };
    blades.push(one);
    weapon.stuck = one;
  }

  /** The blade comes out the way it went in: now it really starts to bleed. */
  function pullOut(one, way) {
    one.free();
    const { hit, boneName, deepest, half } = one;
    if (gone.has(boneName)) return;
    const deep = THREE.MathUtils.clamp(deepest / 0.16, 0.15, 1.2);
    hit.wound.gape(1.5 + 0.9 * deep);
    hit.wound.strength = 0.6 + 0.6 * deep;
    hit.wound.age = 0;
    const at = one.inBone.clone().applyMatrix4(bones[boneName].matrixWorld);
    bleed(boneName, hit, 0.06 + 0.10 * deep, 0.28, 2 + Math.round(3 * deep));
    blood.spray(at, way.clone().negate(), way.clone().negate(), 0.35 + 0.65 * deep, 'pull');
    one.weapon.coat.add(0.25 + 0.3 * deep);
    if (state !== 'dead') {
      health -= 5 + 7 * deep;
      pain = 1;
      if (health <= 0) die();
      else if (isUp()) { play('Flinch', 0.07, 1.1); enter('hurt'); reacting = 0.4; pace = 0; combo = []; }
    }
  }

  /** The blade is pulled out sideways: that leaves a long open cut. */
  function tearOut(one, way, side) {
    one.free();
    const { boneName, thick } = one;
    if (gone.has(boneName)) return;
    const at = one.inBone.clone().applyMatrix4(bones[boneName].matrixWorld);
    eachPart((name) => name === boneName);
    const near = { onBody: closest(at, b.copy(at).addScaledVector(way, 0.4), c, d).onBody.clone() };
    const cutLine = (out) => side.clone().addScaledVector(out, -side.dot(out)).normalize();
    const hit = mark(boneName, near, thick, way.clone().negate().addScaledVector(side, 0.5), cutLine, Math.min(0.05 + thick * 0.4, thick * 1.1), 0.011, 0.018, 1, false);
    bleed(boneName, hit, 0.13, 0.4, 6);
    blood.spray(hit.at, side, hit.out.clone().transformDirection(matrix.multiplyMatrices(bones[boneName].matrixWorld, restInverse[boneName])), 1.1, 'cut');
    const loosens = ripsAt(boneName);
    if (loosens && boneName !== 'head') wear[loosens] = (wear[loosens] ?? 0) + 0.35;
    one.weapon.coat.add(0.4);
    hurt(boneName, 24, side, 0.9);
  }

  function cut(boneName, near, thick, weight, speed, power, bladeWay, slice, from, to) {
    const swing = speed.clone().normalize();
    const hitAt = near.onBody.clone();
    // The side that gets cut: the one facing the handle, turned a bit to where the swing came from.
    const outward = near.onBlade.clone().sub(near.onBody).divideScalar(thick).multiplyScalar(0.35).addScaledVector(bladeWay, -1).addScaledVector(swing, -0.4);
    // A blade leaves a line where the flat path of the swing meets the skin.
    const plane = new THREE.Vector3().crossVectors(bladeWay, swing);
    const line = (out) => {
      const way = new THREE.Vector3().crossVectors(out, plane);
      return (way.lengthSq() < 0.01 ? way.crossVectors(out, UP) : way).normalize();
    };
    const hit = mark(boneName, near, thick, outward, line, Math.min(0.055 + 0.10 * power, thick * 1.25), 0.0035 + 0.0065 * power, 0.008 + 0.010 * power, 0.25 + 0.75 * power, false);
    bleed(boneName, hit, 0.035 + 0.075 * power, 0.5, 2 + Math.round(4 * power));
    blood.spray(hit.at, swing, outward, power, 'cut');
    hurt(boneName, (12 + 34 * power) * weight, swing, power);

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
    wear[target] = (wear[target] ?? 0) + power * slice / (tough * Math.max(person.girth, 0.85));
    if (wear[target] < 1) return;
    // the cut follows the swing, unless the swing went along the limb
    plane.normalize();
    const limb = bones[target] && farEnd(target) ? place(farEnd(target).name, a).sub(place(target, b)).normalize().clone() : null;
    if (limb && plane.dot(limb) < 0) plane.negate();
    const tilt = limb && plane.dot(limb) > 0.45 ? plane : null;
    if (!sever(target, through, swing.clone().multiplyScalar(0.8 + 1.7 * power).addScaledVector(UP, 0.7), false, tilt)) wear[target] = 0.6;
  }

  // Where all his parts are right now, worked out once per picture and only when a drop comes near.
  const shape = [];
  let shaped = -1, moment = 0;
  /** Whether a drop that flies from one place to another lands on him. If it does, it stays there. */
  function catches(from, to, one) {
    if (sinking > 0) return false;
    place('spine_01', a);
    if (Math.abs(to.x - a.x) > 1.3 || Math.abs(to.z - a.z) > 1.3 || to.y > a.y + 1.2) return false;
    if (shaped !== moment) {
      shaped = moment;
      let i = 0;
      eachPart((first, thick) => {
        const part = (shape[i++] ??= { from: new THREE.Vector3(), to: new THREE.Vector3() });
        part.bone = first;
        part.thick = thick;
        part.from.copy(c);
        part.to.copy(d);
        return false;
      });
      shape.length = i;
    }
    for (const part of shape) {
      if (!flightHits(from, to, part.from, part.to, part.thick, b)) continue;
      const at = b.clone();
      soak.land(part.bone, at, one.speed, one.spray ? 0.0045 : one.size);
      if (one.spray) for (let i = 0; i < 5; i++) soak.land(part.bone, b.set(at.x + random(-0.07, 0.07), at.y + random(-0.07, 0.07), at.z + random(-0.07, 0.07)), one.speed, random(0.0012, 0.0026));
      return true;
    }
    return false;
  }

  /** A bloody body that slides over the floor leaves a trail. */
  function trail() {
    if (soak.bloody < 0.7 || !moving || asleep) { dragged.ready = false; return; }
    const open = stumps.find((one) => !one.piece && one.part !== 'finger');
    if (open) a.copy(open.at).applyMatrix4(bones[open.bone].matrixWorld);
    else place('spine_02', a);
    if (a.y > 0.26) { dragged.ready = false; return; }
    if (!dragged.ready) { dragged.at.copy(a); dragged.ready = true; return; }
    const far = Math.hypot(a.x - dragged.at.x, a.z - dragged.at.z);
    if (far < 0.13) return;
    if (far < 0.8) blood.smear(dragged.at, a, open ? 0.12 + open.thick * 1.6 : 0.2 + Math.min(soak.bloody * 0.08, 0.2));
    dragged.at.copy(a);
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
    moment += 1;
    moveFace(seconds);
    wounds.update(seconds, blood, state !== 'dead');
    soak.update(seconds);
    trail();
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
    object: body, wounds, person, pieces, holds, soak, blades, catches, appear, update, hitWith, punchWith, keepOut, near, sever, wear, gone, ends,
    wait(seconds) { if (isUp()) { enter('waiting'); clock = -seconds; } },
    hide(yes) { body.visible = shadow.visible = !yes; },
    /** Lets a dead body sink into the floor. Not while you hold it. */
    sink() { if (!enemy.held) sinking ||= 0.001; },
    get held() { return holds.length > 0 || pieces.some((piece) => piece.holds.length > 0); },
    get sunk() { return sinking > SINKS_FOR; },
    get state() { return state; },
    get health() { return health; },
    get losing() { return losing; },
    get punch() { return state === 'punching' ? { name: punch, zone, landed, goal, time: clock * person.speed } : null; },
    get flesh() { return flesh; },
    get isUp() { return isUp(); },
    get steps() { return state === 'rising' ? { back: steps === FROM_BACK, time: clock / riseTime } : null; },
    get deadFor() { return state === 'dead' ? clock : 0; },
    /** Takes him out of the game and frees the memory he used. */
    remove() {
      for (const one of [...blades]) one.free();
      for (const piece of pieces) piece.remove();
      soak.dispose();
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
