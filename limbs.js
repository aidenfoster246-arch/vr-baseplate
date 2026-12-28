import * as THREE from 'three';
import { patch } from './looks.js?v=26';

// Losing an arm or a leg without dying, and growing it back: first the bones, then the muscles, then the skin and the clothes.
// Nothing is cut in the shapes. Every point knows how far along a limb it is, and the shader only shows it up to a certain place.
// Everything is in metres and seconds, and in the rest pose.
const GROWS_IN = 6.5;         // seconds to grow a whole limb
const LIES_FOR = 25;          // how long a lost arm lies there
const ORDER = ['arm_l', 'arm_r', 'leg_l', 'leg_r'];
const CHAINS = { arm: ['upperarm', 'lowerarm', 'hand', 'middle_01'], leg: ['thigh', 'calf', 'foot', 'ball'] };
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const NOTHING = 4;            // the number of everything that isn't on a limb

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const m1 = new THREE.Matrix4();
const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep;
const random = (a, b) => a + Math.random() * (b - a);

/** Which limb a bone belongs to, or null. */
export const limbOf = (bone) => {
  const [, name, s] = bone.match(/^([a-z]+)(?:_twist|_0\d)?_([lr])$/) ?? [];
  if (!name || name === 'clavicle') return null;
  return /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)$/.test(name) ? `arm_${s}` : /^(thigh|calf|foot|ball)$/.test(name) ? `leg_${s}` : null;
};

// ---------------------------------------------------------------- the shader

const HEAD = /* glsl */`
attribute vec4 limb;                 // the middle of the limb there, and which limb it is and how far along (limb * 2 + 0..1)
uniform vec2 limbShows[5];           // from where to where each limb is shown
uniform float limbShrinks;           // how far it lies under the skin
varying vec3 vLimb;`;
const PLACE = /* glsl */`
{
  int which = int(floor(limb.w * 0.5 + 0.0001));
  float along = limb.w - float(which) * 2.0;
  vec2 shows = limbShows[which];
  float tip = which < 4 ? max(smoothstep(shows.y - LIMB_TAPER, shows.y, along), 1.0 - smoothstep(shows.x, shows.x + LIMB_TAPER, along)) : 0.0;
  transformed -= objectNormal * limbShrinks;
  transformed = mix(limb.xyz, transformed, sqrt(max(1.0 - tip * tip, 0.0)) * (1.0 - LIMB_ROUND) + LIMB_ROUND);
  vLimb = vec3(along - shows.x, shows.y - along, along);
}`;
const PIECE = /* glsl */`
float limbRough(vec3 p) { return sin(p.x * 310.0 + sin(p.y * 170.0) * 2.0) * sin(p.z * 270.0 + p.y * 90.0); }`;

/** Lets a material show limbs only from one place to another. `ranges` is shared by everything that is shown the same way. */
function clip(material, key, ranges, { shrinks = 0, taper = 0.025, round = 0, change = null }) {
  patch(material, key, (shader) => {
    shader.uniforms.limbShows = ranges;
    shader.uniforms.limbShrinks = { value: shrinks };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}\nvarying vec3 vLimbPlace;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLimbPlace = position;\n#ifndef USE_NORMAL_LIMB\nvec3 limbNormal_ = normal;\n#endif\n${PLACE.replace(/LIMB_TAPER/g, taper.toFixed(4)).replace(/LIMB_ROUND/g, round.toFixed(3)).replace('objectNormal', 'limbNormal_')}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLimb;\nvarying vec3 vLimbPlace;\n${PIECE}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif (min(vLimb.x, vLimb.y) < limbRough(vLimbPlace) * 0.004) discard;`);
    change?.(shader);
  });
}

const rangesOf = () => ({ value: Array.from({ length: 5 }, () => new THREE.Vector2(-9, 9)) });

/** Wet muscle: red threads along the limb, white where they become tendons. It gets skin when `limbSkin` has passed. */
function muscleLook(ranges, skin, tone, key, shrinks) {
  const look = new THREE.MeshStandardMaterial({ name: 'Muscle', color: '#7c1712', roughness: 0.34, envMapIntensity: 1.1 });
  clip(look, key, ranges, {
    shrinks, taper: 0.09,
    change(shader) {
      shader.uniforms.limbSkin = skin;
      shader.uniforms.limbTone = tone;
      shader.vertexShader = shader.vertexShader.replace('varying vec3 vLimbPlace;', 'varying vec3 vLimbPlace;\nvarying vec3 vLimbAround;\nvarying float vLimbSkin;\nuniform float limbSkin[5];')
        .replace('vLimbPlace = position;', 'vLimbPlace = position;\nvLimbAround = position - limb.xyz;\nvLimbSkin = limbSkin[int(floor(limb.w * 0.5 + 0.0001))] - fract(limb.w * 0.5 + 0.0001) * 2.0;');
      shader.fragmentShader = shader.fragmentShader
        .replace('varying vec3 vLimbPlace;', 'varying vec3 vLimbPlace;\nvarying vec3 vLimbAround;\nvarying float vLimbSkin;\nuniform vec3 limbTone;')
        .replace('#include <map_fragment>', `
  float around = atan(vLimbAround.z, vLimbAround.x) * 7.0 + sin(vLimb.z * 16.0) * 0.8;
  float threads = 0.5 + 0.5 * sin(around * 9.0 + sin(vLimb.z * 40.0) * 0.9), bellies = 0.5 + 0.5 * sin(around * 0.9 + vLimb.z * 5.0);
  float tendon = smoothstep(0.52, 0.62, vLimb.z) * smoothstep(0.55, 0.9, bellies) * 0.8;
  diffuseColor.rgb *= 0.55 + 0.45 * threads;
  diffuseColor.rgb *= 0.6 + 0.6 * bellies;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.50, 0.42), tendon);
  float edge = vLimbSkin + limbRough(vLimbPlace) * 0.02;
  float grown = smoothstep(-0.015, 0.02, edge);
  vec3 fresh = limbTone * mix(vec3(1.0, 0.62, 0.56), vec3(1.0), smoothstep(0.0, 0.22, edge));   // new skin is still pink
  diffuseColor.rgb = mix(diffuseColor.rgb, fresh, grown);`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor + 0.12 * threads, 0.55, grown);');
    },
  });
  return look;
}

function boneLook(ranges, key) {
  const look = new THREE.MeshStandardMaterial({ name: 'Bone', color: '#d9c9a4', roughness: 0.42, envMapIntensity: 1 });
  clip(look, key, ranges, {
    taper: 0.012, round: 0.25,
    change(shader) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
  float stains = 0.5 + 0.5 * limbRough(vLimbPlace * 0.35);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.05, 0.035), 0.16 + 0.5 * smoothstep(0.55, 0.95, stains) + 0.5 * smoothstep(0.10, 0.0, vLimb.y));`);
    },
  });
  return look;
}

// ---------------------------------------------------------------- the skeleton of a limb

/** One bone: thin in the middle and thick at both ends. */
function boneShape(from, to, thick, ends, sides = 8) {
  const long = from.distanceTo(to), profile = [];
  for (const [t, r] of [[0, 0.05], [0.015, 0.75], [0.06, 1], [0.14, 0.72], [0.28, 0.46], [0.5, 0.40], [0.72, 0.46], [0.86, 0.75], [0.94, 1], [0.985, 0.75], [1, 0.05]]) {
    const wide = thick * r / 0.40;
    profile.push(new THREE.Vector2(Math.min(wide, thick * ends), t * long));
  }
  const shape = new THREE.LatheGeometry(profile, sides);
  shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v1.subVectors(to, from).normalize()));
  shape.translate(from.x, from.y, from.z);
  return shape;
}

/** All the bones in your arms and legs, as one part that moves with your own bones. */
function makeSkeleton(rest, skeleton) {
  const home = (name) => new THREE.Vector3().setFromMatrixPosition(rest[name]);
  const list = [], add = (bone, shape) => list.push([bone, shape]);
  for (const s of ['l', 'r']) {
    const out = s === 'l' ? 1 : -1;
    const [S, E, W] = ['upperarm', 'lowerarm', 'hand'].map((name) => home(`${name}_${s}`)), K = home(`middle_01_${s}`);
    const across = home(`index_01_${s}`).sub(home(`pinky_01_${s}`)).normalize();
    add(`upperarm_${s}`, boneShape(S, E, 0.0105, 2.3));
    for (const [k, thick] of [[1, 0.0068], [-1, 0.0062]]) add(`lowerarm_twist_${s}`, boneShape(E.clone().addScaledVector(across, k * 0.010), W.clone().addScaledVector(across, k * 0.014), thick, 2.0));
    for (let k = 0; k < 6; k++) { // the small bones of the wrist
      const ball = new THREE.SphereGeometry(0.0085, 7, 5);
      ball.translate(...W.clone().addScaledVector(across, 0.0125 * (k % 3 - 1)).addScaledVector(v1.subVectors(K, W).normalize(), 0.006 + 0.014 * Math.floor(k / 3)).toArray());
      add(`hand_${s}`, ball);
    }
    for (const finger of FINGERS) {
      const [a, b, c] = [1, 2, 3].map((k) => home(`${finger}_0${k}_${s}`)), tip = c.clone().add(v1.subVectors(c, b).multiplyScalar(0.8)), thin = finger === 'thumb' ? 1.15 : finger === 'pinky' ? 0.85 : 1;
      if (finger !== 'thumb') add(`hand_${s}`, boneShape(a.clone().lerp(W, 0.72), a, 0.0036 * thin, 1.9, 6));
      add(`${finger}_01_${s}`, boneShape(a, b, 0.0037 * thin, 1.8, 6));
      add(`${finger}_02_${s}`, boneShape(b, c, 0.0032 * thin, 1.8, 6));
      add(`${finger}_03_${s}`, boneShape(c, tip, 0.0027 * thin, 1.7, 6));
    }
    const [H, N, F, B] = ['thigh', 'calf', 'foot', 'ball'].map((name) => home(`${name}_${s}`));
    add(`thigh_${s}`, boneShape(H, N, 0.0140, 2.4));
    add(`calf_${s}`, boneShape(N, F, 0.0125, 2.3));
    add(`calf_${s}`, boneShape(N.clone().add(v1.set(out * 0.030, -0.03, -0.012)), F.clone().add(v1.set(out * 0.026, -0.005, -0.006)), 0.0060, 1.8, 6));
    const cap = new THREE.SphereGeometry(0.019, 8, 6);  // the kneecap
    cap.scale(1, 1.15, 0.6);
    cap.translate(N.x, N.y, N.z + 0.040);
    add(`calf_${s}`, cap);
    const ahead = v3.subVectors(B, F).setY(0).normalize().clone(), low = Math.min(B.y, 0.03), heel = new THREE.SphereGeometry(0.026, 9, 6);
    heel.scale(0.85, 0.9, 1.35);
    heel.translate(F.x - ahead.x * 0.045, 0.040, F.z - ahead.z * 0.045);
    add(`foot_${s}`, heel);
    const middle = new THREE.SphereGeometry(0.026, 9, 6);
    middle.scale(1, 0.75, 1.3);
    middle.translate(F.x + ahead.x * 0.02, F.y - 0.030, F.z + ahead.z * 0.02);
    add(`foot_${s}`, middle);
    for (let k = 0; k < 5; k++) {
      const x = (k - 2) * 0.0155, from = new THREE.Vector3(F.x + ahead.x * 0.04 + x * 0.6 * ahead.z, F.y - 0.036, F.z + ahead.z * 0.04 - x * 0.6 * ahead.x), to = new THREE.Vector3(B.x + x * ahead.z, low, B.z - x * ahead.x), end = to.clone().addScaledVector(ahead, 0.052 - Math.abs(k - 1) * 0.004).setY(0.016);
      add(`foot_${s}`, boneShape(from, to, 0.0046, 1.8, 6));
      add(`ball_${s}`, boneShape(to, end, 0.0042, 1.7, 6));
    }
  }
  let n = 0, m = 0;
  for (const [, shape] of list) { n += shape.attributes.position.count; m += shape.index.count; }
  const place = new Float32Array(n * 3), way = new Float32Array(n * 3), bones = new Uint16Array(n * 4), much = new Float32Array(n * 4), index = new Uint16Array(m);
  let i = 0, j = 0;
  for (const [bone, shape] of list) {
    place.set(shape.attributes.position.array, i * 3);
    way.set(shape.attributes.normal.array, i * 3);
    const which = skeleton.bones.findIndex((one) => one.name === bone), count = shape.attributes.position.count;
    for (let k = 0; k < count; k++) { bones[(i + k) * 4] = Math.max(which, 0); much[(i + k) * 4] = 1; }
    for (const one of shape.index.array) index[j++] = one + i;
    i += count;
    shape.dispose();
  }
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.BufferAttribute(place, 3));
  all.setAttribute('normal', new THREE.BufferAttribute(way, 3));
  all.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  all.setAttribute('skinWeight', new THREE.BufferAttribute(much, 4));
  all.setIndex(new THREE.BufferAttribute(index, 1));
  return all;
}

// ---------------------------------------------------------------- one body

/**
 * The limbs of one body. `meshes()` gives its parts that you can see: { mesh, muscle } where `muscle` says for which limbs its
 * shape is also used for the muscles ('arm', 'leg' or 'both'). `bleeds(at, way, much)` is called when something bleeds.
 */
/** `by(place)` tells whose fist tears off what comes off there: { bone, palm(target), closed() }, or null. Without `closed` he drops it after a moment.
 * `who` is the player who is Bigfoot and does it, and `hand` with which hand ('l' or 'r'), as long as it comes off. */
export const torn = { by: null, who: null, hand: 'r' };

export function makeLimbs({ scene, skeleton, tone = [0.55, 0.32, 0.23], floorAt = () => 0, bleeds = () => {}, noise = () => {} }) {
  const rest = Object.fromEntries(skeleton.bones.map((bone, i) => [bone.name, skeleton.boneInverses[i].clone().invert()]));
  const bones = Object.fromEntries(skeleton.bones.map((bone) => [bone.name, bone]));
  const home = (name) => new THREE.Vector3().setFromMatrixPosition(rest[name]);
  const names = skeleton.bones.map((bone) => bone.name), limbs = names.map(limbOf);
  const chains = {};
  for (const limb of ORDER) {
    const [kind, s] = limb.split('_'), points = CHAINS[kind].map((name) => home(`${name}_${s}`));
    points.push(kind === 'arm' ? home(`middle_03_${s}`).multiplyScalar(2).sub(home(`middle_02_${s}`)) : points[3].clone().add(v1.subVectors(points[3], points[2]).setY(0).setLength(0.10)));
    const long = [0];
    for (let i = 1; i < points.length; i++) long.push(long.at(-1) + points[i].distanceTo(points[i - 1]));
    chains[limb] = { points, long, all: long.at(-1) };
  }
  const covers = rangesOf(), muscles = rangesOf(), bonesShow = rangesOf();
  const skin = { value: [-9, -9, -9, -9, -9] }, toneIs = { value: new THREE.Color(...tone) };
  muscles.value[NOTHING].set(9, -9);
  bonesShow.value[NOTHING].set(9, -9);
  const state = Object.fromEntries(ORDER.map((limb) => [limb, { lost: false, cut: 1, grown: 1, bleeds: 0 }]));
  const pieces = [];
  let under = [], inner = null, shadows = [];

  /** Where a point is on its limb: the middle of the limb there, and how far along it is. */
  function placeOf(limb, bone, at, out, i) {
    const { points, long, all } = chains[limb];
    let best = null;
    const from = /thumb|index|ring|pinky|middle/.test(bone) ? 3 : 0;
    for (let k = from ? 2 : 0; k + 1 < points.length; k++) {
      v1.subVectors(points[k + 1], points[k]);
      const t = clamp(v2.subVectors(at, points[k]).dot(v1) / v1.lengthSq(), 0, 1), gap = v2.copy(points[k]).addScaledVector(v1, t).distanceTo(at);
      if (!best || gap < best.gap) best = { gap, along: (long[k] + t * (long[k + 1] - long[k])) / all, x: v2.x, y: v2.y, z: v2.z };
    }
    const [, finger, s] = bone.match(/^(thumb|index|middle|ring|pinky)_0\d_([lr])$/) ?? [];
    if (finger) { // seen from its own bones
      let least = 9;
      const [a, b, c] = [1, 2, 3].map((k) => home(`${finger}_0${k}_${s}`)), line = [a, b, c, c.clone().multiplyScalar(2).sub(b)];
      for (let k = 0; k < 3; k++) {
        v1.subVectors(line[k + 1], line[k]);
        const t = clamp(v2.subVectors(at, line[k]).dot(v1) / v1.lengthSq(), 0, 1), gap = v2.copy(line[k]).addScaledVector(v1, t).distanceTo(at);
        if (gap < least) { least = gap; best.x = v2.x; best.y = v2.y; best.z = v2.z; }
      }
    }
    out[i * 4] = best.x; out[i * 4 + 1] = best.y; out[i * 4 + 2] = best.z;
    out[i * 4 + 3] = ORDER.indexOf(limb) * 2 + clamp(best.along, 0, 0.999);
  }

  function measure(shape, own = names, belongs = limbs) {
    if (shape.attributes.limb) return;
    const { position, skinIndex, skinWeight } = shape.attributes, out = new Float32Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      let much = 0, limb = null, bone = 0, most = 0;
      for (let k = 0; k < 4; k++) {
        const which = skinIndex.getComponent(i, k), weight = skinWeight.getComponent(i, k);
        if (belongs[which]) { much += weight; if (weight > most) { most = weight; limb = belongs[which]; bone = which; } }
      }
      v3.fromBufferAttribute(position, i);
      if (much > 0.35) placeOf(limb, own[bone], v3, out, i);
      else { v3.toArray(out, i * 4); out[i * 4 + 3] = NOTHING * 2; }
    }
    shape.setAttribute('limb', new THREE.BufferAttribute(out, 4));
  }

  /** The same shape, but only its arms or its legs. */
  function onlyLimbs(shape, kind) {
    const { limb } = shape.attributes, index = shape.index.array, list = [], fits = (i) => { const which = Math.floor(limb.getW(i) / 2 + 1e-4); return which < NOTHING && (kind === 'both' || ORDER[which].startsWith(kind)); };
    for (let i = 0, last = Math.min(index.length, shape.drawRange.count); i < last; i += 3) if (fits(index[i]) && fits(index[i + 1]) && fits(index[i + 2])) list.push(index[i], index[i + 1], index[i + 2]);
    const part = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'skinIndex', 'skinWeight', 'limb']) part.setAttribute(name, shape.attributes[name]);
    part.setIndex(list);
    return part;
  }

  const depthLook = () => { const look = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); clip(look, 'limb-depth', covers, {}); return look; };

  /** Tells which parts there are now. Call it again when the clothes change. */
  function cover(list) {
    for (const mesh of [...under, inner]) if (mesh) { mesh.removeFromParent(); if (mesh === inner) mesh.geometry.dispose(); mesh.material.dispose(); }
    for (const look of shadows) look.dispose();
    under = [];
    shadows = [];
    for (const { mesh, muscle, shape = mesh.geometry, only = null, shows = true } of list) {
      measure(mesh.geometry);
      measure(shape);
      if (shows) {
        clip(mesh.material, 'limb', covers, {});
        shadows.push(mesh.customDepthMaterial = depthLook());
      }
      if (!muscle) continue;
      const meat = new THREE.SkinnedMesh(onlyLimbs(shape, muscle), muscleLook(muscles, skin, toneIs, 'limb-muscle', only === 'cloth' ? 0.010 : 0.0035));
      meat.bind(skeleton, mesh.bindMatrix);
      meat.frustumCulled = false;
      meat.castShadow = true;
      meat.visible = false;
      meat.userData.shrinks = only === 'cloth' ? 0.010 : 0.0035;
      mesh.parent.add(meat);
      under.push(meat);
    }
    if (!list.length) return;
    const shape = makeSkeleton(rest, skeleton);
    measure(shape);
    inner = new THREE.SkinnedMesh(shape, boneLook(bonesShow, 'limb-bone'));
    inner.bind(skeleton, list[0].mesh.bindMatrix);
    inner.frustumCulled = false;
    inner.castShadow = true;
    inner.visible = false;
    list[0].mesh.parent.add(inner);
    cover.list = list;
    show();
  }

  /** Works out how much of each layer there is. */
  function show() {
    let any = false;
    ORDER.forEach((limb, i) => {
      const { lost, cut, grown } = state[limb];
      if (!lost) { covers.value[i].set(-9, 9); muscles.value[i].set(9, -9); bonesShow.value[i].set(9, -9); return; }
      any = true;
      const to = (from, until, start) => THREE.MathUtils.lerp(start, 1.10, smooth(grown, from, until) ** 0.9);
      const covered = to(0.66, 1, cut);
      covers.value[i].set(-9, covered);
      skin.value[i] = to(0.46, 0.84, cut - 0.02);
      muscles.value[i].set(cut - 0.06, to(0.22, 0.64, cut + 0.045) + 0.03);
      bonesShow.value[i].set(cut - 0.08, to(0, 0.40, cut + 0.055));
    });
    for (const mesh of under) mesh.visible = any;
    if (inner) inner.visible = any;
  }

  /** Where the end of what is left of a limb is, in the room. */
  function endOf(limb, target, way = null, along = state[limb].cut) {
    const { points, long, all } = chains[limb], [kind, s] = limb.split('_');
    let k = 0;
    while (k + 2 < points.length && long[k + 1] / all < along) k += 1;
    const bone = bones[`${CHAINS[kind][Math.min(k, 3)]}_${s}`], t = (along * all - long[k]) / (long[k + 1] - long[k]);
    m1.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[skeleton.bones.indexOf(bone)]);
    way?.subVectors(points[k + 1], points[k]).transformDirection(m1);
    return target.lerpVectors(points[k], points[k + 1], t).applyMatrix4(m1);
  }

  /** The part that came off: it keeps the bend it had, flies away, and lies down. */
  function throwPiece(limb, cut, fly) {
    const i = ORDER.indexOf(limb), group = new THREE.Group(), still = skeleton.bones.map((bone) => { const copy = new THREE.Bone(); copy.name = bone.name; copy.matrixAutoUpdate = false; return copy; });
    const middle = endOf(limb, new THREE.Vector3(), null, (cut + 1) / 2);
    still.forEach((copy, k) => { copy.matrix.copy(skeleton.bones[k].matrixWorld).premultiply(m1.makeTranslation(-middle.x, -middle.y, -middle.z)); group.add(copy); });
    const own = new THREE.Skeleton(still, skeleton.boneInverses), only = () => { const all = rangesOf(); all.value.forEach((one) => one.set(9, -9)); return all; };
    const outside = only(), inside = only(), core = only(), looks = [];
    outside.value[i].set(cut, 9);
    inside.value[i].set(cut - 0.045, cut + 0.10);
    core.value[i].set(cut - 0.055, cut + 0.10);
    const add = (mesh, shape, material) => { const copy = new THREE.SkinnedMesh(shape, material); copy.bind(own, new THREE.Matrix4()); copy.frustumCulled = false; copy.castShadow = true; group.add(copy); looks.push(material); };
    for (const { mesh, shows = true } of cover.list ?? []) {
      if (!shows) continue;
      const look = mesh.material.clone();                  // the same shader, with other numbers
      look.userData = { patches: (mesh.material.userData.patches ?? []).map((one) => (one.key === 'limb' ? null : one)).filter(Boolean) };
      const list = look.userData.patches;
      look.onBeforeCompile = (shader) => { for (const one of list) one.change(shader); };
      clip(look, 'limb', outside, {});
      const order = (mesh.material.userData.patches ?? []).map((one) => one.key);
      look.userData.patches.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      add(mesh, mesh.geometry, look);
    }
    for (const mesh of under) add(mesh, mesh.geometry, muscleLook(inside, { value: [-9, -9, -9, -9, -9] }, toneIs, 'limb-muscle', mesh.userData.shrinks));
    if (inner) add(inner, inner.geometry, boneLook(core, 'limb-bone'));
    group.position.copy(middle);
    scene.add(group);
    const kind = limb.split('_')[0];
    // which way it is long, so it can lie down flat
    const from = endOf(limb, new THREE.Vector3(), null, cut), long = new THREE.Vector3().subVectors(endOf(limb, new THREE.Vector3(), null, 0.98), from).normalize();
    pieces.push({ group, own, looks, long, half: from.distanceTo(middle), thick: kind === 'arm' ? 0.038 : 0.06, speed: fly.clone(), spin: new THREE.Vector3(random(-5, 5), random(-5, 5), random(-5, 5)), age: 0, rests: false });
    const fist = torn.by?.(from);
    if (fist) pieces.at(-1).fist = { ...fist, turn: turn.setFromRotationMatrix(m1.extractRotation(fist.bone.matrixWorld)).invert().clone(), until: fist.closed ? Infinity : 0.95 };
    if (pieces.length > 4) drop(pieces.shift());
  }
  const endOfPiece = (piece, target) => target.copy(piece.long).applyQuaternion(piece.group.quaternion).multiplyScalar(-piece.half).add(piece.group.position);
  function drop({ group, own, looks }) { scene.remove(group); own.dispose(); for (const look of looks) look.dispose(); }

  const at = new THREE.Vector3(), way = new THREE.Vector3(), low = new THREE.Vector3(), turn = new THREE.Quaternion();
  function movePieces(seconds) {
    for (const piece of [...pieces]) {
      const { group, speed, spin } = piece;
      piece.age += seconds;
      if (piece.fist) { // Bigfoot tore it off, and it is in his fist
        const { palm, bone, turn: way_, until, closed } = piece.fist;
        low.copy(group.position);
        palm(at);
        group.position.lerp(at, 1 - Math.exp(-seconds * 18));
        group.quaternion.slerp(turn.setFromRotationMatrix(m1.extractRotation(bone.matrixWorld)).multiply(way_), 1 - Math.exp(-seconds * 14));
        speed.lerp(way.subVectors(group.position, low).divideScalar(seconds).clampLength(0, closed ? 13 : 5), 0.4);
        spin.set(0, 0, 0);
        group.updateMatrixWorld(true);
        if (piece.age > until || closed?.() === false) { piece.fist = null; spin.set(random(-2, 2), random(-2, 2), random(-2, 2)).multiplyScalar(1 + speed.length() * 0.4); piece.age = 1; }
        if (Math.random() < seconds * (piece.age < 4 ? 16 : 3)) bleeds(endOfPiece(piece, at), way.set(0, -1, 0), 0.10);
        continue;
      }
      if (piece.age > LIES_FOR) { group.position.y -= seconds * 0.05; if (piece.age > LIES_FOR + 4) { pieces.splice(pieces.indexOf(piece), 1); drop(piece); } continue; }
      if (piece.rests) continue;
      speed.y -= 9.8 * seconds;
      group.position.addScaledVector(speed, seconds);
      const far = spin.length();
      if (far > 0.01) group.quaternion.premultiply(turn.setFromAxisAngle(way.copy(spin).divideScalar(far), far * seconds));
      way.copy(piece.long).applyQuaternion(group.quaternion);
      const floor = floorAt(group.position), drop_ = Math.abs(way.y) * piece.half + piece.thick;
      if (group.position.y - drop_ < floor) {
        const hard = -speed.y;
        if (hard > 1.2 && !piece.landed) { piece.landed = true; noise('thud', group.position, 0.6); bleeds(low.copy(group.position).setY(floor + 0.02), way.set(0, 1, 0), 0.4); }
        group.position.y = floor + drop_;
        speed.y = Math.max(hard * 0.22 - 0.3, 0);
        speed.x *= Math.exp(-seconds * 9); speed.z *= Math.exp(-seconds * 9);
        spin.multiplyScalar(Math.exp(-seconds * 6));
        // it falls over until it lies flat
        way.copy(piece.long).applyQuaternion(group.quaternion);
        low.crossVectors(way, at.set(way.x, 0, way.z).normalize());
        if (low.lengthSq() > 1e-5) group.quaternion.premultiply(turn.setFromAxisAngle(low.normalize(), Math.min(seconds * 5, Math.abs(Math.asin(clamp(way.y, -1, 1))))));
        if (Math.abs(way.y) < 0.02 && speed.length() < 0.12) piece.rests = true;
      }
      group.updateMatrixWorld(true);
    }
  }

  const all = {
    state, cover, endOf, pieces,
    /** How far along its limb a place in the rest pose is. */
    along(bone, at) { const limb = limbOf(bone), out = [0, 0, 0, 0]; if (!limb) return null; placeOf(limb, bone, at, out, 0); return { limb, along: out[3] % 2 }; },
    /** Whether a limb is there, all of it. */
    has: (limb) => !state[limb].lost,
    get any() { return ORDER.some((limb) => state[limb].lost); },
    get growing() { return ORDER.some((limb) => state[limb].lost && state[limb].grown > 0); },
    setTone(rgb) { toneIs.value.setRGB(...rgb); },
    /** A limb comes off at `cut`, from 0 (at the body) to 1. Returns false when that part is gone already. */
    lose(limb, cut, fly = new THREE.Vector3(), quietly = false) {
      const one = state[limb];
      if (!one || (one.lost && one.grown < 0.98)) return false;
      if (!quietly) throwPiece(limb, cut, fly);
      Object.assign(one, { lost: true, cut, grown: 0, bleeds: 5 });
      show();
      if (!quietly) { endOf(limb, at, way); bleeds(at.clone(), way.clone(), 1.2); noise('crunch', at, 0.9); }
      return true;
    },
    /** Grows what was lost. Returns whether something is growing. */
    grow(seconds) {
      let any = false;
      for (const limb of ORDER) {
        const one = state[limb];
        if (!one.lost) continue;
        any = true;
        const before = one.grown;
        one.grown = Math.min(one.grown + seconds / (GROWS_IN * (0.45 + 0.55 * (1 - one.cut))), 1);
        one.bleeds = 0;
        for (const [when, what, loud] of [[0.01, 'crunch', 0.5], [0.22, 'squish', 0.6], [0.46, 'squish', 0.7], [0.66, 'flap', 0.5]]) if (before < when && one.grown >= when) noise(what, endOf(limb, at), loud);
        if (one.grown >= 1) { one.lost = false; one.grown = 1; }
      }
      if (any) show();
      return any;
    },
    /** For the other players: two numbers for each limb. */
    write: () => ORDER.flatMap((limb) => { const { lost, cut, grown } = state[limb]; return lost ? [Math.round(cut * 100), Math.round(grown * 100)] : [0, 100]; }),
    read(list) {
      let changed = false;
      ORDER.forEach((limb, i) => {
        const cut = clamp((list[i * 2] | 0) / 100, 0, 0.95), grown = clamp((list[i * 2 + 1] | 0) / 100, 0, 1), one = state[limb], lost = cut > 0 && grown < 1;
        if (lost && !one.lost) { all.lose(limb, cut, new THREE.Vector3(random(-1, 1), 1.5, random(-1, 1)), grown > 0.2); }
        if (one.lost !== lost || one.grown !== grown) { Object.assign(one, { lost, cut: lost ? cut : 1, grown }); changed = true; }
      });
      if (changed) show();
    },
    reset() { for (const one of Object.values(state)) Object.assign(one, { lost: false, cut: 1, grown: 1, bleeds: 0 }); show(); },
    update(seconds) {
      for (const limb of ORDER) {
        const one = state[limb];
        if (!one.lost || one.bleeds <= 0) continue;
        one.bleeds -= seconds;
        if (Math.random() < seconds * 5 * one.bleeds) bleeds(endOf(limb, at, way).clone(), way.clone(), 0.12);
      }
      if (pieces.length) movePieces(seconds);
    },
    /** For the shaders to be ready before the first time: shows every layer for a moment. */
    get layers() { return [...under, inner].filter(Boolean); },
    dispose() { cover([]); for (const piece of pieces.splice(0)) drop(piece); },
  };
  return all;
}
export { ORDER as LIMBS };
