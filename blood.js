import * as THREE from 'three';
import { patch } from './looks.js?v=25';
import { NOISE } from './soak.js?v=25';
import { TABLE } from './weapons.js?v=25';
import { hits as hitsWall } from './solids.js?v=25';

// Blood you can see: open wounds, liquid that flies through the air, and what it leaves on everything it hits.
const MAX_WOUNDS = 10;             // the ones you see around them in the skin,
const REMEMBERED = 26;             // and the ones that keep bleeding
const MAX_STUMPS = 8;            // places where a part came off
const MAX_DROPS = 900;
const MAX_BITS = 44;              // bits of flesh, and
const MAX_SPLINTERS = 14;         // splinters of bone
const JET_DROPS = 105;            // how many drops a jet of blood is made of, every second
const MAX_MARKS = 1300;
const MAX_SPLASHES = 26;
const GRAVITY = 9.8;
const MARK = { print: 3, smear: 13, pools: [14, 15] };   // some of the 16 pictures of marks
const DROP_COLOR = new THREE.Color(0.17, 0.0026, 0.002);

const random = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const dummy = new THREE.Object3D();
const vector = new THREE.Vector3();
const vector2 = new THREE.Vector3();
const vector3 = new THREE.Vector3();
const turned = new THREE.Quaternion();
const FORWARD = new THREE.Vector3(0, 0, 1);

/** Adds code to one of three.js's own materials, so blood is painted per pixel on top of its normal look. */
function paintBlood(material, uniforms, declarations, paint, needsView = false) {
  patch(material, declarations + paint, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBloodPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBloodPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBloodPosition;
float bloodWet = 0.0;     // shiny, and how much
float bloodDamp = 0.0;    // soaked cloth: darker and a bit shiny
float bloodThick = 0.0;   // how high it lies, for its round edges
${NOISE}
${declarations}
${needsView ? VIEW : ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${paint}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, 0.46, bloodDamp), 0.14, bloodWet);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - bloodWet;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	if (bloodWet > 0.01) { // wet blood lies on top as a thick shiny layer
		vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
		vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
		float area = dot(sx, r1);
		vec3 slope = sign(area) * (dFdx(bloodThick) * r1 + dFdy(bloodThick) * r2);
		normal = normalize(mix(normal, normalize(abs(area) * normal - slope * 0.0045), bloodWet));
	}`);
  });
}

// Which way you look at him, turned back into his rest pose. That makes it possible to look into a wound.
const VIEW = /* glsl */`
vec3 bloodView() {
  vec3 r1 = dFdx(vBloodPosition), r2 = dFdy(vBloodPosition), v1 = dFdx(-vViewPosition), v2 = dFdy(-vViewPosition);
  vec3 rn = normalize(cross(r1, r2)), vn = normalize(cross(v1, v2));
  r1 = normalize(r1); v1 = normalize(v1);
  vec3 V = normalize(vViewPosition);
  return r1 * dot(V, v1) + cross(rn, r1) * dot(V, cross(vn, v1)) + rn * dot(V, vn);
}`;

/** The open wounds on one body. They are remembered in its rest pose, so they move with the skin and clothes. */
export function makeWounds() {
  const uniforms = {
    opening: { value: new THREE.Vector4(0, 0, 0, 0) },   // a hole in his chest: where, and how wide (see chest.js)
    woundStart: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) }, // w: seconds it has bled
    woundEnd: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) },   // w: how wide it is
    woundOut: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4(0, 0, 1, 0)) }, // w: how deep it is
    woundBlunt: { value: new Array(MAX_WOUNDS).fill(0) }, // 1: from a punch, so it bruises and hardly bleeds
    woundCount: { value: 0 },
    stumpAt: { value: Array.from({ length: MAX_STUMPS }, () => new THREE.Vector4(0, -9, 0, 0.1)) },  // w: how thick it is there
    stumpWay: { value: Array.from({ length: MAX_STUMPS }, () => new THREE.Vector4(0, 1, 0, 0)) },     // w: seconds it has bled
    stumpCount: { value: 0 },
    bloodless: { value: 0 },
    choked: { value: 0 },          // how red his head is because he gets no air. More than 1: blue
    neckAt: { value: 9 },          // where his head begins, in the rest pose
  };
  const wounds = [];
  let next = 0;

  const declarations = /* glsl */`
uniform vec4 opening;
uniform vec4 woundStart[${MAX_WOUNDS}];
uniform vec4 woundEnd[${MAX_WOUNDS}];
uniform vec4 woundOut[${MAX_WOUNDS}];
uniform float woundBlunt[${MAX_WOUNDS}];
uniform int woundCount;
uniform vec4 stumpAt[${MAX_STUMPS}];
uniform vec4 stumpWay[${MAX_STUMPS}];
uniform int stumpCount;
uniform float bloodless;
uniform float choked;
uniform float neckAt;`;

  // Blood from the picture: soaked into cloth, or lying on skin.
  const fromPicture = (cloth) => /* glsl */`
  if (stain.r + stain.g > 0.004) {
    float edge = stain.r + (coarse - 0.5) * ${cloth ? '0.13' : '0.20'} + (fine - 0.5) * 0.09;
    ${cloth ? /* glsl */`
    float thread = texture2D(threads, vMapUv * 62.0).z;
    edge += (thread - 0.5) * 0.10;
    float soaked = smoothstep(0.10, 0.17, edge), deep = smoothstep(0.12, 0.60, edge);
    float rim = soaked * (1.0 - smoothstep(0.17, 0.34, edge));       // it collects at the edge of a stain
    float bright = dot(diffuseColor.rgb, vec3(0.3333));
    vec3 dye = mix(vec3(0.46, 0.022, 0.016), vec3(0.115, 0.0035, 0.003), deep) * (0.30 + 1.15 * bright) * (1.0 - 0.38 * rim) * (0.80 + 0.28 * thread);
    dye = mix(dye * vec3(0.62, 0.80, 0.75), dye, stain.b);
    diffuseColor.rgb = mix(diffuseColor.rgb, dye, soaked * 0.97);
    bloodDamp = soaked * (0.35 + 0.65 * deep) * stain.b;` : /* glsl */`
    float film = smoothstep(0.08, 0.55, edge);                        // a thin layer: the skin shines through
    diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.50, 0.12, 0.10), vec3(0.66, 0.085, 0.065), stain.b), film * 0.93);
    bloodWet = film * 0.45 * stain.b;`}
    float top = smoothstep(0.30, 0.52, stain.g + (fine - 0.5) * 0.22 + (coarse - 0.5) * 0.12);
    vec3 thick = mix(vec3(0.25, 0.0058, 0.0044), vec3(0.112, 0.0018, 0.0016), smoothstep(0.45, 1.0, stain.g));
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(thick * vec3(0.55, 0.9, 0.9), thick, stain.b), top * ${cloth ? '0.90' : '0.97'});
    bloodWet = max(bloodWet, top * (0.25 + 0.75 * stain.b) * ${cloth ? '0.72' : '1.0'});
    bloodThick = smoothstep(0.20, 1.0, stain.g) * 0.8 + fine * 0.07 * top;
  }`;

  // Hair and shoes have no picture. Blood is drawn around the wounds there.
  const around = /* glsl */`
  float soaked = 0.0;
  for (int i = 0; i < ${MAX_WOUNDS}; i++) {
    if (i >= woundCount) break;
    vec3 a = woundStart[i].xyz, ab = woundEnd[i].xyz - a;
    float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
    float reach = (0.018 + 0.05 * (1.0 - exp(-woundStart[i].w * 0.4))) * mix(1.0, 0.45, woundBlunt[i]);
    soaked = max(soaked, 1.0 - smoothstep(reach * 0.6, reach, length(p - (a + ab * t)) + (coarse - 0.5) * reach * 1.1));
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.002, 0.002), soaked * 0.95);
  bloodWet = soaked * 0.85;
  bloodThick = soaked * coarse;`;

  // A wound is a slit you can look into: skin on the edge, then fat, then muscle, and it fills up with blood.
  const openWounds = (cloth) => /* glsl */`
  for (int i = 0; i < ${MAX_WOUNDS}; i++) {
    if (i >= woundCount) break;
    vec3 along = woundEnd[i].xyz - woundStart[i].xyz, outward = woundOut[i].xyz;
    vec3 d = p - (woundStart[i].xyz + along * 0.5);
    float high = dot(d, outward);
    float reach = length(along) * 0.5;
    if (abs(high) > 0.055 || dot(d, d) > (reach + 0.06) * (reach + 0.06)) continue;
    along /= 2.0 * reach;
    vec3 across = normalize(cross(outward, along));
    float wide = woundEnd[i].w, age = woundStart[i].w;
    vec2 q = vec2(dot(d, along), dot(d, across));
    if (woundBlunt[i] > 0.5) { // a punch: a bruise, with split skin in the middle
      float r = length(vec2(max(abs(q.x) - reach, 0.0), q.y));
      float dark = min(age * 1.5, 1.0) * (1.0 - smoothstep(0.012, 0.052, r + (coarse - 0.5) * 0.02));
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.31, 0.38), dark * ${cloth ? '0.0' : '0.85'});
      float split = 1.0 - smoothstep(wide * 0.10, wide * 0.24, r + (fine - 0.5) * 0.006);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.004, 0.004), split);
      bloodWet = max(bloodWet, split);
      continue;
    }
    // cuts and stabs are real models (see gashes.js). Only the skin around them is swollen and red here
    float over = max(abs(q.x) - reach, 0.0), near = length(vec2(over, max(abs(q.y) - wide, 0.0)));
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.42, 0.40), (1.0 - smoothstep(0.002, 0.016, near)) * ${cloth ? '0.0' : '0.8'});
  }`;

  const stumpBlood = /* glsl */`
  if (stumpCount > 0) {
    float streaks = bloodNoise(vec3(p.x * 62.0, p.y * 3.0, p.z * 62.0)), wetHere = 0.0;
    for (int i = 0; i < ${MAX_STUMPS}; i++) { // everything around a lost part is soaked, and it runs further with time
      if (i >= stumpCount) break;
      vec3 d = p - stumpAt[i].xyz;
      float along = abs(dot(d, stumpWay[i].xyz)), thick = stumpAt[i].w, age = stumpWay[i].w;
      if (along > 0.45 || length(d - dot(d, stumpWay[i].xyz) * stumpWay[i].xyz) > thick * 1.35 + 0.004) continue;
      float reach = thick * (0.55 + 1.1 * (1.0 - exp(-age * 0.5))) + min(0.02 + 0.22 * (1.0 - exp(-age * 0.12)), thick * 4.0) * smoothstep(0.35, 0.75, streaks);
      wetHere = max(wetHere, 1.0 - smoothstep(reach * 0.75, reach, along + (coarse - 0.5) * thick * 0.9 + (fine - 0.5) * 0.012));
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.19, 0.0035, 0.0035), vec3(0.052, 0.0006, 0.001), clamp(wetHere * 0.75 + fine * 0.35, 0.0, 1.0)), wetHere * 0.96);
    bloodWet = max(bloodWet, wetHere * 0.9);
    bloodThick = max(bloodThick, wetHere * (0.55 + 0.45 * coarse));
  }`;

  return {
    wounds,
    /** Lets a material show this blood. `picture` is where drops and stains are painted, if it has one. */
    /** His chest is open at a place in the rest pose, `wide` metres to each side. 0 closes it. */
    open(at, wide) { uniforms.opening.value.set(at?.x ?? 0, at?.y ?? 0, at?.z ?? 0, wide); },
    get opening() { return uniforms.opening.value; },
    paintOn(material, picture = null, cloth = false) {
      const code = picture ? `
float torn = 9.0;
if (opening.w > 0.0) { // a hole with ragged edges
  vec3 o = vBloodPosition - opening.xyz;
  if (abs(o.z) < 0.085) {
    torn = length(o.xy * vec2(1.0, 0.86)) / opening.w + (bloodNoise(vBloodPosition * 52.0) - 0.5) * 0.62 + (bloodNoise(vBloodPosition * 210.0) - 0.5) * 0.20;
    if (torn < ${cloth ? '1.14' : '1.0'}) discard;
  }
}${cloth ? '' : `
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.45, 0.40, 0.15))) * vec3(1.02, 0.99, 0.95) + 0.015, bloodless * 0.62); // without blood he gets pale`}
${cloth ? '' : `
if (choked > 0.01) { // no air: his face turns red, and then blue
  float up = smoothstep(neckAt - 0.02, neckAt + 0.05, vBloodPosition.y);
  diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(1.02, 0.60, 0.56), vec3(0.62, 0.50, 0.72), smoothstep(0.7, 1.7, choked)), up * min(choked, 1.0));
}`}
vec4 stain = texture2D(bloodPicture, vMapUv);
${cloth ? '' : `
if (stain.a > 0.01) { // bruises: red and swollen, then purple, nearly black in the middle, with a yellow edge
  float beaten = clamp(stain.a * (0.82 + 0.5 * bloodNoise(vBloodPosition * 60.0)), 0.0, 1.0);
  vec3 tint = mix(vec3(0.96, 0.86, 0.66), vec3(0.90, 0.52, 0.48), smoothstep(0.06, 0.28, beaten));
  tint = mix(tint, vec3(0.52, 0.27, 0.38), smoothstep(0.30, 0.62, beaten));
  tint = mix(tint, vec3(0.24, 0.12, 0.21), smoothstep(0.66, 1.0, beaten));
  diffuseColor.rgb *= mix(vec3(1.0), tint, smoothstep(0.0, 0.14, stain.a));
}`}
if (stain.r + stain.g > 0.003 || stumpCount > 0) { // clean skin and clothes cost nothing
  vec3 p = vBloodPosition;
  float coarse = bloodNoise(p * 34.0), fine = bloodNoise(p * 150.0);
  ${fromPicture(cloth)}
  ${openWounds(cloth)}
  ${stumpBlood}
}
if (torn < 1.7) { // raw flesh around it
  float raw = 1.0 - smoothstep(${cloth ? '1.18, 1.6' : '1.05, 1.5'}, torn);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.0045, 0.0035) * (0.7 + 0.6 * bloodNoise(vBloodPosition * 120.0)), raw * 0.94);
  bloodWet = max(bloodWet, raw * 0.8);
}` : `
if (woundCount + stumpCount > 0) {
  vec3 p = vBloodPosition;
  float coarse = bloodNoise(p * 34.0), fine = bloodNoise(p * 150.0);
  ${around}
  ${stumpBlood}
}`;
      paintBlood(material, picture ? { ...uniforms, bloodPicture: picture } : uniforms, declarations + (picture ? '\nuniform sampler2D bloodPicture;' : ''), code, true);
    },
    /**
     * Adds a wound. `bone` carries it, and `start`, `end` and `outward` are in the body's rest pose.
     * `width` is half of how far it is open, `depth` how deep it goes. Returns it, so it can be changed later.
     */
    add(bone, inverse, start, end, outward, width, depth, strength, blunt = false) {
      const i = next % MAX_WOUNDS, k = next % REMEMBERED;
      next += 1;
      uniforms.woundStart.value[i].set(start.x, start.y, start.z, 0);
      uniforms.woundEnd.value[i].set(end.x, end.y, end.z, width);
      uniforms.woundOut.value[i].set(outward.x, outward.y, outward.z, depth);
      uniforms.woundBlunt.value[i] = blunt ? 1 : 0;
      uniforms.woundCount.value = Math.min(next, MAX_WOUNDS);
      return (wounds[k] = {
        bone, local: start.clone().lerp(end, 0.5).applyMatrix4(inverse), outward: outward.clone().transformDirection(inverse), strength, blunt, age: 0, wait: 0, jet: {}, number: next - 1,
        /** Pulls the wound further open. */
        gape() {},
      });
    },
    /** Remembers where a part came off: `at` and `way` in the rest pose, and how thick it is there. */
    addStump(at, way, thick) {
      const i = Math.min(uniforms.stumpCount.value, MAX_STUMPS - 1);
      uniforms.stumpAt.value[i].set(at.x, at.y, at.z, thick);
      uniforms.stumpWay.value[i].set(way.x, way.y, way.z, 0);
      uniforms.stumpCount.value = i + 1;
    },
    /** How pale he is, from 0 to 1. */
    pale(much) { uniforms.bloodless.value = much; },
    /** How little air he gets: 1 is red, more is blue. */
    choke(much) { uniforms.choked.value = much; },
    /** Where his head begins, in the rest pose. */
    headFrom(height) { uniforms.neckAt.value = height; },
    clear() {
      uniforms.stumpCount.value = 0;
      next = 0;
      wounds.length = 0;
      uniforms.woundCount.value = 0;
    },
    /** Keeps wounds bleeding and dripping. `alive` lets them pump with his heartbeat. */
    update(seconds, blood, alive = true, owner = null) {
      for (let i = 0; i < uniforms.stumpCount.value; i++) uniforms.stumpWay.value[i].w += seconds;
      wounds.forEach((wound) => {
        wound.age += seconds;
        if (wound.number > next - MAX_WOUNDS) uniforms.woundStart.value[wound.number % MAX_WOUNDS].w = wound.age;
        wound.wait -= seconds;
        if (wound.age > 30 || wound.plugged) return;
        const beat = alive ? Math.max(Math.sin(wound.age * 8.5), 0) ** 2 : 0.15;
        const force = wound.strength * Math.exp(-wound.age * (alive ? wound.slow ?? 0.2 : 0.8));
        if (force * beat > 0.42 && !wound.blunt) { // his heart pumps it out in a jet
          vector.copy(wound.local).applyMatrix4(wound.bone.matrixWorld);
          vector2.copy(wound.outward).transformDirection(wound.bone.matrixWorld);
          vector2.y += 0.25;
          wound.jet.owner = owner;
          blood.squirt(wound.jet, vector, vector2.multiplyScalar(0.35 + 1.5 * force * beat), 0.0021 + 0.0017 * Math.min(force, 1.2), seconds);
        } else blood.stopJet(wound.jet);
        if (wound.wait > 0) return;
        wound.wait = random(0.6, 1.4) / (3 + 60 * force * (0.2 + 0.8 * beat));
        if (force < 0.03) return;
        vector.copy(wound.local).applyMatrix4(wound.bone.matrixWorld);
        vector2.copy(wound.outward).transformDirection(wound.bone.matrixWorld).multiplyScalar(0.12 + 2.1 * force * beat);
        vector2.x += random(-0.12, 0.12);
        vector2.y += random(-0.1, 0.2) + 0.6 * force * beat;
        vector2.z += random(-0.12, 0.12);
        blood.drop(vector, vector2, random(0.0022, 0.0052) * (0.8 + 0.5 * force));
      });
    },
  };
}

/**
 * Blood that covers a weapon more with every hit. `from` is the height in the model where it starts, and `to` the end that hits.
 */
export function makeCoat(from, to) {
  const uniforms = { bloodCoat: { value: 0 }, bloodSpan: { value: new THREE.Vector2(from, to) } };
  const paint = /* glsl */`
{
  vec3 p = vBloodPosition;
  float along = clamp((p.y - bloodSpan.x) / (bloodSpan.y - bloodSpan.x), 0.0, 1.0);
  float n = bloodNoise(vec3(p.x * 90.0, p.y * 24.0, p.z * 90.0)) * 0.6 + bloodNoise(p * 60.0) * 0.4;
  float cover = bloodCoat * smoothstep(0.02, 0.4, along);
  bloodWet = smoothstep(1.0 - cover, 1.0 - cover + 0.10, n + 0.06) * step(0.001, bloodCoat);
  bloodThick = bloodWet * (0.5 + n);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.16, 0.002, 0.002), vec3(0.05, 0.0005, 0.001), n), bloodWet * 0.97);
}`;
  return {
    /** Adds blood, but never covers it completely. */
    add(amount) { uniforms.bloodCoat.value = Math.min(uniforms.bloodCoat.value + amount, 0.92); },
    get level() { return uniforms.bloodCoat.value; },
    paintOn(material) { paintBlood(material, uniforms, 'uniform float bloodCoat;\nuniform vec2 bloodSpan;', paint); },
  };
}

let mistPicture = null;
/** A soft, speckled cloud, drawn once. */
function drawMist() {
  if (mistPicture) return mistPicture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const draw = canvas.getContext('2d');
  for (let i = 0; i < 420; i++) {
    const angle = random(0, 6.28);
    const far = 58 * Math.random() ** 0.8;
    const r = random(0.5, 5.5) * (1.1 - far / 60);
    draw.fillStyle = `rgba(255,255,255,${(0.05 + 0.5 * (r < 1.6)) * (1.15 - far / 60)})`;
    draw.beginPath();
    draw.arc(64 + Math.cos(angle) * far, 64 + Math.sin(angle) * far, Math.max(r, 0.5), 0, 7);
    draw.fill();
  }
  mistPicture = new THREE.CanvasTexture(canvas);
  return mistPicture;
}

/**
 * Everything that flies and lands. `sheets` are the two pictures with splashes and marks, `sun` is where the light comes from,
 * and `catchers()` gives everyone who can be hit by a drop: things with `catches(from, to)` and `soak`.
 */
export function makeBlood({ scene, floorSize, sheets, sun, catchers }) {
  const edge = floorSize / 2;
  const nothing = new THREE.Matrix4().makeScale(0, 0, 0);
  const time = { value: 0 };

  const wallAt = new THREE.Vector3(), wallOut = new THREE.Vector3();
  // --- drops
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 7, 5), new THREE.MeshStandardMaterial({ color: DROP_COLOR, roughness: 0.12, metalness: 0 }), MAX_DROPS);
  drops.frustumCulled = false;
  for (let i = 0; i < MAX_DROPS; i++) drops.setMatrixAt(i, nothing);
  drops.count = 1;            // only the ones that are in the air are drawn
  scene.add(drops);
  const flying = Array.from({ length: MAX_DROPS }, () => ({ alive: false, at: new THREE.Vector3(), old: new THREE.Vector3(), speed: new THREE.Vector3(), size: 0, age: 0, spray: 0, number: 0, owner: null, before: null, beforeNumber: 0, tears: 0 }));
  let born = 0;
  let nextDrop = 0;
  let turn = 0;

  // --- marks on the floor, the table and the walls
  const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); // its top points to -Z
  const cell = new THREE.InstancedBufferAttribute(new Float32Array(MAX_MARKS * 4), 4); // which picture, when it landed, and how much blood
  quad.setAttribute('markCell', cell);
  const look = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.125, 0.0026, 0.0019), roughness: 0.17, metalness: 0, envMapIntensity: 0.34, alphaMap: sheets.marks, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  look.onBeforeCompile = (shader) => {
    shader.uniforms.now = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 markCell;\nvarying float vBorn;\nvarying float vMuch;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvAlphaMapUv = uv * 0.25 + markCell.xy;\nvBorn = markCell.z;\nvMuch = markCell.w;');
    // thin at the rim and thick in the middle: lighter red there, a round shiny edge, and nearly black where it is deep
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float now;\nvarying float vBorn;\nvarying float vMuch;\n${NOISE}`)
      .replace('#include <alphamap_fragment>', `
	float layer = texture2D(alphaMap, vAlphaMapUv).g * vMuch;
	float lumps = bloodNoise(vec3(vAlphaMapUv * 90.0, vBorn));
	float fresh = exp(-max(now - vBorn, 0.0) / 70.0);
	diffuseColor.a *= smoothstep(0.24, 0.34, layer) * (0.84 + 0.14 * smoothstep(0.4, 0.95, layer));
	diffuseColor.rgb *= mix(1.45, 0.42, smoothstep(0.34, 0.95, layer) * (0.75 + 0.4 * lumps));
	diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.50, 0.72, 0.62), diffuseColor.rgb, fresh);
	if (diffuseColor.a < 0.02) discard;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.62, roughnessFactor, fresh);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	{
		float bulge = layer * 0.0015 + lumps * 0.00035;
		vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
		vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
		float area = dot(sx, r1);
		normal = normalize(abs(area) * normal - sign(area) * (dFdx(bulge) * r1 + dFdy(bulge) * r2));
	}`);
  };
  const marks = new THREE.InstancedMesh(quad, look, MAX_MARKS);
  marks.frustumCulled = false;
  marks.renderOrder = 1;
  marks.receiveShadow = true;
  for (let i = 0; i < MAX_MARKS; i++) marks.setMatrixAt(i, nothing);
  marks.count = 0;
  scene.add(marks);
  const pools = [];
  let nextMark = 0;

  /** Leaves a mark. `kind` is one of the 16 pictures, `turned` how it lies, and `up` which way the surface faces. */
  function mark(x, y, z, width, length, turned, kind, wall = null, much = 1) {
    let i = nextMark;
    nextMark = (nextMark + 1) % MAX_MARKS;
    if (pools.some((one) => one.index === i)) { i = nextMark; nextMark = (nextMark + 1) % MAX_MARKS; }
    if (i >= marks.count) marks.count = i + 1;
    dummy.position.set(x, y + (wall ? 0 : 0.0018 + (i % 70) * 0.00002), z);
    dummy.rotation.set(0, turned, 0);
    if (wall) dummy.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, wall).multiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, turned));
    dummy.scale.set(width, 1, length);
    dummy.updateMatrix();
    marks.setMatrixAt(i, dummy.matrix);
    cell.setXYZW(i, (kind % 4) * 0.25, 0.75 - Math.floor(kind / 4) * 0.25, time.value, much);
    marks.instanceMatrix.addUpdateRange(i * 16, 16);
    cell.addUpdateRange(i * 4, 4);
    marks.instanceMatrix.needsUpdate = cell.needsUpdate = true;
    return i;
  }

  // --- splashes: liquid that tears apart in the air
  const sheet = new THREE.InstancedBufferGeometry();
  sheet.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0], 3));
  sheet.setIndex([0, 1, 2, 0, 2, 3]);
  sheet.instanceCount = MAX_SPLASHES;
  const place = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPLASHES * 4), 4), way = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPLASHES * 4), 4);
  sheet.setAttribute('place', place);   // where it starts, and how big it is
  sheet.setAttribute('way', way);       // where it flies, and which picture of the film
  const splashLook = new THREE.ShaderMaterial({
    uniforms: { film: { value: sheets.splash }, sun: { value: sun } },
    vertexShader: /* glsl */`
attribute vec4 place;
attribute vec4 way;
varying vec2 vUv;
varying vec3 vSide, vAlong, vSeen;
void main() {
  vec3 side = normalize(cross(way.xyz, cameraPosition - place.xyz));
  vec3 world = place.xyz + (way.xyz * (position.x - 0.08) + side * position.y) * place.w;
  float frame = floor(way.w);
  vUv = (vec2(mod(frame, 8.0), 7.0 - floor(frame / 8.0)) + vec2(position.x, position.y + 0.5)) / 8.0;
  vSide = side; vAlong = way.xyz; vSeen = cameraPosition - world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`,
    fragmentShader: /* glsl */`
uniform sampler2D film;
uniform vec3 sun;
varying vec2 vUv;
varying vec3 vSide, vAlong, vSeen;
void main() {
  float high = texture2D(film, vUv).r;
  float solid = smoothstep(0.20, 0.32, high);
  if (solid < 0.03) discard;
  const float step1 = 1.0 / 1536.0;
  float dx = texture2D(film, vUv + vec2(step1, 0.0)).r - texture2D(film, vUv - vec2(step1, 0.0)).r;
  float dy = texture2D(film, vUv + vec2(0.0, step1)).r - texture2D(film, vUv - vec2(0.0, step1)).r;
  vec3 seen = normalize(vSeen);
  vec3 normal = normalize(seen - (vAlong * dx + vSide * dy) * 1.7);
  float lit = max(dot(normal, sun), 0.0), shine = pow(max(dot(normal, normalize(sun + seen)), 0.0), 150.0);
  float rim = pow(1.0 - max(dot(normal, seen), 0.0), 4.0);
  vec3 red = mix(vec3(0.150, 0.0034, 0.0026), vec3(0.034, 0.0006, 0.0006), smoothstep(0.30, 0.85, high)); // light shines through where it is thin
  gl_FragColor = vec4(red * (0.75 + 2.1 * lit) + vec3(1.0, 0.94, 0.86) * shine * 0.80 + vec3(0.42, 0.52, 0.66) * rim * 0.10, solid * 0.96);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const splashes = new THREE.Mesh(sheet, splashLook);
  splashes.frustumCulled = false;
  splashes.renderOrder = 4;
  scene.add(splashes);
  const bursts = Array.from({ length: MAX_SPLASHES }, () => ({ age: 9, life: 1, size: 0, film: 0, at: new THREE.Vector3(), way: new THREE.Vector3(1, 0, 0), speed: 0 }));
  let nextBurst = 0;

  function burst(at, direction, size, life = 0.34) {
    const one = bursts[nextBurst];
    nextBurst = (nextBurst + 1) % MAX_SPLASHES;
    one.age = 0;
    one.life = life * random(0.8, 1.25);
    one.size = size * random(0.8, 1.2);
    one.film = Math.floor(random(0, 4));
    one.at.copy(at);
    one.way.copy(direction).normalize();
    if (Math.abs(one.way.y) > 0.98) one.way.x += 0.15;
    one.way.normalize();
    one.speed = random(0.3, 0.9);
  }

  function drop(at, speed, size, spray = 0) {
    const one = flying[nextDrop];
    nextDrop = (nextDrop + 1) % MAX_DROPS;
    one.alive = true;
    one.at.copy(at);
    one.old.copy(at);
    one.speed.copy(speed);
    one.size = size;
    one.age = 0;
    one.number = ++born;
    one.owner = null;
    one.before = null;
    one.spray = spray; // more than 0: a cloud of tiny drops that leaves a whole patch of dots this wide
    return one;
  }

  /**
   * Blood that comes out under pressure: a jet of drops that hang together until it tears apart. Call it every frame with
   * the same `jet` object. `speed` is how it leaves the body, and `wide` half of how thick it is.
   */
  function squirt(jet, at, speed, wide, seconds) {
    jet.at ??= at.clone();
    jet.speed ??= speed.clone();
    if (!jet.on) { jet.at.copy(at); jet.speed.copy(speed); jet.last = null; jet.owed = 0; }
    jet.on = true;
    jet.owed += seconds * JET_DROPS;
    const count = Math.floor(jet.owed);
    jet.owed -= count;
    for (let i = 0; i < count; i++) {
      const t = (i + 1) / count, flew = (1 - t) * seconds;   // the ones that left earlier are further by now
      vector.lerpVectors(jet.speed, speed, t);
      const wild = 0.012 * vector.length();
      vector.x += random(-wild, wild);
      vector.y += random(-wild, wild);
      vector.z += random(-wild, wild);
      vector3.lerpVectors(jet.at, at, t).addScaledVector(vector, flew);
      const one = drop(vector3, vector, wide * random(0.8, 1.15));
      if (jet.last?.alive && jet.last.number === jet.number) { one.before = jet.last; one.beforeNumber = jet.number; }
      one.tears = random(0.16, 0.42);
      one.owner = jet.owner ?? null;
      jet.last = one;
      jet.number = one.number;
    }
    jet.at.copy(at);
    jet.speed.copy(speed);
  }
  const stopJet = (jet) => { jet.on = false; };

  // --- bits of flesh and splinters of bone
  const lump = new THREE.IcosahedronGeometry(1, 1), lumpAt = lump.attributes.position, shades = [];
  const bumps = new Map();
  for (let i = 0; i < lumpAt.count; i++) {
    const key = [0, 1, 2].map((k) => lumpAt.getComponent(i, k).toFixed(2)).join();
    if (!bumps.has(key)) bumps.set(key, [random(0.62, 1.2), Math.random()]);
    const [far, tone] = bumps.get(key);
    lumpAt.setXYZ(i, lumpAt.getX(i) * far, lumpAt.getY(i) * far * 0.62, lumpAt.getZ(i) * far);
    if (tone > 0.86) shades.push(0.55, 0.30, 0.13);          // a bit of fat
    else shades.push(0.20 + tone * 0.16, 0.006 + tone * 0.014, 0.006 + tone * 0.010);
  }
  lump.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  lump.computeVertexNormals();
  const splinter = new THREE.ConeGeometry(0.34, 2, 5).toNonIndexed();
  splinter.computeVertexNormals();
  const flesh = new THREE.InstancedMesh(lump, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0 }), MAX_BITS);
  const bone = new THREE.InstancedMesh(splinter, new THREE.MeshStandardMaterial({ color: new THREE.Color(0.62, 0.42, 0.30), roughness: 0.42, metalness: 0 }), MAX_SPLINTERS);
  const bits = [];
  for (const [mesh, most] of [[flesh, MAX_BITS], [bone, MAX_SPLINTERS]]) {
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    for (let i = 0; i < most; i++) {
      mesh.setMatrixAt(i, nothing);
      bits.push({ mesh, i, alive: false, rests: false, at: new THREE.Vector3(), speed: new THREE.Vector3(), turn: new THREE.Quaternion(), axis: new THREE.Vector3(), spin: 0, size: 0, long: 1, wait: 0, slid: 0 });
    }
    scene.add(mesh);
  }
  let nextFlesh = 0, nextBone = 0;

  /** Throws bits of flesh into the room, and splinters of bone. `big` is how big they are, in metres. */
  function chunks(at, swing, outward, count, big = 0.012, splinters = 0) {
    for (let k = 0; k < count + splinters; k++) {
      const isBone = k >= count;
      const one = isBone ? bits[MAX_BITS + (nextBone++ % MAX_SPLINTERS)] : bits[nextFlesh++ % MAX_BITS];
      one.alive = true;
      one.rests = false;
      one.at.set(at.x + random(-0.02, 0.02), at.y + random(-0.02, 0.02), at.z + random(-0.02, 0.02));
      one.speed.copy(swing).multiplyScalar(random(0.4, 2.6)).addScaledVector(outward, random(0.2, 1.7));
      one.speed.x += random(-0.9, 0.9);
      one.speed.y += random(0.2, 1.9);
      one.speed.z += random(-0.9, 0.9);
      one.axis.set(random(-1, 1), random(-1, 1), random(-1, 1)).normalize();
      one.turn.setFromAxisAngle(one.axis, random(0, 6));
      one.spin = random(4, 22);
      one.size = isBone ? big * random(0.35, 0.8) : big * (0.35 + 0.9 * Math.random() ** 1.8);
      one.long = isBone ? 1 : random(0.8, 1.9);
      one.wait = random(0, 0.05);
      one.slid = 0;
    }
  }

  function moveBits(seconds) {
    for (const one of bits) {
      if (!one.alive || one.rests) continue;
      one.speed.y -= GRAVITY * seconds;
      one.at.addScaledVector(one.speed, seconds);
      one.turn.premultiply(turned.setFromAxisAngle(one.axis, one.spin * seconds));
      const { x, y, z } = one.at;
      const onTable = y > TABLE.height - 0.1 && Math.abs(x - TABLE.x) < TABLE.width / 2 && Math.abs(z - TABLE.z) < TABLE.depth / 2;
      const inside = Math.abs(x) < edge && Math.abs(z) < edge;
      const low = (onTable ? TABLE.height : 0) + one.size * 0.45;
      if (inside && y < low && one.speed.y < 0) {
        const fell = -one.speed.y;
        one.at.y = low;
        if (fell > 0.9) { // it smacks down, bounces a bit, and leaves blood where it lands
          mark(x, low - one.size * 0.45, z, one.size * random(4.5, 7), one.size * random(4.5, 7), random(0, 6.28), pick([1, 2, 8]));
          one.speed.y = fell * random(0.10, 0.24);
          one.spin *= 0.5;
        } else one.speed.y = 0;
        one.speed.x *= Math.exp(-seconds * 9) * 0.86;
        one.speed.z *= Math.exp(-seconds * 9) * 0.86;
        one.spin *= Math.exp(-seconds * 12);
        if (one.speed.length() < 0.05) one.rests = true;
      } else if (!inside && y < -4) one.alive = false;
      else if ((one.wait -= seconds) < 0 && one.speed.length() > 0.8 && one.size > 0.007) { // it drips while it flies
        one.wait = random(0.02, 0.07);
        drop(one.at, vector.copy(one.speed).multiplyScalar(0.6), random(0.0014, 0.0028));
      }
      dummy.position.copy(one.at);
      dummy.quaternion.copy(one.turn);
      dummy.scale.set(one.size, one.size, one.size * one.long);
      if (one.mesh === bone) dummy.scale.set(one.size, one.size * 1.5, one.size);
      dummy.updateMatrix();
      one.mesh.setMatrixAt(one.i, one.alive ? dummy.matrix : nothing);
      one.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // A fine red mist that hangs in the air for a moment.
  const mists = Array.from({ length: 8 }, () => {
    const cloud = new THREE.Sprite(new THREE.SpriteMaterial({ map: drawMist(), color: DROP_COLOR.clone().multiplyScalar(1.6), transparent: true, depthWrite: false, opacity: 0 }));
    cloud.visible = false;
    scene.add(cloud);
    return { cloud, age: 9, life: 1, size: 0, speed: new THREE.Vector3() };
  });
  let nextMist = 0;

  function puff(at, direction, outward, power) {
    const one = mists[nextMist];
    nextMist = (nextMist + 1) % mists.length;
    one.age = 0;
    one.life = random(0.35, 0.8);
    one.size = random(0.18, 0.34) * (0.6 + power * 0.7);
    one.speed.copy(direction).multiplyScalar(random(0.4, 1.8)).addScaledVector(outward, random(0.2, 0.9));
    one.cloud.position.copy(at).addScaledVector(outward, 0.04);
    one.cloud.material.rotation = random(0, 6.28);
    one.cloud.visible = true;
  }

  /*
   * What a hit looks like:
   * forward: how much follows the swing      back: how much comes back out of the wound, at you
   * wide:    how far it spreads              sheets: liquid splashes      drops, dots: how many
   */
  const HITS = {
    cut: { forward: 3.3, back: 1.3, wide: 0.75, sheets: 5, drops: 120, dots: 9, big: 1.05 },
    stab: { forward: 0.7, back: 1.6, wide: 0.55, sheets: 2, drops: 40, dots: 3, big: 0.8 },
    pull: { forward: 0.2, back: 2.9, wide: 0.45, sheets: 3, drops: 95, dots: 6, big: 1.1 },    // the blade comes out again
    through: { forward: 3.6, back: 0, wide: 0.5, sheets: 3, drops: 75, dots: 6, big: 1 },       // it comes out at the other side
    smash: { forward: 1.3, back: 1.5, wide: 1.5, sheets: 6, drops: 125, dots: 11, big: 1.1 },
    punch: { forward: 1.7, back: 0.6, wide: 0.8, sheets: 2, drops: 38, dots: 4, big: 0.7 },
    sever: { forward: 2.2, back: 2.0, wide: 1.1, sheets: 8, drops: 180, dots: 13, big: 1.2 },
    slit: { forward: 0.8, back: 2.2, wide: 0.5, sheets: 4, drops: 90, dots: 5, big: 1 },         // across his throat
    cough: { forward: 1.5, back: 0, wide: 0.35, sheets: 0, drops: 26, dots: 3, big: 0.6 },        // out of his mouth
  };

  /** The burst when something hits him. `swing` is where the hit was going, `outward` away from his body. */
  function spray(at, swing, outward, power, kind = 'cut') {
    const how = HITS[kind];
    const strong = 0.35 + 0.65 * Math.min(power, 1.3);
    const aim = (target, spread) => {
      const back = Math.random() * (how.forward + how.back) < how.back;
      target.copy(back ? outward : swing).multiplyScalar(back ? how.back : how.forward).addScaledVector(outward, back ? 0 : 0.5);
      target.x += random(-1, 1) * spread * how.wide * 1.5;
      target.y += random(-0.6, 1) * spread * how.wide * 1.5;
      target.z += random(-1, 1) * spread * how.wide * 1.5;
      return target;
    };
    for (let i = 0; i < Math.ceil(how.sheets * strong); i++) burst(at, aim(vector2, 0.6), (0.20 + 0.30 * strong) * how.big * random(0.5, 1.15), 0.26 + 0.12 * strong);
    puff(at, swing, outward, power);
    for (let i = 0; i < Math.round(how.drops * strong); i++) {
      const quick = 0.35 + 1.05 * Math.random() ** 1.6;
      aim(vector2, 0.8).multiplyScalar(quick * (0.55 + 0.65 * strong));
      drop(vector.set(at.x + random(-0.02, 0.02), at.y + random(-0.02, 0.02), at.z + random(-0.02, 0.02)), vector2, (0.0011 + 0.0058 * Math.random() ** 3.2) * (0.8 + 0.4 * how.big) * (1.25 - 0.45 * quick));
    }
    // clouds of dots: you don't see them fly, but they leave patches of fine spatter a few steps away
    for (let i = 0; i < Math.round(how.dots * strong); i++) drop(at, aim(vector2, 0.6).multiplyScalar(random(0.5, 1.5)), 0.0011, random(0.16, 0.55) * (0.6 + 0.5 * strong));
  }

  /** Blood that is flung off a blade in a fast swing. */
  function fling(at, speed, amount) {
    vector2.copy(speed).multiplyScalar(random(0.55, 0.95));
    vector2.x += random(-0.3, 0.3);
    vector2.y += random(-0.2, 0.5);
    vector2.z += random(-0.3, 0.3);
    drop(at, vector2, random(0.0014, 0.0040) * (0.7 + 0.5 * amount));
  }

  /** A pool that slowly spreads. If there already is one there, that one gets bigger. */
  function pool(x, z, size, y = 0) {
    const same = pools.find((one) => one.y === y && Math.hypot(one.x - x, one.z - z) < one.size * 0.45);
    if (same) {
      same.goal = Math.min(Math.hypot(same.goal, size * 0.75), 2.2);
      return same;
    }
    const one = { x, y, z, size: 0.02, goal: size, quick: 0.2, turned: random(0, 6.28), age: 0, index: mark(x, y, z, 0.01, 0.01, 0, pick(MARK.pools)) };
    pools.push(one);
    if (pools.length > 18) pools.shift();
    return one;
  }

  /** Something bloody slid over the floor from one place to another. */
  function smear(from, to, width, much = 1) {
    const long = Math.hypot(to.x - from.x, to.z - from.z);
    mark((from.x + to.x) / 2, 0, (from.z + to.z) / 2, width, long * 1.35 + 0.05, Math.atan2(to.x - from.x, to.z - from.z), MARK.smear, null, much);
  }

  // How much blood lies where: many drops on the same spot flow together into a pool.
  const wetness = new Map();
  const spotOf = (x, z, y) => `${Math.round(x / 0.17)},${Math.round(z / 0.17)},${y > 0.1 ? 1 : 0}`;
  function flowTogether(x, y, z, width) {
    const key = spotOf(x, z, y);
    const much = (wetness.get(key) ?? 0) + width * width;
    wetness.set(key, much);
    if (much < 0.075) return;
    wetness.delete(key);
    pool(x, z, y ? 0.2 : 0.3, y);
  }
  /** How much blood somebody steps in at a place, from 0 to 1. */
  function wetAt(x, z) {
    if (pools.some((one) => one.y === 0 && Math.hypot(one.x - x, one.z - z) < one.size * 0.36)) return 1;
    return Math.min((wetness.get(spotOf(x, z, 0)) ?? 0) / 0.05, 0.8);
  }
  /** A bloody shoe leaves a print. `yaw` is where its toe points. */
  function footprint(x, z, yaw, much, long = 0.31) {
    mark(x, 0, z, long, long, yaw + Math.PI, MARK.print, null, 0.35 + 0.65 * much);
  }

  /** What a drop leaves on something flat. */
  function splat(one, y) {
    const flat = Math.hypot(one.speed.x, one.speed.z), down = Math.abs(one.speed.y);
    const turned = Math.atan2(-one.speed.x, -one.speed.z);   // the top of the picture points where it flew
    if (one.spray > 0) {
      const long = one.spray * (1 + Math.min(flat * 0.35, 1.4));
      mark(one.at.x, y, one.at.z, one.spray, long, turned, pick([11, 12]));
      return;
    }
    // a pool takes it in
    const wet = pools.find((p) => p.y === y && Math.hypot(p.x - one.at.x, p.z - one.at.z) < p.size * 0.36);
    if (wet) return void (wet.goal = Math.min(Math.hypot(wet.goal, one.size * 7.5), y ? 0.5 : 1.9));
    const width = 0.010 + one.size * random(9, 15);
    flowTogether(one.at.x, y, one.at.z, width);
    const slant = flat / Math.max(down, 0.6);
    if (slant > 1.15) mark(one.at.x, y, one.at.z, width * 1.5, width * (1.6 + Math.min(slant * 0.45, 1.6)), turned, pick(slant > 2.2 ? [6, 7] : [4, 5]));
    else if (flat + down > 4.6 && one.size > 0.0026) mark(one.at.x, y, one.at.z, width * 2.5, width * 2.7, turned, pick([8, 9, 10]));
    else mark(one.at.x, y, one.at.z, width * 1.7, width * 1.7 * (1 + slant * 0.4), turned, pick(down > 2.4 ? [1, 2, 2] : [0, 1]));
  }

  function hide(one) { one.alive = false; }

  function update(seconds) {
    time.value += seconds;
    turn = (turn + 1) % 2;
    const people = catchers();
    let inAir = 0;
    for (let i = 0; i < MAX_DROPS; i++) {
      const one = flying[i];
      if (!one.alive) continue;
      one.age += seconds;
      one.speed.y -= GRAVITY * seconds;
      one.speed.multiplyScalar(1 - Math.min(seconds * (one.spray ? 1.6 : 0.35), 0.5)); // the air slows it down
      one.at.addScaledVector(one.speed, seconds);

      // does it hit somebody?
      if (i % 2 === turn && one.age > 0.07) {
        const from = one.old, to = one.at;
        const hit = people.find((who) => (who !== one.owner || one.age > 0.32) && who.catches(from, to, one)); // a jet first has to get away from him
        if (hit) { hide(one, i); continue; }
        one.old.copy(one.at);
      }
      const { x, y, z } = one.at;
      // the top of the table
      if (one.speed.y < 0 && y < TABLE.height + 0.003 && y > TABLE.height - 0.12 && Math.abs(x - TABLE.x) < TABLE.width / 2 - 0.015 && Math.abs(z - TABLE.z) < TABLE.depth / 2 - 0.015) {
        if (one.spray) one.spray = Math.min(one.spray, 0.22);
        splat(one, TABLE.height);
        hide(one, i);
        continue;
      }
      const onFloor = Math.abs(x) < edge && Math.abs(z) < edge;
      if (y > 0.02 && hitsWall(vector3.copy(one.at).addScaledVector(one.speed, -seconds), one.at, 0, wallAt, wallOut)) { // on a wall, a car, or the edge of the arena
        const size = one.spray || 0.02 + one.size * 16;
        wallAt.addScaledVector(wallOut, 0.006);
        mark(wallAt.x, wallAt.y, wallAt.z, size, size * 1.4, Math.random() * 6.28, one.spray ? 12 : pick([1, 2, 8]), wallOut.y ? null : wallOut);
        hide(one, i);
        continue;
      }
      if (onFloor && y < 0.004) {
        splat(one, 0);
        hide(one, i);
        continue;
      }
      // the low wall around the edge
      if (!onFloor && y < 0.7 && y > 0 && Math.abs(x) < edge + 0.3 && Math.abs(z) < edge + 0.3) {
        const sideways = Math.abs(x) > edge;
        vector3.set(sideways ? -Math.sign(x) : 0, 0, sideways ? 0 : -Math.sign(z));
        const size = one.spray || 0.02 + one.size * 16;
        mark(sideways ? Math.sign(x) * (edge - 0.004) : x, y, sideways ? z : Math.sign(z) * (edge - 0.004), size, size * 1.4, Math.random() * 6.28, one.spray ? 12 : pick([1, 2, 8]), vector3);
        hide(one, i);
        continue;
      }
      if (y < -6) { hide(one, i); continue; }
      const speed = one.speed.length();
      const { before } = one;
      const gap = before && before.alive && before.number === one.beforeNumber && one.age < one.tears ? vector.subVectors(before.at, one.at).length() : 9;
      if (gap < 0.15 && gap > 0.0005) { // it still hangs on the drop before it
        dummy.position.lerpVectors(one.at, before.at, 0.5);
        dummy.quaternion.setFromUnitVectors(FORWARD, vector.divideScalar(gap));
        const thin = one.size * (1 - 0.4 * one.age / one.tears) * (0.86 + 0.24 * Math.sin(one.number * 0.9)) * Math.min(Math.sqrt(0.034 / Math.max(gap, 0.012)), 1.2);
        dummy.scale.set(thin, thin, gap * 0.80 + thin);
      } else {
        dummy.position.copy(one.at);
        dummy.quaternion.setFromUnitVectors(FORWARD, vector.copy(one.speed).divideScalar(Math.max(speed, 0.001)));
        const size = one.spray ? 0.0006 : one.size;
        dummy.scale.set(size, size, size * (1 + Math.min(speed * 0.55, 4.2)));
      }
      dummy.updateMatrix();
      drops.setMatrixAt(inAir++, dummy.matrix);
    }
    drops.count = inAir;
    drops.visible = inAir > 0;
    if (inAir) {
      drops.instanceMatrix.clearUpdateRanges();
      drops.instanceMatrix.addUpdateRange(0, inAir * 16);
      drops.instanceMatrix.needsUpdate = true;
    }
    moveBits(seconds);

    bursts.forEach((one, i) => {
      one.age += seconds;
      const t = one.age / one.life;
      if (t >= 1) return void place.setW(i, 0);
      one.at.addScaledVector(one.way, one.speed * seconds);
      one.at.y -= one.age * seconds * 2.2;
      place.setXYZW(i, one.at.x, one.at.y, one.at.z, one.size);
      way.setXYZW(i, one.way.x, one.way.y, one.way.z, one.film * 16 + Math.floor(t * 16));
    });
    place.needsUpdate = way.needsUpdate = true;

    for (const one of mists) {
      if (!one.cloud.visible) continue;
      one.age += seconds;
      const t = one.age / one.life;
      one.cloud.visible = t < 1;
      one.speed.multiplyScalar(Math.exp(-seconds * 4));
      one.cloud.position.addScaledVector(one.speed, seconds);
      one.cloud.scale.setScalar(one.size * (0.5 + 1.3 * Math.sqrt(t)));
      one.cloud.material.opacity = 0.55 * (1 - t) ** 1.5;
    }

    for (const one of pools) {
      one.age += seconds;
      const more = (one.goal - one.size) * (1 - Math.exp(-seconds * one.quick));
      if (more < 0.00002) continue;
      one.size += more;
      dummy.position.set(one.x, one.y + 0.0016, one.z);
      dummy.rotation.set(0, one.turned, 0);
      dummy.scale.set(one.size, 1, one.size * 0.88);
      dummy.updateMatrix();
      marks.setMatrixAt(one.index, dummy.matrix);
      marks.instanceMatrix.addUpdateRange(one.index * 16, 16);
      marks.instanceMatrix.needsUpdate = true;
    }
  }
  /** Shows everything once, out of sight under the floor, so the first real hit doesn't stutter. */
  function warmUp() {
    // next to the baseplate and below it, where nobody sees it
    spray(new THREE.Vector3(0, -1.5, -floorSize / 2 - 6), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0), 0.3);
    chunks(new THREE.Vector3(0, -1.5, -floorSize / 2 - 6), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0), 1, 0.01, 1);
  }

  /** All blood in the room is gone. */
  function clear() {
    marks.count = 0;
    nextMark = 0;
    pools.length = 0;
    for (const one of flying) one.alive = false;
    for (const one of bits) { one.alive = false; one.mesh.setMatrixAt(one.i, nothing); one.mesh.instanceMatrix.needsUpdate = true; }
  }

  return { clear, drop, squirt, stopJet, spray, chunks, fling, pool, smear, footprint, wetAt, mark, update, warmUp, pools };
}
