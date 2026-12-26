import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeWounds } from './blood.js?v=5';

// Everything is in metres, seconds and health points.
const HEALTH = 100;
const PUNCH_DAMAGE = 12;
const WALK_SPEED = 1.55;        // these two match how fast his feet move in the animations
const RUN_SPEED = 2.75;
const RUN_FROM = 3.5;           // he runs when you are further away than this
const PUNCH_FROM = 1.05;        // and punches when you are this close
const TOO_CLOSE = 0.55;         // you can't walk through him
const FIRST_DISTANCE = 6.5;
const COMES_BACK_AFTER = 13;    // seconds after he dies
const SLOWEST_CUT = 1.3;        // how fast the blade must move to cut, in metres per second

// Where the blade can hit him: from one joint to another, and how thick he is there.
const BODY_PARTS = [
  ['head', 'head', 0.105, 1.6], ['neck_01', 'head', 0.07, 1.6], ['spine_03', 'neck_01', 0.165, 1], ['spine_02', 'spine_03', 0.16, 1], ['pelvis', 'spine_02', 0.155, 1],
  ['upperarm_l', 'lowerarm_l', 0.06, 0.7], ['upperarm_r', 'lowerarm_r', 0.06, 0.7], ['lowerarm_l', 'hand_l', 0.045, 0.6], ['lowerarm_r', 'hand_r', 0.045, 0.6],
  ['hand_l', 'middle_01_l', 0.05, 0.5], ['hand_r', 'middle_01_r', 0.05, 0.5],
  ['thigh_l', 'calf_l', 0.09, 0.8], ['thigh_r', 'calf_r', 0.09, 0.8], ['calf_l', 'foot_l', 0.06, 0.6], ['calf_r', 'foot_r', 0.06, 0.6],
];
// When each punch can land, in seconds from its start.
const PUNCHES = { Jab: { from: 0.2, to: 0.36, hand: 'middle_01_l' }, Cross: { from: 0.36, to: 0.54, hand: 'middle_01_r' } };

const UP = new THREE.Vector3(0, 1, 0);
const random = (a, b) => a + Math.random() * (b - a);
const turnTowards = (from, to, most) => {
  const gap = THREE.MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
  return from + THREE.MathUtils.clamp(gap, -most, most);
};

/** `hitPlayer(damage)` is called when a punch lands. */
export function makeEnemy({ scene, blood, floorSize, hitPlayer }) {
  const body = new THREE.Group();
  const wounds = makeWounds();
  const shadow = makeShadow();
  scene.add(body, shadow);

  const bones = {};
  const rest = {};            // each bone's place in the rest pose
  const restInverse = {};
  const actions = {};
  let mixer = null;
  let playing = null;

  let state = 'waiting';      // waiting, hunting, punching, hurt or dead
  let clock = 0;              // seconds in this state
  let breather = 0;              // seconds until he may punch again
  let health = HEALTH;
  let punch = null;
  let landed = false;
  let yaw = 0;
  let pace = 0;
  let aim = 0;
  let pooled = false;
  let cutWait = 0;
  const push = new THREE.Vector3();

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const toPlayer = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  new GLTFLoader().load('./models/enemy.glb', ({ scene: model, animations }) => {
    body.add(model);
    model.traverse((part) => {
      if (part.isBone) bones[part.name] = part;
      if (!part.isMesh) return;
      part.frustumCulled = false;
      const look = part.material;
      if (/Hair|Eyebrows|Eyelashes/.test(look.name)) {
        look.transparent = false;
        look.alphaTest = look.name === 'Eyelashes' ? 0.3 : 0.45;
        look.alphaToCoverage = true;
        look.side = THREE.DoubleSide;
        look.depthWrite = true;
      }
      if (!/Eyes|Teeth|Eyelashes/.test(look.name)) wounds.paintOn(look);
      if (part.isSkinnedMesh) {
        part.skeleton.bones.forEach((bone, i) => {
          restInverse[bone.name] = part.skeleton.boneInverses[i];
          rest[bone.name] = part.skeleton.boneInverses[i].clone().invert();
        });
      }
    });
    mixer = new THREE.AnimationMixer(model);
    for (const clip of animations) actions[clip.name] = mixer.clipAction(clip);
    for (const name of ['Jab', 'Cross', 'Flinch', 'Death']) {
      actions[name].setLoop(THREE.LoopOnce);
      actions[name].clampWhenFinished = true;
    }
    play('Idle', 0);
  });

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

  /** Puts a fresh enemy down at a distance from you. */
  function appear(playerAt, angle = random(0, Math.PI * 2), distance = FIRST_DISTANCE) {
    const limit = floorSize / 2 - 1;
    body.position.set(
      THREE.MathUtils.clamp(playerAt.x + Math.sin(angle) * distance, -limit, limit), 0,
      THREE.MathUtils.clamp(playerAt.z + Math.cos(angle) * distance, -limit, limit));
    yaw = Math.atan2(playerAt.x - body.position.x, playerAt.z - body.position.z);
    body.rotation.y = yaw;
    body.visible = shadow.visible = true;
    health = HEALTH;
    pace = aim = 0;
    breather = 0.4;
    pooled = false;
    push.set(0, 0, 0);
    wounds.clear();
    play('Idle', 0);
    enter('waiting');
  }

  const place = (name, target) => target.setFromMatrixPosition(bones[name].matrixWorld);

  function think(seconds, headAt) {
    toPlayer.set(headAt.x - body.position.x, 0, headAt.z - body.position.z);
    const distance = toPlayer.length();
    const facing = Math.atan2(toPlayer.x, toPlayer.z);
    breather -= seconds;
    let wanted = 0;

    if (state === 'hunting') {
      yaw = turnTowards(yaw, facing, seconds * 5);
      const lookingAtYou = Math.abs(turnTowards(yaw, facing, 9) - yaw) < 0.45;
      if (distance > RUN_FROM) wanted = RUN_SPEED;
      else if (distance > PUNCH_FROM) wanted = WALK_SPEED;
      if (wanted === 0 && lookingAtYou && breather <= 0) startPunch(Math.random() < 0.55 ? 'Jab' : 'Cross');
      else if (wanted > 2) play('Run', 0.25, pace / RUN_SPEED * 0.4 + 0.6);
      else if (wanted > 0) play('Walk', 0.25);
      else play('Idle', 0.2, 1.15);
    }

    if (state === 'punching') {
      const { from, to, hand } = PUNCHES[punch];
      if (clock < from) yaw = turnTowards(yaw, facing, seconds * 4); // he can't turn once he swings
      if (clock < to && distance > 0.86) wanted = 1.1;
      if (!landed && clock >= from && clock <= to) {
        place(hand, a);
        const headGap = b.copy(headAt).setY(headAt.y - 0.04).distanceTo(a);
        const bodyGap = a.y < headAt.y && a.y > headAt.y - 0.75 ? Math.hypot(a.x - headAt.x, a.z - headAt.z) : 9;
        if (headGap < 0.24 || bodyGap < 0.24) {
          landed = true;
          hitPlayer(PUNCH_DAMAGE * (punch === 'Cross' ? 1.5 : 1));
        }
      }
      if (clock >= actions[punch].getClip().duration / actions[punch].timeScale) {
        if (punch === 'Jab' && distance < 1.25 && Math.random() < 0.6) startPunch('Cross'); // one-two
        else {
          breather = random(0.25, 0.95);
          enter('hunting');
        }
      }
    }

    if (state === 'hurt' && clock > 0.5) {
      breather = random(0.05, 0.4);
      enter('hunting');
    }

    pace += THREE.MathUtils.clamp(wanted - pace, -seconds * 9, seconds * 5);
    body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), pace * seconds);
    body.position.addScaledVector(push, seconds);
    push.multiplyScalar(Math.exp(-seconds * 5));
    const limit = floorSize / 2 - 0.3;
    body.position.x = THREE.MathUtils.clamp(body.position.x, -limit, limit);
    body.position.z = THREE.MathUtils.clamp(body.position.z, -limit, limit);
    body.rotation.y = yaw;
  }

  function startPunch(name) {
    punch = name;
    landed = false;
    play(name, 0.1);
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
    const wanted = state === 'punching' ? THREE.MathUtils.clamp(Math.atan2(1.57 - headAt.y, 0.9), -0.3, 0.55) : 0;
    aim += (wanted - aim) * Math.min(seconds * 12, 1);
    if (Math.abs(aim) > 0.01) turnBone(bones.spine_02, q.setFromAxisAngle(a.set(Math.cos(yaw), 0, -Math.sin(yaw)), aim));

    // Which way his face points: how far his head has turned from the rest pose.
    matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head);
    b.set(0, 0, 1).transformDirection(matrix);
    place('head', c).y += 0.08;
    d.copy(headAt).sub(c).normalize();
    const gap = b.angleTo(d);
    if (gap > 0.02) turnBone(bones.head, q.setFromAxisAngle(a.crossVectors(b, d).normalize(), Math.min(gap, 0.6)));
  }

  function die() {
    play('Death', 0.12);
    enter('dead');
    pace = 0;
  }

  /**
   * Checks the blade against his body. `from`/`to` are the two ends of the blade now, `oldFrom`/`oldTo` a frame ago
   * and `speedAt(point, target)` says how fast the blade moves there. Returns how hard it hit, from 0 to 1.
   */
  function cutWith(blade) {
    if (!mixer || cutWait > 0 || !body.visible) return 0;
    if (Math.hypot(blade.to.x - body.position.x, blade.to.z - body.position.z) > 2.6) return 0;
    for (let step = 1; step <= 5; step++) {
      const t = step / 5;
      a.lerpVectors(blade.oldFrom, blade.from, t);
      b.lerpVectors(blade.oldTo, blade.to, t);
      for (const [first, second, thick, weight] of BODY_PARTS) {
        place(first, c);
        if (first === second) d.set(0, 0.17, 0.02).applyMatrix4(matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head).setPosition(0, 0, 0)).add(c);
        else place(second, d);
        const near = closest(a, b, c, d);
        if (near.gap > thick + 0.02) continue;
        const speed = blade.speedAt(near.onBlade, new THREE.Vector3());
        const quick = speed.length();
        if (quick < SLOWEST_CUT) return 0;
        cut(first, near, thick, weight, speed, quick, b.clone().sub(a).normalize());
        return Math.min(quick / 7, 1);
      }
    }
    return 0;
  }

  function cut(boneName, near, thick, weight, speed, quick, bladeWay) {
    const power = Math.min(quick / 7, 1);
    const swing = speed.clone().normalize();
    // The side that gets cut: the one facing the sword's handle, turned a bit to where the swing came from.
    const outward = near.onBlade.clone().sub(near.onBody).divideScalar(thick).multiplyScalar(0.35).addScaledVector(bladeWay, -1).addScaledVector(swing, -0.4);
    const limb = d.clone().sub(c).normalize();
    outward.addScaledVector(limb, -outward.dot(limb));
    if (outward.lengthSq() < 0.001) outward.set(Math.sin(yaw), 0, Math.cos(yaw));
    outward.normalize();
    const at = near.onBody.clone().addScaledVector(outward, thick);
    // A blade leaves a line where the flat path of the swing meets the skin.
    const line = new THREE.Vector3().crossVectors(outward, new THREE.Vector3().crossVectors(bladeWay, swing));
    if (line.lengthSq() < 0.01) line.crossVectors(outward, UP);
    line.normalize();
    const half = Math.min(0.055 + 0.10 * power, thick * 1.25);

    // Remember the cut in the rest pose, on the bone that was hit.
    matrix.copy(bones[boneName].matrixWorld).invert().premultiply(rest[boneName]);
    const start = at.clone().addScaledVector(line, -half).applyMatrix4(matrix);
    const end = at.clone().addScaledVector(line, half).applyMatrix4(matrix);
    wounds.add(bones[boneName], restInverse[boneName], start, end, outward.clone().transformDirection(matrix), 0.005 + 0.007 * power, 0.25 + 0.75 * power);

    blood.spray(at, swing, outward, power);
    cutWait = 0.28;
    if (state === 'dead') return;

    health -= (12 + 34 * power) * weight;
    push.set(swing.x, 0, swing.z).multiplyScalar(1.1 * power).addScaledVector(a.set(-Math.sin(yaw), 0, -Math.cos(yaw)), 0.7);
    if (health <= 0) die();
    else {
      play('Flinch', 0.07, 1.15);
      enter('hurt');
      pace = 0;
    }
  }

  function update(seconds, headAt, active) {
    if (!mixer || seconds <= 0) return;
    clock += seconds;
    cutWait -= seconds;
    if (active && state === 'waiting' && clock > 0) enter('hunting');
    if (state !== 'dead' && state !== 'waiting') think(seconds, headAt);

    if (state === 'dead') {
      if (!pooled && clock > 1.5) {
        pooled = true;
        place('spine_02', a);
        blood.pool(a.x, a.z, 1.5);
        place('head', a);
        blood.pool(a.x, a.z, 0.6);
      }
      body.position.y = -Math.max(0, clock - COMES_BACK_AFTER + 2.5) * 0.16;
      if (clock > COMES_BACK_AFTER) appear(headAt, undefined, 9);
    }

    mixer.update(seconds);
    body.updateMatrixWorld(true);
    if (state !== 'dead') aimAt(seconds, headAt);
    wounds.update(seconds, blood);

    place('pelvis', a);
    shadow.position.set(a.x, 0.0015, a.z);
    shadow.rotation.y = yaw;
    shadow.scale.set(1.0, 1, state === 'dead' ? THREE.MathUtils.lerp(1, 1.9, Math.min(clock, 1)) : 1);
    shadow.visible = body.visible && body.position.y > -0.1;
  }

  /** Stops you from walking through him: moves `position` out of his body if `headAt` is inside it. */
  function keepOut(headAt, position) {
    if (!mixer || state === 'dead' || !body.visible) return;
    const x = headAt.x - body.position.x;
    const z = headAt.z - body.position.z;
    const distance = Math.hypot(x, z);
    if (distance >= TOO_CLOSE || distance < 0.001) return;
    position.x += x / distance * (TOO_CLOSE - distance);
    position.z += z / distance * (TOO_CLOSE - distance);
  }

  return {
    object: body, wounds, appear, update, cutWith, keepOut,
    wait(seconds) { enter('waiting'); clock = -seconds; },
    get state() { return state; },
    get health() { return health; },
    get ready() { return !!mixer; },
  };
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
function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const draw = canvas.getContext('2d');
  const fade = draw.createRadialGradient(64, 64, 4, 64, 64, 62);
  fade.addColorStop(0, 'rgba(0,0,0,0.62)');
  fade.addColorStop(0.45, 'rgba(0,0,0,0.34)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  draw.fillStyle = fade;
  draw.fillRect(0, 0, 128, 128);
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  return patch;
}
