import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';

// The rocks that Bigfoot throws. They fly, hit you, bounce, roll, and disappear after a while. Every headset looks for itself whether
// a rock hits its own player. Everything is in metres and seconds.
const GRAVITY = 9.8, WIDE = 0.34, MOST = 6, STAYS = 25, DAMAGE = 36, THROWS = 5.5;

/** `you()` gives where you are: { at, zone }, and `hit(damage, zone, from, throws)` hurts you. `stops(from, to, wide)` says what a rock runs into: { at, out }. */
export function makeRocks({ scene, you, hit, sound, dust, shake, edge, stops = () => null }) {
  const rocks = [], inHand = new Map();
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion();
  let model = null;
  const load = () => (model ??= new GLTFLoader().loadAsync('./models/rock.glb').then(({ scene: found }) => {
    let mesh = null;
    found.traverse((part) => { if (part.isMesh) mesh ??= part; });
    return mesh;
  }));
  const rockLike = () => {
    const group = new THREE.Group();
    group.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    load().then((mesh) => { const copy = new THREE.Mesh(mesh.geometry, mesh.material); copy.castShadow = copy.receiveShadow = true; group.add(copy); }, () => {});
    return group;
  };
  function remove(one) {
    scene.remove(one.object);
    rocks.splice(rocks.indexOf(one), 1);
  }

  return {
    load,
    get flying() { return rocks; },
    /** The rock in his hand, or none. */
    hold(owner, at) {
      let object = inHand.get(owner);
      if (!at) { if (object) { scene.remove(object); inHand.delete(owner); } return; }
      if (!object) { inHand.set(owner, object = rockLike()); scene.add(object); }
      object.position.copy(at);
    },
    throw(from, speed) {
      const one = { object: rockLike(), speed: speed.clone(), spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), turns: 4 + Math.random() * 5, age: 0, hit: false, rests: false, rolled: 0 };
      one.object.position.copy(from);
      scene.add(one.object);
      rocks.push(one);
      if (rocks.length > MOST) remove(rocks[0]);
    },
    update(seconds) {
      for (const one of [...rocks]) {
        const { position, quaternion } = one.object;
        one.age += seconds;
        if (one.rests) {
          if (one.age > STAYS) { position.y -= seconds * 0.35; if (position.y < -0.6) remove(one); }
          continue;
        }
        one.speed.y -= GRAVITY * seconds;
        const steps = Math.max(Math.ceil(one.speed.length() * seconds / 0.18), 1);
        for (let i = 0; i < steps; i++) {
          v1.copy(position);
          position.addScaledVector(one.speed, seconds / steps);
          const wall = stops(v1, position, WIDE);
          if (wall) { // it hits a wall or a car, and drops down
            const into = one.speed.dot(wall.out);
            position.copy(wall.at);
            if (into < 0) one.speed.addScaledVector(wall.out, -1.35 * into).multiplyScalar(0.7);
            if (into < -3) { sound.play('crunch', position, 1.1, 0.6); dust(position.x, position.z, 0.7); one.hit = true; }
          }
          const me = one.hit ? null : you();
          if (me && one.speed.length() > 4) {
            const chest = me.zone('chest', v2) ?? v2.copy(me.at).setY(me.at.y - 0.35), high = position.distanceTo(me.at) < WIDE + 0.13;
            if (high || position.distanceTo(chest) < WIDE + 0.20 || (Math.hypot(position.x - me.at.x, position.z - me.at.z) < WIDE + 0.18 && position.y < me.at.y && position.y > me.at.y - 1.5)) {
              one.hit = true;
              hit(DAMAGE, high ? 'head' : 'chest', v2.copy(position).addScaledVector(one.speed, -0.2), THROWS);
              sound.play('smash', position, 1.3, 0.6);
              sound.play('thud', position, 1, 0.7);
              one.speed.multiplyScalar(0.3);
            }
          }
        }
        quaternion.premultiply(q1.setFromAxisAngle(one.spin, one.turns * seconds));
        if (position.y < WIDE * 0.72 && one.speed.y < 0 && Math.max(Math.abs(position.x), Math.abs(position.z)) < edge) {
          const fell = -one.speed.y;
          position.y = WIDE * 0.72;
          if (fell > 1.5) {
            sound.play('hoof', position, Math.min(fell / 5, 1.3), 0.8);
            sound.play('crunch', position, Math.min(fell / 8, 1), 0.7);
            dust(position.x, position.z, 0.5 + fell * 0.08);
            shake(Math.min(fell / 9, 0.8), position);
            if (fell > 3) one.hit = true;                       // after its first bounce it can't hurt you any more
          }
          one.speed.y = fell > 1.5 ? fell * 0.28 : 0;
          one.speed.x *= 0.72; one.speed.z *= 0.72;
          // from now on it rolls
          one.spin.set(one.speed.z, 0, -one.speed.x);
          if (one.spin.lengthSq() > 1e-6) one.spin.normalize();
          one.turns = Math.hypot(one.speed.x, one.speed.z) / WIDE;
          if (one.speed.length() < 0.25) { one.rests = true; one.age = 0; }
        }
        if (position.y < -8) remove(one);
      }
    },
    clear() { for (const one of [...rocks]) remove(one); for (const owner of [...inHand.keys()]) this.hold(owner, null); },
  };
}
