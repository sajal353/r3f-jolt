import {
  Matrix4,
  Vector3,
  type Bone,
  type BufferAttribute,
  type InterleavedBufferAttribute,
  type Mesh,
  type SkinnedMesh,
} from "three";
import { MAX_SKIN_WEIGHTS, type SkinWeights } from "./softBodySkin";

export interface HairGrowth {
  /** Strands grow from this mesh's surface, as modelled. */
  mesh: Mesh;
  count: number;
  /** Metres, root to tip. */
  length: number;
  /** Default 8. */
  segments?: number;
  /**
   * 0 grows straight out along the surface normal; 1 turns, within the first
   * third of the strand, to hang straight down. Default 0.5.
   */
  fall?: number;
  /** A helix round each strand: its radius in metres and turns along the strand. */
  curl?: { radius: number; turns: number };
  /** The same seed grows the same strands. Default 1. */
  seed?: number;
  /** Keeps a root only where this is true, as on the crown and not the face. */
  where?: (position: Vector3, normal: Vector3) => boolean;
}

/** How far a vertex may stray from where its root carries it, by distance along the strand. */
export type HoldDistance = number | ((along: number, length: number) => number);

const FLT_MAX = 3.4028234663852886e38;
const DEFAULT_SEGMENTS = 8;
const DEFAULT_FALL = 0.5;
const ATTEMPTS_PER_STRAND = 100;
/** Over this much of the strand a curl grows from nothing, so the root leaves the surface cleanly. */
const CURL_RAMP = 0.25;
/** Over this much of the strand a strand turns from the normal to `fall`, as hair leaves a scalp. */
const FALL_RAMP = 0.35;

/** mulberry32: small, fast and the same everywhere. */
export const seededRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

type Attribute = BufferAttribute | InterleavedBufferAttribute;

interface Surface {
  position: Attribute;
  normal: Attribute | undefined;
  /** Three vertex indices per triangle. */
  corners: Uint32Array;
  /** Running total of triangle areas, for picking one in proportion to its area. */
  areaUpTo: Float64Array;
}

const readSurface = (mesh: Mesh): Surface => {
  const { geometry } = mesh;
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const corners = new Uint32Array(count - (count % 3));
  for (let corner = 0; corner < corners.length; corner += 1) {
    corners[corner] = index ? index.getX(corner) : corner;
  }

  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const areaUpTo = new Float64Array(corners.length / 3);
  let total = 0;
  for (let triangle = 0; triangle < areaUpTo.length; triangle += 1) {
    a.fromBufferAttribute(position, corners[triangle * 3]);
    b.fromBufferAttribute(position, corners[triangle * 3 + 1]);
    c.fromBufferAttribute(position, corners[triangle * 3 + 2]);
    total += b.sub(a).cross(c.sub(a)).length() / 2;
    areaUpTo[triangle] = total;
  }

  if (!(total > 0)) {
    throw new Error("[r3f-jolt] useHair: `grow.mesh` has no surface to grow from.");
  }
  return { position, normal: geometry.getAttribute("normal"), corners, areaUpTo };
};

const pickTriangle = (areaUpTo: Float64Array, at: number) => {
  let low = 0;
  let high = areaUpTo.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (areaUpTo[middle] < at) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** A uniformly random point on a random triangle, and the surface normal there. */
const samplePoint = (
  surface: Surface,
  random: () => number,
  point: Vector3,
  normal: Vector3,
) => {
  const { position, corners, areaUpTo } = surface;
  const triangle = pickTriangle(areaUpTo, random() * areaUpTo[areaUpTo.length - 1]);
  const root = Math.sqrt(random());
  const spread = random();
  const weights = [1 - root, root * (1 - spread), root * spread];

  const corner = new Vector3();
  point.set(0, 0, 0);
  normal.set(0, 0, 0);
  for (let slot = 0; slot < 3; slot += 1) {
    const vertex = corners[triangle * 3 + slot];
    point.addScaledVector(corner.fromBufferAttribute(position, vertex), weights[slot]);
    if (surface.normal) {
      normal.addScaledVector(corner.fromBufferAttribute(surface.normal, vertex), weights[slot]);
    }
  }

  if (!surface.normal || normal.lengthSq() < 1e-12) {
    const a = new Vector3().fromBufferAttribute(position, corners[triangle * 3]);
    const b = new Vector3().fromBufferAttribute(position, corners[triangle * 3 + 1]);
    const c = new Vector3().fromBufferAttribute(position, corners[triangle * 3 + 2]);
    normal.copy(b.sub(a).cross(c.sub(a)));
  }
  normal.normalize();
};

/** Two unit vectors square to `axis` and to each other. */
const squareTo = (axis: Vector3) => {
  const helper = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const u = new Vector3().crossVectors(axis, helper).normalize();
  const v = new Vector3().crossVectors(axis, u);
  return { u, v };
};

/** One strand from its root, bending from the normal towards `down` as it grows. */
const growStrand = (
  root: Vector3,
  normal: Vector3,
  down: Vector3,
  growth: HairGrowth,
  phase: number,
) => {
  const segments = growth.segments ?? DEFAULT_SEGMENTS;
  const fall = growth.fall ?? DEFAULT_FALL;
  const step = growth.length / segments;
  const strand = new Float32Array((segments + 1) * 3);
  const { u, v } = squareTo(normal);
  const at = root.clone();
  const direction = new Vector3();

  for (let vertex = 0; vertex <= segments; vertex += 1) {
    const t = vertex / segments;
    let x = at.x;
    let y = at.y;
    let z = at.z;
    if (growth.curl) {
      const angle = phase + Math.PI * 2 * growth.curl.turns * t;
      const reach = growth.curl.radius * Math.min(1, t / CURL_RAMP);
      x += reach * (Math.cos(angle) * u.x + Math.sin(angle) * v.x);
      y += reach * (Math.cos(angle) * u.y + Math.sin(angle) * v.y);
      z += reach * (Math.cos(angle) * u.z + Math.sin(angle) * v.z);
    }
    strand[vertex * 3] = x;
    strand[vertex * 3 + 1] = y;
    strand[vertex * 3 + 2] = z;

    const bend = fall * Math.min(1, (vertex + 0.5) / segments / FALL_RAMP);
    direction.copy(normal).multiplyScalar(1 - bend).addScaledVector(down, bend);
    if (direction.lengthSq() < 1e-12) direction.copy(down);
    at.addScaledVector(direction.normalize(), step);
  }
  return strand;
};

/**
 * Strands grown on `growth.mesh`, in its own space: roots spread over the
 * surface in proportion to area, from a seeded generator, so the same seed
 * grows the same hair. `down` is the way gravity points, in the mesh's space.
 */
export const growStrands = (growth: HairGrowth, down: Vector3) => {
  const surface = readSurface(growth.mesh);
  const random = seededRandom(growth.seed ?? 1);
  const strands: Float32Array[] = [];
  const point = new Vector3();
  const normal = new Vector3();
  const limit = growth.count * ATTEMPTS_PER_STRAND;

  for (let attempt = 0; strands.length < growth.count && attempt < limit; attempt += 1) {
    samplePoint(surface, random, point, normal);
    const phase = random() * Math.PI * 2;
    if (growth.where && !growth.where(point, normal)) continue;
    strands.push(growStrand(point, normal, down, growth, phase));
  }

  if (strands.length < growth.count) {
    throw new Error(
      `[r3f-jolt] useHair: \`grow.where\` left room for ${strands.length} of ${growth.count} strands.`,
    );
  }
  return strands;
};

/**
 * Per vertex: the root and the vertex after it are held exactly, which is
 * what turns a strand with its root; the rest by `hold`, or not at all.
 */
export const holdDistances = (
  positions: Float32Array,
  starts: Uint32Array,
  hold: HoldDistance | undefined,
) => {
  const distances = new Float32Array(positions.length / 3).fill(FLT_MAX);
  for (let strand = 0; strand + 1 < starts.length; strand += 1) {
    const first = starts[strand];
    const last = starts[strand + 1] - 1;
    const along = new Float32Array(last - first + 1);
    for (let vertex = first + 1; vertex <= last; vertex += 1) {
      along[vertex - first] =
        along[vertex - first - 1] +
        Math.hypot(
          positions[vertex * 3] - positions[vertex * 3 - 3],
          positions[vertex * 3 + 1] - positions[vertex * 3 - 2],
          positions[vertex * 3 + 2] - positions[vertex * 3 - 1],
        );
    }
    const length = along[along.length - 1];
    for (let vertex = first; vertex <= last; vertex += 1) {
      if (vertex <= first + 1) distances[vertex] = 0;
      else if (typeof hold === "number") distances[vertex] = hold;
      else if (hold) distances[vertex] = hold(along[vertex - first], length);
    }
  }
  return distances;
};

/** Every vertex follows one joint whose bind transform was `bind`, around `origin`. */
export const oneJointWeights = (
  vertexCount: number,
  bind: Matrix4,
  origin: Vector3,
  maxDistance: Float32Array,
): SkinWeights => {
  const weightOf = new Float32Array(vertexCount * MAX_SKIN_WEIGHTS);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    weightOf[vertex * MAX_SKIN_WEIGHTS] = 1;
  }
  const inverseBind = bind
    .clone()
    .invert()
    .multiply(new Matrix4().makeTranslation(origin.x, origin.y, origin.z));

  return {
    jointOf: new Uint16Array(vertexCount * MAX_SKIN_WEIGHTS),
    weightOf,
    inverseBinds: new Float32Array(inverseBind.elements),
    maxDistance,
    backStopDistance: null,
    backStopRadius: null,
  };
};

const nearestVertex = (position: Attribute, x: number, y: number, z: number) => {
  let best = 0;
  let bestDistance = Infinity;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    const distance =
      (position.getX(vertex) - x) ** 2 +
      (position.getY(vertex) - y) ** 2 +
      (position.getZ(vertex) - z) ** 2;
    if (distance < bestDistance) {
      best = vertex;
      bestDistance = distance;
    }
  }
  return best;
};

/**
 * Each strand takes the skin weights of the scalp vertex nearest its root, so
 * it rides the skin as the scalp under it does. `rootSpace` holds the strands
 * in the scalp's own space, as modelled; the inverse binds are `bindSkin`'s.
 */
export const scalpWeights = (
  mesh: SkinnedMesh,
  rootSpace: Float32Array,
  starts: Uint32Array,
  origin: Vector3,
  maxDistance: Float32Array,
): SkinWeights & { joints: Bone[] } => {
  const { geometry, skeleton } = mesh;
  const position = geometry.getAttribute("position");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  if (!skinIndex || !skinWeight) {
    throw new Error("[r3f-jolt] useHair: a `scalp` needs skinIndex and skinWeight attributes.");
  }

  const vertexCount = rootSpace.length / 3;
  const bones = new Int32Array(vertexCount * MAX_SKIN_WEIGHTS).fill(-1);
  const weightOf = new Float32Array(vertexCount * MAX_SKIN_WEIGHTS);

  for (let strand = 0; strand + 1 < starts.length; strand += 1) {
    const root = starts[strand];
    const scalp = nearestVertex(
      position,
      rootSpace[root * 3],
      rootSpace[root * 3 + 1],
      rootSpace[root * 3 + 2],
    );
    let total = 0;
    for (let slot = 0; slot < MAX_SKIN_WEIGHTS; slot += 1) {
      total += Math.max(0, skinWeight.getComponent(scalp, slot));
    }
    if (!(total > 0)) {
      throw new Error(`[r3f-jolt] useHair: scalp vertex ${scalp} has no skin weight.`);
    }

    for (let vertex = root; vertex < starts[strand + 1]; vertex += 1) {
      // Jolt reads weights until the first zero, so the nonzero ones go first.
      let out = 0;
      for (let slot = 0; slot < MAX_SKIN_WEIGHTS; slot += 1) {
        const weight = skinWeight.getComponent(scalp, slot);
        if (weight <= 0) continue;
        bones[vertex * MAX_SKIN_WEIGHTS + out] = skinIndex.getComponent(scalp, slot);
        weightOf[vertex * MAX_SKIN_WEIGHTS + out] = weight / total;
        out += 1;
      }
    }
  }

  const used: number[] = [];
  for (const bone of bones) if (bone >= 0 && !used.includes(bone)) used.push(bone);
  const jointOf = new Uint16Array(bones.length);
  bones.forEach(function mapJoint(bone, slot) {
    jointOf[slot] = bone >= 0 ? used.indexOf(bone) : 0;
  });

  mesh.updateWorldMatrix(true, false);
  const toMesh = mesh.matrixWorld
    .clone()
    .invert()
    .multiply(new Matrix4().makeTranslation(origin.x, origin.y, origin.z));
  const inverseBinds = new Float32Array(used.length * 16);
  const inverseBind = new Matrix4();
  used.forEach(function bindJoint(bone, joint) {
    inverseBind
      .copy(skeleton.boneInverses[bone])
      .multiply(mesh.bindMatrix)
      .multiply(toMesh)
      .toArray(inverseBinds, joint * 16);
  });

  return {
    joints: used.map((bone) => skeleton.bones[bone]),
    jointOf,
    weightOf,
    inverseBinds,
    maxDistance,
    backStopDistance: null,
    backStopRadius: null,
  };
};
