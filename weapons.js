import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeCoat } from './blood.js?v=14';
import { Rope } from './rope.js?v=14';

// The weapons, and how you pick them up, drop them and throw them. Everything is in metres.
const REACH = 0.2;             // how close your hand must be to any part of it
const GRAB_TIME = 0.09;        // seconds it takes to settle in your hand
const GRAVITY = 9.8;
const REAL_HAND = 1.3;         // the headset sees a quick real hand slower than it is, so its swings count a bit more
const APPEARS_IN = 0.2;        // seconds it takes a weapon to appear or disappear

// The table. You can put your weapon on it. You and the enemies can't walk through it.
export const TABLE = { x: -0.1, z: -1.2, width: 0.95, depth: 0.48, height: 0.861 };

// A held blade points out past your thumb, with its edge facing forward.
const POINTING = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
const DOWN = new THREE.Vector3(0, -1, 0);
const QUARTER = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);

/*
 * name, note: what the watch says about it
 * mass:   how heavy it is, in kilograms: a heavy weapon follows your hand slowly, hangs down, and hits harder
 * middle: height of the point where it balances                handle: height of the middle of the handle
 * length: of the whole thing                                   safe: where the handle ends
 * hurts:  the part that cuts or smashes, from one point to another
 * tip:    the part you can push into somebody: from where to where, `deepest` is how far it can go in
 * wound, wide: which kind of stab wound it makes, and half of how wide that is
 * lies:   how high it lies on the floor                        damage: compared to a normal sword
 * slice:  how well it cuts body parts off (1 is a sword)       wait: seconds before it can hurt again
 * blunt:  it smashes instead of cuts                           spiky: and it has spikes
 * flat:   it cuts with its side and smacks with its flat       fat: how thick the part that hurts is
 * twoHands: you can hold it with both hands at once            other: where your second hand goes, if that is always the same place
 * shift:  moves the model sideways, so the handle is in your hand
 * chain:  what hangs on it: how many links, how far apart      saw: it cuts by itself while you pull the trigger
 */
export const KINDS = {
  longsword: { name: 'Long sword', note: 'cuts and stabs', mass: 1.6, middle: 0.47, handle: 0.205, length: 1.492, safe: 0.36, hurts: [[0, 0.37], [0, 1.492]], tip: [[0, 0.37], [0, 1.492]], deepest: 1, wound: 'slit', lies: 0.045, wide: 0.013, damage: 1.1, slice: 0.95, wait: 0.3, twoHands: true },
  katana: { name: 'Katana', note: 'very sharp', mass: 1.1, middle: 0.44, handle: 0.166, length: 1.0, safe: 0.315, hurts: [[-0.008, 0.325], [-0.092, 1.0]], tip: [[-0.008, 0.325], [-0.092, 1.0]], deepest: 0.7, wound: 'knife', lies: 0.03, wide: 0.015, damage: 1.1, slice: 1.3, wait: 0.26, twoHands: true },
  saber: { name: 'Saber', note: 'cuts deep', mass: 1.0, middle: 0.36, handle: 0.102, length: 0.937, safe: 0.205, hurts: [[0, 0.22], [0.045, 0.935]], tip: [[0, 0.22], [0.045, 0.935]], deepest: 0.7, wound: 'knife', lies: 0.013, wide: 0.021, damage: 1, slice: 1.1, wait: 0.26, twoHands: true },
  machete: { name: 'Machete', note: 'quick cuts', mass: 0.6, middle: 0.34, handle: 0.12, length: 0.755, safe: 0.25, hurts: [[0.012, 0.26], [-0.012, 0.755]], tip: [[0.012, 0.26], [-0.012, 0.755]], deepest: 0.5, wound: 'knife', lies: 0.022, wide: 0.022, damage: 0.9, slice: 1, wait: 0.22 },
  dagger: { name: 'Dagger', note: 'stab it or throw it', mass: 0.35, middle: 0.13, handle: 0.065, length: 0.346, safe: 0.125, hurts: [[0, 0.135], [0, 0.346]], tip: [[0, 0.135], [0, 0.346]], deepest: 0.22, wound: 'slit', lies: 0.013, wide: 0.014, damage: 0.72, slice: 0.45, wait: 0.26 },
  mace: { name: 'Mace', note: 'smashes', mass: 1.7, middle: 0.44, handle: 0.12, length: 0.63, safe: 0.44, hurts: [[0.008, 0.47], [0.011, 0.615]], tip: [[0, 0.3], [0.011, 0.63]], deepest: 0.13, wound: 'spike', wide: 0.020, lies: 0.045, fat: 0.04, damage: 1, slice: 0, wait: 0.32, blunt: true, twoHands: true },
  warhammer: { name: 'War hammer', note: 'smashes hard', mass: 2.1, middle: 0.52, handle: 0.115, length: 0.711, safe: 0.56, hurts: [[-0.06, 0.61], [0.07, 0.61]], tip: [[0, 0.3], [0.004, 0.711]], deepest: 0.10, wound: 'spike', wide: 0.013, lies: 0.018, fat: 0.02, damage: 1.15, slice: 0, wait: 0.34, blunt: true, twoHands: true },
  battleaxe: { name: 'Battle axe', note: 'chops parts off', mass: 1.9, middle: 0.46, handle: 0.115, length: 0.632, safe: 0.47, hurts: [[0.112, 0.50], [0.122, 0.632]], tip: [[0.03, 0.3], [0.085, 0.632]], deepest: 0.10, wound: 'cut', wide: 0.035, lies: 0.026, damage: 1.25, slice: 1.5, wait: 0.36, twoHands: true },
  axe: { name: 'Axe', note: 'chops deep', mass: 1.8, middle: 0.50, handle: 0.121, length: 0.688, safe: 0.53, hurts: [[0.24, 0.55], [0.245, 0.685]], tip: [[0, 0.3], [0.085, 0.687]], deepest: 0.10, wound: 'cut', wide: 0.032, lies: 0.026, damage: 1.2, slice: 1.35, wait: 0.34, twoHands: true },
  hatchet: { name: 'Hatchet', note: 'quick chops', mass: 0.6, middle: 0.20, handle: 0.062, length: 0.292, safe: 0.195, hurts: [[0.066, 0.212], [0.07, 0.285]], tip: [[0, 0.12], [0.045, 0.292]], deepest: 0.08, wound: 'cut', wide: 0.026, lies: 0.013, damage: 0.9, slice: 0.95, wait: 0.22 },
  sledgehammer: { name: 'Sledgehammer', note: 'knocks them down', mass: 5.5, middle: 0.86, handle: 0.16, length: 1.006, safe: 0.90, hurts: [[-0.09, 0.96], [0.09, 0.96]], tip: [[0, 0.5], [0, 1.006]], deepest: 0.09, wound: 'blunt', wide: 0.050, lies: 0.045, fat: 0.036, damage: 1.45, slice: 0, wait: 0.44, blunt: true, twoHands: true },
  crowbar: { name: 'Crowbar', note: 'quick hits', mass: 2.0, middle: 0.31, handle: 0.14, length: 0.556, safe: 0.3, hurts: [[0, 0.33], [0.085, 0.55]], tip: [[0, 0.25], [0.06, 0.555]], deepest: 0.16, wound: 'spike', wide: 0.014, lies: 0.02, fat: 0.013, damage: 0.85, slice: 0, wait: 0.24, blunt: true, twoHands: true },
  bat: { name: 'Baseball bat', note: 'quick and strong', mass: 1.0, middle: 0.60, handle: 0.125, length: 0.913, safe: 0.45, hurts: [[0, 0.48], [0, 0.89]], tip: [[0, 0.4], [0, 0.913]], deepest: 0.20, wound: 'blunt', wide: 0.033, lies: 0.033, fat: 0.03, damage: 0.95, slice: 0, wait: 0.26, blunt: true, twoHands: true },
  pickaxe: { name: 'Pickaxe', note: 'digs in deep', mass: 3.2, middle: 0.88, handle: 0.2, length: 1.116, safe: 0.98, hurts: [[0.02, 1.06], [0.284, 1.057]], tip: [[0.02, 1.06], [0.284, 1.057]], deepest: 0.26, wound: 'spike', lies: 0.035, wide: 0.014, damage: 1.35, slice: 0.4, wait: 0.42, twoHands: true },
  shovel: { name: 'Shovel', note: 'cuts or smacks', mass: 2.0, middle: 0.66, handle: 0.34, length: 1.101, safe: 0.78, hurts: [[0, 0.82], [0, 1.10]], tip: [[0, 0.6], [0, 1.10]], deepest: 0.24, wound: 'cut', lies: 0.03, fat: 0.03, wide: 0.060, damage: 1, slice: 0.7, wait: 0.32, flat: true, twoHands: true },
  giant: { name: 'Giant hammer', note: 'very heavy: use both hands', mass: 18, middle: 1.10, handle: 0.30, length: 1.367, safe: 1.10, hurts: [[-0.27, 1.24], [0.27, 1.24]], tip: [[0, 0.7], [0, 1.367]], deepest: 0.08, wound: 'blunt', wide: 0.085, lies: 0.125, fat: 0.10, damage: 2.7, slice: 0, wait: 0.6, blunt: true, twoHands: true },
  star: { name: 'Morning star', note: 'a mace with spikes', mass: 2.6, middle: 0.60, handle: 0.12, length: 0.801, safe: 0.58, hurts: [[0, 0.69], [0, 0.745]], tip: [[0, 0.4], [0, 0.80]], deepest: 0.15, wound: 'spike', wide: 0.024, lies: 0.07, fat: 0.066, damage: 1.25, slice: 0, wait: 0.34, blunt: true, spiky: true, twoHands: true },
  spikebat: { name: 'Spiked bat', note: 'full of nails', mass: 1.3, middle: 0.62, handle: 0.125, length: 0.913, safe: 0.45, hurts: [[0, 0.54], [0, 0.89]], tip: [[0, 0.4], [0, 0.913]], deepest: 0.20, wound: 'blunt', wide: 0.035, lies: 0.045, fat: 0.045, damage: 1.15, slice: 0, wait: 0.28, blunt: true, spiky: true, twoHands: true },
  flail: { name: 'Chain mace', note: 'swing the ball around', mass: 1.1, middle: 0.24, handle: 0.12, length: 0.45, safe: 0.44, hurts: [[0, 0.40], [0, 0.44]], tip: [[0, 0.15], [0, 0.45]], deepest: 0.22, wound: 'blunt', wide: 0.017, lies: 0.02, fat: 0.088, damage: 1.45, slice: 0, wait: 0.3, blunt: true, spiky: true, twoHands: true, chain: { links: 8, gap: 0.0345, ball: 0.075, heavy: 14 } },
  chainsaw: { name: 'Chainsaw', note: 'trigger: it runs', mass: 4.6, middle: 0.30, handle: 0.075, length: 0.958, safe: 0.42, shift: 0.053, hurts: [[0.105, 0.47], [0.100, 0.93]], tip: [[0.075, 0.47], [0.075, 0.955]], deepest: 0.42, wound: 'saw', wide: 0.040, lies: 0.10, damage: 0.8, slice: 0.8, wait: 0.3, saw: true, twoHands: true, other: [-0.12, 0.33] },
  spear: { name: 'Spear', note: 'stab from far away', mass: 1.9, middle: 1.02, handle: 0.80, length: 1.92, safe: 1.66, hurts: [[0, 1.73], [0, 1.92]], tip: [[0, 1.0], [0, 1.92]], deepest: 0.85, wound: 'leaf', wide: 0.021, lies: 0.025, damage: 1.05, slice: 0.5, wait: 0.28, twoHands: true },
  scythe: { name: 'Scythe', note: 'hook it into them', mass: 2.4, middle: 1.05, handle: 0.42, length: 1.60, safe: 1.36, hurts: [[0.06, 1.50], [0.54, 1.545]], tip: [[0.06, 1.50], [0.55, 1.545]], deepest: 0.42, wound: 'knife', wide: 0.028, lies: 0.03, damage: 1.25, slice: 1.3, wait: 0.36, twoHands: true },
};

export function makeWeapons(scene, player, floorSize) {
  const loader = new GLTFLoader();
  loader.load('./models/table.glb', ({ scene: table }) => {
    table.position.set(TABLE.x, 0, TABLE.z);
    table.traverse((part) => { part.castShadow = part.receiveShadow = true; });
    scene.add(table);
  });
  const models = {};
  const load = (file) => (models[file] ??= loader.loadAsync(`./models/weapons/${file}.glb`).catch((error) => { delete models[file]; throw error; }));
  const weapons = [];         // the one you use, and maybe an old one that is just disappearing
  let current = null;

  return {
    all: weapons,
    /** The weapon you use now, or null. */
    get current() { return current; },
    /**
     * Another weapon: the old one disappears, and the new one appears in your hand. It stays there by itself until you
     * squeeze and let go. `kind` is one of KINDS, or null for no weapon at all.
     */
    choose(kind, hand) {
      current?.vanish();
      current = kind ? makeWeapon(kind, load, scene, player, floorSize) : null;
      if (current) {
        weapons.push(current);
        current.give(hand);
      }
      return current;
    },
    /** A weapon that somebody else holds. You only see it: whoever calls this moves it. */
    show: (kind) => makeWeapon(kind, load, scene, player, floorSize),
    /** Gets a model ready before it is needed. */
    prepare(kind) { return load(kind).then(() => true, () => false); },
    /** The nearest weapon a hand can reach, or null. You can take it anywhere: the handle, the blade or the head. */
    near(hand) {
      if (hand.userData.weapon) return null;
      let best = null;
      for (const weapon of weapons) {
        if (weapon.leaving) continue;
        const gap = weapon.distanceTo(hand);
        if (gap < REACH && (!best || gap < best.gap)) best = { gap, weapon, take: () => weapon.hold(hand) };
      }
      return best;
    },
    /** You squeeze a weapon that is already in your hand: from now on it falls when you let go. */
    firm(hand) { hand.userData.weapon?.firm(hand); },
    letGo(hand, always = false) { hand.userData.weapon?.letGo(hand, always); },
    update(seconds) {
      for (const weapon of [...weapons]) {
        weapon.update(seconds);
        if (weapon.finished) weapons.splice(weapons.indexOf(weapon), 1);
        if (weapon.finished && weapon === current) current = null;
      }
    },
    /** Weapons that are left in somebody move along with him. */
    settle() { for (const weapon of weapons) weapon.settle(); },
  };
}

function makeWeapon(name, load, scene, player, floorSize) {
  const kind = KINDS[name];
  const low = -kind.handle;                // its two ends, measured from where you hold it
  const high = kind.length - kind.handle;
  const bloodFrom = Math.min(kind.safe, kind.length - 0.12);
  const onIt = makeCoat(bloodFrom, kind.length), onBall = kind.chain ? makeCoat(-1, -0.5) : null;
  const coat = onBall ? { add(much) { onIt.add(much * 0.4); onBall.add(much); }, get level() { return onBall.level; } } : onIt;

  const thing = new THREE.Group();   // its origin is where you hold it, and it points along +Y
  const model = new THREE.Group();
  const looks = [];
  thing.add(model);
  scene.add(thing);
  model.position.set(kind.shift ?? 0, -kind.handle, 0);
  load(name).then(({ scene: loaded }) => {
    if (weapon.finished) return;
    const copy = loaded.clone();
    copy.traverse((part) => {
      if (!part.isMesh) return;
      part.material = part.material.clone();
      looks.push(part.material);
      part.castShadow = part.receiveShadow = true;
      let owner = part;
      while (owner.parent && !/^(Ball|Link|Handle)/.test(owner.name)) owner = owner.parent;
      (/^(Ball|Link)/.test(owner.name) ? onBall : onIt).paintOn(part.material);
    });
    if (kind.chain) hangChain(copy);
    model.add(copy);
    showing = 0;
  }, () => { weapon.finished = true; });

  // A chain with a ball on it: it swings by itself.
  let chain = null;
  const ball = new THREE.Object3D();
  function hangChain(copy) {
    const { links, gap, ball: size, heavy } = kind.chain;
    const [ballModel, linkModel] = ['Ball', 'Link'].map((one) => copy.getObjectByName(one));
    copy.remove(ballModel, linkModel);
    ballModel.position.set(0, 0, 0);
    ball.add(ballModel);
    const rope = new Rope({ count: links + 1, gap, thick: 0.006, heavy, endThick: size * 1.05, damp: 0.997, floorAt });
    const iron = linkModel.isMesh ? linkModel : linkModel.children[0];
    const rings = new THREE.InstancedMesh(iron.geometry, iron.material, links);
    rings.frustumCulled = false;
    rings.castShadow = true;
    scene.add(ball, rings);
    chain = { rope, rings, start: new THREE.Vector3(), way: new THREE.Vector3() };
    thing.updateWorldMatrix(true, false);
    chain.rope.first = chain.start.set(0, kind.length - kind.handle - 0.008, 0).applyMatrix4(thing.matrixWorld);
    rope.hang(chain.start, new THREE.Vector3(0, -1, 0));
    restartPaths();
  }
  const floorAt = (at) => (Math.abs(at.x - TABLE.x) < TABLE.width / 2 && Math.abs(at.z - TABLE.z) < TABLE.depth / 2 && at.y > TABLE.height - 0.1 ? TABLE.height : Math.abs(at.x) < floorSize / 2 && Math.abs(at.z) < floorSize / 2 ? 0 : -30);

  function swingChain(seconds) {
    const { rope, rings, way } = chain;
    thing.updateWorldMatrix(true, false);
    rope.first = chain.start.set(0, kind.length - kind.handle - 0.008, 0).applyMatrix4(thing.matrixWorld);
    if (rope.points[0].at.distanceTo(rope.first) > 0.9) rope.hang(rope.first, DOWN);
    rope.update(seconds);
    const list = rope.points, size = thing.scale.x;
    for (let i = 0; i < list.length - 1; i++) {
      way.subVectors(list[i + 1].at, list[i].at).normalize();
      change.setFromUnitVectors(DOWN, way);
      if (i % 2) change.multiply(QUARTER);
      basis.compose(position.lerpVectors(list[i].at, list[i + 1].at, 0.5), change, side.setScalar(size));
      rings.setMatrixAt(i, basis);
    }
    rings.instanceMatrix.needsUpdate = true;
    const end = list[list.length - 1];
    ball.position.copy(end.at).addScaledVector(way, kind.chain.ball);
    ball.quaternion.setFromUnitVectors(DOWN, way);
    ball.scale.setScalar(size);
    ball.updateMatrixWorld(true);
  }

  const hands = [];                 // who holds it: { hand, at (how far along it), up (1: it points out past your thumb) }
  let settling = 1;                 // from 0 to 1 while it settles in your hand
  const grabPosition = new THREE.Vector3(), grabTurn = new THREE.Quaternion(), wantedPosition = new THREE.Vector3(), wantedTurn = new THREE.Quaternion();
  let falling = false;
  let lodged = null;                // where it sits, seen from the bone it is stuck in
  let showing = 0;                  // from 0 to 1 while it appears
  const speed = new THREE.Vector3();
  const spin = new THREE.Vector3();

  const lastPosition = new THREE.Vector3(), lastTurn = new THREE.Quaternion();
  const position = new THREE.Vector3(), turn = new THREE.Quaternion(), change = new THREE.Quaternion();
  const long = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const line = new THREE.Line3();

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
    measure(...hurts[0], ...hurts[1]);
    return nearest;
  }

  /** How far along the weapon a hand is. */
  function placeOf(hand) {
    thing.updateWorldMatrix(true, false);
    return THREE.MathUtils.clamp(thing.worldToLocal(hand.getWorldPosition(position)).y, low + 0.025, high - 0.03);
  }

  /** A hand takes it. `by` is where along the weapon, and `stays` keeps it in an open hand until you squeeze it. */
  function hold(hand, by = null, stays = false) {
    if (!kind.twoHands) for (const one of [...hands]) release(one.hand); // you take it over from your other hand
    let at = by ?? placeOf(hand);
    if (hands.length) { // the second hand
      const first = hands[0].at;
      if (Math.abs(at - first) < 0.09) at = first + 0.09 < high - 0.03 ? first + 0.09 : first - 0.09;
      hands.push({ hand, at, up: 1, stays: false });
      hand.userData.weapon = weapon;
      return;
    }
    falling = false;
    settling = 0;
    hand.userData.weapon = weapon;
    hand.attach(thing);
    // By the handle it always points out of your fist. Anywhere else you hold it the way you grabbed it.
    long.set(0, 1, 0).applyQuaternion(thing.quaternion);
    const up = at < kind.safe - kind.handle || long.z < 0 ? 1 : -1;
    hands.push({ hand, at, up, stays });
    restart();
  }

  /** It appears in a hand, ready to use. */
  function give(hand) {
    hand.getWorldPosition(thing.position);
    hand.getWorldQuaternion(thing.quaternion).multiply(POINTING);
    hold(hand, 0, true);
    settling = 1;
  }

  /** It disappears, wherever it is. */
  function vanish() {
    if (weapon.leaving) return;
    weapon.stuck?.free();
    lodged = null;
    for (const one of [...hands]) release(one.hand);
    falling = false;
    weapon.leaving = true;
    showing = 1;
  }

  function clean() {
    scene.remove(thing, ball);
    if (chain) { scene.remove(chain.rings); chain.rings.dispose(); }
    for (const look of looks) {
      for (const value of Object.values(look)) if (value?.isTexture) value.dispose(); // the graphics chip can forget these pictures now
      look.dispose();
    }
    weapon.finished = true;
  }

  function restart() {
    grabPosition.copy(thing.position);
    grabTurn.copy(thing.quaternion);
    speed.set(0, 0, 0);
    spin.set(0, 0, 0);
    restartPaths();
    thing.getWorldPosition(lastPosition);
    thing.getWorldQuaternion(lastTurn);
  }

  /** Takes one hand off it. The other one keeps holding it, or it falls. */
  function release(hand) {
    const i = hands.findIndex((one) => one.hand === hand);
    if (i < 0) return;
    hands.splice(i, 1);
    hand.userData.weapon = null;
    hand.userData.carried = null;
    weighs.on = false;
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
    restartPaths();
    falling = true;
  }

  /** A hand lets go. A weapon that just appeared stays in your open hand, unless `always` is set. */
  function letGo(hand, always = false) {
    for (const one of [...hands]) if ((!hand || one.hand === hand) && (always || !one.stays)) release(one.hand);
  }

  function firm(hand) {
    for (const one of hands) if (one.hand === hand) one.stays = false;
  }

  /** Keeps it in your hand at the place where you grabbed it. With two hands it points from one to the other. */
  function stayInHand(seconds) {
    const [first, second] = hands;
    wantedTurn.copy(POINTING);
    if (first.up < 0) wantedTurn.multiply(FLIP);
    if (second) {
      // where the other hand is, seen from this one
      first.hand.worldToLocal(second.hand.getWorldPosition(position));
      const apart = position.length();
      const way = kind.other ? 1 : Math.sign(second.at - first.at) || 1;
      const slide = kind.other ? kind.other[1] - kind.handle : first.at + way * THREE.MathUtils.clamp(apart, 0.07, 9);
      second.at = THREE.MathUtils.clamp(slide, low + 0.02, high - 0.02); // your hand can slide along it
      if (Math.abs(slide - second.at) > 0.22 || (kind.other && apart > 0.62)) release(second.hand); // and slides off the end
      else {
        long.set(0, 1, 0);
        if (kind.other) long.set(kind.other[0], kind.other[1] - kind.handle - first.at, 0).normalize();
        long.applyQuaternion(wantedTurn);
        wantedTurn.premultiply(change.setFromUnitVectors(long, position.multiplyScalar(way / Math.max(apart, 0.001))));
      }
    }
    wantedPosition.set(0, -first.at, 0).applyQuaternion(wantedTurn);
    settling = Math.min(settling + seconds / GRAB_TIME, 1);
    if (settling < 1) {
      const ease = settling * settling * (3 - 2 * settling);
      thing.quaternion.slerpQuaternions(grabTurn, wantedTurn, ease);
      thing.position.lerpVectors(grabPosition, wantedPosition, ease);
      weighs.on = false;
      for (const one of hands) one.hand.userData.carried = null;
      return;
    }
    carry(seconds, first, second);
  }

  /*
   * The weight. Your hand says where the weapon should be, and a spring pulls it there. The heavier it is and the further out it
   * balances, the slower that goes, and the more it hangs down. With two hands you are much stronger.
   */
  const weighs = { on: false, at: new THREE.Vector3(), going: new THREE.Vector3(), turn: new THREE.Quaternion(), turning: new THREE.Vector3() };
  const goal = new THREE.Quaternion(), gap = new THREE.Vector3(), handAt = new THREE.Vector3();
  function carry(seconds, first, second) {
    const { hand } = first;
    const load = kind.mass * (Math.abs(kind.middle - kind.handle - first.at) + 0.10) / (second ? 2.6 : 1);
    const slow = 0.009 + 0.030 * load ** 0.62;                 // seconds it is behind your hand
    // everything is seen from the room you stand in, so walking and turning don't swing it
    goal.copy(hand.quaternion).multiply(wantedTurn);
    handAt.copy(hand.position);
    long.set(0, 1, 0).applyQuaternion(goal);
    gap.crossVectors(long, DOWN);
    const flat = gap.length();
    if (flat > 0.02) goal.premultiply(change.setFromAxisAngle(gap.divideScalar(flat), Math.min(0.020 * load, 0.42) * flat));
    if (!weighs.on) {
      weighs.on = true;
      weighs.at.copy(handAt);
      weighs.turn.copy(goal);
      weighs.going.set(0, 0, 0);
      weighs.turning.set(0, 0, 0);
    }
    const steps = Math.min(Math.ceil(seconds / (slow * 0.3)), 24), step = seconds / steps;
    const pull = 1 / (slow * slow), brake = 1.7 / slow;
    const quick = slow * 0.38, pullAt = 1 / (quick * quick), brakeAt = 1.9 / quick;
    for (let i = 0; i < steps; i++) {
      change.copy(goal).multiply(turn.copy(weighs.turn).invert());
      if (change.w < 0) change.set(-change.x, -change.y, -change.z, -change.w);
      const angle = 2 * Math.acos(Math.min(change.w, 1)), sine = Math.sqrt(Math.max(1 - change.w * change.w, 1e-9));
      gap.set(change.x, change.y, change.z).multiplyScalar(angle / sine);
      weighs.turning.multiplyScalar(1 / (1 + brake * step)).addScaledVector(gap, pull * step / (1 + brake * step));
      const by = weighs.turning.length() * step;
      if (by > 1e-7) weighs.turn.premultiply(change.setFromAxisAngle(side.copy(weighs.turning).normalize(), by)).normalize();
      gap.subVectors(handAt, weighs.at);
      if (gap.length() > 0.6) weighs.at.copy(handAt);
      weighs.going.multiplyScalar(1 / (1 + brakeAt * step)).addScaledVector(gap, pullAt * step / (1 + brakeAt * step));
      weighs.at.addScaledVector(weighs.going, step);
    }
    // back to how it lies in the hand
    turn.copy(hand.quaternion).invert();
    thing.quaternion.copy(turn).multiply(weighs.turn);
    thing.position.subVectors(weighs.at, handAt).applyQuaternion(turn).add(side.set(0, -first.at, 0).applyQuaternion(thing.quaternion));
    if (weapon.throttle > 0) { // a running engine shakes
      thing.position.x += (Math.random() - 0.5) * 0.0035 * weapon.throttle;
      thing.position.y += (Math.random() - 0.5) * 0.0035 * weapon.throttle;
    }
    // your hands in the game are where the handle is
    hand.updateWorldMatrix(true, false);
    basis.compose(thing.position, thing.quaternion, side.setScalar(1)).multiply(held.compose(wantedPosition, wantedTurn, side).invert());
    (hand.userData.carried ??= new THREE.Matrix4()).multiplyMatrices(hand.matrixWorld, basis);
    if (second) {
      thing.updateMatrixWorld(true);
      second.hand.updateWorldMatrix(true, false);
      const [x, y] = kind.other ? [kind.other[0], kind.other[1] - kind.handle] : [0, second.at];
      (second.hand.userData.carried ??= new THREE.Matrix4()).copy(second.hand.matrixWorld).setPosition(position.set(x, y, 0).applyMatrix4(thing.matrixWorld));
    }
  }
  const held = new THREE.Matrix4();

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
      if (thing.position.y < -20) clean(); // it fell off the edge of the world
      return;
    }
    // It can land on the table too.
    const overTable = Math.abs(thing.position.x - TABLE.x) < TABLE.width / 2 && Math.abs(thing.position.z - TABLE.z) < TABLE.depth / 2;
    const floor = (overTable && thing.position.y > TABLE.height - 0.08 ? TABLE.height : 0) + kind.lies;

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

  const hurts = kind.hurts.map(([x, y]) => [x, y - kind.handle]);
  const path = kind.chain ? makePath(ball, player, new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(0, 0.02, 0)) : makePath(thing, player, new THREE.Vector3(...hurts[0], 0), new THREE.Vector3(...hurts[1], 0));
  function restartPaths() { path.restart(); point.restart(); }
  const [tipFrom, tipTo] = kind.tip.map(([x, y]) => new THREE.Vector3(x, y - kind.handle, 0));
  const same = kind.tip.flat().join() === kind.hurts.flat().join() && !kind.chain;
  const point = same ? path : makePath(thing, player, tipFrom, tipTo);   // the part you can push into somebody

  const weapon = {
    kind: name, title: kind.name, damage: kind.damage, slice: kind.slice, blunt: !!kind.blunt, spiky: !!kind.spiky, flat: !!kind.flat, saw: !!kind.saw, thick: kind.fat ?? 0, bladeWide: kind.wide,
    mass: kind.mass, heft: 0.72 + 0.23 * kind.mass ** 0.52, deepest: kind.deepest, wound: kind.wound,
    wait: kind.wait, object: thing, coat, path, point, hands, ball,
    throttle: 0,      // how fast the engine runs, from 0 to 1
    get chain() { return chain; },
    stuck: null,      // what it is stuck in
    cooling: 0,       // seconds until it can hurt again
    dripping: 0,      // seconds it still drips
    leaving: false,   // it is disappearing
    running: false,   // the trigger is pulled
    goesOn: false,    // this swing went through somebody and still goes on
    finished: false,  // it is gone
    distanceTo, hold, give, vanish, letGo, firm, settle,
    /** Throws it with a speed. */
    throwAt(way) { letGo(null, true); speed.copy(way); spin.set(0, 0, 0); falling = true; restartPaths(); },
    get dangerous() { return !weapon.stuck && !weapon.leaving && (hands.length > 0 || falling); },
    update(seconds) {
      if (seconds <= 0) return;
      weapon.cooling -= seconds;
      showing = THREE.MathUtils.clamp(showing + (weapon.leaving ? -seconds : seconds) / APPEARS_IN, 0, 1);
      thing.scale.setScalar(Math.max(showing * showing * (3 - 2 * showing), 0.001));
      if (weapon.leaving) {
        if (chain) swingChain(seconds);
        if (showing <= 0) clean();
        return;
      }
      if (kind.saw) weapon.throttle = THREE.MathUtils.damp(weapon.throttle, weapon.running && hands.length ? 1 : 0, 9, seconds);
      if (weapon.stuck && !hands.length) { // you left it in him
        if (!lodged) {
          thing.updateMatrixWorld(true);
          lodged = weapon.stuck.bone.matrixWorld.clone().invert().multiply(thing.matrixWorld);
          weapon.stuck.leave(true);
          falling = false;
        }
        settle();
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
      if (chain) swingChain(seconds);
      path.follow(seconds, hands.length > 0);
      if (point !== path) point.follow(seconds, hands.length > 0);
    },
  };
  return weapon;
}

/**
 * Follows two points of a moving thing, so the game can tell what a swing passed through and how fast it was.
 * Only swinging counts: running or turning around with it doesn't.
 */
export function makePath(object, player, first, second) {
  const path = { from: new THREE.Vector3(), to: new THREE.Vector3(), oldFrom: new THREE.Vector3(), oldTo: new THREE.Vector3(), edge: new THREE.Vector3(), face: new THREE.Vector3(), restart, follow, speedAt };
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
    path.face.setFromMatrixColumn(object.matrixWorld, 2).normalize();                      // and which way it faces
    if (held) player.getWorldQuaternion(way);
    const more = held && (object.userData.isHand || object.parent?.userData.isHand) ? REAL_HAND : 1;
    [path.from, path.to].forEach((point, i) => {
      before[i].copy(near[i]);
      near[i].copy(point);
      if (held) player.worldToLocal(near[i]);
      if (!started) return speeds[i].set(0, 0, 0);
      step.subVectors(near[i], before[i]).multiplyScalar(more / seconds);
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
