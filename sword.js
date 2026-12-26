import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeBladeBlood } from './blood.js?v=5';

// Everything is in metres.
const REACH = 0.25;                                   // how close your hand must be
const START = new THREE.Vector3(0.3, 0, -1.4);        // stuck in the floor, a step in front of you
const STUCK_DEPTH = 0.12;                             // how deep the tip is in the floor
const GRAVITY = 9.8;
const LYING_HEIGHT = 0.025;                           // how high the handle sits when it lies on the floor

// These match the model, which stands on its pommel at real size.
const SWORD_LENGTH = 1.05;
const HANDLE = 0.141;                                 // height of the middle of the handle
const POMMEL_END = -HANDLE;                           // ends of the sword, measured from the handle
const TIP_END = SWORD_LENGTH - HANDLE;
const BLADE_START = 0.25 - HANDLE;                    // where the guard ends and the blade begins

// A held sword points out past your thumb, with its edge facing forward.
const IN_HAND = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));

/**
 * Adds the sword to the scene. Its origin is the middle of the handle and the blade points along +Y.
 * `reflections` is what the metal mirrors, so it shines.
 */
export function makeSword(scene, player, floorSize, reflections) {
  const sword = new THREE.Group();
  scene.add(sword);
  new GLTFLoader().load('./models/sword.glb', ({ scene: model }) => {
    model.position.y = -HANDLE;
    model.traverse((part) => {
      if (!part.isMesh) return;
      part.material.envMap = reflections;
      if (/Steel|Edge/.test(part.material.name)) bloodOnBlade.paintOn(part.material);
    });
    sword.add(model);
  });

  const bloodOnBlade = makeBladeBlood(BLADE_START + HANDLE, SWORD_LENGTH);
  let holder = null;    // the hand holding it
  let falling = false;
  const speed = new THREE.Vector3();
  const spin = new THREE.Vector3();

  const lastPosition = new THREE.Vector3();
  const lastTurn = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const change = new THREE.Quaternion();
  const blade = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const line = new THREE.Line3();

  function putBack() {
    falling = false;
    sword.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI); // tip down
    sword.position.copy(START).setY(TIP_END - STUCK_DEPTH);
  }
  putBack();

  function isNear(hand) {
    line.start.set(0, POMMEL_END, 0);
    line.end.set(0, TIP_END, 0);
    sword.updateWorldMatrix(true, false);
    line.applyMatrix4(sword.matrixWorld);
    hand.getWorldPosition(position);
    return line.closestPointToPoint(position, true, side).distanceTo(position) < REACH;
  }

  /** Picks the sword up, or takes it out of the other hand. Returns whether it worked. */
  function grab(hand) {
    if (holder === hand || !isNear(hand)) return false;
    holder = hand;
    falling = false;
    hand.add(sword);
    sword.position.set(0, 0, 0);
    sword.quaternion.copy(IN_HAND);
    tracked = false;
    speed.set(0, 0, 0);
    spin.set(0, 0, 0);
    sword.getWorldPosition(lastPosition);
    sword.getWorldQuaternion(lastTurn);
    return true;
  }

  /** Drops the sword. With a hand, only if that hand is the one holding it. */
  function letGo(hand = holder) {
    if (!holder || hand !== holder) return;
    scene.attach(sword);
    tracked = false;
    holder = null;
    falling = true;
  }

  /** Remembers how the hand moves, so letting go mid-swing throws the sword. */
  function followHand(seconds) {
    sword.getWorldPosition(position);
    sword.getWorldQuaternion(turn);
    const blend = Math.min(seconds * 20, 1);
    speed.lerp(side.subVectors(position, lastPosition).divideScalar(seconds), blend);

    change.copy(turn).multiply(lastTurn.invert());
    if (change.w < 0) change.set(-change.x, -change.y, -change.z, -change.w);
    spin.lerp(side.set(change.x, change.y, change.z).multiplyScalar(2 / seconds), blend);

    lastPosition.copy(position);
    lastTurn.copy(turn);
  }

  function fall(seconds) {
    speed.y -= GRAVITY * seconds;
    sword.position.addScaledVector(speed, seconds);
    const angle = spin.length() * seconds;
    if (angle > 0) sword.quaternion.premultiply(change.setFromAxisAngle(up.copy(spin).normalize(), angle)).normalize();

    const edge = floorSize / 2;
    const overFloor = Math.abs(sword.position.x) < edge && Math.abs(sword.position.z) < edge;
    if (!overFloor || sword.position.y < -1) {
      if (sword.position.y < -20) putBack(); // it fell off the baseplate
      return;
    }

    blade.set(0, 1, 0).applyQuaternion(sword.quaternion);
    const lowest = sword.position.y + Math.min(blade.y * POMMEL_END, blade.y * TIP_END);
    if (lowest > LYING_HEIGHT) return;

    // It touched the floor: stop sinking, slow down, and tip over until it lies flat.
    sword.position.y += LYING_HEIGHT - lowest;
    speed.y = speed.y < -1.5 ? speed.y * -0.25 : 0;
    const grip = Math.max(1 - seconds * 6, 0);
    speed.x *= grip;
    speed.z *= grip;
    spin.multiplyScalar(grip);

    const flatSide = side.set(0, 0, 1).applyQuaternion(sword.quaternion);
    up.set(0, flatSide.y < 0 ? -1 : 1, 0); // lie on whichever flat side is lower
    blade.y = 0;
    if (blade.lengthSq() < 0.001) blade.set(1, 0, 0);
    blade.normalize();
    side.crossVectors(blade, up);
    turn.setFromRotationMatrix(basis.makeBasis(side, blade, up));
    sword.quaternion.slerp(turn, Math.min(seconds * 8, 1));

    if (speed.length() < 0.05 && sword.quaternion.angleTo(turn) < 0.01) {
      sword.quaternion.copy(turn);
      sword.position.y = LYING_HEIGHT;
      falling = false;
    }
  }

  // Where the blade is and was, so the game can tell what a swing passed through.
  const path = { from: new THREE.Vector3(), to: new THREE.Vector3(), oldFrom: new THREE.Vector3(), oldTo: new THREE.Vector3(), speedAt };
  const localFrom = new THREE.Vector3(), localTo = new THREE.Vector3(), oldLocalFrom = new THREE.Vector3(), oldLocalTo = new THREE.Vector3();
  const speedFrom = new THREE.Vector3(), speedTo = new THREE.Vector3();
  let tracked = false;

  /** How fast the blade moves at a point on it. Only swinging counts: running or turning with it doesn't. */
  function speedAt(point, target) {
    const along = point.distanceTo(path.from) / (TIP_END - BLADE_START);
    return target.lerpVectors(speedFrom, speedTo, THREE.MathUtils.clamp(along, 0, 1));
  }

  function followBlade(seconds) {
    path.oldFrom.copy(path.from);
    path.oldTo.copy(path.to);
    oldLocalFrom.copy(localFrom);
    oldLocalTo.copy(localTo);
    sword.updateWorldMatrix(true, false);
    path.from.set(0, BLADE_START, 0).applyMatrix4(sword.matrixWorld);
    path.to.set(0, TIP_END, 0).applyMatrix4(sword.matrixWorld);
    localFrom.copy(path.from);
    localTo.copy(path.to);
    if (holder) {
      player.worldToLocal(localFrom);
      player.worldToLocal(localTo);
    }
    if (!tracked) {
      tracked = true;
      path.oldFrom.copy(path.from);
      path.oldTo.copy(path.to);
      speedFrom.set(0, 0, 0);
      speedTo.set(0, 0, 0);
      return;
    }
    const blend = Math.min(seconds * 40, 1);
    side.subVectors(localFrom, oldLocalFrom).divideScalar(seconds);
    up.subVectors(localTo, oldLocalTo).divideScalar(seconds);
    if (holder) {
      player.getWorldQuaternion(change);
      side.applyQuaternion(change);
      up.applyQuaternion(change);
    }
    speedFrom.lerp(side, blend);
    speedTo.lerp(up, blend);
  }

  function update(seconds) {
    if (seconds <= 0) return;
    if (holder) followHand(seconds);
    else if (falling) fall(seconds);
    followBlade(seconds);
  }

  return {
    object: sword, grab, letGo, update, blade: path, blood: bloodOnBlade.level,
    get holder() { return holder; },
    get moving() { return !!holder || falling; },
  };
}
