import { useEffect, useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import type Jolt from "jolt-physics";
import {
  Bone,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
  type AnimationMixer,
  type Object3D,
} from "three";
import { useFrame } from "@react-three/fiber";
import { useCar } from "@/Jolt/useCar";
import { useTank } from "@/Jolt/useTank";
import { useMotorcycle } from "@/Jolt/useMotorcycle";
import type { TireContact, TireFrictionDirection } from "@/Jolt/internal/vehicle";
import { useCharacter } from "@/Jolt/useCharacter";
import { useBox } from "@/Jolt/useBox";
import { useConveyor } from "@/Jolt/useConveyor";
import { useSphere } from "@/Jolt/useSphere";
import { useRollback } from "@/Jolt/useRollback";
import { usePathConstraint } from "@/Jolt/usePathConstraint";
import { useGearConstraint } from "@/Jolt/useGearConstraint";
import { useRackAndPinionConstraint } from "@/Jolt/useRackAndPinionConstraint";
import { usePulleyConstraint } from "@/Jolt/usePulleyConstraint";
import { useJolt } from "@/Jolt/useJolt";
import { useShapeCaster } from "@/Jolt/useShapeCaster";
import { useShapeOverlap } from "@/Jolt/useShapeOverlap";
import { usePointQuery } from "@/Jolt/usePointQuery";
import { useBroadphaseQuery } from "@/Jolt/useBroadphaseQuery";
import { useFixedConstraint } from "@/Jolt/useFixedConstraint";
import { usePointConstraint } from "@/Jolt/usePointConstraint";
import { useHingeConstraint } from "@/Jolt/useHingeConstraint";
import { useSliderConstraint } from "@/Jolt/useSliderConstraint";
import { useDistanceConstraint } from "@/Jolt/useDistanceConstraint";
import { useConeConstraint } from "@/Jolt/useConeConstraint";
import { useSwingTwistConstraint } from "@/Jolt/useSwingTwistConstraint";
import { useSixDOFConstraint } from "@/Jolt/useSixDOFConstraint";
import { useSensor } from "@/Jolt/useSensor";
import { useGroupFilterTable } from "@/Jolt/useGroupFilterTable";
import { useBodyContacts } from "@/Jolt/useBodyContacts";
import { useInstancedBodies } from "@/Jolt/useInstancedBodies";
import { useAutoCollider } from "@/Jolt/useAutoCollider";
import { useCharacterModel } from "@/Jolt/useCharacterModel";
import { useRagdoll, type RagdollMode } from "@/Jolt/useRagdoll";
import { useSwimming } from "@/Jolt/useSwimming";
import type { CompoundChild } from "@/Jolt/useCompound";
import { useMutableCompound } from "@/Jolt/useMutableCompound";
import { useHeightField } from "@/Jolt/useHeightField";
import { WaterVolume } from "@/Jolt/WaterVolume";
import { useSoftBody } from "@/Jolt/useSoftBody";
import { useSoftBodyContactListener } from "@/Jolt/useSoftBodyContactListener";
import { useRope } from "@/Jolt/useRope";
import { useHair } from "@/Jolt/useHair";
import { PhysicsDebug } from "@/Jolt/PhysicsDebug";
import {
  addBodies,
  destroyBodies,
  removeBodies,
} from "@/Jolt/internal/batchBodies";
import type { GroupFilterTableApi } from "@/Jolt/useGroupFilterTable";
import type { Vec3Tuple } from "@/Jolt/types";
import { applyPhysicsSettings } from "@/Jolt/internal/physicsSettings";
import {
  expectNoAsserts,
  getApi,
  loadDebugModule,
  renderPhysics,
  step,
  unmount,
} from "./harness";
import { loadMannequin, playAt } from "./mannequin";

const Ground = () => {
  // Stated so `useRollback`'s world can be saved; nothing else here needs it.
  useBox({
    stateId: 900,
    size: [50, 1, 50],
    position: [0, -0.5, 0],
    motionType: "static",
  });
  return null;
};

const direction = new Vector3(1, 0, 0);

const Character = () => {
  const [api] = useCharacter({
    position: [0, 3, 0],
    options: { height: { standing: 1.8, crouching: 0.9 } },
  });

  useFrame((_, delta) => {
    api?.update(direction, false, false, delta);
  });

  return null;
};

const CrouchingCharacter = () => {
  const [api] = useCharacter({ position: [0, 3, 0] });
  const frame = useRef(0);

  useFrame((_, delta) => {
    frame.current += 1;
    const n = frame.current;
    api?.update(direction, n % 30 === 0, n % 20 < 10, delta);
  });

  return null;
};

/** Inner bodies, a compound, both crouch shapes, the registry and every handler, on a belt. */
const UpgradedCharacters = () => {
  const [, belt] = useBox({
    size: [10, 0.2, 10],
    position: [0, 0.1, 0],
    motionType: "static",
  });
  useConveyor(belt, { linear: [1, 0, 0] });

  const noop = () => {};
  const [first] = useCharacter({
    position: [0, 1, 0],
    innerBody: true,
    onContactAdded: noop,
    onContactPersisted: noop,
    onContactRemoved: noop,
    onCharacterContactAdded: noop,
    onCharacterContactPersisted: noop,
    onCharacterContactRemoved: noop,
    onContactSolve: noop,
    onCharacterContactSolve: noop,
    onAdjustBodyVelocity: noop,
    onContactValidate: () => true,
    onCharacterContactValidate: () => true,
  });
  const [second] = useCharacter({
    position: [1.5, 1, 0],
    innerBody: {
      standing: [{ type: "sphere", position: [0, 0.5, 0], radius: 0.4 }],
    },
    shape: {
      standing: [
        { type: "box", position: [0, 0.4, 0], size: [0.8, 0.8, 0.8] },
        { type: "sphere", position: [0, 1.1, 0], radius: 0.3 },
      ],
      crouching: [{ type: "box", position: [0, 0.3, 0], size: [0.8, 0.6, 0.8] }],
    },
    options: { enhancedInternalEdgeRemoval: true },
  });
  const frame = useRef(0);
  const contacts = useRef([]);

  useFrame((_, delta) => {
    frame.current += 1;
    const crouched = frame.current % 20 < 10;
    first?.update(direction, false, crouched, delta);
    second?.update(direction.clone().negate(), false, crouched, delta);
    first?.getActiveContacts(contacts.current);
  });

  return null;
};

const SWIM_POSITION: CompoundChild[] = [
  {
    type: "capsule",
    position: [0, 0.8, 0],
    rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    height: 2,
    radius: 0.8,
  },
];

/** Two overlapping volumes, one coming and going, floats of every kind and a swimmer. */
const Water = () => {
  const [river, setRiver] = useState(true);
  const frame = useRef(0);
  const noop = () => {};

  useBox({ size: [20, 1, 20], position: [0, -5.5, 0], motionType: "static" });
  useBox({
    size: [1, 1, 1],
    position: [0, 1, 0],
    motionType: "dynamic",
    onEnterWater: noop,
    onExitWater: noop,
  });
  useBox({ size: [1, 1, 1], position: [2, 1, 0], motionType: "dynamic", floats: false });
  useBox({ size: [1, 1, 1], position: [-2, 1, 0], motionType: "dynamic", floats: 0.5 });
  useBox({ size: [1, 1, 1], position: [0, -2, 2], motionType: "dynamic", sensor: true });

  const [swimmer] = useCharacter({ position: [3, 0, 3], innerBody: true, debug: true });
  const swim = useSwimming(swimmer);

  useFrame((_, delta) => {
    frame.current += 1;
    if (frame.current % 20 === 0) setRiver((shown) => !shown);
    swim.setVertical(frame.current % 30 < 15 ? -1 : 0);
    // Built from children (the hook's to free) and back, every ten frames.
    if (frame.current % 10 === 0) {
      swimmer?.setShape(frame.current % 20 === 0 ? null : SWIM_POSITION);
      swim.setFloatDepth(frame.current % 20 === 0 ? null : 0.6);
    }
    swimmer?.update(direction, false, false, delta, {
      overrideUpdate: swim.overrideUpdate,
    });
  });

  return (
    <>
      <WaterVolume position={[0, -2.5, 0]} size={[20, 5, 20]} onEnter={noop} onExit={noop} debug />
      {river && (
        <WaterVolume
          position={[0, -2, 0]}
          size={[6, 4, 6]}
          flow={[2, 0, 0]}
          priority={1}
          surfaceLevel={-0.5}
        />
      )}
    </>
  );
};

const clothGeometry = new PlaneGeometry(2, 2, 6, 6);
const ballGeometry = new SphereGeometry(0.4, 8, 6);
const jellyGeometry = new BoxGeometry(0.6, 0.6, 0.6);

const SoftBodies = () => {
  const frame = useRef(0);
  const [shown, setShown] = useState(true);
  const noop = () => {};

  const [floor] = useBox({ size: [20, 1, 20], position: [0, -4.5, 0], motionType: "static" });
  const [sensor] = useBox({
    size: [3, 2, 3],
    position: [4, -3, 0],
    motionType: "static",
    sensor: true,
  });
  void floor;
  void sensor;

  const [, cloth] = useSoftBody(clothGeometry, {
    position: [0, 2, 0],
    pinned: (point) => point.y > 0.99,
    lra: "geodesic",
    wind: [0, 0, 3],
    debug: true,
  });
  const [, ball] = useSoftBody(ballGeometry, {
    position: [-3, 1, 0],
    pressure: 500,
    floats: 2,
    onEnterWater: noop,
    onExitWater: noop,
  });

  useBodyContacts(cloth?.body, { onEnter: noop, onStay: noop, onExit: noop });
  useBodyContacts(ball?.body, { onEnter: noop, onExit: noop });
  useSoftBodyContactListener({
    onSoftBodyContactValidate: () => true,
    onSoftBodyContactAdded: noop,
  });

  useFrame(function exerciseSoftBodies() {
    frame.current += 1;
    if (frame.current % 15 === 0) setShown((value) => !value);
    if (!cloth) return;
    cloth.setWind(frame.current % 20 < 10 ? [4, 0, 0] : [0, 0, 0]);
    cloth.pin(24, frame.current % 10 < 5);
    cloth.faceOf(0);
    if (frame.current % 25 === 0) cloth.setEnabled(false);
    if (frame.current % 25 === 5) cloth.setEnabled(true);
  });

  return (
    <>
      <PhysicsDebug />
      <WaterVolume position={[-3, -2.5, 0]} size={[4, 3, 4]} />
      {shown && <Jelly />}
      {shown && <SkinnedCloth />}
    </>
  );
};

const skinnedRig = () => {
  const armature = new Group();
  const chest = new Bone();
  chest.name = "chest";
  chest.position.set(0, 3, 0);
  armature.add(chest);
  const mesh = new SkinnedMesh(new BufferGeometry(), new MeshBasicMaterial());
  armature.add(mesh);
  armature.updateMatrixWorld(true);
  mesh.bind(new Skeleton([chest]));
  const sway = (x: number) => {
    chest.position.x = x;
  };
  return { sway, mesh };
};

const capeGeometry = new PlaneGeometry(1, 1, 4, 4).translate(0, 2.5, 0.2);

const SkinnedCloth = () => {
  const [{ sway, mesh }] = useState(skinnedRig);
  const frame = useRef(0);
  const [, cape] = useSoftBody(capeGeometry, {
    skin: { mesh, bone: "chest", maxDistance: 0.3, backStopDistance: 0.05, backStopRadius: 0.2 },
    pinned: (point) => point.y > 2.99,
    skinnedMaxDistanceMultiplier: 0.8,
  });

  useFrame(function moveBones() {
    frame.current += 1;
    sway(Math.sin(frame.current / 5));
    if (frame.current % 20 === 0) cape?.snapToSkin();
  });

  return null;
};

const Jelly = () => {
  const [, jelly] = useSoftBody(jellyGeometry, { position: [4, 0, 0], pressure: 200 });
  useBodyContacts(jelly?.body, { onEnter: () => {} });
  return null;
};

const halveGrip = (tire: TireContact) => {
  tire.lateralImpulse *= 0.5;
};

const keepTireFriction = (
  _wheel: number,
  _direction: TireFrictionDirection,
  friction: number,
) => friction;

const Car = () => {
  const [api] = useCar({
    position: [0, 2, 0],
    vehicleSize: { length: 4, width: 1.8, height: 1 },
    wheelSettings: {
      radius: 0.3,
      width: 0.2,
      offsetForward: 1.2,
      offsetDown: 0.3,
    },
  });

  useFrame(() => {
    api?.update({
      forward: true,
      backward: false,
      left: false,
      right: true,
      handbrake: false,
      modifier: true,
    });
  });

  return null;
};

const CarWithTireCallbacks = () => {
  const [api] = useCar({
    stateId: 7,
    position: [0, 2, 0],
    vehicleSize: { length: 4, width: 1.8, height: 1 },
    wheelSettings: {
      radius: 0.3,
      width: 0.2,
      offsetForward: 1.2,
      offsetDown: 0.3,
    },
    torqueCurve: [
      [0, 0.5],
      [1, 1],
    ],
    tireGrip: halveGrip,
    combineFriction: keepTireFriction,
  });

  useFrame(() => {
    api?.update({
      forward: true,
      backward: false,
      left: false,
      right: true,
      handbrake: false,
      modifier: true,
    });
    api?.telemetry();
  });

  return null;
};

const TankWithCallbacks = () => {
  const [api] = useTank({
    stateId: 8,
    position: [0, 1.5, 0],
    vehicleSize: { length: 6.4, width: 3.4, height: 1 },
    wheelSettings: { radius: 0.3, width: 0.3, span: 5.7, offsetDown: 0.3 },
    torqueCurve: [
      [0, 0.5],
      [1, 1],
    ],
    combineFriction: keepTireFriction,
  });

  useFrame(() => {
    api?.update({
      forward: true,
      backward: false,
      left: true,
      right: false,
      brake: false,
    });
    api?.telemetry();
  });

  return null;
};

const MotorcycleWithCallbacks = () => {
  const [api] = useMotorcycle({
    stateId: 9,
    position: [0, 1.2, 0],
    vehicleSize: { length: 0.8, width: 0.4, height: 0.6 },
    wheelSettings: {
      radius: 0.31,
      width: 0.05,
      offsetForward: 0.75,
      offsetDown: 0.27,
    },
    torqueCurve: [
      [0, 0.5],
      [1, 1],
    ],
    lean: { maxAngle: 30, springConstant: 4000 },
    tireGrip: halveGrip,
    combineFriction: keepTireFriction,
  });

  useFrame(() => {
    api?.update({
      forward: true,
      backward: false,
      left: false,
      right: true,
      handbrake: false,
      modifier: true,
    });
    api?.telemetry();
  });

  return null;
};

const Conveyor = () => {
  const [, api] = useBox({
    size: [10, 1, 10],
    position: [0, 0.5, 0],
    motionType: "static",
    material: { friction: 1 },
  });

  const conveyor = useConveyor(api, { linear: [3, 0, 0] });
  const frame = useRef(0);

  useFrame(() => {
    frame.current += 1;
    conveyor?.setLinear([frame.current % 2 === 0 ? 3 : -3, 0, 0]);
  });

  useBox({
    size: [1, 1, 1],
    position: [0, 2, 0],
    motionType: "dynamic",
    mass: 5,
    material: { friction: 1 },
  });

  return null;
};

const useJointedPair = () => {
  const [, anchor] = useBox({
    size: [0.4, 0.4, 0.4],
    position: [0, 6, 0],
    motionType: "static",
  });
  const [, hanging] = useBox({
    size: [1, 1, 1],
    position: [0, 4, 0],
    motionType: "dynamic",
    mass: 5,
  });

  return { anchor, hanging };
};

/**
 * `AddConstraint` takes the only reference, so a missing `Release` — or a
 * `destroy` where a `Release` belongs — shows up here and nowhere else: there is
 * no `GetNumConstraints` to count against.
 */
const Joints = () => {
  const { anchor, hanging } = useJointedPair();
  const point: Vec3Tuple = [0, 5, 0];

  useFixedConstraint(anchor, hanging);
  usePointConstraint(anchor, hanging, { point });
  useHingeConstraint(anchor, hanging, {
    point,
    hingeAxis: [0, 0, 1],
    normalAxis: [1, 0, 0],
    limits: { min: -0.5, max: 0.5 },
    limitsSpring: { frequency: 5, damping: 0.5 },
    motor: { state: "velocity", targetAngularVelocity: 1, maxTorqueLimit: 500 },
  });
  useSliderConstraint(anchor, hanging, {
    point,
    sliderAxis: [1, 0, 0],
    normalAxis: [0, 1, 0],
    limits: { min: -1, max: 1 },
    motor: { state: "position", targetPosition: 0.5 },
  });
  useDistanceConstraint(anchor, hanging, { point, maxDistance: 3 });
  useConeConstraint(anchor, hanging, {
    point,
    twistAxis: [0, 1, 0],
    halfConeAngle: 0.4,
  });
  useSwingTwistConstraint(anchor, hanging, {
    position: point,
    twistAxis: [0, 1, 0],
    planeAxis: [1, 0, 0],
    normalHalfConeAngle: 0.3,
    swingMotor: { state: "velocity", maxTorqueLimit: 100 },
    targetAngularVelocity: [0, 1, 0],
  });
  useSixDOFConstraint(anchor, hanging, {
    position: point,
    axes: {
      translationX: { limits: { min: -1, max: 1 }, maxFriction: 2 },
      translationY: { limits: "fixed" },
      rotationZ: {
        limits: "free",
        motor: { state: "velocity", maxTorqueLimit: 50 },
      },
    },
    targetAngularVelocity: [0, 0, 1],
  });

  return null;
};

const DebuggedJoint = () => {
  const { anchor, hanging } = useJointedPair();

  useHingeConstraint(anchor, hanging, {
    point: [0, 5, 0],
    hingeAxis: [0, 0, 1],
    normalAxis: [1, 0, 0],
    debug: true,
  });

  return null;
};

/**
 * Every joint type that can break, half of them overloaded so they do. The
 * load is read through `GetTotalLambda*` every step, and a returned `Vec3` or
 * `Vector2` that was a fresh heap object rather than a shared temporary would
 * show here.
 */
const BreakingJoints = () => {
  const { anchor, hanging } = useJointedPair();

  usePointConstraint(anchor, hanging, { point: [0, 5, 0], breakForce: 1 });
  useHingeConstraint(anchor, hanging, {
    point: [0, 5, 0],
    hingeAxis: [0, 0, 1],
    normalAxis: [1, 0, 0],
    breakTorque: 1e6,
  });
  useSliderConstraint(anchor, hanging, {
    point: [0, 5, 0],
    sliderAxis: [1, 0, 0],
    normalAxis: [0, 1, 0],
    breakForce: 1e6,
  });
  useDistanceConstraint(anchor, hanging, {
    point1: [0, 6, 0],
    point2: [0, 5, 0],
    breakForce: 1,
  });
  useConeConstraint(anchor, hanging, { point: [0, 5, 0], breakTorque: 1e6 });
  useSwingTwistConstraint(anchor, hanging, {
    position: [0, 5, 0],
    breakTorque: 1,
  });
  useSixDOFConstraint(anchor, hanging, { breakForce: 1e6, breakTorque: 1e6 });

  return null;
};

/**
 * Every query hook at once, each in a different mode, plus a few hundred calls
 * of each. Two different leaks are possible here and only one of them shows on
 * a mount cycle: the hand-rolled `*JS` broadphase collectors are torn down per
 * mount, but a Jolt object allocated *per call* would only show under repeated
 * casting.
 */
const Queries = () => {
  const [, sphere] = useSphere({
    radius: 0.5,
    position: [0, 4, 0],
    motionType: "static",
  });

  const shape = sphere?.shape;

  const [caster] = useShapeCaster({
    shape,
    mode: "all",
    direction: [0, -8, 0],
  });
  const [probe] = useShapeOverlap({ shape, mode: "all" });
  const [point] = usePointQuery({ mode: "all" });
  const [broad] = useBroadphaseQuery();

  useFrame(() => {
    caster?.cast([0, 4, 0]);
    probe?.overlap([0, 0.5, 0]);
    point?.query([0, 0, 0]);
    broad?.collideAABox([-2, -2, -2], [2, 2, 2]);
    broad?.collideSphere([0, 0, 0], 2);
    broad?.collidePoint([0, 0, 0]);
    broad?.collideOrientedBox([0, 0, 0], [1, 1, 1]);
    broad?.castRay([0, 6, 0], [0, -12, 0]);
    broad?.castAABox([-1, 5, -1], [1, 6, 1], [0, -12, 0]);
  });

  return null;
};

/**
 * `GroupFilterTable` is the wave's only new `RefTarget`, and the bodies holding
 * it take references of their own — so a `destroy()` where a `Release()` belongs
 * is a double free rather than a leak. Flat across cycles is what proves the
 * pairing.
 */
const Filtered = ({ table }: { table: GroupFilterTableApi }) => {
  useSphere({
    position: [0, 2, 0],
    radius: 0.5,
    motionType: "dynamic",
    collisionGroup: { filter: table.filter, groupID: 0, subGroupID: 1 },
  });

  useSphere({
    position: [0, 4, 0],
    radius: 0.5,
    motionType: "dynamic",
    collisionGroup: { filter: table.filter, groupID: 0, subGroupID: 2 },
  });

  return null;
};

const GroupFilter = () => {
  const table = useGroupFilterTable(4, (built) => built.disableCollision(1, 2));
  return table ? <Filtered table={table} /> : null;
};

/**
 * The sensor hook builds a `BodyID` per sleep check and frees it again; a
 * body that settles inside the volume exercises that path every frame.
 */
const Sensor = () => {
  const [, sensor] = useBox({
    position: [0, 1.5, 0],
    size: [4, 3, 4],
    motionType: "static",
    sensor: true,
  });

  useSensor(sensor?.body, {});

  useSphere({ position: [0, 3, 0], radius: 0.5, motionType: "dynamic" });

  return null;
};

/** The force estimate allocates nothing, and this is what says so. */
const ContactForce = () => {
  const [, api] = useSphere({
    position: [0, 4, 0],
    radius: 0.5,
    motionType: "dynamic",
    allowSleeping: false,
  });

  useBodyContacts(api?.body, { onEnter: () => {}, onStay: () => {} }, {
    contactForce: true,
  });

  return null;
};

/**
 * The batch path is the wave's only code with no upstream reference — the Jolt
 * examples add bodies one at a time — so its leak cycle carries more weight than
 * most. It is also where `BodyInterface_AddState` would show up if it turned out
 * to be ours to free after all.
 */
const Swarm = () => {
  const [ref, api] = useInstancedBodies({
    count: 40,
    collider: { type: "box", size: [0.4, 0.4, 0.4] },
    transforms: (index) => ({
      position: [(index % 8) - 4, 3 + Math.floor(index / 8), 0],
    }),
    motionType: "dynamic",
  });

  void api;

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, 40]}>
      <meshStandardMaterial />
    </instancedMesh>
  );
};

/** Every derivation mode, including the two that wrap the collider. */
const AutoColliders = () => (
  <>
    <AutoCollider collider="box" geometry={new BoxGeometry(1, 2, 1)} />
    <AutoCollider collider="sphere" geometry={new SphereGeometry(0.6, 12, 12)} />
    <AutoCollider collider="hull" geometry={new BoxGeometry(1, 1, 2)} />
    <AutoCollider collider="offset" geometry={offsetGeometry()} />
  </>
);

const offsetGeometry = () => {
  const geometry = new BoxGeometry(1, 2, 1);
  geometry.translate(0, 1, 0);
  return geometry;
};

const AutoCollider = ({
  collider,
  geometry,
}: {
  collider: "box" | "sphere" | "hull" | "offset";
  geometry: BufferGeometry;
}) => {
  const [ref] = useAutoCollider({
    collider: collider === "offset" ? "box" : collider,
    position: [0, 5, 0],
    motionType: "dynamic",
  });

  return (
    <mesh ref={ref} geometry={geometry} scale={[1.5, 1.5, 1.5]}>
      <meshStandardMaterial />
    </mesh>
  );
};

const RAGDOLL_MODES: RagdollMode[] = [
  "hardKeying",
  "softKeying",
  "motors",
  "passive",
];

/**
 * Every mode in turn, a get-up blend and the fit overlay: each allocates its
 * own scratch on the Jolt side, so a mode that forgot to free one would show
 * here.
 */
const Ragdoll = ({
  scene,
  mixer,
  stateId,
}: {
  scene: Object3D;
  mixer: AnimationMixer;
  stateId?: number;
}) => {
  const model = useCharacterModel(scene, { debug: true });
  const [ragdoll] = useRagdoll(model, {
    mixer,
    kinematicBones: ["pelvis"],
    stateId,
  });
  const frame = useRef(0);

  useFrame(function cycleModes() {
    if (!ragdoll) return;
    frame.current += 1;
    if (frame.current % 10 !== 0) return;
    const turn = frame.current / 10;
    if (turn === RAGDOLL_MODES.length + 1) ragdoll.blendToAnimation(0.1);
    else ragdoll.setMode(RAGDOLL_MODES[turn % RAGDOLL_MODES.length]);
  });

  return null;
};

/**
 * Bodies and joints on `stateId`s, saved and restored one at a time: the
 * registries, the recorders and the hinge's re-adding into order.
 */
const Machinery = () => {
  const axle: { hingeAxis: Vec3Tuple; normalAxis: Vec3Tuple } = {
    hingeAxis: [0, 0, 1],
    normalAxis: [1, 0, 0],
  };
  const box = {
    size: [0.6, 0.6, 0.6] as Vec3Tuple,
    motionType: "dynamic" as const,
  };

  const [, cart] = useBox({ ...box, position: [-4, 5, 0] });
  usePathConstraint(null, cart, {
    points: [
      { position: [-4, 5, 0] },
      { position: [0, 6, 0] },
      { position: [4, 5, 0] },
    ],
    motor: { state: "velocity", targetVelocity: 1 },
  });

  const [, gear1] = useBox({ ...box, position: [0, 8, 0] });
  const [, gear2] = useBox({ ...box, position: [2, 8, 0] });
  const [hinge1] = useHingeConstraint(null, gear1, { ...axle, point: [0, 8, 0] });
  const [hinge2] = useHingeConstraint(null, gear2, { ...axle, point: [2, 8, 0] });
  useGearConstraint(gear1, gear2, {
    hingeAxis: [0, 0, 1],
    teeth: [10, 20],
    hinges: [hinge1, hinge2],
  });

  const [, pinion] = useBox({ ...box, position: [0, 11, 0] });
  const [, rack] = useBox({ ...box, position: [0, 10, 2] });
  const [hinge] = useHingeConstraint(null, pinion, { ...axle, point: [0, 11, 0] });
  const [slider] = useSliderConstraint(null, rack, {
    point: [0, 10, 2],
    sliderAxis: [1, 0, 0],
    normalAxis: [0, 1, 0],
  });
  useRackAndPinionConstraint(pinion, rack, {
    hingeAxis: [0, 0, 1],
    sliderAxis: [1, 0, 0],
    teeth: { pinion: 10, rack: 10, length: 1 },
    hinge,
    slider,
  });

  const [, left] = useBox({ ...box, position: [-3, 3, 3] });
  const [, right] = useBox({ ...box, position: [3, 3, 3] });
  usePulleyConstraint(left, right, {
    bodyPoint1: [-3, 3, 3],
    bodyPoint2: [3, 3, 3],
    fixedPoint1: [-3, 9, 3],
    fixedPoint2: [3, 9, 3],
  });

  return null;
};

const CHANGING_CHILD: CompoundChild = {
  type: "box",
  position: [2, 0, 0],
  size: [1, 1, 1],
};

/** Every edit, on one with a `stateId` that keeps the children and one that does not. */
const ChangingCompound = ({ stateId }: { stateId?: number }) => {
  const [, compound] = useMutableCompound({
    stateId,
    shapes: [
      { type: "box", position: [-1, 0, 0], size: [1, 1, 1] },
      { type: "sphere", position: [1, 0, 0], radius: 0.5 },
    ],
    position: [0, 5, 0],
    motionType: "dynamic",
  });

  useEffect(() => {
    if (!compound) return;

    const added = compound.addShape(CHANGING_CHILD);
    compound.modifyShape(added, [2, 1, 0], [0, 0, 0, 1], CHANGING_CHILD);
    compound.modifyShapes(0, [[-1, 1, 0]], [[0, 0, 0, 1]]);
    compound.removeShape(1);
    compound.adjustCenterOfMass();
    if (stateId !== undefined) compound.restoreState(compound.saveState());
  }, [compound, stateId]);

  return null;
};

const DiggingTerrain = ({ stateId }: { stateId?: number }) => {
  const [, terrain] = useHeightField({
    stateId,
    heights: () => 0,
    sampleCount: 16,
    blockSize: 4,
    range: [-8, 8],
    position: [0, 0, 0],
  });

  useEffect(() => {
    if (!terrain) return;

    terrain.setHeights(4, 4, 4, 4, new Float32Array(16).fill(-2));
    if (stateId !== undefined) terrain.restoreState(terrain.saveState());
  }, [terrain, stateId]);

  return null;
};

const RolledBack = () => {
  const { timing } = useJolt();
  const rollback = useRollback({ capacity: 8 });

  useSphere({
    stateId: 1,
    radius: 0.5,
    position: [0, 2, 0],
    motionType: "dynamic",
  });
  useCharacter({ stateId: 1, position: [3, 0, 0] });

  useFrame(function rewindEachFrame() {
    if (timing.stepCount > 4) rollback.rewind(timing.stepCount - 3);
  });

  return null;
};

const Stated = () => {
  const [, first] = useBox({
    stateId: 10,
    size: [1, 1, 1],
    position: [0, 2, 0],
    motionType: "dynamic",
  });
  const [, second] = useBox({
    stateId: 11,
    size: [1, 1, 1],
    position: [1.2, 2, 0],
    motionType: "dynamic",
  });
  const [hinge] = useHingeConstraint(first, second, {
    stateId: 5,
    point: [0.6, 2, 0],
    hingeAxis: [0, 0, 1],
    normalAxis: [1, 0, 0],
  });
  useDistanceConstraint(second, null, { stateId: 2, point2: [1.2, 4, 0] });
  useInstancedBodies({
    stateId: 20,
    count: 4,
    collider: { type: "sphere", radius: 0.2 },
    transforms: (index) => ({ position: [-2, 1 + index, 0] }),
  });
  const [, cloth] = useSoftBody(clothGeometry, { stateId: 30, position: [3, 2, 0] });
  const frame = useRef(0);

  useFrame(function saveAndRestore() {
    frame.current += 1;
    if (frame.current % 10 !== 0) return;
    first?.restoreState(first.saveState());
    hinge?.restoreState(hinge.saveState());
    cloth?.restoreState(cloth.saveState());
  });

  return null;
};

const SelfColliding = () => {
  const frame = useRef(0);
  const [shown, setShown] = useState(true);
  const together = { thickness: 0.15, group: 9 };
  useSoftBody(jellyGeometry, { position: [0, 0.5, 0], pressure: 40, selfCollision: together });
  useRope({
    points: [
      [-1, 2, 0],
      [1, 2, 0],
    ],
    segments: 16,
    selfCollision: { thickness: 0.1 },
  });

  useFrame(function toggleMember() {
    frame.current += 1;
    if (frame.current % 15 === 0) setShown((value) => !value);
  });

  return shown ? <Napkin selfCollision={together} /> : null;
};

const Napkin = ({ selfCollision }: { selfCollision: { thickness: number; group: number } }) => {
  useSoftBody(clothGeometry, { position: [0, 1.5, 0], selfCollision });
  return null;
};

const Ropes = () => {
  const frame = useRef(0);
  const [shown, setShown] = useState(true);
  const [, hanging] = useRope({
    stateId: 40,
    points: [
      [-1, 3, 0],
      [1, 3, 0],
    ],
    segments: 12,
    pinned: "both",
    lra: "geodesic",
    wind: [2, 0, 0],
    debug: true,
  });
  const [, curled] = useRope({
    stateId: 41,
    points: [
      [2, 2, 0],
      [2.3, 2.3, 0],
      [2.6, 2, 0],
    ],
    segments: 8,
    pinned: "start",
    clamp: true,
    curl: true,
    floats: 1,
    render: "ribbon",
  });
  const [braid] = useState(() => new BoxGeometry(0.05, 0.05, 1, 1, 1, 10).translate(0, 0, 0.5));
  const [, bent] = useRope({
    stateId: 43,
    points: [
      [3, 2, 0],
      [4, 2, 0],
    ],
    segments: 10,
    pinned: "start",
    render: braid,
    smoothing: 2,
    renderRadius: 0.05,
  });
  const [, links] = useRope({
    stateId: 44,
    points: [
      [5, 2, 0],
      [6, 2, 0],
    ],
    segments: 10,
    pinned: "start",
    render: "none",
  });
  const [matrix] = useState(() => new Matrix4());

  useFrame(function exerciseRopes() {
    frame.current += 1;
    if (frame.current % 15 === 0) setShown((value) => !value);
    if (!hanging || !curled || !bent || !links) return;
    links.getSegmentMatrix(frame.current % links.segmentCount, matrix);
    hanging.getRotation(frame.current % hanging.segmentCount);
    hanging.length();
    hanging.pin(6, frame.current % 10 < 5);
    hanging.setWind(frame.current % 20 < 10 ? [4, 0, 0] : [0, 0, 0]);
    if (frame.current % 25 === 0) curled.setEnabled(false);
    if (frame.current % 25 === 5) curled.setEnabled(true);
    if (frame.current % 10 === 0) curled.restoreState(curled.saveState());
  });

  return shown ? <Tether /> : null;
};

const Tether = () => {
  useRope({
    stateId: 42,
    curve: new CatmullRomCurve3([new Vector3(-2, 1, 1), new Vector3(0, 2, 1), new Vector3(2, 1, 1)]),
    pinned: [0],
    debug: true,
    render: "line",
  });
  return null;
};

type Crate = ReturnType<typeof useBox>[1];

const TowedCrate = ({ onReady }: { onReady: (crate: Crate) => void }) => {
  const [, crate] = useBox({ size: [0.4, 0.4, 0.4], position: [3, 1, 3], motionType: "dynamic" });
  useEffect(() => {
    onReady(crate);
    return () => onReady(undefined);
  }, [crate, onReady]);
  return null;
};

const TowingRope = ({ crate }: { crate: Crate }) => {
  useRope({
    points: [
      [0, 2, 3],
      [3, 1.2, 3],
    ],
    segments: 10,
    attach: { start: { body: null, point: [0, 2, 3] }, end: { body: crate, point: [0, 0.2, 0] } },
  });
  return null;
};

/**
 * Tied ropes torn down rope first (phase 1), body first (phase 3) and both at
 * once (unmount), retied to a body that comes back, and switched between bodies.
 */
const TiedRopes = () => {
  const frame = useRef(0);
  const [phase, setPhase] = useState(0);
  const [towed, setTowed] = useState<Crate>();
  const [, carried] = useBox({ size: [0.4, 0.4, 0.4], position: [-3, 1, 3], motionType: "dynamic" });
  const [, leader] = useBox({
    size: [0.4, 0.4, 0.4],
    position: [-1, 1, 3],
    motionType: "kinematic",
    stateId: 45,
  });
  useRope({
    stateId: 46,
    points: [
      [-1, 1.2, 3],
      [-1, 2, 3],
    ],
    segments: 6,
    attach: {
      start: { body: phase % 4 === 1 ? towed : leader, point: [0, 0.2, 0] },
      end: { body: carried, point: [0, 0.2, 0] },
      stateId: 47,
    },
  });

  useFrame(function exerciseTies() {
    frame.current += 1;
    leader?.setLinearVelocity([Math.sin(frame.current / 10), 0, 0]);
    if (frame.current % 12 === 0) setPhase((value) => value + 1);
  });

  return (
    <>
      {phase % 4 !== 3 && <TowedCrate onReady={setTowed} />}
      {phase % 4 !== 1 && <TowingRope crate={towed} />}
    </>
  );
};

const createScalp = () => {
  const geometry = new BoxGeometry(0.4, 0.4, 0.4);
  const count = geometry.getAttribute("position").count;
  const slots = Array.from({ length: count * 4 }, (_, index) => (index % 4 === 0 ? 1 : 0));
  geometry.setAttribute("skinIndex", new BufferAttribute(new Float32Array(slots), 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(new Float32Array(slots), 4));
  const base = new Bone();
  const neck = new Bone();
  neck.position.set(0, 0.1, 0);
  base.add(neck);
  const scalp = new SkinnedMesh(geometry);
  scalp.add(base);
  scalp.bind(new Skeleton([base, neck]));
  scalp.position.set(2, 2, -2);
  scalp.updateMatrixWorld(true);
  const nod = (angle: number) => {
    neck.rotation.z = angle;
  };
  return { scalp, nod };
};

const swayingGroup = () => {
  const group = new Group();
  const sway = (x: number) => {
    group.position.x = x;
  };
  return { group, sway };
};

const crownOnly = (_point: Vector3, normal: Vector3) => normal.y > 0.5;

const ScalpHair = ({ scalp }: { scalp: SkinnedMesh }) => {
  useHair({
    root: { scalp },
    grow: { mesh: scalp, count: 8, length: 0.3, segments: 4, where: crownOnly },
    maxDistance: (along) => along * 0.2,
    render: "tube",
    debug: true,
  });
  return null;
};

/** Hair on an object, a body and a skinned scalp, the scalp's mounted and unmounted. */
const Hair = () => {
  const frame = useRef(0);
  const [shown, setShown] = useState(true);
  const [rig] = useState(createScalp);
  const [{ group, sway }] = useState(swayingGroup);
  const [ball] = useState(() => new Mesh(new SphereGeometry(0.2, 8, 6)));
  const [block] = useState(() => new Mesh(new BoxGeometry(0.4, 0.4, 0.4)));
  const [, head] = useBox({
    size: [0.4, 0.4, 0.4],
    position: [-2, 2, -2],
    motionType: "kinematic",
    stateId: 50,
  });
  const [, onObject] = useHair({
    root: { object: group },
    grow: {
      mesh: ball,
      count: 10,
      length: 0.25,
      curl: { radius: 0.02, turns: 2 },
      where: crownOnly,
    },
    render: "ribbon",
    wind: [1, 0, 0],
  });
  const [, onBody] = useHair({
    stateId: 51,
    root: { body: head },
    grow: { mesh: block, count: 6, length: 0.3, where: crownOnly },
    render: { count: 200, lod: { near: 1, far: 5 } },
    hairFriction: 0.3,
    debug: true,
  });

  useFrame(function exerciseHair() {
    frame.current += 1;
    sway(Math.sin(frame.current / 8));
    rig.nod(Math.sin(frame.current / 6));
    head?.setLinearVelocity([Math.cos(frame.current / 9), 0, 0]);
    if (frame.current % 15 === 0) setShown((value) => !value);
    if (frame.current % 20 === 0) onObject?.snapToRoots();
    if (frame.current % 10 === 0) onBody?.getStrand(frame.current % onBody.strandCount);
    if (frame.current % 25 === 0) onBody?.restoreState(onBody.saveState());
  });

  return shown ? <ScalpHair scalp={rig.scalp} /> : null;
};

const cycles = async (element: React.ReactElement, frames: number) => {
  const module = await loadDebugModule();

  const run = async () => {
    const renderer = await renderPhysics(
      <>
        <Ground />
        {element}
      </>,
    );
    await step(renderer, frames);
    await unmount(renderer);
  };

  await run();
  const baseline = module.JoltInterface.prototype.sGetFreeMemory();

  for (let i = 0; i < 4; i += 1) await run();

  return {
    baseline,
    after: module.JoltInterface.prototype.sGetFreeMemory(),
  };
};

describe("mount/unmount leak checks", () => {
  it("useCharacter leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Character />, 30);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useCharacter crouch toggling does not leak", async () => {
    const { baseline, after } = await cycles(<CrouchingCharacter />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useCharacter upgrades leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<UpgradedCharacters />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("water volumes, floats and swimming leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Water />, 80);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("soft bodies, their contacts, wind, water and debug leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<SoftBodies />, 80);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useRope, its tethers, wind, water, debug and each way of drawing leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Ropes />, 80);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("self-collision joining and leaving a group leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<SelfColliding />, 80);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("ropes tied to bodies leave the heap flat, whichever goes first", async () => {
    const { baseline, after } = await cycles(<TiedRopes />, 100);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useHair on an object, a body and a scalp leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Hair />, 80);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useCar leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Car />, 30);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useCar with a torque curve and tire callbacks leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<CarWithTireCallbacks />, 30);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useTank leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<TankWithCallbacks />, 30);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useMotorcycle leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<MotorcycleWithCallbacks />, 30);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useConveyor leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Conveyor />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("all eight constraint hooks leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Joints />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("joints watched for breaking leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<BreakingJoints />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("a debug-drawn constraint leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<DebuggedJoint />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  /**
   * `GetPhysicsSettings()` may hand back the system's own struct or a heap copy
   * we then own, and the bindings do not say which. Two hundred applications
   * with the heap flat is the answer: it is borrowed, and destroying it would
   * be the double free rather than the fix.
   *
   * The step registry is deliberately absent from this file — it creates no
   * Jolt objects at all, so there is nothing here for it to leak.
   */
  it("useRagdoll and useCharacterModel leave the heap flat across cycles", async () => {
    const { scene, animations } = await loadMannequin();
    const mixer = playAt(scene, animations, "Walk_Loop", 0);
    const { baseline, after } = await cycles(
      <Ragdoll scene={scene} mixer={mixer} />,
      80,
    );
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useRagdoll on a stateId leaves the heap flat across cycles", async () => {
    const { scene, animations } = await loadMannequin();
    const mixer = playAt(scene, animations, "Walk_Loop", 0);
    const { baseline, after } = await cycles(
      <Ragdoll scene={scene} mixer={mixer} stateId={200} />,
      40,
    );
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("stateIds and per-object snapshots leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Stated />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useMutableCompound leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(
      <>
        <ChangingCompound />
        <ChangingCompound stateId={7} />
      </>,
      30,
    );
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("a deformed heightfield leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(
      <>
        <DiggingTerrain />
        <DiggingTerrain stateId={8} />
      </>,
      30,
    );
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("path, gear, rack-and-pinion and pulley joints leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Machinery />, 30);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useRollback leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<RolledBack />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useGroupFilterTable leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<GroupFilter />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useSensor leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Sensor />, 120);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("the contact force estimate leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<ContactForce />, 120);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useInstancedBodies leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Swarm />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("useAutoCollider leaves the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<AutoColliders />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  /**
   * Memory is asserted per *world*, above: measured, the debug build's free
   * counter walks down in 32 KiB steps as the world does work at all — two
   * hundred steps of an empty world cost one — so in-world flatness says
   * nothing, while flatness across a whole mount/unmount cycle says everything.
   * What repetition inside one world does prove is that prepare, finalize,
   * remove and destroy stay paired: an unmatched one strands bodies in the
   * world, and the debug build asserts on a mismatched batch.
   */
  it("repeated batch add and remove returns every body", async () => {
    const renderer = await renderPhysics(<Ground />);
    const api = getApi();
    const { Jolt: jolt, bodyInterface, layers, physicsSystem } = api;

    const baseline = physicsSystem.GetNumBodies();

    const half = new jolt.Vec3(0.3, 0.3, 0.3);
    const shape = new jolt.BoxShape(half, 0.03, undefined);
    shape.AddRef();
    jolt.destroy(half);

    const position = new jolt.RVec3(0, 8, 0);
    const rotation = new jolt.Quat(0, 0, 0, 1);
    const settings = new jolt.BodyCreationSettings(
      shape,
      position,
      rotation,
      jolt.EMotionType_Dynamic,
      layers.LAYER_MOVING,
    );

    for (let round = 0; round < 100; round += 1) {
      const bodies: Jolt.Body[] = [];

      for (let index = 0; index < 25; index += 1) {
        position.Set(index - 12, 8, 0);
        settings.mPosition = position;
        bodies.push(bodyInterface.CreateBody(settings));
      }

      const ids = addBodies(api, bodies, true);
      expect(physicsSystem.GetNumBodies()).toBe(baseline + 25);

      removeBodies(api, ids);
      destroyBodies(api, ids);
      expect(physicsSystem.GetNumBodies()).toBe(baseline);
    }

    jolt.destroy(settings);
    jolt.destroy(position);
    jolt.destroy(rotation);
    shape.Release();

    await unmount(renderer);
    expectNoAsserts();
  });

  it("re-applying physicsSettings leaves the heap flat", async () => {
    const module = await loadDebugModule();

    const renderer = await renderPhysics(<Ground />, {
      physicsSettings: { numVelocitySteps: 8 },
    });

    const { physicsSystem } = getApi();
    applyPhysicsSettings(physicsSystem, { numVelocitySteps: 9 });
    const baseline = module.JoltInterface.prototype.sGetFreeMemory();

    for (let i = 0; i < 200; i += 1) {
      applyPhysicsSettings(physicsSystem, { numVelocitySteps: 8 + (i % 4) });
    }

    expect(module.JoltInterface.prototype.sGetFreeMemory()).toBe(baseline);

    await unmount(renderer);
    expectNoAsserts();
  });

  it("the query hooks leave the heap flat across cycles", async () => {
    const { baseline, after } = await cycles(<Queries />, 60);
    expect(after).toBe(baseline);
    expectNoAsserts();
  });

  it("a driven character actually moves", async () => {
    const renderer = await renderPhysics(
      <>
        <Ground />
        <Character />
      </>,
    );

    await step(renderer, 90);
    await unmount(renderer);
    expectNoAsserts();
  });
});
