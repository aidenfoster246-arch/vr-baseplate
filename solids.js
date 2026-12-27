// What you can't walk or fly through on a map: houses, cars, lamp posts, and the round wall of an arena. A house is a box on the
// ground: { x0, x1, z0, z1, high }. An arena is a ring: everybody stays inside. Everything is in metres.
import * as THREE from 'three';

export const solids = { boxes: [], ring: null };   // ring: { r, high, doors: [{ x, half, deep, side, open }] }, with doors at z = side * r

/** Sets the walls of a map. */
export function setSolids(boxes = [], ring = null) {
  solids.boxes = boxes.map(([x0, x1, z0, z1, high]) => ({ x0, x1, z0, z1, high }));
  solids.ring = ring;
}

const inDoor = (at, gap) => solids.ring.doors?.find((door) => door.open && Math.abs(at.x - door.x) < door.half - Math.min(gap, door.half * 0.7) && at.z * door.side > 0);

/** Moves `position` so that `at` is outside every wall. `low` is how high the lowest part of it is. Returns whether it had to. */
export function keepOut(at, position, gap, low = 0) {
  let moved = false, x = at.x, z = at.z;
  for (const box of solids.boxes) {
    if (low > box.high || x <= box.x0 - gap || x >= box.x1 + gap || z <= box.z0 - gap || z >= box.z1 + gap) continue;
    const left = x - box.x0 + gap, right = box.x1 + gap - x, near = z - box.z0 + gap, far = box.z1 + gap - z, least = Math.min(left, right, near, far);
    const dx = least === left ? -left : least === right ? right : 0, dz = dx ? 0 : least === near ? -near : far;
    x += dx; z += dz;
    moved = true;
  }
  const { ring } = solids;
  if (ring && low < ring.high) {
    const far = Math.hypot(x, z), most = ring.r - gap, behind = far > most && ring.doors?.find((door) => Math.abs(x - door.x) < door.half + 0.6 && z * door.side > ring.r - 0.2);
    if (behind) { // in the passage behind a gate
      const wide = behind.half - Math.min(gap, behind.half * 0.7), aside = Math.max(-wide, Math.min(wide, x - behind.x)) + behind.x, deep = Math.max(behind.open ? 0 : ring.r + 0.9, Math.min(ring.r + behind.deep - gap, z * behind.side)) * behind.side;
      if (aside !== x || deep !== z) { x = aside; z = deep; moved = true; }
    } else if (far > most && !inDoor({ x, z }, gap)) { x *= most / far; z *= most / far; moved = true; }
  }
  if (moved) { position.x += x - at.x; position.z += z - at.z; }
  return moved;
}

/** Whether a place is inside a wall. */
export function inside(x, y, z, gap = 0) {
  for (const box of solids.boxes) if (y < box.high && x > box.x0 - gap && x < box.x1 + gap && z > box.z0 - gap && z < box.z1 + gap) return box;
  if (solids.ring && y < solids.ring.high && Math.hypot(x, z) > solids.ring.r - gap && !inDoor({ x, z }, gap)) return solids.ring;
  return null;
}

/** Something flies from `from` to `to`: the wall it hits, as a place just in front of it and the way out. `out` and `at` are filled in. */
export function hits(from, to, wide, at, out) {
  const wall = inside(to.x, to.y, to.z, wide);
  if (!wall) return false;
  at.copy(to);
  if (wall === solids.ring) {
    const far = Math.hypot(to.x, to.z) || 1;
    out.set(-to.x / far, 0, -to.z / far);
    at.x = to.x / far * (wall.r - wide); at.z = to.z / far * (wall.r - wide);
    return true;
  }
  if (from.y >= wall.high - 0.02 && to.y > wall.high - 0.35) { at.y = wall.high; out.set(0, 1, 0); return true; } // on top of it
  const left = to.x - wall.x0 + wide, right = wall.x1 + wide - to.x, near = to.z - wall.z0 + wide, far = wall.z1 + wide - to.z, least = Math.min(left, right, near, far);
  if (least === left) { at.x = wall.x0 - wide; out.set(-1, 0, 0); } else if (least === right) { at.x = wall.x1 + wide; out.set(1, 0, 0); } else if (least === near) { at.z = wall.z0 - wide; out.set(0, 0, -1); } else { at.z = wall.z1 + wide; out.set(0, 0, 1); }
  return true;
}

/** How far a straight line goes before it hits a wall, at most `most`. `out` becomes the way out of that wall. */
export function reach(start, way, most, out) {
  let best = most;
  for (const box of solids.boxes) {
    let near = 0, far = best, side = null;
    for (const [from, along, low, high, axis] of [[start.x, way.x, box.x0, box.x1, 'x'], [start.y, way.y, -1, box.high, 'y'], [start.z, way.z, box.z0, box.z1, 'z']]) {
      if (Math.abs(along) < 1e-7) { if (from < low || from > high) { near = Infinity; break; } continue; }
      const a = (low - from) / along, b = (high - from) / along, first = Math.min(a, b), last = Math.max(a, b);
      if (first > near) { near = first; side = axis; }
      far = Math.min(far, last);
    }
    if (side && near < far && near < best) { best = near; out.set(0, 0, 0)[side] = way[side] > 0 ? -1 : 1; }
  }
  const { ring } = solids;
  if (ring) {
    const a = way.x * way.x + way.z * way.z, b = start.x * way.x + start.z * way.z, c = start.x * start.x + start.z * start.z - ring.r * ring.r, root = b * b - a * c;
    if (a > 1e-8 && root > 0) {
      const t = (-b + Math.sqrt(root)) / a, high = start.y + way.y * t;
      if (t > 0 && t < best && high < ring.high) { best = t; out.set(-(start.x + way.x * t), 0, -(start.z + way.z * t)).normalize(); }
    }
  }
  return best;
}

const crosses = (a, b, box, gap) => {
  let near = 0, far = 1;
  for (const [from, to, low, high] of [[a.x, b.x, box.x0 - gap, box.x1 + gap], [a.z, b.z, box.z0 - gap, box.z1 + gap]]) {
    const along = to - from;
    if (Math.abs(along) < 1e-6) { if (from <= low || from >= high) return false; continue; }
    const one = (low - from) / along, two = (high - from) / along;
    near = Math.max(near, Math.min(one, two)); far = Math.min(far, Math.max(one, two));
  }
  return near < far;
};
/** Where somebody has to walk to, to get from `from` to `to` around a car or a lamp post. `target` already is where he wants to go. */
export function around(from, target, gap) {
  let first = null, best = Infinity;
  for (const box of solids.boxes) {
    if (box.x1 - box.x0 > 9 && box.z1 - box.z0 > 9) continue;         // a house: he slides along it
    if (!crosses(from, target, box, gap * 0.8)) continue;
    const far = Math.hypot((box.x0 + box.x1) / 2 - from.x, (box.z0 + box.z1) / 2 - from.z);
    if (far < best) { best = far; first = box; }
  }
  if (!first) return false;
  let shortest = Infinity, x = target.x, z = target.z;
  for (const cx of [first.x0 - gap - 0.15, first.x1 + gap + 0.15]) for (const cz of [first.z0 - gap - 0.15, first.z1 + gap + 0.15]) {
    const corner = { x: cx, z: cz }, here = Math.hypot(cx - from.x, cz - from.z);
    if (here < 0.25 || crosses(from, corner, first, gap * 0.8) || inside(cx, 0.5, cz, gap * 0.6)) continue;
    const total = here + Math.hypot(target.x - cx, target.z - cz) + (crosses(corner, target, first, gap * 0.8) ? 1.5 : 0);
    if (total < shortest) { shortest = total; x = cx; z = cz; }
  }
  if (shortest === Infinity) return false;
  target.x = x; target.z = z;
  return true;
}

/** The boxes near a place, for a body that falls there. */
export function nearby(at, far, list = []) {
  list.length = 0;
  for (const box of solids.boxes) if (at.x > box.x0 - far && at.x < box.x1 + far && at.z > box.z0 - far && at.z < box.z1 + far) list.push(box);
  return list;
}

/**
 * Where a straight thing from `a` (in your hand) to `b` (its tip) runs into a box. Returns { at, out, deep }: the place on it that is deepest
 * inside, the way out and how far, or null. A thing that starts inside the box is let through.
 */
export function into(a, b, x0, x1, y0, y1, z0, z1, fat) {
  const low = [x0 - fat, y0 - fat, z0 - fat], high = [x1 + fat, y1 + fat, z1 + fat], from = [a.x, a.y, a.z], way = [b.x - a.x, b.y - a.y, b.z - a.z];
  let near = 0, far = 1, side = -1;
  const leaves = [1, 1, 1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(way[i]) < 1e-7) { if (from[i] < low[i] || from[i] > high[i]) return null; continue; }
    const one = (low[i] - from[i]) / way[i], two = (high[i] - from[i]) / way[i], first = Math.min(one, two);
    if (first > near) { near = first; side = i; }
    leaves[i] = Math.max(one, two);
    far = Math.min(far, leaves[i]);
  }
  if (side < 0 || near >= far) return null;
  // as far as it goes on next to that side: what sticks out at another side doesn't count
  let end = 1;
  for (let i = 0; i < 3; i++) if (i !== side) end = Math.min(end, leaves[i]);
  const out = new THREE.Vector3().setComponent(side, way[side] > 0 ? -1 : 1);
  return { at: new THREE.Vector3(from[0] + way[0] * end, from[1] + way[1] * end, from[2] + way[2] * end), out, deep: Math.abs(way[side]) * (end - near) };
}

/** Everything of the map that a weapon from `a` to `b` runs into: the ground, houses, cars, and the wall of an arena. */
export function blocks(a, b, fat, edge, list) {
  for (const p of [a, b]) if (p.y < fat && Math.abs(p.x) < edge && Math.abs(p.z) < edge) list.push({ at: p.clone(), out: new THREE.Vector3(0, 1, 0), deep: fat - p.y, hard: 1, ground: true });
  for (const box of solids.boxes) {
    if (Math.min(a.x, b.x) > box.x1 + fat || Math.max(a.x, b.x) < box.x0 - fat || Math.min(a.z, b.z) > box.z1 + fat || Math.max(a.z, b.z) < box.z0 - fat) continue;
    const hit = into(a, b, box.x0, box.x1, -1, box.high, box.z0, box.z1, fat);
    if (hit) list.push({ ...hit, hard: 1, ground: true });
  }
  if (solids.ring && b.y < solids.ring.high) {
    const far = Math.hypot(b.x, b.z), deep = far - (solids.ring.r - fat);
    if (deep > 0 && deep < 2.5 && !solids.ring.doors?.some((door) => Math.abs(b.x - door.x) < door.half + 0.3 && b.z * door.side > 0)) list.push({ at: b.clone(), out: new THREE.Vector3(-b.x / far, 0, -b.z / far), deep, hard: 1, ground: true });
  }
}
