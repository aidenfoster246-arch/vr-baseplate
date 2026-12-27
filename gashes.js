import * as THREE from 'three';

// Wounds you can look into. There are 72 different models: slits, stabs, tears, holes, crushed skin, sawn gashes, wounds with
// a rib or a bowel in them. Each one is laid over the skin or the clothes exactly where the weapon went in, follows the shape
// of the body there, and moves along with it. Everything is in metres.
const SMALL = 16;                        // and as many small cuts
export const MOST = 26 + SMALL;                  // how many one body can have; then the oldest one closes
const AROUND = 18;                       // corners around a wound
const RINGS = 8;                         // from the skin outside to the bottom
const TUBES = 3, TUBE_LONG = 6, TUBE_ROUND = 5; // what lies in it: bowels, a rib
const BODY = AROUND * RINGS + 1;
const CORNERS = BODY + TUBES * TUBE_LONG * TUBE_ROUND;
const TAU = Math.PI * 2;

// every ring: how far outside the opening (metres), how much of the opening is left there, how high it lies, how deep (0 to 1), and its colour
const SKIN = [0.21, 0.016, 0.013], LIP = [0.40, 0.055, 0.042], RAW = [0.42, 0.028, 0.022], FAT = [0.66, 0.38, 0.13], MEAT = [0.27, 0.013, 0.011], DARK = [0.055, 0.0012, 0.0012], BONE = [0.62, 0.45, 0.30], GUT = [0.50, 0.16, 0.12];

let seed = 1;
const random = (a = 0, b = 1) => { // always the same models
  seed = (seed * 16807) % 2147483647;
  return a + (seed / 2147483647) * (b - a);
};

/** The outline of an opening: for an angle, how far it is along (-1 to 1) and across (-1 to 1). */
const SHAPES = {
  slit: () => { const lean = random(-0.25, 0.25), sharp = random(0.75, 1.15); return (t) => { const x = Math.cos(t); return [x, Math.sign(Math.sin(t)) * Math.max(1 - x * x, 0) ** sharp * (1 + lean * x)]; }; },
  // a knife with one sharp side: pointed at one end, square at the other
  knife: () => { const back = random(0.45, 0.8); return (t) => { const x = Math.cos(t), end = x < 0 ? Math.min((1 + x) * 5, 1) * back + (1 - back) * (1 - x * x) : (1 - x) ** 0.8; return [x, Math.sign(Math.sin(t)) * end]; }; },
  leaf: () => { const wide = random(0.9, 1.3); return (t) => [Math.cos(t), Math.sin(t) * wide * (1 - 0.35 * Math.abs(Math.cos(t)))]; },
  // the blade turned while it was in there
  twist: () => { const at = random(0.9, 1.7), far = random(0.5, 0.85); return (t) => { const x = Math.cos(t), y = Math.sin(t); return [x * (1 - 0.15 * y), Math.sign(y) * Math.max(1 - x * x, 0) ** 0.8 * (y > 0 ? 1 + far * 1.6 * Math.exp(-((t - at) ** 2) * 5) : 1)]; }; },
  hole: () => { const p = random(0, 6), k = random(0.05, 0.13); return (t) => { const r = 1 + k * Math.sin(3 * t + p) + k * 0.6 * Math.sin(5 * t + p * 2); return [Math.cos(t) * r, Math.sin(t) * r]; }; },
  // the skin split open like a star
  star: () => { const arms = 3 + Math.floor(random(0, 3.99)), p = random(0, 6), deep = random(0.35, 0.6); return (t) => { const r = 1 - deep * (0.5 - 0.5 * Math.cos(arms * t + p)) ** 0.6 * (0.8 + 0.2 * Math.sin(t * 2 + p)); return [Math.cos(t) * r, Math.sin(t) * r]; }; },
  tear: () => { const p = random(0, 6); return (t) => { const x = Math.cos(t); return [x, (Math.sign(Math.sin(t)) * Math.max(1 - x * x, 0) ** 0.6) * (0.75 + 0.45 * Math.abs(Math.sin(4.5 * t + p))) + 0.22 * Math.sin(3 * x + p)]; }; },
  // two stabs that became one
  double: () => { const gap = random(0.35, 0.6), turn = random(-0.7, 0.7); return (t) => { const x = Math.cos(t), s = Math.sign(Math.sin(t)); return [x, s * Math.max(1 - x * x, 0) ** 0.7 * (1 - gap * Math.exp(-(x * x) * 14)) + turn * x * 0.5]; }; },
  crush: () => { const p = random(0, 6); return (t) => { const r = 0.82 + 0.13 * Math.sin(2 * t + p) + 0.10 * Math.sin(5 * t + p * 3) + 0.06 * Math.sin(9 * t); return [Math.cos(t) * r, Math.sin(t) * r]; }; },
  saw: () => { const p = random(0, 6); return (t) => { const x = Math.cos(t); return [x, Math.sign(Math.sin(t)) * Math.max(1 - x * x, 0) ** 0.45 * (0.7 + 0.5 * Math.abs(((t * 3.2 + p) % 1) - 0.5) * 2)]; }; },
};

/** Makes one model. `raised` is how swollen its edges are, `fat` how much fat you see, and `inside` what lies in it. */
function makeModel(shape, { raised = 1, fat = 0.5, ragged = 0.3, inside = null, skull = false } = {}) {
  const outline = SHAPES[shape]();
  const corners = [];
  const jitter = Array.from({ length: AROUND }, () => random(-1, 1));
  const spots = Array.from({ length: AROUND }, () => random());
  // [out, left, high, deep, colour]
  const rings = [
    [0.0052, 1, -0.0014, 0, SKIN],
    [0.0030, 1, 0.0009 * raised, 0, SKIN],
    [0.0010, 1, 0.0019 * raised, 0, LIP],
    [0, 1, 0.0010 * raised, 0, RAW],
    [0, 0.93, 0, 0.16, skull ? BONE : null],
    [0, 0.76, 0, 0.42, skull ? RAW : MEAT],
    [0, 0.48, 0, 0.74, MEAT],
    [0, 0.20, 0, 0.94, DARK],
  ];
  rings.forEach(([out, left, high, deep, colour], ring) => {
    for (let i = 0; i < AROUND; i++) {
      const t = i / AROUND * TAU;
      const [x, y] = outline(t);
      const [x1, y1] = outline(t - 0.05), [x2, y2] = outline(t + 0.05);
      const long = Math.hypot(y2 - y1, x2 - x1) || 1;
      const wild = 1 + ragged * jitter[(i * 5 + ring * 7) % AROUND] * (ring < 2 ? 0.5 : 0.35);
      let paint = colour ?? (spots[i] < fat ? FAT : RAW);
      const shade = 0.78 + 0.44 * spots[(i * 7 + ring * 3) % AROUND];
      paint = paint.map((c) => c * shade);
      corners.push({
        x: x * left, y: y * left, ox: (y2 - y1) / long, oy: -(x2 - x1) / long, // which way is out
        out: out * wild * (0.8 + 0.5 * raised), high: high * (ring === 0 ? 1 : wild + 0.35 * jitter[i] * ragged), deep: deep * (1 + 0.16 * jitter[(i + ring) % AROUND] * (ring > 3 ? 1 : 0)), paint,
      });
    }
  });
  corners.push({ x: 0, y: 0, ox: 0, oy: 0, out: 0, high: 0, deep: 1, paint: DARK });
  // what lies in it
  for (let k = 0; k < TUBES; k++) {
    const used = inside === 'gut' ? true : inside === 'rib' ? k === 0 : inside === 'meat' ? k < 2 : false;
    const from = random(-0.75, -0.3), to = random(0.3, 0.8), bow = random(-0.7, 0.7), p = random(0, 6);
    for (let i = 0; i < TUBE_LONG; i++) {
      const u = i / (TUBE_LONG - 1), end = Math.sin(Math.PI * (0.06 + 0.88 * u)) ** 0.5;
      for (let j = 0; j < TUBE_ROUND; j++) {
        const t = j / TUBE_ROUND * TAU;
        const one = { x: 0, y: 0, ox: 0, oy: 0, out: 0, high: 0, deep: 0.5, paint: DARK, tube: 0 };
        if (used) {
          const thick = inside === 'gut' ? 0.0085 : inside === 'rib' ? 0.0050 : 0.0030;
          const lies = inside === 'gut' ? 0.0045 + 0.004 * Math.sin(p + u * 5) : inside === 'rib' ? -0.0065 : -0.002 + 0.003 * Math.sin(p + u * 7);
          one.x = inside === 'rib' ? (u - 0.5) * 1.5 * Math.sin(0.5 + bow * 0.4) : from + (to - from) * u;
          one.y = inside === 'rib' ? (u - 0.5) * 1.8 : (k - 1) * 0.55 + bow * Math.sin(u * 4 + p) * 0.5;
          one.ox = 0; one.oy = Math.cos(t);
          one.out = thick * end * Math.cos(t);
          one.high = lies + thick * end * Math.sin(t);
          one.deep = 0;
          const tone = inside === 'gut' ? GUT : inside === 'rib' ? BONE : RAW;
          one.paint = tone.map((c) => c * (0.75 + 0.35 * Math.sin(t) + 0.12 * Math.sin(u * 19 + p)));
          one.tube = 1;
        } else one.gone = true;
        corners.push(one);
      }
    }
  }
  return corners;
}

/** All the models, sorted by what makes such a wound. */
const LISTS = {
  slit: [['slit', 7], ['twist', 3], ['double', 2]],
  knife: [['knife', 7], ['twist', 3], ['double', 2]],
  leaf: [['leaf', 6], ['twist', 2]],
  spike: [['hole', 7], ['star', 3]],
  blunt: [['crush', 7], ['star', 4]],
  saw: [['saw', 6], ['tear', 3]],
  cut: [['slit', 4], ['tear', 6]],
};
let models = null;
function getModels() {
  if (models) return models;
  models = {};
  for (const [kind, list] of Object.entries(LISTS)) {
    models[kind] = [];
    for (const [shape, count] of list) {
      for (let i = 0; i < count; i++) {
        const rough = kind === 'saw' || shape === 'tear' ? 0.9 : kind === 'blunt' ? 0.6 : 0.25;
        models[kind].push(makeModel(shape, { raised: random(0.6, kind === 'blunt' ? 2.2 : 1.7), fat: random(0.15, 0.75), ragged: rough, inside: i % 3 === 2 ? 'meat' : null }));
      }
    }
  }
  models.belly = [0, 1, 2, 3].map(() => makeModel('tear', { raised: 1.2, fat: 0.8, ragged: 0.5, inside: 'gut' }));
  models.chest = [0, 1, 2, 3].map((i) => makeModel(i % 2 ? 'tear' : 'slit', { raised: 1.1, fat: 0.55, ragged: 0.35, inside: 'rib' }));
  models.skull = [0, 1, 2, 3].map((i) => makeModel(['star', 'crush', 'slit', 'tear'][i], { raised: 1.3, fat: 0.1, ragged: 0.7, skull: true }));
  models.count = Object.values(models).reduce((sum, list) => sum + (list.length ?? 0), 0);
  return models;
}
/** Makes all the models (once), and tells how many there are. */
export const countModels = () => getModels().count;

let faces = null;
/** Which corners belong together: the same for every wound. */
function getFaces() {
  if (faces) return faces;
  faces = [];
  for (let ring = 0; ring < RINGS - 1; ring++) {
    for (let i = 0; i < AROUND; i++) {
      const a = ring * AROUND + i, b = ring * AROUND + (i + 1) % AROUND;
      faces.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
    }
  }
  for (let i = 0; i < AROUND; i++) faces.push((RINGS - 1) * AROUND + i, (RINGS - 1) * AROUND + (i + 1) % AROUND, BODY - 1);
  for (let k = 0; k < TUBES; k++) {
    for (let i = 0; i < TUBE_LONG - 1; i++) {
      for (let j = 0; j < TUBE_ROUND; j++) {
        const at = (x, y) => BODY + (k * TUBE_LONG + x) * TUBE_ROUND + y % TUBE_ROUND;
        faces.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
      }
    }
  }
  return faces;
}

let look = null;
function getLook() {
  if (look) return look;
  look = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.20, metalness: 0, envMapIntensity: 0.8 });
  look.name = 'Gash';
  look.onBeforeCompile = (shader) => {
    // The bottom of a wound lies under the skin. Every corner is pulled towards your eye by as much as it lies deeper: that
    // doesn't change where you see it, but now it isn't hidden by the skin.
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float under;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nfloat away = length(mvPosition.xyz);\nmvPosition.xyz *= max(1.0 - (under + 0.0035) / away, 0.2);\ngl_Position = projectionMatrix * mvPosition;');
  };
  return look;
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), h1 = new THREE.Vector3(), s1 = new THREE.Vector3(), k1 = new THREE.Vector3();
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Corners of one wound that would move with a bone on the other side of a cut move with the wound's own bone instead. */
function oneSide(shape, start, own, sides) {
  const { skinIndex, skinWeight } = shape.attributes;
  let changed = false;
  for (let i = start; i < start + CORNERS; i++) {
    let other = false;
    for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k) > 0 && sides[skinIndex.getComponent(i, k)] !== sides[own]) other = true;
    if (!other) continue;
    skinIndex.setXYZW(i, own, 0, 0, 0);
    skinWeight.setXYZW(i, 1, 0, 0, 0);
    changed = true;
  }
  return changed;
}

/** A loose part with wounds on it is cut again. Leaves the near ones in `mesh`, and returns a mesh with the others, or null. */
export function shareWounds(mesh, isFar, sideOf, skeleton) {
  const { wounds } = mesh.userData, one = getFaces(), names = mesh.skeleton.bones.map((bone) => bone.name), sides = names.map((name) => !!sideOf(name)), near = [], far = [];
  if (!wounds) return null;
  wounds.forEach((wound, n) => {
    const away = isFar(wound), list = away ? far : near, own = names.indexOf(wound.bone);
    if (own >= 0) oneSide(mesh.geometry, n * CORNERS, own, sides);
    if (wound.off === undefined || !wound.off) for (const k of one) list.push(k + n * CORNERS);
  });
  for (const name of ['skinIndex', 'skinWeight']) mesh.geometry.attributes[name].needsUpdate = true;
  const other = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) other.setAttribute(name, attribute);
  other.setIndex(new THREE.BufferAttribute(new Uint16Array(far), 1));
  const copy = far.length ? new THREE.SkinnedMesh(other, mesh.material) : null;
  if (copy) {
    copy.bind(skeleton, new THREE.Matrix4());
    copy.frustumCulled = false;
    copy.renderOrder = 1;
    copy.userData.wounds = wounds.map((wound) => ({ ...wound, off: wound.off || !isFar(wound) }));
  }
  const shape = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) shape.setAttribute(name, attribute);
  shape.setIndex(new THREE.BufferAttribute(new Uint16Array(near), 1));
  mesh.userData.wounds = wounds.map((wound) => ({ ...wound, off: wound.off || isFar(wound) }));
  mesh.geometry = shape;
  return copy;
}

export class Gashes {
  /** `meshes` are the skin and the clothes of somebody, with their corners in the rest pose. */
  constructor(meshes, skeleton) {
    this.meshes = meshes;
    this.skeleton = skeleton;
    this.next = 0;
    this.slots = [];           // { bone, middle } of every wound
    this.mesh = null;
    this.cuts = [];            // for every cut through him: on which side each bone is
  }

  /** The mesh is only made when the first wound comes. */
  start(holder) {
    const shape = new THREE.BufferGeometry();
    const count = CORNERS * MOST;
    shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    shape.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    shape.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    shape.setAttribute('under', new THREE.BufferAttribute(new Float32Array(count), 1));
    shape.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(count * 4), 4));
    shape.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
    const one = getFaces(), index = new Uint16Array(one.length * MOST);
    for (let i = 0; i < MOST; i++) for (let k = 0; k < one.length; k++) index[i * one.length + k] = one[k] + i * CORNERS;
    shape.setIndex(new THREE.BufferAttribute(index, 1));
    shape.setDrawRange(0, 0);
    this.mesh = new THREE.SkinnedMesh(shape, getLook());
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
    holder.add(this.mesh);
  }

  /** The triangles near a place, so not all of them have to be looked at. */
  gather(at, reach) {
    const found = [];
    const far = (reach + 0.05) ** 2;
    for (const mesh of this.meshes) {
      const { position } = mesh.geometry.attributes, { array } = position, index = mesh.geometry.index.array, count = mesh.geometry.drawRange.count === Infinity ? index.length : mesh.geometry.drawRange.count;
      for (let i = 0; i < count; i += 3) {
        const a = index[i] * 3;
        const x = array[a] - at.x, y = array[a + 1] - at.y, z = array[a + 2] - at.z;
        if (x * x + y * y + z * z < far) found.push(mesh, index[i], index[i + 1], index[i + 2]);
      }
    }
    return found;
  }

  /** Where a line hits those triangles from outside. Returns { t, mesh, corner } or null. */
  hit(found, from, way, most) {
    let best = null;
    for (let i = 0; i < found.length; i += 4) {
      const { position } = found[i].geometry.attributes;
      v1.fromBufferAttribute(position, found[i + 1]);
      e1.fromBufferAttribute(position, found[i + 2]).sub(v1);
      e2.fromBufferAttribute(position, found[i + 3]).sub(v1);
      h1.crossVectors(way, e2);
      const det = e1.dot(h1);
      if (det < 1e-12) continue;                              // from the back, or along it
      s1.subVectors(from, v1);
      const u = s1.dot(h1) / det;
      if (u < -0.001 || u > 1.001) continue;
      k1.crossVectors(s1, e1);
      const v = way.dot(k1) / det;
      if (v < -0.001 || u + v > 1.001) continue;
      const t = e2.dot(k1) / det;
      if (t < 0 || t > most || (best && t >= best.t)) continue;
      best = { t, mesh: found[i], corner: u > 0.5 ? found[i + 2] : v > 0.5 ? found[i + 3] : found[i + 1], face: i };
    }
    if (best) {
      const { position } = best.mesh.geometry.attributes, i = best.face;
      v1.fromBufferAttribute(position, found[i + 1]);
      best.normal = new THREE.Vector3().crossVectors(e1.fromBufferAttribute(position, found[i + 2]).sub(v1), e2.fromBufferAttribute(position, found[i + 3]).sub(v1)).normalize();
    }
    return best;
  }

  /**
   * Finds the real skin (or cloth) near a place in the rest pose, looking along `inwards`. Moves `at` onto it.
   * Returns which way the skin faces there, or null when there is nothing.
   */
  surface(at, inwards, reach = 0.14) {
    const found = this.gather(at, reach + 0.04);
    v3.copy(at).addScaledVector(inwards, -reach);
    const from = v3.clone();
    const best = this.hit(found, from, inwards, reach * 2);
    if (!best) return null;
    at.copy(from).addScaledVector(inwards, best.t);
    return best.normal;
  }

  /**
   * Adds a wound. `at` is its middle, `outward` away from the body, `line` the way it is long (all in the rest pose), `half` half
   * of how long it is, `wide` half of how far it is open, and `deep` how deep. `kind` is what made it, `place` the bone it is on.
   */
  add(kind, at, outward, line, half, wide, deep, place, holder) {
    if (!this.mesh) this.start(holder);
    const all = getModels();
    const small = kind === 'graze';
    let list = all[kind] ?? all.cut;
    const open = half * wide;
    if (small) list = all.cut;
    else if (/head/.test(place) && Math.random() < 0.8) list = all.skull;
    else if (/spine_01|pelvis/.test(place) && open > 0.00022 && Math.random() < 0.6) list = all.belly;
    else if (/spine_0[23]/.test(place) && open > 0.00015 && Math.random() < 0.5) list = all.chest;
    const model = pick(list);
    const slot = small ? MOST - SMALL + (this.nextSmall = ((this.nextSmall ?? -1) + 1) % SMALL) : this.next % (MOST - SMALL);
    if (!small) this.next += 1;
    const across = v2.crossVectors(outward, line).normalize().clone();
    const along = new THREE.Vector3().crossVectors(across, outward).normalize();
    const found = this.gather(at, half + 0.03);
    const inwards = outward.clone().negate();
    const { position, normal, color, under, skinIndex, skinWeight } = this.mesh.geometry.attributes;
    const start = slot * CORNERS;
    const from = new THREE.Vector3(), flip = Math.random() < 0.5 ? 1 : -1, turnedOver = Math.random() < 0.5 ? 1 : -1;
    const mirrored = flip * turnedOver < 0;
    let last = { lift: 0, mesh: null, corner: 0 };
    const mine = Math.max(this.skeleton.bones.findIndex((bone) => bone.name === place), 0);
    for (let n = 0; n < CORNERS; n++) {
      // a mirrored model has to go around the other way
      const m = !mirrored ? n : n < BODY - 1 ? Math.floor(n / AROUND) * AROUND + (AROUND - (n % AROUND)) % AROUND : n < BODY ? n : BODY + Math.floor((n - BODY) / TUBE_ROUND) * TUBE_ROUND + (TUBE_ROUND - ((n - BODY) % TUBE_ROUND)) % TUBE_ROUND;
      const one = model[m], i = start + n;
      if (one.gone) { position.setXYZ(i, at.x, at.y, at.z); under.setX(i, 0); skinIndex.setXYZW(i, mine, 0, 0, 0); skinWeight.setXYZW(i, 1, 0, 0, 0); continue; }
      const x = (one.x * half + one.ox * one.out) * flip, y = (one.y * wide + one.oy * one.out) * turnedOver;
      from.copy(at).addScaledVector(along, x).addScaledVector(across, y);
      // how high the skin is here
      const hit = this.hit(found, v3.copy(from).addScaledVector(outward, 0.06).clone(), inwards, 0.12);
      if (hit) last = { lift: 0.06 - hit.t, mesh: hit.mesh, corner: hit.corner };
      const down = one.deep * deep;
      from.addScaledVector(outward, last.lift + one.high - down - (hit ? 0 : 0.003));
      position.setXYZ(i, from.x, from.y, from.z);
      color.setXYZ(i, ...one.paint);
      under.setX(i, down + Math.max(-one.high, 0) * (n < AROUND ? 0 : 1));
      if (last.mesh) {
        const { skinIndex: si, skinWeight: sw } = last.mesh.geometry.attributes;
        for (let k = 0; k < 4; k++) { skinIndex.setComponent(i, k, si.getComponent(last.corner, k)); skinWeight.setComponent(i, k, sw.getComponent(last.corner, k)); }
      } else {
        skinIndex.setXYZW(i, mine, 0, 0, 0);
        skinWeight.setXYZW(i, 1, 0, 0, 0);
      }
    }
    for (const sides of this.cuts) oneSide(this.mesh.geometry, start, mine, sides);
    this.shade(start, outward);
    this.slots[slot] = { bone: place, middle: at.clone() };
    const shape = this.mesh.geometry;
    shape.setDrawRange(0, (this.nextSmall === undefined ? Math.min(this.next, MOST - SMALL) : MOST) * getFaces().length);
    this.send(start, Object.values(shape.attributes));
    return slot;
  }

  /** Works out which way every corner faces. */
  shade(start, outward) {
    const { position, normal } = this.mesh.geometry.attributes, one = getFaces(), sums = new Float32Array(CORNERS * 3);
    for (let k = 0; k < one.length; k += 3) {
      v1.fromBufferAttribute(position, start + one[k]);
      e1.fromBufferAttribute(position, start + one[k + 1]).sub(v1);
      e2.fromBufferAttribute(position, start + one[k + 2]).sub(v1);
      h1.crossVectors(e1, e2);
      for (let c = 0; c < 3; c++) { const i = one[k + c] * 3; sums[i] += h1.x; sums[i + 1] += h1.y; sums[i + 2] += h1.z; }
    }
    for (let i = 0; i < CORNERS; i++) {
      h1.fromArray(sums, i * 3);
      if (h1.lengthSq() < 1e-16) h1.copy(outward);
      h1.normalize();
      normal.setXYZ(start + i, h1.x, h1.y, h1.z);
    }
  }

  /** Takes a wound away: all of its corners go to one point, and move with one bone. Otherwise they would be pulled apart. */
  hide(slot) {
    const { position, skinIndex, skinWeight } = this.mesh.geometry.attributes, start = slot * CORNERS;
    for (let i = start; i < start + CORNERS; i++) { position.setXYZ(i, 0, 1, 0); skinIndex.setXYZW(i, 0, 0, 0, 0); skinWeight.setXYZW(i, 1, 0, 0, 0); }
    this.send(start, [position, skinIndex, skinWeight]);
    this.slots[slot] = null;
  }

  send(start, attributes) {
    for (const attribute of attributes) {
      attribute.addUpdateRange(start * attribute.itemSize, CORNERS * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  /**
   * He was cut. A wound right at the cut has corners on both sides, and must not be stretched between them: from now on all of it
   * moves with its own side, and so do the wounds that still come. `sideOf(bone)` tells on which side a bone is.
   */
  keepSides(sideOf) {
    const sides = this.skeleton.bones.map((bone) => !!sideOf(bone.name));
    this.cuts.push(sides);
    if (!this.mesh) return;
    this.slots.forEach((slot, n) => {
      const own = slot ? this.skeleton.bones.findIndex((bone) => bone.name === slot.bone) : -1;
      if (own >= 0 && oneSide(this.mesh.geometry, n * CORNERS, own, sides)) this.send(n * CORNERS, [this.mesh.geometry.attributes.skinIndex, this.mesh.geometry.attributes.skinWeight]);
    });
  }

  /** A part came off: the wounds on it (`isOff(slot)`) go along. Returns a mesh for that part, or null. */
  takeOff(isOff, skeleton) {
    if (!this.mesh) return null;
    const go = this.slots.map((slot, i) => (slot && isOff(slot) ? i : -1)).filter((i) => i >= 0);
    if (!go.length) return null;
    const shape = new THREE.BufferGeometry(), one = getFaces();
    for (const [name, from] of Object.entries(this.mesh.geometry.attributes)) {
      const array = new (from.array.constructor)(go.length * CORNERS * from.itemSize);
      go.forEach((slot, i) => array.set(from.array.subarray(slot * CORNERS * from.itemSize, (slot + 1) * CORNERS * from.itemSize), i * CORNERS * from.itemSize));
      shape.setAttribute(name, new THREE.BufferAttribute(array, from.itemSize));
    }
    const index = new Uint16Array(go.length * one.length);
    go.forEach((slot, i) => one.forEach((n, k) => { index[i * one.length + k] = n + i * CORNERS; }));
    shape.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.SkinnedMesh(shape, getLook());
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.userData.wounds = go.map((slot) => ({ bone: this.slots[slot].bone, middle: this.slots[slot].middle.clone() }));
    for (const slot of go) this.hide(slot);
    return mesh;
  }

  clear() {
    this.next = 0;
    this.slots.length = 0;
    this.mesh?.geometry.setDrawRange(0, 0);
  }

  dispose() { this.mesh?.geometry.dispose(); }
}
