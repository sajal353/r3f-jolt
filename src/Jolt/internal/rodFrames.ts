import type Jolt from "jolt-physics";
import type { Quaternion } from "three";
import type { JoltModule } from "../types";
import type { TrackerFollower } from "./softBodyTracker";

export interface SegmentFrames {
  /** Each segment's rotation, xyzw, at the earlier and the later step. */
  previous: Readonly<Float32Array>;
  current: Readonly<Float32Array>;
}

/**
 * Each segment's rotation, read off its rod. It follows a vertex tracker, so
 * frames blend between the same two steps as the vertices.
 */
export const createRodFrames = (
  jolt: JoltModule,
  motion: Jolt.SoftBodyMotionProperties,
  rodOf: Readonly<Uint32Array>,
): SegmentFrames & TrackerFollower => {
  const count = rodOf.length;
  const previous = new Float32Array(count * 4);
  const current = new Float32Array(count * 4);

  return {
    previous,
    current,

    // One crossing per rod: `GetRodRotation` fills a shared temporary, read off the heap.
    read: () => {
      for (let segment = 0; segment < count; segment += 1) {
        const at = jolt.getPointer(motion.GetRodRotation(rodOf[segment])) >> 2;
        const heap = jolt.HEAPF32;
        const out = segment * 4;
        current[out] = heap[at];
        current[out + 1] = heap[at + 1];
        current[out + 2] = heap[at + 2];
        current[out + 3] = heap[at + 3];
      }
    },

    snap: () => {
      previous.set(current);
    },
  };
};

/** A segment's rotation `alpha` of the way from its earlier step to its later one. */
export const blendSegmentRotation = (
  frames: SegmentFrames,
  segment: number,
  alpha: number,
  target: Quaternion,
) => {
  const at = segment * 4;
  const { previous, current } = frames;
  // q and -q are the same turn: blend towards whichever is nearer.
  const dot =
    previous[at] * current[at] +
    previous[at + 1] * current[at + 1] +
    previous[at + 2] * current[at + 2] +
    previous[at + 3] * current[at + 3];
  const sign = dot < 0 ? -1 : 1;
  return target
    .set(
      previous[at] + (current[at] * sign - previous[at]) * alpha,
      previous[at + 1] + (current[at + 1] * sign - previous[at + 1]) * alpha,
      previous[at + 2] + (current[at + 2] * sign - previous[at + 2]) * alpha,
      previous[at + 3] + (current[at + 3] * sign - previous[at + 3]) * alpha,
    )
    .normalize();
};
