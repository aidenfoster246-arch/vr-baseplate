import * as THREE from 'three';

// Blood that stays on people. Every person has hidden pictures wrapped around his skin and clothes, and blood is painted
// into them exactly where it lands. From there it soaks through cloth, and runs down over skin. Everything is in metres.
const SIZE = 1024;            // how sharp those pictures are
const BRUSHES = 14;           // how many marks are painted at once
const PAINT_EVERY = 0.07;     // seconds
const DRIES_IN = 75;          // seconds until blood is dark and dull
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const middle = new THREE.Vector3();
const m1 = new THREE.Matrix4();
const random = (a, b) => a + Math.random() * (b - a);

export const NOISE = /* glsl */`
float bloodHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bloodNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bloodHash(i), bloodHash(i + vec3(1,0,0)), f.x), mix(bloodHash(i + vec3(0,1,0)), bloodHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bloodHash(i + vec3(0,0,1)), bloodHash(i + vec3(1,0,1)), f.x), mix(bloodHash(i + vec3(0,1,1)), bloodHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

// ---------------------------------------------------------------- painting into the pictures

/*
 * The body is drawn flat, the way its skin or clothes are laid out in the picture, so a mark lands on the right spot.
 * red: soaked in      green: thick blood on top      blue: how fresh it is      alpha: bruises
 */
const brush = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3,
  uniforms: {
    marksFrom: { value: Array.from({ length: BRUSHES }, () => new THREE.Vector4()) },   // where it starts, and how wide it is
    marksTo: { value: Array.from({ length: BRUSHES }, () => new THREE.Vector4()) },     // where it ends, and 0: soaks in, 1: lies on top
    marksOut: { value: Array.from({ length: BRUSHES }, () => new THREE.Vector4()) },    // which way the skin faces there, and how much blood
    count: { value: 0 },
    cloth: { value: 0 },
  },
  vertexShader: /* glsl */`
out vec3 vPlace;
out vec3 vFacing;
void main() {
  vPlace = position;
  vFacing = normal;
  // drawn three times, each a tiny bit to another side, so there are no thin gaps at the seams
  vec2 aside = gl_InstanceID == 0 ? vec2(0.0) : gl_InstanceID == 1 ? vec2(1.0, 0.8) : vec2(-1.0, -0.8);
  gl_Position = vec4((uv + aside * ${(1.6 / SIZE).toFixed(6)}) * 2.0 - 1.0, 0.0, 1.0);
}`,
  fragmentShader: /* glsl */`
in vec3 vPlace;
in vec3 vFacing;
out vec4 result;
uniform vec4 marksFrom[${BRUSHES}];
uniform vec4 marksTo[${BRUSHES}];
uniform vec4 marksOut[${BRUSHES}];
uniform int count;
uniform float cloth;
${NOISE}
void main() {
  float coarse = bloodNoise(vPlace * 48.0) - 0.5, fine = bloodNoise(vPlace * 170.0) - 0.5;
  vec3 blood = vec3(0.0);
  float bruise = 0.0;
  for (int i = 0; i < ${BRUSHES}; i++) {
    if (i >= count) break;
    vec3 a = marksFrom[i].xyz, ab = marksTo[i].xyz - a, outward = marksOut[i].xyz;
    float wide = marksFrom[i].w, onTop = marksTo[i].w, amount = marksOut[i].w;
    float t = clamp(dot(vPlace - a, ab) / max(dot(ab, ab), 1e-7), 0.0, 1.0);
    vec3 d = vPlace - (a + ab * t);
    float depth = dot(d, outward);
    if (abs(depth) > 0.04 + wide || dot(vFacing, outward) < -0.15) continue; // that is the other side of him
    d -= outward * depth;
    if (onTop > 1.5) { // a bruise: dark in the middle, with an uneven edge. Only on skin
      bruise = max(bruise, (1.0 - cloth) * amount * (1.0 - smoothstep(0.12, 1.0, length(d) / wide + coarse * 0.55 + fine * 0.2)));
      continue;
    }
    // Cloth pulls blood in, so a mark gets wider there. On skin it stays a thin film.
    float reach = wide * mix(mix(0.55, 1.0, onTop), mix(1.0, 1.45, onTop), cloth);
    float far = length(d) / reach;
    float into = 1.0 - far * (1.0 + coarse * 0.9 + fine * 0.3);
    blood.r = max(blood.r, clamp(into * 1.15, 0.0, 1.0) * amount);
    float top = length(d) / (wide * mix(1.0, 0.62, cloth)) + fine * 0.35;
    blood.g = max(blood.g, onTop * amount * (1.0 - smoothstep(0.55, 1.05, top)));
    blood.b = max(blood.b, step(0.02, into));
  }
  result = vec4(blood, bruise);
}`,
  blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  depthTest: false, depthWrite: false, side: THREE.DoubleSide,
});

/** Takes a little freshness away from the whole picture. */
const dry = new THREE.ShaderMaterial({
  uniforms: { amount: { value: 0 } },
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: 'uniform float amount; void main() { gl_FragColor = vec4(0.0, 0.0, amount, 0.0); }',
  blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  depthTest: false, depthWrite: false,
});

const camera = new THREE.Camera();
const paintScene = new THREE.Scene();
const dryScene = new THREE.Scene();
dryScene.add(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), dry));
dryScene.children[0].frustumCulled = false;
const spare = [];             // pictures of people who are gone, used again for the next one

/** Where in the picture each body part is: for every bone, the box around everything that moves with it. */
function whereIsWhat(mesh) {
  const { uv, skinIndex, skinWeight } = mesh.geometry.attributes;
  const boxes = {};
  const names = mesh.skeleton.bones.map((bone) => bone.name.replace(/_twist/, '').replace(/^(index|middle|ring|pinky|thumb)_0\d/, 'hand').replace('ball', 'foot').replace(/^clavicle_[lr]/, 'spine_03'));
  const count = mesh.userData.room?.used ?? uv.count;
  for (let i = 0; i < count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    for (let k = 0; k < 4; k++) {
      if (skinWeight.getComponent(i, k) < 0.12) continue;
      const box = (boxes[names[skinIndex.getComponent(i, k)]] ??= [1, 1, 0, 0]);
      if (u < box[0]) box[0] = u;
      if (v < box[1]) box[1] = v;
      if (u > box[2]) box[2] = u;
      if (v > box[3]) box[3] = v;
    }
  }
  if (boxes.spine_01) { // belly and hips belong together
    const hips = (boxes.pelvis ??= [...boxes.spine_01]);
    for (const one of [boxes.spine_01]) { hips[0] = Math.min(hips[0], one[0]); hips[1] = Math.min(hips[1], one[1]); hips[2] = Math.max(hips[2], one[2]); hips[3] = Math.max(hips[3], one[3]); }
  }
  return boxes;
}

function gapTo(at, { from, to, thick }) {
  const x = to.x - from.x, y = to.y - from.y, z = to.z - from.z;
  const t = THREE.MathUtils.clamp(((at.x - from.x) * x + (at.y - from.y) * y + (at.z - from.z) * z) / Math.max(x * x + y * y + z * z, 1e-7), 0, 1);
  return Math.hypot(at.x - from.x - x * t, at.y - from.y - y * t, at.z - from.z - z * t) - thick;
}

function newPicture() {
  return spare.pop() ?? new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
}

function drawInto(renderer, target, work) {
  const before = renderer.getRenderTarget(), inVR = renderer.xr.enabled, clears = renderer.autoClear;
  renderer.xr.enabled = false;
  renderer.autoClear = false;
  renderer.setRenderTarget(target);
  work();
  renderer.setRenderTarget(before);
  renderer.xr.enabled = inVR;
  renderer.autoClear = clears;
}

// ---------------------------------------------------------------- one person

/**
 * The blood on one person. `layers` are his meshes that can hold blood ({ mesh, cloth }), `parts` his body parts as
 * { bone, from, to, thick } in the rest pose, and `drip(place)` is called when a stream reaches an end and falls off.
 */
export class Soak {
  constructor({ renderer, layers, bones, rest, parts, drip }) {
    Object.assign(this, { renderer, bones, rest, parts, drip });
    this.layers = layers.map(({ mesh, cloth }) => {
      const flat = new THREE.InstancedMesh(mesh.geometry, brush, 3);
      flat.frustumCulled = false;
      flat.morphTargetInfluences = mesh.morphTargetInfluences?.map(() => 0); // the flat drawing has no expressions
      const picture = newPicture();
      picture.scissorTest = false;
      drawInto(renderer, picture, () => { renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false); });
      return { mesh, flat, cloth: cloth ? 1 : 0, picture, texture: { value: picture.texture }, boxes: whereIsWhat(mesh) };
    });
    this.waiting = [];        // marks that still have to be painted
    this.sources = [];        // places where blood keeps soaking in
    this.streams = [];        // blood that is running down
    this.wait = Math.random() * PAINT_EVERY;
    this.drying = 0;
    this.bloody = 0;          // how much blood is on him, roughly
  }

  /** Takes a place in the room to the rest pose of the bone it belongs to. */
  toRest(boneName, target = m1) {
    return target.copy(this.bones[boneName].matrixWorld).invert().premultiply(this.rest[boneName]);
  }

  /** The part of the body nearest to a place in the rest pose, and which way is out. */
  nearest(at, boneName = null) {
    let best = null;
    for (const part of this.parts) {
      if (part.gone || (boneName && part.bone !== boneName)) continue;
      v1.subVectors(part.to, part.from);
      const t = THREE.MathUtils.clamp(v2.subVectors(at, part.from).dot(v1) / Math.max(v1.lengthSq(), 1e-7), 0, 1);
      const gap = v2.copy(part.from).addScaledVector(v1, t).distanceTo(at) - part.thick;
      if (!best || gap < best.gap) best = { part, t, gap, axis: (best?.axis ?? new THREE.Vector3()).copy(v2) };
    }
    return best;
  }

  /** Paints a mark. Everything is in the rest pose. `onTop` is 0 for blood that soaked in and 1 for thick blood on the surface. */
  mark(from, to, outward, wide, onTop, amount = 1) {
    // which body parts it touches, so only that piece of the picture has to be painted
    const touches = [];
    let main = null, closest = Infinity;
    middle.addVectors(from, to).multiplyScalar(0.5);
    const reach = wide * 1.5 + from.distanceTo(to) * 0.5 + 0.02;
    for (const part of this.parts) {
      const gap = gapTo(middle, part);
      if (gap < reach) touches.push(part.bone);
      if (gap < closest) { closest = gap; main = part.bone; }
    }
    this.waiting.push({ from: from.clone(), to: to.clone(), outward: outward.clone(), wide, onTop, amount, touches, main });
    if (this.waiting.length > 160) this.waiting.splice(0, 40);
    this.bloody = Math.min(this.bloody + wide * amount * 4, 3);
  }

  /** A drop from the air lands on him. `at` is a place in the room, `speed` how it was flying. */
  land(boneName, at, speed, size) {
    const matrix = this.toRest(boneName, new THREE.Matrix4());
    const place = at.clone().applyMatrix4(matrix);
    const near = this.nearest(place, boneName) ?? this.nearest(place);
    if (!near) return;
    const outward = v3.subVectors(place, near.axis);
    if (outward.lengthSq() < 1e-8) outward.set(0, 0, 1);
    outward.normalize();
    // a fast drop leaves a line in the direction it flew
    const way = v4.copy(speed).transformDirection(matrix);
    way.addScaledVector(outward, -way.dot(outward)).multiplyScalar(size * Math.min(speed.length() * 0.9, 5));
    this.mark(place, v1.copy(place).add(way), outward, size * random(1.1, 2.1), 1, random(0.75, 1));
    if (size > 0.0042 && Math.random() < 0.3) this.stream(place, outward, size * 0.55, random(0.02, 0.12));
  }

  /** Blood soaks in around a wound, wider and wider. `reach` is how far it gets, `quick` how fast. */
  soakFrom(boneName, from, to, outward, reach, quick) {
    this.sources.push({ bone: boneName, from: from.clone(), to: to.clone(), outward: outward.clone(), reach, quick, age: 0, painted: 0 });
    if (this.sources.length > 14) this.sources.shift();
  }

  /** Blood starts to run down from a place in the rest pose, for `far` metres. */
  stream(at, outward, wide, far) {
    if (this.streams.length > 26) this.streams.shift();
    this.streams.push({ at: at.clone(), last: at.clone(), outward: outward.clone(), wide, left: far, speed: random(0.05, 0.13), wander: random(0, 100), still: 0 });
  }

  /** Runs everything on. Call it every frame, before the scene is drawn. */
  update(seconds) {
    for (const one of this.sources) one.age += seconds;
    for (const one of this.streams) this.flow(one, seconds);
    this.streams = this.streams.filter((one) => one.left > 0 || one.last.distanceToSquared(one.at) > 1e-8);
    this.drying += seconds;
    this.wait -= seconds;
    if (this.wait > 0) return;
    this.wait = PAINT_EVERY;

    for (const one of this.sources) {
      const reach = one.reach * (1 - Math.exp(-one.age * one.quick));
      if (reach < one.painted + 0.0012) continue;
      one.painted = reach;
      // it sinks down through the cloth faster than it goes sideways
      const down = v4.set(0, -1, 0).transformDirection(this.toRest(one.bone));
      down.addScaledVector(one.outward, -down.dot(one.outward));
      this.mark(one.from, v1.copy(one.from).lerp(one.to, 0.5).addScaledVector(down, reach * 1.5), one.outward, reach * 0.85, 0, 0.92);
      this.mark(one.from, one.to, one.outward, reach, 0, 1);
    }
    for (const one of this.streams) {
      if (one.last.distanceToSquared(one.at) < 0.000004) continue;
      this.mark(one.last, one.at, one.outward, one.wide, 1, 1);
      one.last.copy(one.at);
      if (one.left <= 0) one.last.copy(one.at);
    }
    this.sources = this.sources.filter((one) => one.age < 30);
    this.paint();
  }

  /** Moves the front of a stream: down, over the curve of his body, and never quite straight. */
  flow(one, seconds) {
    if (one.left <= 0) return;
    const near = this.nearest(one.at);
    if (!near) return void (one.left = 0);
    const { part } = near;
    const down = v3.set(0, -1, 0).transformDirection(this.toRest(part.bone));
    one.outward.subVectors(one.at, near.axis).normalize();
    const facesDown = down.dot(one.outward);
    down.addScaledVector(one.outward, -facesDown);
    const steep = down.length();
    if (facesDown > 0.93 || (near.t > 0.97 && /hand|foot/.test(part.bone))) { // it hangs under him, or it is at his fingertips
      one.still += seconds;
      if (one.still > 0.12) {
        one.still = 0;
        one.left -= 0.05;
        this.drip?.(v1.copy(one.at).applyMatrix4(m1.copy(this.toRest(part.bone)).invert()));
      }
      return;
    }
    if (steep < 0.12) return void (one.left -= seconds * 0.05); // nearly flat: it stays where it is
    down.normalize();
    v4.crossVectors(one.outward, down);
    const path = one.wander + one.left * 38;
    down.addScaledVector(v4, Math.sin(path) * 0.32 + Math.sin(path * 2.7) * 0.22);
    const step = one.speed * steep * seconds * (0.55 + 0.45 * Math.sin(path * 1.3));
    one.at.addScaledVector(down, step);
    // stay on the surface
    const again = this.nearest(one.at, part.bone);
    one.outward.subVectors(one.at, again.axis).normalize();
    one.at.copy(again.axis).addScaledVector(one.outward, part.thick);
    one.left -= step;
  }

  paint() {
    const { renderer, waiting } = this;
    const dries = Math.floor(this.drying / DRIES_IN * 255);
    if (dries >= 2) {
      this.drying = 0;
      dry.uniforms.amount.value = dries / 255;
      for (const { picture } of this.layers) {
        picture.scissorTest = false;
        drawInto(renderer, picture, () => renderer.render(dryScene, camera));
      }
    }
    if (!waiting.length) return;
    // marks on the same body part go together
    const { main } = waiting[0];
    const some = [];
    for (let i = 0; i < waiting.length && some.length < BRUSHES;) {
      if (waiting[i].main === main) some.push(...waiting.splice(i, 1));
      else i += 1;
    }
    const { uniforms } = brush;
    const touches = new Set();
    some.forEach((one, i) => {
      const { from, to, outward, wide, onTop, amount } = one;
      uniforms.marksFrom.value[i].set(from.x, from.y, from.z, wide);
      uniforms.marksTo.value[i].set(to.x, to.y, to.z, onTop);
      uniforms.marksOut.value[i].set(outward.x, outward.y, outward.z, amount);
      for (const bone of one.touches) touches.add(bone);
    });
    uniforms.count.value = some.length;
    for (const { flat, cloth, picture, boxes } of this.layers) {
      let [x0, y0, x1, y1] = [1, 1, 0, 0];
      for (const bone of touches) {
        const box = boxes[bone];
        if (!box) continue;
        x0 = Math.min(x0, box[0]); y0 = Math.min(y0, box[1]); x1 = Math.max(x1, box[2]); y1 = Math.max(y1, box[3]);
      }
      if (x1 <= x0) continue; // this part has no skin, or no clothes
      picture.scissorTest = true;
      picture.scissor.set(Math.max(Math.floor(x0 * SIZE) - 3, 0), Math.max(Math.floor(y0 * SIZE) - 3, 0), Math.ceil((x1 - x0) * SIZE) + 6, Math.ceil((y1 - y0) * SIZE) + 6);
      drawInto(renderer, picture, () => {
        uniforms.cloth.value = cloth;
        brush.uniformsNeedUpdate = true;
        paintScene.add(flat);
        renderer.render(paintScene, camera);
        paintScene.remove(flat);
      });
    }
    if (waiting.length) this.wait = 0.012; // a lot happened at once: go on in the next frame
  }

  /** He was cut: his meshes got new shapes. */
  reshape() { for (const layer of this.layers) layer.flat.geometry = layer.mesh.geometry; }

  dispose() {
    for (const { flat, picture } of this.layers) {
      flat.dispose();
      if (spare.length < 6) spare.push(picture);
      else picture.dispose();
    }
    this.layers = [];
  }
}
