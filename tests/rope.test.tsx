import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import { BoxGeometry } from "three";
import { describe, expect, it } from "vitest";
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  EllipseCurve,
  Matrix4,
  Quaternion,
  Vector3,
  type Camera,
  type Curve,
  type Object3D,
} from "three";
import { useBox } from "@/Jolt/useBox";
import { useRope, type RopeApi, type UseRopeOptions } from "@/Jolt/useRope";
import { readRodRotation, strandFromCurve } from "@/Jolt/internal/rodBuild";
import {
  expectNoAsserts,
  getApi,
  loadDebugModule,
  Refused,
  renderPhysics,
  step,
  unmount,
  updatePhysics,
} from "./harness";

const held: { ropes: RopeApi[]; objects: Object3D[]; camera: Camera | null } = {
  ropes: [],
  objects: [],
  camera: null,
};

const Eye = () => {
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    held.camera = camera;
  }, [camera]);
  return null;
};

const Rope = ({ slot = 0, ...options }: UseRopeOptions & { slot?: number }) => {
  const [ref, api] = useRope(options);

  useEffect(() => {
    if (api) held.ropes[slot] = api;
    if (ref.current) held.objects[slot] = ref.current;
  }, [api, ref, slot]);

  return <lineSegments ref={ref} geometry={api?.geometry} />;
};

const Floor = ({ y = 0 }: { y?: number }) => {
  useBox({
    size: [20, 1, 20],
    position: [0, y - 0.5, 0],
    motionType: "static",
    stateId: 1,
  });
  return null;
};

const rope = (slot = 0) => {
  const found = held.ropes[slot];
  if (!found) throw new Error(`rope ${slot} was never created`);
  return found;
};

const vertices = (api: RopeApi) =>
  Array.from({ length: api.vertexCount }, (_, index) => api.getVertex(index));

/** The catenary through (±1, 2) with arc length `length`. */
const catenary = (length: number) => {
  let low = 0.05;
  let high = 100;
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const middle = (low + high) / 2;
    if (2 * middle * Math.sinh(1 / middle) > length) low = middle;
    else high = middle;
  }
  const a = (low + high) / 2;
  return (x: number) => 2 - (a * Math.cosh(1 / a) - a * Math.cosh(x / a));
};

/** A V of length 2.4 between (±1, 2), resampled into 24 segments. */
const hanging: UseRopeOptions = {
  points: [
    [-1, 2, 0],
    [0, 2 - Math.sqrt(0.44), 0],
    [1, 2, 0],
  ],
  segments: 24,
  pinned: "both",
};

const curl = (): Curve<Vector3> => {
  const arc = new EllipseCurve(0, 0, 0.3, 0.3, Math.PI, Math.PI / 4, true);
  return {
    getSpacedPoints: (divisions: number) =>
      arc
        .getSpacedPoints(divisions)
        .map((point) => new Vector3(point.x + 0.3, point.y + 2, 0)),
  } as Curve<Vector3>;
};

describe("useRope", () => {
  it("settles to the catenary between two pins", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <Rope
        {...hanging}
        bendCompliance={1e-3}
        iterations={10}
        linearDamping={0.5}
        lra="geodesic"
      />,
      { strict: true },
    );

    await step(renderer, 900);

    const api = rope();
    expect(api.restLength).toBeCloseTo(2.4, 3);
    const curve = catenary(api.restLength);
    for (const point of vertices(api)) {
      expect(Math.abs(point.y - curve(point.x))).toBeLessThan(0.01);
    }
    expect(api.length()).toBeLessThan(api.restLength * 1.005);
    expect(api.isSleeping()).toBe(true);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("swings about a pinned end, or holds its direction with clamp", async () => {
    held.ropes = [];
    const straight: UseRopeOptions = {
      points: [
        [0, 2, 0],
        [1, 2, 0],
      ],
      segments: 10,
      pinned: "start",
      bendCompliance: 1e-5,
      iterations: 10,
      linearDamping: 0.5,
    };
    const renderer = await renderPhysics(
      <>
        <Rope slot={0} {...straight} />
        <Rope slot={1} {...straight} position={[0, 0, 2]} clamp />
      </>,
      { strict: true },
    );

    await step(renderer, 600);

    const hinged = rope(0).getVertex(10);
    const clamped = rope(1).getVertex(10);
    expect(hinged.y).toBeLessThan(1.2);
    expect(clamped.y).toBeGreaterThan(1.9);
    expect(rope(0).getVertex(0).distanceTo(new Vector3(0, 2, 0))).toBeLessThan(1e-5);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("springs back to its curl with curl, and straightens without", async () => {
    held.ropes = [];
    const strand: UseRopeOptions = {
      curve: curl(),
      segments: 12,
      pinned: "start",
      clamp: true,
      bendCompliance: 1e-4,
      gravityFactor: 0,
      iterations: 10,
      linearDamping: 1,
    };
    const renderer = await renderPhysics(
      <>
        <Rope slot={0} {...strand} curl />
        <Rope slot={1} {...strand} position={[0, 0, 2]} />
      </>,
      { strict: true },
    );

    await step(renderer, 2);
    const rest = vertices(rope(0)).map((point) => point.clone());
    rope(0).applyImpulse([0, 0, 0.4]);
    await step(renderer, 600);

    vertices(rope(0)).forEach(function matchesRest(point, index) {
      expect(point.distanceTo(rest[index])).toBeLessThan(0.02);
    });

    const straightened = rope(1);
    const root = straightened.getVertex(0);
    const tip = straightened.getVertex(straightened.vertexCount - 1);
    expect(root.distanceTo(tip)).toBeGreaterThan(straightened.restLength * 0.98);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("frames each segment along it, continuous from one to the next", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <Rope {...hanging} iterations={10} />,
      { strict: true },
    );

    await step(renderer, 90);

    const api = rope();
    const points = vertices(api);
    const previous = new Quaternion();
    const frame = new Quaternion();
    const axis = new Vector3();
    const along = new Vector3();

    for (let segment = 0; segment < api.segmentCount; segment += 1) {
      api.getRotation(segment, frame);
      axis.set(0, 0, 1).applyQuaternion(frame);
      along.subVectors(points[segment + 1], points[segment]).normalize();
      expect(axis.dot(along)).toBeGreaterThan(0.99);
      if (segment > 0) expect(Math.abs(previous.dot(frame))).toBeGreaterThan(0.9);
      previous.copy(frame);
    }

    expectNoAsserts();
    await unmount(renderer);
  });

  it("rests on the floor at its radius", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <>
        <Floor />
        <Rope
          points={[
            [-1, 0.5, 0],
            [1, 0.5, 0],
          ]}
          segments={20}
          radius={0.03}
        />
      </>,
      { strict: true },
    );

    await step(renderer, 240);

    for (const point of vertices(rope())) {
      expect(point.y).toBeGreaterThan(0.02);
      expect(point.y).toBeLessThan(0.04);
    }

    expectNoAsserts();
    await unmount(renderer);
  });

  it("is blown downwind, and only with air drag", async () => {
    held.ropes = [];
    const vertical: UseRopeOptions = {
      points: [
        [0, 2, 0],
        [0, 1, 0],
      ],
      segments: 10,
      pinned: "start",
      gravityFactor: 0,
      wind: [6, 0, 0],
      radius: 0.05,
    };
    const renderer = await renderPhysics(
      <>
        <Rope slot={0} {...vertical} />
        <Rope slot={1} {...vertical} position={[0, 0, 2]} airDrag={0} />
      </>,
      { strict: true },
    );

    await step(renderer, 120);

    expect(rope(0).getVertex(10).x).toBeGreaterThan(0.2);
    expect(rope(1).getVertex(10).x).toBeCloseTo(0, 6);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("cannot stretch past its length with tethers", async () => {
    held.ropes = [];
    const vertical: UseRopeOptions = {
      points: [
        [0, 3, 0],
        [0, 2, 0],
      ],
      segments: 10,
      pinned: "start",
    };
    const renderer = await renderPhysics(
      <>
        <Rope slot={0} {...vertical} lra="geodesic" />
        <Rope slot={1} {...vertical} position={[0, 0, 2]} />
      </>,
      { strict: true },
    );

    let tethered = 0;
    let loose = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      rope(0).setVertexVelocity(10, [0, -40, 0]);
      rope(1).setVertexVelocity(10, [0, -40, 0]);
      await step(renderer);
      tethered = Math.max(tethered, rope(0).getVertex(0).distanceTo(rope(0).getVertex(10)));
      loose = Math.max(loose, rope(1).getVertex(0).distanceTo(rope(1).getVertex(10)));
    }

    expect(tethered).toBeLessThan(1.001);
    expect(loose).toBeGreaterThan(tethered);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("restores to the same bytes, segment frames included", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <>
        <Floor />
        <Rope {...hanging} pinned="start" stateId={2} />
      </>,
      { strict: true },
    );

    await step(renderer, 20);
    const api = getApi();
    const start = api.saveState();
    const own = rope().saveState();
    const ownVertices = vertices(rope()).map((point) => point.toArray());
    await step(renderer, 40);
    const first = api.saveState();
    const frame = rope().getRotation(5).clone();

    api.restoreState(start);
    await step(renderer, 40);
    expect(api.saveState()).toEqual(first);
    expect(rope().getRotation(5).equals(frame)).toBe(true);

    rope().restoreState(own);
    expect(vertices(rope()).map((point) => point.toArray())).toEqual(ownVertices);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("refuses a stateId another rope holds, and a rope with no shape", async () => {
    held.ropes = [];
    const errors: unknown[] = [];
    const record = (error: unknown) => errors.push(error);
    const renderer = await renderPhysics(
      <>
        <Rope slot={0} {...hanging} stateId={3} />
        <Refused onError={record}>
          <Rope slot={1} {...hanging} stateId={3} />
        </Refused>
        <Refused onError={record}>
          <Rope slot={2} />
        </Refused>
      </>,
    );

    expect(String(errors[0])).toMatch(/stateId 3 is taken by useRope/);
    expect(String(errors[1])).toMatch(/useRope: needs `points` or `curve`/);

    await updatePhysics(
      renderer,
      <Refused onError={record}>
        <Rope slot={3} {...hanging} radialSegments={2} />
      </Refused>,
    );
    expect(String(errors[2])).toMatch(/`radialSegments` must be a whole number of 3 or more, received 2/);

    await updatePhysics(
      renderer,
      <Refused key="smoothing" onError={record}>
        <Rope slot={4} {...hanging} smoothing={1.5} />
      </Refused>,
    );
    expect(String(errors[3])).toMatch(/`smoothing` must be a whole number of 0 or more, received 1.5/);

    await updatePhysics(
      renderer,
      <Refused key="model" onError={record}>
        <Rope slot={5} {...hanging} render={new BufferGeometry()} />
      </Refused>,
    );
    expect(String(errors[4])).toMatch(/a `render` geometry needs a `position` attribute/);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("reads segment frames off the heap exactly as Jolt's getters do", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(<Rope {...hanging} />);

    await step(renderer, 30);

    const api = rope();
    const jolt = getApi().Jolt;
    const motion = jolt.castObject(
      api.body.GetMotionProperties(),
      jolt.SoftBodyMotionProperties,
    );
    const read = new Quaternion();
    for (let rod = 0; rod < api.segmentCount; rod += 1) {
      const quat = motion.GetRodRotation(rod);
      const expected = [quat.GetX(), quat.GetY(), quat.GetZ(), quat.GetW()];
      readRodRotation(jolt, motion, rod, read);
      expect(read.toArray()).toEqual(expected);
    }

    expectNoAsserts();
    await unmount(renderer);
  });
});

const SIDES = 6;

const attribute = (geometry: BufferGeometry, name: string) =>
  geometry.getAttribute(name) as BufferAttribute;

const corner = (geometry: BufferGeometry, index: number) =>
  new Vector3().fromBufferAttribute(attribute(geometry, "position"), index);

/** A tube ring's centre, and its first side's direction from it. */
const ring = (geometry: BufferGeometry, vertex: number) => {
  const centre = new Vector3();
  for (let side = 0; side < SIDES; side += 1) {
    centre.add(corner(geometry, vertex * (SIDES + 1) + side));
  }
  centre.divideScalar(SIDES);
  const first = corner(geometry, vertex * (SIDES + 1));
  return { centre, radius: first.distanceTo(centre), axis: first.sub(centre).normalize() };
};

const coiled = (): UseRopeOptions => {
  const points: Vector3[] = [new Vector3(0, 2.3, 0)];
  for (let step = 0; step <= 36; step += 1) {
    const turn = (step / 36) * Math.PI * 6;
    points.push(new Vector3(Math.cos(turn) * 0.1 - 0.1, 2 - step * 0.03, Math.sin(turn) * 0.1));
  }
  return {
    curve: new CatmullRomCurve3(points),
    segments: 40,
    pinned: "start",
    clamp: true,
    bendCompliance: 1e-4,
    iterations: 10,
  };
};

const versionOf = (api: RopeApi) => attribute(api.geometry, "position").version;

/** Counts typed arrays built while `run` runs. */
const countTypedArrays = async (run: () => Promise<void>) => {
  const kinds = ["Float32Array", "Float64Array", "Uint8Array", "Uint16Array", "Uint32Array"] as const;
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
    await run();
  } finally {
    kinds.forEach(function restoreKind(kind, index) {
      globalThis[kind] = originals[index] as never;
    });
  }
  return built;
};

describe("useRope drawing", () => {
  it("rings its tube at the radius, turned by each segment's frame", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      // Pinned at both ends, so `Optimize` reorders the rods.
      <Rope {...coiled()} pinned="both" curl radialSegments={SIDES} radius={0.03} />,
      { strict: true, interpolate: false },
    );

    await step(renderer, 45);

    const api = rope();
    const at = api.body.GetPosition();
    const origin = new Vector3(at.GetX(), at.GetY(), at.GetZ());
    const points = vertices(api);
    const frame = new Quaternion();
    const last = api.vertexCount - 1;

    // A ring takes the +X of the segments either side, square to the strand.
    const expectedAxis = (vertex: number) => {
      const tangent = new Vector3();
      const material = new Vector3();
      for (const segment of [vertex - 1, vertex]) {
        if (segment < 0 || segment > last - 1) continue;
        tangent.add(points[segment + 1].clone().sub(points[segment]).normalize());
        api.getRotation(segment, frame);
        material.add(new Vector3(1, 0, 0).applyQuaternion(frame));
      }
      tangent.normalize();
      return material.addScaledVector(tangent, -material.dot(tangent)).normalize();
    };

    for (let vertex = 0; vertex <= last; vertex += 1) {
      const { centre, radius, axis } = ring(api.geometry, vertex);
      expect(centre.distanceTo(points[vertex].clone().sub(origin))).toBeLessThan(1e-5);
      expect(radius).toBeCloseTo(0.03, 5);
      expect(axis.dot(expectedAxis(vertex))).toBeGreaterThan(0.9999);
    }

    expectNoAsserts();
    await unmount(renderer);
  });

  it("never flips a ring while a coil straightens", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <Rope {...coiled()} radialSegments={SIDES} />,
      { strict: true },
    );

    let worst = 1;
    for (let frame = 0; frame < 240; frame += 1) {
      await step(renderer);
      const { geometry, vertexCount } = rope();
      for (let vertex = 1; vertex < vertexCount; vertex += 1) {
        worst = Math.min(worst, ring(geometry, vertex).axis.dot(ring(geometry, vertex - 1).axis));
      }
    }
    expect(worst).toBeGreaterThan(0);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("turns its ribbon to the camera, and rewrites it asleep only when the camera moves", async () => {
    held.ropes = [];
    const scene = (
      <>
        <Eye />
        <Floor />
        <Rope
          points={[
            [-1, 0.5, 0],
            [1, 0.5, 0.5],
          ]}
          segments={12}
          render="ribbon"
          radius={0.03}
        />
      </>
    );
    const renderer = await renderPhysics(scene, { strict: true, interpolate: false });

    await step(renderer, 300);
    const api = rope();
    expect(api.isSleeping()).toBe(true);

    const facesCamera = () => {
      const at = api.body.GetPosition();
      const eye = held.camera!.position.clone().sub(new Vector3(at.GetX(), at.GetY(), at.GetZ()));
      for (let vertex = 0; vertex < api.vertexCount; vertex += 1) {
        const left = corner(api.geometry, vertex * 2);
        const right = corner(api.geometry, vertex * 2 + 1);
        const centre = left.clone().add(right).multiplyScalar(0.5);
        const across = right.sub(left);
        expect(across.length()).toBeCloseTo(0.06, 5);
        expect(across.normalize().dot(eye.clone().sub(centre).normalize())).toBeCloseTo(0, 4);
      }
    };
    facesCamera();

    const before = versionOf(api);
    await step(renderer, 20);
    expect(versionOf(api)).toBe(before);

    held.camera!.position.set(3, 4, 2);
    held.camera!.updateMatrixWorld();
    await step(renderer);
    expect(versionOf(api)).toBe(before + 1);
    facesCamera();

    expectNoAsserts();
    await unmount(renderer);
  });

  it("uploads nothing while its tube sleeps, until it wakes, as a new radius wakes it", async () => {
    held.ropes = [];
    const tube = (radius: number) => (
      <>
        <Floor />
        <Rope
          points={[
            [-1, 0.5, 0],
            [1, 0.5, 0],
          ]}
          segments={12}
          radius={radius}
          radialSegments={SIDES}
        />
      </>
    );
    const renderer = await renderPhysics(tube(0.03), { strict: true, interpolate: false });

    await step(renderer, 300);
    const api = rope();
    expect(api.isSleeping()).toBe(true);
    const before = versionOf(api);
    await step(renderer, 20);
    expect(versionOf(api)).toBe(before);

    await updatePhysics(renderer, tube(0.05), { strict: true, interpolate: false });
    await step(renderer);
    expect(versionOf(api)).toBe(before + 1);
    expect(ring(api.geometry, 3).radius).toBeCloseTo(0.05, 5);

    api.applyImpulse([0, 3, 0]);
    await step(renderer, 2);
    expect(versionOf(api)).toBe(before + 3);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("draws at renderRadius while it collides at radius, redrawn asleep when that changes", async () => {
    held.ropes = [];
    const thick = (renderRadius: number) => (
      <>
        <Floor />
        <Rope
          points={[
            [-1, 0.5, 0],
            [1, 0.5, 0],
          ]}
          segments={12}
          radius={0.03}
          renderRadius={renderRadius}
          radialSegments={SIDES}
        />
      </>
    );
    const renderer = await renderPhysics(thick(0.08), { strict: true, interpolate: false });

    await step(renderer, 300);
    const api = rope();
    expect(api.isSleeping()).toBe(true);
    for (const point of vertices(api)) expect(point.y).toBeLessThan(0.04);
    expect(ring(api.geometry, 4).radius).toBeCloseTo(0.08, 5);

    const before = versionOf(api);
    await updatePhysics(renderer, thick(0.1), { strict: true, interpolate: false });
    await step(renderer);
    expect(versionOf(api)).toBe(before + 1);
    expect(api.isSleeping()).toBe(true);
    expect(ring(api.geometry, 4).radius).toBeCloseTo(0.1, 5);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("smooths between its vertices, passing through each", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <Rope {...hanging} pinned="start" smoothing={2} radialSegments={SIDES} />,
      { strict: true, interpolate: false },
    );

    await step(renderer, 30);
    const api = rope();
    const at = api.body.GetPosition();
    const origin = new Vector3(at.GetX(), at.GetY(), at.GetZ());
    const drawnPoints = (api.vertexCount - 1) * 3 + 1;
    expect(attribute(api.geometry, "position").count).toBe(drawnPoints * (SIDES + 1));
    vertices(api).forEach(function passesThrough(point, vertex) {
      expect(ring(api.geometry, vertex * 3).centre.distanceTo(point.sub(origin))).toBeLessThan(1e-5);
    });

    expectNoAsserts();
    await unmount(renderer);
  });

  it("bends a model along the rope exactly where a tube would ring it", async () => {
    held.ropes = [];
    const options = { ...coiled(), pinned: "both" as const, curl: true, radius: 0.03 };
    const rest = strandFromCurve(options.curve!, options.segments!);
    const points: number[] = [];
    let along = 0;
    for (let vertex = 0; vertex <= options.segments!; vertex += 1) {
      if (vertex > 0) {
        along += Math.hypot(
          rest[vertex * 3] - rest[vertex * 3 - 3],
          rest[vertex * 3 + 1] - rest[vertex * 3 - 2],
          rest[vertex * 3 + 2] - rest[vertex * 3 - 1],
        );
      }
      for (let side = 0; side <= SIDES; side += 1) {
        const angle = ((side % SIDES) / SIDES) * Math.PI * 2;
        points.push(Math.cos(angle) * 0.03, Math.sin(angle) * 0.03, along);
      }
    }
    const model = new BufferGeometry();
    model.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));

    const renderer = await renderPhysics(
      <>
        <Rope slot={0} {...options} radialSegments={SIDES} />
        <Rope slot={1} {...options} render={model} />
      </>,
      { strict: true },
    );

    await step(renderer, 45);
    const tube = attribute(rope(0).geometry, "position");
    const bent = attribute(rope(1).geometry, "position");
    expect(bent.count).toBe(tube.count);
    for (let at = 0; at < tube.count; at += 1) {
      expect(corner(rope(1).geometry, at).distanceTo(corner(rope(0).geometry, at))).toBeLessThan(1e-5);
    }

    expectNoAsserts();
    await unmount(renderer);
  });

  it("places each segment's matrix at its middle, turned by its frame", async () => {
    held.ropes = [];
    const renderer = await renderPhysics(
      <Rope {...coiled()} render="none" />,
      { strict: true, interpolate: false },
    );

    await step(renderer, 30);
    const api = rope();
    expect(api.geometry.getAttribute("position")).toBeUndefined();

    const matrix = new Matrix4();
    const position = new Vector3();
    const turn = new Quaternion();
    const scale = new Vector3();
    const frame = new Quaternion();
    const points = vertices(api);
    for (let segment = 0; segment < api.segmentCount; segment += 1) {
      api.getSegmentMatrix(segment, matrix).decompose(position, turn, scale);
      const middle = points[segment].clone().add(points[segment + 1]).multiplyScalar(0.5);
      expect(position.distanceTo(middle)).toBeLessThan(1e-5);
      expect(Math.abs(turn.dot(api.getRotation(segment, frame)))).toBeCloseTo(1, 5);
      expect(scale.distanceTo(new Vector3(1, 1, 1))).toBeLessThan(1e-5);
    }

    expectNoAsserts();
    await unmount(renderer);
  });

  it("blends segment matrices between steps exactly as it draws", async () => {
    held.ropes = [];
    held.objects = [];
    const renderer = await renderPhysics(<Rope {...coiled()} render="line" />, { strict: true });

    const matrix = new Matrix4();
    const position = new Vector3();
    const turn = new Quaternion();
    const scale = new Vector3();
    const watched = [0, 9, 20, 39];
    const earlier = watched.map(() => new Quaternion());
    const later = watched.map(() => new Quaternion());
    const expected = new Quaternion();
    let lastStep = -1;
    let blended = 0;

    for (let frameNumber = 0; frameNumber < 40; frameNumber += 1) {
      await step(renderer, 1, 1 / 90);
      const api = rope();
      const { timing } = getApi();
      // Each step's rotations, so the blend between the last two can be checked.
      if (timing.stepCount !== lastStep) {
        lastStep = timing.stepCount;
        watched.forEach(function recordStep(segment, index) {
          earlier[index].copy(later[index]);
          api.getRotation(segment, later[index]);
        });
      }
      if (frameNumber < 3) continue;

      const origin = held.objects[0].position;
      watched.forEach(function matchesDrawing(segment, index) {
        api.getSegmentMatrix(segment, matrix).decompose(position, turn, scale);
        const middle = corner(api.geometry, segment)
          .add(corner(api.geometry, segment + 1))
          .multiplyScalar(0.5)
          .add(origin);
        expect(position.distanceTo(middle)).toBeLessThan(1e-5);
        expected.copy(earlier[index]).slerp(later[index], timing.alpha);
        expect(Math.abs(turn.dot(expected))).toBeGreaterThan(0.99999);
      });
      if (timing.alpha > 0.1 && timing.alpha < 0.9) blended += 1;
    }
    expect(blended).toBeGreaterThan(5);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("draws every frame without building typed arrays or growing the heap", async () => {
    held.ropes = [];
    const swinging: UseRopeOptions = {
      points: [
        [0, 2, 0],
        [1.5, 2, 0],
      ],
      segments: 24,
      pinned: "start",
    };
    const renderer = await renderPhysics(
      <>
        <Eye />
        <Rope slot={0} {...swinging} debug />
        <Rope slot={1} {...swinging} position={[0, 0, 1]} render="ribbon" smoothing={2} />
        <Rope slot={2} {...swinging} position={[0, 0, 2]} render="line" />
        <Rope slot={3} {...swinging} position={[0, 0, 3]} render="none" />
        <Rope
          slot={4}
          {...swinging}
          position={[0, 0, 4]}
          render={new BoxGeometry(0.04, 0.04, 1.5, 1, 1, 30).translate(0, 0, 0.75)}
          smoothing={1}
        />
      </>,
    );
    const matrix = new Matrix4();
    const module = await loadDebugModule();

    await step(renderer, 20);
    const free = module.JoltInterface.prototype.sGetFreeMemory();
    const built = await countTypedArrays(async function drawFrames() {
      for (let frame = 0; frame < 300; frame += 1) {
        held.camera!.position.x = Math.sin(frame / 20) * 4;
        await step(renderer);
        for (let segment = 0; segment < 24; segment += 1) held.ropes[3].getSegmentMatrix(segment, matrix);
      }
    });

    expect(built).toBe(0);
    expect(module.JoltInterface.prototype.sGetFreeMemory()).toBe(free);
    expect(held.ropes.every((api) => !api.isSleeping())).toBe(true);

    expectNoAsserts();
    await unmount(renderer);
  });
});
