import * as THREE from 'three';

// Makes three.js's own materials look more real: skin that light shines into, woven cloth, wet eyes.

/** Adds a change to a material's shader. A material can have several, for example skin and blood. */
export function patch(material, key, change) {
  const list = (material.userData.patches ??= []);
  if (list.some((one) => one.key === key)) return;
  list.push({ key, change });
  material.onBeforeCompile = (shader) => { for (const one of list) one.change(shader); };
  material.customProgramCacheKey = () => list.map((one) => one.key).join('|');
  material.needsUpdate = true;
}

const LIGHTS = '#include <lights_physical_pars_fragment>';
const softLights = THREE.ShaderChunk.lights_physical_pars_fragment
  .replace('vec3 irradiance = dotNL * directLight.color;', `
	// Light goes into skin and comes out a bit further on, mostly as red. So the edge of a shadow is soft and warm.
	const vec3 deep = vec3(0.20, 0.085, 0.06);
	vec3 soft = clamp((vec3(dot(geometryNormal, directLight.direction)) + deep) / (1.0 + deep), 0.0, 1.0);
	vec3 irradiance = soft * sqrt(soft) * vec3(1.0, 0.97, 0.95) * directLight.color + dotNL * 0.12 * directLight.color;`)
  .replace(/directSpecular \+= irradiance \*/g, 'directSpecular += dotNL * directLight.color *');

/** Skin: soft light, and a thin oily layer on top. */
export function makeSkin(material) {
  material.envMapIntensity = 1.0;
  material.normalScale?.set(0.9, 0.9);
  patch(material, 'skin', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(LIGHTS, softLights)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	// thin parts and edges let a little light through
	float skinEdge = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0);
	reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.42, 0.17, 0.12) * skinEdge * 0.16;`);
  });
}

let weave = null;
/** A small picture of woven threads as bumps, drawn once. */
function drawWeave() {
  if (weave) return weave;
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const height = (x, y) => {
    const u = ((x + size) % size) / size * 16, v = ((y + size) % size) / size * 16;
    const over = (Math.floor(u) + Math.floor(v)) % 2;
    const across = Math.sin((over ? u : v) % 1 * Math.PI), along = Math.sin((over ? v : u) % 1 * Math.PI);
    return Math.sqrt(across) * (0.65 + 0.35 * along);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = 128 + (height(x - 1, y) - height(x + 1, y)) * 110;
      data[i + 1] = 128 + (height(x, y - 1) - height(x, y + 1)) * 110;
      data[i + 2] = height(x, y) * 255;
      data[i + 3] = 255;
    }
  }
  weave = new THREE.DataTexture(data, size, size);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.magFilter = THREE.LinearFilter;
  weave.minFilter = THREE.LinearMipmapLinearFilter;
  weave.generateMipmaps = true;
  weave.anisotropy = 4;
  weave.needsUpdate = true;
  return weave;
}

/** Cloth: you can see the threads when you are close, its edges catch the light, and it has dirt and sweat on it. */
export function makeCloth(material, grime = 0.4) {
  material.envMapIntensity = 0.9;
  if (!material.normalMap) return;
  material.normalScale.set(1.25, 1.25);
  const threads = { value: drawWeave() };
  patch(material, 'cloth', (shader) => {
    shader.uniforms.threads = threads;
    shader.uniforms.grime = { value: grime };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClothPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClothPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D threads;
uniform float grime;
varying vec3 vClothPosition;
float clothHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float clothNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(clothHash(i), clothHash(i + vec3(1,0,0)), f.x), mix(clothHash(i + vec3(0,1,0)), clothHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(clothHash(i + vec3(0,0,1)), clothHash(i + vec3(1,0,1)), f.x), mix(clothHash(i + vec3(0,1,1)), clothHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	vec3 thread = texture2D(threads, vNormalMapUv * 62.0).xyz;
	normal = normalize(normal + tbn * vec3((thread.xy * 2.0 - 1.0) * 0.55, 0.0));`)
      .replace('#include <map_fragment>', `#include <map_fragment>
	diffuseColor.rgb *= 0.86 + 0.24 * texture2D(threads, vMapUv * 62.0).z;
	{ // stains, more of them near the feet
		float stain = clothNoise(vClothPosition * 9.0) * 0.6 + clothNoise(vClothPosition * 31.0) * 0.4;
		float low = 1.0 - smoothstep(0.05, 0.75, vClothPosition.y);
		diffuseColor.rgb *= 1.0 - grime * smoothstep(0.50 - 0.2 * low, 0.78, stain) * vec3(0.34, 0.42, 0.52);
	}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	reflectedLight.indirectDiffuse += diffuseColor.rgb * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0) * 0.30;`);
  });
}

/** Sets up every part of a person. */
export function makePersonLookReal(model, grime) {
  model.traverse((part) => {
    if (!part.isMesh) return;
    part.castShadow = part.receiveShadow = true;
    const look = part.material;
    part.morphTargetInfluences?.fill(0);
    if (look.name === 'Skin' || look.name === 'Arms') makeSkin(look);
    if (/Clothes/.test(look.name)) makeCloth(look, grime);
    if (look.name === 'Clothes') { // clothes win from skin that is only just under them
      look.polygonOffset = true;
      look.polygonOffsetFactor = -0.5;
      look.polygonOffsetUnits = -1300;
    }
    if (look.name === 'Eyes') {
      look.roughness = 0.06;
      look.envMapIntensity = 1.3;
      part.castShadow = false;
    }
    if (look.name === 'Teeth') {
      look.roughness = 0.3;
      look.envMapIntensity = 0.3;
      look.color.setRGB(0.86, 0.80, 0.70);
      part.castShadow = false;
    }
    if (/Hair|Eyebrows|Eyelashes/.test(look.name)) {
      // Soft edges, so hair fades into the skin instead of looking cut out.
      look.transparent = true;
      look.alphaTest = 0.06;
      look.side = look.name === 'Hair' ? THREE.DoubleSide : THREE.FrontSide;
      look.depthWrite = look.name === 'Hair';
      look.roughness = 0.42;
      look.envMapIntensity = 0.85;
      part.renderOrder = look.name === 'Hair' ? 2 : 1;
      if (look.name !== 'Hair') part.castShadow = false;
    }
  });
}
