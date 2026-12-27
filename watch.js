import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';

// The watch on your left wrist. Look at it and a scroll wheel appears above it, with a page for the weapons, one for the enemies
// and one to play online. Turn it with the right thumbstick or with your right hand, and pick with the right trigger, or by pinching.
// Everything is in metres and seconds.
const TALL = 0.036;            // one item on the wheel
const WIDE = 0.150;
const FOLLOWS = 15;            // how quickly the wheel follows your wrist
const TOUCH = 0.024;           // how close your finger must be to turn the wheel by hand
// the middle of the watch's screen on your body in its rest pose, and which way it faces
const CENTER = new THREE.Vector3(0.52857, 1.21694, 0.18162);
const OUT = new THREE.Vector3(0.72935, 0.68155, -0.05946);
// which way is right and up on the screen, and half of its size
const RIGHT = new THREE.Vector3(0.50668, -0.47972, 0.71635).divideScalar(2 * 0.01874);
const UPWARDS = new THREE.Vector3(0.4597, -0.5526, -0.69521).divideScalar(2 * 0.01742);
const INK = '#eef2e6', SOFT = '#9fb0a4', LIGHT = '#c4e06a', DARK = '#11181a', PLATE = '#1d282b';
const FONT = 'system-ui, Roboto, "Segoe UI", sans-serif';

/**
 * `pages` are the wheels: { title, sheet, across, cell, items: [{ name, note, bars }] }, where `sheet` is a picture with one
 * cell per item, `across` how many are next to each other and `cell` how big they are. `picked(page, item)` is called when you pick something, and returns what the watch should say.
 * `pointed(page, item)` is called when the wheel stops at something, and `now()` tells what you hold.
 */
export function makeWatch({ scene, me, head, buzz, pages, picked, pointed, now }) {
  // ---------------------------------------------------------------- the watch itself
  const face = picture(256, 240);
  const onWrist = new THREE.Group();
  me.putOn('lowerarm_twist_l', onWrist);
  new GLTFLoader().load('./models/watch.glb', ({ scene: model }) => {
    model.traverse((part) => {
      if (!part.isMesh) return;
      part.castShadow = part.receiveShadow = true;
      if (part.material.name !== 'Screen') return;
      part.material = new THREE.MeshBasicMaterial({ map: face.texture, toneMapped: false });
      part.updateWorldMatrix(true, false);
      const { position } = part.geometry.attributes, uv = [], at = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        at.fromBufferAttribute(position, i).applyMatrix4(part.matrixWorld).sub(CENTER);
        uv.push(0.5 + at.dot(RIGHT), 0.5 + at.dot(UPWARDS));
      }
      part.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    });
    onWrist.add(model);
  });

  let shown = '';
  function drawFace() {
    const time = new Date();
    const clock = `${time.getHours()}:${String(time.getMinutes()).padStart(2, '0')}`;
    const what = now();
    if (shown === clock + what) return;
    shown = clock + what;
    const { pen } = face;
    pen.fillStyle = '#0c1112';
    pen.fillRect(0, 0, 256, 240);
    pen.fillStyle = '#aebf8c';
    pen.beginPath();
    pen.roundRect(22, 34, 212, 172, 14);
    pen.fill();
    pen.fillStyle = '#18200f';
    pen.textAlign = 'center';
    pen.font = `700 74px ${FONT}`;
    pen.fillText(clock, 128, 116);
    pen.font = `600 ${fit(pen, what, 196, 30, 600)}px ${FONT}`;
    pen.fillText(what, 128, 172);
    face.texture.needsUpdate = true;
  }

  // ---------------------------------------------------------------- the scroll wheel
  const board = new THREE.Group();
  board.visible = false;
  scene.add(board);
  const wheels = pages.map((page) => makeWheel(page));
  for (const { group } of wheels) board.add(group);

  const top = picture(512, 92), bottom = picture(512, 84);
  const label = (one, y, tall) => {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(WIDE, tall), new THREE.MeshBasicMaterial({ map: one.texture, toneMapped: false, fog: false }));
    plane.position.set(0, y, -0.03);
    board.add(plane);
  };
  label(top, 0.100, WIDE * 92 / 512);
  label(bottom, -0.099, WIDE * 84 / 512);

  // the frame around what you point at
  const frame = new THREE.Group();
  const line = new THREE.MeshBasicMaterial({ color: LIGHT, toneMapped: false, fog: false });
  for (const [x, y, w, h] of [[0, 1, 1, 0], [0, -1, 1, 0], [1, 0, 0, 1], [-1, 0, 0, 1]]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w ? WIDE + 0.004 : 0.0022, h ? TALL + 0.004 : 0.0022, 0.0022), line);
    bar.position.set(x * (WIDE / 2 + 0.001), y * (TALL / 2 + 0.001), 0.0025);
    frame.add(bar);
  }
  board.add(frame);

  let page = 0;
  let open = 0;                // from 0 to 1 while it appears
  let wanted = false;
  let looked = 0;              // how long you have been looking at it, or away from it
  let pinned = false;          // opened with the button
  let flip = 1;                // from 0 to 1 when the page changes
  let message = '', messageFor = 0;
  let real = false;            // you use your real hands, without controllers
  let dragged = false;
  let held = true;             // the trigger has to be let go before it can pick something
  let pushing = 0, waiting = 0, sideways = false, button = false, touching = null, still = 0;

  const tab = 500 / pages.length;
  const drawTop = () => {
    const { pen } = top;
    pen.fillStyle = DARK;
    pen.fillRect(0, 0, 512, 92);
    pages.forEach(({ title }, i) => {
      const on = i === page;
      pen.fillStyle = on ? LIGHT : PLATE;
      pen.beginPath();
      pen.roundRect(8 + i * tab, 10, tab - 5, 72, 12);
      pen.fill();
      pen.fillStyle = on ? DARK : SOFT;
      pen.textAlign = 'center';
      pen.font = `700 ${fit(pen, title, tab - 22, 38, 700)}px ${FONT}`;
      pen.fillText(title, 6 + (i + 0.5) * tab, 58);
    });
    top.texture.needsUpdate = true;
  };
  const drawBottom = () => {
    const { pen } = bottom;
    pen.fillStyle = DARK;
    pen.fillRect(0, 0, 512, 84);
    const text = message || (real ? 'pinch: pick    pinch and pull: turn' : 'stick: turn    trigger: pick');
    pen.fillStyle = message ? LIGHT : SOFT;
    pen.textAlign = 'center';
    pen.font = `600 ${fit(pen, text, 490, 32, 600)}px ${FONT}`;
    pen.fillText(text, 256, 53);
    bottom.texture.needsUpdate = true;
  };
  drawTop();
  drawBottom();

  function say(text) {
    message = text;
    messageFor = 2.4;
    drawBottom();
  }

  function turnPage(to) {
    if (to === page || to < 0 || to >= pages.length) return;
    page = to;
    flip = 0;
    touching = null;
    drawTop();
    buzz('right', 0.4, 30);
  }

  function pick() {
    const wheel = wheels[page];
    const text = picked(page, wheel.items[wheel.chosen]);
    if (text) say(text);
    buzz('right', 0.8, 70);
    buzz('left', 0.4, 50);
  }

  const center = new THREE.Vector3(), out = new THREE.Vector3(), eyes = new THREE.Vector3(), gaze = new THREE.Vector3(), way = new THREE.Vector3();
  const goal = new THREE.Vector3(), finger = new THREE.Vector3(), matrix = new THREE.Matrix4(), turn = new THREE.Quaternion();

  /** Whether you are looking at your watch, or at the wheel when it is open. */
  function looking() {
    way.subVectors(center, eyes);
    const far = way.length();
    way.divideScalar(far);
    const faces = -out.dot(way);
    if (!wanted) return far < 0.8 && faces > 0.6 && gaze.dot(way) > (real ? 0.9 : 0.8); // you look at your bare hands a lot, so then you have to look right at it
    const atWatch = gaze.dot(way);
    const atWheel = gaze.dot(way.subVectors(board.position, eyes).normalize());
    return far < 1 && faces > 0.15 && Math.max(atWatch, atWheel) > 0.74;
  }

  function placeBoard(seconds, first) {
    way.subVectors(center, eyes);
    if (pinned && (way.length() > 0.8 || gaze.dot(way.normalize()) < 0.6)) goal.copy(eyes).addScaledVector(gaze, 0.5); // your wrist is out of sight
    else goal.copy(center).addScaledVector(UP, 0.155).addScaledVector(way.subVectors(eyes, center).normalize(), 0.02);
    if (first) board.position.copy(goal);
    else board.position.lerp(goal, 1 - Math.exp(-seconds * FOLLOWS));
    turn.setFromRotationMatrix(matrix.lookAt(eyes, board.position, UP));
    if (first) board.quaternion.copy(turn);
    else board.quaternion.slerp(turn, 1 - Math.exp(-seconds * FOLLOWS));
    const grow = open * open * (3 - 2 * open);
    board.scale.setScalar(Math.max(grow, 0.001));
    board.updateMatrixWorld(true);
  }

  /** Your right finger turns the wheel when it touches it, and taps the titles. */
  function touch(seconds) {
    const tip = me.bones.index_03_r;
    if (!tip) return;
    finger.set(0, 0.02, 0).applyMatrix4(tip.matrixWorld);
    board.worldToLocal(finger);
    const wheel = wheels[page];
    if (Math.abs(finger.y - 0.1) < 0.018 && Math.abs(finger.z + 0.03) < 0.02 && Math.abs(finger.x) < WIDE / 2) turnPage(Math.floor((finger.x / WIDE + 0.5) * pages.length));
    const y = finger.y, z = finger.z + wheel.radius;
    const near = Math.abs(finger.x) < WIDE / 2 + 0.02 && z > wheel.radius * 0.35 && Math.hypot(y, z) < wheel.radius + TOUCH;
    if (!near) {
      touching = null;
      return;
    }
    const angle = Math.atan2(y, z);
    if (touching !== null) {
      const moved = (angle - touching) / wheel.step;
      wheel.at += moved;
      wheel.speed = THREE.MathUtils.lerp(wheel.speed, moved / Math.max(seconds, 0.001), 0.4);
      wheel.goal = Math.round(wheel.at + wheel.speed * 0.12);
    }
    touching = angle;
  }

  function steer(seconds, stick) {
    const wheel = wheels[page];
    // your real hand pulls the wheel
    dragged = stick.drag != null;
    if (dragged) {
      wheel.at += stick.drag / TALL * 1.15;
      wheel.goal = Math.round(wheel.at);
    }
    // sideways: another page
    if (Math.abs(stick.x) > 0.65 && Math.abs(stick.x) > Math.abs(stick.y) * 1.3) {
      if (!sideways) turnPage(page + Math.sign(stick.x));
      sideways = true;
    } else if (Math.abs(stick.x) < 0.35) sideways = false;
    // up and down: turn the wheel, faster when you push further
    const push = Math.abs(stick.y) > 0.4 && !sideways ? Math.sign(stick.y) : 0;
    if (push && push !== pushing) {
      wheel.goal += push;
      waiting = 0.34;
    } else if (push) {
      waiting -= seconds;
      while (waiting <= 0) {
        wheel.goal += push;
        waiting += THREE.MathUtils.mapLinear(Math.min(Math.abs(stick.y), 1), 0.4, 1, 0.22, 0.085);
      }
    }
    pushing = push;
    if (stick.trigger && !held) pick();
    held = stick.trigger;
  }

  drawFace();
  return {
    board, wheels, onWrist,
    /** Whether the wheel is open. Then the right thumbstick turns the wheel, and not you. */
    get open() { return wanted; },
    get page() { return page; },
    get message() { return message; },
    say, turnPage,
    /** Other items on one of the pages. The wheel only goes back to the first one when it is about something else now. */
    change(which, items) {
      const wheel = wheels[which], same = items[0]?.key === wheel.items[0]?.key;
      wheel.set(items, same);
    },
    /** `stick` is the right thumbstick with its trigger, and `press` whether you press the X button. */
    update(seconds, playing, stick, press) {
      drawFace();
      if (!playing || !me.ready) {
        wanted = pinned = false;
        open = 0;
        board.visible = false;
        return;
      }
      head.getWorldPosition(eyes);
      gaze.set(0, 0, -1).applyQuaternion(head.getWorldQuaternion(turn));
      const wrist = me.bones.lowerarm_twist_l;
      center.copy(CENTER).applyMatrix4(matrix.multiplyMatrices(wrist.matrixWorld, onWrist.matrix));
      out.copy(OUT).transformDirection(matrix);

      if (press && !button) {
        pinned = !wanted;
        wanted = pinned;
        looked = pinned ? 0 : -1.5; // closed with the button: it doesn't open again at once
        if (wanted) held = true;
      }
      button = press;
      if (!!stick.real !== real) { real = !!stick.real; drawBottom(); }
      if (!pinned) {
        const agrees = looking() === wanted;
        looked = agrees ? Math.min(looked + seconds * 4, 0) : looked + seconds;
        if (looked > (wanted ? 0.35 : real ? 0.35 : 0.2)) {
          wanted = !wanted;
          looked = 0;
          held = true;
          if (wanted) buzz('left', 0.35, 40);
        }
      }
      const first = open === 0;
      open = THREE.MathUtils.clamp(open + (wanted ? seconds : -seconds) / 0.16, 0, 1);
      board.visible = open > 0;
      if (!board.visible) return;
      placeBoard(seconds, first);

      if (messageFor > 0 && (messageFor -= seconds) <= 0) {
        message = '';
        drawBottom();
      }
      flip = Math.min(flip + seconds / 0.16, 1);
      wheels.forEach((wheel, i) => { wheel.group.visible = i === page; });
      const wheel = wheels[page];
      wheel.group.scale.y = 0.15 + 0.85 * flip;
      if (wanted) {
        touch(seconds);
        steer(seconds, stick);
      }
      const before = wheel.chosen;
      wheel.update(seconds, touching !== null || dragged);
      if (wheel.chosen !== before) { // a click for every item that goes by
        buzz('right', 0.3, 14);
        buzz('left', 0.12, 12);
        still = 0;
      } else if ((still += seconds) > 0.15 && still - seconds <= 0.15) pointed(page, wheel.items[wheel.chosen]);
    },
  };
}

const UP = new THREE.Vector3(0, 1, 0);

/** A picture you can draw on. */
function picture(wide, tall) {
  const canvas = document.createElement('canvas');
  canvas.width = wide;
  canvas.height = tall;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { canvas, texture, pen: canvas.getContext('2d') };
}

/** The biggest letters that still fit. */
function fit(pen, text, wide, most, weight) {
  let size = most;
  do pen.font = `${weight} ${size}px ${FONT}`; while (pen.measureText(text).width > wide && --size > 12);
  return size;
}

const SLOTS = 15;             // how many items fit around the wheel at once. With more, they change at the back, where you don't see it

/** A wheel with one item next to the other all the way round. */
function makeWheel(page) {
  let { items } = page;
  const { sheet, across, cell } = page;
  const step = Math.PI * 2 / SLOTS;
  const radius = TALL / 2 / Math.tan(step / 2);
  const rows = Math.ceil(Math.max(items.length, page.most ?? 0) / 2);
  const { canvas, texture, pen } = picture(1024, rows * 128);

  const drawItem = (image) => (item, i) => {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 128;
    pen.fillStyle = DARK;
    pen.fillRect(x, y, 512, 128);
    pen.fillStyle = PLATE;
    pen.fillRect(x + 3, y + 5, 506, 118);
    pen.textAlign = 'left';
    const [wide, tall] = cell ?? [1, 1];
    const from = image && [(i % across) * wide, Math.floor(i / across) * tall, wide, tall];
    if (item.big) { // a number or a letter
      pen.textAlign = 'center';
      pen.fillStyle = INK;
      pen.font = `800 88px ${FONT}`;
      pen.fillText(item.name, x + 256, y + 96);
    } else if (item.bars) { // somebody: his face, his name, and how strong he is
      if (image) pen.drawImage(image, ...from, x + 8, y + 9, 110, 110);
      pen.fillStyle = INK;
      pen.font = `700 ${fit(pen, item.name, 366, 42, 700)}px ${FONT}`;
      pen.fillText(item.name, x + 134, y + 53);
      item.bars.forEach(([name, amount], k) => {
        const at = x + 134 + k * 124;
        pen.fillStyle = SOFT;
        pen.font = `600 22px ${FONT}`;
        pen.fillText(name, at, y + 86);
        pen.fillStyle = '#34433f';
        pen.fillRect(at, y + 96, 108, 11);
        pen.fillStyle = LIGHT;
        pen.fillRect(at, y + 96, 108 * amount, 11);
      });
    } else {
      const room = sheet ? 218 : 470;
      if (image) pen.drawImage(image, ...from, x + 246, y + 21, 258, 258 * tall / wide);
      pen.fillStyle = item.on ? LIGHT : INK;
      pen.font = `700 ${fit(pen, item.name, room, 39, 700)}px ${FONT}`;
      pen.fillText(item.name, x + 18, y + 60);
      pen.fillStyle = SOFT;
      pen.font = `500 ${fit(pen, item.note ?? '', room, 27, 500)}px ${FONT}`;
      pen.fillText(item.note ?? '', x + 18, y + 97);
    }
  };
  let image = null;
  if (sheet) {
    const loading = new Image();
    loading.onload = () => { image = loading; items.forEach(drawItem(image)); texture.needsUpdate = true; };
    loading.src = sheet;
  }

  // the items, bent around the wheel
  const places = [], ways = [], uvs = [], corners = [];
  for (let i = 0; i < SLOTS; i++) {
    for (let k = 0; k <= 4; k++) {
      const angle = -(i * step) + (0.5 - k / 4) * step;
      for (const side of [0, 1]) {
        places.push((side - 0.5) * WIDE, Math.sin(angle) * radius, Math.cos(angle) * radius);
        ways.push(0, Math.sin(angle), Math.cos(angle));
        uvs.push(0, 0);
      }
      const n = i * 10 + k * 2;
      if (k < 4) corners.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  shape.setAttribute('normal', new THREE.Float32BufferAttribute(ways, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shape.setIndex(corners);
  let turnedTo = null;
  /** Puts the right items on the wheel around the one in the middle. */
  function fill(middle) {
    turnedTo = middle;
    const { uv } = shape.attributes;
    for (let n = middle - 7; n <= middle + 7; n++) {
      const slot = THREE.MathUtils.euclideanModulo(n, SLOTS), i = THREE.MathUtils.euclideanModulo(n, items.length);
      const x = (i % 2) * 512, y = Math.floor(i / 2) * 128;
      for (let k = 0; k <= 4; k++) for (const side of [0, 1]) uv.setXY(slot * 10 + k * 2 + side, (x + side * 512) / canvas.width, 1 - (y + k / 4 * 128) / canvas.height);
    }
    uv.needsUpdate = true;
  }
  items.forEach(drawItem(null));
  fill(0);
  const look = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, fog: false });
  look.onBeforeCompile = (shader) => { // it gets darker where it turns away from you
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vFront;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFront = normalize(normalMatrix * normal).z;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFront;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= 0.10 + 0.90 * smoothstep(0.35, 0.97, vFront);');
  };
  const wheel = new THREE.Mesh(shape, look);

  // the metal sides, with ridges for your finger
  const ridges = new THREE.CylinderGeometry(radius + 0.004, radius + 0.004, 0.011, 180, 1);
  const spots = ridges.attributes.position;
  for (let i = 0; i < spots.count; i++) {
    const far = Math.hypot(spots.getX(i), spots.getZ(i));
    if (far > 0.001 && i % 2) spots.setXYZ(i, spots.getX(i) * 0.975, spots.getY(i), spots.getZ(i) * 0.975);
  }
  ridges.rotateZ(Math.PI / 2);
  ridges.computeVertexNormals();
  const metal = new THREE.MeshStandardMaterial({ color: '#8d979b', metalness: 0.9, roughness: 0.34 });
  for (const side of [-1, 1]) {
    const rim = new THREE.Mesh(ridges, metal);
    rim.position.x = side * (WIDE / 2 + 0.0065);
    wheel.add(rim);
  }

  const group = new THREE.Group();
  wheel.position.z = -radius;
  group.add(wheel);
  const one = {
    group, step, radius, at: 0, goal: 0, speed: 0,
    /** The number of the item in the middle. */
    get chosen() { return THREE.MathUtils.euclideanModulo(Math.round(one.at), items.length); },
    get items() { return items; },
    /** Other items on the same wheel. */
    set(list, keep = false) {
      items = list;
      items.forEach(drawItem(image));
      texture.needsUpdate = true;
      if (!keep) one.at = one.goal = one.speed = 0;
      fill(Math.round(one.at));
    },
    update(seconds, touched) {
      if (!touched) {
        one.speed = 0;
        one.at = THREE.MathUtils.damp(one.at, one.goal, 20, seconds);
        if (Math.abs(one.at - one.goal) < 0.002) one.at = one.goal;
      }
      wheel.rotation.x = -one.at * step;
      if (Math.round(one.at) !== turnedTo) fill(Math.round(one.at));
    },
  };
  return one;
}
