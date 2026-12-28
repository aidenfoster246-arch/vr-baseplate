import * as THREE from 'three';
import { makeWounds } from './blood.js?v=27';
import { Body } from './body.js?v=27';
import { FROM_BACK, FROM_BELLY, KNEELING, shiftAt, stepAt } from './getup.js?v=27';
import { Chest } from './chest.js?v=27';
import { ORGANS, Spine, makeOrgan } from './innards.js?v=27';
import { cutMesh, getReadyToCut, measureEdge, pieceOf, softCrotch } from './cutting.js?v=27';
import { skinTone } from './avatar.js?v=27';
import { makeGloves } from './guns.js?v=27';
import { Gashes, shareWounds } from './gashes.js?v=27';
import { makePersonLookReal } from './looks.js?v=27';
import { Piece } from './piece.js?v=27';
import { flightHits, frame, reachTo } from './reach.js?v=27';
import { Rope, makeTube } from './rope.js?v=27';
import { Soak } from './soak.js?v=27';
import { makeLimbs } from './limbs.js?v=27';
import { Shape } from './shape.js?v=27';
import { ATTACKS, makeBrain } from './minotaur.js?v=27';
import { MOVES, makeBrain as makeBigfoot } from './bigfoot.js?v=27';
import { Skewer, TABLE, aroundTable, edgeFirst, keepOffTable } from './weapons.js?v=27';

// One enemy: how he moves, fights, gets hurt, loses body parts and dies. Everything is in metres, seconds and health points.
// The sizes and speeds are for a man of 1.86 m, and change with each one's own height and speed.
const NORMAL_HEIGHT = 1.86;
const PUNCH_DAMAGE = 10;
const WALK_SPEED = 1.55;        // these two match how fast his feet move in the animations
const RUN_SPEED = 2.75;
const CRAWL_SPEED = 0.5;
const RUN_FROM = 3.5;           // he runs when you are further away than this
const PUNCH_FROM = 1.05;        // and punches when you are this close
const TOO_CLOSE = 0.55;         // you can't walk through him
const SINKS_FOR = 2.5;          // seconds it takes a body to sink into the floor
const SLOWEST_PUNCH = 1.4;
const FIST_SIZE = 0.045;
const SLOWEST_CUT = 1.3;        // how fast a blade must move to cut, in metres per second
const SLOWEST_SMASH = 1.6;      // the same for something blunt
const SLIT_AFTER = 0.05;        // how far a blade has to be drawn over his throat to open it. It doesn't have to be fast
const KNEELS_AT = 0.27;         // when he bleeds to death: how far along he sinks to his knees,
const DROPS_AT = 0.60;          // and when he falls over
const FAINTS_AT = 0.13;         // when he has lost so much blood that only this part of his health is left, he can't stand any more
const SLOWEST_STAB = 0.05;      // how fast you have to push a point into him: any push goes in,
const SLOWEST_PRESS = 1.2;      // and something blunt
const YANKS = 3.8;               // metres a second: this fast, Bigfoot's hand yanks an arm off
const SAWS_EVERY = 0.09;        // seconds between two bites of a chainsaw
const EASY_WHEN_DEAD = 0.65;    // a body on the floor is easier to cut up
const BENDS = { arm: [32, 158], leg: [26, 160], spine: [52, 66], neck: [58, 72] }; // how far a joint goes the wrong way before it breaks, and the right way (degrees)
export const EDGE_TURNED = 0.55;       // how straight the edge has to be to the swing (1 is perfect, this is about 57 degrees). If not, it only smacks
const CHOKES_AFTER = 4.5;       // seconds you have to hold his throat before he passes out,
const STRANGLED_AFTER = 8.5;    // and before he dies
const THROWN_AT = 1.3;          // let go of him while he moves faster than this, and he is thrown

/*
 * The parts that can come off.
 * tough: how much cutting it takes (one hard swing of the sword is about 1)
 * pull:  how many seconds of pulling as hard as you can it takes to rip it off
 * bleed: how much of his health he loses every second without it
 * hurts: how much health it costs at once
 */
const PARTS = {
  finger: { tough: 0.12, pull: 0.7, bleed: 0.004, hurts: 5, bone: 'Finger', stub: 'Finger' },
  hand: { tough: 0.45, pull: 1.6, bleed: 0.024, hurts: 14, bone: 'Two', stub: 'Two' },
  lowerarm: { tough: 0.6, pull: 1.8, bleed: 0.034, hurts: 20, bone: 'Two', stub: 'One' },
  upperarm: { tough: 0.85, pull: 2.1, bleed: 0.055, hurts: 26, bone: 'One', stub: 'One' },
  foot: { tough: 0.5, pull: 1.6, bleed: 0.024, hurts: 14, bone: 'Two', stub: 'Two' },
  calf: { tough: 0.8, pull: 2.0, bleed: 0.05, hurts: 22, bone: 'Two', stub: 'One' },
  thigh: { tough: 0.95, pull: 2.6, bleed: 0.085, hurts: 30, bone: 'One', stub: 'One' },
  skull: { tough: 0.85, pull: 99, bleed: 1, hurts: 999, bone: 'SkullIn', stub: 'Skull' },   // the top of his head
  waist: { tough: 1.3, pull: 2.4, bleed: 1, hurts: 999, bone: 'Torso', stub: 'Torso' },        // right through the middle
  neck: { tough: 0.62, pull: 1.9, bleed: 1, hurts: 999, bone: 'Neck', stub: 'Neck' },
};
const FINGERS = ['index', 'middle', 'ring', 'pinky', 'thumb'];
const THUMB_FIRST = ['thumb', 'index', 'middle', 'ring', 'pinky'];   // how the headset counts them
const kindOf = (bone) => (/^(index|middle|ring|pinky|thumb)/.test(bone) ? 'finger' : /^(neck|head)/.test(bone) ? 'neck' : bone.replace(/_[lr]$/, ''));

// Where he can be hit: from one joint to another, how thick he is there, and how much a hit there counts.
// What sticks out comes first, so a swing meets an arm before the chest behind it.
const BODY_PARTS = [
  ['hand_l', 'middle_01_l', 0.05, 0.3], ['hand_r', 'middle_01_r', 0.05, 0.3],
  ['lowerarm_l', 'hand_l', 0.045, 0.45], ['lowerarm_r', 'hand_r', 0.045, 0.45], ['upperarm_l', 'lowerarm_l', 0.06, 0.55], ['upperarm_r', 'lowerarm_r', 0.06, 0.55],
  ['foot_l', 'ball_l', 0.045, 0.3], ['foot_r', 'ball_r', 0.045, 0.3],
  ['calf_l', 'foot_l', 0.06, 0.5], ['calf_r', 'foot_r', 0.06, 0.5], ['thigh_l', 'calf_l', 0.09, 0.65], ['thigh_r', 'calf_r', 0.09, 0.65],
  ['neck_01', 'head', 0.07, 2.0], ['head', 'head', 0.105, 2.2], ['spine_03', 'neck_01', 0.165, 1], ['spine_02', 'spine_03', 0.16, 1], ['pelvis', 'spine_02', 0.155, 1],
];
// what each part weighs in kilograms when something runs into it
const HEAVY = { hand: 0.3, lowerarm: 0.7, upperarm: 1.8, foot: 1.5, calf: 4, thigh: 12, neck_01: 9, head: 7 };
const NECK_FIRST = [BODY_PARTS.find(([name]) => name === 'neck_01'), ...BODY_PARTS.filter(([name]) => /_[lr]$/.test(name))]; // a swing at his neck
const STRAIGHT_AT = [...BODY_PARTS].reverse();   // a punch or a stab goes past his arms to his head and body
// Where you can push something into him: everywhere, so also his shoulders, his behind and his jaw.
const STAB_PARTS = [...BODY_PARTS, ['clavicle_l', 'upperarm_l', 0.075, 0.9], ['clavicle_r', 'upperarm_r', 0.075, 0.9], ['pelvis', 'thigh_l', 0.115, 0.9], ['pelvis', 'thigh_r', 0.115, 0.9], ['thigh_l', 'calf_l', 0.10, 0.8], ['thigh_r', 'calf_r', 0.10, 0.8]];
const FINGER_PARTS = ['l', 'r'].flatMap((s) => FINGERS.map((f) => [`${f}_01_${s}`, `${f}_03_${s}`, 0.012, 0.3]));
/*
 * His punches. from: when the fist starts to fly      hit: when it lands      to: until when it can still land (all in seconds)
 * zones: where he aims, on you                        power: how hard it is   range: how close he has to be
 */
const PUNCHES = {
  Jab: { side: 'l', from: 0.14, hit: 0.27, to: 0.36, zones: ['head', 'chin', 'head'], power: 0.8, range: 1.06 },
  Cross: { side: 'r', from: 0.30, hit: 0.44, to: 0.54, zones: ['head', 'chin', 'jawL'], power: 1.35, range: 1.08 },
  HookL: { side: 'l', from: 0.20, hit: 0.40, to: 0.50, zones: ['jawR', 'head'], power: 1.25, range: 0.92 },
  HookR: { side: 'r', from: 0.26, hit: 0.48, to: 0.58, zones: ['jawL', 'head'], power: 1.5, range: 0.95 },
  UpperL: { side: 'l', from: 0.24, hit: 0.43, to: 0.53, zones: ['chin', 'chest'], power: 1.2, range: 0.88 },
  UpperR: { side: 'r', from: 0.28, hit: 0.49, to: 0.59, zones: ['chin'], power: 1.6, range: 0.88 },
  BodyL: { side: 'l', from: 0.17, hit: 0.31, to: 0.40, zones: ['belly', 'chest', 'ribsR'], power: 0.75, range: 1.08 },
  BodyR: { side: 'r', from: 0.29, hit: 0.44, to: 0.54, zones: ['belly', 'chest', 'ribsL'], power: 1.15, range: 1.08 },
  RibsL: { side: 'l', from: 0.22, hit: 0.42, to: 0.52, zones: ['ribsR', 'belly'], power: 1.05, range: 0.92 },
  OverR: { side: 'r', from: 0.30, hit: 0.52, to: 0.62, zones: ['head', 'jawL'], power: 1.6, range: 1.02 },
};
// Punches he throws in a row. Quick men jab more, strong men swing more.
const COMBOS = [
  { quick: 2, list: ['Jab'] }, { quick: 2, list: ['Jab', 'Jab'] }, { quick: 1.5, list: ['Jab', 'Cross'] }, { quick: 1.4, list: ['Jab', 'Jab', 'Cross'] },
  { quick: 1.2, list: ['Jab', 'BodyR', 'HookL'] }, { quick: 1.1, list: ['BodyL', 'Cross'] }, { quick: 1, list: ['BodyL', 'UpperR'] }, { quick: 1, list: ['Cross', 'HookL', 'Cross'] },
  { quick: 1, list: ['UpperL', 'Cross'] }, { quick: 1, list: ['RibsL', 'HookL'] }, { quick: 0.9, list: ['Jab', 'UpperR', 'HookL'] }, { quick: 0.7, list: ['HookL', 'HookR'] },
  { quick: 0.7, list: ['Jab', 'OverR'] }, { quick: 0.5, list: ['OverR'] }, { quick: 0.6, list: ['HookR'] }, { quick: 0.6, list: ['BodyR', 'OverR'] }, { quick: 0.8, list: ['RibsL', 'UpperR'] },
];
const BLADE_STAYS = 0.17;       // how far you have to pull a blade sideways before it tears out of him

const UP = new THREE.Vector3(0, 1, 0);
const random = (a, b) => a + Math.random() * (b - a);
const turnTowards = (from, to, most) => {
  const gap = THREE.MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
  return from + THREE.MathUtils.clamp(gap, -most, most);
};
const floorAt = (at) => (Math.abs(at.x - TABLE.x) < TABLE.width / 2 && Math.abs(at.z - TABLE.z) < TABLE.depth / 2 && at.y > TABLE.height - 0.12 ? TABLE.height : 0);

/**
 * `person` is one of the PEOPLE, `gltf` his loaded model, `gore` the loaded models of raw flesh and bone,
 * `you` is your own body, so he knows where to punch, and `hitPlayer(damage, zone, from)` is called when a punch lands.
 */
export function makeEnemy({ person, gltf, gore, scene, renderer, blood: allBlood, floorSize, you = null, hitPlayer, size = person.height / NORMAL_HEIGHT, player = false, manner = 'fight', sound = null, effects = null }) {
  const walkSpeed = WALK_SPEED * size * person.speed;
  const runSpeed = RUN_SPEED * size * person.speed;
  const punchFrom = PUNCH_FROM * size;
  const body = new THREE.Group();
  const wounds = makeWounds();
  const shadow = makeShadow(size);
  scene.add(body, shadow);

  const bones = {};
  const rest = {};            // each bone's place in the rest pose
  const restInverse = {};
  const meshes = [];
  const faces = [];           // the parts of him that can blink and show pain
  const actions = {};
  const { scene: model, animations } = gltf;
  const mixer = new THREE.AnimationMixer(model);
  let skeleton = null;
  let playing = null;

  let state = 'waiting';      // waiting, hunting, punching, hurt, down, rising, crawling, dying or dead
  let clock = 0;              // seconds in this state
  let breather = 0;           // seconds until he may punch again
  let health = person.health;
  let punch = null;
  let landed = false;
  let combo = [];             // the punches that still come
  let lastCombo = null;
  let zone = 'head';          // where this punch goes
  let lands = 0;              // how much his arm is steered to that place, from 0 to 1
  const goal = new THREE.Vector3();
  const fistAt = {};          // where each punch would land by itself
  let yaw = 0;
  let pace = 0;
  let aim = 0;
  let pooled = false;
  let sinking = 0;
  let keptAt = -9;            // when somebody last held him, or a part of him. A body you carry around doesn't sink
  let stays = 0;              // how long he stays down
  let lying = 0;              // how long he has been lying still
  let riseTime = 3;           // how long it takes him to stand up again
  let steps = FROM_BELLY;     // the way he gets up
  let tries = false;          // he will try to get up too early, and drop back
  let trying = 9;             // seconds since he tried
  let risen = 0;              // how far he has moved while he got up
  const going = new THREE.Vector3(), wasAt = new THREE.Vector3(); // how fast his whole body flies through the air
  let pain = 0, blink = 0, nextBlink = 2;
  const push = new THREE.Vector3();

  // Physics: used while you hold him, when he is hit, when he falls, and when he is dead.
  let flesh = null;
  let loose = 0;              // 0: only the animation moves him, 1: only the physics
  let moving = false;
  let reacting = 0;           // seconds he still shakes from a hit
  let asleep = false;         // a dead body that lies still
  let crawl = 0;
  const before = {};
  const holds = [];

  // What he has lost
  const gone = new Set();     // bones that are not on him any more
  const ends = {};            // for a bone that was cut through: where it ends now, seen from that bone
  const wear = {};            // how far each part has been cut or pulled loose
  const stumps = [];          // where he bleeds from
  const caps = [];            // the raw flesh and the bones on him: { model, bone }
  const loose_ = [];          // everything of his that somebody holds, but isn't on him any more
  const pieces = [];
  const blades = [];          // weapons that are stuck in him
  const dragged = { at: new THREE.Vector3(), ready: false };
  let losing = 0;             // the part of his health he loses every second
  let lived = 0;              // seconds
  let stiff = 0;              // seconds his body still stands without a head
  let halved = false, topless = false; // cut through the middle, and the top of his head is off
  let guts = null;
  let lifting = 0;            // how much somebody carries him, from 0 to 1
  const broken = {};          // his broken bones: arm_l, arm_r, leg_l, leg_r, spine, neck
  const strain = {};          // how close they are to breaking
  let sawed = -9;
  const through = { at: -9, parts: 0 }; // how many parts this swing has gone through
  let atHisNeck = false;      // this swing goes for his neck
  const cutAt = {};           // when a swing last went through each part of him, so one swing cuts everything only once
  const dying = { time: 0, lasts: 10, start: 0, throat: false, spot: null, hands: 0, jets: [{}, {}, {}], cough: 0, kick: 0, stain: 0, fell: false };
  const clutch = { spot: null, side: 'l', until: 0, amount: 0 }; // a wound he presses his hand on
  const steps_ = { l: { x: 0, z: 0, wet: 0 }, r: { x: 0, z: 0, wet: 0 } };   // his footprints
  let paleness = 0;
  let pulled = 0, touches = 0; // how far a blade was drawn over his throat, and for how many moments
  const neckWas = new THREE.Vector3(), neckSpeed = new THREE.Vector3();

  /*
   * Playing together. One headset moves him. In the others he is a puppet, that only follows. Everybody can hit him, and what
   * somebody does to him is told to all of them, so he looks the same everywhere. `player` means he is not an enemy, but how you
   * see another player. (All of this is sent by online.js.)
   */
  let puppet = false;
  let share = null;           // share(what, args): tells the others
  let quiet = 0;              // more than 0: this is part of something that is told already
  let owed = 0;               // the health he lost here, that his own headset doesn't know about yet
  let pending = null;         // what happens to the body of a player when this kills him: { at, throat, run }
  const seen = { fresh: false, state: 'waiting', action: '', at: new THREE.Vector3(), yaw: 0, health: 1, pain: 0, joints: new Float32Array(72), count: 0, head: new THREE.Quaternion(), hands: { l: { on: false, at: new THREE.Vector3(), turn: new THREE.Quaternion(), curl: 0, fingers: [0, 0, 0, 0, 0] }, r: { on: false, at: new THREE.Vector3(), turn: new THREE.Quaternion(), curl: 0, fingers: [0, 0, 0, 0, 0] } } };
  const tell = (what, ...args) => { if (share && !quiet) share(what, args); };
  const ask = (what, ...args) => tell(`!${what}`, ...args);                          // only his own headset does something with it
  const report = (what, ...args) => { if (share && !puppet) share(what, args); };    // his own headset decided this
  const hush = (work) => { quiet += 1; try { return work(); } finally { quiet -= 1; } };
  const newTag = () => 1 + Math.floor(Math.random() * 2e9);
  // What you hear of him. A big man has a lower voice.
  const noise = (kind, at, loud = 1, pitch = 1) => sound?.play(kind, at, loud, pitch);
  /** Something very heavy hits the floor. */
  const pound = (at, big, much) => { noise('hoof', at, 1.4, 0.85); effects?.dust(at.x, at.z, big); effects?.shake(much, at); };
  let spoke = -9;
  const voice = (kind, loud = 1, pitch = 1) => {
    if (manner === 'dummy') return;
    if (!sound || lived - spoke < (kind === 'death' ? 0.05 : 0.45) || gone.has('neck_01') || ends.neck_01) return;
    spoke = lived;
    noise(person.boss ? { pain: 'beastpain', death: 'beastdeath' }[kind] ?? kind : kind, place('head', new THREE.Vector3()), loud * (person.boss ? 1.3 : 1), pitch * (person.boss ? 1 : 1.12 - (person.height - 1.8) * 0.9));
  };
  let unsteady = 0;           // seconds he is still off his balance. Hit him again now, and he is worse off
  let hurtFor = 0.5;          // how long he is busy with the last hit
  let reeling = 0;            // seconds he stumbles
  let knocked = 0;            // seconds he is still knocked out
  let choking = 0, chokeTo = 0; // how long you have been holding his throat, and how much his hands go there
  let landed_ = true;         // you heard him hit the floor
  let lastWound = { at: -9, spot: null };
  const blood = Object.create(allBlood);
  for (const what of ['spray', 'chunks']) blood[what] = (...args) => { tell(what, ...args); allBlood[what](...args); };

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const toPlayer = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  makePersonLookReal(model, person.grime, person.name === 'Bigfoot');
  body.add(model);
  const tiny = [];             // what you only see from close by
  const layers = [];
  model.traverse((part) => {
    if (part.isMesh && /Teeth|Eyelashes/.test(part.material.name)) tiny.push(part);
    if (part.isBone) bones[part.name] = part;
    if (!part.isMesh) return;
    part.frustumCulled = false;
    const picture = /^(Skin|Clothes)$/.test(part.material.name);
    if (!picture && !/Eyes|Teeth|Eyelashes/.test(part.material.name)) wounds.paintOn(part.material);
    if (!part.isSkinnedMesh) return;
    getReadyToCut(part);
    softCrotch(part);
    meshes.push(part);
    if (picture) layers.push({ mesh: part, cloth: part.material.name === 'Clothes' });
    if (part.morphTargetInfluences?.length > 1) faces.push(part);
    skeleton ??= part.skeleton;
    part.skeleton.bones.forEach((bone, i) => {
      restInverse[bone.name] = part.skeleton.boneInverses[i];
      rest[bone.name] = part.skeleton.boneInverses[i].clone().invert();
    });
  });
  // The blood on him, and the pictures it is painted in
  const homeOf = (name) => new THREE.Vector3().setFromMatrixPosition(rest[name]);
  const soak = new Soak({
    renderer, layers, bones, rest,
    parts: [...BODY_PARTS.map(([first, second, thick]) => ({ bone: first, from: homeOf(first), to: first === second ? homeOf('head').add(person.snout ? new THREE.Vector3(...person.snout) : new THREE.Vector3(0, 0.17 * size, 0.02)) : homeOf(second), thick: thick * size * (first === 'head' ? 1 : person.girth) }))],
    drip: (at) => blood.drop(at, a.set(random(-0.1, 0.1), -0.1, random(-0.1, 0.1)), random(0.0022, 0.0036)),
  });
  layers.forEach(({ mesh, cloth }, i) => wounds.paintOn(mesh.material, soak.layers[i].texture, cloth));
  const limbs = player ? makeLimbs({
    scene, skeleton, noise: (kind, at, loud) => noise(kind, at, loud), tone: skinTone(layers.find(({ cloth }) => !cloth).mesh),
    bleeds: (at, way, much) => (much > 0.5 ? allBlood.spray(at, way, way, much, 'sever') : allBlood.drop(at, a.copy(way).multiplyScalar(random(0.6, 1.6)), random(0.003, 0.006))),
  }) : null;
  limbs?.cover(meshes.filter((mesh) => /^(Skin|Clothes|Shoes)$/.test(mesh.material.name)).map((mesh) => ({ mesh, muscle: mesh.material.name === 'Shoes' ? 'leg' : 'both', only: mesh.material.name === 'Skin' ? null : 'cloth' })));
  const paint = {}; // the same as `soak`, and the others see it too
  for (const what of ['mark', 'stream', 'soakFrom']) paint[what] = (...args) => { tell(`soak_${what}`, ...args); soak[what](...args); };
  const gashes = new Gashes(layers.map((layer) => layer.mesh), skeleton);
  wounds.headFrom(homeOf('head').y - 0.05 * size);
  const headTop = person.snout ? new THREE.Vector3(...person.snout) : new THREE.Vector3(0, 0.17 * size, 0.02);
  const shape_ = new Shape(meshes.filter((mesh) => /^(Skin|Clothes|Armor)$/.test(mesh.material.name)), [...new Map([...STAB_PARTS, ...FINGER_PARTS].map((one) => [`${one[0]}>${one[1]}`, one])).entries()]
    .map(([key, [first, second, thick]]) => ({ key, bone: first, from: homeOf(first), to: first === second ? homeOf('head').add(headTop) : homeOf(second), thick: thick * size * (first === 'head' ? 1 : person.girth) })));
  const backs = {};
  /** From the room to the rest pose of a bone. Worked out once per picture. */
  function toRest(name) {
    const one = (backs[name] ??= { matrix: new THREE.Matrix4(), moment: -1 });
    if (one.moment !== moment) { one.matrix.copy(bones[name].matrixWorld).invert().premultiply(rest[name]); one.moment = moment; }
    return one.matrix;
  }
  const inRest_ = new THREE.Vector3();
  /** How thick he really is at a place in the room, measured from the middle of this part. */
  const skinAt = (first, second, thick, point) => shape_.at(`${first}>${second}`, inRest_.copy(point).applyMatrix4(toRest(first))) ?? thick;

  // Where does each punch land by itself? He steers from there to the place he aims at.
  {
    const look = new THREE.AnimationMixer(model);
    for (const clip of animations) {
      const one = PUNCHES[clip.name];
      if (!one) continue;
      const action = look.clipAction(clip).play();
      look.setTime(one.hit);
      model.updateMatrixWorld(true);
      fistAt[clip.name] = new THREE.Vector3().setFromMatrixPosition(bones[`middle_01_${one.side}`].matrixWorld);
      action.stop();
    }
    look.uncacheRoot(model);
  }
  for (const clip of animations) actions[clip.name] = mixer.clipAction(clip);
  for (const name of [...Object.keys(PUNCHES), ...Object.keys(ATTACKS), ...Object.keys(MOVES), 'Flinch', 'Stagger', 'Roar', 'Lift', 'Throw', 'Down']) {
    if (!actions[name]) continue;
    actions[name].setLoop(THREE.LoopOnce);
    actions[name].clampWhenFinished = true;
  }
  flesh = new Body(bones, rest, size);
  const moved = Object.values(bones);                       // the animation's own pose, without what the physics did to it
  const clean = moved.map((bone) => ({ turn: bone.quaternion.clone(), at: bone.position.clone() }));

  function play(name, fade = 0.18, speed = 1) {
    const action = actions[name];
    if (!action) return;
    action.timeScale = speed;
    if (playing === action && action.loop !== THREE.LoopOnce) return;
    action.reset().setEffectiveWeight(1).play();
    if (playing && playing !== action) action.crossFadeFrom(playing, fade, false);
    playing = action;
  }

  function enter(next) {
    state = next;
    clock = 0;
  }

  const has = (bone) => !gone.has(bone) && !ends[bone];
  /** A boss doesn't die from one good stab, until he is nearly finished. */
  const mortal = () => !person.boss || health < person.health * 0.28;
  let freeWay = true;
  const brain = person.boss && !player ? (person.name === 'Bigfoot' ? makeBigfoot : makeBrain)({
    person, body, bones, rest, restInverse, actions, play, enter, noise,
    place: (name, target) => place(name, target),
    get yaw() { return yaw; }, set yaw(to) { yaw = to; },
    get state() { return state; }, get clock() { return clock; }, get health() { return health; },
    face(much) { pain = Math.max(pain, much); },
    broken: (s) => !canPunch(s),
    atEdge: () => Math.max(Math.abs(body.position.x), Math.abs(body.position.z)) > floorSize / 2 - 1.2,
    horn: (target) => target.set(0, 0.02 * size, 0.33 * size).applyMatrix4(matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head).setPosition(0, 0, 0)).add(place('head', c)),
    glow(much) { body.traverse((part) => { if (part.material?.name === 'Eyes') { part.material.emissive.setRGB(0.9 * much, 0.16 * much, 0.02 * much); part.material.emissiveMap = part.material.map; part.material.needsUpdate = true; } }); },
    /** A sound that other players hear too. */
    say(kind, at, loud = 1, pitch = 1) { noise(kind, at, loud, pitch); tell('noise', kind, at.clone(), loud, pitch); },
    pound(at, big, much) { pound(at, big, much); tell('pound', at.clone(), big, much); },
    drop: (at, speed) => effects?.drop(at, speed),
    dust: (x, z, big) => effects?.dust(x, z, big),
    shake: (much) => effects?.shake(much, body.position),
    clash: (at, hard, guard, speed) => effects?.clash(at, hard, guard, speed),
    // for Bigfoot: the rock in his hand, throwing it, and whom he picks up
    rock: (at) => effects?.holdRock?.(enemy, at),
    hurl(from, speed) { effects?.throwRock?.(from, speed); tell('hurl', from, speed); },
    canGrab: () => !!you?.carry,
    /** Whether nothing stands between him and you. */
    get free() { return freeWay; },
    alive: (target) => target.alive?.() ?? true,
  }) : null;
  const canStand = () => !halved && !broken.spine && ['l', 'r'].every((s) => has(`thigh_${s}`) && has(`calf_${s}`) && !broken[`leg_${s}`]);
  const canPunch = (s) => !broken[`arm_${s}`] && has(`upperarm_${s}`) && has(`lowerarm_${s}`) && has(`hand_${s}`);
  const isUp = () => state === 'waiting' || state === 'hunting' || state === 'punching' || state === 'hurt';

  /** Puts him down at a distance from you, in a direction (0 is towards +Z). He waits until `update` says he may fight. */
  function appear(playerAt, angle, distance) {
    if (state === 'dying') return void die();
    const limit = floorSize / 2 - 1;
    body.position.set(
      THREE.MathUtils.clamp(playerAt.x + Math.sin(angle) * distance, -limit, limit), 0,
      THREE.MathUtils.clamp(playerAt.z + Math.cos(angle) * distance, -limit, limit));
    yaw = Math.atan2(playerAt.x - body.position.x, playerAt.z - body.position.z);
    body.rotation.y = yaw;
    breather = 0.4;
    combo = [];
    for (const one of [...blades]) one.free();
    pulled = 0;
    moving = false;
    loose = reacting = pace = 0;
    reeling = knocked = unsteady = choking = 0;
    landed_ = true;
    brain?.calm();
    push.set(0, 0, 0);
    play('Idle', 0);
    enter('waiting');
    if (!canStand()) fall();
  }

  /** How strong he still is. Without blood he gets slow. */
  const vigor = () => THREE.MathUtils.lerp(0.5, 1, THREE.MathUtils.smoothstep(health / person.health, 0.1, 0.45));

  const place = (name, target) => target.setFromMatrixPosition(bones[name].matrixWorld);

  // ---- people who don't fight: a friend strolls around and runs away when you hurt him, a dummy only stands there
  const calm = manner !== 'fight', still_ = manner === 'dummy';
  let scared = 0, rests = random(0.5, 2), relaxed = 1, stuckFor = 0;
  const goTo = new THREE.Vector3();
  /** How fast a friend walks now. Also turns him. */
  function stroll(seconds, headAt, distance, facing, limps) {
    scared -= seconds;
    const limit = floorSize / 2 - 2;
    let to = null, wanted = 0;
    if (holds.length) { if (!dragWalk()) play('Idle', 0.25, 1.15); return 0; }
    if (scared > 0) { // away from you
      const away = facing + Math.PI, edge = Math.max(Math.abs(body.position.x), Math.abs(body.position.z)) > limit - 3;
      to = edge ? Math.atan2(-body.position.x, -body.position.z) + (distance < 5 ? 1.0 : 0) : away + Math.sin(lived * 0.9) * 0.35;
      wanted = distance > 14 ? 0 : limps ? walkSpeed * 0.6 : runSpeed * 0.92;
      if (distance > 14) { to = facing; scared = Math.min(scared, 1.5); }
    } else if (rests > 0) {
      rests -= seconds;
      if (distance < 3.6 && Math.abs(turnTowards(yaw, facing, 9) - yaw) > 0.9) to = facing;                 // he turns to you when you come near
      if (rests <= 0) {
        const far = random(2, 6), way = Math.random() * 6.28;
        goTo.set(THREE.MathUtils.clamp(body.position.x + Math.sin(way) * far, -limit, limit), 0, THREE.MathUtils.clamp(body.position.z + Math.cos(way) * far, -limit, limit));
        if (Math.hypot(goTo.x - headAt.x, goTo.z - headAt.z) > 9) goTo.lerp(d.copy(headAt).setY(0), 0.6);      // he stays around
        stuckFor = 0;
      }
    } else {
      const next = aroundTable(body.position, goTo, d), left = Math.hypot(goTo.x - body.position.x, goTo.z - body.position.z);
      to = Math.atan2(next.x - body.position.x, next.z - body.position.z);
      stuckFor += seconds;
      wanted = walkSpeed * (limps ? 0.5 : 0.72);
      if (left < 0.4 || stuckFor > 14 || (distance < 0.9 && Math.abs(turnTowards(yaw, facing, 9) - yaw) < 0.7)) { rests = random(1, 5); wanted = 0; }
    }
    if (to !== null) yaw = turnTowards(yaw, to, seconds * (scared > 0 ? 7 : 2.4));
    if (wanted > walkSpeed) play('Run', 0.25, person.speed * (pace / runSpeed * 0.4 + 0.6));
    else if (wanted > 0) play('Walk', 0.3, person.speed * (limps ? 0.6 : 0.78));
    else play('Idle', 0.3, 0.5);
    return wanted * vigor();
  }
  /** He stands and walks relaxed: straight up, with his arms hanging down. The clips are made for a fighter. */
  const loosely = new THREE.Quaternion(), upright = new THREE.Quaternion(), swing_ = new THREE.Quaternion();
  function relax(seconds) {
    relaxed = THREE.MathUtils.damp(relaxed, scared > 0 && pace > walkSpeed * 1.2 ? 0 : 1, 6, seconds);
    if (relaxed < 0.01) return;
    if (!flatHand.l) readHands();
    const walks = Math.min(Math.abs(pace) / walkSpeed / 0.7, 1);
    upright.setFromAxisAngle(UP, yaw);
    const set = (name, way, much) => {
      const bone = bones[name];
      q2.setFromRotationMatrix(matrix.extractRotation(bone.parent.matrixWorld)).invert().multiply(way).multiply(q.setFromRotationMatrix(rest[name]));
      bone.quaternion.slerp(q2, much * relaxed);
      bone.updateMatrixWorld(true);
    };
    const breath = still_ ? 0 : Math.sin(lived * 1.7) * 0.012;
    if (walks < 1) { // standing: his hips and legs as in the rest pose
      const still = 1 - walks;
      bones.pelvis.position.lerp(standsAt ??= clean[moved.indexOf(bones.pelvis)] ? new THREE.Vector3().setFromMatrixPosition(matrix.copy(rest[bones.pelvis.parent.name] ?? new THREE.Matrix4()).invert().multiply(rest.pelvis)) : bones.pelvis.position.clone(), still * relaxed);
      bones.pelvis.updateMatrixWorld(true);
      set('pelvis', upright, still);
      for (const s of ['l', 'r']) for (const name of ['thigh', 'calf', 'foot', 'ball']) if (has(`${name}_${s}`)) set(`${name}_${s}`, upright, still);
    } else set('pelvis', upright, 0.6);
    // a bit of the turn of his hips goes on into his chest
    const turnWith = walks ? THREE.MathUtils.clamp((place('foot_r', a).sub(place('foot_l', b)).dot(c.set(Math.sin(yaw), 0, Math.cos(yaw)))) / (0.6 * size), -1, 1) * walks : 0;
    for (const [name, much] of [['spine_01', 0.3], ['spine_02', 0.6], ['spine_03', 1]]) set(name, loosely.copy(upright).multiply(swing_.setFromEuler(euler_.set(breath * much, -0.09 * turnWith * much, 0))), 0.9);
    set('neck_01', upright, 0.9);
    for (const s of ['l', 'r']) {
      if (!canPunch(s) && !has(`upperarm_${s}`)) continue;
      const side = s === 'l' ? 1 : -1, forward = -0.42 * turnWith * -side;
      set(`clavicle_${s}`, loosely.copy(upright), 0.9);
      set(`upperarm_${s}`, loosely.copy(upright).multiply(swing_.setFromEuler(euler_.set(-forward * 0.8 + 0.06, 0, -side * (0.56 - breath)))), 1);
      if (bones[`upperarm_twist_${s}`]) set(`upperarm_twist_${s}`, loosely, 1);
      if (!has(`lowerarm_${s}`)) continue;
      set(`lowerarm_${s}`, loosely.copy(upright).multiply(swing_.setFromEuler(euler_.set(0.60 - Math.max(forward, 0) * 0.9 - forward * 0.6 - 0.12 * walks, -side * 0.22, -side * 0.55))), 1);
      if (bones[`lowerarm_twist_${s}`]) set(`lowerarm_twist_${s}`, loosely, 1);
      if (!has(`hand_${s}`)) continue;
      set(`hand_${s}`, loosely, 1);
      for (const finger of FINGERS) for (const k of [1, 2, 3]) {
        const name = `${finger}_0${k}_${s}`, { axis, flat, most } = curls[name];
        bones[name].quaternion.slerp(q2.setFromAxisAngle(axis, most * (finger === 'thumb' ? 0.2 : 0.30)).multiply(flat), relaxed);
      }
      bones[`hand_${s}`].updateMatrixWorld(true);
    }
  }
  const euler_ = new THREE.Euler(0, 0, 0, 'XYZ');
  let standsAt = null;

  function think(seconds, headAt) {
    toPlayer.set(headAt.x - body.position.x, 0, headAt.z - body.position.z);
    const distance = toPlayer.length();
    const facing = Math.atan2(toPlayer.x, toPlayer.z);
    const held = holds.length > 0;
    const grabbed = holds.some((hold) => !hold.blade);  // by a hand: then he can't punch
    const limps = !has('foot_l') || !has('foot_r') || lame.l > 0.3 || lame.r > 0.3;
    breather -= seconds;
    let wanted = 0;

    if (brain && isUp()) {
      const next = distance > 2.6 ? aroundTable(body.position, headAt, d, 0.5 * person.girth) : headAt;
      freeWay = next === headAt || Math.hypot(next.x - headAt.x, next.z - headAt.z) < 0.05;
      wanted = you ? brain.think(seconds, distance, freeWay ? facing : Math.atan2(next.x - body.position.x, next.z - body.position.z), you) : 0;
    }
    if (state === 'hunting' && calm) {
      if (still_) play('Idle', 0.3, 0.001);
      else wanted = stroll(seconds, headAt, distance, facing, limps);
    } else if (state === 'hunting' && !brain) {
      const stop = distance <= punchFrom ? headAt : aroundTable(body.position, headAt, d, 0.42 * person.girth);
      yaw = turnTowards(yaw, Math.atan2(stop.x - body.position.x, stop.z - body.position.z), seconds * (holds.length > 1 ? 0.35 : held ? 2 : 6)); // you have him with both hands: he can hardly turn
      const lookingAtYou = Math.abs(turnTowards(yaw, facing, 9) - yaw) < 0.45;
      const hands = ['l', 'r'].filter(canPunch);
      if (!hands.length) wanted = distance < 3 ? -1.1 * size : 0;               // without hands he backs away from you
      else if (distance > RUN_FROM) wanted = limps ? walkSpeed * 0.6 : runSpeed;
      else if (distance > punchFrom) wanted = limps ? walkSpeed * 0.6 : walkSpeed;
      wanted = Math.abs(wanted) > walkSpeed && vigor() < 0.8 ? walkSpeed * vigor() : wanted * vigor();
      if (held) wanted = 0;
      if (hands.length && !grabbed && wanted === 0 && distance < punchFrom * 1.2 && lookingAtYou && breather <= 0) {
        combo = chooseCombo(hands, distance);
        startPunch(combo.shift());
      } else if (wanted === runSpeed) play('Run', 0.25, person.speed * (pace / runSpeed * 0.4 + 0.6));
      else if (wanted !== 0) play('Walk', 0.25, person.speed * (wanted < 0 ? -0.7 : limps ? 0.6 : 1));
      else if (!dragWalk()) play('Idle', 0.2, held ? 1.25 : 1.15);
    }

    if (state === 'punching' && grabbed && !brain) { // you have him: he can't hit you
      combo = [];
      breather = random(0.5, 1);
      play('Idle', 0.15, 1.6);
      enter('hunting');
    }
    if (state === 'punching' && !brain) {
      const { side, range } = PUNCHES[punch];
      const [from, hit, to] = ['from', 'hit', 'to'].map((when) => PUNCHES[punch][when] / person.speed);
      if (clock < from) yaw = turnTowards(yaw, facing, seconds * 5); // he can't turn once he swings
      // he steps in or out, so the distance is right for this punch
      const ideal = range * size * 0.86;
      if (clock < hit && !held) wanted = THREE.MathUtils.clamp((distance - ideal) * 6, -0.9, 1.7);
      // he picks the place, follows it while he winds up, and can't change it any more when his fist is on its way
      if (clock < from * 0.85) aimPunch(headAt); // so you can still get out of the way
      lands = clock < hit ? THREE.MathUtils.smoothstep(clock, from * 0.8, hit) : 1 - THREE.MathUtils.smoothstep(clock, to, to + 0.16);
      if (!landed && clock >= hit - 0.07 && clock - seconds <= to + 0.02 && canPunch(side)) { // also when the game runs slowly
        const where = meets(place(`middle_01_${side}`, a), headAt);
        if (where) {
          landed = true;
          const onHead = where === 'head';
          hitPlayer(PUNCH_DAMAGE * person.power * PUNCHES[punch].power * (onHead ? 1 : 0.7), onHead ? zone : where, body.position);
        }
      }
      const next = combo[0];
      if (next && clock > to + 0.05 / person.speed) { // straight into the next one
        combo.shift();
        if (distance < PUNCHES[next].range * size * 1.35 && canPunch(PUNCHES[next].side) && !held) startPunch(next);
        else combo = [];
      } else if (clock >= actions[punch].getClip().duration / actions[punch].timeScale) {
        breather = random(0.3, 1.05) / person.speed / vigor();
        enter('hunting');
      }
    } else lands = Math.max(lands - seconds * 6, 0);

    unsteady -= seconds;
    if (reeling > 0) { // he stumbles backwards, and tries to stay on his feet
      reeling -= seconds;
      yaw += Math.sin(clock * 9) * 0.5 * seconds;
      if (tripped) { tripped = false; push.multiplyScalar(0.5); fall(); }
    }
    if (state === 'hurt' && !brain && clock > hurtFor) {
      breather = Math.max(breather, random(0.05, 0.4));
      enter('hunting');
    }

    if (state === 'crawling') {
      const arms = ['l', 'r'].filter((s) => has(`upperarm_${s}`) && has(`lowerarm_${s}`)).length;
      if (!still_) yaw = turnTowards(yaw, facing + (calm ? Math.PI : 0), seconds * 1.1);  // a friend crawls away from you
      crawl += still_ ? 0 : seconds * 3.1;
      const go = !still_ && (!calm || distance < 7) && arms && !held && clock > 1.4 && distance > 0.85 ? CRAWL_SPEED * size * arms / 2 * (0.35 + 0.65 * Math.abs(Math.sin(crawl))) : 0;
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), go * seconds);
    }

    if (state === 'dying') fade(seconds);

    if (state === 'down') {
      findAche();
      // the time starts when he lies on the floor and nobody holds him
      if (held || (lying < 0.5 && flesh.speedOf('pelvis') > 0.6)) lying = 0;
      else lying += seconds;
      if (still_) lying = 0;                           // a dummy stays where it falls
      if (tries && lying > stays * 0.5) {
        tries = false;
        trying = 0;
        turnOver();
      }
      trying += seconds;
      if (!still_ && (lying > stays || (clock > stays + 9 && !held))) {
        turnOver();
        risen = 0;
        play('Idle', 0.2);
        enter('rising');
      }
    }
    if (state === 'rising') {
      const now = shiftAt(steps, clock / riseTime) * size;
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), now - risen);
      risen = now;
      pain = Math.max(pain, 0.3);
      if (clock > riseTime) {
        breather = random(0.5, 1.2);
        enter('hunting');
      }
    }

    if (isUp()) {
      pace += THREE.MathUtils.clamp(wanted - pace, -seconds * (brain ? 14 : 9), seconds * (brain ? 9 : 5));
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), pace * seconds);
    }
    body.position.addScaledVector(push, seconds);
    push.multiplyScalar(Math.exp(-seconds * 5));
    const limit = floorSize / 2 - 0.3;
    body.position.x = THREE.MathUtils.clamp(body.position.x, -limit, limit);
    body.position.z = THREE.MathUtils.clamp(body.position.z, -limit, limit);
    if (!held && keepOffTable(body.position, body.position, 0.28 * person.girth) && reeling > 0) tripped = true; // he walks around the table, or stumbles over it
    body.rotation.y = yaw;
  }

  let tripped = false;
  function startPunch(name) {
    punch = name;
    landed = false;
    zone = PUNCHES[name].zones[Math.floor(Math.random() * PUNCHES[name].zones.length)];
    play(name, 0.11, person.speed);
    enter('punching');
  }

  /** Which punches he throws now: what fits the distance, his hands and the kind of man he is. */
  function chooseCombo(hands, distance) {
    const fits = COMBOS.filter((one) => one !== lastCombo && one.list.every((name) => hands.includes(PUNCHES[name].side)));
    const strong = person.power / person.speed;                   // above 1: he hits hard, below 1: he is quick
    const chance = fits.map((one) => (strong > 1.15 ? 1 / one.quick : strong < 0.95 ? one.quick : 1) * (distance < PUNCHES[one.list[0]].range * size * 1.12 ? 1 : 0.25));
    let left = Math.random() * chance.reduce((sum, one) => sum + one, 0);
    const choice = fits[chance.findIndex((one) => (left -= one) <= 0)] ?? fits[0];
    lastCombo = choice;
    return choice ? [...choice.list] : [hands[0] === 'l' ? 'Jab' : 'Cross'];
  }

  /** The place in the room he punches at. */
  function aimPunch(headAt) {
    if (you?.zone(zone, goal)) return;
    const low = { chest: 0.36, belly: 0.62, ribsL: 0.52, ribsR: 0.52, chin: 0.11 }[zone] ?? 0.05; // nobody's body is there, so he guesses
    goal.set(headAt.x, headAt.y - low, headAt.z);
  }

  /** What a fist meets of you: your head, your body, or nothing. */
  function meets(fist, headAt) {
    if (b.copy(headAt).setY(headAt.y - 0.05).distanceTo(fist) < 0.23) return 'head';
    if (you?.zone('chest', b) && you.zone('belly', c)) {
      d.subVectors(c, b);
      const t = THREE.MathUtils.clamp(c.subVectors(fist, b).dot(d) / Math.max(d.lengthSq(), 1e-6), 0, 1);
      return b.addScaledVector(d, t).distanceTo(fist) < 0.25 ? (t > 0.55 ? 'belly' : 'chest') : null;
    }
    return fist.y < headAt.y && fist.y > headAt.y - 0.8 && Math.hypot(fist.x - headAt.x, fist.z - headAt.z) < 0.26 ? 'chest' : null;
  }

  /** Turns a bone by a turn given in world space. */
  function turnBone(bone, turn) {
    bone.parent.getWorldQuaternion(q2);
    bone.quaternion.premultiply(turn.premultiply(q2.clone().invert()).multiply(q2));
    bone.updateMatrixWorld(true);
  }

  // ---- a hurt leg: he can't put his weight on it
  const lame = { l: 0, r: 0 };
  /** His leg was hit at a place in the room. A knee is the worst. `much` is from 0 to 1. */
  function hurtLeg(boneName, at, much) {
    const [, bone, s] = boneName.match(/^(thigh|calf|foot)_([lr])$/) ?? [];
    if (!bone || brain || player) return;
    const knee = place(`calf_${s}`, a).distanceTo(at) < 0.13 * size;
    lame[s] = Math.min(lame[s] + much * (knee ? 1.1 : 0.4), 1);
    if (knee && much > 0.35 && isUp()) { // it buckles under him
      flesh.push(`knee_${s}`, b.set(Math.sin(yaw), -0.6, Math.cos(yaw)).multiplyScalar(2.2));
      flesh.push('pelvis', b.set(0, -1.2, 0));
      reacting = Math.max(reacting, 0.5);
    }
    if (lame.l > 0.85 && lame.r > 0.85 && isUp()) fall();
    report('lame', lame.l, lame.r);
  }
  let sag = 0;
  function limp(seconds) {
    const s = lame.l >= lame.r ? 'l' : 'r', much = lame[s];
    if (much < 0.15 || !has(`calf_${s}`)) return;
    const o = s === 'l' ? 'r' : 'l', side = s === 'l' ? 1 : -1;
    // how much of his weight is on the bad leg right now: the other foot is in the air
    const lifted = THREE.MathUtils.clamp((place(`foot_${o}`, a).y - place(`foot_${s}`, b).y) / (0.09 * size), -1, 1), walks = Math.min(Math.abs(pace) / 0.5, 1);
    sag = THREE.MathUtils.damp(sag, Math.max(lifted, 0) * walks + 0.35 * (1 - walks), 14, seconds);
    if (actions.Walk && playing === actions.Walk) actions.Walk.timeScale *= 1 + 0.75 * much * Math.max(lifted, 0) - 0.30 * much; // quickly off that leg again
    const front = c.set(Math.sin(yaw), 0, Math.cos(yaw)), left = d.set(front.z, 0, -front.x);
    body.position.y = -0.045 * size * much * sag;
    turnBone(bones.spine_01, q.setFromAxisAngle(front, -side * 0.20 * much * sag));                           // he leans over it
    turnBone(bones.spine_02, q.setFromAxisAngle(left, 0.16 * much * (0.4 + 0.6 * sag)));
    // that knee hardly bends
    const knee = bones[`calf_${s}`];
    knee.quaternion.slerp(q2.setFromRotationMatrix(matrix.multiplyMatrices(restInverse[`thigh_${s}`], rest[`calf_${s}`])), 0.55 * much);
    knee.updateMatrixWorld(true);
  }

  /** On top of the animation: he keeps his eyes on you, and steers his fist to the place he aims at. */
  function aimAt(seconds, headAt) {
    const up = punch && lands > 0 ? THREE.MathUtils.clamp(Math.atan2(fistAt[punch].y - goal.y, 0.9), -0.3, 0.75) * 0.75 * lands : 0;
    aim += (up - aim) * Math.min(seconds * 14, 1);
    if (Math.abs(aim) > 0.01) turnBone(bones.spine_02, q.setFromAxisAngle(a.set(Math.cos(yaw), 0, -Math.sin(yaw)), aim));
    if (punch && lands > 0.01) {
      const { side } = PUNCHES[punch];
      if (canPunch(side)) {
        // his whole arm goes to the goal, as far as it can reach
        const fist = place(`middle_01_${side}`, a), wrist = place(`hand_${side}`, b);
        const by = clock < PUNCHES[punch].hit / person.speed ? body.localToWorld(c.copy(fistAt[punch])).lerp(fist, lands * lands) : fist;
        const change = d.subVectors(goal, by).clampLength(0, 0.55).multiplyScalar(lands);
        reachTo(bones[`upperarm_${side}`], bones[`lowerarm_${side}`], bones[`hand_${side}`], wrist.add(change));
      }
    }

    if (calm) relax(seconds);
    if (still_) return;
    press(seconds);
    if (!calm || scared <= 0 && Math.hypot(headAt.x - body.position.x, headAt.z - body.position.z) < 4 && Math.abs(turnTowards(yaw, Math.atan2(headAt.x - body.position.x, headAt.z - body.position.z), 9) - yaw) < 1.1) lookAt(headAt);
  }

  function lookAt(headAt) {
    // Which way his face points: how far his head has turned from the rest pose.
    matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head);
    b.set(0, 0, 1).transformDirection(matrix);
    place('head', c).y += 0.08 * size;
    d.copy(headAt).sub(c).normalize();
    const gap = b.angleTo(d);
    if (gap > 0.02) turnBone(bones.head, q.setFromAxisAngle(a.crossVectors(b, d).normalize(), Math.min(gap, 0.6)));
  }

  // ---------------------------------------------------------------- physics

  /** The middle of his body. */
  function middle(target) {
    const { pelvis, chest, neck } = flesh.points;
    return target.copy(pelvis.at).add(chest.at).add(neck.at).divideScalar(3);
  }

  function wake() {
    asleep = false;
    if (moving) return;
    moving = true;
    flesh.readGoals();
    flesh.start(before.seconds ?? 0, before.places);
    middle(wasAt);
    going.set(0, 0, 0);
  }

  /**
   * He falls over. Without a leg he can't get up any more, so he crawls.
   * `thrown` is how hard you threw him, from 0 to 1: then he stays down much longer, and has a hard time getting up.
   */
  function fall(thrown = null) {
    if (state === 'dead' || puppet) return;
    reeling = 0;
    if (brain) { brain.drop(); if (canStand() && isUp()) return; }
    if (state === 'dying') return void (dying.time = Math.max(dying.time, dying.lasts * DROPS_AT));
    wake();
    pace = 0;
    combo = [];
    lying = 0;
    trying = 9;
    if (thrown === null) {
      stays = random(1.6, 2.6);
      riseTime = random(2.8, 3.3);
      tries = false;
    } else {
      stays = 3.4 + 3 * thrown + random(0, 0.8);
      riseTime = 4.6 + 1.2 * thrown + random(0, 0.4);
      tries = true;
    }
    crawl = random(0, 6);
    if (canStand()) enter('down');
    else if (state !== 'crawling') enter('crawling');
  }

  /** Looks how he lies, and picks the way to get up that fits. */
  function turnOver() {
    const onBack = flesh.frontOf(a).y > 0.1;
    steps = onBack ? FROM_BACK : FROM_BELLY;
    a.subVectors(flesh.points.neck.at, flesh.points.pelvis.at);
    if (Math.hypot(a.x, a.z) > 0.05) yaw = Math.atan2(a.x, a.z) + (onBack ? Math.PI : 0);
    body.rotation.y = yaw;
  }

  /** Where his joints go while he gets up. `time` goes from 0 to 1. */
  function riseGoals(time) {
    const { from, to, mix, first } = stepAt(steps, time);
    const front = a.set(Math.sin(yaw), 0, Math.cos(yaw));
    const left = b.set(front.z, 0, -front.x);
    const swaying = Math.sin(clock * 5.3) * 0.012 * size;       // he is not steady
    const put = (joint, [forward, aside, up]) => joint.copy(body.position).addScaledVector(front, forward * size - risen)
      .addScaledVector(left, aside * size + swaying * up).setY(up * size);
    for (const p of flesh.list) {
      if (!to) p.goal.lerpVectors(put(c, from.joints[p.name]), p.anim, mix);
      else if (first) put(p.goal, to.joints[p.name]);
      else p.goal.lerpVectors(put(c, from.joints[p.name]), put(d, to.joints[p.name]), mix);
    }
  }

  /** Where his joints go while he crawls on his belly. */
  function crawlGoals() {
    const P = flesh.points;
    const front = a.set(Math.sin(yaw), 0, Math.cos(yaw));
    const left = b.set(front.z, 0, -front.x);
    const to = (name, forward, aside, up) => P[name].goal.copy(body.position).addScaledVector(front, forward * size).addScaledVector(left, aside * size).setY(up * size);
    to('pelvis', 0, 0, 0.12);
    to('chest', 0.38, 0, 0.17);
    to('neck', 0.58, 0, 0.27);
    to('top', 0.70, 0, 0.50);
    for (const [s, side, late] of [['l', 1, 0], ['r', -1, Math.PI]]) {
      const reach = Math.sin(crawl + late);
      const lift = Math.max(Math.cos(crawl + late), 0) * 0.09;
      to('shoulder_' + s, 0.46, 0.18 * side, 0.21);
      to('elbow_' + s, 0.58 + 0.10 * reach, 0.30 * side, 0.08 + lift * 0.6);
      to('wrist_' + s, 0.78 + 0.17 * reach, 0.20 * side, 0.05 + lift);
      to('fingers_' + s, 0.86 + 0.17 * reach, 0.19 * side, 0.03 + lift * 0.8);
      to('hip_' + s, -0.04, 0.10 * side, 0.11);
      to('knee_' + s, -0.44 + 0.05 * reach, 0.15 * side, 0.08);
      to('ankle_' + s, -0.86 + 0.03 * reach, 0.12 * side, 0.06);
      to('toes_' + s, -0.98, 0.13 * side, 0.03);
    }
  }

  /**
   * He is on the floor, or on his way there, and he is awake. A falling man reaches out with his hands and keeps his head up. Lying
   * down he pulls up his knees, holds what hurts, and rolls about. Returns how hard he pulls his joints there.
   */
  const belly = (shape_.at('pelvis>spine_02', homeOf('spine_01').add(new THREE.Vector3(0, 0, 0.3))) ?? 0.13 * size) + 0.015; // how far his belly sticks out
  const mood = Math.random() * 9, aches = new THREE.Vector3(), achesOut = new THREE.Vector3(0, 0, 1);
  /** What hurts most right now, and which way it faces. Worked out before the animation puts his bones somewhere else. */
  function findAche() {
    lookAtChest();
    if (clutch.spot && lived < clutch.until + 6 && !gone.has(clutch.on)) { findSpot(clutch.spot, false); aches.copy(spotAt); achesOut.copy(spotOut); return; }
    achesOut.copy(chestFront);
    if ((beaten.head ?? 0) + battered * 1.5 > 1.6) aches.copy(flesh.points.neck.at).lerp(flesh.points.top.at, 0.55).addScaledVector(chestFront, 0.10 * size);
    else aches.copy(flesh.points.pelvis.at).lerp(flesh.points.chest.at, 0.45).addScaledVector(chestFront, belly);
  }
  function floorGoals() {
    lookAtChest();
    flesh.inner = true;
    const P = flesh.points, falls = clock < 1.3 && P.chest.at.y > 0.42 * size;
    const low = (p) => { p.goal.y = Math.max(p.goal.y, floorAt(p.goal) + p.thick * 0.9); };
    for (const p of flesh.list) { p.strong = 0; p.goal.copy(p.at); }
    if (falls) {
      c.set(going.x, 0, going.z).multiplyScalar(0.20).clampLength(0, 0.4);
      for (const s of ['l', 'r']) {
        const shoulder = P[`shoulder_${s}`], elbow = P[`elbow_${s}`], wrist = P[`wrist_${s}`], fingers = P[`fingers_${s}`], out = s === 'l' ? 1 : -1;
        if (!wrist.on || broken[`arm_${s}`]) continue;
        wrist.goal.copy(shoulder.at).add(c).addScaledVector(chestLeft, out * 0.20 * size).addScaledVector(d.copy(chestFront).setY(0), 0.12 * size).setY(Math.max(floorAt(shoulder.at) + 0.05, shoulder.at.y - 0.52 * size));
        fingers.goal.copy(wrist.goal).addScaledVector(d.copy(c).setY(0).lengthSq() > 0.001 ? d.normalize() : d.copy(chestFront).setY(0), 0.09 * size);
        elbow.goal.copy(shoulder.at).lerp(wrist.goal, 0.5).addScaledVector(chestLeft, out * 0.05 * size);
        for (const p of [elbow, wrist, fingers]) { p.strong = 1; low(p); }
      }
      P.top.goal.copy(P.neck.at).addScaledVector(chestUp, 0.15 * size).addScaledVector(d.set(0, 1, 0), 0.08 * size);
      P.top.strong = 0.6;
      return 0.58;
    }
    const time = clock * 1.15 + mood, tired = vigor();
    for (const [s, late] of [['l', 0], ['r', 2.1]]) {
      const hip = P[`hip_${s}`], knee = P[`knee_${s}`], ankle = P[`ankle_${s}`], out = s === 'l' ? 1 : -1;
      if (!knee.on || broken[`leg_${s}`] || broken.spine) continue;
      const curl = 0.45 + 0.45 * Math.sin(time * 0.9 + late) + 0.25 * lame[s];
      knee.goal.copy(hip.at).addScaledVector(chestUp, -(0.40 - 0.16 * curl) * size).addScaledVector(chestFront, (0.06 + 0.26 * curl) * size).addScaledVector(chestLeft, out * 0.05 * size);
      low(knee);
      ankle.goal.copy(knee.goal).addScaledVector(chestUp, -(0.38 - 0.10 * curl) * size).addScaledVector(chestFront, -0.18 * curl * size);
      low(ankle);
      knee.strong = 0.75;
      ankle.strong = 0.6;
    }
    // his hands go to what hurts most
    spotAt.copy(aches);
    spotOut.copy(achesOut);
    handsTo(0.85);
    for (const s of ['l', 'r']) for (const name of ['elbow', 'wrist', 'fingers']) if (P[`${name}_${s}`].on) { P[`${name}_${s}`].strong = 0.7; low(P[`${name}_${s}`]); }
    P.top.goal.copy(P.neck.at).addScaledVector(chestUp, 0.18 * size).addScaledVector(chestFront, (0.05 + 0.05 * Math.sin(time * 1.3)) * size).addScaledVector(chestLeft, 0.04 * Math.sin(time * 0.8) * size);
    P.top.strong = 0.6;
    P.chest.strong = 0.3;
    P.chest.goal.copy(P.chest.at).addScaledVector(d.copy(chestLeft).setY(0), 0.10 * Math.sin(time * 0.55) * size).y -= 0.02;
    return 0.42 * tired;
  }

  /** You pull him along: he stumbles with you, step by step, instead of sliding. Returns false when he stands still. */
  const drags = { was: new THREE.Vector3(), way: new THREE.Vector3(), at: -9 };
  function dragWalk() {
    const time = lived - drags.at;
    if (time > 0 && time < 0.2) drags.way.lerp(d.subVectors(body.position, drags.was).setY(0).divideScalar(time).clampLength(0, 4), Math.min(time * 9, 1));
    else if (time > 0) drags.way.set(0, 0, 0);
    drags.was.copy(body.position);
    drags.at = lived;
    const quick = drags.way.length();
    if (!holds.length || lifting > 0.6 || quick < 0.22) return false;
    const ahead = (drags.way.x * Math.sin(yaw) + drags.way.z * Math.cos(yaw)) / quick;
    play('Walk', 0.18, person.speed * THREE.MathUtils.clamp(quick / walkSpeed, 0.45, 2.1) * (ahead < -0.25 ? -1 : 1));
    return true;
  }

  function physics(seconds) {
    const limp = state === 'down' || state === 'crawling' || state === 'dead' || state === 'rising' || state === 'dying';
    const wants = holds.length > 0 || reacting > 0 || reeling > 0 || limp || flesh.crooked;
    reacting -= seconds;
    if (wants && !moving) wake();
    if (!moving) {
      // remember where his joints are, so he keeps his speed when the physics takes over
      if (state !== 'waiting') {
        flesh.readGoals();
        before.places ??= {};
        before.seconds = seconds;
        for (const p of flesh.list) (before.places[p.name] ??= new THREE.Vector3()).copy(p.anim);
      }
      return;
    }
    flesh.readGoals();
    for (const p of flesh.list) p.strong = 1;
    let muscle = 0.95;                                                    // back into the animation
    flesh.folded = state === 'dying' || (state === 'down' && clock > 1.2 && !holds.length);
    flesh.inner = false;
    if (stiff > 0 && state === 'dead') { stiff -= seconds; muscle = 0.6; } // his body doesn't know yet
    else if (state === 'dead') {
      if (clock <= seconds * 1.5) stood = !halved && flesh.points.pelvis.at.y > 0.62 * size; // somebody who lies there already doesn't jump up when he dies
      muscle = stood ? Math.max(0.34 - clock * 0.5, 0) : 0;
    }
    else if (state === 'dying') muscle = dyingGoals();
    else if (state === 'down') {
      muscle = knocked > 0 ? 0 : holds.length ? 0.12 : floorGoals();
      if (trying < 1.1 && !holds.length) { // he tries to get up, and drops back
        risen = 0;
        flesh.inner = false;
        for (const p of flesh.list) p.strong = 1;
        riseGoals(0);
        muscle = Math.max(0.36 * THREE.MathUtils.smoothstep(trying, 0, 0.8) * (1 - THREE.MathUtils.smoothstep(trying, 0.85, 1.1)), 0.02);
      }
    } else if (state === 'rising') {
      const time = clock / riseTime;
      riseGoals(time);
      muscle = 0.08 + 0.42 * THREE.MathUtils.smoothstep(time, 0, 0.16) + 0.38 * THREE.MathUtils.smoothstep(time, 0.55, 0.98);
    }
    else if (state === 'crawling') {
      crawlGoals();
      muscle = clock < 0.9 ? 0.02 : Math.min((clock - 0.9) * 0.7, holds.length ? 0.35 : 0.55);
    } else if (holds.length) muscle = THREE.MathUtils.lerp(0.42, 0.10, lifting);
    else if (reeling > 0) muscle = 0.36 + 0.22 * Math.min(clock, 1);
    else if (reacting > 0) muscle = 0.62;
    if (chokeTo > 0.02 && isUp()) handsTo(chokeTo);
    else {
      const yours = !brain && !still_ && isUp() && holds.find((hold) => !hold.blade && hold.link);
      clinging = THREE.MathUtils.clamp(clinging + (yours && clock > 0.15 ? seconds / 0.45 : -seconds / 0.3), 0, 1);
      if (yours && clinging > 0.02) { // he tries to get your hand off him, with the hands he has left
        lookAtChest();
        spotAt.copy(yours.at);
        spotOut.subVectors(yours.at, flesh.points.chest.at).normalize();
        handsTo(clinging * (0.7 - 0.4 * lifting), ['l', 'r'].filter((s) => canPunch(s) && !holds.some((hold) => new RegExp(`(arm|hand|0[123])_${s}$`).test(hold.bone))));
      }
    }

    if (holds.length && state !== 'dead' && state !== 'down' && state !== 'dying' && !still_) struggle(seconds);
    carry(seconds);
    for (const hold of holds) {
      hold.link.at.copy(hold.at);
      if (hold.link.grip && hold.hand) hold.hand.getWorldQuaternion(hold.link.grip.turn).multiply(hold.link.grip.start);
    }
    weighHolds();
    flesh.calm = THREE.MathUtils.damp(flesh.calm, holds.some((hold) => !hold.blade) ? 1 : 0, 8, seconds);
    flesh.update(seconds, muscle);
    slams();
    bend(seconds);
    middle(a);
    going.lerp(b.subVectors(a, wasAt).divideScalar(seconds), 1 - Math.exp(-seconds * 16));
    wasAt.copy(a);
    loose = THREE.MathUtils.clamp(loose + (wants ? seconds / 0.07 : -seconds / 0.3), 0, 1);
    if (loose === 0) moving = false;
    else flesh.pose(loose);
    if (state === 'dying' && dying.hands > 0) for (const side of ['l', 'r']) palmOn(side, dying.hands);
    else if (state === 'dead' && dying.hands > 0 && clock < 0.7) { // his hands slip off, they don't jump
      findSpot(dying.spot, dying.throat);
      for (const side of ['l', 'r']) palmOn(side, dying.hands * (1 - THREE.MathUtils.smoothstep(clock, 0.05, 0.7)));
    }
    if (chokeTo > 0.02 && isUp()) for (const side of ['l', 'r']) palmOn(side, chokeTo);
    else if (flesh.inner && clock > 1.3) { spotOut.copy(achesOut); for (const side of ['l', 'r']) palmOn(side, 0.9); }

    // his place on the floor follows his hips
    const hips = flesh.points.pelvis;
    if (state !== 'dead') {
      a.subVectors(hips.at, state === 'crawling' ? body.position : hips.anim).setY(0);
      const far = a.length();
      const rate = state === 'down' || (state === 'dying' && dying.fell) ? 1 : holds.length ? Math.max(1 - Math.exp(-seconds * 3.5), lifting) : state === 'crawling' ? 1 - Math.exp(-seconds * 0.8) : 0;
      // he digs in his heels, but when you drag him his feet have to come along
      body.position.addScaledVector(a, holds.length && far > 0 ? Math.max(rate, 1 - 0.32 / Math.max(far, 0.32)) : rate);
      if (isUp() && holds.length && clock > 0.2 && (hips.at.y < hips.anim.y * 0.66 || flesh.points.neck.at.y < flesh.points.neck.anim.y * 0.62)) fall();
    } else if (flesh.still > 0.8 && !holds.length && clock > 2) asleep = true;
  }

  // ---------------------------------------------------------------- picking him up, and breaking his bones

  const SLACK = { finger: 0.62, hand: 0.60, lowerarm: 0.48, upperarm: 0.32, thigh: 0.24, calf: 0.45, foot: 0.58, neck: 0.16 };
  /** The more you lift him, the less he can do about it. */
  function carry(seconds) {
    let much = 0;
    for (const hold of holds) {
      if (hold.blade) continue;
      const { a: from, b: to, t } = hold.link;
      a.lerpVectors(from.anim, to.anim, t);
      // An arm or a leg can be pulled a long way before all of him has to come along: then he stumbles after you on his own feet
      const slack = (SLACK[kindOf(hold.bone)] ?? 0.2) * size, arm = /arm|hand|finger/.test(kindOf(hold.bone));
      if (isUp() && !brain) { // he goes where you pull him, before he falls over
        d.subVectors(hold.at, a).setY(0);
        const far = d.length(), over = far - slack * 0.6;
        if (over > 0) body.position.addScaledVector(d, Math.min(over * 8, 4.2) * seconds / far);
      }
      const high = arm ? Math.max(a.y, flesh.points[`shoulder_${hold.bone.at(-1)}`]?.anim.y ?? a.y) + 0.06 * size : /calf|foot/.test(hold.bone) ? Math.max(a.y, flesh.points.pelvis.anim.y - 0.12 * size) : /thigh/.test(hold.bone) ? a.y + 0.22 * size : a.y + 0.03;  // you can lift his foot without lifting him
      much = Math.max(much, (hold.at.y - high) / 0.10, (a.distanceTo(b.copy(hold.at).setY(Math.min(hold.at.y, high))) - slack) / 0.3);
    }
    choke(seconds);
    const grabbed = holds.some((hold) => !hold.blade);
    lifting = THREE.MathUtils.damp(lifting, THREE.MathUtils.clamp(much, 0, 1), 12, seconds);
    if (grabbed && isUp() && !still_ && lifting > 0.5) { // he kicks: one leg forward, the other one back
      flesh.frontOf(a);
      for (const [s, way] of [['l', 1], ['r', -1]]) {
        const beat = Math.sin(lived * 8.5) * way * 15 * seconds * vigor();
        flesh.push(`knee_${s}`, b.copy(a).multiplyScalar(beat * 0.6));
        flesh.push(`ankle_${s}`, b.copy(a).multiplyScalar(beat));
      }
    }
  }

  let stood = true;            // he was on his feet when he died
  const strain_ = { wait: 0.8, time: 9, way: new THREE.Vector3() };
  /** You have him, and he tries to get away: now and then he throws his whole weight away from you, for a moment. */
  function struggle(seconds) {
    strain_.time += seconds;
    if ((strain_.wait -= seconds) < 0) {
      const mine = holds.find((hold) => !hold.blade) ?? holds[0], chest_ = flesh.points.chest.at;
      strain_.way.subVectors(chest_, mine.at).setY(0);
      if (strain_.way.lengthSq() < 0.01 && you) strain_.way.subVectors(chest_, you.at ?? you).setY(0);
      strain_.way.normalize().applyAxisAngle(UP, random(-0.9, 0.9));
      strain_.time = 0;
      strain_.wait = random(0.9, 2.2);
    }
    if (strain_.time > 0.34) return;
    const much = Math.sin(strain_.time / 0.34 * Math.PI) * 11 * seconds * vigor() * (1 - 0.5 * lifting);
    for (const [name, part] of [['chest', 1], ['shoulder_l', 1], ['shoulder_r', 1], ['neck', 0.9], ['pelvis', 0.8], ['hip_l', 0.7], ['hip_r', 0.7]]) flesh.push(name, a.copy(strain_.way).multiplyScalar(much * part));
  }

  /** How strong your hands are where they hold him, and how far his weight pulls them down. */
  function weighHolds() {
    const hands = holds.filter((hold) => !hold.blade && hold.link);
    for (const hold of hands) {
      const heavy = /spine|pelvis|clavicle|thigh/.test(hold.bone), strong = hold.hand?.userData?.strong ?? 1; // Bigfoot is much stronger than you
      hold.link.strength = (heavy ? 0.85 : 1.1) * (hands.length > 1 ? 1.6 : 1) * strong;
      hold.link.sinks = lifting * 0.075 * person.girth * size / hands.length / strong;
    }
  }

  let airless = 0;             // how red (1) or blue (more) his face is
  /** You have him by his throat: he gets no air. First he grabs your hands, then he passes out, and then he dies. */
  function choke(seconds) {
    const hands = brain || state === 'dead' || state === 'dying' ? [] : holds.filter((one) => !one.blade && one.bone === 'neck_01'), hold = hands[0];
    airless = THREE.MathUtils.clamp(airless + (hold ? seconds * 0.24 * hands.length : -seconds * (state === 'dead' ? 0.02 : 0.35)), 0, 1.8);
    wounds.choke(airless);
    chokeTo = THREE.MathUtils.clamp(chokeTo + (hold && knocked <= 0 ? seconds / 0.35 : -seconds / 0.4), 0, 1);
    if (!hold) return void (choking = Math.max(choking - seconds * 0.8, 0));
    findSpot(null, true);
    pain = 1;
    const before = choking;
    choking += seconds * (hands.length > 1 ? 1.7 : 1);          // with both hands it goes faster
    if (Math.floor(before / 1.3) !== Math.floor(choking / 1.3)) noise('gurgle', spotAt, 0.8);
    if (Math.random() < seconds * 3 && isUp()) flesh.push(Math.random() < 0.5 ? 'knee_l' : 'knee_r', a.set(random(-1, 1), random(0, 1), random(-1, 1)).multiplyScalar(2));
    if (before < CHOKES_AFTER && choking >= CHOKES_AFTER) knockOut(9);
    if (choking > STRANGLED_AFTER) die(true);
  }

  /** He is knocked out: he drops at once, and lies there for a while. */
  function knockOut(long) {
    if (state === 'dead' || state === 'dying' || brain || puppet) return;
    knocked = long;
    if (state !== 'down' && state !== 'crawling') fall();
    stays = Math.max(stays, long);
    tries = false;
    combo = [];
  }

  // Two hands on both sides of a joint can break it: what counts as each side, the joint, and which way it bends by itself.
  const SIDES = [
    ...['l', 'r'].map((s) => ({ part: `arm_${s}`, near: [`upperarm_${s}`, `clavicle_${s}`], far: [`lowerarm_${s}`, `hand_${s}`], bone: `upperarm_${s}`, joint: `elbow_${s}`, start: `shoulder_${s}`, bends: new THREE.Vector3(0, 0, 1) })),
    ...['l', 'r'].map((s) => ({ part: `leg_${s}`, near: [`thigh_${s}`], far: [`calf_${s}`, `foot_${s}`], bone: `thigh_${s}`, joint: `knee_${s}`, start: `hip_${s}`, bends: new THREE.Vector3(0, 0, -1) })),
    { part: 'neck', near: ['spine_03', 'spine_02', 'clavicle_l', 'clavicle_r'], far: ['head', 'neck_01'], bone: 'spine_03', joint: 'neck', start: 'chest' },
    { part: 'spine', near: ['pelvis', 'spine_01'], far: ['spine_02', 'spine_03', 'neck_01', 'head', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r'], bone: 'pelvis', joint: 'chest', start: 'pelvis', bends: new THREE.Vector3(0, 0, 1) },
  ];
  const upper = new THREE.Vector3(), lower = new THREE.Vector3(), wrong = new THREE.Vector3(), first_ = new THREE.Vector3();

  function bend(seconds) {
    const hands = holds.filter((hold) => !hold.blade && hold.link);
    for (const hold of hands) hold.bending = 0;
    if (hands.length < 2) return;
    for (const { part, near, far, bone, joint, start, bends } of SIDES) {
      if (broken[part] || (halved && part === 'spine')) continue;
      const one = hands.find((hold) => near.includes(hold.bone)), two = hands.find((hold) => far.includes(hold.bone) && hold !== one);
      if (!one || !two) continue;
      const J = flesh.points[joint];
      if (!J?.on) continue;
      // his back: push his chest and his hips towards each other, and it folds
      const between = part === 'spine' ? one.at.distanceTo(two.at) / Math.max(a.lerpVectors(one.link.a.home, one.link.b.home, one.link.t).distanceTo(b.lerpVectors(two.link.a.home, two.link.b.home, two.link.t)), 0.05) : 1;
      // where your hands want these two bones to point
      upper.subVectors(J.at, one.at);
      lower.subVectors(two.at, J.at);
      first_.subVectors(J.at, flesh.points[start].at).normalize();
      if (upper.length() < 0.05) upper.copy(first_); else upper.normalize().lerp(first_, 0.4).normalize();
      if (part === 'spine') lower.subVectors(two.at, a.lerpVectors(flesh.points.pelvis.at, J.at, 0.5));
      if (lower.length() < 0.04) continue;
      lower.normalize();
      if (part === 'neck') { // how far his head is from where it belongs, seen from his chest
        lower.subVectors(two.at, J.at).normalize();
        flesh.frontOf(a);
        upper.subVectors(J.at, flesh.points.chest.at).normalize();
      }
      const angle = THREE.MathUtils.radToDeg(upper.angleTo(lower));
      let most = BENDS[part.split('_')[0]][1];
      if (bends) { // the wrong way round it breaks much sooner
        wrong.copy(lower).addScaledVector(upper, -lower.dot(upper));
        a.copy(bends).transformDirection(matrix.multiplyMatrices(bones[bone].matrixWorld, restInverse[bone]));
        const right = wrong.lengthSq() > 1e-6 ? wrong.normalize().dot(a) : 1;
        most = THREE.MathUtils.lerp(BENDS[part.split('_')[0]][0], most, THREE.MathUtils.smoothstep(right, -0.25, 0.75));
      }
      const much = THREE.MathUtils.clamp(Math.max((angle - most * 0.6) / (most * 0.4), (0.84 - between) / 0.2), 0, 1.6);
      one.bending = two.bending = Math.max(one.bending, Math.min(much, 1));
      strain[part] = Math.max((strain[part] ?? 0) + (much > 0.55 ? much * seconds * 4.2 : -seconds * 1.5), 0);
      if (much > 0.3) pain = 1;
      if (strain[part] >= 1) {
        if (puppet) { // you feel it break, so his own headset has to do it
          strain[part] = 0.4;
          one.cracked = two.cracked = true;
          ask('breakBone', part, wrong.clone().negate());
          continue;
        }
        one.cracked = two.cracked = true;
        breakBone(part, wrong.clone().negate());
      }
    }
  }

  /** A bone breaks. `out` is the side where the skin is stretched. */
  function breakBone(part, out = null, opens = Math.random() < 0.65) {
    if (broken[part]) return;
    report('breakBone', part, out, opens);
    hush(() => breakNow(part, out, opens));
  }
  function breakNow(part, out, opens) {
    broken[part] = true;
    noise('crack', place({ arm: `lowerarm_${part.at(-1)}`, leg: `calf_${part.at(-1)}`, spine: 'spine_01', neck: 'neck_01' }[part.split('_')[0]], new THREE.Vector3()), 1.4);
    voice('pain', 1.2);
    for (const hold of holds) if (puppet && hold.bending > 0.3) hold.cracked = true;
    wake();
    const [kind, s] = part.split('_');
    pain = 1;
    if (kind === 'neck') {
      if (flesh.points.top.on) for (const link of flesh.links) if (link.b.name === 'top' && link.a.name !== 'neck') link.on = false; // his head just hangs there
      if (!puppet) health = Math.min(health, 0);
      return void die();
    }
    flesh.snap(part);
    flesh.crooked = true;
    if (kind !== 'spine') {
      const bone = kind === 'arm' ? `lowerarm_${s}` : `calf_${s}`;
      if (gone.has(bone)) return;
      place(bone, c);
      const outward = out && out.lengthSq() > 0.01 ? out.clone().normalize() : new THREE.Vector3(random(-1, 1), 0, random(-1, 1)).normalize();
      const thick = (kind === 'arm' ? 0.05 : 0.065) * size;
      if (opens) boneOut(bone, c.clone(), outward, thick);
      else soakBruise(bone, c.clone(), outward, thick);
    }
    if (state === 'dead' || puppet) return;
    health -= kind === 'spine' ? 25 : 12;
    if (health <= 0) return die();
    if (state === 'dying') return;
    if (!canStand()) fall();
    else if (isUp()) { combo = []; play('Flinch', 0.07, 1); enter('hurt'); reacting = 0.5; pace = 0; }
  }

  /** The broken end of a bone comes out through his skin. */
  function boneOut(bone, at, outward, thick) {
    const stump = gore?.getObjectByName('StumpOne');
    c.copy(at);
    place(/lowerarm/.test(bone) ? bone.replace('lowerarm', 'hand') : bone.replace('calf', 'foot'), d);
    const hit = mark(bone, { onBody: at.clone() }, thick, outward.clone(), sideways, 0.024, 0.012, 0.02, 0.7, false, 'blunt');
    bleed(bone, hit, 0.06, 0.5, 4);
    blood.spray(hit.at, outward, outward, 0.5, 'stab');
    blood.chunks(hit.at, outward, outward, 1, 0.007, 2);
    if (!stump) return;
    const z = hit.out.clone(), x = new THREE.Vector3().crossVectors(UP, z).normalize(), y = new THREE.Vector3().crossVectors(z, x);
    const wide = 0.030 * size, middle_ = hit.start.clone().lerp(hit.end, 0.5).addScaledVector(z, -0.012).addScaledVector(x, wide * -0.05);
    const model_ = new THREE.Group();
    stump.traverse((one) => { if (one.isMesh && /Bone|Marrow/.test(one.material.name)) model_.add(new THREE.Mesh(one.geometry, one.material)); });
    model_.matrixAutoUpdate = false;
    z.addScaledVector(x, random(-0.4, 0.4)).addScaledVector(y, random(-0.4, 0.4)).normalize();
    model_.matrix.makeBasis(x.multiplyScalar(wide), y.multiplyScalar(wide), z.multiplyScalar(0.045 * size)).setPosition(middle_).premultiply(restInverse[bone]);
    bones[bone].add(model_);
    caps.push({ model: model_, bone });
  }

  /** It breaks inside: his skin only gets dark and swollen. */
  function soakBruise(bone, at, outward, thick) {
    c.copy(at);
    place(/lowerarm/.test(bone) ? bone.replace('lowerarm', 'hand') : bone.replace('calf', 'foot'), d);
    mark(bone, { onBody: at }, thick, outward, sideways, 0.03, 0.05, 0.004, 0.2, true);
  }

  // ---------------------------------------------------------------- bleeding to death, and holding a wound

  /**
   * From now on he bleeds to death. He holds the place where it comes out, stumbles back, sinks to his knees, falls over and dies.
   * `throat` is whether his throat is open, and `spot` is the wound he holds otherwise.
   */
  function bleedOut(throat, lasts, spot = null) {
    if (state === 'dead') return;
    if (player) {
      pending = { at: lived, throat: true };
      return void ask('hurt', 'neck_01', 999, UP, 0);
    }
    if (!puppet && !mortal()) { health -= 95; return void brain.hit(2.5, 90); }
    if (puppet) return void ask('bleedOut', throat, lasts, spot?.bone.name ?? null, spot?.local ?? null, spot?.outward ?? null);
    if (state === 'dying') { // it only gets worse
      dying.throat ||= throat;
      dying.lasts = Math.max(dying.lasts - 2.5, dying.time + 2);
      return void sayDying();
    }
    const lay = state === 'down' || state === 'rising' || state === 'crawling';
    wake();
    combo = [];
    lands = 0;
    pain = 1;
    Object.assign(dying, { time: lay ? lasts * DROPS_AT : 0, lasts, start: Math.max(health, 1), throat, spot, hands: 0, cough: 0.7, kick: 0.5, stain: 0, fell: lay });
    play('Walk', 0.25, -0.5 * person.speed);
    enter('dying');
    brain?.drop();
    if (throat) noise('gurgle', place('neck_01', a), 1); else voice('death', 0.9);
    sayDying();
  }
  const sayDying = () => report('dying', dying.throat, dying.time, dying.lasts, dying.spot?.bone.name ?? null, dying.spot?.local ?? null, dying.spot?.outward ?? null);

  function fade(seconds) {
    dying.time += seconds;
    health -= dying.start / dying.lasts * seconds;
    pain = 1;
    dying.hands = Math.min(dying.hands + seconds / 0.3, 1);
    const along = dying.time / dying.lasts;
    if (along < KNEELS_AT) { // he stumbles away from you
      const slower = 1 - along / KNEELS_AT;
      pace = THREE.MathUtils.damp(pace, holds.length ? 0 : -0.75 * size * slower, 5, seconds);
      yaw += Math.sin(clock * 2.1) * 0.35 * seconds;
      body.position.addScaledVector(a.set(Math.sin(yaw), 0, Math.cos(yaw)), pace * seconds)
        .addScaledVector(a.set(Math.cos(yaw), 0, -Math.sin(yaw)), Math.sin(clock * 3.1) * 0.12 * seconds);
      actions.Walk.timeScale = -0.5 * person.speed * (0.3 + 0.7 * slower);
    }
    if (along > DROPS_AT && !dying.fell) {
      dying.fell = true;
      const side = Math.random() < 0.5 ? 1 : -1;
      for (const name of ['neck', 'chest', 'top']) flesh.push(name, a.set(Math.sin(yaw) * 0.5 + Math.cos(yaw) * 0.6 * side, 0, Math.cos(yaw) * 0.5 - Math.sin(yaw) * 0.6 * side));
    }
    if (dying.fell && (dying.kick -= seconds) < 0) { // his legs still move
      dying.kick = random(0.25, 0.9);
      const s = Math.random() < 0.5 ? 'l' : 'r';
      for (const name of [`knee_${s}`, `ankle_${s}`]) flesh.push(name, a.set(random(-1, 1), random(0, 0.8), random(-1, 1)).multiplyScalar(1.3 * (1.15 - along)));
    }
    findSpot(dying.spot, dying.throat);
    if (dying.throat) hush(() => gush(seconds, along));
    if (health <= 0) die();
  }

  /** The directions of his upper body right now: which way is up, to the front, and to his left. */
  const chestUp = new THREE.Vector3(), chestFront = new THREE.Vector3(), chestLeft = new THREE.Vector3();
  function lookAtChest() {
    const { neck, chest } = flesh.points;
    flesh.frontOf(chestFront);
    chestUp.subVectors(neck.at, chest.at).addScaledVector(chestFront, -chestUp.dot(chestFront)).normalize();
    chestLeft.crossVectors(chestUp, chestFront).normalize();
  }

  const spotAt = new THREE.Vector3(), spotOut = new THREE.Vector3();
  /** Where the place is that he holds, in the room. */
  function findSpot(spot, throat) {
    if (throat || !spot) {
      place('neck_01', spotAt).lerp(place('head', c), 0.24);
      matrix.multiplyMatrices(bones.neck_01.matrixWorld, restInverse.neck_01);
      spotOut.set(0, 0, 1).transformDirection(matrix);
      spotAt.addScaledVector(spotOut, 0.056 * size * person.girth);
    } else {
      spotAt.copy(spot.local).applyMatrix4(spot.bone.matrixWorld);
      spotOut.copy(spot.outward).transformDirection(spot.bone.matrixWorld);
    }
  }

  /** Where his joints go while he dies. Returns how hard he pulls them there. */
  function dyingGoals() {
    const along = dying.time / dying.lasts;
    const front = a.set(Math.sin(yaw), 0, Math.cos(yaw)), left = b.set(front.z, 0, -front.x);
    let muscle = 0.72;
    for (const p of flesh.list) p.strong = 1;
    if (dying.fell) {
      for (const p of flesh.list) p.strong = 0;
      muscle = 0.5 * (1 - 0.6 * along);
    } else if (along < KNEELS_AT) {
      const bent = THREE.MathUtils.smoothstep(dying.time, 0, 0.7);
      for (const [name, forward, down] of [['chest', 0.05, 0.01], ['neck', 0.10, 0.02], ['top', 0.10, 0.01], ['shoulder_l', 0.09, 0.02], ['shoulder_r', 0.09, 0.02]]) {
        flesh.points[name].goal.addScaledVector(front, forward * bent * size).y -= down * bent * size;
      }
    } else {
      const since = dying.time - dying.lasts * KNEELS_AT;
      const sunk = THREE.MathUtils.smoothstep(since, 0.6, dying.lasts * (DROPS_AT - KNEELS_AT));
      const sway = Math.sin(clock * 2.4) * 0.03 * size;
      for (const p of flesh.list) {
        const [from, to] = KNEELING.map((one) => one.joints[p.name]);
        if (!from) continue;
        const [forward, aside, up] = from.map((x, i) => THREE.MathUtils.lerp(x, to[i], sunk) * size);
        p.goal.copy(body.position).addScaledVector(front, forward).addScaledVector(left, aside + sway * up).setY(up);
      }
      muscle = THREE.MathUtils.lerp(0.26, 0.5, THREE.MathUtils.smoothstep(since, 0, 0.7));
    }
    handsTo(dying.hands);
    return muscle;
  }

  /** Both his hands go to the place that `findSpot` found. */
  let clinging = 0;
  function handsTo(much, hands = ['l', 'r']) {
    lookAtChest();
    for (const s of hands) {
      if (!has(`upperarm_${s}`) || !has(`lowerarm_${s}`)) continue;
      const sign = s === 'l' ? 1 : -1;
      const { [`shoulder_${s}`]: shoulder, [`elbow_${s}`]: elbow, [`wrist_${s}`]: wrist, [`fingers_${s}`]: fingers } = flesh.points;
      elbow.strong = wrist.strong = fingers.strong = 1;
      const shake = Math.sin(clock * 21 + sign) * 0.0035;
      elbow.goal.lerp(c.copy(shoulder.at).addScaledVector(chestFront, 0.12 * size).addScaledVector(chestLeft, sign * 0.15 * size).addScaledVector(chestUp, -0.15 * size), much);
      wrist.goal.lerp(c.copy(spotAt).addScaledVector(spotOut, 0.040 * size).addScaledVector(chestLeft, sign * 0.092 * size).addScaledVector(chestUp, (-0.050 - sign * 0.008) * size + shake), much);
      fingers.goal.lerp(c.copy(spotAt).addScaledVector(spotOut, (0.026 + (sign > 0 ? 0.012 : 0)) * size).addScaledVector(chestLeft, -sign * 0.036 * size).addScaledVector(chestUp, (-0.034 + sign * 0.016) * size + shake), much);
    }
  }

  /** An open hand with bent fingers, that fits around something. Worked out once from his rest pose. */
  const grasp = {};
  const flatHand = {};
  const curls = {};
  function readHands() {
    for (const s of ['l', 'r']) {
      const across = homeOf(`index_01_${s}`).sub(homeOf(`pinky_01_${s}`)).normalize();
      const fingersWay = homeOf(`middle_01_${s}`).sub(homeOf(`hand_${s}`)).normalize();
      const palm = new THREE.Vector3().crossVectors(across, fingersWay).multiplyScalar(s === 'l' ? -1 : 1).normalize();
      flatHand[s] = frame(fingersWay, palm, new THREE.Quaternion()).invert().multiply(new THREE.Quaternion().setFromRotationMatrix(rest[`hand_${s}`]));
      const bend = new THREE.Vector3().crossVectors(fingersWay, palm).normalize();
      for (const finger of FINGERS) {
        for (const k of [1, 2, 3]) {
          const name = `${finger}_0${k}_${s}`;
          const mine = new THREE.Quaternion().setFromRotationMatrix(rest[name]), above = new THREE.Quaternion().setFromRotationMatrix(rest[bones[name].parent.name]);
          const axis = bend.clone().applyQuaternion(above.clone().invert());
          const flat = above.invert().multiply(mine);
          grasp[name] = new THREE.Quaternion().setFromAxisAngle(axis, finger === 'thumb' ? 0.12 : [0.30, 0.42, 0.34][k - 1]).multiply(flat);
          curls[name] = { axis, flat, most: finger === 'thumb' ? 0.42 : [1.05, 1.55, 0.95][k - 1] };
        }
      }
    }
  }

  const palms = {};
  /** Lays a hand flat on the spot he holds. */
  function palmOn(s, amount) {
    if (!has(`hand_${s}`)) return;
    if (!flatHand.l) readHands();
    const hand = bones[`hand_${s}`];
    c.subVectors(place(`middle_01_${s}`, c), place(`hand_${s}`, d)).normalize();
    frame(c, d.copy(spotOut).negate(), q).multiply(flatHand[s]);
    // a wrist turns quickly, but it doesn't jump
    const palm = (palms[s] ??= { at: -9, turn: new THREE.Quaternion() });
    if (lived - palm.at > 0.12) hand.getWorldQuaternion(palm.turn);
    palm.turn.rotateTowards(q, Math.max(lived - palm.at, 0) > 0.12 ? 0.12 : (lived - palm.at) * 8);
    palm.at = lived;
    q.copy(palm.turn);
    hand.quaternion.slerp(q2.setFromRotationMatrix(matrix.extractRotation(hand.parent.matrixWorld)).invert().multiply(q), amount);
    for (const finger of FINGERS) for (const k of [1, 2, 3]) bones[`${finger}_0${k}_${s}`].quaternion.slerp(grasp[`${finger}_0${k}_${s}`], amount);
    hand.updateMatrixWorld(true);
  }

  /** While he can still fight, he presses a hand on a bad wound whenever he isn't punching with it. */
  function press(seconds) {
    if (brain) return;                                 // he has his hands full
    const busy = state === 'punching' && PUNCHES[punch].side === clutch.side;
    const on = clutch.spot && lived < clutch.until && !busy && canPunch(clutch.side) && !gone.has(clutch.on);
    clutch.amount = THREE.MathUtils.clamp(clutch.amount + (on ? seconds / 0.3 : -seconds / 0.16), 0, 1);
    if (clutch.amount <= 0 || !clutch.spot) return;
    const s = clutch.side, amount = THREE.MathUtils.smoothstep(clutch.amount, 0, 1);
    if (/^(thigh|calf|foot)_/.test(clutch.on)) { // he bends down to his leg
      const bow = amount * (clutch.on.startsWith('thigh') ? 0.42 : 0.78);
      for (const name of ['spine_01', 'spine_02']) turnBone(bones[name], q.setFromAxisAngle(c.set(Math.cos(yaw), 0, -Math.sin(yaw)), bow * 0.55));
    }
    findSpot(clutch.spot, false);
    const wrist = place(`hand_${s}`, b);
    const inwards = c.subVectors(place('spine_03', c), wrist).addScaledVector(spotOut, -c.dot(spotOut)).normalize();
    reachTo(bones[`upperarm_${s}`], bones[`lowerarm_${s}`], bones[`hand_${s}`], wrist.lerp(d.copy(spotAt).addScaledVector(spotOut, 0.035).addScaledVector(inwards, -0.075 * size), amount));
    palmOn(s, amount);
  }

  /** He was hurt badly here, so he will hold it. */
  function holdOnto(spot, on, longer) {
    if (still_) return;
    if (puppet) return void (player || ask('holdOnto', spot.bone.name, spot.local, spot.outward, on, longer));
    const leg = /^(thigh|calf|foot)_/.test(on), hands = ['l', 'r'].filter((s) => canPunch(s) && (leg ? on.endsWith(`_${s}`) || !canPunch(on.at(-1)) : !on.endsWith(`_${s}`)));
    if (!hands.length) return;
    clutch.spot = spot;
    clutch.on = on;
    clutch.side = hands[Math.floor(Math.random() * hands.length)];
    clutch.until = lived + longer;
  }

  /** Blood from an open throat: it pumps out in jets, runs out between his fingers, and comes out of his mouth. */
  function gush(seconds, along) {
    lookAtChest();
    const covered = dying.hands * (canPunch('l') || canPunch('r') ? 1 : 0);
    const strength = Math.exp(-dying.time * 0.09) * (1 - 0.35 * along);
    const beat = Math.max(Math.sin(dying.time * 8.4), 0) ** 1.4;
    dying.jets.forEach((jet, k) => {
      const aside = k - 1;
      if (strength * beat < 0.10) return blood.stopJet(jet);
      const wild = Math.sin(dying.time * (3.1 + k) + k * 2) * 0.18;
      b.copy(spotOut).multiplyScalar(1 - 0.5 * covered).addScaledVector(chestLeft, aside * (0.28 + 0.62 * covered) + wild).addScaledVector(chestUp, 0.30 - 0.42 * covered + wild * 0.5).normalize()
        .multiplyScalar((0.45 + 2.5 * strength * beat) * (1 - 0.42 * covered) * (aside ? 0.8 : 1));
      a.copy(spotAt).addScaledVector(chestLeft, aside * 0.024 * size).addScaledVector(spotOut, 0.004 + 0.02 * covered);
      jet.owner = enemy;
      blood.squirt(jet, a, b, 0.0034 + 0.0018 * strength, seconds);
    });
    // it runs out between his fingers, down his arms and over his chest
    for (let left = seconds * 62 * strength * (0.4 + beat); left > Math.random(); left--) {
      a.copy(spotAt).addScaledVector(chestLeft, random(-0.06, 0.06) * size).addScaledVector(chestUp, random(-0.05, 0.005) * size).addScaledVector(spotOut, 0.03 + 0.03 * covered);
      blood.drop(a, b.set(random(-0.12, 0.12), random(-0.3, 0.1), random(-0.12, 0.12)).addScaledVector(spotOut, 0.12), random(0.0026, 0.0052));
    }
    if ((dying.stain -= seconds) < 0) {
      dying.stain = 0.22;
      for (const s of ['l', 'r']) {
        if (!has(`hand_${s}`) || covered < 0.6) continue;
        place(`hand_${s}`, a).lerp(place(`middle_01_${s}`, b), random(0.1, 1.2)).addScaledVector(spotOut, 0.03);
        soak.land(`hand_${s}`, a, b.set(0, -0.4, 0), random(0.006, 0.011));
        if (Math.random() < 0.35) {
          place(`lowerarm_${s}`, a).lerp(place(`hand_${s}`, b), random(0.55, 0.95));
          soak.land(`lowerarm_${s}`, a.addScaledVector(spotOut, 0.03), b.set(0, -1.2, 0), random(0.005, 0.009));
        }
      }
      if (Math.random() < 0.5) {
        a.copy(homeOf('spine_03')).lerp(homeOf('neck_01'), random(0.45, 0.95)).add(b.set(random(-0.05, 0.05), 0, 0.13 * person.girth).multiplyScalar(size));
        soak.stream(a, b.set(0, 0, 1), random(0.004, 0.008), random(0.15, 0.55));
      }
      if (dying.time > 1.4) blood.pool(spotAt.x + spotOut.x * 0.06, spotAt.z + spotOut.z * 0.06, dying.fell ? 0.30 : 0.16); // it gathers under him
    }
    if ((dying.cough -= seconds) < 0) {
      dying.cough = random(0.8, 1.9);
      matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head);
      a.copy(homeOf('head')).add(b.set(0, 0.035, 0.115).multiplyScalar(size)).applyMatrix4(matrix);
      b.set(0, -0.15, 1).transformDirection(matrix);
      blood.spray(a, b, b, 0.5 * strength + 0.2, 'cough');
      soak.stream(c.copy(homeOf('head')).add(d.set(random(-0.02, 0.02), 0.015, 0.10).multiplyScalar(size)), d.set(0, 0, 1), 0.0045, random(0.05, 0.14));
      flesh.push('top', b.multiplyScalar(0.6));
    }
  }

  /** His throat is cut open. `near` is where the blade touches it, and `swing` the way it goes. */
  function slit(near, thick, swing, power, weapon) {
    const front = spotOut.set(0, 0, 1).transformDirection(matrix.multiplyMatrices(bones.neck_01.matrixWorld, restInverse.neck_01)).clone();
    place('neck_01', c);
    place('head', d);
    const t = THREE.MathUtils.clamp(near.onBody.distanceTo(c) / Math.max(c.distanceTo(d), 0.01), 0.3, 0.62);
    const hit = mark('neck_01', { onBody: c.clone().lerp(d, t) }, thick * 0.86, front.clone(), sideways, 0.056 * size, 0.0125, 0.030, 1.2, false);
    alter(hit.wound, null, null, true);                                                        // the jets come from `gush`
    bleed('neck_01', hit, 0.10, 0.5, 6);
    const chest = homeOf('spine_03').lerp(homeOf('neck_01'), 0.8).add(a.set(0, 0, 0.12 * size * person.girth));
    paint.soakFrom('spine_03', chest, chest, new THREE.Vector3(0, 0, 1), 0.24, 0.16);
    blood.spray(hit.at, swing, front, 0.6 + 0.4 * power, 'slit');
    weapon?.coat.add(0.35);
    bleedOut(true, random(8.5, 11.5) / Math.max(person.power, 0.8) ** 0.2);
  }

  /** A blade that is drawn over his throat, also a slow one. Returns 1 when it opens, and a bit more than 0 when it touches. */
  function draw(path, weapon, seconds) {
    if (state === 'dead' || gone.has('neck_01') || ends.neck_01 || !isNear(path.to)) return 0;
    place('neck_01', c);
    place('head', d);
    const thick = 0.07 * size * person.girth;
    const near = closest(path.from, path.to, c, d);
    const front = b.set(0, 0, 1).transformDirection(matrix.multiplyMatrices(bones.neck_01.matrixWorld, restInverse.neck_01));
    const out = a.subVectors(near.onBlade, near.onBody);
    if (near.gap > thick + 0.012 || out.dot(front) < near.gap * 0.1) {
      pulled = Math.max(pulled - seconds * 0.08, 0);
      touches = 0;
      return 0;
    }
    const axis = d.sub(c).normalize();
    const speed = path.speedAt(near.onBlade, new THREE.Vector3()).sub(neckSpeed); // how it moves over his skin
    speed.addScaledVector(axis, -speed.dot(axis));
    if (speed.length() < 0.08) return 0.1;
    pulled += Math.min(speed.length(), 2.5) * seconds;
    if (++touches < 3 || pulled < SLIT_AFTER) return 0.25;
    pulled = touches = 0;
    const again = state === 'dying' && dying.throat;
    if (again && lived - (cutAt.slit ?? -9) < 1.2) return 0.25;
    cutAt.slit = lived;
    slit({ onBody: near.onBody.clone(), onBlade: near.onBlade.clone() }, thick, speed.normalize(), 0.6, weapon);
    return 1;
  }

  // ---------------------------------------------------------------- grabbing and ripping

  /** The part of him that a hand gets there, or null. `limbs_` is how much rather you want an arm or a leg than his body. */
  function partAt(at, reach, limbs_ = 1) {
    let best = null;
    const look = (first, thick_, weight, second) => {
      a.subVectors(d, c);
      const t = THREE.MathUtils.clamp(b.subVectors(at, c).dot(a) / Math.max(a.lengthSq(), 1e-6), 0, 1);
      const far = b.copy(c).addScaledVector(a, t).distanceTo(at);
      const isFinger = kindOf(first) === 'finger';
      if (isFinger && far > 0.032) return false;       // you only get a finger when you really go for it
      if (far - thick_ * 2.2 > reach) return false;
      const thick = Math.max(skinAt(first, second, thick_, at), thick_ * 0.8), gap = far - thick;
      const aim = isFinger ? far * 11 + 0.3 : far / thick * (kindOf(first) === 'hand' ? 1.3 : 1) * (first === 'neck_01' ? 0.62 : 1) * (/^(spine|pelvis|clavicle)/.test(first) || (limbs_ < 2.3 && first.startsWith('thigh')) ? limbs_ : 1); // how close to the middle of this part your hand is. His throat is easy to get
      if (gap < reach && (!best || aim < best.aim)) best = { bone: first, gap, aim, at: b.clone() };
      return false;
    };
    eachPart(look);
    eachPart(look, FINGER_PARTS);
    return best;
  }

  /** The spot on him that is nearest to a hand, or null if nothing is in reach. */
  function near(at, reach, limbs_ = 1) {
    if (player || (brain && state !== 'dead')) return null; // you can't grab another player, and the Minotaur is much too strong
    const inner = insideNear(at);
    if (inner) return { gap: -0.1, take: (hand) => take(hand, at, inner) };
    let best = partAt(at, reach, limbs_);
    for (const piece of pieces) {
      const spot = piece.near(at, reach);
      if (spot && (!best || spot.gap < best.gap)) best = spot;
    }
    if (!best) return null;
    return { gap: best.gap, take: (hand) => take(hand, at, best) };
  }

  /** A hand takes hold of him, or of a part that came off. Returns the hold; move its `at` along with your hand. */
  function take(hand, handAt, spot) {
    rescue();
    const hold = {
      hand, at: new THREE.Vector3(), offset: new THREE.Vector3(), bone: spot.bone ?? null, piece: spot.piece ?? null,
      pulling: 0, torn: 0, bending: 0, cracked: false, link: null,
      get owner() { return enemy; },
      letGo() { drop(hold); },
    };
    if (spot.inside || spot.gut) return reachIn(hold, handAt, spot);
    if (hold.piece) {
      hold.offset.lerpVectors(spot.a.at, spot.b.at, spot.t).sub(handAt).multiplyScalar(0.35); // the grip closes most of the gap
      hold.at.copy(handAt).add(hold.offset);
      hold.link = { a: spot.a, b: spot.b, t: spot.t, at: hold.at };
      hold.piece.hold(hold.link, hand);
      loose_.push(hold);
      return hold;
    } else {
      wake();
      const [from, to] = flesh.ends(hold.bone);
      const end = to.on ? to : from;
      hold.at.copy(spot.at);
      a.subVectors(end.at, from.at);
      const t = THREE.MathUtils.clamp(b.subVectors(spot.at, from.at).dot(a) / Math.max(a.lengthSq(), 1e-6), 0, 1);
      hold.link = { a: from, b: end, t: end === from ? 0 : t, at: hold.at.clone() };
      if (hand?.getWorldQuaternion && !brain) { // your hand turns him too: what is close to it stays the way you grabbed it
        const trunk = /spine|clavicle|pelvis/.test(hold.bone), neck_ = /neck|head/.test(hold.bone);
        const strong = trunk ? { chest: 0.13, neck: 0.11, shoulder_l: 0.11, shoulder_r: 0.11, pelvis: 0.07, hip_l: 0.05, hip_r: 0.05, top: 0.04 }
          : neck_ ? { neck: 0.20, top: 0.20, chest: 0.05, shoulder_l: 0.05, shoulder_r: 0.05 }
            : { [from.name]: 0.26, [end.name]: 0.26 };                    // an arm or a leg lies firmly in your hand
        hold.link.grip = { firm: trunk ? 0.012 : 0.022, turn: new THREE.Quaternion(), start: hand.getWorldQuaternion(new THREE.Quaternion()).invert(), list: Object.entries(strong).filter(([name]) => flesh.points[name]?.on).map(([name, much]) => [flesh.points[name], flesh.points[name].at.clone().sub(spot.at), much]) };
        if (halved) firmHalf(hold.link);
      }
      flesh.holds.push(hold.link);
      holds.push(hold);
      if (state === 'waiting' && health > 0 && !puppet) enter('hunting');
      if (state === 'rising') fall(); // he can't get up while you hold him
      pain = Math.max(pain, 0.35);
    }
    hold.offset.copy(hold.at).sub(handAt).multiplyScalar(0.35); // the grip closes most of the gap
    return hold;
  }

  // ---- reaching into him, when he is open: his organs come out in your hand
  const taken = new Set();     // what isn't in him any more. A half body has more kidneys and bowels in the lower half: Kidney2 and Bowels2
  const reaching = [];         // the hands that have something that is still in him: their hold has `inside` or `gut`
  let gutsUntil = -9;          // somebody just pulled at his bowels: they still move
  const LOOSE_AT = 0.07;       // this far you pull until it comes out
  /** What you can get at now: { key, at (in the room), way (out of him), reach }. */
  function insides() {
    const all = [];
    if (chest?.open > 0) {
      const way = new THREE.Vector3(0, 0, Math.sign(chestAt.z) || 1).transformDirection(matrix.multiplyMatrices(bones.spine_03.matrixWorld, restInverse.spine_03));
      if (chest.open < 0.55) all.push({ key: 'Ribs', at: chest.group.getWorldPosition(new THREE.Vector3()).addScaledVector(way, 0.09 * size), way, reach: 0.12 }); // first his ribs have to go
      else for (const key of ['Heart', 'LungL', 'LungR']) if (chest.organs[key]) all.push({ key, at: chest.placeOf(key, new THREE.Vector3()), way, reach: key === 'Heart' ? 0.12 : 0.13 });
    }
    if (halved) for (const [bone, keys] of [['spine_02', ['Heart', 'LungL', 'LungR']], ['pelvis', ['Kidney2', 'Bowels2']]]) {
      const key = keys.find((one) => !taken.has(one)), cut = key && stumps.find((one) => one.part === 'waist' && one.bone === bone && !one.piece);
      if (cut) all.push({ key, at: cut.at.clone().applyMatrix4(bones[bone].matrixWorld), way: cut.way.clone().transformDirection(bones[bone].matrixWorld), reach: 0.13 });
    }
    const skull = !taken.has('Brain') && brainIn();
    if (skull) all.push({ key: 'Brain', at: skull.localToWorld(skull.geometry.boundingSphere.center.clone()), way: UP.clone().transformDirection(skull.matrixWorld), reach: 0.11, mesh: skull });
    return all;
  }
  /** The brain that you see in his open head, also when that head came off. */
  function brainIn() {
    if (!topless) return null;
    for (const list of [caps, ...pieces.map((piece) => piece.caps)]) for (const { model } of list) {
      if (model.name !== 'StumpSkull') continue;
      let found = null;
      model.traverse((one) => { if (one.isMesh && one.material.name === 'Brain') found = one; });
      if (found) { if (!found.geometry.boundingSphere) found.geometry.computeBoundingSphere(); return found; }
    }
    return null;
  }
  /** What your hand gets in there: an organ, or a loop of his bowels that hangs out. */
  function insideNear(at) {
    let best = null;
    if (chest?.open > 0 || halved || topless) for (const one of insides()) {
      if (reaching.some((hold) => hold.inside?.key === one.key)) continue;
      const far = one.at.distanceTo(at);
      if (far > one.reach * size || a.subVectors(at, one.at).dot(one.way) < -0.045 * size) continue; // not through his back
      if (!best || far < best.far) best = { inside: one, far };
    }
    if (best) return best;
    ropesOf().forEach((one, n) => {
      if (!one || one.rope.held) return;
      one.rope.points.forEach((p, index) => { const far = p.at.distanceTo(at); if (index && far < 0.055 && (!best || far < best.far)) best = { gut: { one, n, index }, far }; });
    });
    return best;
  }
  const ropesOf = () => [guts, ...moreGuts];
  function reachIn(hold, handAt, { inside, gut }) {
    hold.at.copy(handAt);
    if (inside) hold.inside = { key: inside.key, start: handAt.clone().sub(inside.at) };
    else { hold.gut = gut; gut.one.rope.held = { index: gut.index, at: hold.at }; }
    reaching.push(hold);
    pain = 1;
    noise('squish', handAt, 0.7);
    return hold;
  }
  function letGoInside(hold) {
    reaching.splice(reaching.indexOf(hold), 1);
    if (hold.inside) chest?.pullAt(hold.inside.key);
    if (hold.gut) hold.gut.one.rope.held = null;
    hold.inside = hold.gut = null;
    hold.pulling = hold.torn = 0;
  }
  /** Your hand pulls at something inside him. */
  function moveInside() {
    const open = insides();
    for (const hold of [...reaching]) {
      if (hold.gut) {
        const { one, n, index } = hold.gut, { rope } = one, long = rope.points.length - 1;
        const pulls = Math.max(rope.first ? rope.first.distanceTo(hold.at) / (rope.gap * index) : 0, rope.last ? rope.last.distanceTo(hold.at) / (rope.gap * Math.max(long - index, 1)) : 0);
        hold.pulling = hold.torn = THREE.MathUtils.clamp((pulls - 0.8) * 2.5, 0, 1);
        if (rope.last && rope.last.distanceTo(hold.at) > rope.gap * Math.max(long - index, 1) * 1.15) freeGut(n, true);
        if (rope.first && rope.first.distanceTo(hold.at) > rope.gap * index * 1.15) { freeGut(n, false); hold.ripped = true; }
        continue;
      }
      const one = open.find(({ key }) => key === hold.inside.key);
      if (!one) { letGoInside(hold); continue; }                        // somebody else has it, or it fell out
      const by = new THREE.Vector3().subVectors(hold.at, one.at).sub(hold.inside.start), far = by.length() / (LOOSE_AT * size);
      hold.pulling = hold.torn = THREE.MathUtils.clamp(far, 0, 1);
      if (far < 1) { if (one.key !== 'Ribs') chest?.pullAt(one.key, by.multiplyScalar(0.8)); continue; }
      if (one.key === 'Ribs') { // they break, and his chest is open
        reaching.splice(reaching.indexOf(hold), 1);
        hold.inside = null;
        hold.ripped = true;
        openChest(chestAt.clone(), 0.62);
        noise('crunch', one.at, 1.2); tell('noise', 'crunch', one.at, 1.2, 1);
        blood.spray(one.at, one.way, one.way, 1, 'sever');
        blood.chunks(one.at, one.way, UP, 8, 0.013, 5);
        hurt('spine_03', 40, one.way, 0.6, true);
        continue;
      }
      const tag = newTag(), piece = takeOut(one.key, tag, hold.at.clone());
      if (!piece) { letGoInside(hold); continue; }
      tell('organ', one.key, tag, hold.at);
      reaching.splice(reaching.indexOf(hold), 1);
      const spot = piece.near(hold.at, 9);
      hold.inside = null;
      hold.piece = piece;
      hold.link = { a: spot.a, b: spot.b, t: spot.t, at: hold.at };
      hold.pulling = 0;
      hold.ripped = true;
      piece.hold(hold.link, hold.hand);
      loose_.push(hold);
    }
  }
  /** One end of his hanging bowels comes loose. */
  function freeGut(n, end) {
    const one = ropesOf()[n];
    if (!one || (end ? one.torn : one.free)) return;
    if (end) one.torn = true; else one.free = true;
    one.rope[end ? 'last' : 'first'] = null;
    gutsUntil = lived + 5;
    tell('gut', n, end);
    const { at } = one.rope.points.at(end ? -1 : 0);
    noise('squish', at, 1);
    hush(() => { blood.spray(at, UP, UP, 0.5, 'stab'); blood.chunks(at, UP, UP, 3, 0.012, 1); });
  }
  /** An organ comes out of him. `at` is where the hand has it. */
  function takeOut(key, tag, at) {
    const name = key.replace(/\d/, ''), model = gore?.getObjectByName(name === 'Brain' ? 'WholeBrain' : name);
    if (taken.has(key) || !ORGANS[name] || !model?.isMesh || pieces.length > 30) return null;
    if (key === 'Brain') { const mesh = brainIn(); if (mesh) mesh.visible = false; }
    taken.add(key);
    chest?.take(key);
    const from = { Brain: 'head', Kidney: 'pelvis', Bowels: 'pelvis' }[name] ?? 'spine_03';
    const turned = new THREE.Matrix4().extractRotation(matrix.multiplyMatrices(bones[from].matrixWorld, restInverse[from])).setPosition(at);
    const piece = makeOrgan({ scene, model, name, place: turned, speed: new THREE.Vector3(), size, floorAt, tag });
    pieces.push(piece);
    noise('rip', at, 0.9, 1.1);
    noise('squish', at, 1);
    const out = a.subVectors(at, place(from, b)).normalize().clone();
    hush(() => { blood.spray(at, out, UP, 1, 'sever'); blood.chunks(at, out, UP, 6, 0.012, 1); blood.pool(at.x, at.z, 0.6); });
    if (puppet || state === 'dead') return piece;
    pain = 1;
    voice('pain', 1.4);
    if (key === 'Heart' || !(chest?.organs.LungL || chest?.organs.LungR)) bleedOut(false, key === 'Heart' ? 1.6 : 3.2, { bone: bones.spine_03, local: at.clone().applyMatrix4(new THREE.Matrix4().copy(bones.spine_03.matrixWorld).invert()), outward: out.clone().transformDirection(new THREE.Matrix4().copy(bones.spine_03.matrixWorld).invert()) });
    else lose(30);
    return piece;
  }

  /** Half a body lies firmly in your hand: only what belongs to that half turns with it. */
  function firmHalf(link) {
    if (!link?.grip) return;
    link.grip.list = link.grip.list.filter(([p]) => !!p.low === !!link.a.low);
    for (const one of link.grip.list) one[2] = Math.max(one[2], 0.30);
    link.grip.firm = 0.03;
  }

  /** He was sinking into the floor already, but somebody takes him: he stays. */
  function rescue() {
    keptAt = lived;
    if (sinking <= 0) return;
    sinking = 0;
    asleep = false;
    body.position.y = 0;
    for (const piece of pieces) piece.sink(0);
    body.updateMatrixWorld(true);
  }

  /** Something went wrong for a moment, and a number isn't a number any more: his joints go back to where his bones were. */
  function mend() {
    for (const p of flesh?.list ?? []) {
      if (Number.isFinite(p.at.x + p.at.y + p.at.z + p.old.x + p.old.y + p.old.z)) continue;
      p.at.copy(Number.isFinite(p.anim.x + p.anim.y + p.anim.z) ? p.anim : a.copy(body.position).setY(1));
      p.old.copy(p.at);
    }
    for (const spot of [body.position, going, wasAt]) if (!Number.isFinite(spot.x + spot.y + spot.z)) spot.set(0, 0, 0);
  }

  function drop(hold) {
    if (reaching.includes(hold)) return letGoInside(hold);
    if (loose_.includes(hold)) loose_.splice(loose_.indexOf(hold), 1);
    if (hold.piece) { hold.piece.holds = hold.piece.holds.filter((one) => one !== hold.link); hold.piece.still = 0; } // it falls, also when your hand was very still
    else {
      flesh.holds = flesh.holds.filter((one) => one !== hold.link);
      const i = holds.indexOf(hold);
      if (i >= 0) holds.splice(i, 1);
      if (!holds.length && state !== 'dead' && state !== 'crawling' && !puppet) {
        const { pelvis, ankle_l, ankle_r } = flesh.points;
        const speed = going.length();
        const lifted = Math.min(ankle_l.at.y, ankle_r.at.y) > 0.24 * size || pelvis.at.y > pelvis.anim.y + 0.2 * size;
        if (speed > THROWN_AT || (isUp() && lifted)) fall(THREE.MathUtils.clamp((speed - THROWN_AT) / 3, 0, 1));
        else if (isUp()) reacting = 0.35;
      }
    }
    hold.link = null;
  }

  /** The bone that comes off when you pull at this one. His chest, belly and hips stay together. */
  function ripsAt(bone) {
    const kind = kindOf(bone);
    if (kind === 'finger') return bone.replace(/_0\d/, '_01');
    if (kind === 'neck') return 'neck_01';
    return PARTS[kind] ? bone : null;
  }

  /** One hand on his chest and one on his hips: pull hard enough, and he tears in half. */
  function pullApart(seconds) {
    if (halved || brain) return;
    const hands = holds.filter((hold) => !hold.blade && hold.link);
    const up = hands.find((hold) => /^(spine_0[23]|clavicle_[lr])$/.test(hold.bone)), down = hands.find((hold) => /^(pelvis|spine_01)$/.test(hold.bone));
    const last = wear.waist ?? 0;
    if (!up || !down) { if (last > 0 && last < 0.9) wear.waist = Math.max(last - seconds * 0.05, 0); return; }
    a.lerpVectors(up.link.a.home, up.link.b.home, up.link.t);
    b.lerpVectors(down.link.a.home, down.link.b.home, down.link.t);
    const more = up.at.distanceTo(down.at) - a.distanceTo(b);                        // how much further apart your hands are than these places on him
    const might = Math.min(mightOf(up), mightOf(down), 3);
    const pulling = THREE.MathUtils.clamp((more - (might > 1 ? 0.25 : 0.05)) / 0.22, 0, 1);
    up.pulling = down.pulling = Math.max(up.pulling, pulling);
    wear.waist = Math.max(last + pulling * might * seconds / (PARTS.waist.pull * person.girth * (state === 'dead' ? 0.7 : 1)), 0);
    up.torn = down.torn = Math.min(wear.waist, 1);
    if (puppet || !pulling) return;
    pain = 1;
    for (const step of [0.3, 0.5, 0.7, 0.88]) if (last < step && wear.waist >= step) tear('spine_01', step);
    if (wear.waist < 1) return;
    place('spine_01', c);
    halve('spine_01', c.clone().lerp(place('spine_02', d), 0.4), a.subVectors(up.at, down.at).normalize().clone(), a.clone().multiplyScalar(1.4), true);
  }

  /** How many times stronger than you the hand is that holds him there. */
  const mightOf = (hold) => hold.hand?.userData?.strong ?? 1;
  let hung = 0;                // how long he hangs in the air already

  function pull(seconds) {
    pullApart(seconds);
    hung = lifting > 0.7 ? hung + seconds : 0;
    const yours = holds.filter((hold) => !hold.blade).length;
    for (const hold of [...holds]) {
      if (hold.blade || !holds.includes(hold)) continue; // your other hand just tore it off
      const bone = ripsAt(hold.bone);
      if (!bone || !hold.link) { if (!/spine|pelvis|clavicle/.test(hold.bone)) hold.pulling = 0; continue; }
      hold.pulling = 0;
      // How hard you pull: how far your hands are ahead of him, and how far he is dragged away from where he wants to be.
      const { a: from, b: to, t } = hold.link;
      const apart = Math.max(flesh.stretch(hold.link) - (hold.link.sinks ?? 0) - (hold.link.lag ?? 0), 0) * 2.4;
      const dragged = state === 'dead' || state === 'down' ? 0 : a.lerpVectors(from.goal, to.goal, t).distanceTo(hold.at) - 0.3 - (yours < 2 ? 0.8 * (SLACK[kindOf(hold.bone)] ?? 0) * size : 0); // walking with him by the hand doesn't tear his arm off
      const alone = yours < 2;
      hold.pulling = THREE.MathUtils.clamp((Math.max(apart, dragged * (alone ? 1 : 1.6)) - (alone ? 0.14 : 0.06) - (hold.bone === 'neck_01' && !holds.some((one) => !one.blade && /spine|pelvis|clavicle|arm|head/.test(one.bone)) ? 0.22 : 0)) / 0.3, 0, alone ? 0.7 : 1);
      const { pull: need } = PARTS[kindOf(bone)];
      const last = wear[bone] ?? 0, might = mightOf(hold);
      if (might > 1) { // Bigfoot: with two hands it comes off at once, and one hard yank is enough while he isn't up in the air
        const yank = hung < 0.4 ? THREE.MathUtils.clamp(((hold.hand.userData.jerk ?? 0) - YANKS) / 1.2, 0, 1) : 0;
        hold.pulling = Math.max(alone ? 0 : (hold.pulling - 0.2) / 0.8, yank);
        wear[bone] = Math.max(last + (hold.pulling + 2 * yank) * might * seconds / (need * person.girth) - (hold.pulling ? 0 : seconds * 0.3), 0);
      } else wear[bone] = Math.max(last + (hold.pulling * seconds) / (need * person.girth) - (hold.pulling ? 0 : seconds * 0.01), 0);
      hold.torn = Math.min(wear[bone], 1);
      if (puppet) continue;                            // his own headset does the rest
      if (hold.pulling > 0.2) pain = 1;
      // the skin tears open at the joint before it comes off
      for (const step of [0.4, 0.62, 0.82]) {
        if (last < step && wear[bone] >= step) tear(bone, step);
      }
      if (wear[bone] >= 1) {
        a.subVectors(hold.at, place(bone, b)).normalize();
        sever(bone, null, a.multiplyScalar(1.6), true);
      }
    }
  }

  function tear(bone, how) {
    report('tear', bone, how);
    hush(() => tearNow(bone, how));
  }
  function tearNow(bone, how) {
    place(bone, a);
    const outward = b.set(random(-1, 1), random(-0.4, 0.4), random(-1, 1)).normalize();
    const waist = bone === 'spine_01', thick = waist ? 0.14 * size * person.girth : PARTS[kindOf(bone)].bone === 'Finger' ? 0.01 : 0.05 * size;
    if (waist) { // his belly opens
      const front = new THREE.Vector3(random(-0.7, 0.7), 0, 1).normalize().transformDirection(matrix.multiplyMatrices(bones.spine_01.matrixWorld, restInverse.spine_01));
      c.copy(a); place('spine_02', d);
      const hit = mark('spine_01', { onBody: a.clone().lerp(d, 0.35) }, thick, front, sideways, 0.05 + 0.05 * how, 0.008 + 0.012 * how, 0.03, 0.5 + 0.5 * how, false, 'cut');
      bleed('spine_01', hit, 0.08 + 0.1 * how, 0.5, 5);
      blood.spray(hit.at, front, front, 0.5 + 0.4 * how, 'sever');
      noise('rip', hit.at, 0.8 + 0.4 * how);
      if (!puppet) { health -= 9; voice('pain', 1.2); if (health <= 0) die(); }
      return;
    }
    noise('rip', a, 0.35 + 0.5 * how, bone.includes('01_') ? 1.4 : 1);
    const at = a.clone().addScaledVector(outward, thick);
    matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone]);
    const way = new THREE.Vector3().crossVectors(outward, UP).normalize();
    wounds.add(bones[bone], restInverse[bone], at.clone().addScaledVector(way, -thick * 0.9).applyMatrix4(matrix), at.clone().addScaledVector(way, thick * 0.9).applyMatrix4(matrix),
      outward.clone().transformDirection(matrix), Math.min(thick * 0.16, 0.008) * (0.6 + how), 0.010, 0.4 + how * 0.5, false);
    const inRest = at.clone().applyMatrix4(matrix), outRest = outward.clone().transformDirection(matrix);
    soak.soakFrom(bone, inRest, inRest, outRest, 0.03 + 0.05 * how, 0.6);
    for (let i = 0; i < 2; i++) soak.stream(inRest, outRest, 0.0035, random(0.08, 0.25));
    blood.spray(at, outward, outward, 0.2 + 0.35 * how, 'punch');
    if (!puppet) health -= 2;
  }

  // ---------------------------------------------------------------- losing a part

  const bonesPast = {};
  /** Every bone that hangs on this one. */
  function past(name) {
    if (!bonesPast[name]) {
      bonesPast[name] = new Set();
      bones[name].traverse((bone) => { if (bone.name !== name && bone.isBone) bonesPast[name].add(bone.name); });
    }
    return bonesPast[name];
  }

  const NEXT = { upperarm: 'lowerarm', lowerarm: 'hand', hand: 'middle_01', thigh: 'calf', calf: 'foot', foot: 'ball' };
  function farEnd(name) {
    const [, bone, s] = name.match(/^(.*?)(?:_([lr]))?$/);
    if (kindOf(name) === 'finger') return bones[name.replace(/_01/, '_02')];
    if (kindOf(name) === 'neck') return bones.head;
    return bones[`${NEXT[bone]}_${s}`];
  }

  /**
   * A part comes off. `bone` is where it breaks, and `at` the place in the room where the cut goes through it,
   * or null when it comes off at the joint. `fly` is the speed it gets.
   */
  function sever(bone, at, fly, ripped = false, tilt = null, kind = kindOf(bone)) {
    const skull = kind === 'skull';
    if (gone.has(bone) || (ends[bone] && !at) || !skeleton || (skull && topless)) return false;
    const limb = player && kind !== 'finger' && at ? limbs?.along(bone, a.copy(at).applyMatrix4(matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone]))) : null;
    if (limb) { ask('limb', limb.limb, limb.along); return false; } // a player goes on without it, and grows it back
    if (player) { // the rest he only loses when he dies
      pending = { at: lived, run: () => sever(bone, at?.clone(), fly.clone(), ripped, tilt, kind) };
      fly = fly.clone();
      if (skull || kind === 'neck') ask('hurt', 'neck_01', 999, UP, 0);
      return false;
    }
    const { start, way, long } = limbOf(bone, skull);
    // where the cut goes, in the rest pose
    let along = 0.07;
    if (at) {
      a.copy(at).applyMatrix4(matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone]));
      along = THREE.MathUtils.clamp(a.sub(start).dot(way) / long, skull ? 0.42 : 0.1, skull ? 0.82 : 0.9);
      if (ends[bone]) along = Math.min(along, b.copy(ends[bone]).applyMatrix4(rest[bone]).sub(start).dot(way) / long - 0.1);
      if (along < 0.1) return false;
    }
    const flat = way.clone();
    if (tilt && skull && tilt.y < 0) tilt = tilt.clone().negate();
    if (tilt) flat.addScaledVector(b.copy(tilt).transformDirection(matrix.copy(bones[bone].matrixWorld).invert().premultiply(rest[bone])), 0.45).normalize();
    const tag = newTag(), stands = stiff;
    fly = fly.clone();
    if (!hush(() => severAt(bone, along, flat, fly, ripped, kind, tag))) return false;
    tell('sever', bone, along, flat, fly, ripped, kind, tag, Math.max(stands, 0));
    return true;
  }

  function limbOf(bone, skull) {
    const start = homeOf(bone);
    const far = skull ? start.clone().add(new THREE.Vector3(0, 0.185 * size, 0.01)) : homeOf(farEnd(bone).name);
    const way = far.clone().sub(start), long = way.length();
    return { start, far, way: way.normalize(), long };
  }

  /** The same, with the cut given in the rest pose, so it is exactly the same for everybody. */
  function severAt(bone, along, flat, fly, ripped, kind, tag) {
    const skull = kind === 'skull';
    if (gone.has(bone) || !skeleton || (skull && topless)) return false;
    const part = PARTS[kind];
    const { start, far, way, long } = limbOf(bone, skull);
    const middleOfBone = kind !== 'finger' && kind !== 'neck' && !skull && along > 0.2;
    const cutAt = start.clone().addScaledVector(way, long * along);

    // --- split every layer: skin, clothes, shoes, hair
    const beyond = new Set();
    const mine = new Set(skull ? [] : [bone, ...past(bone)]);
    skeleton.bones.forEach((one, i) => { if (!skull && past(bone).has(one.name)) beyond.add(i); });
    const number = skeleton.bones.findIndex((one) => one.name === bone);
    const skinEdge = [];
    const otherEdge = [];
    const cutOff = [];
    for (const mesh of meshes) {
      const triangles = cutMesh(mesh, beyond, number, cutAt, flat, mesh.material.name === 'Skin' ? skinEdge : otherEdge);
      if (triangles) cutOff.push([mesh, triangles]);
    }
    if (!cutOff.length) return false;
    const guess = { finger: 0.009, hand: 0.03, lowerarm: 0.038, upperarm: 0.052, foot: 0.04, calf: 0.05, thigh: 0.085, neck: 0.062, skull: 0.075 }[kind] * size;
    const edge = measureEdge(skinEdge.length > 8 ? skinEdge : otherEdge, flat, guess, cutAt);
    const thick = (edge.wide + edge.deep) / 2;

    // --- the part itself, with its own physics
    const [, limb, s] = bone.match(/^(.*?)(?:_([lr]))?$/);
    const world = (point, name) => point.clone().applyMatrix4(matrix.multiplyMatrices(bones[name].matrixWorld, restInverse[name]));
    const chain = [world(cutAt, bone)];
    const names = [];
    const thicks = [Math.max(thick * 0.8, 0.006)];
    let next = bone;
    const lastEnd = (name) => (ends[name] ? ends[name].clone().applyMatrix4(bones[name].matrixWorld) : null);
    if (kind === 'finger') {
      chain.push(place(bone.replace('_01', '_03'), new THREE.Vector3()).lerp(chain[0], -0.35));
      names.push(bone);
      thicks.push(0.006);
    } else if (skull) {
      chain.push(world(far.clone().lerp(cutAt, -0.05), 'head'));
      names.push('head');
      thicks[0] = 0.045 * size;
      thicks.push(0.05 * size);
    } else if (kind === 'neck') {
      chain.push(world(b.setFromMatrixPosition(rest.head).setY(b.y + 0.12 * size), 'head'));
      names.push(bone);
      thicks[0] = 0.05 * size;
      thicks.push(0.085 * size);
    } else {
      for (let name = limb; name; name = NEXT[name]) {
        if (!PARTS[name]) break;
        next = `${name}_${s}`;
        if (gone.has(next)) break;
        names.push(next);
        const stop = lastEnd(next);
        const last = name === 'hand' ? place(`middle_02_${s}`, new THREE.Vector3()) : name === 'foot' ? place(`ball_${s}`, new THREE.Vector3()) : place(`${NEXT[name]}_${s}`, new THREE.Vector3());
        chain.push(stop ?? last);
        thicks.push({ upperarm: 0.045, lowerarm: 0.03, hand: 0.02, thigh: 0.06, calf: 0.045, foot: 0.03 }[name] * size);
        if (stop) break;
      }
    }
    const shorter = names.map((name) => (ends[name] ? THREE.MathUtils.clamp(ends[name].clone().applyMatrix4(rest[name]).distanceTo(homeOf(name)) / Math.max(homeOf(name).distanceTo(homeOf(farEnd(name).name)), 0.01), 0.1, 1) : 1));
    const follow = (name) => [...names].reverse().find((one) => one === name || past(one).has(name));
    const piece = new Piece({ scene, skeleton, chain, names, thick: thicks, follow, speed: fly, floorAt });
    for (const [mesh, triangles] of cutOff) {
      const off = pieceOf(mesh, triangles, piece.skeleton);
      if (mesh.morphTargetInfluences && (skull || kind === 'neck')) {
        off.geometry.morphAttributes = mesh.geometry.morphAttributes;
        off.geometry.morphTargetsRelative = mesh.geometry.morphTargetsRelative;
        off.updateMorphTargets();
        off.morphTargetInfluences = [0.5, 0.45];
      }
      piece.add(off);
    }
    piece.from = names.map((_, i) => (i === 0 ? along : 0)); // how much of each bone is in it
    piece.to = shorter;
    piece.tag = tag;
    pieces.push(piece);
    if (ripped) noise('rip', chain[0], 1.2, kind === 'finger' ? 1.4 : 0.95);
    if (ripped && kind === 'neck') pullSpine(piece, cutAt, flat, fly);

    // --- raw flesh with the broken bone, on both sides
    const cap = (type, outwards, holder, owner) => {
      const model = gore?.getObjectByName(`Stump${type}`)?.clone();
      if (!model) return;
      const x = edge.across.clone().multiplyScalar(skull ? outwards : 1), z = flat.clone().multiplyScalar(outwards);
      const y = new THREE.Vector3().crossVectors(z, x);
      const tall = thick;
      const bone = { finger: 1.5, hand: 1.7, foot: 1.5, neck: 1.2 }[kind] ?? 1.9; // how far the bone sticks out
      model.matrixAutoUpdate = false;
      model.matrix.makeBasis(x.multiplyScalar(edge.wide * 1.0), y.multiplyScalar(edge.deep * 1.0), z.multiplyScalar(tall)).setPosition(edge.middle).premultiply(restInverse[holder]);
      model.traverse((one) => {
        one.castShadow = one.receiveShadow = true;
        one.frustumCulled = false;
        if (/Bone|Marrow/.test(one.material?.name)) one.scale.z = outwards > 0 ? bone : bone * 0.55;
      });
      owner.attach(model, holder);
      return model;
    };
    const parent = skull || middleOfBone || kind === 'neck' && along > 0.5 ? bone : bones[bone].parent.name;
    // Everything that stuck out of the part that comes off now (from an earlier cut) goes along with it.
    for (let i = caps.length - 1; i >= 0; i--) {
      if (!mine.has(caps[i].bone)) continue;
      const [old] = caps.splice(i, 1);
      piece.attach(old.model, old.bone);
      piece.caps.push(old);
    }
    const onHim = cap(middleOfBone ? part.bone : part.stub, 1, parent, { attach: (object, name) => bones[name].add(object) });
    if (onHim) caps.push({ model: onHim, bone: parent });
    const onIt = cap(part.bone, -1, bone, piece);
    if (onIt) piece.caps.push({ model: onIt, bone });
    if (!skull) gashes.keepSides((name) => past(bone).has(name) || (name === bone && !middleOfBone));
    const wounded = gashes.takeOff((slot) => (skull ? slot.bone === 'head' && a.copy(slot.middle).sub(cutAt).dot(flat) > 0 : past(bone).has(slot.bone) || (slot.bone === bone && a.copy(slot.middle).sub(cutAt).dot(flat) > 0)), piece.skeleton);
    if (wounded) piece.add(wounded);
    wounds.addStump(edge.middle, flat, Math.max(thick, 0.008));
    // the clothes above it soak full, and it runs over his skin
    if (kind !== 'finger') {
      const around = soak.nearest(edge.middle, bone) ?? soak.nearest(edge.middle);
      for (let i = 0; i < 5; i++) {
        const angle = i / 5 * 6.28, out = edge.across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(new THREE.Vector3().crossVectors(flat, edge.across), Math.sin(angle)).normalize();
        const spot = edge.middle.clone().addScaledVector(out, thick * 0.9).addScaledVector(flat, -0.015);
        if (i < 3) soak.soakFrom(around?.part.bone ?? bone, spot, spot, out, 0.05 + thick * 1.3, 0.35);
        soak.stream(spot, out, 0.005, random(0.12, 0.5));
      }
    }

    // --- what it does to him
    if (skull) topless = true;
    else for (const name of past(bone)) gone.add(name);
    if (!skull) for (const part_ of soak.parts) if (past(bone).has(part_.bone) || (part_.bone === bone && !middleOfBone)) part_.gone = true;
    if (middleOfBone) ends[bone] = cutAt.clone().applyMatrix4(restInverse[bone]);
    else if (!skull) gone.add(bone);
    if (kind !== 'finger' && !skull) flesh.lose(bone, middleOfBone ? cutAt : null);
    for (let i = stumps.length - 1; i >= 0; i--) if (mine.has(stumps[i].bone)) stumps.splice(i, 1); // it was further down the same limb
    const jets = [{}, {}];
    stumps.push({ jets, bone: parent, at: edge.middle.clone().applyMatrix4(restInverse[parent]), way: flat.clone().transformDirection(restInverse[parent]), part: kind, thick, age: 0, wait: 0, bleed: part.bleed });
    const stump = stumps.at(-1);
    stumps.push({ jets: [{}, {}], piece, bone, at: edge.middle.clone().applyMatrix4(restInverse[bone]), way: flat.clone().negate().transformDirection(restInverse[bone]), part: kind, thick, age: 0, wait: 0, bleed: 0 });
    losing = stumps.reduce((sum, one) => sum + one.bleed, 0);

    // whoever held that part now holds the loose part
    for (const hold of [...holds]) {
      if (!mine.has(hold.bone)) continue;
      flesh.holds = flesh.holds.filter((one) => one !== hold.link);
      holds.splice(holds.indexOf(hold), 1);
      const spot = piece.near(hold.at, 9);
      hold.piece = piece;
      hold.link = { a: spot.a, b: spot.b, t: spot.t, at: hold.at };
      hold.pulling = 0;
      hold.ripped = true;
      piece.hold(hold.link, hold.hand);
      loose_.push(hold);
    }

    const from = chain[0];
    const burst = b.copy(fly).normalize();
    blood.spray(from, burst, flat.clone().transformDirection(matrix.multiplyMatrices(bones[parent].matrixWorld, restInverse[parent])), Math.min(0.35 + thick * 11, 1.2), kind === 'finger' ? 'punch' : 'sever');
    const outOf = flat.clone().transformDirection(matrix.multiplyMatrices(bones[parent].matrixWorld, restInverse[parent]));
    if (kind === 'finger') blood.chunks(from, burst, outOf, 1, 0.005);
    else blood.chunks(from, burst, outOf, Math.round(6 + thick * 90), 0.010 + thick * 0.06, middleOfBone || ripped ? 4 : 2);
    if (/arm|hand/.test(kind)) holdOnto({ bone: bones[parent], local: stump.at, outward: stump.way }, bone, 14);
    pain = 1;
    if (puppet) return true;
    if (state !== 'dead') {
      health -= part.hurts;
      if (kind === 'neck' || skull || health <= 0) { if (skull) stiff = isUp() ? 0.5 : 0; die(); }
      else if (state === 'dying') dying.time += 1;
      else if (!canStand()) fall();
      else if (isUp() && kind !== 'finger') { play('Flinch', 0.07, 1); enter('hurt'); reacting = 0.6; }
    } else wake();
    return true;
  }

  /** Tear his head off, and his spine comes along: it hangs on the head. */
  function pullSpine(piece, cutAt_, flat, fly) {
    const vertebra = gore?.getObjectByName('Vertebra');
    let cord = null;
    gore?.traverse((one) => { if (one.material?.name === 'Flesh') cord ??= one.material; });
    if (!vertebra?.isMesh || !cord) return;
    const top = cutAt_.clone().add(new THREE.Vector3(0, -0.004, -0.018).multiplyScalar(size)), holder = piece.bones.find((one) => one.own.name === 'neck_01') ?? piece.bones[0];
    const local = top.applyMatrix4(restInverse[holder.own.name]);
    const down = flat.clone().negate().transformDirection(restInverse[holder.own.name]), front = new THREE.Vector3(0, 0, 1).transformDirection(restInverse[holder.own.name]);
    const spine = new Spine({ group: piece.group, vertebra, cord, size, floorAt });
    const at = new THREE.Vector3(), way = new THREE.Vector3(), look = new THREE.Vector3();
    const where = () => { at.copy(local).applyMatrix4(holder.own.matrixWorld); way.copy(down).transformDirection(holder.own.matrixWorld); look.copy(front).transformDirection(holder.own.matrixWorld); };
    where();
    spine.hang(at, way, fly);
    piece.spine = { spine, follow(seconds) { where(); spine.update(seconds, at, way, look); } };
    piece.spine.follow(0.001);
    const back = a.copy(at).addScaledVector(way, 0.12).clone();
    hush(() => { blood.spray(back, fly.clone().normalize(), way, 0.9, 'sever'); blood.chunks(back, fly.clone().normalize(), way, 10, 0.013, 5); });
    // his back has nothing left to hold it up
    if (!broken.spine) { flesh.snap('spine'); broken.spine = true; flesh.crooked = true; }
  }

  // ---- organs that fall out, one after the other
  const spills = [];
  /** `from` is the half they come out of, `at` and `way` the hole (in the rest pose), `list` which organs. */
  function spill(list, from, at, way, fly, tag) {
    list.forEach((name, i) => { if (taken.has(name)) return; taken.add(name); chest?.take(name); spills.push({ name, from, at: at.clone(), way: way.clone(), fly: fly.clone(), tag: tag + i + 1, wait: 0.04 + i * 0.13 }); });
  }
  function moveSpills(seconds) {
    for (const one of [...spills]) {
      if ((one.wait -= seconds) > 0) continue;
      spills.splice(spills.indexOf(one), 1);
      const model = gore?.getObjectByName(one.name);
      if (!model?.isMesh || pieces.length > 26) continue;
      const toRoom = new THREE.Matrix4().multiplyMatrices(bones[one.from].matrixWorld, restInverse[one.from]);
      const { at: [aside, up, front] } = ORGANS[one.name];
      const out = one.way.clone().transformDirection(toRoom);
      const start = one.at.clone().add(a.set(aside * 0.8, 0, front).multiplyScalar(size)).addScaledVector(one.way, 0.05 * size).applyMatrix4(toRoom);
      if (start.y < 0.05) start.y = 0.05;
      const turn_ = new THREE.Matrix4().extractRotation(toRoom).multiply(new THREE.Matrix4().makeRotationZ(random(-0.6, 0.6))).setPosition(start);
      const speed = out.multiplyScalar(random(0.5, 1.2)).addScaledVector(one.fly, 0.25).add(a.set(random(-0.5, 0.5), random(-0.1, 0.4), random(-0.5, 0.5)));
      const piece = makeOrgan({ scene, model, name: one.name, place: turn_, speed, size, floorAt, tag: one.tag });
      pieces.push(piece);
      noise('squish', start, 0.7);
      hush(() => { blood.spray(start, speed.clone().normalize(), UP, 0.55, 'stab'); blood.chunks(start, speed.clone().normalize(), UP, 3, 0.012, 1); blood.pool(start.x, start.z, 0.3); });
    }
  }

  /** He is cut or torn right through the middle. `at` is where, and `plane` which way the cut goes. */
  function halve(boneName, at, plane, fly, ripped = false) {
    if (halved || !skeleton) return false;
    if (player) {
      pending = { at: lived, run: () => halve(boneName, at, plane, fly, ripped) };
      ask('hurt', 'spine_02', 999, UP, 0);
      return false;
    }
    const spot = at.clone().applyMatrix4(matrix.copy(bones[boneName].matrixWorld).invert().premultiply(rest[boneName]));
    const flat = new THREE.Vector3(0, 1, 0);
    const lean = plane.clone().normalize().transformDirection(matrix);
    if (lean.y < 0) lean.negate();
    if (lean.y > 0.3) flat.addScaledVector(lean, 0.7).normalize();
    fly = fly.clone();
    const tag = newTag();
    if (!hush(() => halveAt(spot.y, flat, fly, ripped, tag))) return false;
    tell('halve', spot.y, flat, fly, ripped, tag);
    return true;
  }

  function halveAt(high_, flat, fly, ripped = false, tag = newTag()) {
    if (halved || !skeleton) return false;
    wake();
    const number = (name) => skeleton.bones.findIndex((one) => one.name === name);
    const low = homeOf('spine_01'), high = homeOf('spine_03');
    const cutAt = new THREE.Vector3(0, THREE.MathUtils.clamp(high_, low.y - 0.01, high.y - 0.02), low.z);
    const beyond = new Set(), here = new Set(['pelvis', 'spine_01', 'spine_02'].map(number));
    skeleton.bones.forEach((one, i) => { if (past('spine_02').has(one.name)) beyond.add(i); });
    const skinEdge = [], otherEdge = [];
    for (const mesh of meshes) cutMesh(mesh, beyond, here, cutAt, flat, mesh.material.name === 'Skin' ? skinEdge : otherEdge, { below: number('pelvis'), above: number('spine_02') });
    const edge = measureEdge(skinEdge.length > 14 ? skinEdge : otherEdge, flat, 0.14 * size, cutAt);
    halved = true;
    for (const slot of gashes.slots) if (slot && /^(pelvis|spine_0[12])$/.test(slot.bone)) slot.bone = a.copy(slot.middle).sub(cutAt).dot(flat) > 0 ? 'spine_02' : 'pelvis';
    gashes.keepSides((name) => name === 'spine_02' || past('spine_02').has(name));
    flesh.halve(edge.middle.clone().addScaledVector(flat, -0.02), edge.middle.clone().addScaledVector(flat, 0.02), 'pelvis', 'spine_02');
    for (const hold of holds) firmHalf(hold.link);
    const thick = (edge.wide + edge.deep) / 2;
    for (const [holder, outwards] of [['pelvis', 1], ['spine_02', -1]]) {
      const model_ = gore?.getObjectByName('StumpTorso')?.clone();
      if (model_) {
        const x = edge.across.clone().multiplyScalar(outwards), z = flat.clone().multiplyScalar(outwards), y = new THREE.Vector3().crossVectors(z, x);
        model_.matrixAutoUpdate = false;
        model_.matrix.makeBasis(x.multiplyScalar(edge.wide), y.multiplyScalar(edge.deep), z.multiplyScalar(thick * 0.8)).setPosition(edge.middle).premultiply(restInverse[holder]);
        model_.traverse((one) => { one.castShadow = one.receiveShadow = true; one.frustumCulled = false; });
        bones[holder].add(model_);
        caps.push({ model: model_, bone: holder });
      }
      stumps.push({ jets: [{}, {}], bone: holder, at: edge.middle.clone().applyMatrix4(restInverse[holder]), way: flat.clone().multiplyScalar(outwards).transformDirection(restInverse[holder]), part: 'waist', thick: 0.075, age: outwards > 0 ? 0 : 0.17, wait: 0, bleed: 0.5 });
      for (let i = 0; i < 6; i++) {
        const angle = i / 6 * 6.28, out = edge.across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(new THREE.Vector3().crossVectors(flat, edge.across), Math.sin(angle)).normalize();
        const place_ = edge.middle.clone().addScaledVector(out, thick * 0.95).addScaledVector(flat, -0.02 * outwards);
        if (i % 2) soak.soakFrom(holder === 'pelvis' ? 'pelvis' : 'spine_02', place_, place_, out, 0.16, 0.35);
        soak.stream(place_, out, 0.006, random(0.15, 0.5));
      }
    }
    wounds.addStump(edge.middle, flat, thick);
    // his bowels hang between the two halves, until they tear
    let gut = null;
    gore?.traverse((one) => { if (one.material?.name === 'Gut') gut = one.material; });
    if (gut) {
      const rope = new Rope({ count: 15, gap: 0.05 * size, thick: 0.016, damp: 0.985, floorAt });
      const from = edge.middle.clone().applyMatrix4(matrix.multiplyMatrices(bones.pelvis.matrixWorld, restInverse.pelvis));
      rope.hang(from, new THREE.Vector3(random(-0.1, 0.1), 0.02, random(-0.1, 0.1)));
      guts = { rope, tube: makeTube(rope, gut, 0.0145 * size), at: edge.middle.clone().add(b.set(0, 0, edge.deep * 0.45)), torn: false, first: new THREE.Vector3(), last: new THREE.Vector3() };
      scene.add(guts.tube.mesh);
      // and more of them hang out of both halves
      for (const [half, aside, count] of [['spine_02', -0.5, 11], ['spine_02', 0.4, 8], ['pelvis', 0.35, 10]]) {
        const loop = new Rope({ count, gap: 0.045 * size, thick: 0.016, damp: 0.985, floorAt });
        const start = edge.middle.clone().add(b.set(aside * edge.wide, 0, edge.deep * random(0, 0.5)));
        loop.hang(start.clone().applyMatrix4(matrix.multiplyMatrices(bones[half].matrixWorld, restInverse[half])), new THREE.Vector3(random(-0.2, 0.2), half === 'pelvis' ? 0.1 : -0.3, random(-0.2, 0.2)));
        const tube = makeTube(loop, gut, random(0.012, 0.0155) * size);
        scene.add(tube.mesh);
        moreGuts.push({ rope: loop, tube, half, at: start, first: new THREE.Vector3() });
      }
    }
    const isHigh = cutAt.y > homeOf('spine_02').y + 0.02 * size;
    spill(ripped || isHigh ? ['Bowels', 'Liver', 'Stomach', 'Heart', 'LungL', 'Kidney', 'LungR'] : ['Bowels', 'Stomach', 'Liver', 'Kidney'], 'spine_02', edge.middle, flat.clone().negate(), fly, tag);
    if (ripped) noise('rip', edge.middle.clone().applyMatrix4(matrix.multiplyMatrices(bones.pelvis.matrixWorld, restInverse.pelvis)), 1.4, 0.8);
    const middle_ = edge.middle.clone().applyMatrix4(matrix.multiplyMatrices(bones.pelvis.matrixWorld, restInverse.pelvis));
    const burst = fly.clone().normalize();
    blood.spray(middle_, burst, UP, 1.3, 'sever');
    blood.spray(middle_, burst, b.copy(burst).negate(), 1.2, 'sever');
    blood.chunks(middle_, burst, UP, 16, 0.018, 4);
    blood.pool(middle_.x, middle_.z, 1.2);
    for (const name of ['chest', 'neck', 'top', 'waist_high']) flesh.push(name, a.copy(fly).multiplyScalar(0.55).addScaledVector(UP, 0.8));
    if (puppet) return true;
    if (state !== 'dead') { // his upper half lives on for a moment
      health = Math.min(health, person.health * 0.2);
      state = 'hurt';
      const stump = stumps.at(-1);
      bleedOut(false, 11, { bone: bones[stump.bone], local: stump.at, outward: stump.way });
      dying.time = dying.lasts * DROPS_AT;
      dying.start = health / (1 - DROPS_AT);
      dying.fell = true;
    } else flesh.still = 0;
    return true;
  }

  const moreGuts = [];
  function moveGuts(seconds) {
    for (const { rope, tube, half, at, first, free } of moreGuts) {
      rope.first = free ? null : first.copy(at).applyMatrix4(matrix.multiplyMatrices(bones[half].matrixWorld, restInverse[half]));
      rope.update(seconds);
      tube.draw();
    }
    if (!guts) return;
    const { rope, tube, at, first, last } = guts;
    rope.first = guts.free ? null : first.copy(at).applyMatrix4(matrix.multiplyMatrices(bones.pelvis.matrixWorld, restInverse.pelvis));
    rope.last = guts.torn ? null : last.copy(at).applyMatrix4(matrix.multiplyMatrices(bones.spine_02.matrixWorld, restInverse.spine_02));
    rope.update(seconds);
    if (!guts.torn && rope.first && rope.first.distanceTo(last) > rope.gap * (rope.points.length - 1) * 1.12) {
      guts.torn = true;
      hush(() => blood.spray(last, UP, UP, 0.5, 'stab'));
    }
    tube.draw();
  }

  // ---------------------------------------------------------------- cutting up what already came off

  /** A blade goes through a part that lies around: then there are two. */
  function cutLoose(path, weapon) {
    if (!pieces.length || weapon.stuck) return 0;
    const saws = weapon.throttle > 0.5;
    for (const piece of pieces) {
      if (lived - (piece.cutAt ?? -9) < (saws ? SAWS_EVERY : 0.25)) continue;
      for (const [i, part] of piece.parts.entries()) {
        const near = closest(path.from, path.to, part.a.at, part.b.at);
        const thick = Math.max(Math.min(part.a.thick, part.b.thick), 0.012);
        if (near.gap > thick + (weapon.thick ?? 0) + 0.012) continue;
        const speed = path.speedAt(near.onBlade, new THREE.Vector3()), quick = saws ? 5 : speed.length();
        if (quick < (weapon.blunt ? SLOWEST_SMASH : SLOWEST_CUT)) continue;
        const power = Math.min(quick * (weapon.heft ?? 1) / 7, 1);
        piece.cutAt = lived;
        const at = near.onBody.clone();
        for (const p of [part.a, part.b]) p.old.addScaledVector(speed, -0.5 * piece.dt);
        piece.still = 0;
        blood.spray(at, a.copy(speed).normalize(), UP, 0.35 + 0.4 * power, weapon.blunt ? 'smash' : 'cut');
        if (power > 0.5) blood.chunks(at, a.copy(speed).normalize(), UP, 2, 0.008);
        if (piece.organ) { noise('squish', at, 0.6); blood.chunks(at, a.copy(speed).normalize(), UP, 4, 0.012, 1); return power * 0.6; }
        if (weapon.blunt || (weapon.slice ?? 1) < 0.3) return power * 0.6;
        piece.worn = (piece.worn ?? 0) + power * (saws ? 0.4 : weapon.slice ?? 1) / 0.42;
        if (piece.worn >= 1) {
          piece.worn = 0;
          chop(piece, i, at.distanceTo(part.a.at) / Math.max(part.long, 0.001), speed.multiplyScalar(0.25));
        }
        return power;
      }
    }
    return 0;
  }

  function chop(piece, index, t, fly) {
    const tags = [newTag(), newTag()], { tag } = piece;
    fly = fly.clone();
    if (!hush(() => chopAt(piece, index, t, fly, tags))) return false;
    tell('chop', tag, index, t, fly, ...tags);
    return true;
  }
  function chopAt(piece, index, t, fly, tags) {
    if (pieces.length > 15 || !piece.parts[index]) return false;
    const { name } = piece.parts[index], kind = kindOf(name);
    if (kind === 'finger' || kind === 'neck' || name === 'head' || piece.organ) return false;
    const start = homeOf(name), way = new THREE.Vector3().setFromMatrixPosition(rest[farEnd(name).name]).sub(start), long = way.length();
    way.normalize();
    // where the cut is in the rest pose: this stretch can already be shorter than the bone
    const from = piece.from?.[index] ?? 0, to = piece.to?.[index] ?? 1;
    const along = from + (to - from) * THREE.MathUtils.clamp(t, 0.14, 0.86);
    if ((to - from) * long < 0.07) return false;
    const cutAt = start.clone().addScaledVector(way, long * along);
    const beyond = new Set();
    piece.skeleton.bones.forEach((one, i) => { if (past(name).has(one.name)) beyond.add(i); });
    const number = piece.skeleton.bones.findIndex((one) => one.name === name);
    const skinEdge = [], otherEdge = [], off = [];
    const flesh_ = piece.group.children.filter((one) => one.isSkinnedMesh && one.userData.room);
    for (const mesh of flesh_) {
      const triangles = cutMesh(mesh, beyond, number, cutAt, way, mesh.material.name === 'Skin' ? skinEdge : otherEdge);
      if (triangles) off.push([mesh, triangles]);
    }
    if (!off.length) return false;
    const guess = { hand: 0.03, lowerarm: 0.038, upperarm: 0.052, foot: 0.04, calf: 0.05, thigh: 0.085 }[kind] * size;
    const edge = measureEdge(skinEdge.length > 8 ? skinEdge : otherEdge, way, guess, cutAt), thick = (edge.wide + edge.deep) / 2;
    const points = [piece.parts[0].a, ...piece.parts.map((part) => part.b)], names = piece.parts.map((part) => part.name);
    const place_ = piece.parts[index].a.at.clone().lerp(piece.parts[index].b.at, THREE.MathUtils.clamp(t, 0.14, 0.86));
    const make = (chain, thicks, list, speed) => new Piece({ scene, skeleton: piece.skeleton, chain, names: list, thick: thicks, follow: (bone) => [...list].reverse().find((one) => one === bone || past(one).has(bone)), speed, floorAt });
    const thin = Math.max(thick * 0.8, 0.012);
    const nearOne = make([...points.slice(0, index + 1).map((p) => p.at), place_], [...points.slice(0, index + 1).map((p) => p.thick), thin], names.slice(0, index + 1), fly.clone().multiplyScalar(0.4));
    const farOne = make([place_, ...points.slice(index + 1).map((p) => p.at)], [thin, ...points.slice(index + 1).map((p) => p.thick)], names.slice(index), fly.clone().addScaledVector(UP, 0.6));
    nearOne.from = (piece.from ?? names.map(() => 0)).slice(0, index + 1);
    nearOne.to = (piece.to ?? names.map(() => 1)).slice(0, index + 1);
    farOne.from = (piece.from ?? names.map(() => 0)).slice(index);
    farOne.to = (piece.to ?? names.map(() => 1)).slice(index);
    [nearOne.tag, farOne.tag] = tags;
    nearOne.to[index] = along;
    farOne.from[0] = along;
    for (const [mesh, triangles] of off) farOne.add(pieceOf(mesh, triangles, farOne.skeleton));
    for (const mesh of [...piece.group.children]) {
      const more = mesh.isSkinnedMesh && mesh.userData.wounds ? shareWounds(mesh, (wound) => past(name).has(wound.bone) || (wound.bone === name && c.copy(wound.middle).sub(cutAt).dot(way) > 0), (one) => past(name).has(one), farOne.skeleton) : null;
      if (more) farOne.add(more);
    }
    for (const mesh of [...piece.group.children]) if (mesh.isSkinnedMesh) { mesh.bind(nearOne.skeleton, new THREE.Matrix4()); nearOne.add(mesh); }
    for (const old of piece.caps) { // what was on it stays on the right half
      const where = b.setFromMatrixPosition(old.model.matrix).applyMatrix4(rest[old.bone]).sub(cutAt).dot(way);
      const owner = past(name).has(old.bone) || (old.bone === name && where > 0) ? farOne : nearOne;
      owner.attach(old.model, old.bone);
      owner.caps.push(old);
    }
    for (const [owner, outwards] of [[nearOne, 1], [farOne, -1]]) {
      const model_ = gore?.getObjectByName(`Stump${PARTS[kind].bone}`)?.clone();
      if (!model_) continue;
      const x = edge.across.clone(), z = way.clone().multiplyScalar(outwards), y = new THREE.Vector3().crossVectors(z, x);
      model_.matrixAutoUpdate = false;
      model_.matrix.makeBasis(x.multiplyScalar(edge.wide), y.multiplyScalar(edge.deep), z.multiplyScalar(thick)).setPosition(edge.middle).premultiply(restInverse[name]);
      owner.attach(model_, name);
      owner.caps.push({ model: model_, bone: name });
      stumps.push({ jets: [{}, {}], piece: owner, bone: name, at: edge.middle.clone().applyMatrix4(restInverse[name]), way: way.clone().multiplyScalar(outwards).transformDirection(restInverse[name]), part: kind, thick, age: 0.4, wait: 0, bleed: 0 });
    }
    // whoever holds it keeps the half that is in his hand
    for (const link of [...piece.holds]) {
      const spots = [nearOne, farOne].map((one) => one.near(link.at, 9)).sort((x, y) => x.gap - y.gap);
      Object.assign(link, { a: spots[0].a, b: spots[0].b, t: spots[0].t });
      spots[0].piece.hold(link, link.hand);
      const hold = loose_.find((one) => one.link === link);
      if (hold) hold.piece = spots[0].piece;
    }
    for (let i = stumps.length - 1; i >= 0; i--) if (stumps[i].piece === piece) stumps.splice(i, 1);
    pieces.splice(pieces.indexOf(piece), 1, nearOne, farOne);
    scene.remove(piece.group);
    piece.skeleton.dispose();
    blood.spray(place_, a.copy(fly).normalize(), UP, 0.7, 'sever');
    blood.chunks(place_, a.copy(fly).normalize(), UP, 4, 0.010, 2);
    return true;
  }

  /** Blood that pumps out of every place where a part came off. A thicker part bleeds more. */
  function pump(seconds) {
    for (const stump of stumps) {
      stump.age += seconds;
      stump.wait -= seconds;
      const alive = state !== 'dead' && !stump.piece, neck = stump.part === 'neck';
      const strength = stump.piece ? Math.exp(-stump.age * 1.1) * 0.5 : neck ? Math.exp(-stump.age * 0.26) * 1.15
        : alive ? 0.5 + 0.5 * Math.exp(-stump.age * 0.12) : Math.exp(-stump.age * 0.25) * 0.45;
      if (strength < 0.03 || (stump.piece && stump.age > 5)) { stump.jets.forEach(blood.stopJet); continue; }
      const wide = THREE.MathUtils.clamp(stump.thick / 0.06, 0.12, 1.4);
      const beat = Math.max(Math.sin(stump.age * 9), 0) ** (neck ? 1.2 : 2);      // his heartbeat
      const holds_ = clutch.amount > 0.5 && clutch.spot?.local === stump.at || state === 'dying' && dying.spot?.local === stump.at ? 0.5 : 1; // his other hand is on it
      // a thick part pumps it out in jets
      stump.jets.forEach((jet, k) => {
        if (stump.piece || stump.thick < 0.026 || (k && !neck) || strength * beat * holds_ < 0.14) return blood.stopJet(jet);
        matrix.copy(bones[stump.bone].matrixWorld);
        a.copy(stump.at).applyMatrix4(matrix);
        b.copy(stump.way).transformDirection(matrix);
        c.set(k ? -1 : 1, 0, 0).transformDirection(matrix).addScaledVector(b, -c.dot(b));
        a.addScaledVector(c, stump.thick * (neck ? 0.42 : 0.2)).addScaledVector(b, 0.008);
        const wobble = Math.sin(stump.age * (2.7 + k) + k * 2.2) * 0.16;
        b.addScaledVector(c, 0.10 + wobble).normalize().multiplyScalar((0.5 + (neck ? 3.1 : 2.2) * strength * beat * Math.min(wide, 1.1)) * holds_);
        jet.owner = enemy;
        blood.squirt(jet, a, b, (neck ? 0.0072 : 0.0030 + 0.0026 * Math.min(wide, 1)) * Math.min(0.7 + strength * 0.4, 1.1), seconds);
      });
      if (stump.wait > 0) continue;
      stump.wait = random(0.6, 1.3) / (4 + 80 * wide * strength * (0.15 + 0.85 * beat));
      const bone = stump.piece ? stump.piece.bones.find((one) => one.own.name === stump.bone).own : bones[stump.bone];
      a.copy(stump.at).applyMatrix4(bone.matrixWorld);
      b.copy(stump.way).transformDirection(bone.matrixWorld);
      a.x += random(-0.5, 0.5) * stump.thick;
      a.y += random(-0.5, 0.5) * stump.thick;
      a.z += random(-0.5, 0.5) * stump.thick;
      b.multiplyScalar((0.2 + 2.3 * beat * strength) * random(0.5, 1.1) * Math.min(0.6 + wide * 0.5, 1.1));
      b.x += random(-0.16, 0.16);
      b.y += random(0, 0.35) * beat;
      b.z += random(-0.16, 0.16);
      blood.drop(a, b, random(0.0025, 0.0065) * (0.6 + wide * 0.5));
    }
  }

  // ---------------------------------------------------------------- getting hit

  function die(quietly = false) {
    if (state === 'dead' || puppet) return;
    brain?.drop();
    if (!quietly && knocked <= 0 && state !== 'dying') voice('death');
    knocked = reeling = 0;
    if (health > 0) health = 0;
    wake();
    dying.jets.forEach(blood.stopJet);
    for (const p of flesh.list) p.strong = 1;
    enter('dead');
    pace = 0;
    pain = 0.7;
  }

  /** Goes over his body parts and calls `test(first, thick, weight)` with the ends of each one in `c` and `d`. */
  function eachPart(test, list = BODY_PARTS) {
    for (const [first, second, thick, weight] of list) {
      if (gone.has(first)) continue;
      place(first, c);
      if (ends[first]) d.copy(ends[first]).applyMatrix4(bones[first].matrixWorld);
      else if (first === second) (person.snout ? d.fromArray(person.snout) : d.set(0, 0.17 * size, 0.02)).applyMatrix4(matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head).setPosition(0, 0, 0)).add(c);
      else place(second, d);
      if (halved && first === 'pelvis' && second === 'spine_02') d.copy(flesh.points.waist_low.at);
      if (halved && first === 'spine_02') c.copy(flesh.points.waist_high.at);
      if (test(first, thick * size * (first === 'head' || list === FINGER_PARTS ? 1 : person.girth), weight, second)) return true;
    }
    return false;
  }

  const isNear = (point) => place('spine_01', c).distanceTo(point) < 2.4;

  /**
   * Checks a weapon against his body. `path` knows where it is and was, and how fast it moves.
   * Returns how hard it hit, from 0 to 1.
   */
  function hitWith(path, weapon) {
    const { damage = 1, slice = 1, blunt = false, thick: fat = 0, flat = false, heft = 1 } = weapon;
    weapon.goesOn = false;
    if (weapon.throttle > 0.5) return saw(path, weapon);
    const loosePart = cutLoose(path, weapon);
    if (!isNear(path.to) && !isNear(path.from)) return loosePart;
    const inHim = pushIn(path, weapon);
    if (inHim < 0) return loosePart;       // it is on its way in
    if (inHim) return inHim;
    const sharp = !blunt && slice > 0.3;
    const forNeck = atHisNeck = sharp && goesForNeck(path, weapon.bites ? 0.088 : 0.060);
    let power = 0;
    for (let step = 1; step <= 5; step++) {
      a.lerpVectors(path.oldFrom, path.from, step / 5);
      b.lerpVectors(path.oldTo, path.to, step / 5);
      const from = a.clone(), to = b.clone();
      path.speedAt(to, a);
      const stabs = false; // that is what `pushIn` is for
      const stop = eachPart((first, thick, weight, second) => {
        if (sharp && !stabs && lived - (cutAt[groupOf(first)] ?? -9) < 0.45) return false; // this swing already went through there
        const near = closest(from, to, c, d);
        if (near.gap > thick * 2.2 + fat + 0.02) return false;
        if (near.gap > Math.max(skinAt(first, second, thick, near.onBlade), forNeck && first === 'neck_01' ? thick : 0) + fat + 0.012) return false; // it goes past him
        const speed = path.speedAt(near.onBlade, new THREE.Vector3());
        const quick = speed.length();
        if (!Number.isFinite(quick)) return false;
        const turned = !blunt && !edgeFirst(path, weapon, speed, EDGE_TURNED);     // the flat side, or the back of the blade
        const smacks = blunt || turned || (flat && !stabs && Math.abs(path.face.dot(speed)) > quick * 0.6); // with the flat side
        if (quick < (smacks ? SLOWEST_SMASH : SLOWEST_CUT)) return false; // it only touches him there
        if (!smacks && weapon.bounced > 0) return false;
        const hard = Math.min(quick * heft / (smacks ? 6 : 7), 1) * (turned ? 0.45 : 1);
        if (lived - through.at > 0.3) through.parts = 0;
        const slower = 0.42 ** through.parts;                          // it loses speed in every part it goes through
        power = Math.max(power, hard);
        if (smacks) smash(first, { ...near, onBody: near.onBody.clone(), onBlade: near.onBlade.clone() }, thick, weight * damage, speed.divideScalar(quick), hard, weapon, turned);
        else if (stabs && path.edge) stab(first, near, thick, weight * damage, speed, hard, to.clone().sub(from).normalize(), path, weapon);
        else {
          cutAt[groupOf(first)] = lived;
          if (first === 'neck_01') cutAt.torso = cutAt.head = lived;
          cut(first, { ...near, onBody: near.onBody.clone(), onBlade: near.onBlade.clone() }, thick, weight * damage * slower, speed, through.parts ? hard * 0.92 : hard, to.clone().sub(from).normalize(), slice, from, to, weapon);
          weapon.goesOn = quick > 2.4 && !weapon.stuck;
          if (!weapon.stuck) weapon.passing = 0.22;               // the blade goes on through him
          through.at = lived;
          through.parts += 1;
        }
        return true;
      }, stabs || blunt ? STRAIGHT_AT : forNeck ? NECK_FIRST : BODY_PARTS);
      if (stop && !weapon.goesOn) break;
    }
    return Math.max(power, loosePart);
  }

  /**
   * The point of a weapon goes into him. It doesn't have to be fast: you can also slowly push it in. Everything has a point:
   * with a bat or a hammer you only have to push harder.
   */
  function pushIn(path, weapon) {
    const point = weapon.point ?? (weapon.blunt ? null : path);
    if (!point || weapon.gun || (weapon.stuck && (weapon.stuck.chop || weapon.stuck.has(enemy)))) return 0;
    const way = new THREE.Vector3().subVectors(point.to, point.from).normalize();
    const speed = point.speedAt(point.to, new THREE.Vector3());
    let along = speed.dot(way);
    if (!Number.isFinite(along)) return 0;
    const presses = weapon.pushes ? weapon.pushes.dot(way) : 0;      // how far your hand is ahead of it: you lean on it
    const slowly = presses > (weapon.blunt ? 0.07 : 0.022);
    if (!slowly && (along < (weapon.blunt ? SLOWEST_PRESS : SLOWEST_STAB) || along < speed.length() * (along < 0.4 ? 0.75 : 0.55))) return 0;
    if (slowly) along = Math.max(along, 0.5);
    const from = point.oldTo.clone().addScaledVector(way, -0.03), to = point.to.clone();
    if (from.distanceToSquared(to) < 1e-6 || a.subVectors(to, from).dot(way) < 0) from.copy(to).addScaledVector(way, -0.03);
    // which part does it reach first?
    let best = null;
    const look = (first, thick_, weight, second) => {
      const near = closest(from, to, c, d);
      if (near.gap > thick_ * 2.2) return false;
      const thick = skinAt(first, second, thick_, near.onBlade) + (slowly ? 0.014 : 0);
      if (near.gap > thick) return false;
      const enters = near.onBlade.distanceTo(from) - Math.sqrt(Math.max(thick * thick - near.gap * near.gap, 0));
      if (!best || enters < best.enters) best = { first, thick, weight, enters, near: { onBody: near.onBody.clone(), onBlade: to.clone(), gap: near.gap } };
      return false;
    };
    eachPart(look, STAB_PARTS);
    if (!best) eachPart(look, FINGER_PARTS);
    if (!best) return along > speed.length() * 0.85 && eachPart((first, thick) => closest(point.to, a.copy(point.to).addScaledVector(way, 0.12), c, d).gap < thick, STAB_PARTS) ? -1 : 0;
    const power = Math.min((along + 0.5) * (weapon.heft ?? 1) / 5, 1);
    if (!eachPart((first) => first === best.first, STAB_PARTS)) eachPart((first) => first === best.first, FINGER_PARTS); // puts the ends of this part back in c and d
    stab(best.first, best.near, best.thick, best.weight * (weapon.damage ?? 1), speed.length() > 0.01 ? speed : way.clone(), power, way, point, weapon);
    return Math.max(power, 0.2);
  }

  /**
   * A sharp edge touches him, however slowly: that always leaves a cut. When it slides over his skin the cut goes on after it.
   * Returns whether it cut him.
   */
  const grazes = new Map();
  function touch(weapon) {
    const { path } = weapon;
    if (weapon.blunt || !(weapon.slice > 0.3) || weapon.throttle > 0.4 || weapon.stuck?.has(enemy) || sinking > 0 || (!isNear(path.to) && !isNear(path.from))) return false;
    let cutHim = false;
    eachPart((first, thick, weight, second) => {
      const key = `${first} ${weapon.kind}`, was = grazes.get(key);
      const near = closest(path.from, path.to, c, d);
      if (near.gap > thick * 2.2 || near.gap > skinAt(first, second, thick, near.onBlade) + 0.006) { if (was) grazes.delete(key); return false; }
      const at = near.onBlade.clone().applyMatrix4(toRest(first));
      if (lived - (cutAt[groupOf(first)] ?? -9) < 0.4) { grazes.set(key, { at, time: lived }); return false; } // a real swing just went through here
      const far = was ? at.distanceTo(was.at) : 0;
      if (was && (far < 0.02 || lived - was.time < 0.05)) return false;
      const half = was ? Math.min(far * 0.62, 0.045) : 0.011, blade = b.subVectors(path.to, path.from).normalize().clone();
      const way = was ? at.clone().sub(was.at).transformDirection(matrix.copy(toRest(first)).invert()) : blade;
      const middle_ = was ? at.clone().lerp(was.at, 0.5).applyMatrix4(matrix.copy(toRest(first)).invert()) : near.onBlade.clone();
      const onBody = near.onBody.clone();
      const hit = mark(first, { onBody, onBlade: middle_, gap: near.gap }, thick, middle_.clone().sub(onBody), (out) => {
        const along = way.clone().addScaledVector(out, -way.dot(out));
        return (along.lengthSq() < 0.01 ? along.crossVectors(out, UP) : along).normalize();
      }, half, 0.0022 + 0.0012 * Math.min(far * 20, 1), 0.006, 0.16, false, 'graze');
      paint.stream(hit.start.clone().lerp(hit.end, Math.random()), hit.out, random(0.0016, 0.0028), random(0.02, 0.12));
      grazes.set(key, { at, time: lived });
      weapon.coat?.add(0.02);
      lose(0.35 + 9 * far * Math.min(weight, 1));
      if (state !== 'dead' && !puppet) { pain = Math.max(pain, 0.6); if (state === 'waiting') enter('hunting'); }
      cutHim = true;
      return false;
    });
    return cutHim;
  }

  /**
   * A bullet goes through him. Returns how far away it hits him, or null when it misses. With `really` false it only looks.
   * `power` is lower when it went through somebody else first.
   */
  function shootAt(from, way, far, really = true, power = 1) {
    if (sinking > 0) return null;
    const to = from.clone().addScaledVector(way, far);
    let best = null;
    const look = (first, thick_, weight, second) => {
      const near = closest(from, to, c, d);
      if (near.gap > thick_ * 2.2) return false;
      const thick = skinAt(first, second, thick_, near.onBlade);
      if (near.gap > thick) return false;
      const inside = Math.sqrt(Math.max(thick * thick - near.gap * near.gap, 0)), enters = Math.max(near.onBlade.distanceTo(from) - inside, 0);
      if (!best || enters < best.enters) best = { first, second, thick, weight, enters, inside, near: { onBody: near.onBody.clone(), onBlade: near.onBlade.clone(), gap: near.gap } };
      return false;
    };
    eachPart(look, STAB_PARTS);
    if (!best) eachPart(look, FINGER_PARTS);
    if (!best) return null;
    if (!really) return best.enters;
    const { first, thick, weight, enters, inside, near } = best, small = /_0\d_/.test(first);
    if (!eachPart((name) => name === first, STAB_PARTS)) eachPart((name) => name === first, FINGER_PARTS); // puts the ends of this part back in c and d
    const line = (out) => sideways(out), entry = from.clone().addScaledVector(way, enters);
    const hit = mark(first, { onBody: near.onBody.clone(), onBlade: entry.clone(), gap: near.gap }, thick, way.clone().negate(), line, 0.0050, 0.0046, 0.02, 0.45, false, 'spike', way);
    bleed(first, hit, 0.05, 0.6, 2);
    blood.spray(hit.at, way, way.clone().negate(), 0.30, 'stab');
    const out = entry.clone().addScaledVector(way, inside * 2);
    if (!small) { // and out again on the other side: that hole is bigger
      eachPart((name) => name === first, STAB_PARTS);
      const exit = mark(first, { onBody: near.onBody.clone(), onBlade: out.clone(), gap: near.gap }, thick, way.clone(), line, 0.011, 0.010, 0.02, 0.7, false, 'blunt', way.clone().negate());
      bleed(first, exit, 0.10, 0.8, 3);
      blood.spray(exit.at, way, way, 0.9 * power, 'through');
      lastWound = { at: lived, spot: hit.wound };            // he holds the front, not his back
      if (first === 'head') { blood.chunks(exit.at, way, way, 9, 0.012, 3); blood.spray(exit.at, way, way, 1.1, 'smash'); }
    }
    hurtLeg(first, entry, 0.75);
    const what = reaches(first, entry, way, Math.max(inside * 1.7, 0.07 * size));
    if (what && !(what === 'throat' && Math.random() < 0.25)) vital(what);
    else hurt(first, (/spine_0[23]/.test(first) ? 38 : /spine|pelvis/.test(first) ? 30 : first === 'neck_01' ? 55 : small ? 8 : 19) * power, way, 0.42 * power, false, /thigh|calf/.test(first) ? 1.6 : 1.1);
    if (!puppet && state !== 'dead') for (const p of flesh.ends(first)) if (p.on) flesh.push(p.name, a.copy(way).multiplyScalar(1.6 * power));
    if (/^(upperarm|lowerarm|hand|thigh|calf|foot)_/.test(first) && !brain && !player && state !== 'dead' && state !== 'dying') {
      holdOnto(hit.wound, first, random(10, 15));       // he presses his hand on it
      breather = Math.max(breather, random(3, 4.5));
    }
    return enters;
  }

  /** Everything of him that the line a-b of a weapon runs into, so the weapon stops there. See `lean` in weapons.js. */
  function contacts(from, to, fat, list, met) {
    if (sinking > 0 || (!isNear(from) && !isNear(to))) return;
    brain?.contacts(from, to, fat, list, met);
    eachPart((first, thick, weight, second) => {
      const near = closest(from, to, c, d);
      if (near.gap >= thick * 2.2 + fat) return false;
      const solid = skinAt(first, second, thick, near.onBlade) * 0.93 + fat;
      if (near.gap >= solid) return false;
      const at = near.onBlade.clone(), out = near.onBlade.clone().sub(near.onBody);
      if (out.lengthSq() < 1e-6) out.set(0, 1, 0);
      out.normalize();
      list.push({ at, out, deep: solid - near.gap, hard: 0, speed: null, bone: first, weighs: (HEAVY[first.replace(/_[lr]$/, '')] ?? 40) * (person.boss ? 5 : 1), him: enemy, push: (into, seconds) => shove(first, out, into, seconds),
        /** The handle of a weapon hits him: it hurts, but a lot less than the other end. */
        haft: (power) => smash(first, { onBody: at.clone().addScaledVector(out, -near.gap), onBlade: at.clone(), gap: near.gap }, thick, weight, out.clone().negate(), power, null, true) });
      return false;
    });
  }

  /** Something presses against him, or your hand pushes him: he gives way. `out` points away from him. */
  let shoved = 0;
  function shove(boneName, out, into, seconds = 0.014) {
    if (puppet) { if (lived - shoved > 0.09 && into > 0.4) { shoved = lived; ask('shove', boneName, out, Math.min(into, 8)); } return; }
    const heavy = Math.max(person.girth, 0.9) * size * (person.boss ? 3.2 : 1);
    if (into > 0.5) {
      wake();
      for (const p of flesh.ends(boneName)) if (p.on) flesh.push(p.name, a.copy(out).multiplyScalar(-Math.min(into, 7) * 0.42 / heavy));
      reacting = Math.max(reacting, 0.22);
    }
    if (isUp() && /spine|pelvis|head|neck|upperarm/.test(boneName)) body.position.addScaledVector(a.set(out.x, 0, out.z), -Math.min(0.5 + into * 0.35, 2.2) * seconds / heavy);
  }

  /** A running chainsaw: it doesn't have to swing, it only has to touch him. */
  function saw(path, weapon) {
    let power = 0;
    weapon.goesOn = true;
    const from = path.from.clone(), to = path.to.clone(), way = to.clone().sub(from).normalize();
    const bite = path.edge.clone().sub(path.from).normalize();
    const forNeck = eachPart((first, thick) => first === 'neck_01' && closest(from, to, c, d).gap < thick);
    eachPart((first, thick, weight, second) => {
      if (forNeck && !/_[lr]$|neck/.test(first)) return false;
      const key = 'saw' + groupOf(first);
      if (lived - (cutAt[key] ?? -9) < SAWS_EVERY) return false;
      const near = closest(from, to, c, d);
      if (near.gap > thick * 2.2 || near.gap > skinAt(first, second, thick, near.onBlade)) return false;
      cutAt[key] = lived;
      power = 0.8;
      cut(first, { ...near, onBody: near.onBody.clone(), onBlade: near.onBlade.clone() }, thick, weight * 0.16, bite.clone().multiplyScalar(5), 0.8, way, 0.30, from, to, weapon);
      return false;
    });
    return Math.max(power, cutLoose(path, weapon));
  }

  const groupOf = (part) => (/spine|pelvis/.test(part) ? 'torso' : part);

  /** Whether a swing is on its way to his neck. Then his chest and his chin don't stop it. */
  function goesForNeck(path, wide) {
    if (gone.has('neck_01') || ends.neck_01) return false;
    const speed = path.speedAt(path.to, new THREE.Vector3()), quick = speed.length();
    if (quick < SLOWEST_CUT) return false;
    speed.divideScalar(quick);
    place('neck_01', c);
    place('head', d);
    const axis = a.subVectors(d, c).normalize();
    if (Math.abs(speed.dot(axis)) > 0.8) return false;      // a chop from above lands on his head or shoulder
    d.addScaledVector(axis, 0.03 * size);
    const from = path.from.clone(), to = path.to.clone();
    for (let far = 0; far < 0.45; far += 0.03) {
      if (closest(from, to, c, d).gap < wide * size) return true;
      from.addScaledVector(speed, 0.03);
      to.addScaledVector(speed, 0.03);
    }
    return false;
  }

  /** Your foot. `path` goes from your heel to your toes. Returns how hard it hit, from 0 to 1. */
  function kickWith(path) {
    if (!isNear(path.to)) return 0;
    let best = null;
    for (let step = 1; step <= 4; step++) {
      const from = new THREE.Vector3().lerpVectors(path.oldFrom, path.from, step / 4), to = new THREE.Vector3().lerpVectors(path.oldTo, path.to, step / 4);
      eachPart((first, thick_, weight, second) => {
        const near = closest(from, to, c, d);
        if (near.gap > thick_ * 2.2 + 0.08) return false;
        const thick = skinAt(first, second, thick_, near.onBlade);
        if (near.gap < thick + 0.06 && (!best || near.gap - thick < best.gap)) best = { first, gap: near.gap - thick, at: near.onBody.clone() };
        return false;
      }, STRAIGHT_AT);
      if (best) break;
    }
    if (!best) return 0;
    const speed = path.speedAt(path.to, new THREE.Vector3()), quick = speed.length();
    if (quick < 1.2) return 0;
    const power = Math.min(quick / 6, 1);
    noise(/head|neck/.test(best.first) ? 'crunch' : 'smash', best.at, 0.6 + 0.6 * power);
    kicked(best.first, speed.divideScalar(quick), power);
    return power;
  }

  /** Kicked in the legs he can trip, in his body he stumbles back or falls, and in his head he is knocked out. */
  function kicked(boneName, swing, power) {
    if (player) return void ask('kicked', boneName, swing, power);
    if (puppet) { pain = 1; return void ask('kicked', boneName, swing, power); }
    const onHead = /head|neck/.test(boneName), onLegs = /thigh|calf|foot/.test(boneName);
    if (!isUp()) { // he is on the floor, or on his knees
      wake();
      for (const p of flesh.ends(boneName)) if (p.on) flesh.push(p.name, a.copy(swing).multiplyScalar(3.4 * power).addScaledVector(UP, 0.8 * power));
      asleep = false;
      if (state === 'dead') return;
      pain = 1;
      voice('pain');
      lose((onHead ? 34 : 13) * power);
      if (onHead && state !== 'dead' && power > 0.5) knockOut(8);
      else if (state === 'rising') fall();
      return;
    }
    if (onLegs) hurtLeg(boneName, place(boneName.replace('thigh', 'calf'), new THREE.Vector3()), 0.22 * power);
    if (onLegs) for (const s of ['l', 'r']) if (boneName.endsWith(s)) for (const name of [`ankle_${s}`, `knee_${s}`]) flesh.push(name, a.copy(swing).multiplyScalar(4.5 * power));
    hurt(boneName, (onHead ? 22 : 9) * power, swing, power, true, onHead ? 3 : onLegs ? (Math.random() < 0.42 * power ? 3.2 : 1.6) : 1.75 + 0.75 * power);
    if (isUp()) push.addScaledVector(a.copy(swing).setY(0), 2.6 * power / (Math.max(person.girth, 0.9) * size * (person.boss ? 3 : 1)));
    if (onHead && power > 0.5 && state === 'down' && !brain) knockOut(7);
  }

  /** Checks one of your fists against his body. Returns how hard it hit, from 0 to 1. */
  /** The fist or the foot of a player who is Bigfoot: `fat` is how big that is, and `amount` what it does. Returns how hard it landed. */
  function bash(path, fat, amount) {
    if (!isNear(path.to)) return 0;
    let best = null;
    for (let step = 1; step <= 5; step++) {
      const from = new THREE.Vector3().lerpVectors(path.oldFrom, path.from, step / 5), to = new THREE.Vector3().lerpVectors(path.oldTo, path.to, step / 5);
      if (from.distanceToSquared(to) < 1e-6) to.y += 0.001;
      eachPart((first, thick, weight, second) => {
        const near = closest(from, to, c, d), gap = near.gap - skinAt(first, second, thick, near.onBlade) - fat;
        if (gap < 0 && (!best || gap < best.gap)) best = { first, gap, at: near.onBody.clone() };
        return false;
      }, STRAIGHT_AT);
      if (best) break;
    }
    if (!best) return 0;
    const speed = path.speedAt(path.to, new THREE.Vector3()), quick = speed.length();
    if (quick < 1) return 0;
    const power = Math.min(quick / 1.9, 1), way = speed.divideScalar(quick);
    for (const [kind, loud, pitch] of [['smash', 1.2, 0.7], ['punch', 1.2, 0.6]]) { noise(kind, best.at, loud * (0.5 + 0.5 * power), pitch); tell('noise', kind, best.at.clone(), loud * (0.5 + 0.5 * power), pitch); }
    if (power > 0.6) blood.spray(best.at, way, way.clone().negate(), 0.6 * power, 'smash');
    hurt(best.first, amount * power * (player ? 0.65 : 1), way.clone(), power, true, 3.4 * power);
    if (!puppet && !brain) for (const name of ['chest', 'pelvis', 'neck']) flesh.push(name, a.copy(way).multiplyScalar(3.2 * power).addScaledVector(UP, 1.4 * power)); // he flies
    return power;
  }

  function punchWith(path, glove = false) {
    const fat = glove ? FIST_SIZE + 0.035 : FIST_SIZE;
    if (!isNear(path.to)) return 0;
    let power = 0;
    for (let step = 1; step <= 4; step++) {
      const fist = new THREE.Vector3().lerpVectors(path.oldFrom, path.from, step / 4);
      const stop = eachPart((first, thick, weight, second) => {
        const near = closest(fist, b.copy(fist).addScaledVector(UP, 0.001), c, d);
        if (near.gap > thick * 2.2 + fat || near.gap > skinAt(first, second, thick, fist) + fat) return false;
        const speed = path.speedAt(fist, new THREE.Vector3());
        const quick = speed.length();
        if (quick < SLOWEST_PUNCH || speed.dot(near.onBody.clone().sub(fist)) <= 0) return false; // too slow, or pulling back
        power = Math.min(quick / 5, 1);
        bruise(first, { onBody: near.onBody.clone(), onBlade: near.onBlade.clone(), gap: near.gap }, thick, weight, speed.divideScalar(quick), power, glove);
        return true;
      }, STRAIGHT_AT);
      if (stop) break;
    }
    return power;
  }

  /**
   * Opens a wound on his body. `half` is half of how long it is, `width` half of how far it is open and `depth` how deep.
   * Returns where it is in the room, where it is in the rest pose, and the wound itself.
   */
  function mark(boneName, near, thick, outward, line, half, width, depth, strength, blunt, made = blunt ? null : 'cut', into = null) {
    const limb = d.clone().sub(c).normalize();
    outward.addScaledVector(limb, -outward.dot(limb));
    if (outward.lengthSq() < 0.001) outward.set(Math.sin(yaw), 0, Math.cos(yaw));
    outward.normalize();
    // Remember it in the rest pose, on the bone that was hit.
    const toRest = new THREE.Matrix4().copy(bones[boneName].matrixWorld).invert().premultiply(rest[boneName]);
    const middle = (into ? near.onBlade : a.copy(near.onBody).addScaledVector(outward, thick)).clone().applyMatrix4(toRest);
    const out = outward.clone().transformDirection(toRest);
    // where his real skin or clothes are: for a stab along the blade, otherwise straight at him
    const inwards = into ? into.clone().transformDirection(toRest) : out.clone().negate();
    const spot = middle.clone();
    let faces = gashes.surface(spot, inwards, into ? 0.2 : 0.13);
    if (!faces && into) {
      spot.copy(near.onBody).addScaledVector(outward, thick).applyMatrix4(toRest);
      faces = gashes.surface(spot, inwards.copy(out).negate(), 0.13);
    }
    if (faces) {
      middle.copy(spot);
      if (faces.dot(inwards) < -0.15) out.lerp(faces, 0.8).normalize();
    } else if (into) middle.copy(near.onBody).addScaledVector(outward, thick).applyMatrix4(toRest);
    const back = toRest.clone().invert();
    const at = middle.clone().applyMatrix4(back);
    outward.copy(out).transformDirection(back);
    const along = line(outward).clone().transformDirection(toRest);
    along.addScaledVector(out, -along.dot(out)).normalize();
    return { at, out, ...putWound(newTag(), boneName, middle, out, along, half, width, depth, strength, blunt, made) };
  }

  /** The wound itself, with everything in the rest pose. */
  const marked = new Map();
  function putWound(tag, boneName, middle, out, along, half, width, depth, strength, blunt, made) {
    tell('wound', tag, boneName, middle, out, along, half, width, depth, strength, blunt, made);
    const start = middle.clone().addScaledVector(along, -half), end = middle.clone().addScaledVector(along, half);
    const graze = made === 'graze';                       // only a scratch: it doesn't count as a wound that keeps bleeding
    const wound = graze ? { bone: bones[boneName], strength: 0, age: 0, plugged: true } : wounds.add(bones[boneName], restInverse[boneName], start, end, out, width, depth, strength, blunt);
    wound.tag = tag;
    marked.set(tag, wound);
    if (!graze) lastWound = { at: lived, spot: wound };
    if (made) {
      const holder = meshes[0].parent;
      let slot = gashes.add(made, middle, out, along, half, width, depth, boneName, holder);
      wound.gape = (more) => { // it opens further
        if (gashes.slots[slot]?.wound !== wound) return;
        gashes.hide(slot);
        width = Math.min(width * more, 0.03);
        slot = gashes.add(made, middle, out, along, half, width, Math.max(depth, 0.02), boneName, holder);
        gashes.slots[slot].wound = wound;
      };
      gashes.slots[slot].wound = wound;
    }
    soak.mark(start, end, out, blunt ? 0.075 : 0.016 + width * 0.6, 0, blunt ? 0.06 : 1);   // blood is there at once
    return { start, end, wound };
  }

  /** A wound opens further, bleeds harder, or something is in the way of the blood. */
  function alter(wound, gape, strength, plugged, slow = null) {
    tell('change', wound.tag, gape, strength, plugged, slow);
    if (gape) wound.gape(gape);
    if (strength !== null) { wound.strength = strength; wound.age = 0; }
    if (slow !== null) wound.slow = slow;                      // a deep wound goes on for long
    wound.plugged = plugged;
  }

  /** Blood comes out of a wound: it soaks into his clothes and runs down. */
  function bleed(boneName, { start, end, out }, reach, quick, streams) {
    tell('bleed', boneName, start, end, out, reach, quick, streams);
    soak.soakFrom(boneName, start, end, out, reach, quick);
    for (let i = 0; i < streams; i++) soak.stream(start.clone().lerp(end, Math.random()), out, random(0.0026, 0.0052), random(0.12, 0.65));
  }

  /**
   * What every hit does: it hurts him, pushes him, and makes him lose his balance. There are four stages: he flinches (0), takes a
   * step back (1), stumbles (2) or falls (3). A hit in his head is one worse, and so is a hit while he is still off balance.
   * `shock` sets the stage, otherwise it depends on how hard it was.
   */
  function hurt(boneName, amount, swing, power, heavy = false, shock = null) {
    if (puppet) { pain = 1; return void ask('hurt', boneName, amount, swing, power, heavy, shock); }
    wake();
    // the part that was hit really moves
    const big = person.boss ? 0.3 : 1;
    for (const p of flesh.ends(boneName)) if (p.on) flesh.push(p.name, a.copy(swing).multiplyScalar((heavy ? 4.6 : 2.6) * power * big));
    if (state === 'dead') return;
    pain = 1;
    const onHead = /head|neck/.test(boneName);
    if (brain) amount *= brain.open ? (onHead ? 1.9 : 1.15) : 0.72; // while he reels he is open, and you can reach his head
    health -= amount;
    combo = [];
    if (calm) scared = random(7, 11);
    if (health <= 0) return lastHit(boneName, swing, power, heavy);
    voice('pain', 0.55 + 0.5 * power);
    if (state === 'dying') dying.time += 0.9 * power;
    if (state === 'rising' && power > 0.3) return fall(); // and down he goes again
    if (!isUp()) return;
    let level = (shock ?? (heavy ? 2.75 : 1.95) * power) / Math.max(person.girth, 0.92) ** 0.6;
    if (shock === null && onHead) level += 0.75;
    if (unsteady > 0) level += 1;
    if (state === 'punching') level += 0.2;
    if (brain) return brain.hit(level, amount, boneName);
    if (onHead && heavy && power > 0.72 && Math.random() < 0.55) { shovedBack(swing, 1.2 * power); return knockOut(random(5, 9)); }
    stagger(level + random(-0.2, 0.2), swing, power);
  }

  const shovedBack = (swing, much) => push.set(swing.x, 0, swing.z).multiplyScalar(much).addScaledVector(a.set(-Math.sin(yaw), 0, -Math.cos(yaw)), 0.45 * much).divideScalar(Math.max(person.girth, 0.9) * size);

  function stagger(level, swing, power) {
    pace = 0;
    if (level >= 3) { // off his feet
      shovedBack(swing, 1.4 + 1.6 * power);
      for (const name of ['chest', 'neck', 'top']) flesh.push(name, a.copy(swing).multiplyScalar(1.5));
      return fall();
    }
    if (level >= 2) { // he reels back, with his arms out
      reeling = hurtFor = random(1.0, 1.35);
      unsteady = hurtFor + 0.6;
      shovedBack(swing, 2.5 + 1.1 * power);
      for (const name of ['neck', 'top', 'chest']) flesh.push(name, a.copy(swing).multiplyScalar(1.3 + power));
      for (const name of ['wrist_l', 'wrist_r']) flesh.push(name, a.set(random(-1, 1), random(0.2, 1.2), random(-1, 1)).multiplyScalar(1.7));
      play('Walk', 0.08, -1.75 * person.speed);
    } else if (level >= 1) {
      reacting = hurtFor = 0.55;
      unsteady = 0.95;
      shovedBack(swing, 1.5);
      play('Flinch', 0.07, 1.05);
    } else {
      reacting = hurtFor = 0.3;
      unsteady = Math.max(unsteady, 0.25);
      shovedBack(swing, 0.7);
      play('Flinch', 0.07, 1.6);
    }
    enter('hurt');
  }

  /** The hit that kills him. A really hard one, or one in his head, and he just drops. Otherwise he holds the wound and sinks down. */
  function lastHit(boneName, swing, power, heavy) {
    const onHead = /head|neck/.test(boneName);
    if (isUp() && !onHead && power < 0.97 && lived - lastWound.at < 0.3 && Math.random() < (heavy ? 0.35 : 0.7)) {
      health = 1;
      shovedBack(swing, 0.9);
      const { spot } = lastWound;
      return bleedOut(false, random(2.4, 4.4) * (person.boss ? 1.5 : 1), { bone: spot.bone, local: spot.local, outward: spot.outward });
    }
    const standing = isUp();
    die();
    if (!standing) return;
    if (heavy || power > 0.8) { // it takes him off his feet
      for (const name of ['chest', 'neck', 'top', 'pelvis']) flesh.push(name, a.copy(swing).multiplyScalar(2.6 * power).addScaledVector(UP, 0.5));
    } else { // his knees give way
      for (const name of ['knee_l', 'knee_r']) flesh.push(name, a.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(1.6));
      flesh.push('pelvis', a.set(-Math.sin(yaw) * 0.6, -1.2, -Math.cos(yaw) * 0.6));
    }
  }

  /** A blade reaches something he can't live without. */
  function vital(what) {
    if (state === 'dead') return;
    if (player) { pending = what === 'throat' ? { at: lived, throat: true } : null; return void ask('hurt', what === 'brain' ? 'head' : 'spine_03', 999, UP, 0); }
    if (puppet) return void ask('vital', what);
    pain = 1;
    if (!mortal()) { health -= 210; brain.hit(3, 160); voice('pain', 1.4); return; }
    if (what === 'throat') return bleedOut(true, random(4.5, 7));
    if (what === 'heart') return bleedOut(false, random(2.3, 3.4) * (person.boss ? 1.6 : 1), lastWound.spot && { bone: lastWound.spot.bone, local: lastWound.spot.local, outward: lastWound.spot.outward });
    die(true); // his brain: the lights go out
  }

  const sideways = (out) => new THREE.Vector3().crossVectors(out, UP).normalize();

  // ---- being beaten: bruises, swelling, a bloody nose, split lips. Every hit in the same place makes it worse.
  const beaten = {};           // how badly each part has been beaten
  let swells = 0;
  /** Where his real skin is, for a hit from outside: the place and the way it faces, in the rest pose. */
  function skinSpot(boneName, onBody, thick, outward) {
    const back = toRest(boneName), at = a.copy(onBody).addScaledVector(b.copy(outward).normalize(), thick).clone().applyMatrix4(back), out = outward.clone().transformDirection(back);
    const faces = gashes.surface(at, out.clone().negate(), 0.12);
    if (faces && faces.dot(out) > 0.1) out.lerp(faces, 0.7).normalize();
    return { at, out };
  }
  function beat(boneName, onBody, thick, outward, power, wide = 0.036) {
    const before = beaten[boneName] ?? 0, spot = skinSpot(boneName, onBody, thick, outward);
    beaten[boneName] = before + power;
    paint.mark(spot.at, spot.at, spot.out, wide * (0.8 + 0.5 * power + Math.min(before * 0.06, 0.4)) * size, 2, Math.min(0.30 + 0.32 * power + 0.11 * before, 1));
    if (boneName !== 'head') return spot;
    if (swells < 16 && power > 0.35) { swells += 1; dent(spot.at.clone(), spot.out, 0.036 * size, -(0.0022 + 0.0026 * power) * size); }   // it swells up
    const face = homeOf('head'), front = b.set(0, 0, 1);
    if (before > 1.2 && spot.at.z > face.z + 0.05 * size) { // his nose and his lip bleed
      paint.stream(a.copy(face).add(c.set(random(-0.012, 0.012), 0.030, 0.108).multiplyScalar(size)), front, random(0.0032, 0.0050), random(0.03, 0.12));
      if (Math.random() < 0.5) paint.stream(a.copy(face).add(c.set(random(-0.02, 0.02), 0.002, 0.100).multiplyScalar(size)), front, random(0.0028, 0.0045), random(0.02, 0.10));
    }
    return spot;
  }

  function bruise(boneName, near, thick, weight, swing, power, glove = false) {
    const kind = glove ? 'glove' : 'punch';
    noise(kind, near.onBody, 0.5 + 0.6 * power);
    tell('noise', kind, near.onBody.clone(), 0.5 + 0.6 * power, 1);
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    const onHead = boneName === 'head' || boneName === 'neck_01', before = beaten[boneName] ?? 0;
    const spot = beat(boneName, near.onBody.clone(), thick, outward, power * (glove ? 0.7 : 1), glove ? 0.052 : 0.036);
    if (onHead && !glove && (power > 0.75 || before > 1.5)) { // the skin splits
      if (Math.random() < 0.45) {
        const hit = mark(boneName, near, thick, outward.clone(), sideways, random(0.010, 0.018), 0.0035, 0.006, 0.12 * power, false, 'graze');
        paint.stream(hit.start, hit.out, 0.0034, random(0.03, 0.14));
      }
      blood.spray(spot.at.clone().applyMatrix4(matrix.copy(toRest(boneName)).invert()), swing, outward.normalize(), 0.14 + 0.16 * power, 'punch');
    }
    const worse = 1 + Math.min(before * 0.07, 0.6);                             // it hurts more where he is hurt already
    hurt(boneName, (2.5 + 6 * power) * (onHead ? 1.25 : weight) * worse * (glove ? 0.75 : 1), swing, power * (glove ? 1.15 : 1), glove);
  }

  /**
   * Somebody slams him into the table or the floor, or he falls on it. For his head that is really bad: his face gets flat where it
   * hits, his nose and teeth break, and in the end his skull gives way.
   */
  let slammed = -9, battered = 0;
  function slams() {
    const { bumps } = flesh;
    if (!bumps.length) return;
    const all = bumps.splice(0);
    if (puppet) return;
    const inHand = holds.some((hold) => !hold.blade);
    const head_ = all.filter((one) => one.name === 'top').sort((x, y) => y.speed - x.speed)[0];
    if (head_ && head_.speed > (inHand ? 1.3 : 2.6) && lived - slammed > 0.14 && has('head')) {
      slammed = lived;
      const power = THREE.MathUtils.clamp((head_.speed - 0.9) / (inHand ? 3.2 : 5.5), 0.08, 1), { way } = head_;
      slam(power, way.clone(), head_.table);
      return;
    }
    const hardest = all.filter((one) => one.name !== 'top' && !/toes|ankle|fingers|wrist/.test(one.name)).sort((x, y) => y.speed - x.speed)[0];
    if (!hardest || hardest.speed < 2.2 || lived - slammed < 0.16) return;
    slammed = lived;
    const power = THREE.MathUtils.clamp((hardest.speed - 1.8) / 5, 0.05, 1), at = flesh.points[hardest.name].at.clone();
    noise(hardest.table ? 'slam' : 'thud', at, 0.35 + 0.6 * power, 0.9);
    report('noise', hardest.table ? 'slam' : 'thud', at, 0.35 + 0.6 * power, 0.9);
    if (state !== 'dead' && (inHand || hardest.speed > 4)) { pain = 1; lose(3 + 11 * power); if (power > 0.4) voice('pain', 0.8); }
  }

  /** His head hits something hard. `way` is where it was going, in the room. */
  function slam(power, way, table) {
    battered += 0.35 + power;
    const middle_ = place('head', new THREE.Vector3()).add(a.copy(headTop).multiplyScalar(0.45).transformDirection(matrix.multiplyMatrices(bones.head.matrixWorld, restInverse.head)).multiplyScalar(headTop.length() * 0.45));
    const spot = skinSpot('head', middle_, 0.09 * size, way), at = spot.at.clone().applyMatrix4(matrix.copy(toRest('head')).invert());
    noise(table ? 'slam' : 'thud', at, 0.55 + 0.6 * power);
    report('noise', table ? 'slam' : 'thud', at, 0.55 + 0.6 * power, 1);
    if (power > 0.35 || battered > 2.5) { noise('crunch', at, 0.35 + 0.6 * power); report('noise', 'crunch', at, 0.35 + 0.6 * power, 1); }
    // his face takes the shape of what it hits
    if (flattened < 0.085 * size) {
      const deep = (0.0055 + 0.0135 * power) * size;
      flattened += deep;
      dent(spot.at.clone(), spot.out, (0.060 + 0.026 * power) * size, deep);
      // what gives way in the middle comes out at the sides: he swells up, and his jaw and his cheekbones move
      const aside = new THREE.Vector3(random(-1, 1), random(-1, 0.6), random(-0.3, 0.3)).addScaledVector(spot.out, 0).normalize();
      aside.addScaledVector(spot.out, -aside.dot(spot.out)).normalize();
      dent(spot.at.clone().addScaledVector(aside, 0.055 * size), spot.out, 0.034 * size, -0.004 * size);
      if (power > 0.4) dent(spot.at.clone().addScaledVector(aside, -0.045 * size), aside.clone().negate().addScaledVector(spot.out, 0.4).normalize(), 0.040 * size, 0.007 * size);
    }
    paint.mark(spot.at, spot.at, spot.out, (0.05 + 0.03 * power) * size, 2, Math.min(0.4 + 0.2 * battered, 1));
    beaten.head = (beaten.head ?? 0) + power;
    if (power > 0.2) {
      const near = { onBody: at.clone().addScaledVector(way, -0.09 * size), onBlade: at.clone() }, bloody = Math.min(power + battered * 0.08, 1);
      const hit = mark('head', near, 0.09 * size, way.clone(), sideways, random(0.012, 0.022) + 0.014 * bloody, 0.004 + 0.007 * bloody, 0.012, 0.35 * bloody, false, battered > 2.2 ? 'blunt' : 'cut');
      paint.mark(spot.at, spot.at, spot.out, (0.020 + 0.036 * bloody) * size, 1, 0.95);
      paint.mark(spot.at, spot.at, spot.out, (0.05 + 0.04 * bloody) * size, 0, 0.7);
      for (let i = 0; i < 2 + 4 * bloody; i++) paint.stream(spot.at.clone().add(b.set(random(-0.03, 0.03), random(-0.03, 0.03), random(-0.01, 0.01))), hit.out, random(0.003, 0.007), random(0.05, 0.25));
      const back = way.clone().negate();
      blood.spray(at, back, back, 0.35 + 0.65 * bloody, 'smash');
      blood.spray(at, sideways(back), back, 0.3 + 0.4 * bloody, 'smash');
      if (bloody > 0.5) blood.chunks(at, back, back, Math.round(1 + 4 * bloody), 0.008, battered > 1.6 ? 2 : 0);              // teeth, and pieces of bone
    }
    if (state === 'dead') return;
    pain = 1;
    combo = [];
    health -= (5 + 12 * power) * (1 + Math.min(battered * 0.07, 0.8));
    if (health <= 0) return die(true);
    voice('pain', 0.9);
    if (state === 'dying') return;
    if (battered > 3.6 && knocked <= 0) knockOut(6);
  }
  let flattened = 0;

  /** Something blunt: it crushes, so there is a big bruised wound, and the part gets easier to take off. */
  // ---- a chest that is beaten open. It takes a lot of hits: first the shirt and the skin tear, then you see his ribs, and in the
  // end they break and his lungs and his heart lie open. By then he has hardly any blood left.
  let caved = 0, chest = null, chestLeak = 0;
  const chestAt = new THREE.Vector3();         // seen from his upper spine
  function beatChest(boneName, at, power, weapon) {
    if (!/^spine_0[23]$/.test(boneName) || power < 0.4 || brain) return;
    const { x, y, z } = homeOf('spine_03');
    if (!caved) chestAt.set(THREE.MathUtils.clamp(at.x - x, -0.05, 0.05), THREE.MathUtils.clamp(at.y - y, 0.03 * size, 0.16 * size), at.z >= z ? 1 : -1);
    if ((at.z >= z ? 1 : -1) !== chestAt.z) return;                        // that is his other side
    const before = Math.max(caved - 0.36, 0);
    caved = Math.min(caved + (0.045 + 0.085 * power) * THREE.MathUtils.clamp(0.72 + 0.16 * (weapon?.mass ?? 1), 0.8, 1.7), 1);
    const open = Math.max(caved - 0.36, 0) / 0.64;
    if (open <= 0) return;
    openChest(chestAt.clone(), open);
    noise(before ? 'crunch' : 'rip', place('spine_03', a), 0.9, 0.9);
    const out = b.set(0, 0, chestAt.z).transformDirection(matrix.multiplyMatrices(bones.spine_03.matrixWorld, restInverse.spine_03)).clone(), spot = place('spine_03', a).clone().addScaledVector(out, 0.13 * size).addScaledVector(UP, 0.05);
    blood.spray(spot, out, out, 0.7 + 0.5 * open, 'sever');
    blood.chunks(spot, out, out, Math.round(4 + 8 * open), 0.013, open > 0.5 ? 4 : 0);
  }
  function openChest(at, open) {
    tell('open', at, open);
    caved = Math.max(caved, 0.36 + 0.64 * open);
    chestAt.copy(at);
    const middle = homeOf('spine_03'), side = Math.sign(at.z) || 1, front = middle.clone().add(c.set(at.x, at.y, side * 0.12 * size)), back = middle.clone().add(c.set(at.x, at.y, -side * 0.10 * size));
    gashes.surface(front, new THREE.Vector3(0, 0, -side), 0.14);
    gashes.surface(back, new THREE.Vector3(0, 0, side), 0.14);
    const deep = Math.abs(front.z - back.z) / 2;
    chest ??= new Chest({ gore, bone: bones.spine_03, inverse: restInverse.spine_03, side, middle: front.clone().lerp(back, 0.5).setX(middle.x), half: new THREE.Vector3(0.130 * size * person.girth, 0.150 * size, Math.max(deep - 0.012, 0.05)) });
    chest.set(open);
    wounds.open(front, (0.018 + 0.066 * open) * size);
    chestLeak = 0.045 + 0.12 * open;
    const out = new THREE.Vector3(0, 0, side);
    hush(() => {
      soak.mark(front, front, out, (0.07 + 0.08 * open) * size, 0, 1);
      for (let i = 0; i < 6; i++) soak.stream(front.clone().add(c.set(random(-0.05, 0.05), -(0.02 + 0.06 * open) * size, 0)), out, random(0.004, 0.008), random(0.15, 0.6));
    });
  }

  let slept = -99;            // when he was knocked out last
  function smash(boneName, near, thick, weight, swing, power, weapon = null, turned = false) {
    const outward = near.onBlade.clone().sub(near.onBody);
    if (outward.lengthSq() < 0.0001) outward.copy(swing).negate();
    if (turned) { // the flat side of a blade: it hurts, but it doesn't cut
      const hit = mark(boneName, near, thick, outward, sideways, 0.02, 0.022, 0.003, 0.15 * power, true);
      tell('noise', 'smash', hit.at, 0.5 + 0.5 * power, 1.3);
      noise('smash', hit.at, 0.5 + 0.5 * power, 1.3);
      return hurt(boneName, 15 * power * weight, swing, power, false);
    }
    const hit = mark(boneName, near, thick, outward, sideways, 0.018, 0.030 + 0.022 * power, 0.006, 0.8 * power, true);
    bleed(boneName, hit, 0.05 + 0.05 * power, 0.9, 4);
    blood.spray(hit.at, swing, outward.normalize(), 0.45 + 0.75 * power, 'smash');
    if (weapon?.spiky) { // every spike leaves a hole
      for (let i = 0; i < 2 + Math.round(3 * power); i++) {
        const beside = near.onBody.clone().addScaledVector(sideways(outward), random(-0.045, 0.045)).addScaledVector(UP, random(-0.05, 0.05));
        const hole = mark(boneName, { onBody: beside }, thick, outward.clone(), sideways, random(0.006, 0.012), random(0.005, 0.010), 0.02, 0.35 * power, false, 'spike');
        paint.stream(hole.start, hole.out, random(0.003, 0.006), random(0.08, 0.4));
      }
    }
    const loosens = ripsAt(boneName);
    if (loosens && boneName !== 'head') wear[loosens] = Math.min((wear[loosens] ?? 0) + 0.3 * power, 0.9);
    const outOf = hit.out.clone().transformDirection(matrix.multiplyMatrices(bones[boneName].matrixWorld, restInverse[boneName]));
    if (boneName === 'head' && power > 0.45) {
      dent(hit.start.clone().lerp(hit.end, 0.5), hit.out, (0.050 + 0.026 * power) * size, 0.013 + 0.025 * power * Math.min(weight / 1.6, 1.3));
      blood.chunks(hit.at, swing, outOf, Math.round(2 + 7 * power), 0.012, power > 0.8 ? 3 : 0);
      // the skin bursts open over the broken bone, and it runs down over his face
      const middle_ = hit.start.clone().lerp(hit.end, 0.5);
      for (let i = 0; i < (power > 0.8 ? 2 : 1); i++) {
        const angle = random(0, 3.1) + i * 1.4;
        mark(boneName, near, thick, outOf.clone(), (out) => sideways(out).multiplyScalar(Math.cos(angle)).addScaledVector(new THREE.Vector3().crossVectors(out, sideways(out)), Math.sin(angle)).normalize(),
          random(0.020, 0.034) * (0.7 + 0.5 * power), 0.011 + 0.008 * power, 0.022, 0.75 * power, false, 'blunt');
      }
      paint.mark(middle_, middle_, hit.out, 0.05 + 0.035 * power, 0, 1);
      paint.mark(middle_, middle_, hit.out, 0.024 + 0.014 * power, 1, 1);
      for (let i = 0; i < 6; i++) paint.stream(middle_.clone().add(b.set(random(-0.03, 0.03), random(-0.02, 0.02), random(-0.03, 0.03))), hit.out, random(0.004, 0.008), random(0.1, 0.4));
      paint.stream(a.copy(homeOf('head')).add(b.set(random(-0.02, 0.02), 0.02, 0.105).multiplyScalar(size)), b.set(0, 0, 1), 0.005, random(0.06, 0.16)); // it comes out of his nose and mouth
    } else if (power > 0.6) blood.chunks(hit.at, swing, outOf, Math.round(3 * power), 0.010);
    beatChest(boneName, hit.start.clone().lerp(hit.end, 0.5), power, weapon);
    hurtLeg(boneName, near.onBlade, 0.3 + 0.7 * power);
    let amount = (16 + 38 * power) * Math.min(weight, 1.35);
    // a good hit on his head with a bat: the lights go out for a few seconds. Really heavy things just kill him
    const sleeps = /^(head|neck_01)$/.test(boneName) && power > 0.45 && !brain && !player && (weapon?.mass ?? 1) < 4 && lived - slept > 12 && state !== 'dead' && state !== 'dying';
    if (sleeps) { slept = lived; amount = Math.min(amount, health * 0.5); }
    hurt(boneName, amount, swing, power, true);
    if (sleeps) sleep(random(2.6, 4.6));
    // and a good hit on his leg takes it away from under him
    const [, leg, s] = boneName.match(/^(thigh|calf|foot)_([lr])$/) ?? [];
    if (leg && !brain && !player && power > 0.58 && state !== 'dead' && state !== 'dying') sweep(s, swing, power, (weapon?.mass ?? 1) > 1.4);
  }
  /** He is unconscious for a while. */
  function sleep(seconds) {
    if (puppet) return void ask('sleep', seconds);
    knockOut(seconds);
  }
  /** Something heavy hits his leg: it goes out from under him, and sometimes the bone breaks. */
  function sweep(s, swing, power, heavy) {
    if (puppet) return void ask('sweep', s === 'l', swing, power, heavy);
    if (state === 'dead' || state === 'dying') return;
    wake();
    for (const name of [`knee_${s}`, `ankle_${s}`]) if (flesh.points[name].on) flesh.push(name, a.copy(swing).multiplyScalar(3.4 * power));
    if (heavy && power > 0.82 && Math.random() < 0.4 && !broken[`leg_${s}`]) breakBone(`leg_${s}`, swing.clone());
    if (isUp()) fall(0.25 * power);
  }

  let dents = 0;
  /** His skull or face gives way. `at` and `outward` are in the rest pose, and everything within `reach` is pushed in. */
  function dent(at, outward, reach, deep) {
    if (dents > 7 && deep > 0.02) return;
    tell('dent', at, outward, reach, deep);
    if (deep > 0.02) dents += 1;
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    for (const mesh of meshes) {
      if (!/Skin|Hair|Beard|Eyes|Teeth|Eyelashes|Brow|Hat/i.test(mesh.material.name)) continue;
      const { position, normal } = mesh.geometry.attributes;
      let changed = false;
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).sub(at);
        const far = p.length() / reach;
        if (far >= 1) continue;
        const rough = 0.72 + 0.28 * Math.sin(p.x * 310 + p.y * 170) * Math.sin(p.z * 260 + p.y * 90); // broken bone is not smooth
        const push_ = deep * (1 - far * far) ** 1.6 * rough;
        position.setXYZ(i, position.getX(i) - outward.x * push_, position.getY(i) - outward.y * push_, position.getZ(i) - outward.z * push_);
        // the skin leans into the hole now, so the light falls on it differently
        n.fromBufferAttribute(normal, i);
        n.addScaledVector(p, -deep * 3.2 * (1 - far * far) ** 0.6 / (reach * reach) * Math.max(n.dot(outward), 0) * 1.25).normalize();
        normal.setXYZ(i, n.x, n.y, n.z);
        changed = true;
      }
      if (changed) position.needsUpdate = normal.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- a blade that goes in

  /** Stabs him. The blade stays in, and he hangs on it until you pull it out, or tear it out sideways. */
  function stab(boneName, near, thick, weight, speed, power, bladeWay, path, weapon) {
    const swing = speed.clone().normalize();
    const outward = bladeWay.clone().negate();
    const flat = new THREE.Vector3().subVectors(path.edge, path.from).normalize();       // the slit is as long as the blade is wide
    const half = weapon.bladeWide ?? 0.02, made = weapon.wound ?? 'slit', round = /spike|blunt/.test(made);
    const line = (out) => {
      const way = flat.clone().addScaledVector(out, -flat.dot(out));
      return (way.lengthSq() < 0.01 ? way.crossVectors(out, UP) : way).normalize();
    };
    const hit = mark(boneName, near, thick, outward, line, half, round ? half * 0.9 : made === 'saw' ? half * 0.4 : Math.max(half * 0.18, 0.0034), 0.03, 0.55 + 0.45 * power, false, made, bladeWay);
    alter(hit.wound, null, null, true);                                                       // the blade itself keeps it closed
    bleed(boneName, hit, 0.035, 0.7, 1);
    blood.spray(hit.at, swing, outward, 0.4 + 0.5 * power, 'stab');
    hurtLeg(boneName, hit.at, 0.6);
    hurt(boneName, (13 + 20 * power) * weight, swing, power * 0.5);
    push.multiplyScalar(0.15);                                                                  // he doesn't fly back: he is stuck on it
    if (weapon.blunt || made === 'saw') { blood.chunks(hit.at, swing, outward, 3, 0.009); blood.spray(hit.at, swing, outward, 0.5, 'smash'); }
    if (weapon.stuck?.has(enemy) || !weapon.path) return;

    hang({ boneName, hit, thick, weight, weapon, line, half, made, round });
  }

  /** From now on he hangs on the blade. With `chop` it is an axe that bit into him with its edge. */
  function hang({ boneName, hit, thick, weight, weapon, line, half, made, round, chop = false }) {
    const [from, to] = flesh.ends(boneName);
    const end = to.on ? to : from;
    a.subVectors(end.at, from.at);
    const t = end === from ? 0 : THREE.MathUtils.clamp(b.subVectors(hit.at, from.at).dot(a) / Math.max(a.lengthSq(), 1e-6), 0, 1);
    const inBone = hit.at.clone().applyMatrix4(matrix.copy(bones[boneName].matrixWorld).invert());
    const hold = { blade: true, bone: boneName, at: hit.at.clone(), offset: new THREE.Vector3(), pulling: 0, torn: 0, link: { a: from, b: end, t, at: hit.at.clone(), power: 0.8 }, get owner() { return enemy; }, letGo() {} };
    const offset = new THREE.Vector3();
    flesh.holds.push(hold.link);
    holds.push(hold);
    const one = { weapon, boneName, bone: bones[boneName], inBone, hit, thick, hold, deepest: chop ? 0.03 : 0, last: 0, carry: 0, age: 0, through: chop, half, left: false, chop, deadly: false };
    const sticks = weapon.bites ?? 0;

    const entry = new THREE.Vector3(), way = new THREE.Vector3(), on = new THREE.Vector3(), was = new THREE.Vector3();
    const move = new THREE.Vector3(), change = new THREE.Vector3(), drift = new THREE.Vector3(), aside = new THREE.Vector3();
    one.update = (seconds, bladeNow) => {
      one.age += seconds;
      if (one.left) { // you let go of it, so it just sits there
        if (gone.has(boneName)) return void one.free();
        if (!one.tied) return;
        // it sits in somebody else too: he stays on the same blade
        way.subVectors(bladeNow.to, bladeNow.from).normalize();
        entry.copy(inBone).applyMatrix4(bones[boneName].matrixWorld);
        offset.lerpVectors(hold.link.a.at, hold.link.b.at, t).sub(entry);
        hold.link.at.copy(hold.at.copy(bladeNow.to).addScaledVector(way, -one.last).add(offset));
        return;
      }
      entry.copy(inBone).applyMatrix4(bones[boneName].matrixWorld);
      way.subVectors(bladeNow.to, bladeNow.from);
      const long = way.length();
      way.divideScalar(long);
      if (one.age <= seconds) one.last = Math.max(on.subVectors(bladeNow.to, entry).dot(way), 0.01);
      // How does the blade move? He is heavy: he comes along when you pull slowly, but a quick pull slides it out.
      on.copy(bladeNow.to).addScaledVector(way, -one.last);                                     // the place on the blade that is in the wound
      if (one.age > seconds) {
        move.subVectors(on, was).divideScalar(seconds);
        const inwards = move.dot(way);
        move.addScaledVector(way, -inwards);
        if (inwards > 0) {
          one.last += inwards * seconds * 0.92;                                                    // it goes in easily
          one.carry *= Math.exp(-seconds * 8);
        } else {
          one.carry = Math.min(one.carry + THREE.MathUtils.clamp(-inwards - one.carry, -seconds * 20, seconds * (2.2 + 9 * sticks)), 1 + 1.5 * sticks); // an axe holds on much harder than a sword
          one.last -= Math.max(-inwards - one.carry, 0) * seconds;
        }
        drift.add(change.subVectors(move, drift).clampLength(0, seconds * 6));
        aside.addScaledVector(move.sub(drift), seconds).multiplyScalar(Math.exp(-seconds * 5));
      }
      one.last = Math.min(one.last, long, weapon.deepest ?? 9);                                  // it can't go in further than that
      if (one.last < 0.004 || gone.has(boneName)) return void pullOut(one, way);
      if (aside.length() > BLADE_STAYS * (chop ? 1.5 : 1)) return void tearOut(one, way, aside.clone().normalize());
      was.copy(bladeNow.to).addScaledVector(way, -one.last);
      offset.lerpVectors(hold.link.a.at, hold.link.b.at, t).sub(entry);                          // from the wound to the line between his joints
      hold.at.copy(was).sub(aside).add(offset);
      hold.link.at.copy(hold.at);
      const depth = one.last;
      if (depth > one.deepest) {
        lose((depth - one.deepest) * 95 * weight);
        one.deepest = depth;
        if (!one.deadly && !chop) {
          const what = reaches(boneName, entry, way, depth);
          if (what) { one.deadly = true; vital(what); }
        }
        weapon.coat.add(seconds * 1.5);
        pain = 1;
      }
      // it comes out at his back
      if (!one.through && depth > thick * 2 + 0.03) {
        one.through = true;
        const back = way.clone();
        const far = { onBody: entry.clone().addScaledVector(way, thick), onBlade: entry };
        eachPart((name) => name === boneName); // puts the ends of this part back in c and d
        const exit = mark(boneName, { ...far, onBody: closest(entry, b.copy(entry).addScaledVector(way, 0.5), c, d).onBody.clone() }, thick, back, line, half * 0.85, round ? half * 0.8 : 0.0045, 0.018, 0.7, false, made);
        bleed(boneName, exit, 0.09, 0.4, 2);
        blood.spray(exit.at, way, way, 0.8, 'through');
      }
    };
    /** You let go of the weapon and it stays in him, or you take it again. */
    one.leave = (left, tied = false) => {
      if (one.left === left) return;
      one.left = left;
      one.tied = left && tied;
      one.age = 0;
      one.carry = 0;
      aside.set(0, 0, 0);
      drift.set(0, 0, 0);
      if (tied) return;
      if (left) {
        flesh.holds = flesh.holds.filter((link) => link !== hold.link);
        if (holds.includes(hold)) holds.splice(holds.indexOf(hold), 1);
      } else {
        wake();
        flesh.holds.push(hold.link);
        holds.push(hold);
      }
    };
    one.free = () => {
      flesh.holds = flesh.holds.filter((link) => link !== hold.link);
      if (holds.includes(hold)) holds.splice(holds.indexOf(hold), 1);
      if (blades.includes(one)) blades.splice(blades.indexOf(one), 1);
      weapon.stuck?.drop(one);
      weapon.cooling = 0.3;
      alter(hit.wound, null, null, false);
    };
    blades.push(one);
    (weapon.stuck ??= new Skewer(weapon)).add(one);
  }

  /** What a point that is this deep in him gets to: his brain, his throat or his heart. */
  function reaches(boneName, entry, way, depth) {
    if (boneName === 'head') return depth > 0.06 * size ? 'brain' : null;
    if (boneName === 'neck_01') return depth > 0.045 * size ? 'throat' : null;
    if (!/^(spine_0[23]|clavicle_[lr])$/.test(boneName)) return null;
    const heart = homeOf('spine_03').lerp(homeOf('neck_01'), 0.3).add(a.set(0.022, 0, 0.05).multiplyScalar(size)).applyMatrix4(matrix.multiplyMatrices(bones.spine_03.matrixWorld, restInverse.spine_03));
    const t = THREE.MathUtils.clamp(a.subVectors(heart, entry).dot(way), 0, depth);
    return a.copy(entry).addScaledVector(way, t).distanceTo(heart) < 0.058 * size ? 'heart' : null;
  }

  /** The blade comes out the way it went in: now it really starts to bleed. */
  function pullOut(one, way) {
    one.free();
    const { hit, boneName, deepest, half } = one;
    if (gone.has(boneName)) return;
    const deep = THREE.MathUtils.clamp(deepest / 0.16, 0.15, 1.2);
    alter(hit.wound, /spike|blunt|saw/.test(one.weapon.wound) ? 1.1 : 1.7 + 1.1 * deep, 0.6 + 0.6 * deep, boneName === 'neck_01', 0.10);
    const at = one.inBone.clone().applyMatrix4(bones[boneName].matrixWorld);
    bleed(boneName, hit, 0.06 + 0.10 * deep, 0.28, 2 + Math.round(3 * deep));
    blood.spray(at, way.clone().negate(), way.clone().negate(), 0.35 + 0.65 * deep, 'pull');
    one.weapon.coat.add(0.25 + 0.3 * deep);
    if (boneName === 'neck_01') bleedOut(true, random(7, 10));
    else if (/spine|pelvis|upperarm|thigh/.test(boneName)) holdOnto(hit.wound, boneName, random(4, 9));
    pulledOut(deep);
  }
  function pulledOut(deep) {
    if (puppet) return void ask('pulledOut', deep);
    if (state === 'dead') return;
    health -= 5 + 7 * deep;
    pain = 1;
    if (health <= 0) die();
    else if (isUp()) { play('Flinch', 0.07, 1.1); enter('hurt'); reacting = 0.4; pace = 0; combo = []; }
  }
  /** He loses some health, without anything else. */
  function lose(amount) {
    if (puppet) owed += amount;
    else if (state !== 'dead') { health -= amount; if (health <= 0) die(); }
  }

  /** The blade is pulled out sideways: that leaves a long open cut. */
  function tearOut(one, way, side) {
    one.free();
    const { boneName, thick } = one;
    if (gone.has(boneName)) return;
    const at = one.inBone.clone().applyMatrix4(bones[boneName].matrixWorld);
    eachPart((name) => name === boneName);
    const near = { onBody: closest(at, b.copy(at).addScaledVector(way, 0.4), c, d).onBody.clone() };
    const cutLine = (out) => side.clone().addScaledVector(out, -side.dot(out)).normalize();
    const hit = mark(boneName, near, thick, way.clone().negate().addScaledVector(side, 0.5), cutLine, Math.min(0.05 + thick * 0.4, thick * 1.1), 0.016, 0.028, 1, false, 'cut');
    bleed(boneName, hit, 0.13, 0.4, 6);
    blood.spray(hit.at, side, hit.out.clone().transformDirection(matrix.multiplyMatrices(bones[boneName].matrixWorld, restInverse[boneName])), 1.1, 'cut');
    const loosens = ripsAt(boneName);
    if (loosens && boneName !== 'head') wear[loosens] = (wear[loosens] ?? 0) + 0.35;
    one.weapon.coat.add(0.4);
    blood.chunks(hit.at, side, way.clone().negate(), 3, 0.011);
    if (boneName === 'neck_01') bleedOut(true, random(6, 9));
    else if (/spine|pelvis/.test(boneName)) holdOnto(hit.wound, boneName, random(4, 9));
    hurt(boneName, 24, side, 0.9);
  }

  function cut(boneName, near, thick, weight, speed, power, bladeWay, slice, from, to, weapon = null) {
    const swing = speed.clone().normalize();
    const hitAt = near.onBody.clone();
    // The side that gets cut: the one facing the handle, turned a bit to where the swing came from.
    const outward = near.onBlade.clone().sub(near.onBody).divideScalar(thick).multiplyScalar(0.35).addScaledVector(bladeWay, -1).addScaledVector(swing, -0.4);
    // A blade leaves a line where the flat path of the swing meets the skin.
    const plane = new THREE.Vector3().crossVectors(bladeWay, swing);
    const line = (out) => {
      const way = new THREE.Vector3().crossVectors(out, plane);
      return (way.lengthSq() < 0.01 ? way.crossVectors(out, UP) : way).normalize();
    };
    const saws = !!weapon?.saw && weapon.throttle > 0.5, again = saws && lived - sawed < 0.32; // a saw makes one long wound, not ten a second
    let hit;
    if (again) hit = { at: near.onBody.clone().addScaledVector(outward.normalize(), thick), out: null };
    else {
      if (saws) sawed = lived;
      hit = mark(boneName, near, thick, outward, line, Math.min(0.055 + 0.10 * power, thick * 1.25), 0.0055 + 0.0095 * power, 0.012 + 0.018 * power, 0.25 + 0.75 * power, false, saws ? 'saw' : 'cut');
      bleed(boneName, hit, 0.035 + 0.075 * power, 0.5, 2 + Math.round(4 * power));
    }
    blood.spray(hit.at, swing, outward, saws ? 0.35 : power, 'cut');
    if (power > 0.5) blood.chunks(hit.at, swing, outward.clone().normalize(), Math.round(random(0, saws ? 1.2 : 1 + 2.4 * power)), 0.009);
    if (hit.wound && power > 0.4 && /spine|pelvis|upperarm|thigh/.test(boneName)) holdOnto(hit.wound, boneName, random(3, 7));
    const wasStanding = isUp() || (state === 'dying' && !dying.fell);
    hurtLeg(boneName, near.onBlade, 0.35 + 0.65 * power);
    hurt(boneName, (12 + 34 * power) * weight, swing, power);

    // Does it go all the way through?
    let target = boneName === 'head' ? null : ripsAt(boneName);
    if (boneName === 'head' && !topless && near.onBody.distanceTo(place('head', a)) > 0.05 * size) target = 'skull';     // above his mouth
    if (/^(pelvis|spine_0[12])$/.test(boneName) && !halved) target = 'waist';
    let through = hitAt;
    if (kindOf(boneName) === 'hand') { // a blade that meets his fingers takes those
      let closestFinger = 0.03 * size;
      eachPart((finger, fat) => {
        const gap = closest(from, to, c, d).gap - fat;
        if (gap < closestFinger && (power < 0.7 || slice < 0.7)) {
          closestFinger = gap;
          target = finger;
          through = null;
        }
        return false;
      }, FINGER_PARTS);
    }
    // an axe that doesn't go through stays in him: you have to pull it out
    const bites = () => {
      if (/hand|lowerarm|foot|calf/.test(boneName) || (atHisNeck && boneName !== 'neck_01')) return; // too thin, or the swing goes on to his neck
      if (!weapon?.bites || !weapon.bite || saws || weapon.stuck || !hit.wound || power < 0.45 || Math.random() > 0.3 + 0.5 * weapon.bites) return;
      alter(hit.wound, null, null, true);
      noise('crunch', hit.at, 0.7);
      hang({ boneName, hit, thick, weight: weight * 0.5, weapon, line, half: 0.05, made: 'cut', round: false, chop: true });
    };
    if (!target) return bites();
    const { tough } = PARTS[target] ?? PARTS[kindOf(target)];
    wear[target] = (wear[target] ?? 0) + power * slice / (tough * (state === 'dead' ? 1 : person.tough ?? 1) * Math.max(person.girth, 0.85) * (state === 'dead' || state === 'dying' ? EASY_WHEN_DEAD : 1));
    if (brain && !mortal() && /^(neck_01|waist|skull)$/.test(target)) { // he is much too strong for that, until he is nearly finished
      wear[target] = Math.min(wear[target], 0.85);
      if (target === 'neck_01' && power > 0.4) { if (hit.out) bleed('neck_01', hit, 0.12, 0.4, 5); }
      return bites();
    }
    if (target === 'neck_01') {
      if (wear[target] >= 0.93) stiff = wasStanding ? 0.75 : 0;                                  // off with his head
      else if (state !== 'dead' && power > 0.2) { // not through, but his throat is open
        place('neck_01', c);
        place('head', d);
        return void slit(near, thick, swing, power, weapon);
      }
      if (wear[target] >= 0.93) wear[target] = 1;
    }
    if (wear[target] < 1) return bites();
    if (target === 'waist') return void halve(boneName, hitAt, plane, swing.clone().multiplyScalar(0.5 + power));
    if (target === 'skull' && wasStanding) stiff = 0.5;
    if (target === 'skull') { if (!sever('head', hitAt, swing.clone().multiplyScalar(0.7 + power).addScaledVector(UP, 0.9), false, plane.normalize(), 'skull')) wear.skull = 0.5; return; }
    // the cut follows the swing, unless the swing went along the limb
    plane.normalize();
    const limb = bones[target] && farEnd(target) ? place(farEnd(target).name, a).sub(place(target, b)).normalize().clone() : null;
    if (limb && plane.dot(limb) < 0) plane.negate();
    const tilt = limb && plane.dot(limb) > 0.45 ? plane : null;
    if (target === 'neck_01') swing.multiplyScalar(0.55).y += 0.55;                                // his head flies up and spins away
    if (!sever(target, through, swing.clone().multiplyScalar(0.8 + 1.7 * power).addScaledVector(UP, 0.7), false, tilt)) wear[target] = 0.6;
  }

  // Where all his parts are right now, worked out once per picture and only when a drop comes near.
  const shape = [];
  let shaped = -1, moment = 0;
  /** Whether a drop that flies from one place to another lands on him. If it does, it stays there. */
  function catches(from, to, one) {
    if (sinking > 0) return false;
    place('spine_01', a);
    if (Math.abs(to.x - a.x) > 1.3 || Math.abs(to.z - a.z) > 1.3 || to.y > a.y + 1.2) return false;
    if (shaped !== moment) {
      shaped = moment;
      let i = 0;
      eachPart((first, thick) => {
        const part = (shape[i++] ??= { from: new THREE.Vector3(), to: new THREE.Vector3() });
        part.bone = first;
        part.thick = thick;
        part.from.copy(c);
        part.to.copy(d);
        return false;
      });
      shape.length = i;
    }
    for (const part of shape) {
      if (!flightHits(from, to, part.from, part.to, part.thick, b)) continue;
      const at = b.clone();
      soak.land(part.bone, at, one.speed, one.spray ? 0.0045 : one.size);
      if (one.spray) for (let i = 0; i < 5; i++) soak.land(part.bone, b.set(at.x + random(-0.07, 0.07), at.y + random(-0.07, 0.07), at.z + random(-0.07, 0.07)), one.speed, random(0.0012, 0.0026));
      return true;
    }
    return false;
  }

  /** You hear his shoes on the concrete. */
  const lifted_ = { l: false, r: false }, ankle = homeOf('foot_l').y;
  function footsteps(headAt) {
    if (!isUp() || brain || Math.hypot(headAt.x - body.position.x, headAt.z - body.position.z) > 11) return;
    for (const s of ['l', 'r']) {
      if (!has(`foot_${s}`)) continue;
      const { y } = place(`foot_${s}`, a);
      if (y > ankle + 0.055 * size) lifted_[s] = true;
      else if (lifted_[s] && y < ankle + 0.022 * size) { lifted_[s] = false; noise('step', a.clone(), Math.min(0.22 + Math.abs(pace) * 0.13, 0.6), 1 / size ** 0.5); }
    }
  }

  /** A bloody body that slides over the floor leaves a trail. */
  function trail() {
    if (isUp() && Math.abs(pace) > 0.1) { // bloody shoes leave prints
      for (const s of ['l', 'r']) {
        const one = steps_[s];
        if (!has(`foot_${s}`)) continue;
        place(`foot_${s}`, a);
        if (a.y > 0.13 * size) continue;
        one.wet = Math.max(one.wet, blood.wetAt(a.x, a.z));
        if (one.wet < 0.12 || Math.hypot(a.x - one.x, a.z - one.z) < 0.3) continue;
        place(`ball_${s}`, b);
        blood.footprint(a.x * 0.5 + b.x * 0.5, a.z * 0.5 + b.z * 0.5, Math.atan2(b.x - a.x, b.z - a.z), one.wet, 0.31 * size);
        one.x = a.x;
        one.z = a.z;
        one.wet *= 0.74;
      }
    }
    if (soak.bloody < 0.7 || !moving || asleep) { dragged.ready = false; return; }
    const open = stumps.find((one) => !one.piece && one.part !== 'finger');
    if (open) a.copy(open.at).applyMatrix4(bones[open.bone].matrixWorld);
    else place('spine_02', a);
    if (a.y > 0.26) { dragged.ready = false; return; }
    if (!dragged.ready) { dragged.at.copy(a); dragged.ready = true; return; }
    const far = Math.hypot(a.x - dragged.at.x, a.z - dragged.at.z);
    if (far < 0.13) return;
    if (far < 0.8) blood.smear(dragged.at, a, open ? 0.12 + open.thick * 1.6 : 0.2 + Math.min(soak.bloody * 0.08, 0.2));
    dragged.at.copy(a);
  }

  /** Blinking, and a face full of pain when he is hurt. */
  function moveFace(seconds) {
    pain = Math.max(pain - seconds * (losing > 0.01 ? 0.25 : 1.1), state === 'dead' ? 0.35 : losing > 0.01 ? 0.45 : 0);
    nextBlink -= seconds;
    if (nextBlink < 0) nextBlink = random(1.6, 5);
    const closed = state === 'dead' ? 0.62 : knocked > 0 ? 0.95 : nextBlink < 0.14 ? 1 : 0;
    blink = THREE.MathUtils.damp(blink, closed, 30, seconds);
    for (const face of faces) {
      const { Blink = 0, Pain = 1 } = face.morphTargetDictionary ?? {};
      face.morphTargetInfluences[Blink] = Math.min(blink, 1 - pain * 0.35);
      face.morphTargetInfluences[Pain] = THREE.MathUtils.damp(face.morphTargetInfluences[Pain], pain, 14, seconds);
    }
  }

  function update(seconds, headAt, active) {
    if (seconds <= 0) return;
    clock += seconds;
    if (puppet) follow(seconds);
    else {
      if (active && state === 'waiting' && clock > 0) enter('hunting');
      if (state !== 'dead' && state !== 'waiting') think(seconds, headAt);
    }

    lived += seconds;
    if (enemy.held) keptAt = lived;
    if (tiny.length) { const close = Math.hypot(headAt.x - body.position.x, headAt.z - body.position.z) < 2.8; for (const part of tiny) part.visible = close; }
    knocked -= seconds;
    if (isUp()) landed_ = state === 'waiting' || clock > 0.05 ? false : landed_;
    else if (!landed_ && place('pelvis', a).y < 0.34 * size) { landed_ = true; noise('fall', a, person.boss ? 1.6 : 0.9, person.boss ? 0.6 : 1); if (person.boss) { effects?.dust(a.x, a.z, 1.6); effects?.shake(1, body.position); } }
    if (brain) { brain.follow(seconds); brain.steps(isUp()); }
    // Every open wound costs him blood. When nearly all of it is gone he can't stand any more.
    let leak = losing + chestLeak, worst = null;
    if (!puppet && state !== 'dead' && state !== 'waiting' && state !== 'dying') {
      for (const wound of wounds.wounds) {
        if (wound.blunt || wound.plugged) continue;
        const much = wound.strength * Math.exp(-wound.age * 0.035) * 0.0062;
        leak += much;
        if (much > (worst?.much ?? 0)) worst = { much, wound };
      }
      health -= leak * person.health * seconds;
      const least = person.health * FAINTS_AT;
      if (leak > 0.004 && health < least && state !== 'crawling') {
        const stump = stumps.find((one) => !one.piece && /arm|hand/.test(one.part));
        health = Math.max(health, least * 0.5);
        bleedOut(false, random(5, 8), stump ? { bone: bones[stump.bone], local: stump.at, outward: stump.way } : worst?.wound ?? null);
      } else if (health <= 0) die();
    }
    const bled = THREE.MathUtils.clamp(1 - health / (person.health * 0.62), 0, 1) * (leak > 0 || state === 'dead' || state === 'dying' ? 1 : 0.5);
    paleness = THREE.MathUtils.damp(paleness, Math.max(bled, state === 'dead' ? 0.8 : 0), 0.5, seconds);
    wounds.pale(paleness);

    if (state === 'dead') {
      if (!pooled && clock > 1.3) {
        pooled = true;
        place('spine_02', a);
        blood.pool(a.x, a.z, 1.5 * size);
        for (const stump of stumps) {
          if (stump.piece || stump.part === 'finger') continue;
          a.copy(stump.at).applyMatrix4(bones[stump.bone].matrixWorld);
          blood.pool(a.x, a.z, 0.5 + stump.thick * 9);
        }
      }
      if (sinking > 0) {
        sinking += seconds;
        body.position.y = -(sinking / SINKS_FOR) * 0.4;
        for (const piece of pieces) piece.sink((sinking / SINKS_FOR) * 0.4);
        body.updateMatrixWorld(true);
      }
    }

    if (!asleep && sinking === 0) {
      moved.forEach((bone, i) => { bone.quaternion.copy(clean[i].turn); bone.position.copy(clean[i].at); });
      if (state !== 'dead') mixer.update(seconds);
      moved.forEach((bone, i) => { clean[i].turn.copy(bone.quaternion); clean[i].at.copy(bone.position); });
      body.updateMatrixWorld(true);
      if (puppet) showPuppet(seconds, headAt);
      else {
        body.position.y = 0;
        if (isUp()) { limp(seconds); aimAt(seconds, headAt); }
        physics(seconds);
      }
      pull(seconds);
    }
    moment += 1;
    moveFace(seconds);
    wounds.update(seconds, blood, state !== 'dead', enemy);
    soak.update(seconds);
    trail();
    footsteps(headAt);
    pump(seconds);
    if (reaching.some((hold) => hold.gut)) gutsUntil = lived + 5;
    if ((!asleep || lived < gutsUntil) && sinking === 0) moveGuts(seconds);
    limbs?.update(seconds);
    chest?.update(seconds, state === 'dead' ? 0 : THREE.MathUtils.clamp(health / person.health, 0.15, 1));
    if (chestLeak && state !== 'dead' && Math.random() < seconds * 14) { // it pours out
      a.copy(wounds.opening).applyMatrix4(matrix.multiplyMatrices(bones.spine_03.matrixWorld, restInverse.spine_03));
      allBlood.drop(a.addScaledVector(UP, -0.05), b.set(random(-0.3, 0.3), random(-0.4, 0.2), random(-0.3, 0.3)), random(0.003, 0.006));
    }
    if (spills.length) moveSpills(seconds);
    if (reaching.length) moveInside();
    if (sinking === 0) for (const piece of pieces) piece.update(seconds);

    place('neck_01', a);
    neckSpeed.lerp(b.subVectors(a, neckWas).divideScalar(seconds).clampLength(0, 3), Math.min(seconds * 20, 1));
    neckWas.copy(a);

    place('pelvis', a);
    shadow.position.set(a.x, 0.0015, a.z);
    shadow.rotation.y = yaw;
    shadow.visible = isUp();
  }

  // ---------------------------------------------------------------- when somebody else's headset moves him

  /** What his own headset says about him: how he is, and what he does. */
  function follow(seconds) {
    if (owed > 0) { ask('lose', owed); owed = 0; }
    if (!seen.fresh || player) return;
    health = seen.health * person.health;
    pain = Math.max(pain, seen.pain);
    if (seen.state !== state) {
      if (state === 'dying') dying.jets.forEach(blood.stopJet);
      if (seen.state === 'dying') dying.hands = 0;
      if (seen.state === 'dead' && state !== 'dying' || seen.state === 'dying') { voice('death'); brain?.drop(); }
      else if (seen.state === 'hurt') voice('pain', 0.8);
      enter(seen.state);
    }
    if (actions[seen.action] && playing !== actions[seen.action]) play(seen.action, 0.15);
    if (state === 'dying') {
      dying.time = Math.min(dying.time + seconds, dying.lasts);
      dying.hands = Math.min(dying.hands + seconds / 0.3, 1);
    }
  }

  const turned = new THREE.Quaternion();
  /** Turns a bone the way it has to be in the room, seen from its rest pose. */
  function turnTo(name, way) {
    const bone = bones[name];
    bone.quaternion.setFromRotationMatrix(matrix.extractRotation(bone.parent.matrixWorld)).invert().multiply(way).multiply(turned.setFromRotationMatrix(rest[name]));
    bone.updateMatrixWorld(true);
  }

  /** When the real arm of a player is longer than this one, it stretches a little, so his hand is where it really is. */
  function longArm(upper, lower, hand, at) {
    for (const bone of [lower, hand]) bone.position.copy((bone.userData.home ??= bone.position.clone()));
    upper.updateMatrixWorld(true);
    a.setFromMatrixPosition(upper.matrixWorld); b.setFromMatrixPosition(lower.matrixWorld); c.setFromMatrixPosition(hand.matrixWorld);
    const long = THREE.MathUtils.clamp(a.distanceTo(at) / ((a.distanceTo(b) + b.distanceTo(c)) * 0.99), 1, 1.5);
    if (long === 1) return;
    for (const bone of [lower, hand]) bone.position.multiplyScalar(long);
    upper.updateMatrixWorld(true);
  }

  function showPuppet(seconds, headAt) {
    if (!seen.fresh) return;
    const far = a.subVectors(seen.at, body.position).setY(0).length();
    pace = THREE.MathUtils.damp(pace, far < 1 ? far / seconds : 0, 8, seconds);
    body.position.set(seen.at.x, 0, seen.at.z);
    yaw = seen.yaw;
    body.rotation.y = yaw;
    body.updateMatrixWorld(true);
    moving = true;
    loose = 1;
    flesh.readGoals();
    flesh.show(seen.joints, seen.count, seconds);
    for (const hold of holds) hold.link.at.copy(hold.at);
    if (holds.length && !player) { weighHolds(); flesh.nudge(seconds); }                // what you hold stays in your hand
    bend(seconds);
    flesh.pose(1);
    if (player) {
      if (!flatHand.l) readHands();
      turnTo('head', seen.head);
      for (const s of ['l', 'r']) {
        const hand = seen.hands[s];
        if (!hand.on) continue;
        longArm(bones[`upperarm_${s}`], bones[`lowerarm_${s}`], bones[`hand_${s}`], hand.at);
        reachTo(bones[`upperarm_${s}`], bones[`lowerarm_${s}`], bones[`hand_${s}`], hand.at);
        turnTo(`hand_${s}`, hand.turn);
        for (const finger of FINGERS) for (const k of [1, 2, 3]) {
          const { axis, flat, most } = curls[`${finger}_0${k}_${s}`];
          bones[`${finger}_0${k}_${s}`].quaternion.setFromAxisAngle(axis, most * hand.fingers[THUMB_FIRST.indexOf(finger)] * 1.08).multiply(flat);
        }
        bones[`hand_${s}`].updateMatrixWorld(true);
      }
    } else if (state === 'dying') {
      findSpot(dying.spot, dying.throat);
      if (dying.hands > 0) for (const s of ['l', 'r']) palmOn(s, dying.hands);
      if (dying.throat) hush(() => gush(seconds, dying.time / dying.lasts));
    } else if (isUp()) lookAt(headAt);
  }

  /** What others did to him. The names are the same as what `tell`, `ask` and `report` send. */
  const spotOf = (bone, local, outward) => (bone && bones[bone] && local ? { bone: bones[bone], local, outward } : null);
  const DO = {
    spray: allBlood.spray,
    chunks: (at, swing, outward, count, ...more) => allBlood.chunks(at, swing, outward, Math.min(count, 24), ...more),
    soak_mark: (...args) => soak.mark(...args),
    soak_stream: (...args) => soak.stream(...args),
    soak_soakFrom: (bone, from, to, out, reach, quick) => soak.soakFrom(bone, from, to, out, Math.min(reach, 0.4), quick),
    wound: (tag, bone, middle, out, along, half, width, depth, strength, ...more) => putWound(tag, bone, middle, out, along, Math.min(half, 0.3), Math.min(width, 0.08), Math.min(depth, 0.08), Math.min(strength, 2), ...more),
    dent: (at, outward, reach, deep) => dent(at, outward, THREE.MathUtils.clamp(reach, 0.01, 0.12), THREE.MathUtils.clamp(deep, -0.008, 0.06)),
    bleed: (bone, start, end, out, reach, quick, streams) => bleed(bone, { start, end, out }, Math.min(reach, 0.4), quick, Math.min(streams, 8)),
    change: (tag, ...args) => { if (marked.has(tag)) alter(marked.get(tag), ...args); },
    sever: (bone, along, flat, fly, ripped, kind, tag, stands) => {
      if (stands > 0) stiff = Math.min(stands, 1);
      if (Object.hasOwn(PARTS, kind)) severAt(bone, THREE.MathUtils.clamp(along, 0.07, 0.9), flat, fly.clampLength(0, 8), ripped, kind, tag);
    },
    halve: (high, flat, fly, ripped, tag) => halveAt(high, flat, fly.clampLength(0, 8), !!ripped, tag ?? newTag()),
    chop: (tag, index, t, fly, ...tags) => { const piece = pieces.find((one) => one.tag === tag); if (piece) chopAt(piece, index, t, fly.clampLength(0, 8), tags); },
    breakBone: (part, out, opens) => { if (!broken[part] && SIDES.some((one) => one.part === part)) breakNow(part, out, opens); },
    tear: tearNow,
    open: (at, open) => openChest(at.clampLength(0, 1.1), THREE.MathUtils.clamp(open, 0.01, 1)),
    organ: (key, tag, at) => { if (/^(Heart|Lung[LR]|Kidney2|Bowels2|Brain)$/.test(key)) takeOut(key, tag, at); },
    gut: (n, end) => freeGut(n, !!end),
    '!sleep': (seconds) => { if (state !== 'dead') { slept = lived; sleep(THREE.MathUtils.clamp(seconds, 0, 6)); } },
    '!sweep': (left, swing, power, heavy) => sweep(left ? 'l' : 'r', swing.clampLength(0, 1), THREE.MathUtils.clamp(power, 0, 1), !!heavy),
    lame: (l, r) => { lame.l = THREE.MathUtils.clamp(l, 0, 1); lame.r = THREE.MathUtils.clamp(r, 0, 1); },
    dying: (throat, time, lasts, ...spot) => Object.assign(dying, { throat, time, lasts: Math.max(lasts, 1), spot: spotOf(...spot), stain: 0, cough: 0.7 }),
    // these are only for his own headset
    '!hurt': (bone, amount, swing, power, heavy, shock) => hurt(bone, THREE.MathUtils.clamp(amount, 0, 999), swing.clampLength(0, 1.5), THREE.MathUtils.clamp(power, 0, 1), !!heavy, shock === null ? null : THREE.MathUtils.clamp(shock, 0, 3.5)),
    '!kicked': (bone, swing, power) => kicked(bone, swing.clampLength(0, 1), THREE.MathUtils.clamp(power, 0, 1)),
    '!shove': (bone, out, into) => shove(bone, out.clampLength(0, 1), THREE.MathUtils.clamp(into, 0, 8), 0.09),
    '!breakBone': (part, out) => { if (SIDES.some((one) => one.part === part) && !brain) breakBone(part, out); },
    '!vital': (what) => { if (/^(brain|throat|heart)$/.test(what)) vital(what); },
    hurl: (from, speed) => { if (brain) effects?.throwRock?.(from, speed.clampLength(0, 24)); },
    pound: (at, big, much) => { if (brain) pound(at, THREE.MathUtils.clamp(big, 0, 2), THREE.MathUtils.clamp(much, 0, 1)); },
    noise: (kind, at, loud, pitch) => noise(kind, at, Math.min(loud, 1.2), THREE.MathUtils.clamp(pitch, 0.5, 2)),
    '!lose': (amount) => lose(THREE.MathUtils.clamp(amount, 0, 200)),
    '!pulledOut': (deep) => pulledOut(THREE.MathUtils.clamp(deep, 0, 1.2)),
    '!bleedOut': (throat, lasts, ...spot) => bleedOut(throat, THREE.MathUtils.clamp(lasts, 2, 20), spotOf(...spot)),
    '!holdOnto': (bone, local, outward, on, longer) => { if (bones[bone]) holdOnto(spotOf(bone, local, outward), on, Math.min(longer, 20)); },
  };
  function replay(what, args) {
    if (!Object.hasOwn(DO, what) || (puppet && what[0] === '!')) return;
    try { hush(() => DO[what](...args)); } catch (error) { console.warn('That did not work here:', what, error); }
  }

  /** From now on this headset moves him. */
  function takeOver() {
    if (!puppet) return;
    puppet = false;
    if (seen.fresh) wake();
    flesh.left = 0;
    middle(wasAt);
    going.set(0, 0, 0);
    combo = [];
    breather = 1;
    loose = 1;
    reacting = 0.3;
    if (state === 'waiting' || state === 'punching') { play('Idle'); enter('hunting'); }
    else if (state === 'hurt') hurtFor = 0.4;
    else if (state === 'down' || state === 'rising') { state = 'hurt'; fall(); }
    else if (state === 'dying') { dying.start = health / Math.max(1 - dying.time / dying.lasts, 0.05); dying.fell = dying.time > dying.lasts * DROPS_AT; }
  }

  /** Stops you from walking through him: moves `position` out of his body if `headAt` is inside it. */
  function keepOut(headAt, position) {
    if (!isUp()) return;
    const x = headAt.x - body.position.x;
    const z = headAt.z - body.position.z;
    const distance = Math.hypot(x, z);
    const near_ = person.boss ? 0.9 : TOO_CLOSE;
    if (distance >= near_ || distance < 0.001) return;
    position.x += x / distance * (near_ - distance);
    position.z += z / distance * (near_ - distance);
  }

  let gloves = null;
  const enemy = {
    contacts, kickWith, bash, shove, brain, shootAt,
    /** Boxing gloves on his hands, for another player. */
    glove(yes) { if (yes || gloves) (gloves ??= makeGloves({ bones, rest, restInverse })).wear(yes); },
    get gloved() { return !!gloves?.on; }, knockOut, touch, skinAt,
    /** A weapon that is stuck in somebody else goes into him too. */
    pierce: (weapon) => Math.max(pushIn(weapon.path, weapon), 0),
    get knocked() { return knocked > 0; },
    get reeling() { return reeling > 0; },
    get choking() { return choking; },
    /** How far his chest is beaten open, from 0 to 1. */
    get opened() { return chest?.open ?? 0; },
    lame, hurtLeg, manner, limbs,
    /** Something terrible happens near him. */
    scare(seconds) { if (calm) scared = Math.max(scared, seconds); },
    get scared() { return scared > 0; },
    get unsteady() { return unsteady > 0; },
    seen, replay, takeOver, size,
    get sinking() { return sinking > 0; },
    /** A dead body that lies still. */
    get resting() { return asleep; },
    get puppet() { return puppet; },
    get player() { return player; },
    get yaw() { return yaw; },
    get painful() { return pain; },
    get action() { return Object.keys(actions).find((name) => actions[name] === playing) ?? 'Idle'; },
    actions: Object.keys(actions).sort(),
    /** Somebody else's headset moves him. */
    becomePuppet() { puppet = true; if (player) enter('hunting'); },
    /** `work(what, args)` is called for everything that others have to see too. */
    shareWith(work) { share = work; },
    sayDying() { if (state === 'dying') sayDying(); },
    /** Who he fights: `at` is where the eyes are, `zone` and `hit` are like those of your own body. */
    aim(at) { you = at; hitPlayer = at.hit; },
    /** For another player: where to punch him. It works like the same thing in me.js. */
    zone(name, target) {
      const front = c.set(Math.sin(yaw), 0, Math.cos(yaw));
      if (/head|chin|jaw/.test(name)) {
        place('head', target).addScaledVector(front, 0.05 * size).y += (name === 'chin' ? 0.0 : name === 'head' ? 0.08 : 0.04) * size;
        return name.startsWith('jaw') ? target.add(d.set(front.z, 0, -front.x).multiplyScalar(name === 'jawL' ? 0.065 : -0.065)) : target;
      }
      const [bone, forward, aside, up] = { chest: ['spine_03', 0.10, 0, 0.12], belly: ['spine_01', 0.11, 0, 0], ribsL: ['spine_02', 0.06, 0.13, 0.03], ribsR: ['spine_02', 0.06, -0.13, 0.03] }[name];
      return place(bone, target).addScaledVector(front, forward).add(d.set(front.z, 0, -front.x).multiplyScalar(aside)).addScaledVector(UP, up);
    },
    /** A player died: what is left is a body like any other. `mine` is whether this headset moves it from now on. */
    lieDown(mine) {
      player = false;
      const last = pending && lived - pending.at < 3 ? pending : null;
      pending = null;
      owed = 0;
      if (!mine) return;
      takeOver();
      if (last?.throat) { health = person.health * 0.3; return void bleedOut(true, random(7, 9)); }
      health = Math.min(health, 1);
      last?.run();
      if (state !== 'dead' && state !== 'dying') die();
    },
    /** Somebody else holds him, or a part of him. Returns the hold; move its `at` along with that hand. */
    heldFromAfar({ bone, tag, blade }, at, hand = null) {
      if (tag) {
        const spot = pieces.find((one) => one.tag === tag)?.near(at, 9);
        return spot ? take(hand, at, spot) : null;
      }
      if (puppet || !bones[bone] || gone.has(bone)) return null;
      const hold = take(blade ? null : hand, at, { bone, at });
      if (blade) { hold.blade = true; hold.link.power = 0.8; }
      return hold;
    },
    object: body, wounds, person, pieces, holds, soak, blades, catches, appear, update, hitWith, punchWith, draw, breakBone, partAt, halve, gashes, broken, caps, slit: (...all) => slit(...all), bleedOut, keepOut, near, sever, wear, gone, ends,
    wait(seconds) { if (isUp()) { enter('waiting'); clock = -seconds; } },
    hide(yes) { body.visible = shadow.visible = !yes; },
    /** Makes the things that are only needed when he gets hurt, so the first hit doesn't stutter. */
    warm() {
      gashes.start(meshes[0].parent);
      const at = homeOf('spine_02');
      soak.mark(at, at, new THREE.Vector3(0, 0, 1), 0.0001, 0, 0.001);
    },
    /** Lets a dead body sink into the floor. Not while you hold it. */
    sink() { if (!enemy.held) sinking ||= 0.001; },
    get held() { return holds.length > 0 || reaching.length > 0 || pieces.some((piece) => piece.holds.length > 0); },
    get sunk() { return sinking > SINKS_FOR; },
    get state() { return state; },
    get health() { return health; },
    get halved() { return halved; },
    get lifting() { return lifting; },
    get dying() { return state === 'dying' ? dying : null; },
    get clutch() { return clutch; },
    get losing() { return losing; },
    get punch() { return state === 'punching' ? { name: punch, zone, landed, goal, time: clock * person.speed } : null; },
    get flesh() { return flesh; },
    get isUp() { return isUp(); },
    get steps() { return state === 'rising' ? { back: steps === FROM_BACK, time: clock / riseTime } : null; },
    /** How long he has been lying there dead, since somebody last held him. */
    get deadFor() { return state === 'dead' ? Math.min(clock, lived - keptAt) : 0; },
    mend,
    /** Takes him out of the game and frees the memory he used. */
    remove() {
      share = null;
      chest?.remove();
      limbs?.dispose();
      for (const one of [...blades]) one.free();
      for (const piece of pieces) piece.remove();
      gashes.dispose();
      for (const one of [guts, ...moreGuts]) if (one) { scene.remove(one.tube.mesh); one.tube.dispose(); }
      soak.dispose();
      scene.remove(body, shadow);
      mixer.stopAllAction();
      for (const part of meshes) {
        part.geometry.dispose();
        part.skeleton.dispose();
        for (const value of Object.values(part.material)) if (value?.isTexture) value.dispose();
        part.material.dispose();
      }
      shadow.geometry.dispose();
      shadow.material.dispose();
    },
  };
  return enemy;
}

const p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), between = new THREE.Vector3();
const nearest = { onBlade: new THREE.Vector3(), onBody: new THREE.Vector3(), gap: 0 };

/** The two closest points of the lines a-b and c-d. */
function closest(a, b, c, d) {
  p1.subVectors(b, a);
  p2.subVectors(d, c);
  between.subVectors(a, c);
  const aa = p1.dot(p1), ee = p2.dot(p2), f = p2.dot(between), cc = p1.dot(between), bb = p1.dot(p2);
  const under = aa * ee - bb * bb;
  let s = under > 1e-8 ? THREE.MathUtils.clamp((bb * f - cc * ee) / under, 0, 1) : 0;
  let t = (bb * s + f) / Math.max(ee, 1e-8);
  if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-cc / aa, 0, 1); }
  else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((bb - cc) / aa, 0, 1); }
  nearest.onBlade.copy(a).addScaledVector(p1, s);
  nearest.onBody.copy(c).addScaledVector(p2, t);
  nearest.gap = nearest.onBlade.distanceTo(nearest.onBody);
  return nearest;
}

/** A soft dark patch under his feet, so he stands on the floor instead of floating. */
let shadowPicture = null;
function makeShadow(size) {
  if (!shadowPicture) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const draw = canvas.getContext('2d');
  const fade = draw.createRadialGradient(64, 64, 4, 64, 64, 62);
  fade.addColorStop(0, 'rgba(0,0,0,0.5)');
  fade.addColorStop(0.45, 'rgba(0,0,0,0.24)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  draw.fillStyle = fade;
  draw.fillRect(0, 0, 128, 128);
  shadowPicture = new THREE.CanvasTexture(canvas);
  }
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95 * size, 0.95 * size).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shadowPicture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  return patch;
}
