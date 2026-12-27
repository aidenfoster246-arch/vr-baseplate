import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { patch } from './looks.js?v=23';
import { setSolids, solids } from './solids.js?v=23';

// The places you can fight in: the airfield (see world.js), a street in a city, and a coliseum with a crowd. The light and the shadows of
// houses and stands were worked out beforehand and are in a picture, so the headset only has to draw them. Everything is in metres.
export const MAPS = [
  { key: 'airfield', name: 'Airfield', note: 'the old runway' },
  { key: 'city', name: 'City', note: 'an empty street by day' },
  { key: 'coliseum', name: 'Coliseum', note: 'sand, and a crowd that cheers' },
];
const LIGHT = 4;                    // the brightest light in those pictures
const GATE_OPENS = 3.5, GATE_TAKES = 2.7, GATE_HIGH = 4.15; // seconds he bangs on the bars, seconds they need to go up, and how high
const BANGS = [0.5, 1.25, 1.9, 2.5, 3.0];

const loader = new THREE.TextureLoader(), models = new GLTFLoader();
/** A picture of a map. The shapes were made in Blender, so the pictures are the other way up than usual. */
function picture(name, { color = true, tile = 0, sharp = 4 } = {}) {
  const texture = loader.load(`./textures/${name}.webp`);
  texture.flipY = false;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (tile) texture.repeat.set(1 / tile, 1 / tile);
  texture.anisotropy = sharp;
  return texture;
}

/** The sky: the inside of a big ball, from straight above to a bit below the horizon. */
function makeSky(name, lowest = -8) {
  const map = loader.load(`./textures/${name}.webp`), around = 64, down = 32, position = [], uv = [], index = [];
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  for (let j = 0; j <= down; j++) for (let i = 0; i <= around; i++) {
    const high = THREE.MathUtils.degToRad(90 + (lowest - 90) * j / down), turn = (i / around) * Math.PI * 2 - Math.PI;
    position.push(Math.cos(high) * Math.sin(turn) * 800, Math.sin(high) * 800, -Math.cos(high) * Math.cos(turn) * 800);
    uv.push(i / around, 1 - j / down);
  }
  for (let j = 0; j < down; j++) for (let i = 0; i < around; i++) { const a = j * (around + 1) + i; index.push(a, a + 1, a + around + 1, a + 1, a + around + 2, a + around + 1); }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shape.setIndex(index);
  const sky = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, toneMapped: false, fog: false, depthWrite: false }));
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
}

/** What you see from the middle of a map, as light for everybody in it. */
async function makeLight(renderer, name) {
  const numbers = await fetch(`./textures/${name}/light.bin`).then((answer) => answer.arrayBuffer());
  const all = new THREE.DataTexture(new Uint16Array(numbers), 256, 128, THREE.RGBAFormat, THREE.HalfFloatType);
  all.mapping = THREE.EquirectangularReflectionMapping;
  all.magFilter = all.minFilter = THREE.LinearFilter;
  all.wrapS = THREE.RepeatWrapping;
  all.colorSpace = THREE.LinearSRGBColorSpace;
  all.needsUpdate = true;
  const maker = new THREE.PMREMGenerator(renderer), light = maker.fromEquirectangular(all).texture;
  maker.dispose();
  all.dispose();
  return light;
}

/** Something whose light is in a picture. */
const lit = (map, light, color = '#ffffff', more = {}) => {
  const look = new THREE.MeshBasicMaterial({ map, lightMap: light, lightMapIntensity: LIGHT * Math.PI, ...more });
  look.color.setRGB(...(Array.isArray(color) ? color : new THREE.Color(color).toArray()));
  look.shadowSide = THREE.DoubleSide;
  return look;
};
/** Something whose light is in its corners. */
const litParts = (map) => {
  const look = new THREE.MeshBasicMaterial({ map, vertexColors: true });
  look.color.setScalar(1.7);
  patch(look, 'corners', (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `diffuseColor.rgb *= vColor.rgb * vColor.rgb * ${LIGHT.toFixed(1)};`); });
  return look;
};
/** The ground: real light and shadows of everybody on it, and a picture that says where the houses keep the sun (g) and the sky (r) away. */
function groundLike(options, light, place, extra = '') {
  const look = new THREE.MeshStandardMaterial(options);
  patch(look, `ground ${place}${extra.length}`, (shader) => {
    shader.uniforms.groundLight = { value: light };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nuniform sampler2D groundLight;')
      .replace('#include <map_fragment>', `#include <map_fragment>\n${extra}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	vec4 reaches = texture2D(groundLight, ${place});
	reflectedLight.directDiffuse *= reaches.g; reflectedLight.directSpecular *= reaches.g;
	reflectedLight.indirectDiffuse *= reaches.r * 2.0; reflectedLight.indirectSpecular *= reaches.r * 2.0;`);
  });
  return look;
}
// big soft patches, so you don't see the same picture over and over
const PATCHES = 'vec3 big = texture2D(map, vMapUv * 0.083 + 0.27).rgb; diffuseColor.rgb *= clamp(0.72 + 0.28 * dot(big, vec3(0.333)) / max(dot(texture2D(map, vMapUv, 9.0).rgb, vec3(0.333)), 0.02), 0.7, 1.3);';

export function makeMaps({ scene, renderer, head, world, sound, shake, dust, buzz = () => {} }) {
  const built = { airfield: Promise.resolve({ group: world.airfield, sky: null, light: null }) };
  const time = { value: 0 }, thrill = { value: 0.1 };
  let current = 'airfield', wanted = 'airfield', going = null, wantsNext = null;
  let bars = null, gateRuns = -1, gateFor = null, gateBangs = 0, shaking = 0, closing = 0, curtain = null;
  let sinceCheer = 9, murmur = null;

  // a black curtain in front of your eyes while everything changes
  const veil = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
  veil.renderOrder = 999;
  veil.visible = false;
  head.add(veil);
  let dark = 0, wantsDark = 0;

  async function load(name) {
    const [{ scene: model }, facts, light] = await Promise.all([models.loadAsync(`./models/maps/${name}.glb`), fetch(`./models/maps/${name}.json?v=23`).then((answer) => answer.json()), makeLight(renderer, name)]);
    const group = new THREE.Group(), parts = {};
    model.updateMatrixWorld(true);
    model.traverse((part) => { if (part.isMesh) { (parts[(part.parent?.isGroup && part.parent !== model ? part.parent.name : part.name).replace(/_\d+$/, '').replace(/\d{3}$/, '')] ??= []).push(part); } });
    const add = (key, look, { casts = false, takes = false, order = 0 } = {}) => {
      for (const part of parts[key] ?? []) {
        const mesh = new THREE.Mesh(part.geometry, look);
        mesh.applyMatrix4(part.matrixWorld);
        mesh.castShadow = casts;
        mesh.receiveShadow = takes;
        mesh.renderOrder = order;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
      }
    };
    /** The same thing at many places. */
    const many = (key, look, places, tint = null) => {
      for (const part of parts[key] ?? []) {
        const mesh = new THREE.InstancedMesh(part.geometry, look, places.length), one = new THREE.Object3D(), at = new THREE.Matrix4(), color = new THREE.Color();
        places.forEach(([x, z, angle, paint], i) => {
          one.position.set(x, 0, z);
          one.rotation.y = THREE.MathUtils.degToRad(angle);
          one.updateMatrix();
          mesh.setMatrixAt(i, at.multiplyMatrices(one.matrix, part.matrixWorld));
          if (tint) mesh.setColorAt(i, color.set(paint));
        });
        mesh.castShadow = mesh.receiveShadow = true;
        group.add(mesh);
      }
    };
    return { group, parts, facts, light, add, many };
  }

  async function buildCity() {
    const { group, facts, light, add, many } = await load('city');
    const walls = picture('city/walls_light'), ground = picture('city/ground_light', { color: false }), far = 43.6;
    walls.channel = 1;
    walls.wrapS = walls.wrapT = ground.wrapS = ground.wrapT = THREE.ClampToEdgeWrapping;
    for (const [key, tile] of [['plaster', 3], ['brickA', 2.2], ['brickB', 2.2], ['beige', 2.5], ['grey', 2.5]]) add(key, lit(picture(`city/${key}`, { tile }), walls), { casts: true });
    for (const key of ['trim1', 'trim2', 'objects']) add(key, litParts(picture(`city/${key}`)));
    return { group, facts, light, add, many, walls, ground, far };
  }

  async function city() {
    const { group, facts, light, add, many, ground, far } = await buildCity();
    const at = `vec2((${far.toFixed(2)} - vPlace.z) / ${(2 * far).toFixed(2)}, 0.5 - vPlace.x / 45.0)`;
    add('glass', new THREE.MeshStandardMaterial({ color: '#0b0e11', roughness: 0.07, envMapIntensity: 1.1, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 12 }));
    add('roof', new THREE.MeshBasicMaterial({ color: '#4c4943' }));
    add('road', groundLike({ map: picture('city/road', { tile: 4, sharp: 8 }), normalMap: picture('city/road_n', { tile: 4, color: false }), roughness: 0.9 }, ground, at, PATCHES), { takes: true });
    add('walk', groundLike({ map: picture('city/walk', { tile: 2.4, sharp: 8 }), normalMap: picture('city/walk_n', { tile: 2.4, color: false }), roughness: 0.88 }, ground, at, PATCHES), { takes: true });
    add('kerb', groundLike({ map: picture('city/kerb', { tile: 1.5 }), roughness: 0.85 }, ground, at), { takes: true });
    add('marks', groundLike({ map: picture('city/marks', { tile: 1.3, sharp: 8 }), roughness: 0.75, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }, ground, at), { takes: true, order: 0.5 });
    const thing = (name, options = {}) => new THREE.MeshStandardMaterial({ map: picture(`city/${name}`), roughness: 0.6, ...options });
    many('Lamp', thing('lamp', { roughness: 0.5 }), facts.props.Lamp);
    many('Hydrant', thing('hydrant', { roughness: 0.5 }), facts.props.Hydrant);
    many('Can', thing('can', { metalness: 0.4 }), facts.props.Can);
    many('CoveredCar', thing('covered', { roughness: 0.8 }), facts.props.CoveredCar);
    many('Manhole', thing('manhole', { metalness: 0.3 }), facts.props.Manhole);
    many('Barrier', thing('barrier', { roughness: 0.9 }), facts.props.Barrier);
    const finish = picture('city/car_r', { color: false }), paint = thing('car', { roughness: 1, metalness: 1, roughnessMap: finish, metalnessMap: finish, envMapIntensity: 1.1 });
    patch(paint, 'paint', (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#ifdef USE_COLOR\n diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb * 1.15, sampledDiffuseColor.a);\n#endif'); });
    many('Car', paint, facts.cars, true);
    return { group, light, sky: makeSky('city/sky'), sun: new THREE.Vector3(...facts.sun), color: [0.993, 1, 0.912], strength: 4.6, exposure: 0.80, shade: 1.5, solids: facts.solids, ring: null, fog: [60, 500, '#a9b9cc'], away: 30, sound: 'air' };
  }

  // --- the people in the stands: flat pictures that jump, clap and raise their arms
  async function makeCrowd(bottom = -0.08) {
    const numbers = new Float32Array(await fetch('./textures/coli/crowd.bin').then((answer) => answer.arrayBuffer())), count = numbers.length / 7;
    const shape = new THREE.InstancedBufferGeometry(), place = new Float32Array(count * 4), shade = new Float32Array(count * 3);
    shape.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    shape.setIndex([0, 1, 2, 0, 2, 3]);
    for (let i = 0; i < count; i++) { place.set(numbers.subarray(i * 7, i * 7 + 4), i * 4); shade.set(numbers.subarray(i * 7 + 4, i * 7 + 7), i * 3); }
    shape.setAttribute('place', new THREE.InstancedBufferAttribute(place, 4));
    shape.setAttribute('shade', new THREE.InstancedBufferAttribute(shade, 3));
    shape.instanceCount = count;
    const people = picture('coli/crowd');
    people.wrapS = people.wrapT = THREE.ClampToEdgeWrapping;
    const look = new THREE.ShaderMaterial({
      uniforms: { people: { value: people }, time, thrill },
      vertexShader: /* glsl */`
attribute vec4 place;
attribute vec3 shade;
uniform float time, thrill;
varying vec2 vUv;
varying vec3 vShade;
float hash(float n) { return fract(sin(n * 91.7) * 43758.5453); }
void main() {
  float who = floor(place.w), own = fract(place.w) * 100.0;
  // every second or two everybody decides again what to do. The more exciting it is, the more of them go wild
  float turn = floor(time * (0.55 + 0.5 * hash(own)) + own), mood = hash(turn + own * 3.1), wild = smoothstep(mood - 0.08, mood + 0.08, thrill * 1.12 - 0.04);
  float pose = wild < 0.5 ? (hash(turn * 1.7 + own) > 0.93 ? 3.0 : 0.0) : 1.0 + floor(hash(turn * 2.3 + own) * 2.999);
  float hop = wild * abs(sin(time * (7.0 + 2.0 * hash(own * 7.0)) + own)) * 0.16 * step(pose, 2.5);
  vec2 out_ = normalize(place.xz), side = vec2(-out_.y, out_.x);
  float flip = hash(own * 5.0) > 0.5 ? 1.0 : -1.0, tall = 0.94 + 0.12 * hash(own * 9.0);
  vec3 at = vec3(place.x, place.y + ${bottom.toFixed(2)} + position.y * 2.36 * tall + hop, place.z);
  at.xz += side * position.x * 1.567 * tall;
  vUv = vec2((who + 0.5 + position.x * 0.985 * flip) / 12.0, (pose + 1.0 - position.y * 0.995) / 4.0);
  vShade = shade * (0.82 + 0.36 * hash(own * 11.0));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0);
}`,
      fragmentShader: /* glsl */`
uniform sampler2D people;
varying vec2 vUv;
varying vec3 vShade;
void main() {
  vec4 one = texture2D(people, vUv);
  if (one.a < 0.45) discard;
  gl_FragColor = vec4(one.rgb * vShade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      side: THREE.DoubleSide,
    });
    const crowd = new THREE.Mesh(shape, look);
    crowd.frustumCulled = false;
    return crowd;
  }

  async function coliseum() {
    const [{ group, facts, light, add, parts }, crowd] = await Promise.all([load('coli'), makeCrowd(), sound.load?.('arena')]);
    const walls = picture('coli/walls_light'), ground = picture('coli/sand_light', { color: false });
    walls.channel = 1;
    walls.wrapS = walls.wrapT = ground.wrapS = ground.wrapT = THREE.ClampToEdgeWrapping;
    const both = { side: THREE.DoubleSide };
    for (const [key, name, tile, color, more] of [['stone', 'stone', 1, [1.06, 0.93, 0.80]], ['smooth', 'smooth', 1.3, [1.16, 1.04, 0.90]], ['steps', 'steps', 1, [1.02, 0.92, 0.79]], ['red', 'red', 1, [0.95, 0.75, 0.70]], ['dark', 'stone', 1, [0.45, 0.40, 0.36]], ['hole', 'stone', 1, [0.05, 0.045, 0.04]],
      ['wood', 'wood', 1, [0.6, 0.5, 0.42]], ['banner', 'banner', 0, [1, 1, 1], both], ['cloth', 'cloth', 0, [1, 1, 1], both]]) add(key, lit(picture(`coli/${name}`, { tile, sharp: 8 }), walls, color, more), { casts: key === 'stone' || key === 'smooth' });
    add('sail', lit(picture('coli/sail', { tile: 3 }), walls, [1.5, 1.4, 1.25], both), { casts: true });
    add('sand', groundLike({ map: picture('coli/sand', { sharp: 8 }), normalMap: picture('coli/sand_n', { color: false }), normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.95, color: new THREE.Color(1.05, 0.95, 0.80) }, ground, 'vec2(vPlace.x / 56.0 + 0.5, vPlace.z / 56.0 + 0.5)', `${PATCHES} diffuseColor.rgb = mix(texture2D(map, vMapUv, 9.0).rgb * diffuse, diffuseColor.rgb, 0.55);`), { takes: true });
    const iron = new THREE.MeshStandardMaterial({ map: picture('coli/iron'), roughness: 0.5, metalness: 0.35, color: '#8a8480' });
    patch(iron, 'gate', (shader) => { // the part that is up in the wall of the gate house
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vHigh;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHigh = (modelMatrix * vec4(position, 1.0)).y;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHigh;').replace('#include <map_fragment>', 'if (vHigh > 5.0) discard;\n#include <map_fragment>');
    });
    const gate = new THREE.Group();
    for (const part of parts.iron ?? []) { const mesh = new THREE.Mesh(part.geometry, iron); mesh.applyMatrix4(part.matrixWorld); mesh.castShadow = mesh.receiveShadow = true; gate.add(mesh); }
    // behind the bars it is dark
    const black = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 4.3), new THREE.MeshBasicMaterial({ color: 0x050403, transparent: true, opacity: 0.94, side: THREE.DoubleSide }));
    black.position.set(0, 2.15, -19.75);
    black.renderOrder = 4;
    group.add(gate, black, crowd);
    return { group, light, gate, black, sky: makeSky('coli/sky'), sun: new THREE.Vector3(...facts.sun), color: [1, 0.95, 0.887], strength: 8.85, exposure: 0.52, shade: 1.9, solids: [], ring: { r: facts.r - 0.25, high: 3.5, doors: [{ x: 0, half: 1.7, deep: 6, side: -1, open: false }] }, fog: [80, 900, '#93a3b4'], away: 46, sound: 'crowd' };
  }
  const makers = { city, coliseum };

  function put(key, map) {
    for (const child of [...scene.children]) if (child.userData.map) scene.remove(child);
    if (map.group) { map.group.userData.map = true; scene.add(map.group); }
    if (map.sky) { map.sky.userData.map = true; scene.add(map.sky); }
    world.use(key === 'airfield' ? null : map);
    setSolids(map.solids ?? [], map.ring ?? null);
    bars = map.gate ?? null;
    curtain = map.black ?? null;
    if (bars) bars.position.set(0, 0, 0);
    if (curtain) curtain.material.opacity = 0.94;
    gateRuns = -1; gateFor = null; closing = 0;
    thrill.value = 0.12;
    murmur?.stop();
    murmur = map.sound === 'crowd' ? sound.loop?.('murmur') : null;
    sound.birds?.(map.sound === 'crowd' ? 0.12 : map.sound === 'air' ? 0.6 : 1);
    current = key;
  }

  const maps = {
    get current() { return current; },
    /** Where you are going, or where you are. */
    get wanted() { return wanted; },
    get busy() { return !!going; },
    get gate() { return bars ? { open: solids.ring?.doors[0].open, high: bars.position.y, runs: gateRuns } : null; },
    thrill,
    /** Goes to another map. `changed` is called while it is dark. */
    async go(key, changed = () => {}) {
      if (!MAPS.some((one) => one.key === key)) return false;
      wanted = key;
      if (going) { wantsNext = [key, changed]; return going; }
      if (key === current) return true;
      going = (async () => {
        wantsDark = 1;
        try {
          const map = await (built[key] ??= makers[key]());
          for (let i = 0; i < 60 && dark < 0.98; i++) await new Promise((done) => setTimeout(done, 16));
          put(key, map);
          changed();
          await Promise.race([renderer.compileAsync(scene, head).catch(() => {}), new Promise((done) => setTimeout(done, 4000))]);
        } catch (error) { console.warn(`The map ${key} could not be loaded.`, error); delete built[key]; }
        wantsDark = 0;
        going = null;
        const next = wantsNext;
        wantsNext = null;
        if (next) await maps.go(...next); else wanted = current;
        return current === key;
      })();
      return going;
    },
    /** Something happens in the fight, from 0 to 1. The crowd likes it. */
    cheer(much, kind = null) {
      if (current !== 'coliseum') return;
      thrill.value = Math.min(Math.max(thrill.value, much * 0.9) + much * 0.25, 1);
      if (sinceCheer < (much > 0.8 ? 0.5 : 2.2) || much < 0.25) return;
      sinceCheer = 0;
      sound.play(kind ?? (much > 0.8 ? 'roarcrowd' : 'cheer'), null, 0.35 + 0.6 * much);
    },
    /** Somebody big comes out of the gate: he bangs on the bars, they go up, and there he is. `him` can be missing, for somebody else's. */
    openGate(him = null) {
      if (!bars || gateRuns >= 0) return false;
      gateRuns = 0; gateBangs = 0; gateFor = him; closing = 0;
      return true;
    },
    update(seconds, headAt) {
      time.value += seconds;
      sinceCheer += seconds;
      thrill.value = Math.max(thrill.value - seconds * (0.10 + 0.16 * thrill.value), 0.10);
      murmur?.volume(0.30 + 0.75 * thrill.value);
      if (Math.abs(dark - wantsDark) > 0.001) dark = THREE.MathUtils.clamp(dark + Math.sign(wantsDark - dark) * seconds * 3.2, 0, 1);
      veil.visible = dark > 0.01;
      veil.material.opacity = dark;
      if (!bars) return;
      const door = solids.ring?.doors[0];
      shaking = Math.max(shaking - seconds * 3.2, 0);
      if (gateRuns >= 0) {
        gateRuns += seconds;
        if (gateBangs < BANGS.length && gateRuns >= BANGS[gateBangs]) {
          gateBangs += 1;
          shaking = 1;
          sound.play('bars', bars.localToWorld(new THREE.Vector3(0, 1.8, -19)), 1.2);
          if (gateBangs === 2 || gateBangs === 5) sound.play('growl', new THREE.Vector3(0, 2, -20), 1.3, 0.85);
          dust(Math.random() * 2 - 1, -18.6, 0.5);
          shake(0.9, new THREE.Vector3(0, 0, -15));
          thrill.value = Math.max(thrill.value, 0.25 + gateBangs * 0.07);
          if (gateBangs === 3) sound.play('ooh', null, 0.7);
        }
        const up = THREE.MathUtils.clamp((gateRuns - GATE_OPENS) / GATE_TAKES, 0, 1);
        if (up > 0 && gateRuns - seconds <= GATE_OPENS) { sound.play('gateup', new THREE.Vector3(0, 3, -19), 1.3); gateFor?.hide?.(false); }
        bars.position.y = GATE_HIGH * (up * up * (3 - 2 * up));
        if (curtain) curtain.material.opacity = 0.94 - 0.72 * up;                 // now you see him
        if (up >= 1 && !door.open) { door.open = true; sound.play('gatestop', new THREE.Vector3(0, 3, -19), 0.9); sound.play('roarcrowd', null, 1); thrill.value = 1; }
        // when he is out, the gate comes down again
        const out = gateFor ? (gateFor.object.position.z > -15 || gateFor.state === 'dead') : gateRuns > GATE_OPENS + GATE_TAKES + 6;
        if (door.open && (out || gateRuns > 40) && gateRuns > GATE_OPENS + GATE_TAKES + 1.5 && headAt.z > -17) { door.open = false; closing = 1; gateRuns = -1; gateFor = null; }
      } else if (closing > 0) {
        closing = Math.max(closing - seconds * 1.4, 0);
        bars.position.y = GATE_HIGH * closing * closing;
        if (curtain) curtain.material.opacity = 0.94 - 0.72 * closing;
        if (closing === 0) { sound.play('gatestop', new THREE.Vector3(0, 1, -19), 1.2); sound.play('bars', new THREE.Vector3(0, 1, -19), 0.6, 0.8); shaking = 0.5; dust(0, -18.8, 0.8); }
      }
      bars.position.x = shaking * 0.035 * Math.sin(time.value * 70);
      bars.position.z = shaking * 0.05 * Math.sin(time.value * 53);
    },
    /** How far away he stands behind the gate. */
    GATE: { x: 0, z: -21.9, wait: GATE_OPENS + GATE_TAKES * 0.75 },
  };
  return maps;
}
