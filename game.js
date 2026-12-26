import * as THREE from 'three';
import { makeBlood } from './blood.js?v=6';
import { makeCrowd } from './crowd.js?v=6';
import { makeHands } from './hands.js?v=6';
import { makeHealth } from './health.js?v=6';
import { keepOffTable, makeWeapons } from './weapons.js?v=6';

// Change these to tune how the game feels. Everything is in metres.
const WALK_SPEED = 5.5;       // metres per second at full thumbstick
const RUN_SPEED = 10;         // the same, while you hold the left trigger
const TURN_SPEED = 130;       // degrees per second at full right thumbstick
const BASEPLATE_SIZE = 100;   // how wide the baseplate is
const STICK_DEAD_ZONE = 0.2;  // ignore tiny thumbstick drift
const EDGE_DISTANCE = 0.3;    // stop this far from the edge
const TABLE_GAP = 0.16;       // how close you can walk to the table
const FIRST_WAIT = 6;         // seconds you get to grab a weapon before the first enemy comes

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor'); // you are your real height
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.add(makeSky(), makeBaseplate());
scene.add(new THREE.HemisphereLight(0xdcecff, 0x77777c, 1.6));
const sun = new THREE.DirectionalLight(0xfff4e0, 2);
sun.position.set(3, 6, 2);
scene.add(sun);

// The player is a group: moving it moves your head and both hands together.
const player = new THREE.Group();
const head = new THREE.PerspectiveCamera(60, 1, 0.05, 1000);
head.position.set(0, 1.7, 0);
player.add(head);
scene.add(player);

const reflections = makeReflections();
const weapons = makeWeapons(scene, player, BASEPLATE_SIZE, reflections);
const grips = [0, 1].map((i) => {
  const grip = renderer.xr.getControllerGrip(i); // follows your controller
  player.add(grip);
  grip.addEventListener('connected', ({ data }) => {
    grip.userData.gamepad = data?.gamepad;
    grip.userData.side = data?.handedness;
  });

  // Squeeze the grip button to pick up a weapon, let go to drop it. With nothing near, squeezing makes a fist.
  grip.addEventListener('squeezestart', () => {
    if (weapons.grab(grip)) buzz(grip, 0.6, 60);
  });
  grip.addEventListener('squeezeend', () => weapons.letGo(grip));
  grip.addEventListener('disconnected', () => weapons.letGo(grip));
  return grip;
});
const hands = makeHands(grips, player);

/** Makes a controller vibrate. */
function buzz(hand, strength, milliseconds) {
  hand?.userData.gamepad?.hapticActuators?.[0]?.pulse?.(strength, milliseconds);
}

// --- The enemies, the blood and your own health
const headAt = new THREE.Vector3();
const dropAt = new THREE.Vector3();
const dropSpeed = new THREE.Vector3(0, -0.2, 0);
const blood = makeBlood(scene, BASEPLATE_SIZE, reflections);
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
const health = makeHealth(head, () => crowd.stepBack(head));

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
      const power = attack((target) => target.cutWith(weapon.path, weapon.damage));
      if (power > 0) {
        weapon.cooling = weapon.wait;
        weapon.dripping = 5;
        weapon.coat.add(0.16 + 0.22 * power);
        hands.find((hand) => hand.grip === weapon.holder)?.coat.add(0.05 * power);
        buzz(weapon.holder, 0.5 + 0.5 * power, 90);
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
}

function makeBaseplate() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const draw = tile.getContext('2d');
  draw.fillStyle = '#606064';
  draw.fillRect(0, 0, 256, 256);
  draw.fillStyle = '#96969a';
  draw.fillRect(3, 3, 250, 250);

  const grid = new THREE.CanvasTexture(tile); // one tile is one metre
  grid.colorSpace = THREE.SRGBColorSpace;
  grid.wrapS = grid.wrapT = THREE.RepeatWrapping;
  grid.repeat.set(BASEPLATE_SIZE, BASEPLATE_SIZE);
  grid.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(BASEPLATE_SIZE, BASEPLATE_SIZE),
    new THREE.MeshStandardMaterial({ map: grid, roughness: 0.9 }),
  );
  plate.rotation.x = -Math.PI / 2;
  return plate;
}

function makeSky() {
  const strip = document.createElement('canvas');
  strip.width = 2;
  strip.height = 256;
  const draw = strip.getContext('2d');
  const fade = draw.createLinearGradient(0, 0, 0, 256);
  fade.addColorStop(0, '#3f78b5');
  fade.addColorStop(0.5, '#cfe0ee');
  fade.addColorStop(0.52, '#8b8f94');
  fade.addColorStop(1, '#5d6166');
  draw.fillStyle = fade;
  draw.fillRect(0, 0, 2, 256);

  const map = new THREE.CanvasTexture(strip);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(500, 32, 32),
    new THREE.MeshBasicMaterial({ map, side: THREE.BackSide }),
  );
}

/** What shiny metal mirrors: the sky, a bright sun and two soft lights. */
function makeReflections() {
  const surroundings = new THREE.Scene();
  surroundings.add(makeSky());
  const lights = [ // direction, width in degrees, brightness
    [[3, 6, 2], 7, 60],
    [[-5, 3, 3], 22, 5],
    [[4, 2, -5], 18, 4],
  ];
  for (const [direction, width, brightness] of lights) {
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(400 * Math.tan(THREE.MathUtils.degToRad(width / 2)), 24, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(brightness) }),
    );
    light.position.set(...direction).setLength(400);
    surroundings.add(light);
  }

  const maker = new THREE.PMREMGenerator(renderer);
  const { texture } = maker.fromScene(surroundings, 0, 1, 1000);
  maker.dispose();
  return texture;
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
const headPosition = new THREE.Vector3();
const facing = new THREE.Euler(0, 0, 0, 'YXZ');
const turn = new THREE.Quaternion();

function walk(seconds) {
  const stick = readStick('left');
  if (Math.hypot(stick.x, stick.y) < STICK_DEAD_ZONE) return;

  // Walk the way you are looking, staying flat even when you look up or down.
  facing.setFromQuaternion(head.getWorldQuaternion(turn));
  looking.set(stick.x, 0, stick.y).applyAxisAngle(THREE.Object3D.DEFAULT_UP, facing.y);
  const step = looking.multiplyScalar((stick.trigger ? RUN_SPEED : WALK_SPEED) * seconds);

  // Don't walk through the table, and don't walk off the edge of the baseplate.
  const limit = BASEPLATE_SIZE / 2 - EDGE_DISTANCE;
  head.getWorldPosition(headPosition);
  for (const axis of ['x', 'z']) {
    const next = headPosition[axis] + step[axis];
    if (Math.abs(next) < limit || Math.abs(next) < Math.abs(headPosition[axis])) {
      player.position[axis] += step[axis];
      headPosition[axis] = next;
    }
  }
  keepOffTable(headPosition, player.position, TABLE_GAP);
}

/** The right thumbstick turns you around, spinning about your own head. */
function turnAround(seconds) {
  const { x } = readStick('right');
  if (Math.abs(x) < STICK_DEAD_ZONE) return;

  const before = head.getWorldPosition(headPosition).clone();
  player.rotation.y -= THREE.MathUtils.degToRad(TURN_SPEED) * x * seconds;
  player.updateMatrixWorld(true);
  head.getWorldPosition(headPosition);
  player.position.x += before.x - headPosition.x;
  player.position.z += before.z - headPosition.z;
}

let last = 0;
renderer.setAnimationLoop((time) => {
  const seconds = Math.min((time - last) / 1000, 0.1);
  last = time;
  if (renderer.xr.isPresenting) {
    turnAround(seconds);
    walk(seconds);
  }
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
      for (const grip of grips) weapons.letGo(grip);
      health.reset();
      player.position.set(0, 0, 0);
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
    health.reset();
  } catch (error) {
    help.textContent = `VR could not start: ${error.message}`;
    enter.disabled = false;
  }
});

navigator.xr?.addEventListener('devicechange', checkForVR);
checkForVR();
