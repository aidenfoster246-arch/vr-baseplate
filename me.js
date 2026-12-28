import * as THREE from 'three';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { makeWounds } from './blood.js?v=26';
import { makePersonLookReal, patch } from './looks.js?v=26';
import { LONG_ENOUGH, alongArm, bonesOf, copyLook, keepOnly, outfitFor, skinTone } from './avatar.js?v=26';
import { Chest } from './chest.js?v=26';
import { makeGloves } from './guns.js?v=26';
import { makeLimbs } from './limbs.js?v=26';
import { handFrame } from './realhands.js?v=26';
import { JOINTS } from './body.js?v=26';
import { flightHits, frame, middleOf } from './reach.js?v=26';
import { Soak } from './soak.js?v=26';

// Your own body. Your head and your hands say where it is, and the rest follows: shoulders, elbows, back, hips and legs.
// Everything is in metres.
const EYES = new THREE.Vector3(0, 1.755, 0.125);     // where the eyes of the model are
const HOLDS = {                                      // where a controller is in each hand of the model (made in Blender)
  l: { o: [0.556041, 1.088319, 0.300324], x: [-0.762105, -0.647366, 0.010633], y: [-0.42032, 0.482192, -0.768649], z: [0.492471, -0.590261, -0.639582] },
  r: { o: [-0.556041, 1.088319, 0.300324], x: [-0.762105, 0.647366, -0.010633], y: [0.42032, 0.482192, -0.768649], z: [-0.492471, -0.590261, -0.639582] },
};
const CLOSING_SPEED = 16;                            // how fast fingers move
// Where a drop can land on you: from one joint to another, and how thick you are there.
const PARTS = [
  ['hand', 'middle_01', 0.045], ['middle_01', 'middle_03', 0.036], ['lowerarm', 'hand', 0.042], ['upperarm', 'lowerarm', 0.055],
  ['thigh', 'calf', 0.085], ['calf', 'foot', 0.06], ['foot', 'ball', 0.05],
];
const TRUNK = [['spine_03', 'neck_01', 0.16], ['spine_01', 'spine_03', 0.155], ['pelvis', 'spine_01', 0.155]];

const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), q4 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();
const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const twistOf = (from, to, axis) => { // how far `from` has to turn around `axis` to get to `to`
  v3.copy(from).addScaledVector(axis, -from.dot(axis)).normalize();
  v4.copy(to).addScaledVector(axis, -to.dot(axis)).normalize();
  return Math.atan2(v2.crossVectors(v3, v4).dot(axis), v3.dot(v4));
};

export function makeMe({ scene, renderer, head, grips, blood, noise = () => {} }) {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);
  const bones = {}, rest = {}, restInverse = {}, home = {}, restTurn = {};
  const wounds = makeWounds();
  const fingers = [];
  const sides = ['l', 'r'].map((s) => ({
    s, sign: s === 'l' ? 1 : -1, name: s === 'l' ? 'left' : 'right',
    hold: new THREE.Matrix4(), twist: 0, reach: 0,
    hand: new THREE.Vector3(), turn: new THREE.Quaternion(),
    foot: { at: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), yaw: 0, fromYaw: 0, toYaw: 0, step: 1, ready: false },
  }));
  const inHand = {};
  let ready = false;
  let soak = null;
  let standing = 1.62;          // how high your eyes are when you stand
  let yaw = 0;                  // which way your body faces
  let started = false;
  let phase = 0;
  let going = 0;                // 0: you stand, 1: your legs run
  let twist = 0;
  let legless = false;
  let hidden = false;
  const hips = new THREE.Vector3(), lastHips = new THREE.Vector3(), speed = new THREE.Vector3(), way = new THREE.Vector3(0, 0, 1);
  const eyes = new THREE.Vector3(), eyesTurn = new THREE.Quaternion(), front = new THREE.Vector3(), left = new THREE.Vector3();
  const capsules = [];
  const landed = new THREE.Vector3();

  new GLTFLoader().load('./models/me.glb', ({ scene: model, animations }) => {
    model.traverse((part) => {
      if (part.isBone) bones[part.name] = part;
      if (!part.isSkinnedMesh) return;
      part.frustumCulled = false;
      skeleton ??= part.skeleton;
      part.skeleton.bones.forEach((bone, i) => {
        restInverse[bone.name] = part.skeleton.boneInverses[i];
        rest[bone.name] = part.skeleton.boneInverses[i].clone().invert();
      });
      const look = part.material;
      first[look.name] = part;
      if (look.name === 'Shadow') { // your head: you only see its shadow
        look.colorWrite = look.depthWrite = false;
        part.castShadow = true;
        return;
      }
    });
    for (const name of Object.keys(rest)) {
      home[name] = new THREE.Vector3().setFromMatrixPosition(rest[name]);
      restTurn[name] = new THREE.Quaternion().setFromRotationMatrix(rest[name]);
      bones[name].userData.at = bones[name].position.clone();
    }
    for (const side of sides) {
      const { o, x, y, z } = HOLDS[side.s];
      side.hold.makeBasis(v1.fromArray(x), v2.fromArray(y), v3.fromArray(z)).setPosition(...o).invert().multiply(rest[`hand_${side.s}`]); // from the controller to the hand
    }
    const poses = {};
    for (const clip of animations) {
      poses[clip.name] = {};
      for (const track of clip.tracks) {
        const [bone, what] = track.name.split('.');
        if (what === 'quaternion') poses[clip.name][bone] = new THREE.Quaternion().fromArray(track.values);
      }
    }
    for (const name of Object.keys(poses.Open)) {
      if (/^(index|middle|ring|pinky|thumb)/.test(name)) fingers.push({ bone: bones[name], s: name.at(-1), name: name.split('_')[0], open: poses.Open[name], fist: poses.Fist[name], hold: poses.Hold[name], amount: 0 });
    }
    const add = (bone, to, thick) => {
      const end = home[to];
      parts.push({ bone, from: home[bone].clone(), to: end.clone(), thick });
      capsules.push({ bone, end: to, thick, a: new THREE.Vector3(), b: new THREE.Vector3() });
    };
    for (const [bone, to, thick] of TRUNK) add(bone, to, thick);
    for (const s of ['l', 'r']) for (const [bone, to, thick] of PARTS) add(`${bone}_${s}`, `${to}_${s}`, thick);
    root.add(model);
    first.home = first.Arms.parent;
    limbs = makeLimbs({
      scene, skeleton, noise, tone: skinTone(first.Arms),
      bleeds: (at, way_, much) => (much > 0.5 ? blood().spray(at, way_, way_, much, 'sever') : blood().drop(at, v1.copy(way_).multiplyScalar(0.6 + Math.random()), 0.003 + 0.003 * Math.random())),
    });
    for (const part of ['Arms', 'Clothes', 'Shoes', 'Skin', 'Shadow']) first[part].removeFromParent();
    putOnClothes(null);
    first.home.visible = !hidden;
    ready = true;
    if (waiting) { me.wear(waiting); waiting = null; }
    for (const [bone, thing] of worn) putOn(bone, thing);
  });

  /**
   * What you have on. `outfit` is what `outfitFor` made of somebody, or null for your own first clothes. Your arms are always your
   * own, because they are made to be seen from close by, but they get the colour of his skin.
   */
  let shown = [];
  function putOnClothes(outfit) {
    for (const part of shown) { part.removeFromParent(); if (part.userData.made) part.geometry.dispose(); part.material.dispose(); part.customDepthMaterial?.dispose(); }
    const again = (part, shape = part.geometry) => { const copy = new THREE.SkinnedMesh(shape, copyLook(part.material)); copy.bind(skeleton, part.bindMatrix); copy.frustumCulled = false; return copy; };
    const mineTone = (firstTone ??= skinTone(first.Arms)), tone = outfit?.tone ?? mineTone, list = [];
    // under a long sleeve there is no arm
    let armShape = first.Arms.geometry;
    if (outfit && outfit.sleeve > 0.35) {
      const { position } = armShape.attributes, on = bonesOf(first.Arms);
      armShape = new THREE.BufferGeometry();
      for (const [name, values] of Object.entries(first.Arms.geometry.attributes)) armShape.setAttribute(name, values);
      armShape.setIndex(first.Arms.geometry.index.clone());
      keepOnly(armShape, (i) => {
        const s = on[i].endsWith('_r') ? 'r' : 'l';
        return !/arm|clavicle|spine/.test(on[i]) || alongArm(new THREE.Vector3().fromBufferAttribute(position, i), home[`upperarm_${s}`], home[`lowerarm_${s}`], home[`hand_${s}`]) > Math.min(outfit.sleeve, 1.97) - LONG_ENOUGH / 0.25;
      });
    }
    const arms = again(first.Arms, armShape), neck = again(first.Skin), shadow = again(first.Shadow);
    for (const part of [arms, neck]) part.material.color.setRGB(...tone.map((one, i) => clamp(one / mineTone[i], 0.12, 1.6)));
    shadow.material.colorWrite = shadow.material.depthWrite = false;  // your head: you only see its shadow
    list.push(arms, neck, ...(outfit ? outfit.parts : [again(first.Clothes), again(first.Shoes)]));
    if (outfit) for (const part of outfit.parts) part.userData.made = true;
    const layers = [];
    for (const part of list) {
      makePersonLookReal(part, 0.12);
      const { name } = part.material;
      if (name === 'Arms' || name === 'Clothes' || (name === 'Skin' && part !== neck)) layers.push({ mesh: part, cloth: name === 'Clothes' });
      if (name === 'Skin' || name === 'Clothes') { // nothing hangs right in front of your eyes
        patch(part.material, 'near', (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', 'if (dot(vViewPosition, vViewPosition) < 0.026) discard;\n#include <map_fragment>');
        });
      }
    }
    shadow.castShadow = true;
    shown = [...list, shadow];
    for (const part of shown) first.home.add(part);
    soak?.dispose();
    soak = new Soak({ renderer, layers, bones, rest, parts, drip: (at) => blood().drop(at, v1.set(0, -0.1, 0), 0.0028) });
    layers.forEach(({ mesh, cloth }, i) => wounds.paintOn(mesh.material, soak.layers[i].texture, cloth));
    limbs.cover(list.map((mesh) => ({
      mesh,
      shape: mesh === arms ? first.Arms.geometry : undefined,
      muscle: mesh === arms ? 'arm' : mesh === neck ? null : 'leg',
      only: /Clothes|Shoes/.test(mesh.material.name) ? 'cloth' : null,
    })));
    limbs.setTone(tone);
  }
  let gloves = null, inside = null;
  let skeleton = null, limbs = null, firstTone = null, waiting = null;
  const first = {}, parts = [];

  /** Something you wear: it was made to fit your body in its rest pose, and moves along with one of your bones. */
  const worn = [];
  function putOn(bone, thing) {
    if (!ready) return void worn.push([bone, thing]);
    thing.matrixAutoUpdate = false;
    thing.matrix.copy(restInverse[bone]);
    bones[bone].add(thing);
  }

  /** Puts a bone the way it has to be in the room. `turned` is how far it is from the rest pose. */
  function setTurn(name, turned) {
    const bone = bones[name];
    q4.setFromRotationMatrix(m1.extractRotation(bone.parent.matrixWorld)).invert();
    bone.quaternion.copy(q4).multiply(turned).multiply(restTurn[name]);
    bone.updateMatrixWorld(true);
  }
  const place = (name, target) => target.setFromMatrixPosition(bones[name].matrixWorld);

  // ---------------------------------------------------------------- back and shoulders

  function moveTrunk(seconds, size) {
    head.getWorldPosition(eyes);
    head.getWorldQuaternion(eyesTurn);
    // which way you look, also when you look straight down
    front.set(0, 0, -1).applyQuaternion(eyesTurn);
    const steep = Math.abs(front.y);
    v1.set(0, 1, 0).applyQuaternion(eyesTurn).multiplyScalar(front.y < 0 ? 1 : -1);
    front.lerp(v1, steep * steep).setY(0).normalize();
    // your hands pull your chest along
    let hands = 0;
    v2.set(0, 0, 0);
    for (const { hand, tracked } of sides) if (tracked) { v2.add(v1.subVectors(hand, eyes).setY(0)); hands += 1; }
    if (hands === 2 && v2.length() > 0.3) front.addScaledVector(v2.normalize(), v2.dot(front) > 0 ? 0.75 : 0).normalize();
    const wanted = Math.atan2(front.x, front.z);
    if (!started) yaw = wanted;
    const gap = THREE.MathUtils.euclideanModulo(wanted - yaw + Math.PI, Math.PI * 2) - Math.PI;
    const left_ = Math.max(Math.abs(gap) - 1.0, 0) * Math.sign(gap); // it can't stay behind too far
    yaw += left_ + (gap - left_) * (1 - Math.exp(-seconds * (going > 0.3 ? 10 : 5)));
    front.set(Math.sin(yaw), 0, Math.cos(yaw));
    left.set(front.z, 0, -front.x);

    // one shoulder comes forward with a punch
    const ahead = (side) => (side.tracked ? v1.subVectors(side.hand, eyes).dot(front) : 0.15);
    twist = damp(twist, clamp((ahead(sides[1]) - ahead(sides[0])) * 0.75, -0.55, 0.55), 14, seconds);

    // your neck, and from there down to your hips. When you duck, you bend your back and your knees.
    const pivot = v3.set(0, -0.045, 0.080).multiplyScalar(size).applyQuaternion(eyesTurn).add(eyes);
    const low = Math.max(home.head.y * size - pivot.y, 0);
    const lean = legless ? 0.12 : clamp(low * 1.15, 0, 0.95) + going * 0.10;
    q1.setFromAxisAngle(UP, yaw);
    q2.copy(q1).multiply(q3.setFromAxisAngle(v1.set(1, 0, 0), lean));         // how the hips are turned
    v1.subVectors(home.head, home.pelvis).multiplyScalar(size).applyQuaternion(q2);
    hips.subVectors(pivot, v1);
    hips.y = Math.max(hips.y, 0.16);
    root.scale.setScalar(size);
    root.updateMatrixWorld(true);
    const pelvis = bones.pelvis;
    pelvis.position.copy(hips).applyMatrix4(m1.copy(pelvis.parent.matrixWorld).invert());
    setTurn('pelvis', q2);
    const spin = (amount) => q3.setFromAxisAngle(UP, twist * amount).multiply(q2);
    setTurn('spine_01', spin(0.15));
    setTurn('spine_02', spin(0.55));
    setTurn('spine_03', spin(1));
    // the neck looks along, a bit
    q4.setFromAxisAngle(UP, Math.atan2(front.x, front.z));
    setTurn('neck_01', q3.copy(q2).slerp(q4, 0.4));
    setTurn('head', q3.copy(eyesTurn).multiply(q4.setFromAxisAngle(UP, Math.PI)));
  }

  // ---------------------------------------------------------------- arms

  const shoulder = new THREE.Vector3(), elbow = new THREE.Vector3(), wrist = new THREE.Vector3(), pole = new THREE.Vector3(), normal = new THREE.Vector3(), restNormal = new THREE.Vector3();
  const restWay = new THREE.Vector3(), axis = new THREE.Vector3(), chest = new THREE.Quaternion();
  const upperTurn = new THREE.Quaternion(), lowerTurn = new THREE.Quaternion(), handTurn = new THREE.Quaternion(), swing = new THREE.Quaternion();

  function moveArm(side, seconds, size) {
    const { s, sign } = side;
    const names = [`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`];
    const [S0, E0, W0] = names.map((name) => home[name]);
    for (const name of names) bones[name].position.copy(bones[name].userData.at);
    chest.setFromRotationMatrix(m1.extractRotation(bones.spine_03.matrixWorld)).multiply(q4.copy(restTurn.spine_03).invert());
    setTurn(`clavicle_${s}`, chest);
    place(names[0], shoulder);
    const a = S0.distanceTo(E0) * size, b = E0.distanceTo(W0) * size;
    if (side.tracked) wrist.copy(side.hand);
    else wrist.copy(shoulder).addScaledVector(UP, -(a + b) * 0.93).addScaledVector(left, sign * 0.10).addScaledVector(front, 0.08);

    // reaching far or high takes your shoulder along
    const far = shoulder.distanceTo(wrist) / (a + b);
    const lift = smooth((far - 0.72) / 0.35);
    if (lift > 0) {
      place(`clavicle_${s}`, v1);
      v2.subVectors(shoulder, v1).normalize();
      v3.subVectors(wrist, shoulder).normalize();
      q3.setFromUnitVectors(v2, v3.lerp(v2, 1 - 0.38 * lift).normalize());
      setTurn(`clavicle_${s}`, q2.copy(q3).multiply(chest));
      place(names[0], shoulder);
    }
    // if your real arm is longer than this one, it stretches a little
    const stretch = clamp(shoulder.distanceTo(wrist) / ((a + b) * 0.997), 1, 1.6);
    bones[names[1]].position.multiplyScalar(stretch);
    bones[names[2]].position.multiplyScalar(stretch);

    // the elbow hangs down and out, and follows the way your hand points
    pole.set(0, -1, 0).addScaledVector(left, sign * 0.42).addScaledVector(front, -0.34);
    if (side.tracked) {
      v1.set(0, 1, 0).applyQuaternion(side.gripTurn);           // from your hand back to your elbow
      v2.copy(wrist).addScaledVector(v1, b).sub(v3.addVectors(shoulder, wrist).multiplyScalar(0.5));
      v3.subVectors(wrist, shoulder).normalize();
      v2.addScaledVector(v3, -v2.dot(v3));
      if (v2.length() > 0.04) pole.addScaledVector(v2.normalize(), 1.15);
    }
    side.pole ??= pole.clone();
    pole.copy(side.pole.lerp(pole, 1 - Math.exp(-seconds * 16)));
    middleOf(shoulder, wrist, a * stretch, b * stretch, pole, elbow);

    // turn the bones so they go shoulder, elbow, wrist
    restNormal.crossVectors(v1.subVectors(E0, S0), v2.set(0, 0, 1));
    normal.crossVectors(v1.subVectors(elbow, shoulder), v2.subVectors(wrist, elbow));
    if (normal.lengthSq() < 1e-7) normal.crossVectors(v1, v2.copy(pole).negate());
    frame(v3.subVectors(elbow, shoulder).clone(), normal, upperTurn).multiply(frame(v3.subVectors(E0, S0).clone(), restNormal, q3).invert());
    frame(v3.subVectors(wrist, elbow).clone(), normal, lowerTurn).multiply(frame(v3.subVectors(W0, E0).clone(), restNormal, q3).invert());
    setTurn(names[0], upperTurn);
    // near the shoulder the skin doesn't twist along
    restWay.subVectors(E0, S0).normalize().applyQuaternion(chest);
    swing.setFromUnitVectors(restWay, v1.subVectors(elbow, shoulder).normalize()).multiply(chest);
    setTurn(`upperarm_twist_${s}`, q3.copy(upperTurn).slerp(swing, 0.8));

    // the forearm turns with your hand, more and more towards the wrist
    if (side.tracked) handTurn.copy(side.turn);
    else handTurn.copy(lowerTurn);
    axis.subVectors(wrist, elbow).normalize();
    const across = v1.subVectors(home[`index_01_${s}`], home[`pinky_01_${s}`]).clone();
    let turned = twistOf(across.clone().applyQuaternion(lowerTurn), across.applyQuaternion(handTurn), axis);
    turned += Math.round((side.twist - turned) / (Math.PI * 2)) * Math.PI * 2; // no sudden jump from one side to the other
    if (Math.abs(turned) > 3.6) turned -= Math.sign(turned) * Math.PI * 2;
    side.twist = turned;
    setTurn(names[1], q3.setFromAxisAngle(axis, turned * 0.22).multiply(lowerTurn));
    setTurn(`lowerarm_twist_${s}`, q3.setFromAxisAngle(axis, turned * 0.86).multiply(lowerTurn));
    setTurn(names[2], handTurn);
    bones[names[2]].scale.setScalar(hidden ? 1 : (head.parent?.scale.x ?? 1) / size); // your hands keep their real size
    bones[names[2]].updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------- kicking

  // Your right leg: the knee comes up, the foot shoots out, and it goes back. You kick as high as you look.
  const KICKS_FOR = 0.62;
  const kick = {
    time: 9, high: 1, amount: 0, out: 0, met: new Set(), at: new THREE.Vector3(),
    path: { from: new THREE.Vector3(), to: new THREE.Vector3(), oldFrom: new THREE.Vector3(), oldTo: new THREE.Vector3(), speed: new THREE.Vector3(), speedAt: (_, target) => target.copy(kick.path.speed) },
  };
  function moveKick(seconds, size) {
    kick.time += seconds;
    const t = kick.time;
    if (t > KICKS_FOR) { kick.amount = kick.out = 0; return; }
    kick.amount = t < 0.12 ? smooth(t / 0.12) : 1 - smooth((t - 0.34) / 0.28);
    kick.out = t < 0.12 ? 0 : t < 0.23 ? ((t - 0.12) / 0.11) ** 1.3 : 1 - smooth((t - 0.29) / 0.18);
    const near = v1.copy(hips).addScaledVector(front, 0.24 * size).addScaledVector(left, -0.09 * size).setY(0.50 * size);
    const far = v2.copy(hips).addScaledVector(front, 0.90 * size).addScaledVector(left, -0.03 * size).setY(kick.high * size);
    kick.at.lerpVectors(near, far, kick.out);
  }
  function followKick(seconds) {
    const { path } = kick;
    path.oldFrom.copy(path.from);
    path.oldTo.copy(path.to);
    place('foot_r', path.from);
    place('ball_r', path.to).addScaledVector(v1.subVectors(path.to, path.from), 0.45);
    if (kick.time < seconds * 1.5) { path.oldFrom.copy(path.from); path.oldTo.copy(path.to); }
    path.speed.subVectors(path.to, path.oldTo).divideScalar(Math.max(seconds, 0.004)).clampLength(0, 9);
  }

  // ---------------------------------------------------------------- legs

  const foot = new THREE.Vector3(), hip = new THREE.Vector3(), knee = new THREE.Vector3(), footTurn = new THREE.Quaternion();

  function moveLegs(seconds, size) {
    v1.subVectors(hips, lastHips).setY(0).divideScalar(Math.max(seconds, 0.001));
    if (!started || v1.length() > 40) v1.set(0, 0, 0);
    speed.lerp(v1, 1 - Math.exp(-seconds * 12));
    lastHips.copy(hips);
    const pace = speed.length();
    if (pace > 0.3) way.copy(speed).normalize();
    going = damp(going, smooth((pace - 0.7) / 0.9), 9, seconds);
    const stride = clamp(0.75 + pace * 0.36, 0.9, 4.4) * size;    // two steps
    const down = THREE.MathUtils.lerp(0.60, 0.30, smooth((pace - 1.5) / 5)); // how long a foot stays on the floor
    phase = (phase + pace / stride * seconds) % 1;
    const run = smooth((pace - 2.5) / 4);

    sides.forEach((side, i) => {
      const { s, sign, foot: one } = side;
      // where the foot would be when you stand still
      const under = v2.copy(hips).setY(0).addScaledVector(left, sign * (0.115 + 0.015 * (1 - going)) * size).addScaledVector(front, (i ? -0.05 : 0.05) * (1 - going) * size).clone();
      const wantedYaw = yaw + sign * 0.20 * (1 - going);
      if (!one.ready) { one.ready = true; one.at.copy(under); one.yaw = wantedYaw; one.step = 1; }
      // standing: a foot stays where it is until it is too far away, then it takes a step
      const other = sides[1 - i].foot;
      const turnedAway = Math.abs(THREE.MathUtils.euclideanModulo(wantedYaw - one.yaw + Math.PI, Math.PI * 2) - Math.PI);
      if (one.step >= 1 && other.step >= 0.75 && (one.at.distanceTo(under) > 0.17 || turnedAway > 0.6)) {
        one.step = 0;
        one.from.copy(one.at);
        one.fromYaw = one.yaw;
      }
      let lift = 0;
      if (one.step < 1) {
        one.step = Math.min(one.step + seconds / 0.24, 1);
        const t = smooth(one.step);
        one.at.lerpVectors(one.from, v3.copy(under).addScaledVector(speed, 0.08), t);
        const turnBy = THREE.MathUtils.euclideanModulo(wantedYaw - one.fromYaw + Math.PI, Math.PI * 2) - Math.PI;
        one.yaw = one.fromYaw + turnBy * t;
        lift = Math.sin(Math.PI * one.step) * 0.07;
      }
      // walking and running
      const u = (phase + (i ? 0.5 : 0)) % 1;
      let along, up = 0, pitch;
      if (u < down) {
        const k = u / down;
        along = stride * down * (0.5 - k);
        pitch = k < 0.18 ? -0.25 * (1 - k / 0.18) : k > 0.6 ? 0.75 * ((k - 0.6) / 0.4) ** 1.5 : 0;
      } else {
        const k = (u - down) / (1 - down), e = smooth(k);
        along = stride * down * (e - 0.5);
        up = Math.sin(Math.PI * k) * (0.09 + 0.24 * run);
        pitch = 0.9 * (1 - k) ** 1.2 - 0.3 * Math.max((k - 0.7) / 0.3, 0);
      }
      foot.copy(under).addScaledVector(way, along).setY(up);
      const footYaw = yaw + going * 0;
      // your shoes leave prints when you stepped in blood
      const onFloor = going > 0.5 ? u < down * 0.5 : one.step >= 1;
      if (onFloor && !one.printed) {
        const x = going > 0.5 ? foot.x : one.at.x, z = going > 0.5 ? foot.z : one.at.z;
        if (limbs.has(`leg_${s}`)) noise('step', v2.set(x, 0, z).clone(), going > 0.5 ? Math.min(0.20 + pace * 0.035, 0.5) : 0.13);
        if (one.wet > 0.12) blood().footprint(x, z, going > 0.5 ? yaw : one.yaw, one.wet, 0.30 * size);
        one.wet = Math.max((one.wet ?? 0) * 0.74, blood().wetAt(x, z));
      }
      one.printed = onFloor;
      if (going > 0.5) { one.at.copy(foot).setY(0); one.yaw = footYaw; one.step = 1; }
      foot.lerp(v3.copy(one.at).setY(lift), 1 - going);
      const tilt = pitch * going + lift * 3 * (1 - going);

      // ankle height, a bit higher on your toes
      foot.y += (home[`foot_${s}`].y + Math.max(Math.sin(tilt), 0) * 0.13) * size;
      const kicks = i === 1 ? kick.amount : 0;
      if (kicks > 0) foot.lerp(kick.at, kicks);
      footTurn.setFromAxisAngle(UP, THREE.MathUtils.lerp(one.yaw, footYaw, Math.max(going, kicks))).multiply(q3.setFromAxisAngle(v1.set(1, 0, 0), THREE.MathUtils.lerp(tilt, 0.5 - 1.6 * kick.out, kicks)));

      const names = [`thigh_${s}`, `calf_${s}`, `foot_${s}`];
      const [H0, K0, F0] = names.map((name) => home[name]);
      const a = H0.distanceTo(K0) * size, b = K0.distanceTo(F0) * size;
      place(names[0], hip);
      v1.subVectors(foot, hip);
      if (v1.length() > (a + b) * 0.998) foot.copy(hip).add(v1.setLength((a + b) * 0.998));
      pole.copy(front).addScaledVector(left, sign * 0.22);
      middleOf(hip, foot, a, b, pole, knee);
      restNormal.crossVectors(v1.subVectors(K0, H0), v2.set(0, 0, -1));
      normal.crossVectors(v1.subVectors(knee, hip), v2.copy(pole).negate());
      frame(v3.subVectors(knee, hip).clone(), normal, upperTurn).multiply(frame(v3.subVectors(K0, H0).clone(), restNormal, q3).invert());
      frame(v3.subVectors(foot, knee).clone(), normal, lowerTurn).multiply(frame(v3.subVectors(F0, K0).clone(), restNormal, q3).invert());
      setTurn(names[0], upperTurn);
      setTurn(names[1], lowerTurn);
      setTurn(names[2], footTurn);
      setTurn(`ball_${s}`, q3.copy(footTurn).multiply(q4.setFromAxisAngle(v1.set(1, 0, 0), -Math.max(tilt, 0) * 0.8)));
    });
  }

  // ---------------------------------------------------------------- fingers

  /** Your real fingers: every bone turns so it points the way your own finger does. */
  const real = {};
  function readFingers(s) {
    const point = (name) => home[`${name}_${s}`];
    const chains = {};
    for (const name of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      chains[name] = [1, 2, 3].map((k) => {
        const id = `${name}_0${k}_${s}`;
        return { bone: bones[id], turn: restTurn[id], way: k < 3 ? home[`${name}_0${k + 1}_${s}`].clone().sub(home[id]).normalize() : new THREE.Vector3(0, 1, 0).applyQuaternion(restTurn[id]) };
      });
    }
    return { chains, frame: new THREE.Quaternion().setFromRotationMatrix(handFrame(point('hand'), point('index_01'), point('middle_01'), point('pinky_01'), new THREE.Matrix4())), hand: restTurn[`hand_${s}`] };
  }
  const bent = new THREE.Quaternion(), above = new THREE.Quaternion(), here = new THREE.Quaternion();
  function followFingers(side, bends, seconds) {
    const { chains, frame: base, hand } = (real[side.s] ??= readFingers(side.s));
    for (const [name, chain] of Object.entries(chains)) {
      bent.identity();
      above.copy(hand);
      chain.forEach(({ bone, turn, way: rests }, k) => {
        const to = v1.copy(bends[`${name}_0${k + 1}`]).applyQuaternion(base);
        bent.premultiply(q3.setFromUnitVectors(v2.copy(rests).applyQuaternion(bent), to));
        here.copy(bent).multiply(turn);
        bone.quaternion.slerp(above.invert().multiply(here), Math.min(seconds * 32, 1));
        above.copy(here);
      });
    }
  }

  function moveFingers(seconds) {
    for (const side of sides) {
      const data = side.grip?.userData;
      side.real = !!(side.tracked && data.isHand && data.bends && !data.weapon && !data.holding && !data.table && !gloves?.on);
      if (side.real) followFingers(side, data.bends, seconds);
    }
    for (const one of fingers) {
      const side = sides[one.s === 'l' ? 0 : 1];
      if (side.real) continue;
      const { grip } = side;
      const buttons = grip?.userData.gamepad?.buttons;
      const squeeze = buttons?.[1]?.value ?? 0, trigger = buttons?.[0]?.value ?? 0;
      const weapon = grip?.userData.weapon, holding = grip?.userData.holding || grip?.userData.table;
      const wanted = weapon || gloves?.on ? 1 : holding ? 0.8 : one.name === 'index' ? Math.max(squeeze, trigger) : squeeze;
      one.amount = damp(one.amount, side.tracked ? wanted : 0.25, CLOSING_SPEED, seconds);
      q3.slerpQuaternions(one.open, holding || weapon ? one.hold : one.fist, one.amount);
      one.bone.quaternion.slerp(q3, Math.min(seconds * 24, 1));
    }
  }

  const me = {
    get limbs() { return limbs; },
    /** You are somebody else now: `gltf` is that person, with everything he wears. */
    wear(gltf) {
      if (!ready) { waiting = gltf; return; }
      putOnClothes(gltf ? outfitFor(gltf, { arms: first.Arms, skeleton }) : null);
    },
    /** Your chest is beaten open. `at` is seen from your upper spine. Without `open` it is whole again. */
    open(at, open = 0, gore = null) {
      if (!ready) return;
      if (!open) { inside?.remove(); inside = null; wounds.open(null, 0); return; }
      const middle = home.spine_03.clone(), side = Math.sign(at.z) || 1, cloth = shown.find((part) => part.material.name === 'Clothes')?.geometry.attributes.position;
      let front = side * 0.13, back = -side * 0.10;                       // where your real shirt is there
      for (let i = 0; cloth && i < cloth.count; i++) if (Math.abs(cloth.getX(i) - middle.x - at.x) < 0.035 && Math.abs(cloth.getY(i) - middle.y - at.y) < 0.035) { const z = cloth.getZ(i) - middle.z; if (z * side > front * side) front = z; if (z * side < back * side) back = z; }
      const place_ = new THREE.Vector3(middle.x + at.x, middle.y + at.y, middle.z + front);
      inside ??= new Chest({ gore, bone: bones.spine_03, inverse: restInverse.spine_03, side, middle: place_.clone().setX(middle.x).setZ(middle.z + (front + back) / 2), half: new THREE.Vector3(0.12, 0.135, Math.max(Math.abs(front - back) / 2 - 0.012, 0.05)) });
      inside.set(open);
      wounds.open(place_, 0.018 + 0.066 * open);
    },
    get opened() { return inside?.open ?? 0; },
    /** Boxing gloves on both hands, or off again. */
    glove(yes) { if (ready) (gloves ??= makeGloves({ bones, rest, restInverse })).wear(yes); },
    get gloved() { return !!gloves?.on; },
    /** Everything you see of yourself. */
    get shown() { return shown; },
    object: root, bones, wounds, sides, putOn,
    get ready() { return ready; },
    get soak() { return soak; },
    get yaw() { return yaw; },
    get size() { return standing / EYES.y * (head.parent?.scale.x ?? 1); },
    /** How high your eyes are when you stand, for real. */
    get tall() { return standing; },
    /** You are Bigfoot: you see his body, and not your own. */
    get hidden() { return hidden; },
    set hidden(yes) { hidden = yes; if (first.home) first.home.visible = !yes; },
    /** Call this every frame while you play. */
    update(seconds, playing) {
      root.visible = playing && ready;
      if (!ready) return;
      if (!playing) { started = false; for (const side of sides) side.foot.ready = false; return; }
      // your real height: the highest your eyes have been
      const now = head.position.y;
      if (now > standing) standing = Math.min(now, 2.05);
      else if (now > standing - 0.07) standing = damp(standing, Math.max(now, 1.45), 0.4, seconds);
      const size = standing / EYES.y * (head.parent?.scale.x ?? 1);     // as Bigfoot you are twice as big
      for (const side of sides) {
        side.grip = grips.find((grip) => grip.userData.side === side.name);
        side.tracked = !!side.grip?.visible && side.grip.userData.connected !== false;
        if (!side.tracked) continue;
        side.grip.updateWorldMatrix(true, false);
        m1.multiplyMatrices(side.grip.userData.carried ?? side.grip.matrixWorld, side.hold); // with a heavy weapon your hand stays at its handle
        side.hand.setFromMatrixPosition(m1);
        side.turn.setFromRotationMatrix(m1.extractRotation(m1)).multiply(q4.copy(restTurn[`hand_${side.s}`]).invert());
        side.gripTurn ??= new THREE.Quaternion();
        side.grip.getWorldQuaternion(side.gripTurn);
      }
      legless = !!limbs && !limbs.has('leg_l') && !limbs.has('leg_r');
      moveTrunk(seconds, size);
      for (const side of sides) moveArm(side, seconds, size);
      moveKick(seconds, size);
      moveLegs(seconds, size);
      if (kick.time < KICKS_FOR) followKick(seconds);
      moveFingers(seconds);
      root.updateMatrixWorld(true);
      soak.update(seconds);
      limbs.update(seconds);
      inside?.update(seconds, 1);
      started = true;
    },
    /** Where a controller is inside one of your hands, seen from the frame of that hand (see `handFrame`). */
    gripIn(name) {
      if (!ready) return null;
      const s = name === 'left' ? 'l' : 'r';
      return (inHand[s] ??= (() => {
        const { o, x, y, z } = HOLDS[s];
        const [wrist, index, middle, pinky] = ['hand', 'index_01', 'middle_01', 'pinky_01'].map((one) => home[`${one}_${s}`]);
        const found = handFrame(wrist, index, middle, pinky, new THREE.Matrix4()).invert().multiply(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z)).setPosition(...o));
        found.long = wrist.distanceTo(middle);
        return found;
      })());
    },
    /** Where your joints are, three numbers for each, in the same order as those of an enemy. This is how others see you. */
    joints(target) {
      JOINTS.forEach(([name, bone], i) => {
        if (name === 'top') v1.copy(home.head).setY(home.head.y + 0.19).applyMatrix4(m1.multiplyMatrices(bones.head.matrixWorld, restInverse.head));
        else place(bone, v1);
        if (hidden) v1.addScaledVector(front, -0.32);     // Bigfoot's head hangs far in front of his chest
        v1.toArray(target, i * 3);
      });
    },
    /** How far your head has turned from the rest pose. */
    headTurn: (target) => target.copy(eyesTurn).multiply(q4.setFromAxisAngle(UP, Math.PI)),
    /** Somebody hit you: your own clothes and skin get bloody there. Everything is in the rest pose. */
    wounded(bone, from, to, out, reach, quick, streams) {
      if (!ready || !bones[bone]) return;
      soak.soakFrom(bone, from, to, out, THREE.MathUtils.clamp(reach, 0.06, 0.3), quick);
      for (let i = 0; i < Math.min(streams, 5); i++) soak.stream(v1.copy(from).lerp(to, Math.random()).clone(), out, 0.004, 0.1 + Math.random() * 0.4);
    },
    /** Kicks with your right leg, as high as you look. Returns false when you are still kicking. */
    kick() {
      if (!ready || kick.time < KICKS_FOR || !limbs.has('leg_r')) return false;
      kick.time = 0;
      kick.met.clear();
      kick.high = THREE.MathUtils.lerp(0.34, 1.22, smooth((v1.set(0, 0, -1).applyQuaternion(eyesTurn).y + 0.72) / 0.80));
      return true;
    },
    /** Your foot while it can hit somebody, or null: { path, met }. */
    get kicking() { return kick.time > 0.12 && kick.time < 0.32 ? kick : null; },
    /** You were moved without walking, so your legs don't have to follow. */
    jump() { started = false; for (const side of sides) side.foot.ready = false; },

    /** Whether a drop that flies from one place to another lands on you. If it does, it stays there. */
    catches(from, to, one) {
      if (!root.visible || !ready) return false;
      if (Math.hypot(to.x - hips.x, to.z - hips.z) > 1.1) return false;
      for (const part of capsules) {
        place(part.bone, part.a);
        place(part.end, part.b);
        if (!flightHits(from, to, part.a, part.b, part.thick, landed)) continue;
        soak.land(part.bone, landed, one.speed, one.spray ? 0.004 : one.size);
        if (one.spray) for (let i = 0; i < 4; i++) soak.land(part.bone, v2.copy(landed).add(v3.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.09)), one.speed, 0.0016);
        return true;
      }
      return false;
    },
    /** Blood on your knuckles (`where` is 'fist') or in your palm, after a hit or after you held something bloody. */
    stain(name, where, amount) {
      if (!ready) return;
      const s = name === 'left' ? 'l' : 'r';
      const a = home[`index_01_${s}`], b = home[`pinky_01_${s}`], w = home[`hand_${s}`];
      const ahead = v1.addVectors(a, b).multiplyScalar(0.5).sub(w).normalize().clone();
      const across = v2.subVectors(a, b).normalize().clone();
      const back = new THREE.Vector3().crossVectors(across, ahead).multiplyScalar(s === 'l' ? 1 : -1).normalize();
      if (back.y < 0) back.negate(); // the back of the hand faces up in the rest pose
      const spots = where === 'fist'
        ? [[a, b, back, 0.017], [v3.copy(home[`index_02_${s}`]).clone(), home[`pinky_02_${s}`], back, 0.013]]
        : [[v3.copy(a).lerp(w, 0.2).clone(), v4.copy(b).lerp(w, 0.4).clone(), back.clone().negate(), 0.030]];
      for (const [from, to, out, wide] of spots) {
        for (let i = 0; i < 3; i++) {
          const t = Math.random();
          soak.mark(v3.copy(from).lerp(to, t), v4.copy(from).lerp(to, clamp(t + Math.random() * 0.5 - 0.25, 0, 1)), out, wide * (0.5 + Math.random() * 0.8) * (0.5 + amount), Math.random() < 0.6 ? 1 : 0.4, 0.55 + 0.45 * Math.random());
        }
      }
      if (amount > 0.4 && Math.random() < 0.5) soak.stream(v3.copy(a).lerp(b, Math.random()), back, 0.003, 0.06 + Math.random() * 0.12);
    },
    /** A place on you to aim at: head, chin, jawL, jawR, chest, belly, ribsL or ribsR. */
    zone(name, target) {
      if (!root.visible || !ready) return null;
      if (!hidden && (name === 'head' || name === 'chin' || name.startsWith('jaw'))) {
        place('head', target).lerp(eyes, 0.55);
        if (name === 'chin') target.y -= 0.09;
        else if (name !== 'head') target.addScaledVector(left, name === 'jawL' ? 0.065 : -0.065).setY(target.y - 0.045);
        else target.y -= 0.02;
        return target;
      }
      if (hidden) { // you are four metres tall: they reach your belly and your legs
        const low = name === 'chest' ? 1.55 : name === 'belly' || name.startsWith('ribs') ? 1.25 : 1.7;
        return target.copy(hips).setY(low).addScaledVector(front, 0.35).addScaledVector(left, name.endsWith('L') ? 0.3 : name.endsWith('R') ? -0.3 : 0);
      }
      const [bone, forward, aside, up] = { chest: ['spine_03', 0.10, 0, 0.12], belly: ['spine_01', 0.11, 0, 0], ribsL: ['spine_02', 0.06, 0.13, 0.03], ribsR: ['spine_02', 0.06, -0.13, 0.03] }[name];
      return place(bone, target).addScaledVector(front, forward).addScaledVector(left, aside).addScaledVector(UP, up);
    },
  };
  return me;
}
