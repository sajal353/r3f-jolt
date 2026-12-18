import type { JoltApi } from "../types";
import type { SoftBodyHandle } from "./softBodyLifecycle";

export interface SelfCollisionOptions {
  /** How near two vertices may come, metres. */
  thickness: number;
  /** How much of an overlap is pushed out each step, 0 to 1. Default 1. */
  stiffness?: number;
  /** How much of their sliding two touching vertices lose each step, 0 to 1. Default 0.5. */
  friction?: number;
  /** Soft bodies given the same group also keep this far from each other. */
  group?: number;
}

/** One soft body taking part, with the pairs of its own vertices that never collide. */
interface Member {
  handle: SoftBodyHandle;
  thickness: number;
  stiffness: number;
  friction: number;
  key: number | object;
  /** Per vertex, the vertices it ignores, sorted: CSR. */
  ignoreStart: Uint32Array;
  ignore: Uint32Array;
}

const EMPTY = -1;
const DEFAULT_FRICTION = 0.5;
const CONTACT_SLOP = 1.05;
/** How fast an awake vertex must close on a sleeping body's to wake it, m/s. */
const WAKE_SPEED = 0.5;
const HASH_X = 73856093;
const HASH_Y = 19349663;
const HASH_Z = 83492791;

/** Refused before anything is built. */
export const checkSelfCollision = (options: SelfCollisionOptions | undefined, hook: string) => {
  if (!options) return;
  const { thickness, stiffness = 1, friction = DEFAULT_FRICTION } = options;
  if (!(thickness > 0) || !Number.isFinite(thickness)) {
    throw new Error(
      `[r3f-jolt] ${hook}: \`selfCollision.thickness\` must be a positive number, received ${thickness}.`,
    );
  }
  for (const [name, value] of [
    ["stiffness", stiffness],
    ["friction", friction],
  ] as const) {
    if (!(value >= 0 && value <= 1)) {
      throw new Error(
        `[r3f-jolt] ${hook}: \`selfCollision.${name}\` must be between 0 and 1, received ${value}.`,
      );
    }
  }
};

/**
 * The pairs a body's vertices never collide in: neighbours along an edge or a
 * segment, and any two that start closer than `thickness`, which would
 * otherwise be pushed apart from the first step.
 */
export const ignoredPairs = (rest: Float32Array, edges: Uint32Array, thickness: number) => {
  const count = rest.length / 3;
  const lists: number[][] = Array.from({ length: count }, () => []);
  const pair = (a: number, b: number) => {
    if (a === b) return;
    lists[a].push(b);
    lists[b].push(a);
  };
  for (let edge = 0; edge < edges.length; edge += 2) pair(edges[edge], edges[edge + 1]);

  const cells = new Map<string, number[]>();
  const cellOf = (vertex: number) =>
    [0, 1, 2].map((axis) => Math.floor(rest[vertex * 3 + axis] / thickness));
  for (let vertex = 0; vertex < count; vertex += 1) {
    const key = cellOf(vertex).join(",");
    const members = cells.get(key);
    if (members) members.push(vertex);
    else cells.set(key, [vertex]);
  }
  for (let vertex = 0; vertex < count; vertex += 1) {
    const [x, y, z] = cellOf(vertex);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          for (const other of cells.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
            if (other <= vertex) continue;
            const distance = Math.hypot(
              rest[other * 3] - rest[vertex * 3],
              rest[other * 3 + 1] - rest[vertex * 3 + 1],
              rest[other * 3 + 2] - rest[vertex * 3 + 2],
            );
            if (distance < thickness) pair(vertex, other);
          }
        }
      }
    }
  }

  const ignoreStart = new Uint32Array(count + 1);
  for (let vertex = 0; vertex < count; vertex += 1) {
    lists[vertex] = [...new Set(lists[vertex])].sort((a, b) => a - b);
    ignoreStart[vertex + 1] = ignoreStart[vertex] + lists[vertex].length;
  }
  const ignore = new Uint32Array(ignoreStart[count]);
  lists.forEach(function pack(list, vertex) {
    ignore.set(list, ignoreStart[vertex]);
  });
  return { ignoreStart, ignore };
};

const ignores = (member: Member, a: number, b: number) => {
  let low = member.ignoreStart[a];
  let high = member.ignoreStart[a + 1] - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = member.ignore[middle];
    if (value === b) return true;
    if (value < b) low = middle + 1;
    else high = middle - 1;
  }
  return false;
};

/** Every vertex of the members that collide together, in world space, and a grid over them. */
const createBucket = (members: readonly Member[]) => {
  const starts = new Uint32Array(members.length + 1);
  members.forEach(function countVertices(member, index) {
    starts[index + 1] = starts[index] + member.handle.layout.count;
  });
  const total = starts[members.length];
  let size = 1;
  while (size < total * 2) size *= 2;

  return {
    members,
    starts,
    total,
    mask: size - 1,
    world: new Float32Array(total * 3),
    /** How far each vertex has been pushed this pass, written back after it. */
    moved: new Float32Array(total * 3),
    weight: new Float32Array(total),
    owner: new Uint16Array(total),
    cell: new Int32Array(total * 3),
    hashOf: new Int32Array(total),
    cellStart: new Int32Array(size + 1),
    cellEntry: new Int32Array(total),
    awake: new Uint8Array(members.length),
    woken: new Uint8Array(members.length),
  };
};

type Bucket = ReturnType<typeof createBucket>;

const hashCell = (x: number, y: number, z: number, mask: number) =>
  (Math.imul(x, HASH_X) ^ Math.imul(y, HASH_Y) ^ Math.imul(z, HASH_Z)) & mask;

/** Reads every member's vertices into world space; false when nothing is awake. */
const gather = (api: JoltApi, bucket: Bucket) => {
  const heap = api.Jolt.HEAPF32;
  let anyAwake = false;
  bucket.members.forEach(function readMember(member, index) {
    const { handle } = member;
    const usable = handle.usable();
    const awake = usable && api.bodyInterface.IsActive(handle.id);
    bucket.awake[index] = awake ? 1 : 0;
    bucket.woken[index] = 0;
    if (awake) anyAwake = true;

    const origin = usable ? handle.body.GetPosition() : null;
    const ox = origin?.GetX() ?? 0;
    const oy = origin?.GetY() ?? 0;
    const oz = origin?.GetZ() ?? 0;

    const { stride, position, inverseMass, count } = handle.layout;
    for (let vertex = 0; vertex < count; vertex += 1) {
      const at = bucket.starts[index] + vertex;
      bucket.owner[at] = index;
      const source = position + vertex * stride;
      bucket.world[at * 3] = usable ? heap[source] + ox : NaN;
      bucket.world[at * 3 + 1] = usable ? heap[source + 1] + oy : NaN;
      bucket.world[at * 3 + 2] = usable ? heap[source + 2] + oz : NaN;
      // Asleep, a body holds still like a static one until something hits it.
      bucket.weight[at] = awake ? heap[inverseMass + vertex * stride] : 0;
    }
  });
  bucket.moved.fill(0);
  return anyAwake;
};

/** Counting sort of the vertices into hashed cells of `size`. */
const binVertices = (bucket: Bucket, size: number) => {
  const { total, world, cell, hashOf, cellStart, cellEntry, mask } = bucket;
  cellStart.fill(0);
  for (let vertex = 0; vertex < total; vertex += 1) {
    if (Number.isNaN(world[vertex * 3])) {
      hashOf[vertex] = EMPTY;
      continue;
    }
    const x = Math.floor(world[vertex * 3] / size);
    const y = Math.floor(world[vertex * 3 + 1] / size);
    const z = Math.floor(world[vertex * 3 + 2] / size);
    cell[vertex * 3] = x;
    cell[vertex * 3 + 1] = y;
    cell[vertex * 3 + 2] = z;
    const hash = hashCell(x, y, z, mask);
    hashOf[vertex] = hash;
    cellStart[hash] += 1;
  }
  // Running totals: each slot's count becomes where it ends.
  for (let slot = 1; slot <= mask; slot += 1) cellStart[slot] += cellStart[slot - 1];
  cellStart[mask + 1] = cellStart[mask];
  // Filled back to front, each slot's end walks back to its start: slot `h`
  // then holds `cellStart[h]` up to `cellStart[h + 1]`.
  for (let vertex = total - 1; vertex >= 0; vertex -= 1) {
    const hash = hashOf[vertex];
    if (hash === EMPTY) continue;
    cellStart[hash] -= 1;
    cellEntry[cellStart[hash]] = vertex;
  }
};

const nudge = (
  world: Float32Array,
  moved: Float32Array,
  vertex: number,
  nx: number,
  ny: number,
  nz: number,
  share: number,
) => {
  world[vertex * 3] += nx * share;
  world[vertex * 3 + 1] += ny * share;
  world[vertex * 3 + 2] += nz * share;
  moved[vertex * 3] += nx * share;
  moved[vertex * 3 + 1] += ny * share;
  moved[vertex * 3 + 2] += nz * share;
};

/** A sleeping body hit by an awake one, which Jolt would leave where it lay. */
const wakeIfHit = (api: JoltApi, bucket: Bucket, index: number, closing: number) => {
  if (bucket.awake[index] || bucket.woken[index] || closing < WAKE_SPEED) return;
  bucket.woken[index] = 1;
  api.bodyInterface.ActivateBody(bucket.members[index].handle.id);
};

/**
 * Keeps touching `a` and `b` `reach` apart: pushed apart where they overlap,
 * they stop closing and lose `friction` of their sliding.
 */
const separate = (
  api: JoltApi,
  bucket: Bucket,
  a: number,
  b: number,
  distance: number,
  reach: number,
  stiffness: number,
  friction: number,
) => {
  const { world, moved, weight, owner, members, starts } = bucket;
  const wa = weight[a];
  const wb = weight[b];
  const total = wa + wb;
  if (total <= 0) return;

  let nx = 0;
  let ny = 1;
  let nz = 0;
  if (distance > 1e-9) {
    nx = (world[a * 3] - world[b * 3]) / distance;
    ny = (world[a * 3 + 1] - world[b * 3 + 1]) / distance;
    nz = (world[a * 3 + 2] - world[b * 3 + 2]) / distance;
  }
  if (distance < reach) {
    const depth = ((reach - distance) * stiffness) / total;
    nudge(world, moved, a, nx, ny, nz, depth * wa);
    nudge(world, moved, b, nx, ny, nz, -depth * wb);
  }

  const heap = api.Jolt.HEAPF32;
  const memberA = members[owner[a]];
  const memberB = members[owner[b]];
  const va = memberA.handle.layout.velocity + (a - starts[owner[a]]) * memberA.handle.layout.stride;
  const vb = memberB.handle.layout.velocity + (b - starts[owner[b]]) * memberB.handle.layout.stride;
  const rx = heap[va] - heap[vb];
  const ry = heap[va + 1] - heap[vb + 1];
  const rz = heap[va + 2] - heap[vb + 2];
  const along = rx * nx + ry * ny + rz * nz;
  const slide = friction / total;
  const tx = (rx - along * nx) * slide;
  const ty = (ry - along * ny) * slide;
  const tz = (rz - along * nz) * slide;
  const impulse = along < 0 ? -along / total : 0;
  if (impulse === 0 && slide === 0) return;

  heap[va] += (nx * impulse - tx) * wa;
  heap[va + 1] += (ny * impulse - ty) * wa;
  heap[va + 2] += (nz * impulse - tz) * wa;
  heap[vb] -= (nx * impulse - tx) * wb;
  heap[vb + 1] -= (ny * impulse - ty) * wb;
  heap[vb + 2] -= (nz * impulse - tz) * wb;
  wakeIfHit(api, bucket, owner[a], -along);
  wakeIfHit(api, bucket, owner[b], -along);
};

/**
 * Every pair touching, each visited once, in the cell it really is in. Left
 * exactly at `reach` by the last pass, a resting pair still touches.
 */
const resolvePairs = (api: JoltApi, bucket: Bucket) => {
  const { total, world, cell, cellStart, cellEntry, mask, owner, members, starts, awake } = bucket;
  for (let a = 0; a < total; a += 1) {
    if (bucket.hashOf[a] === EMPTY) continue;
    const memberA = members[owner[a]];
    const ax = cell[a * 3];
    const ay = cell[a * 3 + 1];
    const az = cell[a * 3 + 2];
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const hash = hashCell(ax + dx, ay + dy, az + dz, mask);
          for (let entry = cellStart[hash]; entry < cellStart[hash + 1]; entry += 1) {
            const b = cellEntry[entry];
            if (b <= a) continue;
            if (cell[b * 3] !== ax + dx || cell[b * 3 + 1] !== ay + dy || cell[b * 3 + 2] !== az + dz) {
              continue;
            }
            const memberB = members[owner[b]];
            if (!awake[owner[a]] && !awake[owner[b]]) continue;
            if (memberA === memberB && ignores(memberA, a - starts[owner[a]], b - starts[owner[b]])) {
              continue;
            }
            const reach = (memberA.thickness + memberB.thickness) / 2;
            const touch = reach * CONTACT_SLOP;
            const ex = world[a * 3] - world[b * 3];
            const ey = world[a * 3 + 1] - world[b * 3 + 1];
            const ez = world[a * 3 + 2] - world[b * 3 + 2];
            const squared = ex * ex + ey * ey + ez * ez;
            if (squared >= touch * touch) continue;
            const stiffness = (memberA.stiffness + memberB.stiffness) / 2;
            const friction = (memberA.friction + memberB.friction) / 2;
            separate(api, bucket, a, b, Math.sqrt(squared), reach, stiffness, friction);
          }
        }
      }
    }
  }
};

const writeBack = (api: JoltApi, bucket: Bucket) => {
  const heap = api.Jolt.HEAPF32;
  const { members, starts, moved } = bucket;
  members.forEach(function writeMember(member, index) {
    if (!member.handle.usable()) return;
    const { stride, position, count } = member.handle.layout;
    for (let vertex = 0; vertex < count; vertex += 1) {
      const at = (starts[index] + vertex) * 3;
      if (moved[at] === 0 && moved[at + 1] === 0 && moved[at + 2] === 0) continue;
      const target = position + vertex * stride;
      heap[target] += moved[at];
      heap[target + 1] += moved[at + 1];
      heap[target + 2] += moved[at + 2];
    }
  });
};

const solve = (api: JoltApi, bucket: Bucket) => {
  if (!gather(api, bucket)) return;
  let thickest = 0;
  for (const member of bucket.members) thickest = Math.max(thickest, member.thickness);
  binVertices(bucket, thickest * CONTACT_SLOP);
  resolvePairs(api, bucket);
  writeBack(api, bucket);
};

/**
 * Soft bodies that keep their vertices apart, one registry per world: one
 * pass after each step, installed with the first member and gone with the
 * last. Members with the same group share a grid, so they collide with each
 * other as well as themselves.
 */
const createRegistry = (api: JoltApi) => {
  const members = new Set<Member>();
  let buckets: Bucket[] = [];
  let unsubscribe: (() => void) | null = null;

  const rebuild = () => {
    const byKey = new Map<number | object, Member[]>();
    for (const member of members) {
      const group = byKey.get(member.key);
      if (group) group.push(member);
      else byKey.set(member.key, [member]);
    }
    buckets = [...byKey.values()].map(createBucket);

    // After the step, not before: what the pass undoes is what Jolt's own
    // constraints pushed back together during it.
    if (members.size > 0 && !unsubscribe) {
      unsubscribe = api.steps.add("after", function keepVerticesApart() {
        for (const bucket of buckets) solve(api, bucket);
      });
    } else if (members.size === 0 && unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  };

  return {
    join: (member: Member) => {
      members.add(member);
      rebuild();
      return () => {
        members.delete(member);
        rebuild();
      };
    },
  };
};

const registries = new WeakMap<JoltApi, ReturnType<typeof createRegistry>>();

/**
 * Takes a soft body into self-collision. `edges` are vertex pairs, two per
 * edge, that never collide; `rest` the vertices as built. Returns the leave.
 */
export const joinSelfCollision = (
  api: JoltApi,
  handle: SoftBodyHandle,
  options: SelfCollisionOptions,
  rest: Float32Array,
  edges: Uint32Array,
) => {
  let registry = registries.get(api);
  if (!registry) {
    registry = createRegistry(api);
    registries.set(api, registry);
  }
  return registry.join({
    handle,
    thickness: options.thickness,
    stiffness: options.stiffness ?? 1,
    friction: options.friction ?? DEFAULT_FRICTION,
    key: options.group ?? {},
    ...ignoredPairs(rest, edges, options.thickness),
  });
};

/** Every edge of every face, as vertex pairs. */
export const faceEdges = (faces: Uint32Array) => {
  const edges = new Uint32Array(faces.length * 2);
  for (let face = 0; face < faces.length; face += 3) {
    const [a, b, c] = [faces[face], faces[face + 1], faces[face + 2]];
    edges.set([a, b, b, c, c, a], face * 2);
  }
  return edges;
};

/** Every segment of every strand, as vertex pairs. */
export const segmentEdges = (segmentStart: Uint32Array) => {
  const edges = new Uint32Array(segmentStart.length * 2);
  segmentStart.forEach(function pairSegment(vertex, segment) {
    edges[segment * 2] = vertex;
    edges[segment * 2 + 1] = vertex + 1;
  });
  return edges;
};
