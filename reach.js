import * as THREE from 'three';

// Bends an arm or a leg so its end gets to a place.
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();

/** Turns a bone by a turn given in the room. */
export function turnBone(bone, turn) {
  bone.parent.getWorldQuaternion(q1);
  q2.copy(q1).invert().multiply(turn).multiply(q1);
  bone.quaternion.premultiply(q2);
  bone.updateMatrixWorld(true);
}

const turn = new THREE.Quaternion();
/** Moves the hand of an arm that is already posed to `target`. The elbow stays on the side where it is. */
export function reachTo(upper, lower, hand, target) {
  const s = v1.setFromMatrixPosition(upper.matrixWorld), e = v2.setFromMatrixPosition(lower.matrixWorld), h = v3.setFromMatrixPosition(hand.matrixWorld);
  const a = s.distanceTo(e), b = e.distanceTo(h);
  const far = THREE.MathUtils.clamp(s.distanceTo(target), Math.abs(a - b) + 0.02, (a + b) * 0.998);
  // first the elbow, so the arm gets the right length
  const now = Math.acos(THREE.MathUtils.clamp((a * a + b * b - s.distanceToSquared(h)) / (2 * a * b), -1, 1));
  const want = Math.acos(THREE.MathUtils.clamp((a * a + b * b - far * far) / (2 * a * b), -1, 1));
  v4.subVectors(s, e).cross(v5.subVectors(h, e));
  if (v4.lengthSq() > 1e-9) turnBone(lower, turn.setFromAxisAngle(v4.normalize(), want - now));
  // then the shoulder, so it points there
  h.setFromMatrixPosition(hand.matrixWorld);
  turnBone(upper, turn.setFromUnitVectors(v4.subVectors(h, s).normalize(), v5.subVectors(target, s).normalize()));
}

/** A turn made from the way something points and which side is flat. */
export function frame(way, side, target) {
  v1.copy(way).normalize();
  v2.copy(side).addScaledVector(v1, -side.dot(v1)).normalize();
  v3.crossVectors(v1, v2);
  return target.setFromRotationMatrix(m1.makeBasis(v1, v2, v3));
}

/** Where the elbow or knee is when a limb goes from `from` to `to`. It bends towards `pole`. */
export function middleOf(from, to, a, b, pole, target) {
  v1.subVectors(to, from);
  const far = Math.min(v1.length(), (a + b) * 0.9995);
  v1.normalize();
  v2.copy(pole).addScaledVector(v1, -pole.dot(v1));
  if (v2.lengthSq() < 1e-8) v2.set(v1.y, -v1.x, 0.01);
  v2.normalize();
  const x = (a * a - b * b + far * far) / (2 * far);
  return target.copy(from).addScaledVector(v1, x).addScaledVector(v2, Math.sqrt(Math.max(a * a - x * x, 0)));
}

const between = new THREE.Vector3(), one = new THREE.Vector3(), two = new THREE.Vector3();
/**
 * Whether something that flies from `from` to `to` hits a body part: the line a-b, `thick` thick.
 * If it does, `at` gets the place on the skin where it hits.
 */
export function flightHits(from, to, a, b, thick, at) {
  one.subVectors(to, from);
  two.subVectors(b, a);
  between.subVectors(from, a);
  const aa = one.dot(one), ee = two.dot(two), f = two.dot(between), cc = one.dot(between), bb = one.dot(two);
  const under = aa * ee - bb * bb;
  let s = under > 1e-10 ? THREE.MathUtils.clamp((bb * f - cc * ee) / under, 0, 1) : 0;
  let t = (bb * s + f) / Math.max(ee, 1e-9);
  if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-cc / Math.max(aa, 1e-9), 0, 1); }
  else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((bb - cc) / Math.max(aa, 1e-9), 0, 1); }
  at.copy(from).addScaledVector(one, s);
  const gap = at.distanceTo(two.multiplyScalar(t).add(a));
  if (gap > thick) return false;
  if (aa > 1e-10) at.addScaledVector(one, -Math.sqrt(thick * thick - gap * gap) / Math.sqrt(aa)); // back to where it came in
  return true;
}
