import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeEnemy } from './enemy.js?v=9';
import { PEOPLE } from './people.js?v=9';

// The endless line of enemies: when one dies, another one comes. Everything is in metres and seconds.
const NEXT_AFTER = 2.6;       // how long after a kill the next one comes
const BODY_STAYS = 16;        // how long a body lies there
const COMES_FROM = 8;         // how far away the next one starts
const SIDEWAYS = 1.1;         // he starts in front of you, at most this far to the side (in radians)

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
  let enemy = null;
  let next = null;            // { person, gltf }
  let kills = 0;

  /** Gets the next one ready while you are still busy with this one. */
  async function prepare() {
    const person = order.next().value;
    next = { person, gltf: null };
    const mine = next;
    try {
      const gltf = await loader.loadAsync(`./models/enemies/${person.file}.glb`);
      gltf.scene.traverse((part) => {
        if (part.isMesh) for (const value of Object.values(part.material)) if (value?.isTexture) pictures.push(value);
      });
      mine.gltf = gltf;
    } catch (error) {
      console.warn('An enemy could not be loaded, trying another one.', error);
      setTimeout(prepare, 1500);
    }
  }

  /** Brings in the one that is ready. Returns false if he is still loading. */
  function bringNext(playerAt, angle, distance) {
    if (!next?.gltf || !gore) return false;
    enemy = makeEnemy({ ...next, gore, scene, renderer, blood, floorSize, you, hitPlayer });
    enemy.appear(playerAt, angle, distance);
    prepare();
    return true;
  }

  const look = new THREE.Vector3();
  const headWay = new THREE.Quaternion();
  let spot = null;            // where the first one stands before the game starts
  prepare();

  return {
    get enemy() { return enemy; },
    get bodies() { return bodies; },
    get kills() { return kills; },
    get gore() { return gore; },
    /** The spot on an enemy, a body or a loose body part that is nearest to a point, or null. */
    near(at, reach) {
      let best = null;
      for (const one of [enemy, ...bodies]) {
        const spot = one?.near(at, reach);
        if (spot && (!best || spot.gap < best.gap)) best = spot;
      }
      return best;
    },
    /** Puts the enemy somewhere, now or as soon as he is loaded. */
    stand(playerAt, angle, distance, wait = 0) {
      if (enemy) {
        enemy.appear(playerAt, angle, distance);
        enemy.wait(wait);
      } else spot = { at: playerAt.clone(), angle, distance, wait };
    },
    /** Sends him back to where a new one would start, for example when you wake up after a knock-out. */
    stepBack(head) {
      if (!enemy || enemy.state === 'dead') return;
      head.getWorldPosition(look);
      enemy.appear(look, headAngle(head), COMES_FROM);
    },
    update(seconds, head, headAt, active) {
      if (pictures.length) renderer.initTexture(pictures.shift());

      if (!enemy && spot && bringNext(spot.at, spot.angle, spot.distance)) {
        enemy.wait(spot.wait);
        spot = null;
      }
      enemy?.update(seconds, headAt, active);

      if (enemy?.state === 'dead') {
        kills += 1;
        bodies.push(enemy);
        enemy = null;
        if (bodies.length > 1) bodies[0].sink(); // never more than one body on the floor for long
      } else if (!enemy && !spot && active && (bodies.at(-1)?.deadFor ?? 99) > NEXT_AFTER) {
        bringNext(headAt, headAngle(head) + (Math.random() * 2 - 1) * SIDEWAYS, COMES_FROM);
      }

      for (const body of [...bodies]) {
        if (body !== enemy) body.update(seconds, headAt, false);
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
