import { describe, expect, it } from "vitest";
import { Box3, Vector3, type BufferAttribute, type BufferGeometry } from "three";
import {
  createStrandGeometry,
  type StrandRender,
  type StrandSet,
} from "@/Jolt/internal/strandGeometry";

const SIDES = 6;

const strandOf = (points: Vector3[], more: Vector3[][] = []): StrandSet => {
  const all = [points, ...more];
  const starts = new Uint32Array(all.length + 1);
  all.forEach(function countStrand(strand, index) {
    starts[index + 1] = starts[index] + strand.length;
  });
  return {
    rest: new Float32Array(all.flat().flatMap((point) => point.toArray())),
    starts,
  };
};

const poseOf = (strands: StrandSet, radius: number) => ({
  positions: strands.rest,
  bounds: new Box3().setFromArray(strands.rest),
  radius,
});

const attribute = (geometry: BufferGeometry, name: string) =>
  geometry.getAttribute(name) as BufferAttribute;

const vertexAt = (geometry: BufferGeometry, name: string, index: number) =>
  new Vector3().fromBufferAttribute(attribute(geometry, name), index);

const pointAt = (strands: StrandSet, vertex: number) =>
  new Vector3().fromArray(strands.rest, vertex * 3);

/** A ring's centre and its first side's direction from it. */
const ringAxis = (geometry: BufferGeometry, vertex: number) => {
  const centre = new Vector3();
  for (let side = 0; side < SIDES; side += 1) {
    centre.add(vertexAt(geometry, "position", vertex * (SIDES + 1) + side));
  }
  centre.divideScalar(SIDES);
  return vertexAt(geometry, "position", vertex * (SIDES + 1)).sub(centre).normalize();
};

const coil = () =>
  Array.from({ length: 40 }, (_, step) => {
    const turn = step * 0.5;
    return new Vector3(Math.cos(turn) * 0.3, -step * 0.05, Math.sin(turn) * 0.3);
  });

const straight = () => [new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(2, 0, 0)];

/** Every triangle's normal against the direction it should face. */
const facing = (geometry: BufferGeometry, outward: (centre: Vector3) => Vector3) => {
  const index = geometry.getIndex()!;
  const dots: number[] = [];
  for (let at = 0; at < index.count; at += 3) {
    const a = vertexAt(geometry, "position", index.getX(at));
    const b = vertexAt(geometry, "position", index.getX(at + 1));
    const c = vertexAt(geometry, "position", index.getX(at + 2));
    const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    const centre = a.clone().add(b).add(c).divideScalar(3);
    dots.push(normal.normalize().dot(outward(centre)));
  }
  return dots;
};

/** Counts typed arrays built while `run` runs. */
const countTypedArrays = (run: () => void) => {
  const kinds = ["Float32Array", "Uint16Array", "Uint32Array"] as const;
  const originals = kinds.map((kind) => globalThis[kind]);
  let built = 0;
  kinds.forEach(function countKind(kind, index) {
    const Original = originals[index] as unknown as new (...args: unknown[]) => object;
    globalThis[kind] = class extends Original {
      constructor(...args: unknown[]) {
        super(...args);
        built += 1;
      }
    } as never;
  });
  try {
    run();
  } finally {
    kinds.forEach(function restoreKind(kind, index) {
      globalThis[kind] = originals[index] as never;
    });
  }
  return built;
};

describe("strand geometry", () => {
  it("rings each vertex of a tube at the radius, square to the strand, faced out", () => {
    const strands = strandOf(straight());
    const frames = { previous: new Float32Array([0, 1, 0, 0, 1, 0]), current: new Float32Array([0, 1, 0, 0, 1, 0]) };
    const { geometry, write } = createStrandGeometry(strands, "tube", SIDES);
    write({ ...poseOf(strands, 0.1), frames, alpha: 1 });

    expect(attribute(geometry, "position").count).toBe(3 * (SIDES + 1));
    expect(geometry.getIndex()!.count).toBe(2 * SIDES * 6);
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const centre = pointAt(strands, vertex);
      for (let side = 0; side <= SIDES; side += 1) {
        const at = vertex * (SIDES + 1) + side;
        const offset = vertexAt(geometry, "position", at).sub(centre);
        const normal = vertexAt(geometry, "normal", at);
        expect(offset.length()).toBeCloseTo(0.1, 6);
        expect(normal.length()).toBeCloseTo(1, 6);
        expect(normal.x).toBeCloseTo(0, 6);
        expect(offset.clone().normalize().dot(normal)).toBeCloseTo(1, 6);
      }
      expect(ringAxis(geometry, vertex).y).toBeCloseTo(1, 6);
    }

    const away = (point: Vector3) => new Vector3(0, point.y, point.z).normalize();
    for (const dot of facing(geometry, away)) expect(dot).toBeGreaterThan(0.5);
  });

  it("turns a tube's rings by its frames, blended between the two steps", () => {
    const strands = strandOf(straight());
    const frames = {
      previous: new Float32Array([0, 1, 0, 0, 1, 0]),
      current: new Float32Array([0, 0, 1, 0, 0, 1]),
    };
    const { geometry, write } = createStrandGeometry(strands, "tube", SIDES);

    write({ ...poseOf(strands, 0.1), frames, alpha: 0.5 });
    const halfway = ringAxis(geometry, 1);
    expect(halfway.y).toBeCloseTo(Math.SQRT1_2, 5);
    expect(halfway.z).toBeCloseTo(Math.SQRT1_2, 5);

    write({ ...poseOf(strands, 0.1), frames, alpha: 1 });
    expect(ringAxis(geometry, 1).z).toBeCloseTo(1, 5);
  });

  it("carries a tube's rings down a coil without flipping when it has no frames", () => {
    const strands = strandOf(coil());
    const { geometry, write } = createStrandGeometry(strands, "tube", SIDES);
    write(poseOf(strands, 0.05));

    for (let vertex = 1; vertex < 40; vertex += 1) {
      expect(ringAxis(geometry, vertex).dot(ringAxis(geometry, vertex - 1))).toBeGreaterThan(0.5);
    }
  });

  it("spreads a ribbon radius × 2 across, square to the strand and the view, facing the eye", () => {
    const strands = strandOf(coil());
    const eye = new Vector3(0.5, 1, 4);
    const { geometry, write } = createStrandGeometry(strands, "ribbon");
    write({ ...poseOf(strands, 0.02), eye });

    for (let vertex = 1; vertex < 39; vertex += 1) {
      const left = vertexAt(geometry, "position", vertex * 2);
      const right = vertexAt(geometry, "position", vertex * 2 + 1);
      const centre = pointAt(strands, vertex);
      const along = pointAt(strands, vertex + 1).sub(pointAt(strands, vertex - 1)).normalize();
      const across = right.clone().sub(left);
      const view = eye.clone().sub(centre).normalize();

      expect(across.length()).toBeCloseTo(0.04, 6);
      expect(left.add(right).multiplyScalar(0.5).distanceTo(centre)).toBeLessThan(1e-6);
      expect(across.normalize().dot(view)).toBeCloseTo(0, 5);
      expect(Math.abs(across.dot(along))).toBeLessThan(0.05);
      expect(vertexAt(geometry, "normal", vertex * 2).dot(view)).toBeGreaterThan(0);
    }

  });

  it("winds a ribbon to face the eye wherever the strand runs across the view", () => {
    const arc = Array.from({ length: 20 }, (_, step) => {
      const angle = Math.PI * (step / 19);
      return new Vector3(Math.cos(angle), -Math.sin(angle) * 0.6, step * 0.02);
    });
    const strands = strandOf(arc);
    const eye = new Vector3(0.3, 0.5, 6);
    const { geometry, write } = createStrandGeometry(strands, "ribbon");
    write({ ...poseOf(strands, 0.05), eye });

    const toEye = (point: Vector3) => eye.clone().sub(point).normalize();
    for (const dot of facing(geometry, toEye)) expect(dot).toBeGreaterThan(0.5);
  });

  it("never joins two strands, whatever it draws", () => {
    const strands = strandOf(straight(), [[new Vector3(0, 1, 0), new Vector3(1, 1, 0)]]);
    const per = { line: 1, ribbon: 2, tube: SIDES + 1 } as const;

    for (const render of ["line", "ribbon", "tube"] as StrandRender[]) {
      const { geometry } = createStrandGeometry(strands, render, SIDES);
      const index = geometry.getIndex()!;
      for (let at = 0; at < index.count; at += 1) {
        const vertex = Math.floor(index.getX(at) / per[render]);
        const firstStrand = vertex < 3;
        const triangle = at - (at % (render === "line" ? 2 : 3));
        const corner = Math.floor(index.getX(triangle) / per[render]);
        expect(corner < 3).toBe(firstStrand);
      }
    }
  });

  it("sets v to metres along each strand at rest, and bounds that take in the radius", () => {
    const strands = strandOf(straight(), [[new Vector3(0, 1, 0), new Vector3(0, 1, 2)]]);
    const { geometry, write } = createStrandGeometry(strands, "tube", SIDES);
    write(poseOf(strands, 0.1));

    const uv = attribute(geometry, "uv");
    expect([0, 1, 2, 3, 4].map((vertex) => uv.getY(vertex * (SIDES + 1)))).toEqual([0, 1, 2, 0, 2]);
    expect(uv.getX(SIDES)).toBe(1);

    const position = attribute(geometry, "position");
    for (let at = 0; at < position.count; at += 1) {
      const point = vertexAt(geometry, "position", at);
      expect(geometry.boundingSphere!.distanceToPoint(point)).toBeLessThanOrEqual(1e-6);
    }
  });

  it("writes in place without building a typed array", () => {
    const strands = strandOf(coil());
    const frames = { previous: new Float32Array(39 * 3).fill(1), current: new Float32Array(39 * 3).fill(1) };
    const drawn = (["tube", "ribbon", "line"] as StrandRender[]).map((render) =>
      createStrandGeometry(strands, render, SIDES),
    );
    const pose = { ...poseOf(strands, 0.02), frames, alpha: 0.5, eye: new Vector3(0, 0, 5) };

    const built = countTypedArrays(function writeMany() {
      for (let frame = 0; frame < 200; frame += 1) {
        for (const { write } of drawn) write(pose);
      }
    });

    expect(built).toBe(0);
  });
});
