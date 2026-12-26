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
  mesh.userData.used = count;
}

/**
 * Cuts one mesh. `beyond` has the numbers of the bones past the cut, `bone` the number of the bone that is cut,
 * and the cut goes through `point` with `way` pointing to the part that comes off (both in the rest pose).
 * Takes that part out of the mesh and returns the triangles of it, or null. Adds points on the cut edge to `edge`.
 */
export function cutMesh(mesh, beyond, bone, point, way, edge) {
  const shape = mesh.geometry;
  const at = shape.attributes.position.array;
  const { array: joints } = shape.attributes.skinIndex;
  const weights = shape.attributes.skinWeight;
  const one = weights.normalized ? 1 / (weights.array.constructor === Uint8Array ? 255 : 65535) : 1;
  const used = mesh.userData.used;
  const side = new Float32Array(used + SPARE).fill(-1);
  let any = false;
  for (let i = 0; i < used; i++) {
    let far = 0;
    let here = 0;
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const weight = weights.array[k] * one;
      if (weight <= 0) continue;
      if (joints[k] === bone) here += weight;
      else if (beyond.has(joints[k])) far += weight;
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
  const corner = (i, j) => {
    const key = i < j ? i * 131072 + j : j * 131072 + i;
    let n = made.get(key);
    if (n === undefined) {
      n = mesh.userData.used;
      if (n >= side.length) return i; // no room left
      mesh.userData.used += 1;
      const t = side[i] / (side[i] - side[j]);
      for (const [name, { array, itemSize }] of Object.entries(shape.attributes)) {
        const whole = name === 'skinIndex' || name === 'skinWeight'; // these can't be mixed
        for (let k = 0; k < itemSize; k++) {
          const from = array[i * itemSize + k], to = array[j * itemSize + k];
          array[n * itemSize + k] = whole ? (t < 0.5 ? from : to) : from + (to - from) * t;
        }
      }
      made.set(key, n);
      edge.push(new THREE.Vector3().fromArray(at, n * 3));
    }
    return n;
  };
  for (let k = 0; k < total; k += 3) {
    const three = [index[k], index[k + 1], index[k + 2]];
    const over = three.filter((i) => side[i] > 0).length;
    if (over === 0) stay.push(...three);
    else if (over === 3) off.push(...three);
    else {
      // turn it so the corner that is alone comes first
      const alone = three.findIndex((i) => (side[i] > 0) === (over === 1));
      const [p, q, r] = [three[alone], three[(alone + 1) % 3], three[(alone + 2) % 3]];
      const pq = corner(p, q), pr = corner(p, r);
      const [tip, rest] = over === 1 ? [off, stay] : [stay, off];
      tip.push(p, pq, pr);
      rest.push(pq, q, r, pq, r, pr);
    }
  }
  index.set(stay);
  shape.index.needsUpdate = true;
  shape.setDrawRange(0, stay.length);
  const added = mesh.userData.used - used;
  if (added > 0) {
    for (const attribute of Object.values(shape.attributes)) {
      attribute.clearUpdateRanges();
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
  shape.setIndex(new THREE.BufferAttribute(new (mesh.geometry.index.array.constructor)(triangles), 1));
  const piece = new THREE.SkinnedMesh(shape, mesh.material);
  piece.bind(skeleton, new THREE.Matrix4());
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
