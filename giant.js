import * as THREE from 'three';
import { JOINTS } from './body.js?v=27';
import { patch } from './looks.js?v=27';
import { BIGFOOT } from './people.js?v=27';

// You are Bigfoot. The world around you gets about half as big, because everything you do gets twice as big: how high your eyes are, how
// far your arms reach and how far you step. His body follows your head and your hands, just like the others see it. Everything is in metres.
const EYES = 3.50;                    // how high his eyes are
const GROWS = 1.1;                    // seconds until you are as big as he is
const NEAR = 0.020;                   // nothing hangs right in front of your eyes: this far, squared, as your eyes measure it
const PALM = 0.8;                     // where his palm is, from his wrist to his fingers

/** You look out of his head, so you don't see it yourself, only its shadow. The others do see it. */
function behead(part) {
  const { name } = part.material, { skinIndex, skinWeight, position } = part.geometry.attributes, { index } = part.geometry;
  if (!part.isSkinnedMesh || !index) return;
  if (/Eyes|Teeth/.test(name) || (name === 'Skin' && part.morphTargetInfluences?.length)) { part.material.colorWrite = part.material.depthWrite = false; return; }
  if (name !== 'Hair') { part.material.side = THREE.DoubleSide; return; }
  const bones = part.skeleton.bones.map((bone) => /^(head|neck_01)$/.test(bone.name));
  const gone = (i) => { // the locks of his head, and those that stand up around his neck
    let much = 0;
    for (let k = 0; k < 4; k++) if (bones[skinIndex.getComponent(i, k)]) much += skinWeight.getComponent(i, k);
    return much > 0.35 || (position.getY(i) > 2.93 && Math.abs(position.getX(i)) < 0.62);
  };
  for (let k = 0; k < index.count; k += 3) if ([0, 1, 2].some((i) => gone(index.getX(k + i)))) for (let i = 0; i < 3; i++) index.setX(k + i, 0);
  index.needsUpdate = true;
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion();
/** The palm of a hand ('l' or 'r') of a Bigfoot: you, or another player. */
export function palmOf(body, s, target) {
  const bones = body?.flesh?.bones;
  return bones ? target.setFromMatrixPosition(bones[`hand_${s}`].matrixWorld).lerp(v2.setFromMatrixPosition(bones[`middle_02_${s}`].matrixWorld), PALM) : null;
}
const joints = new Float32Array(JOINTS.length * 3);

/** `fetch(person, size, player, ready)` loads him, `changes(on)` is called when you become him and when you are yourself again. */
export function makeGiant({ player, head, me, fetch, changes }) {
  let wanted = false, on = false, body = null, asked = 0, grown = 0;
  const before = new THREE.Vector3(), after = new THREE.Vector3();

  /** You grow where you stand: your head stays above the same place. */
  function size(scale) {
    if (Math.abs(player.scale.x - scale) < 1e-4) return;
    head.getWorldPosition(before);
    player.scale.setScalar(scale);
    player.updateMatrixWorld(true);
    head.getWorldPosition(after);
    player.position.x += before.x - after.x;
    player.position.z += before.z - after.z;
    player.updateMatrixWorld(true);
  }

  function begin() {
    on = true;
    grown = 0;
    const mine = ++asked;
    changes(true);
    fetch(BIGFOOT, undefined, true, (he) => {
      if (mine !== asked) return void he.remove();
      he.appear(v1.set(0, 0, -60), 0, 0.001);
      he.becomePuppet();
      he.object.traverse((part) => {
        if (!part.isMesh) return;
        behead(part);
        patch(part.material, 'near', (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `if (dot(vViewPosition, vViewPosition) < ${NEAR}) discard;\n#include <map_fragment>`);
        });
      });
      body = he;
      me.hidden = true;
      me.jump();
    });
  }
  function end() {
    on = false;
    asked += 1;
    body?.remove();
    body = null;
    me.hidden = false;
    size(1);
    me.jump();
    changes(false);
  }

  return {
    get on() { return on; },
    get body() { return body; },
    /** You want to be him, or not any more. It happens as soon as you play. */
    want(yes) { wanted = yes; },
    /** The palm of one of his hands. */
    palm: (side, target) => palmOf(body, side === 'left' ? 'l' : 'r', target),
    /** Call this before you walk. */
    grow(seconds, playing) {
      const now = wanted && playing && me.ready;
      if (now !== on) now ? begin() : end();
      if (!on) return;
      grown = Math.min(grown + seconds / GROWS, 1);
      const t = grown * grown * (3 - 2 * grown);
      size(THREE.MathUtils.lerp(1, EYES / me.tall, t));
    },
    /** Call this after your own body moved. */
    update(seconds, headAt, squeezes) {
      if (!body) return;
      const { seen } = body;
      me.joints(joints);
      seen.joints.set(joints);
      seen.count = JOINTS.length;
      seen.at.fromArray(joints, 0).setY(0);
      seen.yaw = me.yaw;
      seen.state = 'hunting';
      seen.health = 1;
      me.headTurn(q1);
      seen.head.copy(q1);
      for (const side of me.sides) {
        const hand = seen.hands[side.s], closed = squeezes(side.grip);
        hand.on = side.tracked;
        hand.at.copy(side.hand);
        hand.turn.copy(side.turn);
        hand.curl = closed.all;
        for (let k = 0; k < 5; k++) hand.fingers[k] = closed.fingers?.[k] ?? (k === 1 ? Math.max(closed.all, closed.index) : closed.all);
      }
      seen.fresh = true;
      body.update(seconds, headAt, true);
    },
  };
}
