import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Box3,
  Sphere,
  type Vector3,
} from "three";
import type { SegmentFrames } from "./rodFrames";

export type StrandRender = "tube" | "ribbon" | "line";

export interface StrandSet {
  /** xyz per vertex at rest; sets each vertex's distance along its strand. */
  rest: Readonly<Float32Array>;
  /** First vertex of each strand, then the total. */
  starts: Readonly<Uint32Array>;
}

export interface StrandPose {
  /** xyz per vertex, in the geometry's own space. */
  positions: Readonly<Float32Array>;
  /** Of `positions`. */
  bounds: Readonly<Box3>;
  /** A tube's radius, or half a ribbon's width. */
  radius: number;
  /**
   * A tube's twist: each segment's material +X, blended by `alpha`. Left out,
   * each ring is carried on from the one before, which shows no twist.
   */
  frames?: SegmentFrames;
  alpha?: number;
  /** Where a ribbon faces, in the geometry's own space. */
  eye?: Readonly<Vector3>;
}

export interface StrandGeometry {
  geometry: BufferGeometry;
  /** Rewrites the geometry in place. Allocates nothing. */
  write: (pose: StrandPose) => void;
}

const EPSILON = 1e-12;

/** A vertex's tangent `t`, material axis `x` and `y = t × x`, rewritten per vertex. */
interface Basis {
  tx: number;
  ty: number;
  tz: number;
  xx: number;
  xy: number;
  xz: number;
  yx: number;
  yy: number;
  yz: number;
}

/** Adds the unit vector from vertex `from` to vertex `to` to the tangent. */
const addDirection = (
  positions: Readonly<Float32Array>,
  from: number,
  to: number,
  basis: Basis,
) => {
  const x = positions[to * 3] - positions[from * 3];
  const y = positions[to * 3 + 1] - positions[from * 3 + 1];
  const z = positions[to * 3 + 2] - positions[from * 3 + 2];
  const length = Math.hypot(x, y, z);
  if (length * length < EPSILON) return;
  basis.tx += x / length;
  basis.ty += y / length;
  basis.tz += z / length;
};

/** Along both segments at a vertex; along the one at a strand's end. */
const tangentAt = (
  positions: Readonly<Float32Array>,
  vertex: number,
  first: number,
  last: number,
  basis: Basis,
) => {
  basis.tx = 0;
  basis.ty = 0;
  basis.tz = 0;
  if (vertex > first) addDirection(positions, vertex - 1, vertex, basis);
  if (vertex < last) addDirection(positions, vertex, vertex + 1, basis);

  let length = Math.hypot(basis.tx, basis.ty, basis.tz);
  // Folded straight back on itself: either segment will do.
  if (length * length < EPSILON && vertex < last) {
    addDirection(positions, vertex, vertex + 1, basis);
    length = Math.hypot(basis.tx, basis.ty, basis.tz);
  }
  if (length * length < EPSILON) {
    basis.tx = 0;
    basis.ty = 1;
    basis.tz = 0;
    return;
  }
  basis.tx /= length;
  basis.ty /= length;
  basis.tz /= length;
};

/** Any axis square to the tangent, for when nothing gives one. */
const pickAxis = (basis: Basis) => {
  const { tx, ty, tz } = basis;
  if (Math.abs(tx) < 0.9) {
    basis.xx = 0;
    basis.xy = tz;
    basis.xz = -ty;
  } else {
    basis.xx = -tz;
    basis.xy = 0;
    basis.xz = tx;
  }
};

/** Turns `x` square to the tangent and unit, then sets `y = t × x`. */
const squareUp = (basis: Basis) => {
  const along = basis.xx * basis.tx + basis.xy * basis.ty + basis.xz * basis.tz;
  basis.xx -= along * basis.tx;
  basis.xy -= along * basis.ty;
  basis.xz -= along * basis.tz;

  let length = Math.hypot(basis.xx, basis.xy, basis.xz);
  if (length * length < EPSILON) {
    pickAxis(basis);
    length = Math.hypot(basis.xx, basis.xy, basis.xz);
  }
  basis.xx /= length;
  basis.xy /= length;
  basis.xz /= length;

  basis.yx = basis.ty * basis.xz - basis.tz * basis.xy;
  basis.yy = basis.tz * basis.xx - basis.tx * basis.xz;
  basis.yz = basis.tx * basis.xy - basis.ty * basis.xx;
};

/** Adds one segment's material +X, blended between its two steps. */
const addSegmentAxis = (
  frames: SegmentFrames,
  segment: number,
  alpha: number,
  basis: Basis,
) => {
  const at = segment * 3;
  const { previous, current } = frames;
  basis.xx += previous[at] + (current[at] - previous[at]) * alpha;
  basis.xy += previous[at + 1] + (current[at + 1] - previous[at + 1]) * alpha;
  basis.xz += previous[at + 2] + (current[at + 2] - previous[at + 2]) * alpha;
};

const strandCount = (strands: StrandSet) => strands.starts.length - 1;

/** Distance along its strand at rest, per vertex: a texture's v. */
const measureAlong = (strands: StrandSet) => {
  const { rest, starts } = strands;
  const along = new Float32Array(rest.length / 3);
  for (let strand = 0; strand < strandCount(strands); strand += 1) {
    for (let vertex = starts[strand] + 1; vertex < starts[strand + 1]; vertex += 1) {
      along[vertex] =
        along[vertex - 1] +
        Math.hypot(
          rest[vertex * 3] - rest[vertex * 3 - 3],
          rest[vertex * 3 + 1] - rest[vertex * 3 - 2],
          rest[vertex * 3 + 2] - rest[vertex * 3 - 1],
        );
    }
  }
  return along;
};

const indexArray = (values: number, vertices: number) =>
  vertices > 0xffff ? new Uint32Array(values) : new Uint16Array(values);

/** Each strand's segments, as pairs of vertex indices. */
const forEachSegment = (
  strands: StrandSet,
  visit: (vertex: number, segment: number) => void,
) => {
  let segment = 0;
  for (let strand = 0; strand < strandCount(strands); strand += 1) {
    for (let vertex = strands.starts[strand]; vertex + 1 < strands.starts[strand + 1]; vertex += 1) {
      visit(vertex, segment);
      segment += 1;
    }
  }
  return segment;
};

const dynamicAttribute = (count: number) => {
  const attribute = new BufferAttribute(new Float32Array(count * 3), 3);
  attribute.setUsage(DynamicDrawUsage);
  return attribute;
};

const buildLine = (strands: StrandSet, geometry: BufferGeometry, vertices: number) => {
  const segments = forEachSegment(strands, () => {});
  const index = indexArray(segments * 2, vertices);
  forEachSegment(strands, function joinSegment(vertex, segment) {
    index[segment * 2] = vertex;
    index[segment * 2 + 1] = vertex + 1;
  });
  geometry.setAttribute("position", dynamicAttribute(vertices));
  geometry.setIndex(new BufferAttribute(index, 1));
};

const buildTube = (
  strands: StrandSet,
  geometry: BufferGeometry,
  vertices: number,
  sides: number,
) => {
  const ring = sides + 1;
  const along = measureAlong(strands);
  const uv = new Float32Array(vertices * ring * 2);
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    for (let side = 0; side < ring; side += 1) {
      const at = (vertex * ring + side) * 2;
      uv[at] = side / sides;
      uv[at + 1] = along[vertex];
    }
  }

  const segments = forEachSegment(strands, () => {});
  const index = indexArray(segments * sides * 6, vertices * ring);
  let at = 0;
  forEachSegment(strands, function wrapSegment(vertex) {
    for (let side = 0; side < sides; side += 1) {
      const a = vertex * ring + side;
      const b = a + ring;
      const c = b + 1;
      const d = a + 1;
      index.set([a, d, b, d, c, b], at);
      at += 6;
    }
  });

  geometry.setAttribute("position", dynamicAttribute(vertices * ring));
  geometry.setAttribute("normal", dynamicAttribute(vertices * ring));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
};

const buildRibbon = (strands: StrandSet, geometry: BufferGeometry, vertices: number) => {
  const along = measureAlong(strands);
  const uv = new Float32Array(vertices * 4);
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    uv.set([0, along[vertex], 1, along[vertex]], vertex * 4);
  }

  const segments = forEachSegment(strands, () => {});
  const index = indexArray(segments * 6, vertices * 2);
  forEachSegment(strands, function stripSegment(vertex, segment) {
    const left = vertex * 2;
    index.set([left, left + 1, left + 2, left + 1, left + 3, left + 2], segment * 6);
  });

  geometry.setAttribute("position", dynamicAttribute(vertices * 2));
  geometry.setAttribute("normal", dynamicAttribute(vertices * 2));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
};

const fitBounds = (geometry: BufferGeometry, bounds: Readonly<Box3>, radius: number) => {
  const box = geometry.boundingBox;
  const sphere = geometry.boundingSphere;
  if (!box || !sphere) return;
  box.copy(bounds).expandByScalar(radius);
  box.getCenter(sphere.center);
  sphere.radius = box.min.distanceTo(box.max) / 2;
};

/**
 * One geometry for every strand, so one draw call: a `"tube"` lit like any
 * mesh, a `"ribbon"` that turns to face `eye`, or `"line"` segments. The index
 * is built once; positions and normals are rewritten in place.
 */
export const createStrandGeometry = (
  strands: StrandSet,
  render: StrandRender,
  sides = 8,
): StrandGeometry => {
  const vertices = strands.rest.length / 3;
  const geometry = new BufferGeometry();
  geometry.boundingBox = new Box3();
  geometry.boundingSphere = new Sphere();

  if (render === "line") buildLine(strands, geometry, vertices);
  else if (render === "tube") buildTube(strands, geometry, vertices, sides);
  else buildRibbon(strands, geometry, vertices);

  const position = geometry.getAttribute("position") as BufferAttribute;
  const normal = geometry.getAttribute("normal") as BufferAttribute | undefined;
  const out = position.array as Float32Array;
  const normals = normal ? (normal.array as Float32Array) : new Float32Array(0);

  const basis: Basis = { tx: 0, ty: 1, tz: 0, xx: 1, xy: 0, xz: 0, yx: 0, yy: 0, yz: 1 };
  const cosines = new Float32Array(sides + 1);
  const sines = new Float32Array(sides + 1);
  for (let side = 0; side <= sides; side += 1) {
    const angle = ((side % sides) / sides) * Math.PI * 2;
    cosines[side] = Math.cos(angle);
    sines[side] = Math.sin(angle);
  }

  const writeRing = (vertex: number, positions: Readonly<Float32Array>, radius: number) => {
    const cx = positions[vertex * 3];
    const cy = positions[vertex * 3 + 1];
    const cz = positions[vertex * 3 + 2];
    for (let side = 0; side <= sides; side += 1) {
      const nx = cosines[side] * basis.xx + sines[side] * basis.yx;
      const ny = cosines[side] * basis.xy + sines[side] * basis.yy;
      const nz = cosines[side] * basis.xz + sines[side] * basis.yz;
      const at = (vertex * (sides + 1) + side) * 3;
      out[at] = cx + nx * radius;
      out[at + 1] = cy + ny * radius;
      out[at + 2] = cz + nz * radius;
      normals[at] = nx;
      normals[at + 1] = ny;
      normals[at + 2] = nz;
    }
  };

  const writeTube = (pose: StrandPose) => {
    const { positions, frames, radius } = pose;
    const alpha = pose.alpha ?? 1;
    const { starts } = strands;

    for (let strand = 0; strand < strandCount(strands); strand += 1) {
      const first = starts[strand];
      const last = starts[strand + 1] - 1;
      for (let vertex = first; vertex <= last; vertex += 1) {
        tangentAt(positions, vertex, first, last, basis);
        if (frames) {
          basis.xx = 0;
          basis.xy = 0;
          basis.xz = 0;
          // A strand has one segment fewer than vertices, so a vertex's
          // segments are numbered `strand` behind it.
          if (vertex > first) addSegmentAxis(frames, vertex - 1 - strand, alpha, basis);
          if (vertex < last) addSegmentAxis(frames, vertex - strand, alpha, basis);
        } else if (vertex === first) {
          pickAxis(basis);
        }
        squareUp(basis);
        writeRing(vertex, positions, radius);
      }
    }
  };

  const writeRibbon = (pose: StrandPose) => {
    const { positions, radius, eye } = pose;
    const { starts } = strands;
    const ex = eye?.x ?? 0;
    const ey = eye?.y ?? 0;
    const ez = eye?.z ?? 1;

    for (let strand = 0; strand < strandCount(strands); strand += 1) {
      const first = starts[strand];
      const last = starts[strand + 1] - 1;
      for (let vertex = first; vertex <= last; vertex += 1) {
        tangentAt(positions, vertex, first, last, basis);
        const cx = positions[vertex * 3];
        const cy = positions[vertex * 3 + 1];
        const cz = positions[vertex * 3 + 2];
        // Across the ribbon is square to the strand and to the view, held from
        // the vertex before when the strand points straight at the camera.
        const vx = ex - cx;
        const vy = ey - cy;
        const vz = ez - cz;
        const sx = basis.ty * vz - basis.tz * vy;
        const sy = basis.tz * vx - basis.tx * vz;
        const sz = basis.tx * vy - basis.ty * vx;
        if (sx * sx + sy * sy + sz * sz > EPSILON) {
          basis.xx = sx;
          basis.xy = sy;
          basis.xz = sz;
        } else if (vertex === first) {
          pickAxis(basis);
        }
        squareUp(basis);

        // Facing the eye: across × along.
        const nx = -basis.yx;
        const ny = -basis.yy;
        const nz = -basis.yz;
        const at = vertex * 6;
        out[at] = cx - basis.xx * radius;
        out[at + 1] = cy - basis.xy * radius;
        out[at + 2] = cz - basis.xz * radius;
        out[at + 3] = cx + basis.xx * radius;
        out[at + 4] = cy + basis.xy * radius;
        out[at + 5] = cz + basis.xz * radius;
        normals[at] = nx;
        normals[at + 1] = ny;
        normals[at + 2] = nz;
        normals[at + 3] = nx;
        normals[at + 4] = ny;
        normals[at + 5] = nz;
      }
    }
  };

  return {
    geometry,
    write: (pose) => {
      if (render === "line") out.set(pose.positions);
      else if (render === "tube") writeTube(pose);
      else writeRibbon(pose);

      position.needsUpdate = true;
      if (normal) normal.needsUpdate = true;
      fitBounds(geometry, pose.bounds, render === "line" ? 0 : pose.radius);
    },
  };
};
