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

// Things you only see from close by: the threads of cloth (photographed) and the pores and fine lines of skin.
const loader = new THREE.TextureLoader(), details = {};
function detail(name) {
  if (details[name]) return details[name];
  const texture = loader.load(`./textures/${name}.webp`);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return (details[name] = { value: texture });
}
/** How often a small picture of `wide` metres has to be repeated on a part, so it has its real size there. */
function timesOn(mesh, wide) {
  const { position, uv } = mesh.geometry.attributes, index = mesh.geometry.index?.array;
  if (!index || !uv) return 30;
  if (mesh.geometry.userData.uvSize) return mesh.geometry.userData.uvSize / wide;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let real = 0, flat = 0;
  for (let i = 0; i + 2 < index.length; i += 3 * Math.max(Math.floor(index.length / 3 / 700), 1)) {
    const [x, y, z] = [index[i], index[i + 1], index[i + 2]];
    a.fromBufferAttribute(position, x); b.fromBufferAttribute(position, y).sub(a); c.fromBufferAttribute(position, z).sub(a);
    real += b.cross(c).length();
    flat += Math.abs((uv.getX(y) - uv.getX(x)) * (uv.getY(z) - uv.getY(x)) - (uv.getX(z) - uv.getX(x)) * (uv.getY(y) - uv.getY(x)));
  }
  mesh.geometry.userData.uvSize = Math.sqrt(real / Math.max(flat, 1e-9));
  return mesh.geometry.userData.uvSize / wide;
}

/** Skin: soft light, pores, and a thin oily layer on top. */
export function makeSkin(material, mesh = null) {
  material.envMapIntensity = 1.0;
  material.normalScale?.set(0.9, 0.9);
  const pores = detail('pores'), times = { value: mesh ? timesOn(mesh, 0.045) : 40 };
  patch(material, 'skin', (shader) => {
    shader.uniforms.pores = pores;
    shader.uniforms.poreTimes = times;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D pores;\nuniform float poreTimes;\nvec3 pore;')
      .replace('#include <map_fragment>', `#include <map_fragment>
	pore = texture2D(pores, vMapUv * poreTimes).xyz;
	diffuseColor.rgb *= mix(vec3(0.80, 0.72, 0.70), vec3(1.06), pore.z);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n	roughnessFactor = clamp(roughnessFactor * 1.12 - 0.14 * pore.z, 0.2, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_NORMALMAP_TANGENTSPACE
	normal = normalize(normal + tbn * vec3((pore.xy * 2.0 - 1.0) * 0.55, 0.0));
#endif`)
      .replace(LIGHTS, softLights)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	// thin parts and edges let a little light through
	float skinEdge = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0);
	reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.42, 0.17, 0.12) * skinEdge * 0.16;`);
  });
}

/** Cloth: you can see the threads when you are close, its edges catch the light, and it has dirt and sweat on it. */
export function makeCloth(material, grime = 0.4, mesh = null) {
  material.envMapIntensity = 0.9;
  if (!material.normalMap) return;
  material.normalScale.set(1.25, 1.25);
  const threads = detail('fabric'), times = { value: mesh ? timesOn(mesh, 0.15) : 40 };
  patch(material, 'cloth', (shader) => {
    shader.uniforms.threads = threads;
    shader.uniforms.threadTimes = times;
    shader.uniforms.grime = { value: grime };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClothPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClothPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D threads;
uniform float grime, threadTimes;
vec3 thread;
varying vec3 vClothPosition;
float clothHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float clothNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(clothHash(i), clothHash(i + vec3(1,0,0)), f.x), mix(clothHash(i + vec3(0,1,0)), clothHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(clothHash(i + vec3(0,0,1)), clothHash(i + vec3(1,0,1)), f.x), mix(clothHash(i + vec3(0,1,1)), clothHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	normal = normalize(normal + tbn * vec3((thread.xy * 2.0 - 1.0) * 0.75, 0.0));`)
      .replace('#include <map_fragment>', `#include <map_fragment>
	thread = texture2D(threads, vMapUv * threadTimes).xyz;
	diffuseColor.rgb *= 0.70 + 0.60 * thread.z;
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
/** `furry` is for somebody with fur all over, like Bigfoot. */
export function makePersonLookReal(model, grime, furry = false) {
  model.traverse((part) => {
    if (!part.isMesh) return;
    part.castShadow = part.receiveShadow = true;
    const look = part.material;
    part.morphTargetInfluences?.fill(0);
    if (look.name === 'Skin' || look.name === 'Arms') makeSkin(look, part);
    if (furry && look.name === 'Skin') look.envMapIntensity = 0.45;
    if (/Clothes/.test(look.name)) makeCloth(look, grime, part);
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
      if (furry) { // hundreds of locks lie over each other, so they can't be see-through at the edges
        look.transparent = false;
        look.alphaTest = 0.4;
        look.roughness = 0.85;
        look.envMapIntensity = 0.55;
        part.renderOrder = 0;
        // both sides of a lock get the light of the fur they lie in
        look.color.setScalar(0.66); // as dark as the fur underneath
        patch(look, 'fur', (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;')
            .replace('#include <map_fragment>', 'diffuseColor *= texture2D( map, vMapUv, -0.8 );'); // a bit sharper, so you see single hairs
        });
      }
    }
  });
}
