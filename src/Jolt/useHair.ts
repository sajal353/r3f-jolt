import { useEffect, useRef, useState, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BufferGeometry,
  LineSegments,
  Matrix4,
  Vector3,
  type Camera,
  type Material,
  type Object3D,
  type SkinnedMesh,
} from "three";
import type Jolt from "jolt-physics";
import { useJolt } from "./useJolt";
import { createRodSettings, packStrands } from "./internal/rodBuild";
import { dragSegments } from "./internal/rodAir";
import { createRodFrames } from "./internal/rodFrames";
import {
  growStrands,
  holdDistances,
  oneJointWeights,
  scalpWeights,
  type HairGrowth,
  type HoldDistance,
} from "./internal/hairBuild";
import {
  createSkinDriver,
  skeletonJoints,
  writeSkin,
  type JointReader,
  type SkinDriver,
  type SkinWeights,
} from "./internal/softBodySkin";
import {
  createStrandGeometry,
  type StrandGeometry,
  type StrandPose,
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
import { resolveAttachBody, type AttachBody } from "./internal/ropeAttach";
import {
  createHairStrands,
  type HairStrands,
  type HairStrandsRender,
} from "./internal/hairStrands";
import { createVelocityGrid } from "./internal/hairFriction";
import { checkSelfCollision, joinSelfCollision, segmentEdges } from "./internal/softCollision";
import { createDebugView, useDebugFlag, useDebugView, type DebugView } from "./internal/debugView";
import {
  createDebugLineMaterial,
  disposeDebugMaterial,
  DEBUG_RENDER_ORDER,
} from "./internal/debugMaterial";
import { useWaterBody } from "./internal/useBody";
import type { JoltApi } from "./types";

export type { HairGrowth, HoldDistance } from "./internal/hairBuild";
export type { HairStrandsRender } from "./internal/hairStrands";

/**
 * What the roots follow. `object`: any object's world matrix, a bone or an
 * animated head. `body`: a rigid body or a body hook's api, as of each step.
 * `scalp`: a skinned mesh, each strand riding the skin under its root.
 */
export type HairRoot =
  | { object: Object3D | null | undefined }
  | { body: AttachBody | undefined }
  | { scalp: SkinnedMesh | null | undefined };

export type HairRender = "line" | "ribbon" | "tube" | "none";

export interface UseHairOptions extends Omit<SoftBodyBodyOptions, "vertexRadius" | "position"> {
  root: HairRoot;
  /** Polylines, root first, xyz per vertex, in the root's own space. */
  strands?: readonly Float32Array[];
  /** In place of `strands`: grown on a mesh's surface. */
  grow?: HairGrowth;
  /** Collision thickness. Default 0.004. Live. */
  radius?: number;
  /** 0 is inextensible. Default 0. */
  stretchCompliance?: number;
  /**
   * How easily strands bend and twist. Compliance works against vertex mass,
   * so lighter hair is stiffer at the same value: scale it with `mass`.
   * Default 10.
   */
  bendCompliance?: number;
  /** Strands spring back to the shape they were built with. Off, the rest shape is straight. Default on. */
  curl?: boolean;
  /** All the hair together. Default 1 g a vertex. */
  mass?: number;
  /**
   * Tethers every vertex to its root, so a strand cannot stretch however hard
   * the head moves: `"geodesic"` along the strand, `"euclidean"` straight
   * across. Default `"geodesic"`.
   */
  lra?: LRAType;
  /** Default 1.05. */
  lraMaxDistanceMultiplier?: number;
  /**
   * Holds every vertex within this many metres of where its root carries its
   * built shape, or a function of the distance along the strand: Jolt's
   * skinned constraints, for hair that keeps its style. Default unlimited.
   */
  maxDistance?: HoldDistance;
  /**
   * The guides themselves as `"line"`s (default), camera-facing `"ribbon"`s,
   * `"tube"`s, or nothing; or many more strands drawn between them, built on
   * the GPU by a material passed through `patchMaterial`.
   */
  render?: HairRender | HairStrandsRender;
  radialSegments?: number;
  /** Ribbons and tubes are drawn this wide either side. Default `radius`. Live. */
  renderRadius?: number;
  /**
   * Hair against hair: each vertex's velocity is pulled this far, 0 to 1,
   * towards the average of the vertices near it, so a clump moves as one.
   * Left out, the pass is not installed. Live.
   */
  hairFriction?: number;
  /** How near counts, metres. Default the guides' mean segment length. Live. */
  hairFrictionCell?: number;
}

export interface HairApi extends SoftBodyBaseApi {
  /** Every strand, interpolated and rewritten in place each frame it moves. */
  geometry: BufferGeometry;
  debugMesh: LineSegments | null;
  strandCount: number;
  /** World positions of a strand's vertices, root first, as of the last step. */
  getStrand: (strand: number, target?: Float32Array) => Float32Array;
  /** Puts every strand back in its built shape on its root, at rest, on the next step. */
  snapToRoots: () => void;
  /**
   * Makes a material draw the strands of `render: { count }`, ribbons spread on
   * the GPU; accepts `null`, so it can be a material's `ref`. Does nothing for
   * guides drawn as they are.
   */
  patchMaterial: (material: Material | null) => void;
  /** For the mesh's `customDepthMaterial`, so the strands cast their shadow. */
  depthMaterial: Material | null;
}

const DEFAULT_RADIUS = 0.004;
/** With 1 g a vertex: a strand a few centimetres a segment droops, keeping some spring. */
const DEFAULT_BEND_COMPLIANCE = 10;
const DEFAULT_VERTEX_MASS = 0.001;
const DEFAULT_LRA_MULTIPLIER = 1.05;
const SNAP_STEPS = 8;
const DEFAULT_AIR_DRAG = 1;
const DEFAULT_RADIAL_SEGMENTS = 4;
const DOWN = new Vector3(0, -1, 0);

type ResolvedRoot =
  | { kind: "object"; object: Object3D }
  | { kind: "body"; body: Jolt.Body }
  | { kind: "scalp"; mesh: SkinnedMesh };

/** The thing the roots follow, or nothing while it is not there yet. */
const resolveRoot = (root: HairRoot): Object3D | Jolt.Body | null => {
  if ("object" in root) return root.object ?? null;
  if ("scalp" in root) return root.scalp ?? null;
  return resolveAttachBody(root.body) ?? null;
};

const kindOf = (root: HairRoot, target: Object3D | Jolt.Body): ResolvedRoot => {
  if ("object" in root) return { kind: "object", object: target as Object3D };
  if ("scalp" in root) return { kind: "scalp", mesh: target as SkinnedMesh };
  return { kind: "body", body: target as Jolt.Body };
};

const readBodyMatrix = (jolt: JoltApi["Jolt"], matrix: Jolt.RMat44, target: Float32Array) => {
  const at = jolt.getPointer(matrix) >> 2;
  const heap = jolt.HEAPF32;
  for (let element = 0; element < 16; element += 1) target[element] = heap[at + element];
};

/** Where the roots' space is in the world now. */
const rootFrame = (api: JoltApi, root: ResolvedRoot) => {
  if (root.kind === "body") {
    const elements = new Float32Array(16);
    readBodyMatrix(api.Jolt, root.body.GetWorldTransform(), elements);
    return new Matrix4().fromArray(elements);
  }
  const object = root.kind === "object" ? root.object : root.mesh;
  object.updateWorldMatrix(true, false);
  return object.matrixWorld.clone();
};

/** Strands in the root's space: given, or grown and carried over from their mesh. */
const strandsInRootSpace = (options: UseHairOptions, frame: Matrix4) => {
  if (options.strands) return options.strands;
  if (!options.grow) throw new Error("[r3f-jolt] useHair: needs `strands` or `grow`.");

  const { mesh } = options.grow;
  mesh.updateWorldMatrix(true, false);
  const meshToWorld = mesh.matrixWorld;
  const down = DOWN.clone().transformDirection(meshToWorld.clone().invert());
  const grown = growStrands(options.grow, down);
  const toRoot = frame.clone().invert().multiply(meshToWorld);
  if (toRoot.equals(new Matrix4())) return grown;

  const point = new Vector3();
  for (const strand of grown) {
    for (let index = 0; index < strand.length; index += 3) {
      point.fromArray(strand, index).applyMatrix4(toRoot).toArray(strand, index);
    }
  }
  return grown;
};

const objectJoints = (object: Object3D): JointReader => ({
  count: 1,
  read: (target) => {
    object.updateWorldMatrix(true, false);
    object.matrixWorld.toArray(target, 0);
  },
});

/**
 * Where a body will be as the step ends, from its velocities, as Jolt moves
 * it: the centre of mass along its velocity, turned about by its spin.
 */
const createBodyPredictor = (api: JoltApi, id: Jolt.BodyID) => {
  const { bodyInterface } = api;
  const now = new Matrix4();
  const turn = new Matrix4();
  const axis = new Vector3();
  const arm = new Vector3();

  return (matrix: Float32Array, delta: number) => {
    const spin = bodyInterface.GetAngularVelocity(id);
    axis.set(spin.GetX(), spin.GetY(), spin.GetZ());
    const velocity = bodyInterface.GetLinearVelocity(id);
    const vx = velocity.GetX();
    const vy = velocity.GetY();
    const vz = velocity.GetZ();
    const centre = api.Jolt.getPointer(bodyInterface.GetCenterOfMassTransform(id)) >> 2;
    const heap = api.Jolt.HEAPF32;
    const cx = heap[centre + 12];
    const cy = heap[centre + 13];
    const cz = heap[centre + 14];

    const angle = axis.length() * delta;
    if (angle > 1e-9) turn.makeRotationAxis(axis.normalize(), angle);
    else turn.identity();
    now.fromArray(matrix);
    arm.set(matrix[12] - cx, matrix[13] - cy, matrix[14] - cz).applyMatrix4(turn);
    now.premultiply(turn);
    now.setPosition(cx + vx * delta + arm.x, cy + vy * delta + arm.y, cz + vz * delta + arm.z);
    now.toArray(matrix);
  };
};

/** Asked by id, never through the pointer; a body gone keeps its last place. */
const bodyJoints = (api: JoltApi, body: Jolt.Body) => {
  const id = new api.Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
  const last = new Float32Array(16);
  readBodyMatrix(api.Jolt, body.GetWorldTransform(), last);
  const predict = createBodyPredictor(api, id);
  const reader: JointReader = {
    count: 1,
    read: (target, delta = 0) => {
      if (api.bodyInterface.IsAdded(id)) {
        readBodyMatrix(api.Jolt, api.bodyInterface.GetWorldTransform(id), last);
        if (delta > 0) predict(last, delta);
      }
      target.set(last);
    },
  };
  return { reader, release: () => api.Jolt.destroy(id) };
};

const wholeNumber = (name: string, value: number, least: number) => {
  if (!Number.isInteger(value) || value < least) {
    throw new Error(
      `[r3f-jolt] useHair: \`${name}\` must be a whole number of ${least} or more, received ${value}.`,
    );
  }
  return value;
};

interface HairInternals {
  handle: SoftBodyHandle;
  render: HairRender;
  strands: StrandGeometry;
  /** Strands drawn between the guides, in place of `strands`. */
  gpu: HairStrands | null;
  debugLines: StrandGeometry | null;
  /** Drawn roots land on the root as it is now, not as the step saw it. */
  skin: SkinDriver | null;
  drawn: Float32Array;
  pose: StrandPose & { eye: Vector3 };
  drawnFor: { eye: Vector3; radius: number };
}

const eyeOf = (camera: Camera, origin: Readonly<Vector3>, target: Vector3) =>
  target.setFromMatrixPosition(camera.matrixWorld).sub(origin);

/**
 * Draws hair that moved, or whose root has moved on since the step, a ribbon
 * whose camera moved, and a new radius.
 */
const drawHair = (
  inner: HairInternals,
  moved: boolean,
  radius: number,
  camera: Camera,
  alpha: number,
  stepCount: number,
  render: HairRender | HairStrandsRender | undefined,
) => {
  const { handle, strands, gpu, debugLines, pose, drawnFor, skin, drawn } = inner;
  const { tracker } = handle;
  const corrected = skin ? skin.correct(tracker.local, drawn, alpha, stepCount) : false;
  eyeOf(camera, tracker.origin, pose.eye);

  if (gpu) {
    if (moved || corrected || drawnFor.radius < 0) {
      gpu.writeGuides(pose.positions);
      debugLines?.write(pose);
      drawnFor.radius = 0;
    }
    if (typeof render === "object") gpu.setView(pose.eye, render);
    return;
  }

  const turned = inner.render === "ribbon" && !pose.eye.equals(drawnFor.eye);
  if (!moved && !corrected && !turned && radius === drawnFor.radius) return;

  pose.radius = radius;
  pose.alpha = tracker.alpha();
  strands.write(pose);
  if (moved || corrected) debugLines?.write(pose);
  drawnFor.eye.copy(pose.eye);
  drawnFor.radius = radius;
};

/** Drawn strands need guides of one length: each strand reads the same points from three. */
const requireEvenGuides = (starts: Uint32Array) => {
  const points = starts[1] - starts[0];
  for (let strand = 0; strand + 1 < starts.length; strand += 1) {
    if (starts[strand + 1] - starts[strand] !== points) {
      throw new Error(
        "[r3f-jolt] useHair: strands drawn between guides need every guide to have the same number of points.",
      );
    }
  }
};

const drawnBetweenGuides = (
  starts: Uint32Array,
  restPositions: Float32Array,
  render: HairStrandsRender,
) => {
  const roots = new Float32Array((starts.length - 1) * 3);
  for (let strand = 0; strand + 1 < starts.length; strand += 1) {
    roots.set(restPositions.subarray(starts[strand] * 3, starts[strand] * 3 + 3), strand * 3);
  }
  return createHairStrands(roots, starts[1] - starts[0], render);
};

interface HairFriction {
  amount: number;
  cell: number | undefined;
}

/** Before each step, while the hair is awake and the friction above 0. */
const addFrictionPass = (
  api: JoltApi,
  handle: SoftBodyHandle,
  vertexCount: number,
  read: () => HairFriction,
  defaultCell: number,
) => {
  const pass = createVelocityGrid(vertexCount);
  return api.steps.add("before", function rubHair() {
    const { amount, cell } = read();
    if (!handle.usable() || amount <= 0 || !api.bodyInterface.IsActive(handle.id)) return;
    pass(api.Jolt.HEAPF32, handle.layout, cell ?? defaultCell, Math.min(1, amount));
  });
};

const writeStrand = (
  heap: Float32Array,
  handle: SoftBodyHandle,
  first: number,
  count: number,
  target: Float32Array,
) => {
  const { stride, position } = handle.layout;
  const origin = handle.body.GetPosition();
  const x = origin.GetX();
  const y = origin.GetY();
  const z = origin.GetZ();
  for (let index = 0; index < count; index += 1) {
    const at = position + (first + index) * stride;
    target[index * 3] = heap[at] + x;
    target[index * 3 + 1] = heap[at + 1] + y;
    target[index * 3 + 2] = heap[at + 2] + z;
  }
  return target;
};

/**
 * Experimental: may change in a minor release.
 *
 * Guide strands as Cosserat rods, all in one soft body. Roots are held to
 * their root by Jolt's skinned constraints: the root vertex and the one after
 * it exactly, so a strand turns with its root, and the rest free to swing.
 */
export const useHair = (options: UseHairOptions) => {
  const ref = useRef<Object3D | null>(null);
  const api = useJolt();
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const debugViewRef = useRef<DebugView<LineSegments> | null>(null);
  const [hairApi, setHairApi] = useState<HairApi>();
  const air = useAir(options.wind, options.airDrag ?? DEFAULT_AIR_DRAG);
  const radius = options.radius ?? DEFAULT_RADIUS;
  const radiusRef = useRef(radius);
  const target = resolveRoot(options.root);

  // Init-once like every body: rebuilt with `key`, or when the root it follows changes.
  const [mount] = useState(() => options);
  const internals = useRef<HairInternals | null>(null);

  const frictionRef = useRef<HairFriction>({ amount: 0, cell: undefined });
  const { hairFriction = 0, hairFrictionCell } = options;
  useEffect(
    function trackFriction() {
      frictionRef.current = { amount: hairFriction, cell: hairFrictionCell };
    },
    [hairFriction, hairFrictionCell],
  );

  useEffect(() => {
    if (!target) return;
    const jolt = api.Jolt;
    const options = mount;
    requireRoomForBody(api.physicsSystem);
    checkSelfCollision(options.selfCollision, "useHair");

    const strandsRender = typeof options.render === "object" ? options.render : null;
    const render: HairRender =
      typeof options.render === "object" ? "none" : (options.render ?? "line");
    const sides = wholeNumber(
      "radialSegments",
      options.radialSegments ?? DEFAULT_RADIAL_SEGMENTS,
      3,
    );
    const root = kindOf(options.root, target);
    const frame = rootFrame(api, root);
    const strands = packStrands(strandsInRootSpace(options, frame), "useHair");
    if (strandsRender) requireEvenGuides(strands.starts);
    const rootSpace = strands.positions.slice();
    const origin = new Vector3().setFromMatrixPosition(frame);

    // Body space: the strands placed by the root as it stands, around `origin`.
    const point = new Vector3();
    for (let index = 0; index < strands.positions.length; index += 3) {
      point.fromArray(strands.positions, index).applyMatrix4(frame).sub(origin);
      point.toArray(strands.positions, index);
    }
    const restPositions = strands.positions.slice();

    const vertexCount = strands.positions.length / 3;
    const strandCount = strands.starts.length - 1;
    // The root and the vertex after it ride the skin exactly: held there, a
    // vertex with mass would be pulled off it by the rest of the strand.
    const pinned = new Uint8Array(vertexCount);
    for (let strand = 0; strand < strandCount; strand += 1) {
      pinned[strands.starts[strand]] = 1;
      pinned[strands.starts[strand] + 1] = 1;
    }

    const maxDistance = holdDistances(rootSpace, strands.starts, options.maxDistance);
    let weights: SkinWeights;
    let joints: JointReader;
    let releaseJoints = () => {};
    if (root.kind === "scalp") {
      const scalp = scalpWeights(root.mesh, rootSpace, strands.starts, origin, maxDistance);
      weights = scalp;
      joints = skeletonJoints(root.mesh, scalp.joints);
    } else {
      weights = oneJointWeights(vertexCount, frame, origin, maxDistance);
      if (root.kind === "body") {
        const reader = bodyJoints(api, root.body);
        joints = reader.reader;
        releaseJoints = reader.release;
      } else {
        joints = objectJoints(root.object);
      }
    }

    const { shared, topology } = createRodSettings(
      jolt,
      strands,
      {
        stretchCompliance: options.stretchCompliance ?? 0,
        bendCompliance: options.bendCompliance ?? DEFAULT_BEND_COMPLIANCE,
        pinned,
        clamped: new Uint8Array(vertexCount),
        curl: options.curl ?? true,
        mass: options.mass ?? (vertexCount - strandCount) * DEFAULT_VERTEX_MASS,
        lra: options.lra ?? "geodesic",
        lraMaxDistanceMultiplier: options.lraMaxDistanceMultiplier ?? DEFAULT_LRA_MULTIPLIER,
        finish: function holdRoots(settings, inverseMass) {
          writeSkin(jolt, settings, weights, pinned);
          // Jolt gives a rod between two pinned vertices no mass and never
          // turns it; with its mass back it turns to follow them.
          const rods = settings.mRodStretchShearConstraints;
          for (let strand = 0; strand < strandCount; strand += 1) {
            rods.at(strands.starts[strand] - strand).mInvMass = inverseMass;
          }
        },
      },
      "useHair",
    );

    const handle = createSoftBodyHandle(api, {
      shared,
      position: [origin.x, origin.y, origin.z],
      rotation: [0, 0, 0, 1],
      options: { ...options, vertexRadius: options.radius ?? DEFAULT_RADIUS },
      mass: options.mass,
      hook: "useHair",
    });
    const { body, motion, readable, usable, tracker } = handle;
    const skin = createSkinDriver(jolt, weights, restPositions, joints);

    const strandSet: StrandSet = { rest: restPositions, starts: strands.starts };
    const drawn = createStrandGeometry(strandSet, render, { sides });
    const gpu = strandsRender ? drawnBetweenGuides(strands.starts, restPositions, strandsRender) : null;
    const geometry = gpu ? gpu.geometry : drawn.geometry;
    const frames = render === "tube" ? createRodFrames(jolt, motion, topology.rodOf) : null;
    if (frames) tracker.follow(frames);

    // A body root is drawn blended like the hair; an object is drawn as it is now.
    const correctsDrawing = root.kind !== "body";
    const drawnPositions = new Float32Array(correctsDrawing ? vertexCount * 3 : 0);
    const inner: HairInternals = {
      handle,
      render,
      strands: drawn,
      gpu,
      debugLines: null,
      skin: correctsDrawing ? skin : null,
      drawn: drawnPositions,
      pose: {
        positions: correctsDrawing ? drawnPositions : tracker.local,
        radius: 0,
        frames: frames ?? undefined,
        alpha: 1,
        eye: new Vector3(),
      },
      drawnFor: { eye: new Vector3(), radius: -1 },
    };
    internals.current = inner;

    const buildDebugLines = () => {
      const own = createStrandGeometry(strandSet, "line");
      own.write(inner.pose);
      inner.debugLines = own;
      const lines = new LineSegments(own.geometry, createDebugLineMaterial("hair"));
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

    const base = createSoftBodyBaseApi(api, handle, air, (index) => index, options.mass);
    const published: Omit<HairApi, "debugMesh"> = {
      ...base,
      geometry,
      strandCount,

      getStrand: (strand, out) => {
        const first = strands.starts[strand] ?? 0;
        const count = (strands.starts[strand + 1] ?? first) - first;
        const result = out ?? new Float32Array(count * 3);
        if (!readable() || count === 0) return result.fill(0);
        return writeStrand(jolt.HEAPF32, handle, first, count, result);
      },

      snapToRoots: () => {
        skin.snap(SNAP_STEPS);
      },

      patchMaterial: (material) => {
        gpu?.patchMaterial(material);
      },
      depthMaterial: gpu?.depthMaterial ?? null,
    };

    const result = published as HairApi;
    Object.defineProperty(result, "debugMesh", {
      get: () => debugView.current,
      enumerable: true,
    });

    const unsubscribeAir = addAirPass(api, handle, air, function dragHair(heap, layout, wind, drag, delta) {
      dragSegments(heap, layout, topology, radiusRef.current * 2, wind, drag, delta);
    });

    const meanSegment =
      topology.restLength.reduce((sum, length) => sum + length, 0) / topology.segmentCount;
    const unsubscribeFriction =
      options.hairFriction === undefined
        ? null
        : addFrictionPass(api, handle, vertexCount, () => frictionRef.current, meanSegment);

    const tempAllocator = api.joltInterface.GetTempAllocator();
    // Jolt's hard skin moves the vertices but not the rods' turn, which would
    // bend the strands straight back: held still on the skin for a few steps,
    // the rods turn to match, and the strands are let go at rest.
    let held = false;
    // Given back after the hold, so a vertex held by `pin` stays held.
    const massBeforeHold = new Float32Array(vertexCount);
    const holdStrands = (holding: boolean) => {
      if (holding === held) return;
      held = holding;
      const heap = jolt.HEAPF32;
      const { stride, inverseMass, velocity } = handle.layout;
      for (let vertex = 0; vertex < vertexCount; vertex += 1) {
        if (pinned[vertex]) continue;
        const mass = inverseMass + vertex * stride;
        if (holding) massBeforeHold[vertex] = heap[mass];
        heap[mass] = holding ? 0 : massBeforeHold[vertex];
        heap.fill(0, velocity + vertex * stride, velocity + vertex * stride + 3);
      }
    };

    const unsubscribeRoots = api.steps.add("before", function followRoots(delta) {
      if (!usable()) return;
      const { moved, hard, holding } = skin.skin(body, motion, tempAllocator, delta);
      if (hard) holdStrands(holding);
      // Jolt leaves sleeping hair where it lay as its root moves off.
      if (moved && !api.bodyInterface.IsActive(handle.id)) {
        api.bodyInterface.ActivateBody(handle.id);
      }
      if (hard) tracker.reset();
    });

    const leaveCollision = options.selfCollision
      ? joinSelfCollision(
          api,
          handle,
          options.selfCollision,
          restPositions,
          segmentEdges(topology.segmentStart),
        )
      : null;

    // The same external-resource publication as `useCar`: the body only exists
    // once this effect has built it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHairApi(result);

    return () => {
      handle.retire();
      unsubscribeAir();
      unsubscribeRoots();
      unsubscribeFriction?.();
      leaveCollision?.();
      setHairApi(undefined);
      internals.current = null;

      debugView.hide();
      debugViewRef.current = null;
      drawn.geometry.dispose();
      gpu?.dispose();

      if (api.state.destroyed) return;
      releaseJoints();
      skin.dispose();
      handle.destroy();
    };
  }, [api, mount, scene, air, target]);

  useEffect(
    function trackRadius() {
      radiusRef.current = radius;
    },
    [radius],
  );


  useLiveSoftBodyOptions(api, hairApi, { ...options, vertexRadius: radius });
  useWaterBody(hairApi?.body, options);

  const debug = useDebugFlag(mount.debug);
  useDebugView(hairApi, debugViewRef, debug);

  useFrame(function syncHair() {
    const inner = internals.current;
    if (!hairApi || !inner || !inner.handle.usable()) return;

    const { body, layout, tracker } = inner.handle;
    const timing = api.timing;
    const active = body.IsActive();
    const moved = active
      ? tracker.update(api.Jolt, body, layout, timing)
      : tracker.rest(api.Jolt, body, layout, timing);
    const alpha = active && timing.interpolate ? timing.alpha : 1;

    drawHair(
      inner,
      moved,
      options.renderRadius ?? radius,
      camera,
      alpha,
      timing.stepCount,
      options.render,
    );

    ref.current?.position.copy(tracker.origin);
    hairApi.debugMesh?.position.copy(tracker.origin);
  });

  return [ref, hairApi] as [RefObject<Object3D | null>, HairApi | undefined];
};
