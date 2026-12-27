import * as THREE from 'three';

// Everything that keeps the game from stuttering: things are measured, compiled and sent to the graphics chip before they are needed.

// three.js measures a body corner by corner whenever a new part of one appears. That takes long, and it is only used for sorting.
const ABOUT = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3);
THREE.SkinnedMesh.prototype.computeBoundingSphere = function () { this.boundingSphere = ABOUT; };

const pictures = [];          // pictures that still have to go to the graphics chip, one per frame
const seen = new WeakSet();

/** Lines up all the pictures of a model for the graphics chip. Returns the model. */
export function sendPictures(model) {
  model.traverse((part) => {
    for (const look of [part.material].flat()) {
      if (!look) continue;
      for (const value of Object.values(look)) if (value?.isTexture && value.image && !seen.has(value)) { seen.add(value); pictures.push(value); }
    }
  });
  return model;
}
/** Whether pictures are still on their way. */
export const isSending = () => pictures.length > 0;

/** Call it once per picture: it sends one thing at a time. */
export function sendNext(renderer) { if (pictures.length) renderer.initTexture(pictures.shift()); }

/**
 * Makes the shaders of a model without stopping the game. The promise is there when it can be drawn at once.
 * `scene` is where it will be, because the light there is part of the shader.
 */
export function getReady(renderer, head, scene, model) {
  sendPictures(model);
  return renderer.compileAsync(model, head, scene).then(() => model, () => model);
}

/** Draws things once, far too small to see, so all of their shaders and shapes are on the graphics chip. Used before you enter VR. */
export function drawOnce(renderer, head, scene, models) {
  const all = new THREE.Group(), place = new THREE.Vector3();
  const back = [];
  for (const model of models) {
    model.traverse((part) => { back.push([part, part.visible, part.frustumCulled]); part.visible = true; part.frustumCulled = false; });
    back.push([model, model.parent]);
    all.add(model);
  }
  all.scale.setScalar(0.0004);
  all.position.copy(head.getWorldPosition(place)).add(new THREE.Vector3(0, 0, -2).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion())));
  scene.add(all);
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, head);
  scene.remove(all);
  for (const [part, one, two] of back) {
    if (one === null || one?.isObject3D) { all.remove(part); one?.add(part); } else { part.visible = one; part.frustumCulled = two; }
  }
}
