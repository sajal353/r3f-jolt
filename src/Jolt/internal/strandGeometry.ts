import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Box3,
  Sphere,
  type InterleavedBufferAttribute,
  type Vector3,
} from "three";
import type { SegmentFrames } from "./rodFrames";

/**
 * A `"tube"`, a camera-facing `"ribbon"`, `"line"` segments, nothing
 * (`"none"`), or a geometry modelled along +Z to bend along each strand.
 */
export type StrandRender = "tube" | "ribbon" | "line" | "none" | BufferGeometry;

export interface StrandSet {
  /** xyz per vertex at rest; sets each point's distance along its strand. */
  rest: Readonly<Float32Array>;
  /** First vertex of each strand, then the total. */
  starts: Readonly<Uint32Array>;
}

export interface StrandGeometryOptions {
  /** Sides of a tube. Default 8. */
  sides?: number;
  /** Points drawn between each two vertices, on a curve through them. Default 0. */
  smoothing?: number;
}

export interface StrandPose {
  /** xyz per vertex, in the geometry's own space. */
  positions: Readonly<Float32Array>;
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

/** Where each strand's drawn points start, then the total. */
type Starts = Readonly<Uint32Array>;

/** A point's tangent `t`, material axis `x` and `y = t × x`, rewritten per point. */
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

const strandCount = (starts: Starts) => starts.length - 1;

/** Adds the unit vector from point `from` to point `to` to the tangent. */
const addDirection = (
  points: Readonly<Float32Array>,
  from: number,
  to: number,
  basis: Basis,
) => {
  const x = points[to * 3] - points[from * 3];
  const y = points[to * 3 + 1] - points[from * 3 + 1];
  const z = points[to * 3 + 2] - points[from * 3 + 2];
  const length = Math.hypot(x, y, z);
  if (length * length < EPSILON) return;
  basis.tx += x / length;
  basis.ty += y / length;
  basis.tz += z / length;
};

/** Along both segments at a point; along the one at a strand's end. */
const tangentAt = (
  points: Readonly<Float32Array>,
  point: number,
  first: number,
  last: number,
  basis: Basis,
) => {
  basis.tx = 0;
  basis.ty = 0;
  basis.tz = 0;
  if (point > first) addDirection(points, point - 1, point, basis);
  if (point < last) addDirection(points, point, point + 1, basis);

  let length = Math.hypot(basis.tx, basis.ty, basis.tz);
  // Folded straight back on itself: either segment will do.
  if (length * length < EPSILON && point < last) {
    addDirection(points, point, point + 1, basis);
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

/** Adds `weight` × the +X of the rotation at `at` to a vertex's axis. */
const addTurnedX = (
  rotations: Readonly<Float32Array>,
  at: number,
  weight: number,
  axes: Float32Array,
  vertex: number,
) => {
  const x = rotations[at];
  const y = rotations[at + 1];
  const z = rotations[at + 2];
  const w = rotations[at + 3];
  axes[vertex * 3] += weight * (1 - 2 * (y * y + z * z));
  axes[vertex * 3 + 1] += weight * 2 * (x * y + w * z);
  axes[vertex * 3 + 2] += weight * 2 * (x * z - w * y);
};

/** Adds one segment's material +X, blended between its two steps. */
const addSegmentAxis = (
  frames: SegmentFrames,
  segment: number,
  alpha: number,
  axes: Float32Array,
  vertex: number,
) => {
  addTurnedX(frames.previous, segment * 4, 1 - alpha, axes, vertex);
  addTurnedX(frames.current, segment * 4, alpha, axes, vertex);
};

/** Each strand drawn with `steps` points per segment and its last vertex. */
const drawnStarts = (starts: Starts, steps: number) => {
  const drawn = new Uint32Array(starts.length);
  for (let strand = 0; strand < strandCount(starts); strand += 1) {
    const segments = starts[strand + 1] - starts[strand] - 1;
    drawn[strand + 1] = drawn[strand] + segments * steps + 1;
  }
  return drawn;
};

/** Catmull-Rom weights of the four vertices around each step along a segment. */
const curveWeights = (steps: number) => {
  const weights = new Float32Array(steps * 4);
  for (let step = 0; step < steps; step += 1) {
    const t = step / steps;
    const t2 = t * t;
    const t3 = t2 * t;
    weights.set(
      [
        (-t3 + 2 * t2 - t) / 2,
        (3 * t3 - 5 * t2 + 2) / 2,
        (-3 * t3 + 4 * t2 + t) / 2,
        (t3 - t2) / 2,
      ],
      step * 4,
    );
  }
  return weights;
};

/** A vertex's coordinate, mirrored through a strand's end beyond it. */
const coordinate = (
  positions: Readonly<Float32Array>,
  vertex: number,
  first: number,
  last: number,
  axis: number,
) => {
  if (vertex < first) return 2 * positions[first * 3 + axis] - positions[(first + 1) * 3 + axis];
  if (vertex > last) return 2 * positions[last * 3 + axis] - positions[(last - 1) * 3 + axis];
  return positions[vertex * 3 + axis];
};

/** The curve through each strand's vertices, `steps` points per segment. */
const sampleCurve = (
  positions: Readonly<Float32Array>,
  starts: Starts,
  drawn: Starts,
  weights: Readonly<Float32Array>,
  out: Float32Array,
) => {
  const steps = weights.length / 4;
  for (let strand = 0; strand < strandCount(starts); strand += 1) {
    const first = starts[strand];
    const last = starts[strand + 1] - 1;
    let point = drawn[strand];
    for (let vertex = first; vertex < last; vertex += 1) {
      for (let step = 0; step < steps; step += 1) {
        const w = step * 4;
        for (let axis = 0; axis < 3; axis += 1) {
          out[point * 3 + axis] =
            weights[w] * coordinate(positions, vertex - 1, first, last, axis) +
            weights[w + 1] * positions[vertex * 3 + axis] +
            weights[w + 2] * positions[(vertex + 1) * 3 + axis] +
            weights[w + 3] * coordinate(positions, vertex + 2, first, last, axis);
        }
        point += 1;
      }
    }
    out[point * 3] = positions[last * 3];
    out[point * 3 + 1] = positions[last * 3 + 1];
    out[point * 3 + 2] = positions[last * 3 + 2];
  }
};

/** Distance along its strand, per point: a texture's v. */
const measureAlong = (points: Readonly<Float32Array>, starts: Starts) => {
  const along = new Float32Array(points.length / 3);
  for (let strand = 0; strand < strandCount(starts); strand += 1) {
    for (let point = starts[strand] + 1; point < starts[strand + 1]; point += 1) {
      along[point] =
        along[point - 1] +
        Math.hypot(
          points[point * 3] - points[point * 3 - 3],
          points[point * 3 + 1] - points[point * 3 - 2],
          points[point * 3 + 2] - points[point * 3 - 1],
        );
    }
  }
  return along;
};

const indexArray = (values: number, vertices: number) =>
  vertices > 0xffff ? new Uint32Array(values) : new Uint16Array(values);

/** Every pair of neighbouring points, strand by strand, never across two. */
const forEachSegment = (starts: Starts, visit: (point: number, segment: number) => void) => {
  let segment = 0;
  for (let strand = 0; strand < strandCount(starts); strand += 1) {
    for (let point = starts[strand]; point + 1 < starts[strand + 1]; point += 1) {
      visit(point, segment);
      segment += 1;
    }
  }
  return segment;
};

const segmentCount = (starts: Starts) => starts[starts.length - 1] - strandCount(starts);

const dynamicAttribute = (count: number) => {
  const attribute = new BufferAttribute(new Float32Array(count * 3), 3);
  attribute.setUsage(DynamicDrawUsage);
  return attribute;
};

const buildLine = (starts: Starts, geometry: BufferGeometry, points: number) => {
  const index = indexArray(segmentCount(starts) * 2, points);
  forEachSegment(starts, function joinSegment(point, segment) {
    index[segment * 2] = point;
    index[segment * 2 + 1] = point + 1;
  });
  geometry.setAttribute("position", dynamicAttribute(points));
  geometry.setIndex(new BufferAttribute(index, 1));
};

const buildTube = (
  starts: Starts,
  along: Readonly<Float32Array>,
  geometry: BufferGeometry,
  sides: number,
) => {
  const points = along.length;
  const ring = sides + 1;
  const uv = new Float32Array(points * ring * 2);
  for (let point = 0; point < points; point += 1) {
    for (let side = 0; side < ring; side += 1) {
      const at = (point * ring + side) * 2;
      uv[at] = side / sides;
      uv[at + 1] = along[point];
    }
  }

  const index = indexArray(segmentCount(starts) * sides * 6, points * ring);
  let at = 0;
  forEachSegment(starts, function wrapSegment(point) {
    for (let side = 0; side < sides; side += 1) {
      const a = point * ring + side;
      const b = a + ring;
      const c = b + 1;
      const d = a + 1;
      index.set([a, d, b, d, c, b], at);
      at += 6;
    }
  });

  geometry.setAttribute("position", dynamicAttribute(points * ring));
  geometry.setAttribute("normal", dynamicAttribute(points * ring));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
};

const buildRibbon = (starts: Starts, along: Readonly<Float32Array>, geometry: BufferGeometry) => {
  const points = along.length;
  const uv = new Float32Array(points * 4);
  for (let point = 0; point < points; point += 1) {
    uv.set([0, along[point], 1, along[point]], point * 4);
  }

  const index = indexArray(segmentCount(starts) * 6, points * 2);
  forEachSegment(starts, function stripSegment(point, segment) {
    const left = point * 2;
    index.set([left, left + 1, left + 2, left + 1, left + 3, left + 2], segment * 6);
  });

  geometry.setAttribute("position", dynamicAttribute(points * 2));
  geometry.setAttribute("normal", dynamicAttribute(points * 2));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
};

/** A model's attribute as plain floats, interleaved or not. */
const readAttribute = (attribute: BufferAttribute | InterleavedBufferAttribute) => {
  const { count, itemSize } = attribute;
  const values = new Float32Array(count * itemSize);
  for (let item = 0; item < count; item += 1) {
    for (let component = 0; component < itemSize; component += 1) {
      values[item * itemSize + component] = attribute.getComponent(item, component);
    }
  }
  return values;
};

interface Model {
  count: number;
  positions: Float32Array;
  normals: Float32Array;
}

/** Reads a model's positions and normals, working normals out if it has none. */
const readModel = (model: BufferGeometry): Model => {
  const position = model.getAttribute("position");
  let normal = model.getAttribute("normal");
  let lit: BufferGeometry | null = null;
  if (!normal) {
    lit = model.clone();
    lit.computeVertexNormals();
    normal = lit.getAttribute("normal");
  }
  const read = { count: position.count, positions: readAttribute(position), normals: readAttribute(normal) };
  lit?.dispose();
  return read;
};

/** A copy of the model per strand: its other attributes, index and groups. */
const buildModel = (
  model: BufferGeometry,
  strands: number,
  geometry: BufferGeometry,
) => {
  const count = model.getAttribute("position").count;
  for (const [name, attribute] of Object.entries(model.attributes)) {
    if (name === "position" || name === "normal") continue;
    const values = readAttribute(attribute);
    const copies = new Float32Array(values.length * strands);
    for (let strand = 0; strand < strands; strand += 1) copies.set(values, strand * values.length);
    geometry.setAttribute(name, new BufferAttribute(copies, attribute.itemSize, attribute.normalized));
  }

  const source = model.getIndex();
  const perStrand = source ? source.count : count;
  const index = indexArray(perStrand * strands, count * strands);
  for (let strand = 0; strand < strands; strand += 1) {
    for (let at = 0; at < perStrand; at += 1) {
      index[strand * perStrand + at] = (source ? source.getX(at) : at) + strand * count;
    }
  }
  for (let strand = 0; strand < strands; strand += 1) {
    for (const group of model.groups) {
      geometry.addGroup(group.start + strand * perStrand, group.count, group.materialIndex);
    }
  }

  geometry.setAttribute("position", dynamicAttribute(count * strands));
  geometry.setAttribute("normal", dynamicAttribute(count * strands));
  geometry.setIndex(new BufferAttribute(index, 1));
};

/**
 * Where each model vertex sits along its strand: the drawn point before it,
 * how far on to the next, and how far past an end it reaches.
 */
const placeModel = (model: Model, drawn: Starts, along: Readonly<Float32Array>) => {
  const total = model.count * strandCount(drawn);
  const point = new Uint32Array(total);
  const on = new Float32Array(total);
  const past = new Float32Array(total);

  for (let strand = 0; strand < strandCount(drawn); strand += 1) {
    const first = drawn[strand];
    const last = drawn[strand + 1] - 1;
    for (let vertex = 0; vertex < model.count; vertex += 1) {
      const at = strand * model.count + vertex;
      const z = model.positions[vertex * 3 + 2];
      if (z <= 0 || first === last) {
        point[at] = first;
        past[at] = z;
        continue;
      }
      if (z >= along[last]) {
        point[at] = last;
        past[at] = z - along[last];
        continue;
      }
      let before = first;
      while (along[before + 1] <= z) before += 1;
      point[at] = before;
      on[at] = (z - along[before]) / (along[before + 1] - along[before]);
    }
  }
  return { point, on, past };
};

/** Bounds of the drawn points, grown by the radius. */
const fitBounds = (geometry: BufferGeometry, points: Readonly<Float32Array>, radius: number) => {
  const box = geometry.boundingBox;
  const sphere = geometry.boundingSphere;
  if (!box || !sphere) return;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let at = 0; at < points.length; at += 3) {
    minX = Math.min(minX, points[at]);
    minY = Math.min(minY, points[at + 1]);
    minZ = Math.min(minZ, points[at + 2]);
    maxX = Math.max(maxX, points[at]);
    maxY = Math.max(maxY, points[at + 1]);
    maxZ = Math.max(maxZ, points[at + 2]);
  }
  box.min.set(minX - radius, minY - radius, minZ - radius);
  box.max.set(maxX + radius, maxY + radius, maxZ + radius);
  box.getCenter(sphere.center);
  sphere.radius = box.min.distanceTo(box.max) / 2;
};

const emptyGeometry = (): StrandGeometry => ({ geometry: new BufferGeometry(), write: () => {} });

/**
 * One geometry for every strand, so one draw call: a `"tube"` lit like any
 * mesh, a `"ribbon"` that turns to face `eye`, `"line"` segments or a model
 * bent along each strand, through the vertices or a curve through them. The
 * index is built once; positions and normals are rewritten in place.
 */
export const createStrandGeometry = (
  strands: StrandSet,
  render: StrandRender,
  { sides = 8, smoothing = 0 }: StrandGeometryOptions = {},
): StrandGeometry => {
  if (render === "none") return emptyGeometry();

  const { starts } = strands;
  const steps = smoothing + 1;
  const drawn = drawnStarts(starts, steps);
  const pointCount = drawn[drawn.length - 1];
  const weights = curveWeights(steps);

  // Without smoothing the drawn points are the vertices themselves.
  const curve = steps > 1 ? new Float32Array(pointCount * 3) : null;
  const pointsOf = (positions: Readonly<Float32Array>) => {
    if (!curve) return positions;
    sampleCurve(positions, starts, drawn, weights, curve);
    return curve;
  };

  const geometry = new BufferGeometry();
  geometry.boundingBox = new Box3();
  geometry.boundingSphere = new Sphere();

  const along = measureAlong(pointsOf(strands.rest), drawn);
  const model = render instanceof BufferGeometry ? readModel(render) : null;
  const placement = model ? placeModel(model, drawn, along) : null;
  if (render instanceof BufferGeometry) buildModel(render, strandCount(starts), geometry);
  else if (render === "line") buildLine(drawn, geometry, pointCount);
  else if (render === "tube") buildTube(drawn, along, geometry, sides);
  else buildRibbon(drawn, along, geometry);

  const position = geometry.getAttribute("position") as BufferAttribute;
  const normal = geometry.getAttribute("normal") as BufferAttribute | undefined;
  const out = position.array as Float32Array;
  const normals = normal ? (normal.array as Float32Array) : new Float32Array(0);

  const basis: Basis = { tx: 0, ty: 1, tz: 0, xx: 1, xy: 0, xz: 0, yx: 0, yy: 0, yz: 1 };
  const framed = render === "tube" || model !== null;
  const axes = new Float32Array(framed ? strands.rest.length : 0);
  const tangents = new Float32Array(framed ? pointCount * 3 : 0);
  const xAxes = new Float32Array(framed ? pointCount * 3 : 0);
  const yAxes = new Float32Array(framed ? pointCount * 3 : 0);
  const cosines = new Float32Array(sides + 1);
  const sines = new Float32Array(sides + 1);
  for (let side = 0; side <= sides; side += 1) {
    const angle = ((side % sides) / sides) * Math.PI * 2;
    cosines[side] = Math.cos(angle);
    sines[side] = Math.sin(angle);
  }

  /** Each vertex's material axis: the blended +X of the segments either side. */
  const writeVertexAxes = (frames: SegmentFrames, alpha: number) => {
    axes.fill(0);
    for (let strand = 0; strand < strandCount(starts); strand += 1) {
      const first = starts[strand];
      const last = starts[strand + 1] - 1;
      for (let vertex = first; vertex <= last; vertex += 1) {
        // A strand has one segment fewer than vertices, so a vertex's
        // segments are numbered `strand` behind it.
        if (vertex > first) addSegmentAxis(frames, vertex - 1 - strand, alpha, axes, vertex);
        if (vertex < last) addSegmentAxis(frames, vertex - strand, alpha, axes, vertex);
      }
    }
  };

  /** The material axis at a drawn point, a step `t` from `vertex` to the next. */
  const axisBetween = (vertex: number, t: number) => {
    const at = vertex * 3;
    const next = t > 0 ? at + 3 : at;
    basis.xx = axes[at] + (axes[next] - axes[at]) * t;
    basis.xy = axes[at + 1] + (axes[next + 1] - axes[at + 1]) * t;
    basis.xz = axes[at + 2] + (axes[next + 2] - axes[at + 2]) * t;
  };

  /** Tangent, material axis and the third axis at every drawn point. */
  const writeFrames = (points: Readonly<Float32Array>, pose: StrandPose) => {
    const { frames } = pose;
    if (frames) writeVertexAxes(frames, pose.alpha ?? 1);

    for (let strand = 0; strand < strandCount(starts); strand += 1) {
      const firstPoint = drawn[strand];
      const lastPoint = drawn[strand + 1] - 1;
      for (let point = firstPoint; point <= lastPoint; point += 1) {
        tangentAt(points, point, firstPoint, lastPoint, basis);
        if (frames) {
          const offset = point - firstPoint;
          const vertex = starts[strand] + Math.floor(offset / steps);
          axisBetween(vertex, (offset % steps) / steps);
        } else if (point === firstPoint) {
          pickAxis(basis);
        }
        squareUp(basis);

        const at = point * 3;
        tangents[at] = basis.tx;
        tangents[at + 1] = basis.ty;
        tangents[at + 2] = basis.tz;
        xAxes[at] = basis.xx;
        xAxes[at + 1] = basis.xy;
        xAxes[at + 2] = basis.xz;
        yAxes[at] = basis.yx;
        yAxes[at + 1] = basis.yy;
        yAxes[at + 2] = basis.yz;
      }
    }
  };

  const writeTube = (points: Readonly<Float32Array>, radius: number) => {
    for (let point = 0; point < pointCount; point += 1) {
      const p = point * 3;
      for (let side = 0; side <= sides; side += 1) {
        const nx = cosines[side] * xAxes[p] + sines[side] * yAxes[p];
        const ny = cosines[side] * xAxes[p + 1] + sines[side] * yAxes[p + 1];
        const nz = cosines[side] * xAxes[p + 2] + sines[side] * yAxes[p + 2];
        const at = (point * (sides + 1) + side) * 3;
        out[at] = points[p] + nx * radius;
        out[at + 1] = points[p + 1] + ny * radius;
        out[at + 2] = points[p + 2] + nz * radius;
        normals[at] = nx;
        normals[at + 1] = ny;
        normals[at + 2] = nz;
      }
    }
  };

  /** Each model vertex: x and y across the strand's frame, z along it. */
  const writeModel = (points: Readonly<Float32Array>, shape: Model, place: typeof placement) => {
    if (!place) return;
    const { point, on, past } = place;
    for (let vertex = 0; vertex < point.length; vertex += 1) {
      const a = point[vertex] * 3;
      const t = on[vertex];
      const b = t > 0 ? a + 3 : a;
      const m = (vertex % shape.count) * 3;
      const mx = shape.positions[m];
      const my = shape.positions[m + 1];
      const lx = shape.normals[m];
      const ly = shape.normals[m + 1];
      const lz = shape.normals[m + 2];
      const at = vertex * 3;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let axis = 0; axis < 3; axis += 1) {
        const along = tangents[a + axis] + (tangents[b + axis] - tangents[a + axis]) * t;
        const across = xAxes[a + axis] + (xAxes[b + axis] - xAxes[a + axis]) * t;
        const up = yAxes[a + axis] + (yAxes[b + axis] - yAxes[a + axis]) * t;
        const centre = points[a + axis] + (points[b + axis] - points[a + axis]) * t;
        out[at + axis] = centre + along * past[vertex] + across * mx + up * my;
        const turned = across * lx + up * ly + along * lz;
        if (axis === 0) nx = turned;
        else if (axis === 1) ny = turned;
        else nz = turned;
      }
      const length = Math.hypot(nx, ny, nz) || 1;
      normals[at] = nx / length;
      normals[at + 1] = ny / length;
      normals[at + 2] = nz / length;
    }
  };

  const writeRibbon = (points: Readonly<Float32Array>, pose: StrandPose) => {
    const { radius, eye } = pose;
    const ex = eye?.x ?? 0;
    const ey = eye?.y ?? 0;
    const ez = eye?.z ?? 1;

    for (let strand = 0; strand < strandCount(drawn); strand += 1) {
      const first = drawn[strand];
      const last = drawn[strand + 1] - 1;
      for (let point = first; point <= last; point += 1) {
        tangentAt(points, point, first, last, basis);
        const cx = points[point * 3];
        const cy = points[point * 3 + 1];
        const cz = points[point * 3 + 2];
        // Across the ribbon is square to the strand and to the view, held from
        // the point before when the strand points straight at the camera.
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
        } else if (point === first) {
          pickAxis(basis);
        }
        squareUp(basis);

        // Facing the eye: across × along.
        const nx = -basis.yx;
        const ny = -basis.yy;
        const nz = -basis.yz;
        const at = point * 6;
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
      const points = pointsOf(pose.positions);
      if (model) {
        writeFrames(points, pose);
        writeModel(points, model, placement);
        fitBounds(geometry, out, 0);
      } else if (render === "line") {
        out.set(points);
        fitBounds(geometry, points, 0);
      } else if (render === "tube") {
        writeFrames(points, pose);
        writeTube(points, pose.radius);
        fitBounds(geometry, points, pose.radius);
      } else {
        writeRibbon(points, pose);
        fitBounds(geometry, points, pose.radius);
      }

      position.needsUpdate = true;
      if (normal) normal.needsUpdate = true;
    },
  };
};
