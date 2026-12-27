import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeEnemy } from './enemy.js?v=10';
import { PEOPLE } from './people.js?v=10';

// The endless line of enemies: when nobody is left, another one comes. And you can pick somebody on your watch yourself.
// Everything is in metres and seconds.
const NEXT_AFTER = 2.6;       // how long after a kill the next one comes
const BODY_STAYS = 16;        // how long a body lies there
const COMES_FROM = 8;         // how far away the next one starts
const SIDEWAYS = 1.1;         // he starts in front of you, at most this far to the side (in radians)
const PICKED_FROM = 4.5;      // how far away somebody you picked appears
const MOST = 3;               // how many can be alive at once, so the headset can keep up
const APART = 0.75;           // they don't stand closer together than this

/** The people in a random order, where everyone gets a turn before anyone comes back. */
function* endless() {
  let last = null;
  while (true) {
    const bag = [...PEOPLE];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    if (bag[0] === last) bag.push(bag.shift()); // never the same one twice in a row
    for (const person of bag) yield (last = person);
  }
}

export function makeCrowd({ scene, renderer, blood, floorSize, you, hitPlayer }) {
  const loader = new GLTFLoader();
  const order = endless();
  let gore = null;            // raw flesh and bones, for where a part comes off
  loader.loadAsync('./models/gore.glb').then(({ scene: models }) => { gore = models; });
  const bodies = [];          // the ones that are lying on the floor
  const pictures = [];        // pictures that still have to go to the graphics chip, one per frame so nothing stutters
  const people = [];          // everyone who is alive
  const coming = [];          // the ones you picked that are still loading: { person, gltf, left }
  let next = null;            // { person, gltf }
  let kills = 0;

  const load = (person) => loader.loadAsync(`./models/enemies/${person.file}.glb`);

  /** Lines up his pictures for the graphics chip. */
  function lineUp(gltf) {
    gltf.scene.traverse((part) => {
      if (part.isMesh) for (const value of Object.values(part.material)) if (value?.isTexture) pictures.push(value);
    });
    return gltf;
  }

  /** Gets the next one ready while you are still busy with this one. */
  async function prepare() {
    const person = order.next().value;
    next = { person, gltf: null };
    const mine = next;
    try {
      mine.gltf = lineUp(await load(person));
    } catch (error) {
      console.warn('An enemy could not be loaded, trying another one.', error);
      setTimeout(prepare, 1500);
    }
  }

  function bring({ person, gltf }, playerAt, angle, distance) {
    const enemy = makeEnemy({ person, gltf, gore, scene, renderer, blood, floorSize, you, hitPlayer });
    enemy.appear(playerAt, angle, distance);
    people.push(enemy);
    return enemy;
  }

  /** Brings in the one that is ready. Returns nothing if he is still loading. */
  function bringNext(playerAt, angle, distance) {
    if (!next?.gltf || !gore) return null;
    const enemy = bring(next, playerAt, angle, distance);
    prepare();
    return enemy;
  }

  /** They don't walk through each other. */
  function keepApart() {
    for (let i = 0; i < people.length; i++) {
      for (let j = i + 1; j < people.length; j++) {
        const one = people[i], other = people[j];
        if (!one.isUp || !other.isUp) continue;
        look.subVectors(other.object.position, one.object.position).setY(0);
        const gap = look.length();
        if (gap >= APART) continue;
        if (gap < 0.01) look.set(1, 0, 0);
        look.setLength((APART - gap) * 0.5);
        if (!one.held) one.object.position.sub(look);
        if (!other.held) other.object.position.add(look);
      }
    }
  }

  const look = new THREE.Vector3();
  const headWay = new THREE.Quaternion();
  let spot = null;            // where the first one stands before the game starts
  prepare();

  return {
    /** Everyone who is alive, and the first of them (or null). */
    get people() { return people; },
    get enemy() { return people[0] ?? null; },
    get bodies() { return bodies; },
    get kills() { return kills; },
    get gore() { return gore; },
    get coming() { return coming.length; },
    /** Somebody you picked comes, right in front of you. Returns false if there are too many already. */
    pick(person) {
      if (people.length + coming.length >= MOST) return false;
      const one = { person, gltf: null };
      coming.push(one);
      load(person).then((gltf) => { if (coming.includes(one)) one.gltf = lineUp(gltf); }, (error) => {
        console.warn('He could not be loaded.', error);
        if (coming.includes(one)) coming.splice(coming.indexOf(one), 1);
      });
      return true;
    },
    /** The spot on an enemy, a body or a loose body part that is nearest to a point, or null. */
    near(at, reach) {
      let best = null;
      for (const one of [...people, ...bodies]) {
        const spot = one.near(at, reach);
        if (spot && (!best || spot.gap < best.gap)) best = spot;
      }
      return best;
    },
    /** Only one enemy stays, and stands somewhere: now, or as soon as he is loaded. */
    stand(playerAt, angle, distance, wait = 0) {
      coming.length = 0;
      for (const extra of people.splice(1)) extra.remove();
      if (people[0]) {
        people[0].appear(playerAt, angle, distance);
        people[0].wait(wait);
      } else spot = { at: playerAt.clone(), angle, distance, wait };
    },
    /** Sends them back to where a new one would start, for example when you wake up after a knock-out. */
    stepBack(head) {
      head.getWorldPosition(look);
      const at = look.clone();
      people.forEach((one, i) => { if (one.state !== 'dead') one.appear(at, headAngle(head) + 0.35 * i, COMES_FROM); });
    },
    /** Stops you from walking through them. */
    keepOut(headAt, position) { for (const one of people) one.keepOut(headAt, position); },
    update(seconds, head, headAt, active) {
      if (pictures.length) renderer.initTexture(pictures.shift());

      if (!people.length && spot && bringNext(spot.at, spot.angle, spot.distance)) {
        people[0].wait(spot.wait);
        spot = null;
      }
      for (const one of [...coming]) {
        if (!one.gltf || !gore || pictures.length || !active) continue; // first everything about him goes to the graphics chip
        coming.splice(coming.indexOf(one), 1);
        bring(one, headAt, headAngle(head) + (Math.random() - 0.5) * 0.5 + (people.length ? 0.4 : 0), PICKED_FROM).wait(0.8);
      }
      for (const one of people) one.update(seconds, headAt, active);
      keepApart();

      for (const one of people.filter((each) => each.state === 'dead')) {
        kills += 1;
        people.splice(people.indexOf(one), 1);
        bodies.push(one);
        if (bodies.length > 1) bodies[0].sink(); // never more than one body on the floor for long
      }
      if (!people.length && !coming.length && !spot && active && (bodies.at(-1)?.deadFor ?? 99) > NEXT_AFTER) {
        bringNext(headAt, headAngle(head) + (Math.random() * 2 - 1) * SIDEWAYS, COMES_FROM);
      }

      for (const body of [...bodies]) {
        body.update(seconds, headAt, false);
        if (body.deadFor > BODY_STAYS) body.sink();
        if (body.sunk) {
          body.remove();
          bodies.splice(bodies.indexOf(body), 1);
        }
      }
    },
  };

  /** The direction you are looking in, as an angle on the floor. */
  function headAngle(head) {
    look.set(0, 0, -1).applyQuaternion(head.getWorldQuaternion(headWay));
    return Math.atan2(look.x, look.z);
  }
}
