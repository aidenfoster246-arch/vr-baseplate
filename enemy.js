import * as THREE from 'three';
import { makeWounds } from './blood.js?v=6';
import { aroundTable, keepOffTable } from './weapons.js?v=6';

// One enemy: how he moves, fights, gets hurt and dies. Everything is in metres, seconds and health points.
// The sizes and speeds are for a man of 1.86 m, and change with each one's own height and speed.
const NORMAL_HEIGHT = 1.86;
const PUNCH_DAMAGE = 12;
const WALK_SPEED = 1.55;        // these two match how fast his feet move in the animations
const RUN_SPEED = 2.75;
const RUN_FROM = 3.5;           // he runs when you are further away than this
const PUNCH_FROM = 1.05;        // and punches when you are this close
const TOO_CLOSE = 0.55;         // you can't walk through him
const SINKS_FOR = 2.5;          // seconds it takes a body to sink into the floor
const SLOWEST_PUNCH = 1.4;
const FIST_SIZE = 0.045;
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

/** `person` is one of the PEOPLE, `gltf` his loaded model, and `hitPlayer(damage)` is called when a punch lands. */
export function makeEnemy({ person, gltf, scene, blood, floorSize, hitPlayer }) {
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
  const actions = {};
  const { scene: model, animations } = gltf;
  const mixer = new THREE.AnimationMixer(model);
  let playing = null;

  let state = 'waiting';      // waiting, hunting, punching, hurt or dead
  let clock = 0;              // seconds in this state
  let breather = 0;              // seconds until he may punch again
  let health = person.health;
  let punch = null;
  let landed = false;
  let yaw = 0;
  let pace = 0;
  let aim = 0;
  let pooled = false;
  let sinking = 0;
  const push = new THREE.Vector3();

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const toPlayer = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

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
  for (const clip of animations) actions[clip.name] = mixer.clipAction(clip);
  for (const name of ['Jab', 'Cross', 'Flinch', 'Death']) {
    actions[name].setLoop(THREE.LoopOnce);
    actions[name].clampWhenFinished = true;
  }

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

  /** Puts him down at a distance from you, in a direction (0 is towards +Z). He waits until `update` says he may fight. */
  function appear(playerAt, angle, distance) {
    const limit = floorSize / 2 - 1;
    body.position.set(
      THREE.MathUtils.clamp(playerAt.x + Math.sin(angle) * distance, -limit, limit), 0,
      THREE.MathUtils.clamp(playerAt.z + Math.cos(angle) * distance, -limit, limit));
    yaw = Math.atan2(playerAt.x - body.position.x, playerAt.z - body.position.z);
    body.rotation.y = yaw;
    breather = 0.4;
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
      const stop = distance <= punchFrom ? headAt : aroundTable(body.position, headAt, d);
      yaw = turnTowards(yaw, Math.atan2(stop.x - body.position.x, stop.z - body.position.z), seconds * 6);
      const lookingAtYou = Math.abs(turnTowards(yaw, facing, 9) - yaw) < 0.45;
      if (distance > RUN_FROM) wanted = runSpeed;
      else if (distance > punchFrom) wanted = walkSpeed;
      if (wanted === 0 && lookingAtYou && breather <= 0) startPunch(Math.random() < 0.55 ? 'Jab' : 'Cross');
      else if (wanted === runSpeed) play('Run', 0.25, person.speed * (pace / runSpeed * 0.4 + 0.6));
      else if (wanted > 0) play('Walk', 0.25, person.speed);
      else play('Idle', 0.2, 1.15);
    }

    if (state === 'punching') {
      const { hand } = PUNCHES[punch];
      const from = PUNCHES[punch].from / person.speed;
      const to = PUNCHES[punch].to / person.speed;
      if (clock < from) yaw = turnTowards(yaw, facing, seconds * 4); // he can't turn once he swings
      if (clock < to && distance > 0.86 * size) wanted = 1.1;
      if (!landed && clock >= from && clock <= to) {
        place(hand, a);
        const headGap = b.copy(headAt).setY(headAt.y - 0.04).distanceTo(a);
        const bodyGap = a.y < headAt.y && a.y > headAt.y - 0.75 ? Math.hypot(a.x - headAt.x, a.z - headAt.z) : 9;
        if (headGap < 0.24 || bodyGap < 0.24) {
          landed = true;
          hitPlayer(PUNCH_DAMAGE * person.power * (punch === 'Cross' ? 1.5 : 1));
        }
      }
      if (clock >= actions[punch].getClip().duration / actions[punch].timeScale) {
        if (punch === 'Jab' && distance < 1.25 * size && Math.random() < 0.6) startPunch('Cross'); // one-two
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

    pace += THREE.MathUtils.clamp(wanted - pace, -seconds * 9, seconds * 5);
    body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), pace * seconds);
    body.position.addScaledVector(push, seconds);
    push.multiplyScalar(Math.exp(-seconds * 5));
    const limit = floorSize / 2 - 0.3;
    body.position.x = THREE.MathUtils.clamp(body.position.x, -limit, limit);
    body.position.z = THREE.MathUtils.clamp(body.position.z, -limit, limit);
    keepOffTable(body.position, body.position, 0.28 * person.girth); // he walks around the table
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
    const wanted = state === 'punching' ? THREE.MathUtils.clamp(Math.atan2(1.57 * size - headAt.y, 0.9), -0.3, 0.55) : 0;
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

  function die() {
    play('Death', 0.12);
    enter('dead');
    pace = 0;
  }

  /** Goes over his body parts and calls `test(first, thick, weight)` with the ends of each one in `c` and `d`. */
  function eachPart(test) {
    for (const [first, second, thick, weight] of BODY_PARTS) {
      place(first, c);
      if (first === second) d.set(0, 0.17 * size, 0.02).applyMatrix4(matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head).setPosition(0, 0, 0)).add(c);
      else place(second, d);
      if (test(first, thick * size * (first === 'head' ? 1 : person.girth), weight)) return true;
    }
    return false;
  }

  const isNear = (point) => Math.hypot(point.x - body.position.x, point.z - body.position.z) < 2.6;

  /**
   * Checks a blade against his body. `path` knows where the blade is and was, and how fast it moves.
   * Returns how hard it hit, from 0 to 1.
   */
  function cutWith(path, damage = 1) {
    if (!isNear(path.to)) return 0;
    let power = 0;
    for (let step = 1; step <= 5 && !power; step++) {
      a.lerpVectors(path.oldFrom, path.from, step / 5);
      b.lerpVectors(path.oldTo, path.to, step / 5);
      const stop = eachPart((first, thick, weight) => {
        const near = closest(a, b, c, d);
        if (near.gap > thick + 0.02) return false;
        const speed = path.speedAt(near.onBlade, new THREE.Vector3());
        const quick = speed.length();
        if (quick < SLOWEST_CUT) return true; // it only touches him
        power = Math.min(quick / 7, 1);
        cut(first, near, thick, weight * damage, speed, power, b.clone().sub(a).normalize());
        return true;
      });
      if (stop) break;
    }
    return power;
  }

  /** Checks one of your fists against his body. Returns how hard it hit, from 0 to 1. */
  function punchWith(path, dusters) {
    if (!isNear(path.to)) return 0;
    let power = 0;
    for (let step = 1; step <= 4; step++) {
      const fist = a.lerpVectors(path.oldFrom, path.from, step / 4);
      const stop = eachPart((first, thick, weight) => {
        const near = closest(fist, b.copy(fist).addScaledVector(UP, 0.001), c, d);
        if (near.gap > thick + FIST_SIZE) return false;
        const speed = path.speedAt(fist, new THREE.Vector3());
        const quick = speed.length();
        if (quick < SLOWEST_PUNCH || speed.dot(near.onBody.clone().sub(fist)) <= 0) return true; // too slow, or pulling back
        power = Math.min(quick / 5, 1);
        bruise(first, near, thick, weight, speed.divideScalar(quick), power, dusters);
        return true;
      });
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

  /** What every hit does: hurt him, push him, and make him flinch or die. */
  function hurt(amount, swing, power) {
    if (state === 'dead') return;
    health -= amount;
    push.set(swing.x, 0, swing.z).multiplyScalar(1.1 * power).addScaledVector(a.set(-Math.sin(yaw), 0, -Math.cos(yaw)), 0.7).divideScalar(Math.max(person.girth, 0.9) * size);
    if (health <= 0) return die();
    play('Flinch', 0.07, 1.15);
    enter('hurt');
    pace = 0;
  }

  function bruise(boneName, near, thick, weight, swing, power, dusters) {
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    const onHead = boneName === 'head' || boneName === 'neck_01';
    let at = near.onBlade.clone();
    if (onHead || dusters) {
      const line = (out) => new THREE.Vector3().crossVectors(out, UP).normalize();
      at = mark(boneName, near, thick, outward, line, 0.012, dusters ? 0.022 + 0.014 * power : 0.012 + 0.010 * power, (dusters ? 0.45 : 0.16) * power, true);
      blood.spray(at, swing, outward.normalize(), (dusters ? 0.32 : 0.06) * power);
    }
    hurt((dusters ? 10 + 22 * power : 5 + 12 * power) * (onHead ? 1.5 : weight), swing, power);
  }

  function cut(boneName, near, thick, weight, speed, power, bladeWay) {
    const swing = speed.clone().normalize();
    // The side that gets cut: the one facing the handle, turned a bit to where the swing came from.
    const outward = near.onBlade.clone().sub(near.onBody).divideScalar(thick).multiplyScalar(0.35).addScaledVector(bladeWay, -1).addScaledVector(swing, -0.4);
    // A blade leaves a line where the flat path of the swing meets the skin. A stab leaves a short, deep hole.
    const isStab = swing.dot(bladeWay) > 0.75;
    const line = (out) => {
      const way = new THREE.Vector3().crossVectors(out, new THREE.Vector3().crossVectors(bladeWay, swing));
      return (way.lengthSq() < 0.01 ? way.crossVectors(out, UP) : way).normalize();
    };
    const half = isStab ? 0.018 : Math.min(0.055 + 0.10 * power, thick * 1.25);
    const at = mark(boneName, near, thick, outward, line, half, isStab ? 0.011 : 0.005 + 0.007 * power, isStab ? 1 : 0.25 + 0.75 * power, false);
    blood.spray(at, swing, outward, power);
    hurt((12 + 34 * power) * weight * (isStab ? 1.35 : 1), swing, power);
  }

  function update(seconds, headAt, active) {
    if (seconds <= 0) return;
    clock += seconds;
    if (active && state === 'waiting' && clock > 0) enter('hunting');
    if (state !== 'dead' && state !== 'waiting') think(seconds, headAt);

    if (state === 'dead') {
      if (!pooled && clock > 1.5) {
        pooled = true;
        place('spine_02', a);
        blood.pool(a.x, a.z, 1.5 * size);
        place('head', a);
        blood.pool(a.x, a.z, 0.6);
      }
      if (sinking > 0) {
        sinking += seconds;
        body.position.y = -(sinking / SINKS_FOR) * 0.4;
      }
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
    if (state === 'dead') return;
    const x = headAt.x - body.position.x;
    const z = headAt.z - body.position.z;
    const distance = Math.hypot(x, z);
    if (distance >= TOO_CLOSE || distance < 0.001) return;
    position.x += x / distance * (TOO_CLOSE - distance);
    position.z += z / distance * (TOO_CLOSE - distance);
  }

  return {
    object: body, wounds, person, appear, update, cutWith, punchWith, keepOut,
    wait(seconds) { enter('waiting'); clock = -seconds; },
    /** Lets a dead body sink into the floor. */
    sink() { sinking ||= 0.001; },
    get gone() { return sinking > SINKS_FOR; },
    get state() { return state; },
    get health() { return health; },
    get deadFor() { return state === 'dead' ? clock : 0; },
    /** Takes him out of the game and frees the memory he used. */
    remove() {
      scene.remove(body, shadow);
      mixer.stopAllAction();
      body.traverse((part) => {
        if (!part.isMesh) return;
        part.geometry.dispose();
        part.skeleton?.dispose();
        for (const value of Object.values(part.material)) if (value?.isTexture) value.dispose();
        part.material.dispose();
      });
      shadow.geometry.dispose();
      shadow.material.dispose();
    },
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
let shadowPicture = null;
function makeShadow(size) {
  if (!shadowPicture) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const draw = canvas.getContext('2d');
  const fade = draw.createRadialGradient(64, 64, 4, 64, 64, 62);
  fade.addColorStop(0, 'rgba(0,0,0,0.62)');
  fade.addColorStop(0.45, 'rgba(0,0,0,0.34)');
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
