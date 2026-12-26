import * as THREE from 'three';
import { makeSword } from './sword.js';

// Change these to tune how the game feels. Everything is in metres.
const WALK_SPEED = 3.5;       // metres per second at full thumbstick
const RUN_SPEED = 6;          // the same, while you hold the left trigger
const HAND_BALL_SIZE = 0.1;   // how wide the ball hands are
const BASEPLATE_SIZE = 100;   // how wide the baseplate is
const STICK_DEAD_ZONE = 0.2;  // ignore tiny thumbstick drift
const EDGE_DISTANCE = 0.3;    // stop this far from the edge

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

const ballShape = new THREE.SphereGeometry(HAND_BALL_SIZE / 2, 32, 20);
const ballMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
const sword = makeSword(scene, BASEPLATE_SIZE, makeReflections());
for (const i of [0, 1]) {
  const hand = renderer.xr.getControllerGrip(i); // follows your controller
  hand.add(new THREE.Mesh(ballShape, ballMaterial));
  player.add(hand);

  // Squeeze the grip button to pick up the sword, let go to drop it.
  hand.addEventListener('squeezestart', (event) => {
    if (sword.grab(hand)) event.data?.gamepad?.hapticActuators?.[0]?.pulse?.(0.6, 60);
  });
  hand.addEventListener('squeezeend', () => sword.letGo(hand));
  hand.addEventListener('disconnected', () => sword.letGo(hand));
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

/** The left thumbstick (or trackpad), as right/forward from -1 to 1, and whether the left trigger is held. */
function readStick() {
  for (const source of renderer.xr.getSession()?.inputSources ?? []) {
    const axes = source.gamepad?.axes;
    if (source.handedness !== 'left' || !axes) continue;
    const [x, y] = axes.length >= 4 ? [axes[2], axes[3]] : [axes[0] ?? 0, axes[1] ?? 0];
    if (Math.hypot(x, y) > STICK_DEAD_ZONE) return { right: x, forward: -y, run: source.gamepad.buttons[0]?.value > 0.5 };
  }
  return null;
}

const looking = new THREE.Vector3();
const headPosition = new THREE.Vector3();
const facing = new THREE.Euler(0, 0, 0, 'YXZ');
const turn = new THREE.Quaternion();

function walk(seconds) {
  const stick = readStick();
  if (!stick) return;

  // Walk the way you are looking, staying flat even when you look up or down.
  facing.setFromQuaternion(head.getWorldQuaternion(turn));
  looking.set(stick.right, 0, -stick.forward).applyAxisAngle(THREE.Object3D.DEFAULT_UP, facing.y);
  const step = looking.multiplyScalar((stick.run ? RUN_SPEED : WALK_SPEED) * seconds);

  // Don't walk off the edge of the baseplate.
  const limit = BASEPLATE_SIZE / 2 - EDGE_DISTANCE;
  head.getWorldPosition(headPosition);
  for (const axis of ['x', 'z']) {
    const next = headPosition[axis] + step[axis];
    if (Math.abs(next) < limit || Math.abs(next) < Math.abs(headPosition[axis])) player.position[axis] += step[axis];
  }
}

let last = 0;
renderer.setAnimationLoop((time) => {
  const seconds = Math.min((time - last) / 1000, 0.1);
  last = time;
  if (renderer.xr.isPresenting) walk(seconds);
  sword.update(seconds);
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
      sword.letGo();
      menu.hidden = false;
      head.position.set(0, 1.7, 0);
      head.rotation.set(0, 0, 0);
      fitWindow();
      checkForVR();
    });
    await renderer.xr.setSession(session);
    menu.hidden = true;
  } catch (error) {
    help.textContent = `VR could not start: ${error.message}`;
    enter.disabled = false;
  }
});

navigator.xr?.addEventListener('devicechange', checkForVR);
checkForVR();
