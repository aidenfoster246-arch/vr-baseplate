import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeCoat } from './blood.js?v=6';

// The weapons, and how you pick them up, drop them and throw them. Everything is in metres.
const REACH = 0.22;            // how close your hand must be
const GRAVITY = 9.8;
const LOST_AFTER = 12;         // seconds: a weapon you left far behind goes back to where it started
const LOST_DISTANCE = 4;

// The table with weapons on it. You and the enemies can't walk through it.
export const TABLE = { x: -0.1, z: -1.2, width: 0.95, depth: 0.48, height: 0.861 };

// A held blade points out past your thumb, with its edge facing forward.
const POINTING = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
// The knuckle dusters are modelled in your hand. This turns them so their long side is Y and their flat side Z, like the blades.
const WORN = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));

const TIP_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const turned = (q, angle) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle).multiply(q);

/*
 * handle: height of the middle of the handle in the model      length: of the whole thing
 * blade: where the sharp part starts                           thick: how high it lies on the floor
 * damage: compared to the sword                                wait: seconds before it can cut again
 */
const KINDS = {
  sword: { file: 'sword', blade: 0.25, handle: 0.139, length: 1.05, thick: 0.022, damage: 1, wait: 0.28 },
  dagger: { file: 'dagger', blade: 0.145, handle: 0.079, length: 0.36, thick: 0.015, damage: 0.72, wait: 0.17 },
  dusters: { file: 'dusters', half: 0.055, thick: 0.006, damage: 1, wait: 0.2 },
};

const SPOTS = [
  { kind: 'sword', at: [0.62, null, -1.15], turn: turned(TIP_DOWN, 0.15), stuck: 0.12, on: 0 },
  { kind: 'dagger', at: [0.18, null, -1.14], turn: turned(TIP_DOWN, -0.3), stuck: 0.025, on: TABLE.height },
  { kind: 'dusters', at: [-0.12, TABLE.height + 0.007, -1.10], turn: turned(FLAT, 1.35) },
  { kind: 'dusters', at: [-0.34, TABLE.height + 0.007, -1.12], turn: turned(FLAT, 1.8) },
];

export function makeWeapons(scene, player, floorSize, reflections) {
  const loader = new GLTFLoader();
  loader.load('./models/table.glb', ({ scene: table }) => {
    table.position.set(TABLE.x, 0, TABLE.z);
    scene.add(table);
  });
  const models = {};
  const load = (file) => (models[file] ??= loader.loadAsync(`./models/${file}.glb`));
  const weapons = SPOTS.map((spot) => makeWeapon(spot, load, scene, player, floorSize, reflections));

  return {
    all: weapons,
    /** Picks up the nearest weapon in reach. Returns it, or null. */
    grab(hand) {
      if (hand.userData.weapon) return null;
      let best = null;
      let nearest = REACH;
      for (const weapon of weapons) {
        const distance = weapon.distanceTo(hand);
        if (distance < nearest) {
          nearest = distance;
          best = weapon;
        }
      }
      best?.hold(hand);
      return best;
    },
    letGo(hand) { hand.userData.weapon?.letGo(); },
    update(seconds, headAt) { for (const weapon of weapons) weapon.update(seconds, headAt); },
  };
}

function makeWeapon(spot, load, scene, player, floorSize, reflections) {
  const kind = KINDS[spot.kind];
  const isBlade = !!kind.blade;
  const low = isBlade ? -kind.handle : -kind.half;                // its two ends, measured from where you hold it
  const high = isBlade ? kind.length - kind.handle : kind.half;
  const inHand = isBlade ? POINTING : WORN.clone().invert();
  const coat = makeCoat(isBlade
    ? `(p.y - ${kind.blade.toFixed(3)}) / ${(kind.length - kind.blade).toFixed(3)}`
    : '(0.045 - p.y) / 0.075');

  const thing = new THREE.Group();   // its origin is where you hold it, and it points along +Y
  const model = new THREE.Group();
  thing.add(model);
  scene.add(thing);
  if (isBlade) model.position.y = -kind.handle;
  else model.quaternion.copy(WORN);
  load(kind.file).then(({ scene: loaded }) => {
    const copy = loaded.clone();
    copy.traverse((part) => {
      if (!part.isMesh) return;
      part.material = part.material.clone();
      part.material.envMap = reflections;
      if (/Steel|Edge|Brass/.test(part.material.name)) coat.paintOn(part.material);
    });
    model.add(copy);
  });

  let holder = null;
  let falling = false;
  let untouched = 0;
  const speed = new THREE.Vector3();
  const spin = new THREE.Vector3();

  const lastPosition = new THREE.Vector3(), lastTurn = new THREE.Quaternion();
  const position = new THREE.Vector3(), turn = new THREE.Quaternion(), change = new THREE.Quaternion();
  const long = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const line = new THREE.Line3();

  function putBack() {
    falling = false;
    untouched = 0;
    speed.set(0, 0, 0);
    spin.set(0, 0, 0);
    thing.quaternion.copy(spot.turn);
    thing.position.set(spot.at[0], spot.at[1] ?? spot.on + high - spot.stuck, spot.at[2]);
  }
  putBack();

  function distanceTo(hand) {
    line.start.set(0, low, 0);
    line.end.set(0, high, 0);
    thing.updateWorldMatrix(true, false);
    line.applyMatrix4(thing.matrixWorld);
    hand.getWorldPosition(position);
    return line.closestPointToPoint(position, true, side).distanceTo(position);
  }

  function hold(hand) {
    if (holder) holder.userData.weapon = null; // you can take it out of your other hand
    holder = hand;
    hand.userData.weapon = weapon;
    falling = false;
    hand.add(thing);
    thing.position.set(0, 0, 0);
    thing.quaternion.copy(inHand);
    model.scale.x = !isBlade && hand.userData.side === 'right' ? -1 : 1; // the dusters fit both hands
    speed.set(0, 0, 0);
    spin.set(0, 0, 0);
    path.restart();
    thing.getWorldPosition(lastPosition);
    thing.getWorldQuaternion(lastTurn);
  }

  function letGo() {
    if (!holder) return;
    holder.userData.weapon = null;
    holder = null;
    scene.attach(thing);
    path.restart();
    falling = true;
    untouched = 0;
  }

  /** Remembers how the hand moves, so letting go mid-swing throws the weapon. */
  function followHand(seconds) {
    thing.getWorldPosition(position);
    thing.getWorldQuaternion(turn);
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
    thing.position.addScaledVector(speed, seconds);
    const angle = spin.length() * seconds;
    if (angle > 0) thing.quaternion.premultiply(change.setFromAxisAngle(up.copy(spin).normalize(), angle)).normalize();

    const edge = floorSize / 2;
    const overFloor = Math.abs(thing.position.x) < edge && Math.abs(thing.position.z) < edge;
    if (!overFloor || thing.position.y < -1) {
      if (thing.position.y < -20) putBack(); // it fell off the baseplate
      return;
    }
    // It can land on the table too.
    const overTable = Math.abs(thing.position.x - TABLE.x) < TABLE.width / 2 && Math.abs(thing.position.z - TABLE.z) < TABLE.depth / 2;
    const floor = (overTable && thing.position.y > TABLE.height - 0.08 ? TABLE.height : 0) + kind.thick;

    long.set(0, 1, 0).applyQuaternion(thing.quaternion);
    const lowest = thing.position.y + Math.min(long.y * low, long.y * high);
    if (lowest > floor) return;

    // It touched something: stop sinking, slow down, and tip over until it lies flat.
    thing.position.y += floor - lowest;
    speed.y = speed.y < -1.5 ? speed.y * -0.25 : 0;
    const drag = Math.max(1 - seconds * 6, 0);
    speed.x *= drag;
    speed.z *= drag;
    spin.multiplyScalar(drag);

    const flatSide = side.set(0, 0, 1).applyQuaternion(thing.quaternion);
    up.set(0, flatSide.y < 0 ? -1 : 1, 0); // lie on whichever flat side is lower
    long.y = 0;
    if (long.lengthSq() < 0.001) long.set(1, 0, 0);
    long.normalize();
    side.crossVectors(long, up);
    turn.setFromRotationMatrix(basis.makeBasis(side, long, up));
    thing.quaternion.slerp(turn, Math.min(seconds * 8, 1));

    if (speed.length() < 0.05 && thing.quaternion.angleTo(turn) < 0.01) {
      thing.quaternion.copy(turn);
      thing.position.y = floor;
      falling = false;
    }
  }

  const path = isBlade
    ? makePath(thing, player, new THREE.Vector3(0, kind.blade - kind.handle, 0), new THREE.Vector3(0, high, 0))
    : { restart() {}, follow() {} };

  const weapon = {
    kind: spot.kind, damage: kind.damage, wait: kind.wait, isBlade, object: thing, coat, path,
    cooling: 0,   // seconds until it can hurt again
    dripping: 0,  // seconds it still drips
    distanceTo, hold, letGo, putBack,
    get holder() { return holder; },
    get dangerous() { return isBlade && (!!holder || falling); },
    update(seconds, headAt) {
      if (seconds <= 0) return;
      weapon.cooling -= seconds;
      if (holder) followHand(seconds);
      else if (falling) fall(seconds);
      else if (thing.position.distanceTo(headAt) > LOST_DISTANCE && !thing.quaternion.equals(spot.turn)) {
        untouched += seconds;
        if (untouched > LOST_AFTER) putBack();
      }
      path.follow(seconds, !!holder);
    },
  };
  return weapon;
}

/**
 * Follows two points of a moving thing, so the game can tell what a swing passed through and how fast it was.
 * Only swinging counts: running or turning around with it doesn't.
 */
export function makePath(object, player, first, second) {
  const path = { from: new THREE.Vector3(), to: new THREE.Vector3(), oldFrom: new THREE.Vector3(), oldTo: new THREE.Vector3(), restart, follow, speedAt };
  const reach = Math.max(first.distanceTo(second), 0.001);
  const near = [new THREE.Vector3(), new THREE.Vector3()], before = [new THREE.Vector3(), new THREE.Vector3()], speeds = [new THREE.Vector3(), new THREE.Vector3()];
  const step = new THREE.Vector3(), way = new THREE.Quaternion();
  let started = false;

  function restart() { started = false; }

  function speedAt(point, target) {
    return target.lerpVectors(speeds[0], speeds[1], THREE.MathUtils.clamp(point.distanceTo(path.from) / reach, 0, 1));
  }

  function follow(seconds, held) {
    path.oldFrom.copy(path.from);
    path.oldTo.copy(path.to);
    object.updateWorldMatrix(true, false);
    path.from.copy(first).applyMatrix4(object.matrixWorld);
    path.to.copy(second).applyMatrix4(object.matrixWorld);
    if (held) player.getWorldQuaternion(way);
    [path.from, path.to].forEach((point, i) => {
      before[i].copy(near[i]);
      near[i].copy(point);
      if (held) player.worldToLocal(near[i]);
      if (!started) return speeds[i].set(0, 0, 0);
      step.subVectors(near[i], before[i]).divideScalar(seconds);
      if (held) step.applyQuaternion(way);
      return speeds[i].lerp(step, Math.min(seconds * 40, 1));
    });
    if (!started) {
      started = true;
      path.oldFrom.copy(path.from);
      path.oldTo.copy(path.to);
    }
  }

  return path;
}

/** Moves `position` out of the table if `at` is inside it. Returns whether it did. */
export function keepOffTable(at, position, gap) {
  const x = at.x - TABLE.x;
  const z = at.z - TABLE.z;
  const overX = TABLE.width / 2 + gap - Math.abs(x);
  const overZ = TABLE.depth / 2 + gap - Math.abs(z);
  if (overX <= 0 || overZ <= 0) return false;
  if (overX < overZ) position.x += Math.sign(x || 1) * overX;
  else position.z += Math.sign(z || 1) * overZ;
  return true;
}

/** Whether the straight way from `a` to `b` goes through the table, made bigger by `gap`. */
function tableBlocks(a, b, gap) {
  let enter = 0;
  let leave = 1;
  for (const [axis, middle, half] of [['x', TABLE.x, TABLE.width / 2 + gap], ['z', TABLE.z, TABLE.depth / 2 + gap]]) {
    const start = a[axis] - middle;
    const way = b[axis] - a[axis];
    if (Math.abs(way) < 1e-6) {
      if (Math.abs(start) >= half) return false;
      continue;
    }
    const one = (-half - start) / way;
    const two = (half - start) / way;
    enter = Math.max(enter, Math.min(one, two));
    leave = Math.min(leave, Math.max(one, two));
  }
  return enter < leave;
}

/** Where to walk next to get from `from` to `to`: straight there, or first to a corner of the table. Fills `target`. */
export function aroundTable(from, to, target) {
  target.copy(to);
  if (!tableBlocks(from, to, 0.3)) return target;
  let shortest = Infinity;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const corner = { x: TABLE.x + sx * (TABLE.width / 2 + 0.5), z: TABLE.z + sz * (TABLE.depth / 2 + 0.5) };
      const here = Math.hypot(corner.x - from.x, corner.z - from.z);
      if (here < 0.15 || tableBlocks(from, corner, 0.2)) continue; // he is there already, or can't reach it straight
      const total = here + Math.hypot(to.x - corner.x, to.z - corner.z) + (tableBlocks(corner, to, 0.3) ? 1 : 0);
      if (total < shortest) {
        shortest = total;
        target.x = corner.x;
        target.z = corner.z;
      }
    }
  }
  return target;
}
