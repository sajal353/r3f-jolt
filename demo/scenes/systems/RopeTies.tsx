import { useState } from "react";
import { useFrame } from "@react-three/fiber";
import { useBox } from "@/Jolt/useBox";
import { useCylinder } from "@/Jolt/useCylinder";
import { usePulleyConstraint } from "@/Jolt/usePulleyConstraint";
import { useRope, type RopeApi } from "@/Jolt/useRope";
import type { Vec3Tuple } from "@/Jolt/types";
import { Controls, Floor, Tag } from "../../shared/Stage";
import { tilt } from "../../shared/helpers";

const PULLEY_X = -4;
const PULLEY_Y = 4;
const PULLEY_RADIUS = 0.5;
const ROPE_RADIUS = 0.03;
/** The whole rope: a vertex weighs 1 kg by default, heavy enough to shove a crate about. */
const ROPE_MASS = 0.4;
/** The rope's path round the wheel, at its centre line. */
const WRAP = PULLEY_RADIUS + ROPE_RADIUS;
const WEIGHT = 0.5;
const WEIGHT_TOP: Vec3Tuple = [0, WEIGHT / 2, 0];
const LEFT_HANG = 2.4;
const RIGHT_HANG = 1.6;
const TUG = 6;

const MAST_X = 2;
const BOOM_LENGTH = 2.6;
const BOOM_DOWN = 3.6;
const BOOM_UP = 5.6;
const BOOM_SPEED = 1.2;
/** The boom's far end, in the boom's own space. */
const TIP: Vec3Tuple = [BOOM_LENGTH / 2, -0.1, 0];
const TIP_X = MAST_X + BOOM_LENGTH;
const HOIST = 3.4;
const CRATE = 0.5;
const CRATE_TOP: Vec3Tuple = [0, CRATE / 2, 0];
/** All within the hoist's reach while the boom is down. */
const CRATES: Vec3Tuple[] = [
  [TIP_X - 1, CRATE / 2, 0.8],
  [TIP_X, CRATE / 2, 1.1],
  [TIP_X + 1, CRATE / 2, 0.8],
];

/** Down one side, over the top of the wheel, down the other. */
const pulleyRope = (): Vec3Tuple[] => {
  const left = PULLEY_X - WRAP;
  const right = PULLEY_X + WRAP;
  const arc: Vec3Tuple[] = Array.from({ length: 9 }, (_, index) => {
    const angle = Math.PI - (Math.PI * index) / 8;
    return [PULLEY_X + Math.cos(angle) * WRAP, PULLEY_Y + Math.sin(angle) * WRAP, 0];
  });
  return [[left, PULLEY_Y - LEFT_HANG, 0], ...arc, [right, PULLEY_Y - RIGHT_HANG, 0]];
};

const RopeMesh = ({ rope, color }: { rope: RopeApi | undefined; color: string }) =>
  rope ? (
    <mesh geometry={rope.geometry} castShadow>
      <meshStandardMaterial color={color} roughness={0.7} />
    </mesh>
  ) : null;

const Wheel = () => {
  const turned = tilt([1, 0, 0], Math.PI / 2);
  const [ref] = useCylinder({
    position: [PULLEY_X, PULLEY_Y, 0],
    rotation: turned,
    radius: PULLEY_RADIUS,
    height: 0.3,
    motionType: "static",
    material: { friction: 0 },
  });
  return (
    <>
      <mesh ref={ref} castShadow>
        <cylinderGeometry args={[PULLEY_RADIUS, PULLEY_RADIUS, 0.3, 32]} />
        <meshStandardMaterial color="#7f8c8d" metalness={0.5} roughness={0.4} />
      </mesh>
      <mesh position={[PULLEY_X, PULLEY_Y / 2, -0.3]} castShadow>
        <boxGeometry args={[0.15, PULLEY_Y, 0.15]} />
        <meshStandardMaterial color="#6d4c41" />
      </mesh>
    </>
  );
};

const useWeight = (x: number, hang: number) =>
  useBox({
    position: [x, PULLEY_Y - hang - WEIGHT / 2, 0],
    size: [WEIGHT, WEIGHT, WEIGHT],
    motionType: "dynamic",
    mass: 3,
    linearDamping: 0.6,
    angularDamping: 2,
  });

/**
 * The rope only follows its ends; the pulley constraint carries the weight,
 * at the length of the rope's two straight runs.
 */
const Pulley = () => {
  const [leftRef, left] = useWeight(PULLEY_X - WRAP, LEFT_HANG);
  const [rightRef, right] = useWeight(PULLEY_X + WRAP, RIGHT_HANG);
  const [ropeRef, rope] = useRope({
    points: pulleyRope(),
    segments: 40,
    radius: ROPE_RADIUS,
    mass: ROPE_MASS,
    bendCompliance: 1,
    iterations: 12,
    friction: 0,
    smoothing: 1,
    attach: {
      start: { body: left, point: WEIGHT_TOP },
      end: { body: right, point: WEIGHT_TOP },
      pull: false,
    },
  });
  usePulleyConstraint(left, right, {
    space: "local",
    bodyPoint: WEIGHT_TOP,
    fixedPoint1: [PULLEY_X - WRAP, PULLEY_Y, 0],
    fixedPoint2: [PULLEY_X + WRAP, PULLEY_Y, 0],
    maxLength: LEFT_HANG + RIGHT_HANG,
  });

  return (
    <>
      <Wheel />
      <mesh ref={leftRef} castShadow>
        <boxGeometry args={[WEIGHT, WEIGHT, WEIGHT]} />
        <meshStandardMaterial color="#2c6fbb" />
      </mesh>
      <mesh ref={rightRef} castShadow>
        <boxGeometry args={[WEIGHT, WEIGHT, WEIGHT]} />
        <meshStandardMaterial color="#c0392b" />
      </mesh>
      <group ref={ropeRef}>
        <RopeMesh rope={rope} color="#d9c7a3" />
      </group>
      <Tag position={[PULLEY_X, PULLEY_Y + 1, 0]}>pull: false · pulley</Tag>
      <Controls position={[PULLEY_X, -0.6, 2]}>
        <button onClick={() => left?.applyImpulse([0, -TUG, 0])}>tug blue</button>
        <button onClick={() => right?.applyImpulse([0, -TUG, 0])}>tug red</button>
      </Controls>
    </>
  );
};

type CrateApi = ReturnType<typeof useBox>[1];

const Crate = ({ position, onPick }: { position: Vec3Tuple; onPick: (crate: CrateApi) => void }) => {
  const [ref, crate] = useBox({
    position,
    size: [CRATE, CRATE, CRATE],
    motionType: "dynamic",
    mass: 6,
  });
  return (
    <mesh
      ref={ref}
      castShadow
      onPointerDown={(event) => {
        event.stopPropagation();
        onPick(crate);
      }}
    >
      <boxGeometry args={[CRATE, CRATE, CRATE]} />
      <meshStandardMaterial color="#b7791f" />
    </mesh>
  );
};

const MAST_SIZE: Vec3Tuple = [0.2, BOOM_UP + 0.4, 0.2];

const Mast = () => {
  const [ref] = useBox({
    position: [MAST_X - 0.1, MAST_SIZE[1] / 2, -0.2],
    size: MAST_SIZE,
    motionType: "static",
  });
  return (
    <mesh ref={ref} castShadow>
      <boxGeometry args={MAST_SIZE} />
      <meshStandardMaterial color="#6d4c41" />
    </mesh>
  );
};

/**
 * The hoist is tied to a kinematic boom at the top, and at the bottom to the
 * crate clicked, or to nothing. Raising the boom lifts the crate.
 */
const Crane = () => {
  const [raised, setRaised] = useState(false);
  const [hooked, setHooked] = useState<CrateApi>();
  const [boomRef, boom] = useBox({
    position: [MAST_X + BOOM_LENGTH / 2, BOOM_DOWN, 0],
    size: [BOOM_LENGTH, 0.2, 0.2],
    motionType: "kinematic",
  });
  const [ropeRef, rope] = useRope({
    points: [
      [TIP_X, BOOM_DOWN + TIP[1], 0],
      [TIP_X, BOOM_DOWN + TIP[1] - HOIST, 0],
    ],
    segments: 20,
    radius: ROPE_RADIUS,
    mass: ROPE_MASS,
    iterations: 10,
    attach: {
      start: { body: boom, point: TIP },
      end: hooked && { body: hooked, point: CRATE_TOP },
    },
  });

  useFrame(function driveBoom() {
    if (!boom) return;
    const height = boom.body.GetPosition().GetY();
    const gap = (raised ? BOOM_UP : BOOM_DOWN) - height;
    boom.setLinearVelocity([0, Math.max(-BOOM_SPEED, Math.min(BOOM_SPEED, gap * 3)), 0]);
  });

  return (
    <>
      <mesh ref={boomRef} castShadow>
        <boxGeometry args={[BOOM_LENGTH, 0.2, 0.2]} />
        <meshStandardMaterial color="#d4a017" />
      </mesh>
      <Mast />
      {CRATES.map((position, index) => (
        <Crate
          key={index}
          position={position}
          onPick={(crate) => {
            if (!raised) setHooked(crate);
          }}
        />
      ))}
      <group ref={ropeRef}>
        <RopeMesh rope={rope} color="#d9c7a3" />
      </group>
      <Tag position={[TIP_X, BOOM_UP + 0.8, 0]}>click a crate, then lift</Tag>
      <Controls position={[TIP_X, -0.6, 2]}>
        <button onClick={() => setRaised((value) => !value)}>{raised ? "lower" : "lift"}</button>
        <button onClick={() => setHooked(undefined)}>let go</button>
      </Controls>
    </>
  );
};

export const RopeTies = () => (
  <>
    <Floor />
    <Pulley />
    <Crane />
  </>
);
