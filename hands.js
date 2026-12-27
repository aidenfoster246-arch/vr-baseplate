import * as THREE from 'three';
import { makePath } from './weapons.js?v=22';

// What your hands do: whether they are a fist, and how fast they move. How they look is in me.js.
const KNUCKLES = new THREE.Vector3(-0.012, -0.026, -0.002);  // the front of the fist, in the left hand (the right one is mirrored)
const IS_FIST = 0.6;                                         // how far you must squeeze before it counts as a fist

export function makeHands(grips, player, gloved = () => false) {
  return grips.map((grip) => {
    const front = new THREE.Vector3().copy(KNUCKLES);
    const path = makePath(grip, player, front, front);
    function setSide() {
      front.x = grip.userData.side === 'right' ? -KNUCKLES.x : KNUCKLES.x;
      path.restart();
    }
    grip.addEventListener('connected', setSide);
    setSide();

    const hand = {
      grip, path,
      cooling: 0,
      get side() { return grip.userData.side; },
      get weapon() { return grip.userData.weapon ?? null; },
      /** Whether a punch counts right now: a closed, empty fist. */
      get isFist() {
        const squeeze = gloved() ? 1 : grip.userData.gamepad?.buttons[1]?.value ?? 0; // in a boxing glove it always is
        return grip.visible && !grip.userData.lost && squeeze > IS_FIST && !hand.weapon && !grip.userData.holding;
      },
      update(seconds) {
        if (seconds <= 0) return;
        hand.cooling -= seconds;
        path.follow(seconds, true);
      },
    };
    return hand;
  });
}
