import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeCoat } from './blood.js?v=9';

// The weapons, and how you pick them up, drop them and throw them. Everything is in metres.
const REACH = 0.2;             // how close your hand must be to any part of it
const GRAB_TIME = 0.09;        // seconds it takes to settle in your hand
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
const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const turned = (q, angle) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle).multiply(q);

/*
 * handle: height of the middle of the handle in the model      length: of the whole thing
 * hurts:  the part that hurts, from one point to another       safe: where the handle ends
 * thick:  how high it lies on the floor                        damage: compared to the sword
 * slice:  how well it cuts body parts off (1 is the sword)     wait: seconds before it can hurt again
 * twoHands: whether you can hold it with both hands at once
 */
const KINDS = {
  sword: { file: 'sword', handle: 0.139, length: 1.05, safe: 0.25, hurts: [[0, 0.25], [0, 1.05]], thick: 0.022, bladeWide: 0.024, damage: 1, slice: 1, wait: 0.28, twoHands: true },
  dagger: { file: 'dagger', handle: 0.079, length: 0.36, safe: 0.145, hurts: [[0, 0.145], [0, 0.36]], thick: 0.015, bladeWide: 0.0155, damage: 0.72, slice: 0.45, wait: 0.3 },
  hammer: { file: 'hammer', handle: 0.10, length: 0.412, safe: 0.34, hurts: [[-0.085, 0.385], [0.084, 0.392]], thick: 0.019, damage: 1, slice: 0, blunt: true, fat: 0.02, wait: 0.34, twoHands: true },
  dusters: { file: 'dusters', half: 0.055, thick: 0.007, damage: 1, wait: 0.2 },
};

const SPOTS = [
  { kind: 'sword', at: [0.62, null, -1.15], turn: turned(TIP_DOWN, 0.15), stuck: 0.12, on: 0 },
  { kind: 'dagger', at: [0.22, null, -1.14], turn: turned(TIP_DOWN, -0.3), stuck: 0.025, on: TABLE.height },
  { kind: 'dusters', at: [-0.05, TABLE.height + 0.008, -1.08], turn: turned(FLAT, 1.35) },
  { kind: 'dusters', at: [-0.26, TABLE.height + 0.008, -1.09], turn: turned(FLAT, 1.8) },
  { kind: 'hammer', at: [-0.05, TABLE.height + 0.02, -1.28], turn: turned(FLAT, 1.42) },
];

export function makeWeapons(scene, player, floorSize) {
  const loader = new GLTFLoader();
  loader.load('./models/table.glb', ({ scene: table }) => {
    table.position.set(TABLE.x, 0, TABLE.z);
    table.traverse((part) => { part.castShadow = part.receiveShadow = true; });
    scene.add(table);
  });
  const models = {};
  const load = (file) => (models[file] ??= loader.loadAsync(`./models/${file}.glb`));
  const weapons = SPOTS.map((spot) => makeWeapon(spot, load, scene, player, floorSize));

  return {
    all: weapons,
    /** The nearest weapon a hand can reach, or null. You can take it anywhere: the handle, the blade or the head. */
    near(hand) {
      if (hand.userData.weapon) return null;
      let best = null;
      for (const weapon of weapons) {
        const gap = weapon.distanceTo(hand);
        if (gap < REACH && (!best || gap < best.gap)) best = { gap, weapon, take: () => weapon.hold(hand) };
      }
      return best;
    },
    letGo(hand) { hand.userData.weapon?.letGo(hand); },
    update(seconds, headAt) { for (const weapon of weapons) weapon.update(seconds, headAt); },
    /** Weapons that are left in somebody move along with him. */
    settle() { for (const weapon of weapons) weapon.settle(); },
  };
}

function makeWeapon(spot, load, scene, player, floorSize) {
  const kind = KINDS[spot.kind];
  const isLong = !!kind.length;
  const low = isLong ? -kind.handle : -kind.half;                // its two ends, measured from where you hold it
  const high = isLong ? kind.length - kind.handle : kind.half;
  const coat = makeCoat(isLong
    ? `(p.y - ${kind.safe.toFixed(3)}) / ${(kind.length - kind.safe).toFixed(3)}`
    : '(0.045 - p.y) / 0.075');

  const thing = new THREE.Group();   // its origin is where you hold it, and it points along +Y
  const model = new THREE.Group();
  thing.add(model);
  scene.add(thing);
  if (isLong) model.position.y = -kind.handle;
  else model.quaternion.copy(WORN);
  load(kind.file).then(({ scene: loaded }) => {
    const copy = loaded.clone();
    copy.traverse((part) => {
      if (!part.isMesh) return;
      part.material = part.material.clone();
      part.castShadow = part.receiveShadow = true;
      if (/Steel|Edge|Brass/.test(part.material.name)) coat.paintOn(part.material);
    });
    model.add(copy);
  });

  const hands = [];                 // who holds it: { hand, at (how far along it), up (1: it points out past your thumb) }
  let settling = 1;                 // from 0 to 1 while it settles in your hand
  const grabPosition = new THREE.Vector3(), grabTurn = new THREE.Quaternion(), wantedPosition = new THREE.Vector3(), wantedTurn = new THREE.Quaternion();
  let falling = false;
  let lodged = null;                // where it sits, seen from the bone it is stuck in
  let untouched = 0;
  const speed = new THREE.Vector3();
  const spin = new THREE.Vector3();

  const lastPosition = new THREE.Vector3(), lastTurn = new THREE.Quaternion();
  const position = new THREE.Vector3(), turn = new THREE.Quaternion(), change = new THREE.Quaternion();
  const long = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const line = new THREE.Line3();

  function putBack() {
    weapon?.stuck?.free();
    lodged = null;
    falling = false;
    untouched = 0;
    speed.set(0, 0, 0);
    spin.set(0, 0, 0);
    thing.quaternion.copy(spot.turn);
    thing.position.set(spot.at[0], spot.at[1] ?? spot.on + high - spot.stuck, spot.at[2]);
  }

  function distanceTo(hand) {
    thing.updateWorldMatrix(true, false);
    hand.getWorldPosition(position);
    let nearest = Infinity;
    const measure = (x1, y1, x2, y2) => {
      line.start.set(x1, y1, 0);
      line.end.set(x2, y2, 0);
      line.applyMatrix4(thing.matrixWorld);
      nearest = Math.min(nearest, line.closestPointToPoint(position, true, side).distanceTo(position));
    };
    measure(0, low, 0, high);
    if (kind.blunt) measure(...hurts[0], ...hurts[1]);
    return nearest;
  }

  /** How far along the weapon a hand is. */
  function placeOf(hand) {
    thing.updateWorldMatrix(true, false);
    return THREE.MathUtils.clamp(thing.worldToLocal(hand.getWorldPosition(position)).y, low + 0.025, high - 0.03);
  }

  function hold(hand) {
    if (!isLong || !kind.twoHands) for (const one of [...hands]) release(one.hand); // you take it over from your other hand
    let at = isLong ? placeOf(hand) : 0;
    if (hands.length) { // the second hand
      const first = hands[0].at;
      if (Math.abs(at - first) < 0.09) at = first + 0.09 < high - 0.03 ? first + 0.09 : first - 0.09;
      hands.push({ hand, at, up: 1 });
      hand.userData.weapon = weapon;
      return;
    }
    falling = false;
    settling = 0;
    hand.userData.weapon = weapon;
    hand.attach(thing);
    // By the handle it always points out of your fist. Anywhere else you hold it the way you grabbed it.
    long.set(0, 1, 0).applyQuaternion(thing.quaternion);
    const up = at < kind.safe - (kind.handle ?? 0) || long.z < 0 ? 1 : -1;
    hands.push({ hand, at, up });
    model.scale.x = !isLong && hand.userData.side === 'right' ? -1 : 1; // the dusters fit both hands
    restart();
  }

  function restart() {
    grabPosition.copy(thing.position);
    grabTurn.copy(thing.quaternion);
    speed.set(0, 0, 0);
    spin.set(0, 0, 0);
    path.restart();
    thing.getWorldPosition(lastPosition);
    thing.getWorldQuaternion(lastTurn);
  }

  /** Takes one hand off it. The other one keeps holding it, or it falls. */
  function release(hand) {
    const i = hands.findIndex((one) => one.hand === hand);
    if (i < 0) return;
    hands.splice(i, 1);
    hand.userData.weapon = null;
    if (hands.length) {
      const [last] = hands;
      last.hand.attach(thing);
      long.set(0, 1, 0).applyQuaternion(thing.quaternion);
      last.up = long.z < 0 ? 1 : -1;
      settling = 0;
      restart();
      return;
    }
    scene.attach(thing);
    path.restart();
    falling = true;
    untouched = 0;
  }

  function letGo(hand) {
    if (hand) release(hand);
    else for (const one of [...hands]) release(one.hand);
  }

  /** Keeps it in your hand at the place where you grabbed it. With two hands it points from one to the other. */
  function stayInHand(seconds) {
    const [first, second] = hands;
    if (!isLong) wantedTurn.copy(WORN).invert();
    else {
      wantedTurn.copy(POINTING);
      if (first.up < 0) wantedTurn.multiply(FLIP);
      if (second) {
        // where the other hand is, seen from this one
        first.hand.worldToLocal(second.hand.getWorldPosition(position));
        const apart = position.length();
        const way = Math.sign(second.at - first.at) || 1;
        const slide = first.at + way * THREE.MathUtils.clamp(apart, 0.07, 9);
        second.at = THREE.MathUtils.clamp(slide, low + 0.02, high - 0.02); // your hand can slide along it
        if (Math.abs(slide - second.at) > 0.22) release(second.hand);       // and slides off the end
        else {
          long.set(0, 1, 0).applyQuaternion(wantedTurn);
          wantedTurn.premultiply(change.setFromUnitVectors(long, position.multiplyScalar(way / Math.max(apart, 0.001))));
        }
      }
    }
    wantedPosition.set(0, -first.at, 0).applyQuaternion(wantedTurn);
    settling = Math.min(settling + seconds / GRAB_TIME, 1);
    const ease = settling * settling * (3 - 2 * settling);
    if (second && settling === 1) {
      thing.quaternion.slerp(wantedTurn, 1 - Math.exp(-seconds * 45));
      thing.position.set(0, -first.at, 0).applyQuaternion(thing.quaternion);
    } else {
      thing.quaternion.slerpQuaternions(grabTurn, wantedTurn, ease);
      thing.position.lerpVectors(grabPosition, wantedPosition, ease);
    }
  }

  /** Remembers how the hand moves, so letting go mid-swing throws the weapon. */
  function followHand(seconds) {
    thing.getWorldPosition(position);
    thing.getWorldQuaternion(turn);
    if (settling < 1) { // it is still moving into your hand, that's no throw
      lastPosition.copy(position);
      lastTurn.copy(turn);
      return;
    }
    const blend = Math.min(seconds * 20, 1);
    speed.lerp(side.subVectors(position, lastPosition).divideScalar(seconds), blend);
    change.copy(turn).multiply(lastTurn.invert());
    if (change.w < 0) change.set(-change.x, -change.y, -change.z, -change.w);
    spin.lerp(side.set(change.x, change.y, change.z).multiplyScalar(2 / seconds), blend);
    lastPosition.copy(position);
    lastTurn.copy(turn);
  }

  function settle() {
    if (!lodged || !weapon.stuck || hands.length) return;
    basis.multiplyMatrices(weapon.stuck.bone.matrixWorld, lodged).decompose(thing.position, thing.quaternion, side);
    thing.updateMatrixWorld(true);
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

  const hurts = (kind.hurts ?? []).map(([x, y]) => [x, y - kind.handle]);
  const path = isLong
    ? makePath(thing, player, new THREE.Vector3(...hurts[0], 0), new THREE.Vector3(...hurts[1], 0))
    : { restart() {}, follow() {} };
  let weapon = null;
  putBack();

  weapon = {
    kind: spot.kind, damage: kind.damage, slice: kind.slice, blunt: !!kind.blunt, thick: kind.fat ?? 0, wait: kind.wait, isLong, object: thing, coat, path, hands,
    bladeWide: kind.bladeWide,
    stuck: null,  // what it is stuck in
    cooling: 0,   // seconds until it can hurt again
    dripping: 0,  // seconds it still drips
    distanceTo, hold, letGo, putBack,
    /** Throws it with a speed. */
    throwAt(way) { letGo(); speed.copy(way); spin.set(0, 0, 0); falling = true; path.restart(); },
    get dangerous() { return isLong && !weapon.stuck && (hands.length > 0 || falling); },
    settle,
    update(seconds, headAt) {
      if (seconds <= 0) return;
      weapon.cooling -= seconds;
      if (weapon.stuck && !hands.length) { // you left it in him
        if (!lodged) {
          thing.updateMatrixWorld(true);
          lodged = weapon.stuck.bone.matrixWorld.clone().invert().multiply(thing.matrixWorld);
          weapon.stuck.leave(true);
          falling = false;
        }
        settle();
        untouched = 0;
      } else if (lodged) {
        lodged = null;
        if (weapon.stuck) weapon.stuck.leave(false);
        else if (!hands.length) { falling = true; speed.set(0, 0, 0); spin.set(0, 0, 0); }
      }
      if (hands.length) {
        stayInHand(seconds);
        followHand(seconds);
      } else if (lodged) settle();
      else if (falling) {
        const steps = Math.ceil(seconds * 60); // small steps, so it can't fall through the table
        for (let i = 0; i < steps && falling; i++) fall(seconds / steps);
      }
      else if (thing.position.distanceTo(headAt) > LOST_DISTANCE && !thing.quaternion.equals(spot.turn)) {
        untouched += seconds;
        if (untouched > LOST_AFTER) putBack();
      }
      path.follow(seconds, hands.length > 0);
    },
  };
  return weapon;
}

/**
 * Follows two points of a moving thing, so the game can tell what a swing passed through and how fast it was.
 * Only swinging counts: running or turning around with it doesn't.
 */
export function makePath(object, player, first, second) {
  const path = { from: new THREE.Vector3(), to: new THREE.Vector3(), oldFrom: new THREE.Vector3(), oldTo: new THREE.Vector3(), edge: new THREE.Vector3(), restart, follow, speedAt };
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
    path.edge.setFromMatrixColumn(object.matrixWorld, 0).normalize().add(path.from); // which way the flat of the blade lies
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
