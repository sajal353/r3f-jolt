import type { SoftBodyVertices } from "./softBodyVertices";

/** Cells per axis a key can tell apart: 2^10, so three fit in an int32. */
const AXIS = 1024;
const EMPTY = -1;

/**
 * Hair against hair the affordable way: vertex velocities are averaged in a
 * coarse grid, and each vertex is pulled towards its cell's average, so
 * strands in a clump move as one instead of passing through each other. Runs
 * on the heap before each step; nothing is allocated after this.
 */
export const createVelocityGrid = (vertexCount: number) => {
  let size = 1;
  while (size < vertexCount * 2) size *= 2;
  const mask = size - 1;
  const keys = new Int32Array(size);
  const sums = new Float32Array(size * 3);
  const counts = new Float32Array(size);
  const slotOf = new Int32Array(vertexCount);

  /** The slot holding `key`, claimed if new: open addressing, linear probing. */
  const slotFor = (key: number) => {
    let slot = Math.imul(key, 0x9e3779b1) & mask;
    while (keys[slot] !== EMPTY && keys[slot] !== key) slot = (slot + 1) & mask;
    keys[slot] = key;
    return slot;
  };

  return (heap: Float32Array, layout: SoftBodyVertices, cell: number, friction: number) => {
    const { stride, position, velocity, inverseMass } = layout;
    keys.fill(EMPTY);
    sums.fill(0);
    counts.fill(0);

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const at = position + vertex * stride;
      if (heap[at] < minX) minX = heap[at];
      if (heap[at + 1] < minY) minY = heap[at + 1];
      if (heap[at + 2] < minZ) minZ = heap[at + 2];
    }

    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const offset = vertex * stride;
      slotOf[vertex] = EMPTY;
      if (heap[inverseMass + offset] <= 0) continue;
      const at = position + offset;
      const x = Math.min(AXIS - 1, Math.floor((heap[at] - minX) / cell));
      const y = Math.min(AXIS - 1, Math.floor((heap[at + 1] - minY) / cell));
      const z = Math.min(AXIS - 1, Math.floor((heap[at + 2] - minZ) / cell));
      const slot = slotFor(x + y * AXIS + z * AXIS * AXIS);
      slotOf[vertex] = slot;
      sums[slot * 3] += heap[velocity + offset];
      sums[slot * 3 + 1] += heap[velocity + offset + 1];
      sums[slot * 3 + 2] += heap[velocity + offset + 2];
      counts[slot] += 1;
    }

    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const slot = slotOf[vertex];
      if (slot === EMPTY || counts[slot] < 2) continue;
      const at = velocity + vertex * stride;
      const share = friction / counts[slot];
      heap[at] += (sums[slot * 3] * share) - heap[at] * friction;
      heap[at + 1] += (sums[slot * 3 + 1] * share) - heap[at + 1] * friction;
      heap[at + 2] += (sums[slot * 3 + 2] * share) - heap[at + 2] * friction;
    }
  };
};
