import { Vector3 } from "three";
import type Jolt from "jolt-physics";
import type { JoltApi, Vec3Tuple } from "../types";
import type { SoftBodyHandle } from "./softBodyLifecycle";

/** A body, or anything carrying one, as a body hook's api does. */
export type AttachBody = Jolt.Body | { body: Jolt.Body | undefined } | null;

export interface RopeAttachment {
  /**
   * What the end is tied to: a body or a body hook's api. `null` ties it to
   * `point` in the world. `undefined` waits for a body not mounted yet, and
   * the end stays where it is.
   */
  body: AttachBody | undefined;
  /** Where on the body, in its own space; in the world for `null`. Default its origin. */
  point?: Vec3Tuple;
}

export interface RopeAttach {
  /** Left out, the end is free: one tied before lets go and swings. */
  start?: RopeAttachment;
  end?: RopeAttachment;
  /**
   * With both ends tied, a distance limit at the rope's length between the two
   * points lets the rope pull what it holds; without it the rope only follows.
   * The limit runs straight between the points, so a rope bent round
   * something holds them as far apart as a straight one would. Default true.
   */
  pull?: boolean;
  /** Names the pull limit in `saveState`, as a constraint's `stateId` does. */
  stateId?: number;
}

/** What one end is tied to: `undefined` while waiting, `null` for the world. */
export interface TieTarget {
  body: Jolt.Body | null | undefined;
  point: Vec3Tuple;
}

/** One end of the rope, read before every step while tied. */
interface TiedEnd {
  vertex: number;
  /** What untying gives back: 0 for an end `pinned` or `pin`ned, which stays put. */
  untiedMass: number;
  /** Built pinned to wait for a tie at mount, so its mass then says nothing. */
  tiedAtMount: boolean;
  tied: boolean;
  /** `undefined` while waiting, `null` for the world. */
  body: Jolt.Body | null | undefined;
  id: Jolt.BodyID | null;
  point: Vec3Tuple;
  /** Its velocity was set last step, so letting go has to stop it. */
  moving: boolean;
}

export interface RopeEndInfo {
  vertex: number;
  /** By the `pinned` option. */
  pinned: boolean;
  tiedAtMount: boolean;
}

const ORIGIN: Vec3Tuple = [0, 0, 0];

/** Ends closer than this to where they belong, on a still body, leave a sleeping rope asleep. */
const SETTLED = 1e-4;

/**
 * How fast an end closes a gap on top of the body's own velocity, in m/s. A
 * retied end or a teleported body is reached over a few steps: in one, the
 * rope behind the end would be whipped after it.
 */
export const CATCH_UP_SPEED = 8;

export const resolveAttachBody = (
  value: AttachBody | undefined,
): Jolt.Body | null | undefined => {
  if (value === null || value === undefined) return value;
  return "body" in value ? value.body : value;
};

type RopeEnd = "start" | "end";

/** The vertices of the ends tied at mount, built pinned so they hold until tied. */
export const tiedAtMount = (attach: RopeAttach | undefined, vertexCount: number) => {
  const vertices: number[] = [];
  if (attach?.start) vertices.push(0);
  if (attach?.end) vertices.push(vertexCount - 1);
  return vertices;
};

/** Where an attachment's point is in the world now. */
export const attachPointInWorld = (
  api: JoltApi,
  body: Jolt.Body | null,
  point: Vec3Tuple,
): Vec3Tuple => {
  if (body === null) return point;
  const world = body.GetWorldTransform().MulVec3(api.temps.vec3(point));
  return [world.GetX(), world.GetY(), world.GetZ()];
};

/**
 * Drives each tied end before every step: pinned, with the velocity that puts
 * it on its point as the step ends. It reads only stepped state, so a replay
 * ties the rope exactly as before. A body that leaves the world lets go, and
 * the end stays where it was; the pull limit is switched off meanwhile, so the
 * step never reads a body freed before the rope heard of it. An untied end
 * gets its mass back and swings.
 */
export const createRopeTies = (
  api: JoltApi,
  handle: SoftBodyHandle,
  info: Record<RopeEnd, RopeEndInfo>,
  freeInverseMass: number,
) => {
  const { Jolt: jolt, bodyInterface, temps } = api;
  const ends = new Map<RopeEnd, TiedEnd>();
  const tiePoint = new Vector3();
  let pull: Jolt.Constraint | null = null;
  let pullOn = true;
  for (const which of ["start", "end"] as const) {
    const { vertex, pinned, tiedAtMount } = info[which];
    ends.set(which, {
      vertex,
      untiedMass: pinned ? 0 : freeInverseMass,
      tiedAtMount,
      tied: false,
      body: undefined,
      id: null,
      point: ORIGIN,
      moving: false,
    });
  }

  const setInverseMass = (end: TiedEnd, inverseMass: number) => {
    jolt.HEAPF32[handle.layout.inverseMass + end.vertex * handle.layout.stride] = inverseMass;
  };

  const letGo = (end: TiedEnd) => {
    if (!end.moving) return;
    end.moving = false;
    const at = handle.layout.velocity + end.vertex * handle.layout.stride;
    jolt.HEAPF32.fill(0, at, at + 3);
  };

  const forgetId = (end: TiedEnd) => {
    if (end.id) jolt.destroy(end.id);
    end.id = null;
  };

  /** Keeps the velocity it was tied with, so it swings on from there. */
  const untie = (end: TiedEnd) => {
    forgetId(end);
    end.tied = false;
    end.body = undefined;
    setInverseMass(end, end.untiedMass);
    if (end.untiedMass === 0) {
      letGo(end);
      return;
    }
    end.moving = false;
    if (handle.usable()) bodyInterface.ActivateBody(handle.id);
  };

  /**
   * Called when what an end is tied to changes; `null` unties it. The body is
   * alive when it is handed over.
   */
  const retie = (which: RopeEnd, target: TieTarget | null) => {
    const end = ends.get(which);
    if (!end || !handle.readable()) return;
    if (target === null) {
      if (end.tied) untie(end);
      return;
    }

    const { body } = target;
    end.point = target.point;
    if (end.tied && body === end.body) return;

    if (!end.tied) {
      if (!end.tiedAtMount) {
        end.untiedMass = jolt.HEAPF32[handle.layout.inverseMass + end.vertex * handle.layout.stride];
      }
      end.tiedAtMount = false;
      end.tied = true;
      setInverseMass(end, 0);
    }
    forgetId(end);
    end.body = body;
    if (body) end.id = new jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
    if (body === undefined) letGo(end);
  };

  /** False when the body has left the world. */
  const drive = (end: TiedEnd, delta: number) => {
    if (!end.tied || end.body === undefined) return true;

    let x = end.point[0];
    let y = end.point[1];
    let z = end.point[2];
    let vx = 0;
    let vy = 0;
    let vz = 0;
    let bodyAwake = false;

    if (end.id) {
      // Asked by id, never through the pointer: the body may be gone.
      if (!bodyInterface.IsAdded(end.id)) {
        letGo(end);
        return false;
      }
      const world = bodyInterface
        .GetWorldTransform(end.id)
        .MulVec3(temps.vec3(end.point));
      x = world.GetX();
      y = world.GetY();
      z = world.GetZ();
      const velocity = bodyInterface.GetPointVelocity(end.id, temps.rvec3(tiePoint.set(x, y, z)));
      vx = velocity.GetX();
      vy = velocity.GetY();
      vz = velocity.GetZ();
      bodyAwake = bodyInterface.IsActive(end.id);
    }

    const heap = jolt.HEAPF32;
    const { layout, body, id } = handle;
    const origin = body.GetPosition();
    const at = layout.position + end.vertex * layout.stride;
    const ex = x - origin.GetX() - heap[at];
    const ey = y - origin.GetY() - heap[at + 1];
    const ez = z - origin.GetZ() - heap[at + 2];

    if (!bodyInterface.IsActive(id)) {
      const still = !bodyAwake || vx * vx + vy * vy + vz * vz < SETTLED * SETTLED;
      if (still && ex * ex + ey * ey + ez * ez < SETTLED * SETTLED) return true;
      bodyInterface.ActivateBody(id);
    }

    const velocity = layout.velocity + end.vertex * layout.stride;
    const gap = Math.hypot(ex, ey, ez);
    const closing = gap > CATCH_UP_SPEED * delta ? CATCH_UP_SPEED / gap : 1 / delta;
    heap[velocity] = vx + ex * closing;
    heap[velocity + 1] = vy + ey * closing;
    heap[velocity + 2] = vz + ez * closing;
    end.moving = true;
    return true;
  };

  const stopDriving = api.steps.add("before", function tieRopeEnds(delta) {
    if (!handle.usable()) return;
    let allThere = true;
    for (const end of ends.values()) allThere = drive(end, delta) && allThere;
    if (pull && allThere !== pullOn) {
      pull.SetEnabled(allThere);
      pullOn = allThere;
    }
  });

  return {
    retie,
    holdPull: (constraint: Jolt.Constraint | null) => {
      pull = constraint;
      pullOn = true;
    },
    release: () => {
      stopDriving();
      for (const end of ends.values()) forgetId(end);
      ends.clear();
    },
  };
};
