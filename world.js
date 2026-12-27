import * as THREE from 'three';

// The world around you: a photo of an old airfield, its evening sun with long shadows, and the worn concrete you stand on.
// Everything is in metres.
export const SUN = new THREE.Vector3(0.5197, 0.2445, 0.8187).normalize(); // where the sun is in the photo
const EXPOSURE = 0.62;            // the photo was made with the same one (see README)
const SKY_SIZE = 900;
const SHADOW_AREA = 5.5;          // how far around the fight shadows are drawn
const TILE = 2;                    // one picture of the ground is this big
const SLABS = 12;                 // and one of the joints and cracks
const BEYOND = 14;                // the concrete goes on this far behind the wall, and fades into the photo
const LOWEST = -22.5;             // the photo goes down to this many degrees below the horizon
const LIFT = 1.3;                 // the photo is lifted this much at the horizon, so the trees stand on the ground
const HAZE = new THREE.Color(0x8f9698);

const loader = new THREE.TextureLoader();
const pictures = {};              // the same picture is only loaded once, also when it is used twice
function picture(renderer, name, { color = true, repeat = 1, sharp = 8 } = {}) {
  const set = (texture) => {
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat, repeat);
    texture.anisotropy = sharp;
    return texture;
  };
  if (pictures[name]) {
    const again = set(pictures[name].texture.clone());
    if (pictures[name].ready) again.needsUpdate = true;
    else {
      again.version = 0; // not before the picture is there
      pictures[name].copies.push(again);
    }
    return again;
  }
  const one = (pictures[name] = { ready: false, copies: [], texture: null });
  one.texture = set(loader.load(`./textures/${name}.webp`, (texture) => {
    one.ready = true;
    renderer.initTexture(texture); // send it to the graphics chip now, so it doesn't stutter later
    for (const copy of one.copies) copy.needsUpdate = true;
  }));
  return one.texture;
}

/** The photo is on the inside of a big ball around you. */
function makeDome(material, size) {
  const around = 96, down = 56;
  const position = [], uv = [], index = [];
  const lowest = THREE.MathUtils.degToRad(LOWEST);
  for (let j = 0; j <= down; j++) {
    const high = Math.PI / 2 + (lowest - Math.PI / 2) * (j / down), degrees = THREE.MathUtils.radToDeg(high);
    const seen = degrees - LIFT * (1 - THREE.MathUtils.smoothstep(degrees, 0, 24));
    for (let i = 0; i <= around; i++) {
      const turn = (i / around) * Math.PI * 2 - Math.PI;
      position.push(Math.cos(high) * Math.sin(turn) * size, Math.sin(high) * size, -Math.cos(high) * Math.cos(turn) * size);
      uv.push(i / around, 1 - Math.min((90 - seen) / (90 - LOWEST), 1));
    }
  }
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i;
      index.push(a, a + 1, a + around + 1, a + 1, a + around + 2, a + around + 1);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shape.setIndex(index);
  const dome = new THREE.Mesh(shape, material);
  dome.frustumCulled = false;
  return dome;
}

/** Weeds that grow in the joints: a few hundred small tufts of grass in one part. */
function makeWeeds(size) {
  const blade = [], tint = [], index = [];
  const color = new THREE.Color();
  for (let b = 0; b < 6; b++) {
    const angle = Math.random() * 6.28, far = Math.random() * 0.03, long = 0.03 + Math.random() * 0.07, lean = 0.02 + Math.random() * 0.06, wide = 0.0022 + Math.random() * 0.0022;
    const x = Math.cos(angle), z = Math.sin(angle), at = blade.length / 3;
    for (const [t, w] of [[0, 1], [0.5, 0.8], [1, 0]]) for (const side of w ? [-1, 1] : [0]) {
      blade.push(x * (far + lean * t * t) - z * wide * w * side, long * t, z * (far + lean * t * t) + x * wide * w * side);
      color.setHSL(0.18 + 0.05 * Math.random(), 0.35 + 0.2 * Math.random(), 0.05 + 0.10 * t);
      tint.push(color.r, color.g, color.b);
    }
    index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2, at + 2, at + 3, at + 4);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(blade, 3));
  shape.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(blade.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  shape.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  shape.setIndex(index);
  const many = 420, weeds = new THREE.InstancedMesh(shape, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, envMapIntensity: 0.9 }), many);
  const one = new THREE.Object3D();
  for (let i = 0; i < many; i++) {
    const near = i < many * 0.55 ? 14 : size / 2 - 1;      // more of them where you begin
    const along = (Math.random() * 2 - 1) * near, line = Math.round((Math.random() * 2 - 1) * near / 6 - 0.5) * 6 + 3, aside = line + (Math.random() + Math.random() - 1) * 0.06;
    one.position.set(i % 2 ? along : aside, 0, i % 2 ? aside : along);
    one.rotation.y = Math.random() * 6.28;
    one.scale.setScalar(0.5 + Math.random() * 0.9);
    one.updateMatrix();
    weeds.setMatrixAt(i, one.matrix);
  }
  weeds.receiveShadow = true;
  weeds.frustumCulled = false;
  return weeds;
}

export function makeWorld(scene, renderer, size) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const world = { reflections: { value: null }, airfield: new THREE.Group() };
  const field = world.airfield;
  field.userData.map = true;
  scene.add(field);
  const skyPicture = loader.load('./textures/sky.webp', (texture) => renderer.initTexture(texture));
  skyPicture.colorSpace = THREE.SRGBColorSpace;
  skyPicture.wrapS = THREE.RepeatWrapping;
  skyPicture.generateMipmaps = false;
  skyPicture.minFilter = THREE.LinearFilter;
  const sky = makeDome(new THREE.MeshBasicMaterial({ map: skyPicture, side: THREE.DoubleSide, toneMapped: false, fog: false, depthWrite: false }), SKY_SIZE);
  sky.renderOrder = -10;
  field.add(sky);

  // The photo also lights everything: shadows turn blue-ish, and metal and wet eyes mirror the trees and the clouds. Its light was
  // measured with a camera, so it is right. The sun itself isn't in there, because that is a light of its own.
  fetch('./textures/light.bin').then((answer) => answer.arrayBuffer()).then((numbers) => {
    const around = new THREE.DataTexture(new Uint16Array(numbers), 256, 128, THREE.RGBAFormat, THREE.HalfFloatType);
    around.mapping = THREE.EquirectangularReflectionMapping;
    around.magFilter = around.minFilter = THREE.LinearFilter;
    around.wrapS = THREE.RepeatWrapping;
    around.colorSpace = THREE.LinearSRGBColorSpace;
    around.needsUpdate = true;
    const maker = new THREE.PMREMGenerator(renderer);
    world.reflections.value = maker.fromEquirectangular(around).texture;
    maker.dispose();
    around.dispose();
    if (!chosen) scene.environment = world.reflections.value;
    world.onSky?.();
  });

  // --- Sunlight. Its shadows follow the fight.
  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.80, 0.61), 6.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 1.6;
  Object.assign(sun.shadow.camera, { left: -SHADOW_AREA, right: SHADOW_AREA, top: SHADOW_AREA, bottom: -SHADOW_AREA, near: 1, far: 60 });
  scene.add(sun, sun.target);
  const step = (SHADOW_AREA * 2) / 2048 * 16;

  // --- The ground
  scene.fog = new THREE.Fog(HAZE, 40, 1400);
  const joints = { value: picture(renderer, 'ground_joints', { color: false, sharp: 4 }) };
  const makeConcrete = (repeat, options = {}) => {
    const concrete = new THREE.MeshStandardMaterial({
      map: picture(renderer, 'ground', { repeat }),
      normalMap: picture(renderer, 'ground_normal', { repeat, color: false }),
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 0.93,
      ...options,
    });
    concrete.onBeforeCompile = (shader) => {
      shader.uniforms.joints = joints;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPlate;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlate = (modelMatrix * vec4(position, 1.0)).xz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPlate;\nuniform sampler2D joints;')
        .replace('#include <map_fragment>', `#include <map_fragment>
  // Big soft patches, so you don't see the same picture over and over. Joints between the slabs, cracks, stains and weeds.
  vec3 big = texture2D(map, vMapUv * 0.071 + 0.31).rgb, seam = texture2D(joints, vPlate / ${SLABS.toFixed(1)}).rgb;
  float patches = dot(big, vec3(0.333)) / 0.132, far = texture2D(joints, vPlate / ${(SLABS * 4.3).toFixed(1)} + 0.4).b, light = dot(diffuseColor.rgb, vec3(0.333));
  diffuseColor.rgb *= mix(1.0, clamp(patches, 0.5, 1.6), 0.5) * mix(0.62, 1.32, seam.b * 0.55 + far * 0.45);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.036, 0.031, 0.024), seam.r * 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.070, 0.082, 0.026) * (0.25 + light * 6.0), seam.g * seam.g * 0.9);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness - 0.22 * (1.0 - seam.b) * (1.0 - seam.g);')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize(mix(normal, nonPerturbedNormal, seam.r * 0.5));');
    };
    return concrete;
  };
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), makeConcrete(size / TILE));
  plate.receiveShadow = true;
  field.add(plate, makeWeeds(size));

  // Behind the wall the concrete goes on, and fades into that of the photo.
  const edge = edgeShape(size, BEYOND), further = makeConcrete(1, { transparent: true, vertexColors: true, depthWrite: false });
  const ring = new THREE.Mesh(edge, further);
  ring.renderOrder = -5;
  field.add(ring);

  // A low wall around the edge, so it's clear where the ground ends.
  const wallMaterial = new THREE.MeshStandardMaterial({ map: picture(renderer, 'ground', { repeat: 1 }), normalMap: picture(renderer, 'ground_normal', { color: false }), roughness: 0.92, color: '#b9b4aa' });
  const wall = new THREE.InstancedMesh(wallShape(size), wallMaterial, 4);
  const place = new THREE.Object3D();
  for (let i = 0; i < 4; i++) {
    place.rotation.y = i * Math.PI / 2;
    place.position.set(Math.sin(place.rotation.y) * size / 2, 0, Math.cos(place.rotation.y) * size / 2);
    place.updateMatrix();
    wall.setMatrixAt(i, place.matrix);
  }
  field.add(wall);

  /** Keeps the shadows around a point. It moves in small steps so shadow edges don't shimmer. */
  world.follow = (point) => {
    if (world.level >= 2 && ++frame % world.level === 0) renderer.shadowMap.needsUpdate = true; // every second or third picture
    sun.target.position.set(Math.round(point.x / step) * step, 0, Math.round(point.z / step) * step);
    sun.position.copy(sun.target.position).addScaledVector(SUN, chosen?.away ?? 26);
    (chosen?.sky ?? sky).position.set(point.x, 0, point.z);
  };
  world.sun = sun;

  let chosen = null;
  const HERE = SUN.clone();
  /** The light of another map: { sun, color, strength, exposure, light, sky, fog, away }. Without it the light of the airfield comes back. */
  world.use = (map) => {
    chosen = map;
    SUN.copy(map?.sun ?? HERE);                  // everything that needs to know where the sun is looks here
    sun.color.setRGB(...(map?.color ?? [1, 0.80, 0.61]));
    sun.intensity = map?.strength ?? 6.2;
    renderer.toneMappingExposure = map?.exposure ?? EXPOSURE;
    scene.environment = map?.light ?? world.reflections.value;
    scene.environmentIntensity = map?.shade ?? 1;
    const [near, far, color] = map?.fog ?? [40, 1400, HAZE];
    scene.fog.near = near; scene.fog.far = far; scene.fog.color.set(color);
    // houses and stands are high: their shadows start further away
    sun.shadow.camera.far = (map?.away ?? 26) + 34;
    sun.shadow.bias = -0.0004 * 60 / sun.shadow.camera.far;
    sun.shadow.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
  };

  /**
   * Makes the shadows simpler, for when the headset can't keep up. 0 is the best, 3 the simplest. It never changes how anything is
   * lit: then every shader would have to be made again, and the game would freeze for a second.
   */
  let frame = 0;
  world.setDetail = (level) => {
    const wide = level > 0 ? 1024 : 2048;
    if (sun.shadow.mapSize.x !== wide) {
      sun.shadow.mapSize.setScalar(wide);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    world.level = level;
    renderer.shadowMap.autoUpdate = level < 2;
    renderer.shadowMap.needsUpdate = true;
  };
  world.level = 0;
  return world;
}

/** A strip around the plate that you can see through more and more. */
function edgeShape(size, wide) {
  const near = size / 2, far = near + wide, position = [], normal = [], uv = [], color = [], index = [];
  for (const [reach, solid] of [[near, 1], [near + wide * 0.3, 1], [far, 0]]) for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    position.push(x * reach, 0, z * reach); normal.push(0, 1, 0); uv.push((x * reach + near) / TILE, (near - z * reach) / TILE); color.push(1, 1, 1, solid);
  }
  for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) { const a = k * 4 + i, b = k * 4 + (i + 1) % 4; index.push(a, b, a + 4, b, b + 4, a + 4); }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shape.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  shape.setIndex(index.flatMap((_, i) => (i % 3 === 0 ? [index[i], index[i + 2], index[i + 1]] : [])));
  return shape;
}

function wallShape(size) {
  const shape = new THREE.BoxGeometry(size + 0.5, 0.75, 0.45);
  shape.translate(0, 0.33, 0.2);
  const at = shape.attributes.position, normal = shape.attributes.normal, uv = shape.attributes.uv;
  for (let i = 0; i < at.count; i++) {
    const side = Math.abs(normal.getX(i)) > 0.5;
    uv.setXY(i, (side ? at.getZ(i) : at.getX(i)) / TILE, (Math.abs(normal.getY(i)) > 0.5 ? at.getZ(i) : at.getY(i)) / TILE + 0.13);
  }
  return shape;
}
