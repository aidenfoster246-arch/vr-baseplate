import * as THREE from 'three';

// Your real hands, without controllers. The headset sees where the joints of your fingers are. From those come the same things
// a controller tells the game: where your hand is, how far it is closed, and a thumbstick that you make by pinching.
// Everything is in metres and seconds.
const CLOSES = 0.56;           // your fist is closed when your fingers are bent this far (0 is straight, 1 is a tight fist),
const OPENS = 0.34;            // and open again when they are straighter than this
const OPEN_FOR = 0.09;         // for at least this long, so one bad picture of the camera doesn't drop your weapon
const PINCHES = 0.019;         // thumb and index finger touch: this far apart, or less
const PINCH_ENDS = 0.036;
const PINCH_REACH = 0.11;      // how far from your palm something can be to take it between your fingers
const LOST_FOR = 1.2;          // seconds a hand stays where it was when the cameras can't see it
const DEAD_ZONE = 0.022;       // how far you pull before you start to move
const FULL_PULL = 0.095;       // how far you pull for full speed walking,
const RUN_PULL = 0.15;         // and for running
const TURN_PULL = 0.085;       // to the side, for turning as fast as you can

const FINGERS = { thumb: 'thumb', index: 'index-finger', middle: 'middle-finger', ring: 'ring-finger', pinky: 'pinky-finger' };
const JOINTS = {};
for (const [short, long] of Object.entries(FINGERS)) {
  JOINTS[short] = short === 'thumb' ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'].map((one) => `${long}-${one}`)
    : ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'].map((one) => `${long}-${one}`);
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const m1 = new THREE.Matrix4();
const q1 = new THREE.Quaternion();
const clamp = THREE.MathUtils.clamp;

/** A place and a direction made from four points of a hand: wrist, and the knuckles of the index, middle and little finger. */
export function handFrame(wrist, index, middle, pinky, target) {
  const ahead = v1.subVectors(middle, wrist).normalize();
  const across = v2.subVectors(index, pinky);
  across.addScaledVector(ahead, -across.dot(ahead)).normalize();
  return target.makeBasis(v3.crossVectors(ahead, across), ahead, across).setPosition(wrist);
}

/**
 * `grips` are the places of your hands in the game, `gripIn(side)` tells where a grip is inside a hand (seen from `handFrame`),
 * and `grab(grip)` and `letGo(grip)` are called when you close and open your hand. `near(grip)` is whether there is something to grab,
 * and `busy()` whether the wheel of your watch is open: then a pinch of your right hand picks, and pulling it turns the wheel.
 */
export function makeRealHands({ renderer, player, head, grips, gripIn, grab, letGo, near, busy }) {
  const hands = grips.map((grip, i) => {
    const space = renderer.xr.getHand(i);
    const marker = makeMarker();
    player.add(marker.group);
    const hand = {
      grip, space, marker, side: null, seen: false, lost: 0, curl: 0, index: 0, closed: false, openFor: 0,
      pinching: false, holds: false, pulls: false, from: new THREE.Vector3(), pinchAt: new THREE.Vector3(), moved: 0,
      joints: {}, bends: {}, buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false })), axes: [0, 0, 0, 0],
    };
    grip.addEventListener('connected', ({ data }) => {
      hand.side = data?.handedness;
      grip.userData.isHand = !!data?.hand;
      grip.userData.bends = null;
      if (!data?.hand) return;
      grip.userData.gamepad = { buttons: hand.buttons, axes: hand.axes };
      hand.closed = hand.pinching = hand.holds = hand.pulls = hand.seen = false;
      hand.lost = 9;
    });
    grip.addEventListener('disconnected', () => {
      grip.userData.isHand = false;
      grip.userData.bends = null;
      hand.pulls = hand.pinching = hand.closed = hand.seen = false;
      marker.group.visible = false;
    });
    return hand;
  });

  const at = (hand, name) => hand.space.joints[name]?.position;

  /** How far a finger is bent, from 0 (straight) to 1 (its tip is in your palm). */
  function bent(hand, finger) {
    const [knuckle, second, third, tip] = JOINTS[finger].map((name) => at(hand, name));
    const long = knuckle.distanceTo(second) + second.distanceTo(third) + third.distanceTo(tip);
    return clamp((0.97 - knuckle.distanceTo(tip) / long) / 0.55, 0, 1);
  }

  function look(hand, seconds) {
    const { grip, space } = hand;
    const wrist = space.joints.wrist;
    hand.seen = !!space.visible && !!wrist?.visible && !!space.joints['index-finger-tip'];
    if (!hand.seen) {
      hand.lost += seconds;
      grip.visible = hand.lost < LOST_FOR; // for a moment it stays where it was
      if (hand.lost > LOST_FOR) hand.pulls = hand.pinching = false;
      return;
    }
    hand.lost = 0;

    // where the hand is
    const inHand = gripIn(hand.side);
    if (!inHand) return;
    const frame = handFrame(wrist.position, at(hand, JOINTS.index[0]), at(hand, JOINTS.middle[0]), at(hand, JOINTS.pinky[0]), m1);
    // your hand can be longer than the one in the game: then your knuckles are in the right place, and not your wrist
    v1.subVectors(at(hand, JOINTS.middle[0]), wrist.position);
    frame.setPosition(v2.copy(at(hand, JOINTS.middle[0])).addScaledVector(v1.normalize(), -inHand.long));
    const unframe = frame.clone().invert();
    grip.matrix.multiplyMatrices(frame, inHand);
    grip.matrix.decompose(grip.position, grip.quaternion, grip.scale);
    grip.matrixWorldNeedsUpdate = true;
    grip.visible = true;
    // which way every finger bone points, seen from the hand
    for (const finger of Object.keys(JOINTS)) {
      for (let k = 0; k < 3; k++) {
        const way = (hand.bends[`${finger}_0${k + 1}`] ??= new THREE.Vector3());
        way.subVectors(at(hand, JOINTS[finger][k + 1]), at(hand, JOINTS[finger][k])).transformDirection(unframe);
      }
    }
    grip.userData.bends = hand.bends;

    // how far it is closed: the last three fingers, because you point with the index finger and the thumb hides
    const curl = (bent(hand, 'middle') + bent(hand, 'ring') + bent(hand, 'pinky')) / 3;
    hand.curl = THREE.MathUtils.damp(hand.curl, curl, 38, seconds);
    hand.index = THREE.MathUtils.damp(hand.index, bent(hand, 'index'), 38, seconds);

    // a pinch: the tips of your thumb and index finger touch, while your other fingers are not a fist
    const thumb = at(hand, JOINTS.thumb[3]), tip = at(hand, JOINTS.index[3]);
    const apart = thumb.distanceTo(tip);
    hand.pinchAt.lerpVectors(thumb, tip, 0.5);
    if (!hand.pinching && apart < PINCHES && hand.curl < CLOSES) startPinch(hand);
    else if (hand.pinching && (apart > PINCH_ENDS || hand.curl > 0.8)) endPinch(hand);

    if (!hand.closed && hand.curl > CLOSES && !hand.pulls) {
      hand.closed = true;
      hand.openFor = 0;
      if (!hand.holds) grab(grip);
    } else if (hand.closed) {
      hand.openFor = hand.curl < OPENS ? hand.openFor + seconds : 0;
      if (hand.openFor > OPEN_FOR) {
        hand.closed = false;
        letGo(grip);
      }
    }
  }

  function startPinch(hand) {
    hand.pinching = true;
    hand.moved = 0;
    hand.from.copy(hand.pinchAt);
    hand.since = 0;
    hand.menu = hand.side === 'right' && busy();
    if (hand.closed || hand.menu || hand.grip.userData.weapon || hand.grip.userData.holding) return;
    // something small between your fingers, or nothing: then you pull yourself through the world
    if (near(hand.grip)) { hand.holds = true; grab(hand.grip, PINCH_REACH); }
    else hand.pulls = true;
  }

  function endPinch(hand) {
    if (hand.menu && hand.moved < 0.016 && hand.since < 0.7) hand.picks = true; // a short pinch without pulling
    hand.menu = false;
    hand.pinching = hand.pulls = false;
    if (hand.holds) {
      hand.holds = false;
      if (!hand.closed) letGo(hand.grip);
    }
  }

  const gaze = new THREE.Vector3();
  /** Turns the pull of a pinch into a thumbstick. The left hand walks, the right hand turns you. */
  function steer(hand, seconds) {
    const { buttons, axes } = hand;
    buttons[1].value = hand.closed ? Math.max(hand.curl, 0.7) : hand.curl * 0.9;
    buttons[1].pressed = hand.closed;
    axes[2] = axes[3] = 0;
    buttons[0].value = 0;
    hand.marker.group.visible = hand.pulls;
    if (!hand.pulls) return;
    v1.subVectors(hand.pinchAt, hand.from);
    hand.moved = Math.max(hand.moved, v1.length());
    // seen from where you look, on the floor
    gaze.set(0, 0, -1).applyQuaternion(head.quaternion);
    const yaw = Math.atan2(-gaze.x, -gaze.z);
    v2.copy(v1).setY(0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw);
    const far = v2.length();
    if (hand.side === 'left') {
      const push = clamp((far - DEAD_ZONE) / (FULL_PULL - DEAD_ZONE), 0, 1);
      if (push > 0) { axes[2] = v2.x / far * (0.15 + 0.85 * push); axes[3] = v2.z / far * (0.15 + 0.85 * push); }
      buttons[0].value = far > RUN_PULL ? 1 : 0;
    } else {
      const push = clamp((Math.abs(v2.x) - DEAD_ZONE) / (TURN_PULL - DEAD_ZONE), 0, 1);
      axes[2] = push > 0 ? Math.sign(v2.x) * (0.15 + 0.85 * push) : 0;
      axes[3] = 0;
    }
    hand.marker.show(hand.from, hand.pinchAt, seconds);
  }

  return {
    hands,
    /** Whether a side is a real hand right now. */
    isReal(side) { return hands.some((hand) => hand.side === side && hand.grip.userData.isHand); },
    of(side) { return hands.find((hand) => hand.side === side && hand.grip.userData.isHand) ?? null; },
    /** What the right hand does with the wheel of the watch, in the form of a thumbstick. `drag` is how far you pull it up. */
    wheel() {
      const hand = this.of('right');
      if (!hand) return null;
      const stick = { x: 0, y: 0, trigger: !!hand.picks, drag: null, real: true };
      hand.picks = false;
      if (hand.pinching && hand.menu) {
        v1.subVectors(hand.pinchAt, hand.from);
        hand.moved = Math.max(hand.moved, v1.length());
        gaze.set(0, 0, -1).applyQuaternion(head.quaternion);
        const aside = v1.x * -gaze.z + v1.z * gaze.x; // to the right, seen from where you look
        if (hand.moved > 0.012) stick.drag = hand.pinchAt.y - (hand.lastY ?? hand.pinchAt.y);
        if (Math.abs(aside) > 0.05 && Math.abs(aside) > Math.abs(v1.y) * 1.6) { stick.x = Math.sign(aside); hand.from.copy(hand.pinchAt); }
        hand.lastY = hand.pinchAt.y;
      } else hand.lastY = null;
      return stick;
    },
    /** Call this first in every frame. */
    update(seconds) {
      for (const hand of hands) {
        if (!hand.grip.userData.isHand) continue;
        hand.since = (hand.since ?? 0) + seconds;
        look(hand, seconds);
        steer(hand, seconds);
      }
    },
  };
}

/** A small ring where you started to pull, and a line to your fingers, so you can see how far you pull. */
function makeMarker() {
  const group = new THREE.Group();
  group.visible = false;
  const look = new THREE.MeshBasicMaterial({ color: '#c4e06a', transparent: true, opacity: 0.85, toneMapped: false, fog: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(DEAD_ZONE, 0.0016, 6, 28).rotateX(Math.PI / 2), look);
  const line = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0014, 1, 6).rotateX(Math.PI / 2), look);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 12, 8), look);
  group.add(ring, line, dot);
  return {
    group,
    show(from, to) {
      ring.position.copy(from);
      dot.position.copy(to);
      const long = v4.subVectors(to, from).length();
      line.visible = long > 0.006;
      line.position.lerpVectors(from, to, 0.5);
      if (line.visible) line.quaternion.copy(q1.setFromUnitVectors(v3.set(0, 0, 1), v4.divideScalar(long)));
      line.scale.set(1, 1, long);
    },
  };
}
