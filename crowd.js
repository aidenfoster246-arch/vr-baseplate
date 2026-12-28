import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { countModels } from './gashes.js?v=27';
import { makeAnimal } from './animals.js?v=27';
import { makeEnemy } from './enemy.js?v=27';
import { PEOPLE } from './people.js?v=27';
import { dress } from './avatar.js?v=27';
import { getReady, isSending, sendPictures } from './smooth.js?v=27';

// Everyone who is there with you. Nobody comes by himself: you pick them in the menu. Everything is in metres and seconds.
const BODY_STAYS = 16;        // how long a body lies there
const STEPS_BACK = 8;         // how far away they start again after you were knocked out
const PICKED_FROM = 4.5;      // how far away somebody you picked appears
const BOSS_FROM = 8;          // and a boss
const MOST = 6;               // how many can be alive at once, so the headset can keep up
const APART = 0.75;           // they don't stand closer together than this

const NORMAL_HEIGHT = 1.86;

/** Makes a loaded person bigger or smaller, with everything that belongs to him. */
function resize(gltf, by) {
  if (Math.abs(by - 1) < 0.002) return gltf;
  const done = new Set();
  const once = (thing, work) => { if (thing && !done.has(thing)) { done.add(thing); work(thing); } };
  const grow = (places) => { for (let i = 0; i < places.count; i++) places.setXYZ(i, places.getX(i) * by, places.getY(i) * by, places.getZ(i) * by); };
  gltf.scene.traverse((part) => {
    if (part !== gltf.scene) part.position.multiplyScalar(by);
    if (!part.isMesh) return;
    once(part.geometry, (shape) => { once(shape.attributes.position, grow); for (const morph of shape.morphAttributes.position ?? []) once(morph, grow); });
    once(part.skeleton, ({ boneInverses }) => { for (const inverse of boneInverses) once(inverse, (m) => { for (const i of [12, 13, 14]) m.elements[i] *= by; }); });
  });
  for (const clip of gltf.animations) for (const track of clip.tracks) if (track.name.endsWith('.position')) once(track.values, (values) => { for (let i = 0; i < values.length; i++) values[i] *= by; });
  return gltf;
}

/**
 * `targets()` tells who the enemies can go after: [{ at, zone, hit }]. `most(n)` can lower how many there may be at once,
 * and `came`, `sinks` and `goes` are called with your own enemies, so other players hear about them.
 */
export function makeCrowd({ scene, renderer, blood, floorSize, you, hitPlayer, targets = null, most = (n) => n, came = null, killed = null, sinks = null, goes = null, sound = null, effects = null }) {
  const loader = new GLTFLoader();
  countModels();              // makes the wounds now, so the first stab doesn't stutter
  let gore = null;            // raw flesh and bones, for where a part comes off
  Promise.all(['gore', 'organs', 'brain'].map((name) => loader.loadAsync(`./models/${name}.glb`))).then((all) => {
    const both = new THREE.Group();
    for (const { scene: models } of all) both.add(sendPictures(models));
    gore = both;
  });
  const bodies = [];          // the ones that are lying on the floor
  const people = [];          // everyone who is alive
  const players = [];         // the other players, when you play together
  const broken = [];          // something went wrong with these
  const coming = [];          // the ones you picked that are still loading: { person, gltf }
  let guest = null;           // the one who stands next to the menu. During the game he is hidden, so everything he needs stays ready
  let kills = 0;

  const load = (person) => loader.loadAsync(`./models/${person.animal ? 'animals' : 'enemies'}/${person.file}.glb`);

  /** Lines up his pictures for the graphics chip. */
  const lineUp = (gltf) => { sendPictures(gltf.scene); return gltf; };

  function make({ person, gltf, size, player = false, manner = 'fight' }) {
    if (person.animal) return makeAnimal({ person, gltf, size: size ?? 0.92 + Math.random() * 0.16, gore, scene, renderer, blood, floorSize, hitPlayer, sound, effects });
    const own = person.height / NORMAL_HEIGHT;
    return makeEnemy({ person, gltf: resize(gltf, (size ?? own) / own), size: size ?? own, player, manner, gore, scene, renderer, blood, floorSize, you, hitPlayer, sound, effects });
  }

  function bring(one, playerAt, angle, distance, head) {
    const enemy = make(one);
    enemy.warm();
    enemy.appear(playerAt, angle, distance);
    return enemy;
  }

  /**
   * A rehearsal, while you are still at the menu: somebody nobody sees loses his head and his arm, is stabbed and is cut in half.
   * The browser learns that code now, so it is quick when it really happens.
   */
  let rehearsed = false;
  async function rehearse() {
    if (rehearsed) return;
    rehearsed = true;
    const nothing = () => {};
    const dry = Object.fromEntries(Object.keys(blood).map((key) => [key, typeof blood[key] === 'function' ? nothing : blood[key]]));
    try {
      for (const kind of [0, 1]) {
        const person = PEOPLE[kind];
        const gltf = await load(person);
        const one = makeEnemy({ person, gltf, gore, scene, renderer, blood: dry, floorSize, you: null, hitPlayer: nothing });
        one.hide(true);
        const at = new THREE.Vector3(0, 1.7, 40), way = new THREE.Vector3(1, 1, 0), wait = () => new Promise((done) => setTimeout(done, 30));
        one.appear(at, 0, 3);
        const run = (n) => { for (let i = 0; i < n; i++) one.update(1 / 72, at, true); };
        run(20);
        await wait();
        for (const bone of kind ? ['calf_l', 'hand_r', 'neck_01'] : ['neck_01', 'upperarm_l', 'thigh_r']) {
          one.sever(bone, null, way.clone());
          await wait();
          run(12);
          await wait();
        }
        one.halve('spine_02', one.object.position.clone().setY(1.15), new THREE.Vector3(0, 1, 0), way.clone());
        run(12);
        one.remove();
        await wait();
      }
    } catch (error) { console.warn('The rehearsal did not work.', error); }
  }

  /** They don't walk through each other. */
  function keepApart() {
    for (let i = 0; i < people.length; i++) {
      for (let j = i + 1; j < people.length; j++) {
        const one = people[i], other = people[j];
        if (!one.isUp || !other.isUp || one.animal || other.animal) continue;
        look.subVectors(other.object.position, one.object.position).setY(0);
        const gap = look.length();
        const apart = one.person.boss || other.person.boss ? APART * 1.7 : APART;
        if (gap >= apart) continue;
        if (gap < 0.01) look.set(1, 0, 0);
        look.setLength((apart - gap) * 0.5);
        if (!one.held && !one.puppet) one.object.position.sub(look);
        if (!other.held && !other.puppet) other.object.position.add(look);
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
    get players() { return players; },
    blood,
    get kills() { return kills; },
    get gore() { return gore; },
    get coming() { return coming.length; },
    rehearse,
    /** Somebody you picked comes, right in front of you. Returns false if there are too many already. */
    pick(person, manner = 'fight') {
      if (people.length + coming.filter((one) => !one.player).length >= most(MOST)) return false;
      if (person.boss && [...people, ...coming].some((one) => one.person.boss)) return false; // one of him is enough
      const one = { person, manner, gltf: null };
      coming.push(one);
      load(person).then((gltf) => { if (coming.includes(one)) one.gltf = lineUp(gltf); }, (error) => {
        console.warn('He could not be loaded.', error);
        if (coming.includes(one)) coming.splice(coming.indexOf(one), 1);
      });
      return true;
    },
    /** Loads somebody who belongs to another player, or who is one. `ready(enemy)` is called when he is there. */
    fetch(person, size, player, ready, manner = 'fight', wear = 'none') {
      const one = { person, size, player, manner, ready, gltf: null };
      coming.push(one);
      load(person).then((gltf) => dress(gltf, wear)).then((gltf) => { if (coming.includes(one)) one.gltf = lineUp(gltf); }, (error) => {
        console.warn('Somebody could not be loaded.', error);
        if (coming.includes(one)) coming.splice(coming.indexOf(one), 1);
      });
    },
    /** Takes somebody away at once. */
    dismiss(enemy) {
      for (const list of [people, bodies, players]) if (list.includes(enemy)) list.splice(list.indexOf(enemy), 1);
      enemy.remove();
    },
    /** The spot on an enemy, a body or a loose body part that is nearest to a point, or null. `held` is whom you hold already, `limbs` how much rather you want an arm or a leg. */
    near(at, reach, held = null, limbs = 1) {
      let best = held?.near(at, reach, 2.4) ?? null; // he is in your other hand already: now you want an arm or a leg of him
      if (best) return best;
      for (const one of [...people, ...bodies]) {
        const spot = one.near(at, reach, limbs);
        if (spot && (!best || spot.gap < best.gap)) best = spot;
      }
      return best;
    },
    /** Everyone goes away. This is how the game starts. */
    clear() {
      coming.length = 0;
      for (const one of [...people.splice(0), ...bodies.splice(0), ...players.splice(0)]) { goes?.(one); one.remove(); }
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
    /** Everybody who isn't another player goes away, also the bodies. */
    sweep() {
      coming.splice(0, coming.length, ...coming.filter((one) => one.ready));
      let n = 0;
      for (const one of [...people, ...bodies]) { if (one.puppet) continue; goes?.(one); this.dismiss(one); n += 1; }
      return n;
    },
    /** Sends them back a few steps, for example when you wake up after a knock-out. */
    stepBack(head) {
      head.getWorldPosition(look);
      const at = look.clone();
      people.forEach((one, i) => { if (one.state !== 'dead' && !one.puppet && !one.animal && one.manner === 'fight') one.appear(at, headAngle(head) + 0.35 * i, STEPS_BACK); });
    },
    /** Stops you from walking through them. */
    keepOut(headAt, position) { for (const one of [...people, ...players]) one.keepOut(headAt, position); },
    update(seconds, head, headAt, active) {
      if (visitor?.gltf && gore) {
        guest = bring(visitor, spot?.at ?? headAt, spot?.angle ?? 0, spot?.distance ?? 9, head);
        guest.hide(!spot);
        visitor = null;
      }
      if (spot) guest?.update(seconds, headAt, false);
      for (const one of [...coming]) {
        if (!one.gltf || !gore || isSending() || (!active && !one.ready)) continue; // first everything about him goes to the graphics chip
        coming.splice(coming.indexOf(one), 1);
        if (one.ready) { one.ready(make(one)); break; }                          // one at a time, so nothing stutters
        const enemy = bring(one, headAt, headAngle(head) + (Math.random() - 0.5) * 0.5 + (people.length ? 0.4 : 0), one.person.boss ? one.person.from ?? BOSS_FROM : one.person.animal === 'chicken' ? 1.9 : one.person.animal ? 3 : one.manner !== 'fight' ? 2.8 : PICKED_FROM, head);
        enemy.hide(true); // until everything about him is ready to be drawn
        getReady(renderer, head, scene, enemy.looks ?? enemy.object).then(() => enemy.hide(false));
        enemy.wait(one.person.boss ? 0.4 : 0.8);
        people.push(enemy);
        came?.(enemy);
      }
      const all = targets?.() ?? null;
      for (const one of people) {
        const goal = all ? nearestOf(all, one.object.position, one.goal) : null; // he goes after whoever is nearest
        if (goal && goal !== one.goal) { one.goal = goal; one.aim(goal); }
        move(one, seconds, goal?.at ?? headAt, all ? !!goal && (active || goal.at !== headAt) : active);
      }
      for (const one of players) move(one, seconds, headAt, active);
      for (const one of broken.splice(0)) { goes?.(one); this.dismiss(one); }
      keepApart();

      for (const one of people.filter((each) => each.state === 'dead')) {
        kills += 1;
        killed?.(one);
        people.splice(people.indexOf(one), 1);
        bodies.push(one);
        const own = bodies.filter((each) => !each.puppet && !each.sinking);
        if (own.length > 1) sink(own[0]); // never more than one body on the floor for long
      }
      for (const body of [...bodies]) {
        move(body, seconds, headAt, false);
        if (body.deadFor > BODY_STAYS && !body.puppet) sink(body);
        if (body.sunk) {
          goes?.(body);
          body.remove();
          bodies.splice(bodies.indexOf(body), 1);
        }
      }
    },
  };

  /** Moves somebody on. If something goes wrong with him he is mended, and only when that doesn't help he disappears. The game goes on. */
  function move(one, ...how) {
    try { one.update(...how); one.failed = 0; } catch (error) {
      one.failed = (one.failed ?? 0) + 1;
      if (one.failed === 1) console.error('Something went wrong with him.', error);
      one.mend?.();
      if (one.failed > 40) broken.push(one); // he can't be helped
    }
  }

  function sink(body) {
    const before = body.sinking;
    body.sink();
    if (body.sinking && !before) sinks?.(body);
  }

  /** Who is nearest to him. He only changes his mind when somebody else is clearly nearer. */
  function nearestOf(all, at, last) {
    let best = null, least = Infinity;
    for (const one of all) {
      const far = Math.hypot(one.at.x - at.x, one.at.z - at.z) - (one === last ? 0.6 : 0);
      if (far < least) { least = far; best = one; }
    }
    return best;
  }

  /** The direction you are looking in, as an angle on the floor. */
  function headAngle(head) {
    look.set(0, 0, -1).applyQuaternion(head.getWorldQuaternion(headWay));
    return Math.atan2(look.x, look.z);
  }
}
