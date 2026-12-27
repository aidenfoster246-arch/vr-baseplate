import * as THREE from 'three';

// The world around you: sky, sunlight with shadows, worn concrete and the field behind it. Everything is in metres.
export const SUN = new THREE.Vector3(0.445, 0.556, 0.702).normalize(); // where the sun is in the sky picture
const SKY_SIZE = 900;
const SHADOW_AREA = 5.5;          // how far around the fight shadows are drawn
const TILE = 4;                   // one picture of the ground is 4 by 4 metres
const HAZE = new THREE.Color(0x9fa9a6);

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

/** The sky is a photo-like picture on the inside of a big dome. */
function makeDome(material, size) {
  const around = 96;
  const down = 40;
  const position = [], uv = [], index = [];
  for (let j = 0; j <= down; j++) {
    for (let i = 0; i <= around; i++) {
      const turn = (i / around) * Math.PI * 2 - Math.PI;
      const height = (j / down) * Math.PI / 2 * (1032 / 1024); // the picture goes a tiny bit below the horizon
      position.push(Math.sin(height) * Math.sin(turn) * size, Math.cos(height) * size, -Math.sin(height) * Math.cos(turn) * size);
      uv.push(i / around, 1 - j / down);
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

export function makeWorld(scene, renderer, size) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.72;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const world = { reflections: { value: null } };
  const skyPicture = loader.load('./textures/sky.webp', () => {
    lightFromSky();
    world.onSky?.();
  });
  skyPicture.colorSpace = THREE.SRGBColorSpace;
  skyPicture.wrapS = THREE.RepeatWrapping;
  skyPicture.generateMipmaps = false;
  skyPicture.minFilter = THREE.LinearFilter;
  const sky = makeDome(new THREE.MeshBasicMaterial({ map: skyPicture, side: THREE.DoubleSide, toneMapped: false, fog: false, depthWrite: false }), SKY_SIZE);
  sky.renderOrder = -10;
  scene.add(sky);

  /** The sky also lights everything: shadows turn blue-ish and metal mirrors the clouds. */
  function lightFromSky() {
    const around = new THREE.Scene();
    around.add(makeDome(new THREE.MeshBasicMaterial({ map: skyPicture, side: THREE.DoubleSide, color: new THREE.Color(1.15, 1.18, 1.25) }), 400));
    const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.30, 0.285, 0.26) }));
    ground.position.y = -6;
    around.add(ground);
    const sun = new THREE.Mesh(new THREE.SphereGeometry(16, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(70, 62, 50) }));
    sun.position.copy(SUN).multiplyScalar(380);
    around.add(sun);
    const maker = new THREE.PMREMGenerator(renderer);
    world.reflections.value = maker.fromScene(around, 0, 1, 1000).texture;
    maker.dispose();
    scene.environment = world.reflections.value;
    scene.environmentIntensity = 0.95;
  }

  // --- Sunlight. Its shadows follow the fight.
  const sun = new THREE.DirectionalLight(0xffefda, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 1.6;
  Object.assign(sun.shadow.camera, { left: -SHADOW_AREA, right: SHADOW_AREA, top: SHADOW_AREA, bottom: -SHADOW_AREA, near: 1, far: 40 });
  scene.add(sun, sun.target);
  const step = (SHADOW_AREA * 2) / 2048 * 16;

  // --- The ground
  scene.fog = new THREE.Fog(HAZE, 60, 780);
  const repeat = size / TILE;
  const concrete = new THREE.MeshStandardMaterial({
    map: picture(renderer, 'ground', { repeat }),
    normalMap: picture(renderer, 'ground_normal', { repeat, color: false }),
    roughnessMap: picture(renderer, 'ground_rough', { repeat, color: false, sharp: 4 }),
    normalScale: new THREE.Vector2(1.1, 1.1),
    envMapIntensity: 0.85,
  });
  // Big soft patches, so you don't see the same picture over and over.
  concrete.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
{
  vec3 big = texture2D(map, vMapUv * 0.083 + 0.31).rgb;
  float patches = dot(big, vec3(0.333)) / 0.24;
  diffuseColor.rgb *= mix(1.0, clamp(patches, 0.55, 1.45), 0.42);
}`);
  };
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), concrete);
  plate.receiveShadow = true;
  scene.add(plate);

  const field = new THREE.Mesh(
    fieldShape(size * 0.47, SKY_SIZE * 0.98),
    new THREE.MeshStandardMaterial({ map: picture(renderer, 'grass', { repeat: 120, sharp: 4 }), roughness: 1, envMapIntensity: 0.7 }),
  );
  field.position.y = -0.12;
  scene.add(field);

  // A low wall around the edge, so it's clear where the ground ends.
  const wallMaterial = new THREE.MeshStandardMaterial({ map: picture(renderer, 'ground', { repeat: 1 }), normalMap: picture(renderer, 'ground_normal', { color: false }), roughness: 0.9 });
  const wall = new THREE.InstancedMesh(wallShape(size), wallMaterial, 4);
  const place = new THREE.Object3D();
  for (let i = 0; i < 4; i++) {
    place.rotation.y = i * Math.PI / 2;
    place.position.set(Math.sin(place.rotation.y) * size / 2, 0, Math.cos(place.rotation.y) * size / 2);
    place.updateMatrix();
    wall.setMatrixAt(i, place.matrix);
  }
  scene.add(wall);

  /** Keeps the shadows around a point. It moves in small steps so shadow edges don't shimmer. */
  world.follow = (point) => {
    if (world.level >= 2 && ++frame % world.level === 0) renderer.shadowMap.needsUpdate = true; // every second or third picture
    sun.target.position.set(Math.round(point.x / step) * step, 0, Math.round(point.z / step) * step);
    sun.position.copy(sun.target.position).addScaledVector(SUN, 18);
    sky.position.set(point.x, 0, point.z);
  };
  world.sun = sun;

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

/** The field is a ring around the concrete, in rows that get wider further away. */
function fieldShape(from, to) {
  const shape = new THREE.RingGeometry(0, 1, 72, 9).rotateX(-Math.PI / 2);
  const at = shape.attributes.position, uv = shape.attributes.uv;
  for (let i = 0; i < at.count; i++) {
    const row = Math.hypot(at.getX(i), at.getZ(i));
    const angle = ((i % 73) / 72) * Math.PI * 2;
    const far = from * (to / from) ** row;
    at.setXYZ(i, Math.cos(angle) * far, 0, Math.sin(angle) * far);
    uv.setXY(i, Math.cos(angle) * far / (2 * to) + 0.5, Math.sin(angle) * far / (2 * to) + 0.5);
  }
  shape.computeBoundingSphere();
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
