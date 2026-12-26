import * as THREE from 'three';
import { makeBlood } from './blood.js?v=7';
import { makeCrowd } from './crowd.js?v=7';
import { makeHands } from './hands.js?v=7';
import { makeHealth } from './health.js?v=7';
import { keepOffTable, makeWeapons } from './weapons.js?v=7';
import { makeWorld } from './world.js?v=7';

// Change these to tune how the game feels. Everything is in metres.
const WALK_SPEED = 7.5;       // metres per second at full thumbstick
const RUN_SPEED = 14;         // the same, while you hold the left trigger
const TURN_SPEED = 190;       // degrees per second at full right thumbstick
const SPEED_UP = 11;          // how quickly you get going: higher is snappier
const SLOW_DOWN = 16;         // and how quickly you stop
const BASEPLATE_SIZE = 100;   // how wide the baseplate is
const STICK_DEAD_ZONE = 0.15;  // ignore tiny thumbstick drift
const EDGE_DISTANCE = 0.3;    // stop this far from the edge
const TABLE_GAP = 0.16;       // how close you can walk to the table
const BODY_REACH = 0.07;      // how close your hand must be to an enemy to grab him
const FIRST_WAIT = 6;         // seconds you get to grab a weapon before the first enemy comes

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor'); // you are your real height
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const world = makeWorld(scene, renderer, BASEPLATE_SIZE);

// The player is a group: moving it moves your head and both hands together.
const player = new THREE.Group();
const head = new THREE.PerspectiveCamera(60, 1, 0.05, 1000);
head.position.set(0, 1.7, 0);
player.add(head);
scene.add(player);

const weapons = makeWeapons(scene, player, BASEPLATE_SIZE);
const grips = [0, 1].map((i) => {
  const grip = renderer.xr.getControllerGrip(i); // follows your controller
  player.add(grip);
  grip.addEventListener('connected', ({ data }) => {
    grip.userData.gamepad = data?.gamepad;
    grip.userData.side = data?.handedness;
  });

  // Squeeze the grip button to grab: any part of a weapon, or any part of an enemy. With nothing near, it makes a fist.
  grip.addEventListener('squeezestart', () => grab(grip));
  grip.addEventListener('squeezeend', () => letGo(grip));
  grip.addEventListener('disconnected', () => letGo(grip));
  return grip;
});
const hands = makeHands(grips, player);

/** Makes a controller vibrate. */
function buzz(hand, strength, milliseconds) {
  hand?.userData.gamepad?.hapticActuators?.[0]?.pulse?.(strength, milliseconds);
}

const palm = new THREE.Vector3();

function grab(grip) {
  if (grip.userData.holding || grip.userData.weapon) return;
  const weapon = weapons.near(grip);
  const body = crowd.near(grip.getWorldPosition(palm), BODY_REACH);
  if (weapon && (!body || weapon.gap < Math.max(body.gap, 0) + 0.03)) {
    weapon.take();
    buzz(grip, 0.6, 60);
  } else if (body) {
    grip.userData.holding = body.take(grip);
    grip.userData.holdAt = grip.worldToLocal(palm.add(grip.userData.holding.offset));
    buzz(grip, 0.7, 70);
  }
}

function letGo(grip) {
  weapons.letGo(grip);
  grip.userData.holding?.letGo();
  grip.userData.holding = null;
}

/** What you hold of an enemy follows your hand. The harder you pull and the looser it gets, the more you feel it. */
function holdOn(time) {
  for (const grip of grips) {
    const hold = grip.userData.holding;
    if (!hold) continue;
    hold.at.copy(grip.userData.holdAt);
    grip.localToWorld(hold.at);
    if (hold.ripped) { // it came off
      hold.ripped = false;
      buzz(grip, 1, 260);
      hands.find((hand) => hand.grip === grip)?.coat.add(0.3);
    } else if (hold.pulling > 0.05 && time > (grip.userData.nextBuzz ?? 0)) {
      grip.userData.nextBuzz = time + 0.06;
      buzz(grip, Math.min(0.12 + 0.35 * hold.pulling + 0.5 * hold.torn, 1), 45);
    }
  }
}

// --- The enemies, the blood and your own health
const headAt = new THREE.Vector3();
const dropAt = new THREE.Vector3();
const dropSpeed = new THREE.Vector3(0, -0.2, 0);
const blood = makeBlood(scene, BASEPLATE_SIZE);
const crowd = makeCrowd({
  scene,
  renderer,
  blood,
  floorSize: BASEPLATE_SIZE,
  hitPlayer(damage) {
    health.hit(damage);
    for (const grip of grips) buzz(grip, 1, 160);
  },
});
const health = makeHealth(head, () => {
  for (const grip of grips) letGo(grip);
  crowd.stepBack(head);
});

/** Tries one of your attacks on everyone who can be hit, and returns how hard it landed. */
function attack(tryOn) {
  for (const target of [crowd.enemy, ...crowd.bodies]) {
    const power = target ? tryOn(target) : 0;
    if (power > 0) return power;
  }
  return 0;
}

function fight(seconds) {
  head.getWorldPosition(headAt);

  for (const weapon of weapons.all) {
    if (weapon.dangerous && weapon.cooling <= 0) {
      const power = attack((target) => target.hitWith(weapon.path, weapon));
      if (power > 0) {
        weapon.cooling = weapon.wait;
        weapon.dripping = 5;
        weapon.coat.add(0.16 + 0.22 * power);
        for (const { hand: grip } of weapon.hands) {
          hands.find((hand) => hand.grip === grip)?.coat.add(0.05 * power);
          buzz(grip, 0.5 + 0.5 * power, weapon.blunt ? 140 : 90);
        }
      }
    }
    // A bloody blade drips from its point for a while.
    if (weapon.dripping > 0) {
      weapon.dripping -= seconds;
      if (Math.random() < seconds * weapon.dripping * 2.4) {
        blood.drop(dropAt.lerpVectors(weapon.path.from, weapon.path.to, 0.55 + 0.45 * Math.random() ** 0.4), dropSpeed, 0.0025 + Math.random() * 0.002);
      }
    }
  }

  for (const hand of hands) {
    if (!hand.isFist || hand.cooling > 0) continue;
    const dusters = hand.weapon;
    const power = attack((target) => target.punchWith(hand.path, !!dusters));
    if (power > 0) {
      hand.cooling = 0.24;
      hand.coat.add((dusters ? 0.09 : 0.05) * power);
      dusters?.coat.add(0.16 * power);
      buzz(hand.grip, 0.6 + 0.4 * power, 110);
    }
  }

  crowd.update(seconds, head, headAt, renderer.xr.isPresenting && !health.knockedOut);
  crowd.enemy?.keepOut(headAt, player.position);
  health.update(seconds);
  world.follow(headAt);
}

/** One hand's thumbstick (or trackpad), from -1 to 1, and whether its trigger is held. */
function readStick(hand) {
  for (const source of renderer.xr.getSession()?.inputSources ?? []) {
    const axes = source.gamepad?.axes;
    if (source.handedness !== hand || !axes) continue;
    const [x, y] = axes.length >= 4 ? [axes[2], axes[3]] : [axes[0] ?? 0, axes[1] ?? 0];
    return { x, y, trigger: source.gamepad.buttons[0]?.value > 0.5 };
  }
  return { x: 0, y: 0, trigger: false };
}

const looking = new THREE.Vector3();
const pace = new THREE.Vector3();       // how fast you are going right now
let turning = 0;
const headPosition = new THREE.Vector3();
const facing = new THREE.Euler(0, 0, 0, 'YXZ');
const turn = new THREE.Quaternion();

/** A small push of the stick is slow and precise, all the way is full speed. */
const soften = (amount) => Math.sign(amount) * (Math.max(Math.abs(amount) - STICK_DEAD_ZONE, 0) / (1 - STICK_DEAD_ZONE)) ** 1.4;

function walk(seconds) {
  const stick = readStick('left');
  const amount = Math.min(Math.hypot(stick.x, stick.y), 1);
  looking.set(0, 0, 0);
  if (amount > STICK_DEAD_ZONE) {
    // Walk the way you are looking, staying flat even when you look up or down.
    facing.setFromQuaternion(head.getWorldQuaternion(turn));
    looking.set(stick.x, 0, stick.y).normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, facing.y)
      .multiplyScalar(soften(amount) * (stick.trigger ? RUN_SPEED : WALK_SPEED));
  }
  // You speed up and stop smoothly, but quickly.
  pace.lerp(looking, 1 - Math.exp(-seconds * (looking.lengthSq() >= pace.lengthSq() ? SPEED_UP : SLOW_DOWN)));
  if (looking.lengthSq() === 0 && pace.lengthSq() < 0.0004) return void pace.set(0, 0, 0);

  // Don't walk through the table, and don't walk off the edge of the baseplate.
  const limit = BASEPLATE_SIZE / 2 - EDGE_DISTANCE;
  head.getWorldPosition(headPosition);
  const steps = Math.ceil(pace.length() * seconds / 0.1); // small steps, so you can't run through the table
  for (let i = 0; i < steps; i++) {
    for (const axis of ['x', 'z']) {
      const step = pace[axis] * seconds / steps;
      const next = headPosition[axis] + step;
      if (Math.abs(next) < limit || Math.abs(next) < Math.abs(headPosition[axis])) {
        player.position[axis] += step;
        headPosition[axis] = next;
      } else pace[axis] = 0;
    }
    if (keepOffTable(headPosition, player.position, TABLE_GAP)) {
      player.updateMatrixWorld(true);
      head.getWorldPosition(headPosition);
    }
  }
}

/** The right thumbstick turns you around, spinning about your own head. */
function turnAround(seconds) {
  turning += (soften(readStick('right').x) * TURN_SPEED - turning) * (1 - Math.exp(-seconds * 18));
  if (Math.abs(turning) < 0.5) return;

  const before = head.getWorldPosition(headPosition).clone();
  player.rotation.y -= THREE.MathUtils.degToRad(turning) * seconds;
  player.updateMatrixWorld(true);
  head.getWorldPosition(headPosition);
  player.position.x += before.x - headPosition.x;
  player.position.z += before.z - headPosition.z;
}

/** If the headset can't keep up, the shadows get simpler until it can. */
const steady = { frames: 0, time: 0, level: 0 };
function stayFast(delta) {
  if (!renderer.xr.isPresenting || delta > 0.25) return;
  steady.frames += 1;
  steady.time += delta;
  if (steady.time < 2.5) return;
  const wanted = 1 / (renderer.xr.getSession()?.frameRate || 72);
  if (steady.time / steady.frames > wanted * 1.22 && steady.level < 3) world.setDetail(++steady.level);
  steady.frames = steady.time = 0;
}

let last = 0;
renderer.setAnimationLoop((time) => {
  const seconds = Math.min((time - last) / 1000, 0.1);
  stayFast((time - last) / 1000);
  last = time;
  if (renderer.xr.isPresenting) {
    turnAround(seconds);
    walk(seconds);
    player.updateMatrixWorld(true);
  }
  holdOn(time / 1000);
  weapons.update(seconds, headAt);
  for (const hand of hands) hand.update(seconds);
  fight(seconds);
  blood.update(seconds);
  renderer.render(scene, head);
});

function fitWindow() {
  if (renderer.xr.isPresenting) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  head.aspect = innerWidth / innerHeight;
  head.updateProjectionMatrix();
}
addEventListener('resize', fitWindow);
fitWindow();

/** While you look at the menu, the first enemy stands next to it and waits. */
function showEnemyAtMenu() {
  crowd.stand(headAt.set(0, 1.7, 0), Math.PI - 0.5, 3.6, 1e9);
}
showEnemyAtMenu();

// --- The Enter VR button
const menu = document.getElementById('menu');
const enter = document.getElementById('enter');
const help = document.getElementById('help');
const controls = help.textContent;

async function checkForVR() {
  const ready = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  enter.disabled = !ready;
  enter.textContent = ready ? 'Enter VR' : 'No VR headset found';
  help.textContent = ready ? controls : 'Open this page in the web browser inside your VR headset.';
}

enter.addEventListener('click', async () => {
  enter.disabled = true;
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'] });
    session.addEventListener('end', () => {
      for (const grip of grips) letGo(grip);
      health.reset();
      player.position.set(0, 0, 0);
      pace.set(0, 0, 0);
      turning = 0;
      player.rotation.set(0, 0, 0);
      showEnemyAtMenu();
      menu.hidden = false;
      head.position.set(0, 1.7, 0);
      head.rotation.set(0, 0, 0);
      fitWindow();
      checkForVR();
    });
    await renderer.xr.setSession(session);
    menu.hidden = true;
    crowd.stand(head.getWorldPosition(headAt), Math.PI, 8, FIRST_WAIT);
    blood.warmUp();
    renderer.compile(scene, head); // get everything ready, also what is behind you
    health.reset();
  } catch (error) {
    help.textContent = `VR could not start: ${error.message}`;
    enter.disabled = false;
  }
});

navigator.xr?.addEventListener('devicechange', checkForVR);
checkForVR();
