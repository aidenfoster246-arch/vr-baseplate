import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { countModels } from './gashes.js?v=13';
import { makeEnemy } from './enemy.js?v=13';
import { PEOPLE } from './people.js?v=13';

// Everyone you fight. Nobody comes by himself: you pick them on your watch. Everything is in metres and seconds.
const BODY_STAYS = 16;        // how long a body lies there
const STEPS_BACK = 8;         // how far away they start again after you were knocked out
const PICKED_FROM = 4.5;      // how far away somebody you picked appears
const MOST = 6;               // how many can be alive at once, so the headset can keep up
const APART = 0.75;           // they don't stand closer together than this

export function makeCrowd({ scene, renderer, blood, floorSize, you, hitPlayer }) {
  const loader = new GLTFLoader();
  countModels();              // makes the wounds now, so the first stab doesn't stutter
  let gore = null;            // raw flesh and bones, for where a part comes off
  loader.loadAsync('./models/gore.glb').then(({ scene: models }) => { gore = models; });
  const bodies = [];          // the ones that are lying on the floor
  const pictures = [];        // pictures that still have to go to the graphics chip, one per frame so nothing stutters
  const people = [];          // everyone who is alive
  const coming = [];          // the ones you picked that are still loading: { person, gltf }
  let guest = null;           // the one who stands next to the menu. During the game he is hidden, so everything he needs stays ready
  let kills = 0;

  const load = (person) => loader.loadAsync(`./models/enemies/${person.file}.glb`);

  /** Lines up his pictures for the graphics chip. */
  function lineUp(gltf) {
    gltf.scene.traverse((part) => {
      if (part.isMesh) for (const value of Object.values(part.material)) if (value?.isTexture) pictures.push(value);
    });
    return gltf;
  }

  function bring({ person, gltf }, playerAt, angle, distance) {
    const enemy = makeEnemy({ person, gltf, gore, scene, renderer, blood, floorSize, you, hitPlayer });
    enemy.appear(playerAt, angle, distance);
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
  let spot = null;            // where he stands next to the menu, or null while you play
  let visitor = null;         // the same one while he is loading

  return {
    /** Everyone who is alive, and the first of them (or null). */
    get people() { return people; },
    get enemy() { return people[0] ?? null; },
    get guest() { return guest; },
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
    /** Everyone goes away. This is how the game starts. */
    clear() {
      coming.length = pictures.length = 0;
      for (const one of [...people.splice(0), ...bodies.splice(0)]) one.remove();
      spot = null;
      guest?.hide(true);
    },
    /** Everyone goes away, and somebody stands next to the menu. */
    welcome(at, angle, distance) {
      this.clear();
      spot = { at: at.clone(), angle, distance };
      if (guest) {
        guest.hide(false);
        guest.appear(spot.at, angle, distance);
      } else if (!visitor) {
        const mine = visitor = { person: PEOPLE[Math.floor(Math.random() * PEOPLE.length)], gltf: null };
        load(mine.person).then((gltf) => { mine.gltf = lineUp(gltf); }, (error) => {
          console.warn('Nobody could be loaded for the menu.', error);
          visitor = null;
        });
      }
    },
    /** Sends them back a few steps, for example when you wake up after a knock-out. */
    stepBack(head) {
      head.getWorldPosition(look);
      const at = look.clone();
      people.forEach((one, i) => { if (one.state !== 'dead') one.appear(at, headAngle(head) + 0.35 * i, STEPS_BACK); });
    },
    /** Stops you from walking through them. */
    keepOut(headAt, position) { for (const one of people) one.keepOut(headAt, position); },
    update(seconds, head, headAt, active) {
      if (pictures.length) renderer.initTexture(pictures.shift());

      if (visitor?.gltf && gore) {
        guest = bring(visitor, spot?.at ?? headAt, spot?.angle ?? 0, spot?.distance ?? 9);
        guest.hide(!spot);
        visitor = null;
      }
      if (spot) guest?.update(seconds, headAt, false);
      for (const one of [...coming]) {
        if (!one.gltf || !gore || pictures.length || !active) continue; // first everything about him goes to the graphics chip
        coming.splice(coming.indexOf(one), 1);
        const enemy = bring(one, headAt, headAngle(head) + (Math.random() - 0.5) * 0.5 + (people.length ? 0.4 : 0), PICKED_FROM);
        enemy.wait(0.8);
        people.push(enemy);
      }
      for (const one of people) one.update(seconds, headAt, active);
      keepApart();

      for (const one of people.filter((each) => each.state === 'dead')) {
        kills += 1;
        people.splice(people.indexOf(one), 1);
        bodies.push(one);
        if (bodies.length > 1) bodies[0].sink(); // never more than one body on the floor for long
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
