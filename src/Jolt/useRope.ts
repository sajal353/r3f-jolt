import { useEffect, useRef, useState, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BufferGeometry,
  LineSegments,
  Matrix4,
  Quaternion,
  Vector3,
  type Camera,
  type Curve,
  type Object3D,
} from "three";
import { useJolt } from "./useJolt";
import {
  createRodSettings,
  packStrands,
  readRodRotation,
  strandFromCurve,
  strandFromPoints,
  type RodStrands,
  type RodTopology,
} from "./internal/rodBuild";
import { dragSegments } from "./internal/rodAir";
import { blendSegmentRotation, createRodFrames } from "./internal/rodFrames";
import {
  createStrandGeometry,
  type StrandGeometry,
  type StrandPose,
  type StrandRender,
  type StrandSet,
} from "./internal/strandGeometry";
import {
  addAirPass,
  createSoftBodyBaseApi,
  createSoftBodyHandle,
  requireRoomForBody,
  useAir,
  useLiveSoftBodyOptions,
  type SoftBodyBaseApi,
  type SoftBodyBodyOptions,
  type SoftBodyHandle,
} from "./internal/softBodyLifecycle";
import type { LRAType } from "./internal/softBodyBuild";
import {
  createDebugView,
  useDebugFlag,
  useDebugView,
  type DebugView,
} from "./internal/debugView";
import {
  createDebugLineMaterial,
  disposeDebugMaterial,
  DEBUG_RENDER_ORDER,
} from "./internal/debugMaterial";
import { useWaterBody } from "./internal/useBody";
import type { Vec3Tuple } from "./types";

export type RopePin = "start" | "end" | "both" | readonly number[];

export interface UseRopeOptions extends Omit<SoftBodyBodyOptions, "vertexRadius"> {
  /** The rope's shape at rest, relative to `position`. */
  points?: readonly Vec3Tuple[];
  /** In place of `points`; sampled at `segments` equal lengths. */
  curve?: Curve<Vector3>;
  /**
   * Resamples `points` into this many equal segments; with `curve`, default
   * 16. Left out, each point is a vertex.
   */
  segments?: number;
  /** Collision thickness: vertices keep this far off what they touch. Live. */
  radius?: number;
  /** 0 is inextensible. Stretch and shear share it: Jolt has one per segment. */
  stretchCompliance?: number;
  /**
   * How easily the rope bends and twists, one value for both, as in Jolt.
   * Lower is stiffer: about `1e-2` hangs like rope, `1e-5` holds like cable.
   */
  bendCompliance?: number;
  /** Vertex indices, or an end of every strand. Pinned vertices never move. */
  pinned?: RopePin;
  /**
   * A pinned end keeps the direction it was built with, as a cable held in
   * a fitting does. Off, it swings freely about the pin.
   */
  clamp?: boolean;
  /**
   * The authored shape is the rest shape, so a curled strand springs back to
   * its curl. Off, the rest shape is straight.
   */
  curl?: boolean;
  /** Spread over the free vertices. Default 1 per vertex. */
  mass?: number;
  /**
   * Tethers each free vertex to the nearest pin on either side, so the rope
   * cannot stretch past its length however hard it is pulled: `"geodesic"`
   * measures along the rope, `"euclidean"` straight across.
   */
  lra?: LRAType;
  lraMaxDistanceMultiplier?: number;
  /**
   * What `api.geometry` is: a `"tube"` of `radius` that twists with the rope,
   * a `"ribbon"` `radius` × 2 wide that turns to face the camera, `"line"`
   * segments, or nothing (`"none"`, for meshes placed by `getSegmentMatrix`).
   * Or your own geometry modelled along +Z, z in metres along the rope at
   * rest, which is bent along the rope and twists with it. Default `"tube"`.
   */
  render?: StrandRender;
  /** Sides of the tube. Default 8. */
  radialSegments?: number;
  /**
   * Points drawn between each two vertices, on a smooth curve through them,
   * so a rope of few segments draws without kinks. Default 0.
   */
  smoothing?: number;
  /** Draws the tube or ribbon at this radius in place of `radius`, which still collides. Live. */
  renderRadius?: number;
}

export interface RopeApi extends SoftBodyBaseApi {
  /**
   * The rope as drawn, interpolated, rewritten in place each frame it moves
   * and left alone while it sleeps. A tube or ribbon has normals and a `uv`
   * whose v is metres along the rope at rest; a tube's u runs round it.
   */
  geometry: BufferGeometry;
  debugMesh: LineSegments | null;
  segmentCount: number;
  restLength: number;
  /** Along the rope, as of the last step. */
  length: () => number;
  /**
   * The material frame of a segment, as of the last step: its local +Z runs
   * along the segment, and +X turns with the rope's twist.
   */
  getRotation: (segment: number, target?: Quaternion) => Quaternion;
  /**
   * A segment's world transform as drawn this frame: at its middle, turned by
   * its frame, interpolated like `geometry`. For an `InstancedMesh` of links or
   * beads; read it in a `useFrame` after `useRope`'s, in the same component.
   */
  getSegmentMatrix: (segment: number, target?: Matrix4) => Matrix4;
}

const DEFAULT_RADIUS = 0.02;
const DEFAULT_BEND_COMPLIANCE = 1e-2;
const DEFAULT_CURVE_SEGMENTS = 16;
const DEFAULT_AIR_DRAG = 1;
const DEFAULT_RADIAL_SEGMENTS = 8;

const strandOf = (options: UseRopeOptions) => {
  if (options.curve) {
    return strandFromCurve(
      options.curve,
      options.segments ?? DEFAULT_CURVE_SEGMENTS,
    );
  }
  if (options.points) return strandFromPoints(options.points, options.segments);
  throw new Error("[r3f-jolt] useRope: needs `points` or `curve`.");
};

const pinFlags = (strands: RodStrands, pinned: RopePin | undefined) => {
  const flags = new Uint8Array(strands.positions.length / 3);
  if (pinned === undefined) return flags;

  if (typeof pinned !== "string") {
    for (const index of pinned) {
      if (index >= 0 && index < flags.length) flags[index] = 1;
    }
    return flags;
  }

  for (let strand = 0; strand + 1 < strands.starts.length; strand += 1) {
    if (pinned !== "end") flags[strands.starts[strand]] = 1;
    if (pinned !== "start") flags[strands.starts[strand + 1] - 1] = 1;
  }
  return flags;
};

const wholeNumber = (name: string, value: number, least: number) => {
  if (!Number.isInteger(value) || value < least) {
    throw new Error(
      `[r3f-jolt] useRope: \`${name}\` must be a whole number of ${least} or more, received ${value}.`,
    );
  }
  return value;
};

const measureLength = (
  heap: Float32Array,
  handle: SoftBodyHandle,
  topology: RodTopology,
) => {
  const { stride, position } = handle.layout;
  let total = 0;
  for (const start of topology.segmentStart) {
    const a = position + start * stride;
    const b = a + stride;
    total += Math.hypot(
      heap[b] - heap[a],
      heap[b + 1] - heap[a + 1],
      heap[b + 2] - heap[a + 2],
    );
  }
  return total;
};

interface RopeInternals {
  handle: SoftBodyHandle;
  render: StrandRender;
  strands: StrandGeometry;
  /** The debug overlay's own lines, while it shows and the rope draws no line. */
  debugLines: StrandGeometry | null;
  /** Reused every frame: the tracker's arrays, the rod frames and the eye. */
  pose: StrandPose & { eye: Vector3 };
  /** What the geometry was last drawn for, beyond the vertices. */
  drawnFor: { eye: Vector3; radius: number };
}

/** The camera in the rope's own space, which is the world shifted to its origin. */
const eyeOf = (camera: Camera, origin: Readonly<Vector3>, target: Vector3) =>
  target.setFromMatrixPosition(camera.matrixWorld).sub(origin);

/**
 * Draws a rope that moved, a ribbon whose camera moved, and a new radius. A
 * sleeping rope is left alone otherwise.
 */
const drawRope = (inner: RopeInternals, moved: boolean, radius: number, camera: Camera) => {
  const { handle, render, strands, debugLines, pose, drawnFor } = inner;
  const { tracker } = handle;
  const turned =
    render === "ribbon" && !eyeOf(camera, tracker.origin, pose.eye).equals(drawnFor.eye);
  if (!moved && !turned && radius === drawnFor.radius) return;

  pose.radius = radius;
  pose.alpha = tracker.alpha();
  strands.write(pose);
  if (moved) debugLines?.write(pose);
  drawnFor.eye.copy(pose.eye);
  drawnFor.radius = radius;
};

/**
 * A Cosserat rod: each segment carries an orientation, so unlike a chain of
 * distance constraints a rope resists twisting and has a frame to draw along.
 */
export const useRope = (options: UseRopeOptions) => {
  const ref = useRef<Object3D | null>(null);
  const api = useJolt();
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const debugViewRef = useRef<DebugView<LineSegments> | null>(null);
  const [ropeApi, setRopeApi] = useState<RopeApi>();
  const air = useAir(options.wind, options.airDrag ?? DEFAULT_AIR_DRAG);
  const radius = options.radius ?? DEFAULT_RADIUS;
  const radiusRef = useRef(radius);

  // Creation is init-once, like every body: rebuild with `key`.
  const [mount] = useState(() => options);

  const internals = useRef<RopeInternals | null>(null);

  useEffect(() => {
    const jolt = api.Jolt;
    const options = mount;

    requireRoomForBody(api.physicsSystem);

    const render = options.render ?? "tube";
    if (render instanceof BufferGeometry && !render.getAttribute("position")) {
      throw new Error("[r3f-jolt] useRope: a `render` geometry needs a `position` attribute.");
    }
    const sides = wholeNumber(
      "radialSegments",
      options.radialSegments ?? DEFAULT_RADIAL_SEGMENTS,
      3,
    );
    const smoothing = wholeNumber("smoothing", options.smoothing ?? 0, 0);
    const strands = packStrands([strandOf(options)], "useRope");
    const { shared, topology } = createRodSettings(
      jolt,
      strands,
      {
        stretchCompliance: options.stretchCompliance ?? 0,
        bendCompliance: options.bendCompliance ?? DEFAULT_BEND_COMPLIANCE,
        pinned: pinFlags(strands, options.pinned),
        clamp: options.clamp ?? false,
        curl: options.curl ?? false,
        mass: options.mass,
        lra: options.lra ?? "none",
        lraMaxDistanceMultiplier: options.lraMaxDistanceMultiplier,
      },
      "useRope",
    );

    const handle = createSoftBodyHandle(api, {
      shared,
      position: options.position ?? [0, 0, 0],
      rotation: [0, 0, 0, 1],
      options: { ...options, vertexRadius: options.radius ?? DEFAULT_RADIUS },
      mass: options.mass,
      hook: "useRope",
    });
    const { motion, readable, tracker } = handle;
    const strandSet: StrandSet = { rest: strands.positions, starts: strands.starts };
    const drawn = createStrandGeometry(strandSet, render, { sides, smoothing });
    const geometry = drawn.geometry;

    const frames = createRodFrames(jolt, motion, topology.rodOf);
    tracker.follow(frames);
    const middle = new Vector3();
    const turn = new Quaternion();
    const unit = new Vector3(1, 1, 1);

    const inner: RopeInternals = {
      handle,
      render,
      strands: drawn,
      debugLines: null,
      pose: {
        positions: tracker.local,
        radius: 0,
        frames,
        alpha: 1,
        eye: new Vector3(),
      },
      drawnFor: { eye: new Vector3(), radius: -1 },
    };
    internals.current = inner;

    // The overlay shows the simulated vertices, so it reuses only unsmoothed lines.
    const buildDebugLines = () => {
      let lineGeometry = geometry;
      if (render !== "line" || smoothing > 0) {
        const own = createStrandGeometry(strandSet, "line");
        own.write({ positions: tracker.local, radius: 0 });
        inner.debugLines = own;
        lineGeometry = own.geometry;
      }
      const lines = new LineSegments(lineGeometry, createDebugLineMaterial("rope"));
      lines.renderOrder = DEBUG_RENDER_ORDER;
      lines.frustumCulled = false;
      scene.add(lines);
      return lines;
    };

    const releaseDebugLines = (lines: LineSegments) => {
      scene.remove(lines);
      disposeDebugMaterial(lines);
      inner.debugLines?.geometry.dispose();
      inner.debugLines = null;
    };

    const debugView = createDebugView(buildDebugLines, releaseDebugLines);
    debugViewRef.current = debugView;

    const published: Omit<RopeApi, "debugMesh"> = {
      ...createSoftBodyBaseApi(api, handle, air, (index) => index, options.mass),
      geometry,
      segmentCount: topology.segmentCount,
      restLength: topology.restLength.reduce((sum, length) => sum + length, 0),

      length: () =>
        readable() ? measureLength(jolt.HEAPF32, handle, topology) : 0,

      getRotation: (segment, target = new Quaternion()) => {
        const rod = topology.rodOf[segment];
        if (!readable() || rod === undefined) return target.identity();
        return readRodRotation(jolt, motion, rod, target);
      },

      getSegmentMatrix: (segment, target = new Matrix4()) => {
        const start = topology.segmentStart[segment];
        if (!readable() || start === undefined) return target.identity();
        const local = tracker.local;
        middle
          .set(
            local[start * 3] + local[start * 3 + 3],
            local[start * 3 + 1] + local[start * 3 + 4],
            local[start * 3 + 2] + local[start * 3 + 5],
          )
          .multiplyScalar(0.5)
          .add(tracker.origin);
        blendSegmentRotation(frames, segment, tracker.alpha(), turn);
        return target.compose(middle, turn, unit);
      },
    };

    const result = published as RopeApi;
    Object.defineProperty(result, "debugMesh", {
      get: () => debugView.current,
      enumerable: true,
    });

    const unsubscribeAir = addAirPass(
      api,
      handle,
      air,
      function dragRope(heap, layout, wind, drag, delta) {
        dragSegments(heap, layout, topology, radiusRef.current * 2, wind, drag, delta);
      },
    );

    // The same external-resource publication as `useCar`: the body only exists
    // once this effect has built it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRopeApi(result);

    return () => {
      handle.retire();
      unsubscribeAir();
      setRopeApi(undefined);
      internals.current = null;

      debugView.hide();
      debugViewRef.current = null;
      geometry.dispose();

      handle.destroy();
    };
  }, [api, mount, scene, air]);

  useEffect(
    function trackRadius() {
      radiusRef.current = radius;
    },
    [radius],
  );

  useLiveSoftBodyOptions(api, ropeApi, { ...options, vertexRadius: radius });
  useWaterBody(ropeApi?.body, options);

  const debug = useDebugFlag(mount.debug);
  useDebugView(ropeApi, debugViewRef, debug);

  useFrame(function syncRope() {
    const inner = internals.current;
    if (!ropeApi || !inner || !inner.handle.usable()) return;

    const { body, layout, tracker } = inner.handle;
    const moved = body.IsActive()
      ? tracker.update(api.Jolt, body, layout, api.timing)
      : tracker.rest(api.Jolt, body, layout, api.timing);

    drawRope(inner, moved, options.renderRadius ?? radius, camera);

    ref.current?.position.copy(tracker.origin);
    ropeApi.debugMesh?.position.copy(tracker.origin);
  });

  return [ref, ropeApi] as [RefObject<Object3D | null>, RopeApi | undefined];
};
