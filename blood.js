import * as THREE from 'three';
import { patch } from './looks.js?v=7';

// Blood: cuts that bleed on the enemy, flying drops, splashes and pools on the floor, and a bloody blade.
const MAX_WOUNDS = 10;
const MAX_STUMPS = 8;            // places where a part came off
const MAX_DROPS = 360;
const MAX_SPLATS = 700;
const GRAVITY = 9.8;
const DROP_COLOR = new THREE.Color(0.16, 0.0025, 0.002);

const random = (a, b) => a + Math.random() * (b - a);
const dummy = new THREE.Object3D();
const vector = new THREE.Vector3();
const vector2 = new THREE.Vector3();
const FORWARD = new THREE.Vector3(0, 0, 1);

const NOISE = /* glsl */`
float bloodHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bloodNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bloodHash(i), bloodHash(i + vec3(1,0,0)), f.x), mix(bloodHash(i + vec3(0,1,0)), bloodHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bloodHash(i + vec3(0,0,1)), bloodHash(i + vec3(1,0,1)), f.x), mix(bloodHash(i + vec3(0,1,1)), bloodHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

/** Adds code to one of three.js's own materials, so blood is painted per pixel on top of its normal look. */
function paintBlood(material, uniforms, declarations, paint) {
  patch(material, paint, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBloodPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBloodPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBloodPosition;\nfloat bloodWet = 0.0;\nfloat bloodThick = 0.0;\n${NOISE}\n${declarations}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${paint}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.11, bloodWet);')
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

/** The cuts on one body. Cuts are remembered in the body's rest pose, so they move with the skin and clothes. */
export function makeWounds() {
  const uniforms = {
    woundStart: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) }, // w: seconds it has bled
    woundEnd: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) },   // w: how wide it is
    woundOut: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector3(0, 0, 1)) },
    woundBlunt: { value: new Array(MAX_WOUNDS).fill(0) }, // 1: from a punch, so it bruises and hardly bleeds
    woundCount: { value: 0 },
    stumpAt: { value: Array.from({ length: MAX_STUMPS }, () => new THREE.Vector4(0, -9, 0, 0.1)) },  // w: how thick it is there
    stumpWay: { value: Array.from({ length: MAX_STUMPS }, () => new THREE.Vector4(0, 1, 0, 0)) },     // w: seconds it has bled
    stumpCount: { value: 0 },
  };
  const wounds = [];
  let next = 0;

  const declarations = /* glsl */`
uniform vec4 woundStart[${MAX_WOUNDS}];
uniform vec4 woundEnd[${MAX_WOUNDS}];
uniform vec3 woundOut[${MAX_WOUNDS}];
uniform float woundBlunt[${MAX_WOUNDS}];
uniform int woundCount;
uniform vec4 stumpAt[${MAX_STUMPS}];
uniform vec4 stumpWay[${MAX_STUMPS}];
uniform int stumpCount;`;

  const paint = /* glsl */`
{
  vec3 p = vBloodPosition;
  float soaked = 0.0, open = 0.0, bruised = 0.0;
  if (woundCount + stumpCount > 0) {
    float coarse = bloodNoise(p * 34.0), fine = bloodNoise(p * 150.0);
    float streaks = bloodNoise(vec3(p.x * 62.0, p.y * 3.0, p.z * 62.0));
    for (int i = 0; i < ${MAX_WOUNDS}; i++) {
      if (i >= woundCount) break;
      vec3 a = woundStart[i].xyz, ab = woundEnd[i].xyz - a, outward = woundOut[i];
      float age = woundStart[i].w, wide = woundEnd[i].w, blunt = woundBlunt[i];
      float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
      vec3 d = p - (a + ab * t);
      float depth = dot(d, outward);
      float around = smoothstep(0.07, 0.15, abs(depth)); // fades out on parts that curve away
      if (around > 0.99) continue;
      d -= outward * depth;                       // follow the curve of the body
      float r = length(d) + around * (0.05 + 0.07 * coarse);
      float flow = 1.0 - exp(-age * 0.45);
      float gash = wide * sqrt(max(4.0 * t * (1.0 - t), 0.02));
      open = max(open, (1.0 - blunt) * (1.0 - smoothstep(gash * 0.55, gash, r + (fine - 0.5) * 0.006)));
      bruised = max(bruised, blunt * min(age * 1.5, 1.0) * (1.0 - smoothstep(0.012, 0.050, r + (coarse - 0.5) * 0.02)));
      float reach = mix(0.016 + 0.062 * flow + wide * 1.2, wide * (0.6 + 0.9 * flow), blunt);
      soaked = max(soaked, 1.0 - smoothstep(reach * 0.62, reach, r + (coarse - 0.5) * reach * 1.1 + (fine - 0.5) * 0.012));

      // Blood running down from the cut, in thin uneven streams.
      float s = clamp(dot(p.xz - a.xz, ab.xz) / max(dot(ab.xz, ab.xz), 0.00001), 0.0, 1.0);
      vec3 above = a + ab * s;
      float below = above.y - p.y;
      float aside = length((p.xz - above.xz) - outward.xz * dot(p.xz - above.xz, outward.xz));
      float run = flow * (0.05 + 0.75 * streaks * streaks) * mix(1.0, wide * 26.0, blunt);
      soaked = max(soaked, step(0.0, below) * smoothstep(0.50, 0.60, streaks) * (1.0 - smoothstep(run * 0.85, run, below)) * (1.0 - smoothstep(0.016, 0.034, aside + around * 0.05)));
    }
    for (int i = 0; i < ${MAX_STUMPS}; i++) { // everything around a lost part is soaked, and it runs further with time
      if (i >= stumpCount) break;
      vec3 d = p - stumpAt[i].xyz;
      float along = abs(dot(d, stumpWay[i].xyz)), thick = stumpAt[i].w, age = stumpWay[i].w;
      if (along > 0.45 || length(d - dot(d, stumpWay[i].xyz) * stumpWay[i].xyz) > thick * 1.35 + 0.004) continue;
      float reach = thick * (0.55 + 1.1 * (1.0 - exp(-age * 0.5))) + min(0.02 + 0.22 * (1.0 - exp(-age * 0.12)), thick * 4.0) * smoothstep(0.35, 0.75, streaks);
      soaked = max(soaked, 1.0 - smoothstep(reach * 0.75, reach, along + (coarse - 0.5) * thick * 0.9 + (fine - 0.5) * 0.012));
    }
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.66, 0.34, 0.40), bruised * 0.85);
    vec3 wet = mix(vec3(0.19, 0.0035, 0.0035), vec3(0.052, 0.0006, 0.001), clamp(soaked * 0.75 + fine * 0.35, 0.0, 1.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, wet, soaked * 0.96);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.010, 0.0, 0.0), vec3(0.20, 0.010, 0.009), smoothstep(0.42, 0.85, fine)), open);
    bloodWet = max(soaked * 0.9, open);
    bloodThick = soaked * (0.55 + 0.45 * coarse) - open * 0.9 + fine * 0.10 * soaked;
  }
}`;

  return {
    wounds,
    /** Lets a material show these cuts. */
    paintOn(material) { paintBlood(material, uniforms, declarations, paint); },
    /** Adds a cut. `bone` carries it, and `start`, `end` and `outward` are in the body's rest pose. */
    add(bone, inverse, start, end, outward, width, strength, blunt = false) {
      const i = next % MAX_WOUNDS;
      next += 1;
      uniforms.woundStart.value[i].set(start.x, start.y, start.z, 0);
      uniforms.woundEnd.value[i].set(end.x, end.y, end.z, width);
      uniforms.woundOut.value[i].copy(outward);
      uniforms.woundBlunt.value[i] = blunt ? 1 : 0;
      uniforms.woundCount.value = Math.min(next, MAX_WOUNDS);
      wounds[i] = { bone, local: start.clone().lerp(end, 0.5).applyMatrix4(inverse), outward: outward.clone().transformDirection(inverse), strength, age: 0, wait: 0 };
    },
    /** Remembers where a part came off: `at` and `way` in the rest pose, and how thick it is there. */
    addStump(at, way, thick) {
      const i = Math.min(uniforms.stumpCount.value, MAX_STUMPS - 1);
      uniforms.stumpAt.value[i].set(at.x, at.y, at.z, thick);
      uniforms.stumpWay.value[i].set(way.x, way.y, way.z, 0);
      uniforms.stumpCount.value = i + 1;
    },
    clear() {
      uniforms.stumpCount.value = 0;
      next = 0;
      wounds.length = 0;
      uniforms.woundCount.value = 0;
    },
    /** Keeps cuts bleeding and dripping. */
    update(seconds, blood) {
      for (let i = 0; i < uniforms.stumpCount.value; i++) uniforms.stumpWay.value[i].w += seconds;
      wounds.forEach((wound, i) => {
        wound.age += seconds;
        uniforms.woundStart.value[i].w = wound.age;
        wound.wait -= seconds;
        if (wound.wait > 0 || wound.age > 14) return;
        const beat = 0.5 + 0.5 * Math.sin(wound.age * 8.5); // it pumps in time with a heartbeat
        const force = wound.strength * Math.exp(-wound.age * 0.5);
        wound.wait = random(0.6, 1.4) / (5 + 34 * force);
        vector.copy(wound.local).applyMatrix4(wound.bone.matrixWorld);
        vector2.copy(wound.outward).transformDirection(wound.bone.matrixWorld).multiplyScalar(0.15 + 1.7 * force * beat);
        vector2.x += random(-0.12, 0.12);
        vector2.y += random(-0.1, 0.25) + 0.5 * force * beat;
        vector2.z += random(-0.12, 0.12);
        blood.drop(vector, vector2, random(0.0025, 0.0055));
      });
    },
  };
}

/**
 * Blood that covers a thing more with every hit: a blade, a fist or knuckle dusters.
 * `along` is GLSL that says how far a point `p` is from the clean end (0) to the end that hits (1).
 */
export function makeCoat(along) {
  const uniforms = { bloodCoat: { value: 0 } };
  const paint = /* glsl */`
{
  vec3 p = vBloodPosition;
  float along = clamp(${along}, 0.0, 1.0);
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
    paintOn(material) { paintBlood(material, uniforms, 'uniform float bloodCoat;', paint); },
  };
}

/** Four different splash shapes on one picture, drawn once when the game starts. */
function drawSplats() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const draw = canvas.getContext('2d');
  draw.fillStyle = '#000';
  draw.fillRect(0, 0, size, size);
  draw.fillStyle = '#fff';
  const blob = (x, y, radius, rough) => {
    const bumps = Array.from({ length: 5 }, (_, k) => [random(0, 6.28), random(0.3, 1) * rough / (k + 1), k + 2]);
    draw.beginPath();
    for (let i = 0; i <= 72; i++) {
      const angle = (i / 72) * Math.PI * 2;
      const r = radius * (1 + bumps.reduce((sum, [phase, amount, waves]) => sum + amount * Math.sin(angle * waves + phase), 0));
      draw.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
    }
    draw.fill();
  };
  for (let n = 0; n < 4; n++) {
    const cx = (n % 2 + 0.5) * size / 2;
    const cy = (Math.floor(n / 2) + 0.5) * size / 2;
    const pool = n === 3; // the last one is a calm shape for pools
    blob(cx, cy, pool ? 92 : random(42, 56), pool ? 0.10 : 0.20);
    if (pool) continue;
    for (let i = 0; i < 26; i++) {
      const angle = random(0, 6.28);
      const far = random(50, 112);
      const r = random(1.5, 9) * (1 - (far - 50) / 90);
      blob(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far, Math.max(r, 1.2), 0.15);
      if (Math.random() < 0.4) { // a thin spike out from the middle
        draw.lineWidth = r * 0.7;
        draw.strokeStyle = '#fff';
        draw.beginPath();
        draw.moveTo(cx + Math.cos(angle) * 34, cy + Math.sin(angle) * 34);
        draw.lineTo(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far);
        draw.stroke();
      }
    }
  }
  // soften it, so the edge can be drawn smooth and round like the rim of a real drop
  const soft = document.createElement('canvas');
  soft.width = soft.height = size;
  const again = soft.getContext('2d');
  again.fillRect(0, 0, size, size);
  again.filter = 'blur(2.6px)';
  again.drawImage(canvas, 0, 0);
  again.filter = 'none';
  const picture = new THREE.CanvasTexture(soft);
  picture.anisotropy = 4;
  return picture;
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

/** Flying drops, and what they leave on the floor. */
export function makeBlood(scene, floorSize) {
  const wetLook = { color: DROP_COLOR, roughness: 0.12, metalness: 0 };
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial(wetLook), MAX_DROPS);
  drops.frustumCulled = false;
  scene.add(drops);

  const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shape = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPLATS * 2), 2);
  quad.setAttribute('splatShape', shape);
  const splatLook = new THREE.MeshStandardMaterial({ ...wetLook, color: new THREE.Color(0.105, 0.0022, 0.0016), roughness: 0.2, envMapIntensity: 0.3, alphaMap: drawSplats(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  splatLook.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 splatShape;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvAlphaMapUv = uv * 0.5 + splatShape;');
    // thin at the rim and thick in the middle: lighter red there, a round shiny edge, and nearly black where it is deep
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}`)
      .replace('#include <alphamap_fragment>', `
	float layer = texture2D(alphaMap, vAlphaMapUv).g;
	float lumps = bloodNoise(vec3(vAlphaMapUv * 46.0, 1.0));
	diffuseColor.a *= smoothstep(0.30, 0.44, layer) * (0.80 + 0.18 * smoothstep(0.4, 0.95, layer));
	diffuseColor.rgb *= mix(1.25, 0.42, smoothstep(0.45, 1.0, layer) * (0.7 + 0.5 * lumps));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	{
		float bulge = smoothstep(0.25, 0.95, layer) * 0.0016 + lumps * 0.0005;
		vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
		vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
		float area = dot(sx, r1);
		normal = normalize(abs(area) * normal - sign(area) * (dFdx(bulge) * r1 + dFdy(bulge) * r2));
	}`);
  };
  const splats = new THREE.InstancedMesh(quad, splatLook, MAX_SPLATS);
  splats.frustumCulled = false;
  splats.renderOrder = 1;
  scene.add(splats);

  const nothing = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MAX_DROPS; i++) drops.setMatrixAt(i, nothing);
  for (let i = 0; i < MAX_SPLATS; i++) splats.setMatrixAt(i, nothing);

  const flying = Array.from({ length: MAX_DROPS }, () => ({ alive: false, at: new THREE.Vector3(), speed: new THREE.Vector3(), size: 0 }));
  const pools = [];
  let nextDrop = 0;
  let nextSplat = 0;
  const edge = floorSize / 2;

  function splat(x, z, width, length, angle, kind) {
    const i = nextSplat;
    nextSplat = (nextSplat + 1) % MAX_SPLATS;
    dummy.position.set(x, 0.002 + (i % 60) * 0.00003, z);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(width, 1, length);
    dummy.updateMatrix();
    splats.setMatrixAt(i, dummy.matrix);
    shape.setXY(i, (kind % 2) * 0.5, kind < 2 ? 0.5 : 0);
    splats.instanceMatrix.needsUpdate = true;
    shape.needsUpdate = true;
    return i;
  }

  function drop(at, speed, size) {
    const one = flying[nextDrop];
    nextDrop = (nextDrop + 1) % MAX_DROPS;
    one.alive = true;
    one.at.copy(at);
    one.speed.copy(speed);
    one.size = size;
  }

  // A fine red mist that hangs in the air for a moment.
  const mists = Array.from({ length: 14 }, () => {
    const cloud = new THREE.Sprite(new THREE.SpriteMaterial({ map: drawMist(), color: DROP_COLOR.clone().multiplyScalar(1.5), transparent: true, depthWrite: false, opacity: 0 }));
    cloud.visible = false;
    scene.add(cloud);
    return { cloud, age: 9, life: 1, size: 0, speed: new THREE.Vector3() };
  });
  let nextMist = 0;

  function puff(at, swing, outward, power) {
    for (let i = 0; i < 4 + power * 3; i++) {
      const one = mists[nextMist];
      nextMist = (nextMist + 1) % mists.length;
      one.age = 0;
      one.life = random(0.22, 0.5);
      one.size = random(0.10, 0.20) * (0.7 + power * 0.7);
      one.speed.copy(swing).multiplyScalar(random(0.2, 1.7)).addScaledVector(outward, random(0.2, 0.9));
      one.speed.y += random(-0.1, 0.5);
      one.cloud.position.copy(at).addScaledVector(outward, 0.03);
      one.cloud.material.rotation = random(0, 6.28);
      one.cloud.visible = true;
    }
  }

  /** The burst when a blade lands: most of it follows the swing. */
  function spray(at, swing, outward, power) {
    const count = Math.round(34 + 76 * power);
    puff(at, swing, outward, power);
    for (let i = 0; i < count; i++) {
      const quick = Math.random() ** 2;
      vector2.copy(swing).multiplyScalar(random(0.4, 3.4) * (0.5 + power) * (0.4 + quick))
        .addScaledVector(outward, random(0.3, 2.2));
      vector2.x += random(-0.9, 0.9);
      vector2.y += random(-0.3, 1.7);
      vector2.z += random(-0.9, 0.9);
      drop(vector.set(at.x + random(-0.02, 0.02), at.y + random(-0.03, 0.03), at.z + random(-0.02, 0.02)), vector2, random(0.0018, 0.0042) + 0.009 * (1 - quick) * Math.random() ** 2);
    }
  }

  /** A pool that slowly spreads under a body. */
  function pool(x, z, size) {
    pools.push({ x, z, size, age: 0, angle: random(0, 6.28), index: splat(x, z, 0.01, 0.01, 0, 3) });
  }

  function update(seconds) {
    flying.forEach((one, i) => {
      if (!one.alive) return;
      one.speed.y -= GRAVITY * seconds;
      one.at.addScaledVector(one.speed, seconds);
      const onFloor = Math.abs(one.at.x) < edge && Math.abs(one.at.z) < edge;
      if ((onFloor && one.at.y < 0.004) || one.at.y < -6) {
        one.alive = false;
        drops.setMatrixAt(i, nothing);
        if (onFloor && one.at.y > -0.5) {
          const flat = Math.hypot(one.speed.x, one.speed.z);
          const fast = flat + Math.abs(one.speed.y) * 0.35;           // a slow drop leaves a round spot, a fast one a splash
          const width = 0.008 + one.size * random(5, 11) * (fast > 2.2 ? 1.5 : 1);
          splat(one.at.x, one.at.z, width, width * (1 + Math.min(flat * 0.5, 2.2)), Math.atan2(one.speed.x, one.speed.z), fast > 2.2 ? Math.floor(random(0, 3)) : 3);
        }
        return;
      }
      const speed = one.speed.length();
      dummy.position.copy(one.at);
      dummy.quaternion.setFromUnitVectors(FORWARD, vector.copy(one.speed).divideScalar(Math.max(speed, 0.001)));
      dummy.scale.set(one.size, one.size, one.size * (1 + Math.min(speed * 0.35, 2.4)));
      dummy.updateMatrix();
      drops.setMatrixAt(i, dummy.matrix);
    });
    drops.instanceMatrix.needsUpdate = true;

    for (const one of mists) {
      if (!one.cloud.visible) continue;
      one.age += seconds;
      const t = one.age / one.life;
      one.cloud.visible = t < 1;
      one.speed.multiplyScalar(Math.exp(-seconds * 4));
      one.cloud.position.addScaledVector(one.speed, seconds);
      one.cloud.scale.setScalar(one.size * (0.5 + 1.3 * Math.sqrt(t)));
      one.cloud.material.opacity = 0.85 * (1 - t) ** 1.6;
    }

    for (const one of pools) {
      one.age += seconds;
      const width = one.size * (1 - Math.exp(-one.age * 0.22));
      dummy.position.set(one.x, 0.0018, one.z);
      dummy.rotation.set(0, one.angle, 0);
      dummy.scale.set(width, 1, width * 0.86);
      dummy.updateMatrix();
      splats.setMatrixAt(one.index, dummy.matrix);
      splats.instanceMatrix.needsUpdate = true;
    }
    while (pools.length && pools[0].age > 25) pools.shift();
  }

  /** Shows everything once, out of sight under the floor, so the first real hit doesn't stutter. */
  function warmUp() {
    spray(new THREE.Vector3(0, -1.5, -3), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0), 0.2);
  }

  return { drop, spray, pool, update, warmUp };
}
