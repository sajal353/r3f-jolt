import type Jolt from "jolt-physics";
import type { JoltModule } from "../types";
import type { TrackerFollower } from "./softBodyTracker";

export interface SegmentFrames {
  /** Each segment's material +X, xyz, at the earlier and the later step. */
  previous: Readonly<Float32Array>;
  current: Readonly<Float32Array>;
}

/**
 * Each segment's material +X, read off its rod. It follows a vertex tracker,
 * so a tube's twist blends between the same two steps as its vertices.
 */
export const createRodFrames = (
  jolt: JoltModule,
  motion: Jolt.SoftBodyMotionProperties,
  rodOf: Readonly<Uint32Array>,
): SegmentFrames & TrackerFollower => {
  const count = rodOf.length;
  const previous = new Float32Array(count * 3);
  const current = new Float32Array(count * 3);

  return {
    previous,
    current,

    // One crossing per rod: `GetRodRotation` fills a shared temporary, read off
    // the heap, and only its +X is kept.
    read: () => {
      for (let segment = 0; segment < count; segment += 1) {
        const at = jolt.getPointer(motion.GetRodRotation(rodOf[segment])) >> 2;
        const heap = jolt.HEAPF32;
        const x = heap[at];
        const y = heap[at + 1];
        const z = heap[at + 2];
        const w = heap[at + 3];
        const out = segment * 3;
        current[out] = 1 - 2 * (y * y + z * z);
        current[out + 1] = 2 * (x * y + w * z);
        current[out + 2] = 2 * (x * z - w * y);
      }
    },

    snap: () => {
      previous.set(current);
    },
  };
};
