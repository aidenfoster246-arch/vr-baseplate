import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { clone } from './lib/utils/SkeletonUtils.js';
import { makeCoat } from './blood.js?v=7';
import { makePersonLookReal } from './looks.js?v=7';
import { makePath } from './weapons.js?v=7';

// Your hands: they open, close into a fist, and hold weapons and enemies.
const CLOSING_SPEED = 16;                                    // how fast fingers move
const KNUCKLES = new THREE.Vector3(-0.012, -0.026, -0.002);  // the front of the fist, in the left hand (the right one is mirrored)
const IS_FIST = 0.6;                                         // how far you must squeeze before it counts as a fist

/** Puts a hand on each controller. */
export function makeHands(grips, player) {
  const model = new GLTFLoader().loadAsync('./models/hand.glb');
  return grips.map((grip) => makeHand(grip, player, model));
}

function makeHand(grip, player, model) {
  const holder = new THREE.Group();
  grip.add(holder);
  const coat = makeCoat('(0.05 - p.y) / 0.10');
  const fingers = [];
  const front = new THREE.Vector3().copy(KNUCKLES);
  const path = makePath(grip, player, front, front);

  function setSide() {
    const right = grip.userData.side === 'right';
    holder.scale.x = right ? -1 : 1;
    front.x = right ? -KNUCKLES.x : KNUCKLES.x;
    path.restart();
  }
  grip.addEventListener('connected', setSide);
  setSide();

  model.then(({ scene, animations }) => {
    const copy = clone(scene);
    const poses = {};
    for (const clip of animations) {
      poses[clip.name] = {};
      for (const track of clip.tracks) {
        const [bone, what] = track.name.split('.');
        if (what === 'quaternion') poses[clip.name][bone] = new THREE.Quaternion().fromArray(track.values);
      }
    }
    copy.traverse((part) => {
      if (part.isBone && poses.Open[part.name] && part.name !== 'hand') {
        fingers.push({ bone: part, name: part.name.split('_')[0], open: poses.Open[part.name], fist: poses.Fist[part.name], hold: poses.Hold[part.name] });
      }
      if (!part.isMesh) return;
      part.frustumCulled = false;
      part.material = part.material.clone();
      if (part.material.name === 'Hand') coat.paintOn(part.material);
    });
    makePersonLookReal(copy);
    holder.add(copy);
  });

  const amounts = {};
  const goal = new THREE.Quaternion();
  const hand = {
    grip, path, coat,
    cooling: 0,
    get weapon() { return grip.userData.weapon ?? null; },
    /** Whether a punch counts right now: a closed fist, bare or with knuckle dusters. */
    get isFist() {
      const squeeze = grip.userData.gamepad?.buttons[1]?.value ?? 0;
      return grip.visible && squeeze > IS_FIST && !hand.weapon?.isLong && !grip.userData.holding;
    },
    update(seconds) {
      if (seconds <= 0) return;
      hand.cooling -= seconds;
      path.follow(seconds, true);
      const buttons = grip.userData.gamepad?.buttons;
      const squeeze = buttons?.[1]?.value ?? 0;
      const trigger = buttons?.[0]?.value ?? 0;
      const holding = grip.userData.holding;
      const closed = holding || hand.weapon?.isLong ? 'hold' : 'fist';
      for (const { bone, name, open, fist, hold } of fingers) {
        const wanted = hand.weapon ? 1 : holding ? 0.8 : name === 'index' ? Math.max(squeeze, trigger) : squeeze;
        amounts[bone.name] = THREE.MathUtils.damp(amounts[bone.name] ?? 0, wanted, CLOSING_SPEED, seconds);
        goal.slerpQuaternions(open, closed === 'hold' ? hold : fist, amounts[bone.name]);
        bone.quaternion.slerp(goal, Math.min(seconds * 24, 1));
      }
    },
  };
  return hand;
}
