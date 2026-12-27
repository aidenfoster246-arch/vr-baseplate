import * as THREE from 'three';

// The menu: a panel that floats in front of you. Open it with the three-line button on your left controller (some headsets keep that
// button for themselves), or with X. Point at something and pull the trigger, or tap it with your finger.
// Everything is in metres and seconds.
const WIDE = 0.66, TALL = 0.475;          // the panel
const DOTS = 2000;                        // how many dots of the picture fit in a metre
const W = Math.round(WIDE * DOTS), H = Math.round(TALL * DOTS);
const HEAD = 96, FOOT = 74, PAD = 18;     // the row of tabs, and the line at the bottom, in dots
const AWAY = 0.66;                        // how far in front of you it opens
const FINGER = 0.016;                     // how close a finger has to be to tap
const INK = '#eef2e6', SOFT = '#9fb0a4', LIGHT = '#c4e06a', DARK = '#11181a', PLATE = '#1f2b2e', LINE = '#33443f';
const FONT = 'system-ui, Roboto, "Segoe UI", sans-serif';
const UP = new THREE.Vector3(0, 1, 0);

/** The biggest letters that still fit. */
function fit(pen, text, wide, most, weight) {
  let size = most;
  do pen.font = `${weight} ${size}px ${FONT}`; while (pen.measureText(text).width > wide && --size > 12);
  return size;
}

/**
 * `pages` are { title, across, down, sheet, sheetAcross, cell, items }: how many fit next to each other and below each other, and
 * the picture with one cell per item. An item is { name, note, bars, big, on, wide }. `picked(page, item)` is called when you pick
 * something and returns what the menu says, `pointed(page, item)` when you point at it, and `typed()` gives the text above a keyboard.
 */
/** `fingers()` gives where the tips of both index fingers are in the room, `reach()` how far away it opens, and `click()` makes a sound. */
export function makeMenu({ scene, player, head, buzz, pages, picked, pointed = () => {}, typed = () => '', fingers, reach = () => AWAY, click = () => {} }) {
  const board = new THREE.Group();
  board.visible = false;
  player.add(board);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const pen = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  const flat = (options) => new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, ...options });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(WIDE, TALL), flat({ map: texture }));
  const back = new THREE.Mesh(new THREE.BoxGeometry(WIDE + 0.016, TALL + 0.016, 0.010), new THREE.MeshStandardMaterial({ color: '#2a3437', roughness: 0.45, metalness: 0.6 }));
  back.position.z = -0.0062;
  board.add(panel, back);
  // the frame around what you point at
  const frame = new THREE.Group(), line = flat({ color: LIGHT });
  const bars = [0, 1, 2, 3].map(() => { const bar = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.0016), line); frame.add(bar); return bar; });
  board.add(frame);
  // what you point with: a thin beam and a dot
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0011, 0.0016, 1, 6, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), flat({ color: LIGHT, transparent: true, opacity: 0.55, depthWrite: false }));
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.005, 20), flat({ color: '#ffffff' }));
  scene.add(beam);
  board.add(dot);
  beam.visible = dot.visible = false;

  for (const page of pages) {
    page.scroll = 0;
    if (!page.sheet) continue;
    const loading = new Image();
    loading.onload = () => { page.image = loading; if (pages[now] === page) draw(); };
    loading.src = page.sheet;
  }

  let now = 0, wanted = false, open = 0, message = '', messageFor = 0, dirty = true;
  let button = false, sideways = false, scrolled = false;
  let spots = [];               // what can be picked right now: { x, y, w, h, act, item }
  let over = null, still = 0;
  const pulls = [true, true];   // whether each trigger is held
  const taps = [false, false];  // whether each finger is through the panel
  const waits = [0, 0];         // seconds until each finger can tap again

  // ---------------------------------------------------------------- drawing

  const box = (x, y, w, h, r, color) => { pen.fillStyle = color; pen.beginPath(); pen.roundRect(x, y, w, h, r); pen.fill(); };
  const text = (what, x, y, size, color, weight = 600, align = 'left') => { pen.textAlign = align; pen.fillStyle = color; pen.font = `${weight} ${size}px ${FONT}`; pen.fillText(what, x, y); };

  const gridOf = (page) => {
    const top = HEAD + (page.keyboard ? 118 : 8), tall = H - FOOT - top - 8;
    return { top, tall, w: (W - PAD * 2) / page.across, h: tall / page.down, fits: page.across * page.down };
  };

  function drawItem(page, item, i, x, y, w, h) {
    const image = page.image, [cw, ch] = page.cell ?? [1, 1];
    const n = item.picture ?? i, from = [(n % page.sheetAcross) * cw, Math.floor(n / page.sheetAcross) * ch, cw, ch];
    box(x, y, w, h, 14, item.on ? '#33471f' : PLATE);
    if (item.big) {
      const size = fit(pen, item.name, w - 16, Math.min(h * 0.56, 60), 700);
      return void text(item.name, x + w / 2, y + h / 2 + size * 0.36, size, INK, 700, 'center');
    }
    if (page.sheet && !item.plain) {
      if (cw === ch) { // a face, with the name below
        const side = Math.min(w - 14, h - (item.bars ? 66 : 48));
        if (image) { pen.save(); pen.beginPath(); pen.roundRect(x + (w - side) / 2, y + 7, side, side, 10); pen.clip(); pen.drawImage(image, ...from, x + (w - side) / 2, y + 7, side, side); pen.restore(); }
        text(item.name, x + w / 2, y + side + 36, fit(pen, item.name, w - 14, 27, 700), INK, 700, 'center');
        (item.bars ?? []).forEach(([, amount], k) => {   // health, speed, power
          const long = (w - 28 - 12) / 3, at = x + 14 + k * (long + 6);
          box(at, y + h - 17, long, 7, 3, LINE);
          box(at, y + h - 17, Math.max(long * amount, 4), 7, 3, ['#e5645a', '#6fb6e6', '#e9b949'][k]);
        });
      } else {
        const wide = w - 20, high = wide * ch / cw;
        if (image) pen.drawImage(image, ...from, x + 10, y + 6, wide, high);
        text(item.name, x + w / 2, y + h - 30, fit(pen, item.name, w - 18, 26, 700), item.on ? LIGHT : INK, 700, 'center');
        if (item.note) text(item.note, x + w / 2, y + h - 9, fit(pen, item.note, w - 18, 17, 500), SOFT, 500, 'center');
      }
      return;
    }
    const size = fit(pen, item.name, w - 36, 40, 700);
    text(item.name, x + 18, y + h / 2 + (item.note ? -2 : size * 0.34), size, item.on ? LIGHT : INK, 700);
    if (item.note) text(item.note, x + 18, y + h / 2 + 32, fit(pen, item.note, w - 36, 25, 500), SOFT, 500);
  }

  function draw() {
    dirty = false;
    const page = pages[now];
    spots = [];
    pen.fillStyle = DARK;
    pen.fillRect(0, 0, W, H);
    const tab = (W - PAD * 2) / pages.length;
    pages.forEach(({ title }, i) => {
      const x = PAD + i * tab, on = i === now;
      box(x + 3, 14, tab - 6, HEAD - 26, 14, on ? LIGHT : PLATE);
      text(title, x + tab / 2, 14 + (HEAD - 26) / 2 + 11, fit(pen, title, tab - 22, 32, 700), on ? DARK : SOFT, 700, 'center');
      spots.push({ x: x + 3, y: 14, w: tab - 6, h: HEAD - 26, act: () => turnPage(i) });
    });
    const { top, w, h, fits } = gridOf(page), last = Math.max(Math.ceil(page.items.length / fits) - 1, 0);
    page.scroll = THREE.MathUtils.clamp(page.scroll, 0, last);
    if (page.keyboard) { // what you have typed
      box(PAD + 4, HEAD + 6, W - PAD * 2 - 8, 96, 14, '#0a0f10');
      const what = typed();
      text(what || page.hint, W / 2, HEAD + 70, fit(pen, what || page.hint, W - 90, 50, 700), what ? LIGHT : '#5c6c64', 700, 'center');
    }
    let column = 0, row = 0;
    page.items.slice(page.scroll * fits, (page.scroll + 1) * fits).forEach((item, k) => {
      const wide = item.wide ?? 1;
      if (column + wide > page.across) { column = 0; row += 1; }
      const x = PAD + column * w + 4, y = top + row * h + 4;
      drawItem(page, item, page.scroll * fits + k, x, y, w * wide - 8, h - 8);
      spots.push({ x, y, w: w * wide - 8, h: h - 8, item, act: () => choose(item) });
      column += wide;
      if (column >= page.across) { column = 0; row += 1; }
    });
    // the bottom line
    const low = H - FOOT;
    if (last > 0) {
      for (const [side, name] of [[-1, '\u25C0'], [1, '\u25B6']]) {
        const x = side < 0 ? PAD + 4 : W - PAD - 124, can = side < 0 ? page.scroll > 0 : page.scroll < last;
        box(x, low + 6, 120, FOOT - 18, 14, can ? PLATE : '#151d1f');
        text(name, x + 60, low + 45, 30, can ? INK : '#3a4643', 700, 'center');
        if (can) spots.push({ x, y: low + 6, w: 120, h: FOOT - 18, act: () => scroll(side) });
      }
    }
    const says = message || page.help || 'point and pull the trigger';
    text(says, W / 2, low + 44, fit(pen, says, W - 340, 28, 600), message ? LIGHT : SOFT, 600, 'center');
    texture.needsUpdate = true;
  }

  // ---------------------------------------------------------------- what you can do

  function say(what) { message = what; messageFor = 3; dirty = true; }
  function turnPage(to) {
    if (to === now || to < 0 || to >= pages.length) return;
    now = to;
    dirty = true;
    over = null;
    buzz('right', 0.4, 30);
  }
  function scroll(by) { pages[now].scroll += by; dirty = true; }
  function choose(item) {
    const what = picked(now, item);
    if (what) say(what);
    dirty = true;
  }

  const eyes = new THREE.Vector3(), gaze = new THREE.Vector3(), goal = new THREE.Vector3(), from = new THREE.Vector3(), way = new THREE.Vector3(), tip = new THREE.Vector3(), at = new THREE.Vector3();
  const turn = new THREE.Quaternion(), matrix = new THREE.Matrix4(), goalTurn = new THREE.Quaternion();

  /** Puts it in front of you. It stays there, until you look somewhere else for real. */
  function placeBoard(seconds, first) {
    eyes.copy(head.position);
    gaze.set(0, 0, -1).applyQuaternion(head.quaternion);
    way.subVectors(board.position, eyes);
    const far = Math.hypot(way.x, way.z), aside = Math.acos(THREE.MathUtils.clamp((way.x * gaze.x + way.z * gaze.z) / Math.max(far * Math.hypot(gaze.x, gaze.z), 1e-5), -1, 1));
    if (first || aside > 0.95 || far > 1.25 || far < 0.3) moving = true;
    if (moving) {
      way.set(gaze.x, 0, gaze.z);
      if (way.lengthSq() < 0.01) way.set(0, 0, -1);
      goal.copy(eyes).addScaledVector(way.normalize(), reach()).setY(eyes.y - (reach() < AWAY ? 0.17 : 0.14));
      goalTurn.setFromRotationMatrix(matrix.lookAt(eyes, goal, UP));
      const by = first ? 1 : 1 - Math.exp(-seconds * 7);
      board.position.lerp(goal, by);
      board.quaternion.slerp(goalTurn, by);
      if (board.position.distanceTo(goal) < 0.02) moving = false;
    }
    const grow = open * open * (3 - 2 * open);
    board.scale.set(1, Math.max(grow, 0.001), 1);
    board.updateMatrixWorld(true);
  }
  let moving = false, clock = 0;
  const trails = [];

  const spotAt = (x, y) => { // from metres on the panel to what is there
    const px = (x / WIDE + 0.5) * W, py = (0.5 - y / TALL) * H;
    return spots.find((one) => px >= one.x && px <= one.x + one.w && py >= one.y && py <= one.y + one.h) ?? null;
  };

  function show(spot) {
    frame.visible = !!spot;
    if (!spot) return;
    const x = (spot.x + spot.w / 2) / W * WIDE - WIDE / 2, y = TALL / 2 - (spot.y + spot.h / 2) / H * TALL, w = spot.w / DOTS + 0.003, h = spot.h / DOTS + 0.003, thick = 0.0022;
    frame.position.set(x, y, 0.0016);
    bars.forEach((bar, i) => { bar.scale.set(i < 2 ? w + thick : thick, i < 2 ? thick : h, 1); bar.position.set(i < 2 ? 0 : (i === 2 ? 1 : -1) * w / 2, i < 2 ? (i ? 1 : -1) * h / 2 : 0, 0); });
  }

  return {
    board, pages,
    get open() { return wanted; },
    get page() { return now; },
    get message() { return message; },
    /** The mini version of yourself on the avatar page is put here. */
    get visible() { return board.visible; },
    say, turnPage,
    /** For tests: picks something as if you pointed at it. */
    pick(page, item) { turnPage(page); choose(item); },
    /** Other items on one of the pages. */
    change(which, items) {
      if (items[0]?.key !== pages[which].items[0]?.key) pages[which].scroll = 0;
      pages[which].items = items;
      if (which === now) dirty = true;
    },
    redraw() { dirty = true; },
    toggle(on = !wanted) {
      wanted = on;
      pulls[0] = pulls[1] = true;
      if (on) buzz('left', 0.35, 40);
    },
    /**
     * `pointers` are your two hands: { side, from, way, trigger, pinch }, where they point (in the room). `stick` is the right
     * thumbstick, and `press` whether you press the button that opens the menu.
     */
    update(seconds, playing, pointers, stick, press) {
      clock += seconds;
      if (!playing) { wanted = false; open = 0; board.visible = beam.visible = false; button = press; return; }
      if (press && !button) this.toggle();
      button = press;
      const first = open === 0;
      open = THREE.MathUtils.clamp(open + (wanted ? seconds : -seconds) / 0.14, 0, 1);
      board.visible = open > 0;
      beam.visible = dot.visible = false;
      if (!board.visible) return;
      placeBoard(seconds, first && wanted);
      if (messageFor > 0 && (messageFor -= seconds) <= 0) { message = ''; dirty = true; }
      if (!wanted) return;

      let found = null;
      // your finger: push it through the button
      fingers().forEach((place, i) => {
        waits[i] -= seconds;
        if (!place || waits[i] > 0) return;
        tip.copy(place);
        board.worldToLocal(tip);
        const inside = Math.abs(tip.x) < WIDE / 2 && Math.abs(tip.y) < TALL / 2;
        const spot = inside && tip.z < 0.09 && tip.z > -0.09 ? spotAt(tip.x, tip.y) : null;
        if (spot) { // a dot shows where your finger will land
          found = { spot, side: i };
          dot.visible = true;
          dot.position.set(tip.x, tip.y, 0.004);
          dot.scale.setScalar(1 + Math.max(tip.z, 0) * 14);
        }
        const through = !!spot && tip.z < FINGER * 0.4;
        if (through && !taps[i]) { waits[i] = 0.3; click(); spot.act(); buzz(i ? 'right' : 'left', 0.7, 50); found = null; }
        taps[i] = through || (taps[i] && inside && tip.z < FINGER);
      });
      // or the beam
      for (const { side, from: start, way: aims, trigger, bare } of pointers) {
        const i = side === 'left' ? 0 : 1;
        from.copy(start);
        board.worldToLocal(from);
        way.copy(aims).transformDirection(matrix.copy(board.matrixWorld).invert());
        const long = -from.z / way.z;
        const pull = trigger && !pulls[i];
        pulls[i] = trigger;
        if (!(long > 0.02) || way.z >= -0.05 || taps[i]) continue;
        at.copy(from).addScaledVector(way, long);
        if (Math.abs(at.x) > WIDE / 2 + 0.03 || Math.abs(at.y) > TALL / 2 + 0.03) continue;
        let spot = spotAt(at.x, at.y);
        if (bare) { // when you pinch, your whole hand moves a bit. So what counts is where you pointed just before
          const trail = (trails[i] ??= []);
          trail.push({ spot, at: clock });
          while (trail.length > 2 && clock - trail[0].at > 0.32) trail.shift();
          if (pull) spot = trail.find((one) => clock - one.at < 0.16)?.spot ?? trail[0].spot ?? spot;
        }
        if (found && !(pull && spot)) continue;
        found = { spot, side: i };
        dot.visible = beam.visible = true;
        dot.scale.setScalar(1);
        dot.position.set(at.x, at.y, 0.004);
        beam.position.copy(start).addScaledVector(aims, 0.05);
        board.localToWorld(at);
        beam.scale.set(1, 1, Math.max(at.distanceTo(beam.position), 0.01));
        beam.lookAt(at);
        if (pull && spot) { click(); spot.act(); buzz(side, 0.7, 60); }
      }
      const spot = found?.spot ?? null;
      if (spot !== over) {
        over = spot;
        still = 0;
        if (spot) buzz(found.side ? 'right' : 'left', 0.2, 12);
      } else if (spot?.item && (still += seconds) > 0.12 && still - seconds <= 0.12) pointed(now, spot.item);
      show(over && spots.includes(over) ? over : null);

      // the thumbstick: sideways another page, up and down through a long list
      if (Math.abs(stick.x) > 0.65 && Math.abs(stick.x) > Math.abs(stick.y) * 1.3) { if (!sideways) turnPage(now + Math.sign(stick.x)); sideways = true; }
      else if (Math.abs(stick.x) < 0.35) sideways = false;
      if (Math.abs(stick.y) > 0.65 && !sideways) { if (!scrolled) scroll(Math.sign(stick.y)); scrolled = true; }
      else if (Math.abs(stick.y) < 0.35) scrolled = false;
      if (dirty) draw();
    },
  };
}
