import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makePersonLookReal } from './looks.js?v=27';
import { GIANT, LOOKS, PEOPLE } from './people.js?v=27';
import { getReady, sendPictures } from './smooth.js?v=27';

// Who you are: one of the 15 people, and what he wears. The hats and masks are unlocked with a code in the menu.
// Everything is in metres, and everything is fitted in the rest pose of whoever wears it.

/** What you can wear. `code` unlocks it, `hides` is what of the head goes away, `outfit` is a whole set of clothes. */
export const WEARS = [
  { key: 'none', name: 'No hat or mask', note: 'only the person' },
  { key: 'pughat', name: 'Pug hat', note: 'black hoodie and a pug cap', code: 'PUG HAT', hat: 'pughat', outfit: 'hoodie' },
  { key: 'gorilla', name: 'Gorilla mask', note: 'big and angry', code: 'GORILLA MASK', hat: 'gorilla', mask: true },
  { key: 'pug', name: 'Pug mask', note: 'good boy', code: 'PUG MASK', hat: 'pug', mask: true },
  { key: 'cow', name: 'Cow mask', note: 'moo', code: 'COW MASK', hat: 'cow', mask: true },
  { key: 'crown', name: 'King crown', note: 'only you have it', hat: 'crown' },   // for one player only (see only.js)
];
/** The head that the hats and masks were made for: half as wide and as deep, and from the brows to the top. */
const SKULL = { wide: 0.078, deep: 0.098, high: 0.105 };
const LONG_ENOUGH = 0.04;     // skin that goes on under a sleeve

const loader = new GLTFLoader();
const loaded = new Map();
const wearModel = (name) => {
  if (!loaded.has(name)) loaded.set(name, loader.loadAsync(`./models/wear/${name}.glb`).then((gltf) => { sendPictures(gltf.scene); return gltf; }, (error) => { loaded.delete(name); throw error; }));
  return loaded.get(name);
};

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const meshesOf = (model) => { const all = []; model.traverse((part) => { if (part.isMesh) all.push(part); }); return all; };
const named = (model, name) => meshesOf(model).find((part) => part.material.name === name) ?? null;

/** For every point of a skinned shape: the bone that moves it most. */
export function bonesOf(mesh) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, names = mesh.skeleton.bones.map((bone) => bone.name), found = new Array(skinIndex.count);
  for (let i = 0; i < found.length; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
    found[i] = names[skinIndex.getComponent(i, best)];
  }
  return found;
}
/** Only the triangles stay for which `stays(i)` is true for at least one corner. */
export function keepOnly(shape, stays) {
  const index = shape.index.array, list = [];
  for (let i = 0; i < index.length; i += 3) if (stays(index[i]) || stays(index[i + 1]) || stays(index[i + 2])) list.push(index[i], index[i + 1], index[i + 2]);
  shape.setIndex(list);
  return list.length;
}
const restOf = (skeleton) => Object.fromEntries(skeleton.bones.map((bone, i) => [bone.name, skeleton.boneInverses[i].clone().invert()]));
const inverseOf = (skeleton) => Object.fromEntries(skeleton.bones.map((bone, i) => [bone.name, skeleton.boneInverses[i]]));

/** How thick a body is around each of its bones, on average. The bones point along their own Y. */
function thickness(meshes) {
  const sum = {}, count = {};
  for (const mesh of meshes) {
    const { position } = mesh.geometry.attributes, inverse = inverseOf(mesh.skeleton), on = bonesOf(mesh);
    for (let i = 0; i < position.count; i += 1) {
      const name = on[i].replace('_twist', '');
      if (!/spine|pelvis|thigh|calf|upperarm|lowerarm/.test(name) || !inverse[name]) continue;
      v1.fromBufferAttribute(position, i).applyMatrix4(inverse[name]);
      sum[name] = (sum[name] ?? 0) + Math.hypot(v1.x, v1.z);
      count[name] = (count[name] ?? 0) + 1;
    }
  }
  for (const name in sum) sum[name] /= count[name];
  return sum;
}

/**
 * Makes a piece of clothing from one body fit another one: it is bent from the rest pose of the first to that of the second, and
 * gets as wide as he is. Returns a new part that moves with `skeleton`.
 */
export function refit(mesh, skeleton, fat = {}) {
  const from = inverseOf(mesh.skeleton), to = restOf(skeleton), names = mesh.skeleton.bones.map((bone) => bone.name), order = skeleton.bones.map((bone) => bone.name);
  const change = names.map((name) => {
    if (!to[name]) return new THREE.Matrix4();
    const wide = fat[name.replace('_twist', '')] ?? 1;
    return new THREE.Matrix4().multiplyMatrices(to[name], new THREE.Matrix4().makeScale(wide, 1, wide)).multiply(from[name]);
  });
  const old = mesh.geometry, shape = new THREE.BufferGeometry(), { position, normal, uv, skinIndex, skinWeight } = old.attributes, n = position.count;
  const places = new Float32Array(n * 3), ways = new Float32Array(n * 3), bones = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) {
    v2.set(0, 0, 0); v3.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const much = skinWeight.getComponent(i, k), bone = skinIndex.getComponent(i, k);
      bones[i * 4 + k] = Math.max(order.indexOf(names[bone]), 0);
      if (!much) continue;
      v2.addScaledVector(v1.fromBufferAttribute(position, i).applyMatrix4(change[bone]), much);
      v3.addScaledVector(v1.fromBufferAttribute(normal, i).transformDirection(change[bone]), much);
    }
    v2.toArray(places, i * 3);
    v3.normalize().toArray(ways, i * 3);
  }
  shape.setAttribute('position', new THREE.BufferAttribute(places, 3));
  shape.setAttribute('normal', new THREE.BufferAttribute(ways, 3));
  shape.setAttribute('uv', uv.clone());
  shape.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  shape.setAttribute('skinWeight', skinWeight.clone());
  shape.setIndex(old.index.clone());
  const copy = new THREE.SkinnedMesh(shape, copyLook(mesh.material));
  copy.name = mesh.name;
  copy.bind(skeleton, new THREE.Matrix4());
  copy.frustumCulled = false;
  return copy;
}
/** The same look, without what the game changed about it. */
export function copyLook(look) {
  const copy = look.clone();
  copy.name = look.name.replace(/\.\d+$/, '');  // Blender adds numbers to names
  copy.userData = {};
  copy.onBeforeCompile = () => {};
  delete copy.customProgramCacheKey;
  return copy;
}

/** How big a head is, in the rest pose, and where its brows are. */
function measureHead(skin) {
  const { position } = skin.geometry.attributes, on = bonesOf(skin);
  let top = -Infinity, wide = 0, front = -Infinity, back = Infinity;
  for (let i = 0; i < position.count; i++) if (on[i] === 'head') top = Math.max(top, position.getY(i));
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    if (on[i] !== 'head' || y < top - 0.09 || y > top - 0.03) continue;
    wide = Math.max(wide, Math.abs(position.getX(i)));
    front = Math.max(front, position.getZ(i));
    back = Math.min(back, position.getZ(i));
  }
  const deep = (front - back) / 2, high = (wide / SKULL.wide + deep / SKULL.deep) / 2;
  return { scale: new THREE.Vector3(wide / SKULL.wide, high, deep / SKULL.deep), at: new THREE.Vector3(0, top - SKULL.high * high, (front + back) / 2), top, on };
}

/** The hat or mask as a part of somebody's body, that moves with his head. */
function headPiece(gltf, skeleton, head) {
  const from = meshesOf(gltf.scene)[0], shape = from.geometry.clone();
  from.updateWorldMatrix(true, false);
  shape.applyMatrix4(from.matrixWorld);
  shape.applyMatrix4(new THREE.Matrix4().compose(head.at, new THREE.Quaternion(), head.scale));
  const n = shape.attributes.position.count, bone = skeleton.bones.findIndex((one) => one.name === 'head'), bones = new Uint16Array(n * 4), much = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { bones[i * 4] = bone; much[i * 4] = 1; }
  shape.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  shape.setAttribute('skinWeight', new THREE.BufferAttribute(much, 4));
  const piece = new THREE.SkinnedMesh(shape, copyLook(from.material));
  piece.name = piece.material.name;
  piece.bind(skeleton, new THREE.Matrix4());
  piece.frustumCulled = false;
  return piece;
}

/** Puts a hat, mask or outfit on somebody who was just loaded. */
export async function dress(gltf, key) {
  const wear = WEARS.find((one) => one.key === key && one.hat);
  if (!wear) return gltf;
  const [hat, outfit] = await Promise.all([wearModel(wear.hat), wear.outfit ? wearModel(wear.outfit) : null]);
  const { scene: model } = gltf;
  model.updateMatrixWorld(true);
  const skin = named(model, 'Skin'), { skeleton } = skin, parent = skin.parent, head = measureHead(skin);
  const { position } = skin.geometry.attributes;
  const inside = (mesh, much, from) => { // what is under it gets a bit smaller, so nothing sticks out
    const places = mesh.geometry.attributes.position, on = bonesOf(mesh);
    for (let i = 0; i < places.count; i++) {
      if (on[i] !== 'head') continue;
      v1.fromBufferAttribute(places, i);
      const by = THREE.MathUtils.lerp(1, much, THREE.MathUtils.smoothstep(v1.y, from - 0.02, from + 0.03));
      v1.sub(head.at).multiplyScalar(by).add(head.at);
      places.setXYZ(i, v1.x, v1.y, v1.z);
    }
  };
  const drop = (...names) => { for (const name of names) { const part = named(model, name); if (part) { part.removeFromParent(); part.geometry.dispose(); } } };
  if (wear.mask) {
    drop('Hair', 'Eyebrows', 'Eyelashes', 'Eyes', 'Teeth');
    inside(skin, 0.84, head.at.y - 0.10 * head.scale.y);
  } else {
    const hair = named(model, 'Hair'), brim = head.at.y + 0.030 * head.scale.y;
    if (hair) { const places = hair.geometry.attributes.position; if (!keepOnly(hair.geometry, (i) => places.getY(i) < brim && places.getZ(i) < head.at.z + 0.05)) drop('Hair'); else inside(hair, 0.93, brim - 0.03); }
    inside(skin, 0.95, brim);
  }
  parent.add(headPiece(hat, skeleton, head));
  if (outfit) {
    const old = ['Clothes', 'Shoes'].map((name) => named(model, name)).filter(Boolean);
    const has = thickness([skin, ...old]), made = meshesOf(outfit.scene).filter((part) => /Clothes|Shoes/.test(part.material.name)), fits = thickness(made), fat = {};
    for (const name in fits) if (has[name]) fat[name] = THREE.MathUtils.clamp(has[name] / fits[name], 0.94, 1.6);
    for (const s of ['thigh', 'calf', 'upperarm', 'lowerarm']) fat[`${s}_l`] = fat[`${s}_r`] = ((fat[`${s}_l`] ?? 1) + (fat[`${s}_r`] ?? 1)) / 2;
    fat.spine_01 = fat.pelvis = Math.max(fat.spine_01 ?? 1, fat.pelvis ?? 1);                                          // so there are no steps in it
    fat.spine_02 = ((fat.spine_01) + (fat.spine_03 ?? 1)) / 2;
    drop('Clothes', 'Shoes');
    for (const part of made) parent.add(refit(part, skeleton, fat));
    // the skin under it isn't needed: only his head, neck and hands stay
    const wrist = { l: new THREE.Vector3(), r: new THREE.Vector3() }, rest = restOf(skeleton);
    for (const s of ['l', 'r']) wrist[s].setFromMatrixPosition(rest[`hand_${s}`]);
    keepOnly(skin.geometry, (i) => {
      const name = head.on[i];
      if (/^(head|neck|hand|index|middle|ring|pinky|thumb)/.test(name)) return true;
      const [, s] = name.match(/^lowerarm.*_([lr])$/) ?? [];
      return s ? v1.fromBufferAttribute(position, i).distanceTo(wrist[s]) < 0.05 : /spine_03|clavicle/.test(name) && position.getY(i) > rest.neck_01.elements[13] - 0.05;
    });
  }
  return gltf;
}

/** The average colour of somebody's skin on the back of his hands, 0 to 1 for red, green and blue. */
function skinTone(mesh) {
  const { image } = mesh.material.map, canvas = document.createElement('canvas'), size = 256;
  canvas.width = canvas.height = size;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.drawImage(image, 0, 0, size, size);
  const { data } = pen.getImageData(0, 0, size, size), { uv } = mesh.geometry.attributes, on = bonesOf(mesh), sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < uv.count; i += 3) {
    if (!/^(hand|lowerarm)/.test(on[i])) continue;
    const x = Math.min(Math.floor(THREE.MathUtils.euclideanModulo(uv.getX(i), 1) * size), size - 1), y = Math.min(Math.floor(THREE.MathUtils.euclideanModulo(uv.getY(i), 1) * size), size - 1), at = (y * size + x) * 4;
    for (let k = 0; k < 3; k++) sum[k] += (data[at + k] / 255) ** 2.2;
    n += 1;
  }
  return sum.map((one) => one / Math.max(n, 1));
}

/**
 * The parts of somebody that you see when you are him: his clothes, his shoes and his bare legs, made to fit your own body.
 * `mine` are your own { arms, clothes, skeleton }. Returns { parts, tone, sleeve }: `sleeve` is how far his sleeves go, 0 at the
 * shoulder, 1 at the elbow and 2 at the wrist.
 */
export function outfitFor(gltf, mine) {
  const { scene: model } = gltf, skin = named(model, 'Skin'), { skeleton } = mine, parts = [];
  model.updateMatrixWorld(true);
  const own = thickness([mine.arms]), his = meshesOf(model).filter((part) => part.isSkinnedMesh && /^(Clothes|Shoes)$/.test(part.material.name));
  const has = thickness(his.filter((part) => part.material.name === 'Clothes')), fat = {};
  for (const s of ['l', 'r']) for (const name of ['upperarm', 'lowerarm']) fat[`${name}_${s}`] = has[`${name}_${s}`] ? THREE.MathUtils.clamp(own[`${name}_${s}`] * 1.10 / has[`${name}_${s}`], 1, 1.35) : 1;
  let sleeve = 0;
  for (const part of his) {
    parts.push(refit(part, skeleton, fat));
    if (part.material.name !== 'Clothes') continue;
    const rest = restOf(part.skeleton), { position } = part.geometry.attributes, on = bonesOf(part), far = [];
    const S = new THREE.Vector3().setFromMatrixPosition(rest.upperarm_l), E = new THREE.Vector3().setFromMatrixPosition(rest.lowerarm_l), W = new THREE.Vector3().setFromMatrixPosition(rest.hand_l);
    for (let i = 0; i < position.count; i++) {
      if (!/^(upperarm|lowerarm|hand).*_l$/.test(on[i])) continue;
      far.push(alongArm(v1.fromBufferAttribute(position, i), S, E, W));
    }
    far.sort((a, b) => a - b);
    sleeve = Math.max(sleeve, far.length ? far[Math.floor(far.length * 0.97)] : 0);
  }
  // bare legs, and what you see of his neck and chest
  const on = bonesOf(skin), bare = refit(skin, skeleton, {});
  if (keepOnly(bare.geometry, (i) => /^(thigh|calf|foot|ball|pelvis|spine)/.test(on[i])) > 300) parts.push(bare);
  return { parts, sleeve, tone: skinTone(skin) };
}
/** How far along an arm a point is: 0 at the shoulder, 1 at the elbow, 2 at the wrist. */
export function alongArm(at, S, E, W) {
  const t = (from, to) => v3.subVectors(to, from).dot(v2.subVectors(at, from)) / v3.lengthSq();
  const lower = t(E, W);
  return lower > 0 ? 1 + lower : Math.min(t(S, E), 1);
}
export { LONG_ENOUGH, skinTone };

// ---------------------------------------------------------------- choosing

const SAVED = 'vr-baseplate avatar';

/**
 * Who you are and what you wear, and the pages for it in the menu. `changed(look, wear)` is called when you pick something else. You can be
 * Bigfoot after you killed him. The `crown` is for one player only (see only.js), and `saved()` is called when something has to be kept.
 */
export function makeAvatars({ renderer, head, scene, changed, say, crown, saved: kept = () => {} }) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SAVED)) ?? {}; } catch { /* nothing was saved */ }
  const open = new Set((Array.isArray(saved.open) ? saved.open : []).filter((key) => WEARS.some((one) => one.key === key && one.code)));
  let giant = saved.giant === true;                                                          // you killed Bigfoot, so you can be him
  let look = Number.isInteger(saved.look) && LOOKS[saved.look] && (saved.look !== GIANT || giant) ? saved.look : null;       // null: nobody was picked yet
  let wear = open.has(saved.wear) ? saved.wear : 'none';
  let king = saved.wear === 'crown';                                                         // you wore it last time
  let typed = '';
  const progress = () => ({ look, wear: king ? 'crown' : wear, open: [...open].filter((key) => key !== 'crown'), giant });
  const save = () => { try { localStorage.setItem(SAVED, JSON.stringify(progress())); } catch { /* it isn't kept */ } kept(); };

  // The small figure next to the menu, so you can see what you look like
  const stand = new THREE.Group();
  stand.visible = false;
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.092, 0.014, 40), new THREE.MeshStandardMaterial({ color: '#2a3437', roughness: 0.4, metalness: 0.6 }));
  foot.position.y = -0.007;
  stand.add(foot);
  const turning = new THREE.Group();
  stand.add(turning);
  let figure = null, shown = '', wanted = 0;
  async function showFigure() {
    const person = look ?? 0, key = `${person} ${wear}`;
    if (key === shown) return;
    shown = key;
    const mine = ++wanted;
    try {
      const gltf = await dress(await loader.loadAsync(`./models/enemies/${LOOKS[person].file}.glb`), person === GIANT ? 'none' : wear);
      if (mine !== wanted) return;
      const { scene: model } = gltf;
      makePersonLookReal(model, LOOKS[person].grime * 0.5, person === GIANT);
      model.traverse((part) => { if (part.isMesh) { part.frustumCulled = false; part.castShadow = false; } });
      const bones = {};
      model.traverse((part) => { if (part.isBone) bones[part.name] = part; });
      for (const [name, side] of [['upperarm_l', 1], ['upperarm_r', -1]]) { // his arms hang down
        const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -side * 0.5), above = bones[name].parent.getWorldQuaternion(new THREE.Quaternion());
        bones[name].quaternion.premultiply(above.clone().invert().multiply(turn).multiply(above));
      }
      model.scale.setScalar(person === GIANT ? 0.118 : 0.235);
      await getReady(renderer, head, scene, model);
      if (mine !== wanted) return;
      if (figure) { turning.remove(figure); figure.traverse((part) => { if (part.isMesh) { part.geometry.dispose(); part.material.dispose(); part.skeleton?.dispose(); } }); }
      turning.add(figure = model);
    } catch (error) { console.warn('The figure could not be shown.', error); shown = ''; }
  }

  function pick(person, what) {
    king = false;
    look = person;
    wear = what;
    save();
    showFigure();
    changed(look, wear);
  }

  const row = (letters) => [...letters].map((name) => ({ key: 'letter', name, big: true }));
  const clean = (text) => text.replace(/[^A-Z]/g, '');
  return {
    stand,
    get look() { return look; },
    get wear() { return wear; },
    get open() { return open; },
    get typed() { return typed; },
    /** The avatar page: everybody you can be, and everything you unlocked. */
    items: () => [
      ...(open.size ? WEARS.filter((one) => one.key === 'none' || open.has(one.key)).map((one) => ({ key: 'wear', wear: one.key, name: one.name, note: one.note, plain: true, on: wear === one.key })) : []),
      ...PEOPLE.map((person, i) => ({ key: 'person', person: i, picture: i, name: person.name, on: look === i })),
      giant ? { key: 'person', person: GIANT, picture: 16, name: 'Bigfoot', on: look === GIANT } : { key: 'locked', picture: 16, name: 'Kill him first' },
    ],
    /** You killed Bigfoot. Returns whether that is new. */
    unlock() { if (giant) return false; giant = true; save(); return true; },
    /** What you unlocked and who you are, to keep it in your account. */
    progress,
    /** What was kept in your account comes back. What you unlocked in this browser stays too. Without it you start with nothing. */
    load(from) {
      if (!from) { open.clear(); giant = king = false; if (crown.yes) open.add('crown'); if (look === null) save(); else pick(look === GIANT ? 0 : look, 'none'); return; }
      for (const key of Array.isArray(from.open) ? from.open : []) if (WEARS.some((one) => one.key === key && one.code)) open.add(key);
      giant ||= from.giant === true;
      const who = Number.isInteger(from.look) && LOOKS[from.look] && (from.look !== GIANT || giant) ? from.look : look, on = open.has(from.wear) ? from.wear : 'none', wants = from.wear === 'crown' && !open.has('crown');
      if (who !== null && (who !== look || on !== wear)) pick(who, on); else save();
      if (wants) { king = true; save(); }
    },
    /** The crown isn't yours any more. */
    uncrowned() { open.delete('crown'); if (wear === 'crown') pick(look ?? 0, 'none'); },
    /** The crown is yours. */
    crowned() { open.add('crown'); if (king) pick(look ?? 0, 'crown'); },
    get giant() { return look === GIANT; },
    picked(item) {
      if (item.key === 'locked') return 'Kill Bigfoot, and you can be him';
      if (item.person === GIANT && !giant) return null;
      if (item.key === 'wear' && look === GIANT) return 'That does not fit on Bigfoot';
      if (item.key === 'wear') { pick(look ?? 0, item.wear); return item.wear === 'none' ? 'Hat and mask off' : `You wear the ${item.name.toLowerCase()}`; }
      pick(item.person, wear);
      return `You are the ${item.name.toLowerCase()} now`;
    },
    keys: [...row('QWERTYUIOP'), ...row('ASDFGHJKL'), { key: 'erase', name: '\u232B', big: true }, ...row('ZXCVBNM'), { key: 'space', name: 'Space', big: true, wide: 3 }, { key: 'enter', name: 'Enter', big: true, wide: 10, on: true }],
    pressed(item) {
      if (item.key === 'letter') { if (typed.length < 18) typed += item.name; return null; }
      if (item.key === 'space') { if (typed && !typed.endsWith(' ')) typed += ' '; return null; }
      if (item.key === 'erase') { typed = typed.slice(0, -1); return null; }
      const found = WEARS.find((one) => one.code && clean(one.code) === clean(typed));
      if (!found && crown.fits(clean(typed))) { // it could be the code that is only for one player. That takes a second
        const code = clean(typed);
        typed = '';
        crown.try(code).then((isKing) => {
          if (isKing) pick(look ?? Math.floor(Math.random() * PEOPLE.length), 'crown');
          say(isKing ? 'The king\'s crown is yours! You are wearing it' : 'That is not a code');
        });
        return 'Checking the code…';
      }
      if (!found) { const empty = !clean(typed); typed = ''; return empty ? 'Type a code first' : 'That is not a code'; }
      typed = '';
      open.add(found.key);
      pick(look ?? Math.floor(Math.random() * PEOPLE.length), found.key);
      return `${found.name} unlocked! You are wearing it`;
    },
    /** `on` is whether the page with the figure is open. */
    update(seconds, on) {
      stand.visible = on;
      if (!on) return;
      showFigure();
      turning.rotation.y += seconds * 0.7;
    },
    /** Loads what you had on last time. */
    start() { if (look !== null) changed(look, wear); },
    say,
  };
}
