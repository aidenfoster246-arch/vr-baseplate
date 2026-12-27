import * as THREE from 'three';

// Splits a body in two along a flat cut, so a part really comes off exactly where it was hit.
const SPARE = 2600;        // room for the new corners that every cut makes
const a = new THREE.Vector3();

/** Gives a mesh its own plain arrays with some spare room, so cutting later is quick. */
export function getReadyToCut(mesh) {
  const old = mesh.geometry;
  const count = old.attributes.position.count;
  const shape = new THREE.BufferGeometry();
  for (const [name, from] of Object.entries(old.attributes)) {
    const Kind = from.isInterleavedBufferAttribute ? from.data.array.constructor : from.array.constructor;
    const array = new Kind((count + SPARE) * from.itemSize);
    const to = new THREE.BufferAttribute(array, from.itemSize, from.normalized);
    if (from.isInterleavedBufferAttribute) {
      const { stride, array: source } = from.data;
      for (let i = 0; i < count; i++) for (let k = 0; k < from.itemSize; k++) array[i * from.itemSize + k] = source[i * stride + from.offset + k];
    } else array.set(from.array.subarray(0, count * from.itemSize));
    to.gpuType = from.gpuType;
    shape.setAttribute(name, to);
  }
  const index = new Uint32Array(old.index.count + SPARE * 3);
  index.set(old.index.array);
  shape.setIndex(new THREE.BufferAttribute(count + SPARE < 65535 ? new Uint16Array(index) : index, 1));
  shape.setDrawRange(0, old.index.count);
  if (old.morphAttributes.position) {
    shape.morphAttributes.position = old.morphAttributes.position.map((from) => {
      if (!from.isInterleavedBufferAttribute) return from;
      const array = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) a.fromBufferAttribute(from, i).toArray(array, i * 3);
      return new THREE.BufferAttribute(array, 3);
    });
    shape.morphTargetsRelative = old.morphTargetsRelative;
  }
  shape.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3);
  shape.boundingBox = new THREE.Box3(new THREE.Vector3(-2, -2, -2), new THREE.Vector3(2, 3, 2));
  old.dispose();
  mesh.geometry = shape;
  mesh.userData.room = { used: count }; // how many corners are in use. Parts that come off share it, because they share the corners
}

/**
 * Between his legs, trousers go straight from one leg to the other. When he lies there with his legs apart, that becomes a big web.
 * So what is right between them moves mostly with his hips.
 */
export function softCrotch(mesh) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, index = mesh.geometry.index.array, names = mesh.skeleton.bones.map((bone) => bone.name), hips = names.indexOf('pelvis');
  const count = Math.min(mesh.geometry.drawRange.count, index.length), sides = new Int8Array(mesh.userData.room.used), near = new Float32Array(sides.length);
  if (hips < 0) return;
  for (let i = 0; i < sides.length; i++) for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k) > 0.45) sides[i] = { thigh_l: 1, thigh_r: 2 }[names[skinIndex.getComponent(i, k)]] ?? sides[i];
  for (let k = 0; k < count; k += 3) {
    const all = [index[k], index[k + 1], index[k + 2]];
    if (all.some((i) => sides[i] === 1) && all.some((i) => sides[i] === 2)) for (const i of all) near[i] = 0.72;
  }
  for (const much of [0.5, 0.28, 0.12]) { // and a bit less around it
    const list = [];
    for (let k = 0; k < count; k += 3) {
      const all = [index[k], index[k + 1], index[k + 2]];
      if (all.some((i) => near[i] > much)) for (const i of all) if (!near[i]) list.push(i);
    }
    for (const i of list) near[i] = much;
  }
  for (let i = 0; i < near.length; i++) {
    if (!near[i]) continue;
    // the least important bone makes place for his hips
    let slot = 0;
    for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === hips && skinWeight.getComponent(i, k) > 0) { slot = k; break; } else if (skinWeight.getComponent(i, k) < skinWeight.getComponent(i, slot)) slot = k;
    const had = skinIndex.getComponent(i, slot) === hips ? skinWeight.getComponent(i, slot) : 0, values = [0, 1, 2, 3].map((k) => (k === slot ? 0 : skinWeight.getComponent(i, k))), rest = values.reduce((x, y) => x + y, 0);
    const hip = Math.max(had, near[i]);
    if (rest > 0) for (let k = 0; k < 4; k++) values[k] *= (1 - hip) / rest;
    values[slot] = rest > 0 ? hip : 1;
    skinIndex.setComponent(i, slot, hips);
    for (let k = 0; k < 4; k++) skinWeight.setComponent(i, k, values[k]);
  }
}

/**
 * Cuts one mesh. `beyond` has the numbers of the bones past the cut, `bone` the number of the bone that is cut,
 * and the cut goes through `point` with `way` pointing to the part that comes off (both in the rest pose).
 * Takes that part out of the mesh and returns the triangles of it, or null. Adds points on the cut edge to `edge`.
 * `bone` can be a set of bones. With `split` = { below, above } both halves stay in this mesh: everything on the far side moves
 * along with bone number `above`, unless it already belongs to a bone past the cut, and the rest with `below`.
 */
export function cutMesh(mesh, beyond, bone, point, way, edge, split = null) {
  const shape = mesh.geometry;
  const at = shape.attributes.position.array;
  const { array: joints } = shape.attributes.skinIndex;
  const weights = shape.attributes.skinWeight;
  const one = weights.normalized ? 1 / (weights.array.constructor === Uint8Array ? 255 : 65535) : 1;
  const { room } = mesh.userData;
  const used = room.used;
  const here_ = bone instanceof Set ? bone : new Set([bone]);
  const which = new Uint8Array(mesh.skeleton.bones.length);   // 1: the bone that is cut, 2: past the cut
  for (const n of beyond) which[n] = 2;
  for (const n of here_) which[n] = 1;
  const side = new Float32Array(used + SPARE).fill(-1);
  let any = false;
  for (let i = 0; i < used; i++) {
    let far = 0;
    let here = 0;
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const kind = which[joints[k]];
      if (kind === 1) here += weights.array[k] * one;
      else if (kind === 2) far += weights.array[k] * one;
    }
    if (far + here < 0.35) continue;
    const distance = (at[i * 3] - point.x) * way.x + (at[i * 3 + 1] - point.y) * way.y + (at[i * 3 + 2] - point.z) * way.z;
    side[i] = far > 0.6 ? Math.max(distance, 0.002) : distance;
    if (side[i] > 0) any = true;
  }
  if (!any) return null;

  const index = shape.index.array;
  const total = shape.drawRange.count;
  const stay = [];
  const off = [];
  const made = new Map();
  const corner = (i, j, far = 0) => {
    const key = (i < j ? i * 131072 + j : j * 131072 + i) * 2 + (split ? far : 0);
    let n = made.get(key);
    if (n === undefined) {
      n = room.used;
      if (n >= side.length || (n + 1) * 3 > at.length) return -1; // no room left
      room.used += 1;
      if (split) side[n] = far ? 0.001 : -0.001;
      const t = side[i] / (side[i] - side[j]);
      for (const [name, { array, itemSize }] of Object.entries(shape.attributes)) {
        const whole = name === 'skinIndex' || name === 'skinWeight'; // these can't be mixed
        for (let k = 0; k < itemSize; k++) {
          const from = array[i * itemSize + k], to = array[j * itemSize + k];
          array[n * itemSize + k] = whole ? (t < 0.5 ? from : to) : from + (to - from) * t;
        }
      }
      made.set(key, n);
      if (!far) edge.push(new THREE.Vector3().fromArray(at, n * 3));
    }
    return n;
  };
  // what stays is moved up in the same list, so nothing has to be copied
  let keep = 0;
  for (let k = 0; k < total; k += 3) {
    const x = index[k], y = index[k + 1], z = index[k + 2];
    const over = (side[x] > 0 ? 1 : 0) + (side[y] > 0 ? 1 : 0) + (side[z] > 0 ? 1 : 0);
    if (over === 0) { index[keep] = x; index[keep + 1] = y; index[keep + 2] = z; keep += 3; }
    else if (over === 3) off.push(x, y, z);
    else {
      // turn it so the corner that is alone comes first
      const lone = over === 1;
      const [p, q, r] = (side[x] > 0) === lone ? [x, y, z] : (side[y] > 0) === lone ? [y, z, x] : [z, x, y];
      const [tip, rest] = lone ? [off, stay] : [stay, off];
      const pq = corner(p, q, lone ? 1 : 0), pr = corner(p, r, lone ? 1 : 0);
      const qp = split ? corner(p, q, lone ? 0 : 1) : pq, rp = split ? corner(p, r, lone ? 0 : 1) : pr;
      if (pq < 0 || pr < 0 || qp < 0 || rp < 0) continue;      // a tiny hole is better than a triangle that is stretched between both parts
      tip.push(p, pq, pr);
      rest.push(qp, q, r, qp, r, rp);
    }
  }
  if (split) {
    // every half only listens to its own bones from now on
    const lower = new Set([...here_, split.below]);
    for (let n = 0; n < keep; n++) stay.push(index[n]);
    keep = 0;
    for (const i of new Set([...stay, ...off])) {
      const far = side[i] > 0;
      for (let k = i * 4; k < i * 4 + 4; k++) {
        if (weights.array[k] === 0) continue;
        if (far ? !beyond.has(joints[k]) : beyond.has(joints[k]) || (here_.has(joints[k]) && joints[k] !== split.below)) joints[k] = far ? split.above : split.below;
      }
    }
    lower.clear();
    if (stay.length + off.length <= index.length) {
      index.set(stay);
      index.set(off, stay.length);
      shape.setDrawRange(0, stay.length + off.length);
    }
    for (const attribute of [shape.attributes.skinIndex]) { attribute.clearUpdateRanges(); attribute.needsUpdate = true; }
  } else {
    if (keep + stay.length > index.length) stay.length = index.length - keep;
    index.set(stay, keep);
    shape.setDrawRange(0, keep + stay.length);
  }
  shape.index.needsUpdate = true;
  const added = room.used - used;
  if (added > 0) {
    for (const attribute of Object.values(shape.attributes)) {
      if (split && attribute === shape.attributes.skinIndex) continue; // all of it goes anyway
      attribute.addUpdateRange(used * attribute.itemSize, added * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
  return off.length ? off : null;
}

/** Makes a new mesh from the triangles that came off. It shares the corners with the body it came from. */
export function pieceOf(mesh, triangles, skeleton) {
  const shape = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) shape.setAttribute(name, attribute);
  const index = new (mesh.geometry.index.array.constructor)(triangles.length + 900); // room for when it is cut again
  index.set(triangles);
  shape.setIndex(new THREE.BufferAttribute(index, 1));
  shape.setDrawRange(0, triangles.length);
  const piece = new THREE.SkinnedMesh(shape, mesh.material);
  piece.bind(skeleton, new THREE.Matrix4());
  piece.userData.room = mesh.userData.room;
  piece.frustumCulled = false;
  piece.castShadow = mesh.castShadow;
  piece.receiveShadow = true;
  piece.renderOrder = mesh.renderOrder;
  return piece;
}

/** The middle and the size of a cut edge, measured across `way`. */
export function measureEdge(edge, way, fallback, point) {
  if (edge.length < 5) return { middle: point.clone(), wide: fallback, deep: fallback, across: new THREE.Vector3(1, 0, 0) };
  const middle = edge.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(edge.length);
  const across = new THREE.Vector3(1, 0, 0);
  if (Math.abs(way.x) > 0.8) across.set(0, 0, 1);
  across.addScaledVector(way, -across.dot(way)).normalize();
  const other = new THREE.Vector3().crossVectors(way, across);
  const reach = (axis) => {
    const far = edge.map((p) => Math.abs(a.subVectors(p, middle).dot(axis))).sort((x, y) => x - y);
    return far[Math.floor(far.length * 0.93)];
  };
  return { middle, across, wide: THREE.MathUtils.clamp(reach(across), 0.006, 0.16), deep: THREE.MathUtils.clamp(reach(other), 0.006, 0.16) };
}
