import { useRef } from "react";
import { Group } from "three";
import { useFrame } from "@react-three/fiber";
import { KeyboardControls, useKeyboardControls } from "@react-three/drei";
import { useBox } from "@/Jolt/useBox";
import { useCar, type CarApi } from "@/Jolt/useCar";
import { useRope } from "@/Jolt/useRope";
import type { QuatTuple, Vec3Tuple } from "@/Jolt/types";
import { Floor } from "../../shared/Stage";
import { useFollowCamera, useResetKey, VEHICLE_KEYS } from "../../shared/vehicleHud";

const ARENA = 80;
const FACING: QuatTuple = [0, 0, 0, 1];
const LEADER_SPAWN: Vec3Tuple = [0, 1.2, 4];
const TOWED_SPAWN: Vec3Tuple = [0, 1.2, -2.5];
const CAMERA_OFFSET: Vec3Tuple = [11, 11, -15];
const HALF_LENGTH = 2;
/** Just off each bumper, so the cable's first segment clears the body it is tied to. */
const LEADER_HITCH: Vec3Tuple = [0, -0.2, -HALF_LENGTH - 0.08];
const TOWED_HITCH: Vec3Tuple = [0, -0.2, HALF_LENGTH + 0.08];
const CABLE_SAG = 0.6;
const IDLE = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  handbrake: false,
  modifier: false,
};

const hitchInWorld = (spawn: Vec3Tuple, hitch: Vec3Tuple): Vec3Tuple => [
  spawn[0] + hitch[0],
  spawn[1] + hitch[1],
  spawn[2] + hitch[2],
];

const CarModel = ({
  color,
  bodyRef,
  wheelRefs,
}: {
  color: string;
  bodyRef: React.RefObject<Group | null>;
  wheelRefs: React.RefObject<(Group | null)[]>;
}) => (
  <group ref={bodyRef}>
    <mesh castShadow>
      <boxGeometry args={[1.8, 1, HALF_LENGTH * 2]} />
      <meshStandardMaterial color={color} />
    </mesh>
    {[0, 1, 2, 3].map((index) => (
      <group
        key={index}
        ref={(node) => {
          wheelRefs.current[index] = node;
        }}
      >
        <mesh castShadow>
          <cylinderGeometry args={[0.35, 0.35, 0.28, 20]} />
          <meshStandardMaterial color="#1a1a1a" />
        </mesh>
      </group>
    ))}
  </group>
);

const useTowCar = (spawn: Vec3Tuple) =>
  useCar({
    position: spawn,
    rotation: FACING,
    vehicleSize: { length: HALF_LENGTH * 2, width: 1.8, height: 1 },
    wheelSettings: { radius: 0.35, width: 0.28, offsetForward: 1.4, offsetDown: 0.3 },
  });

/** Copies the stepped car onto its model. */
const useCarModel = (car: CarApi | undefined) => {
  const bodyRef = useRef<Group>(null);
  const wheelRefs = useRef<(Group | null)[]>([]);

  const show = (state: ReturnType<CarApi["update"]>) => {
    bodyRef.current?.position.copy(state.position);
    bodyRef.current?.quaternion.copy(state.rotation);
    state.wheels.forEach((wheel, index) => {
      wheelRefs.current[index]?.position.copy(wheel.position);
      wheelRefs.current[index]?.quaternion.copy(wheel.rotation);
    });
    return state;
  };

  return { bodyRef, wheelRefs, show: car ? show : null };
};

/** Two rows either side of the run ahead, to tow round or through. */
const Cones = () => (
  <>
    {Array.from({ length: 12 }, (_, index) => (
      <Cone key={index} position={[index % 2 === 0 ? -5 : 5, 0.4, 14 + Math.floor(index / 2) * 5]} />
    ))}
  </>
);

const Cone = ({ position }: { position: Vec3Tuple }) => {
  const [ref] = useBox({ position, size: [0.5, 0.8, 0.5], motionType: "dynamic", mass: 2 });
  return (
    <mesh ref={ref} castShadow>
      <boxGeometry args={[0.5, 0.8, 0.5]} />
      <meshStandardMaterial color="#e67e22" />
    </mesh>
  );
};

const Convoy = () => {
  const [leader] = useTowCar(LEADER_SPAWN);
  const [towed] = useTowCar(TOWED_SPAWN);
  const leaderModel = useCarModel(leader);
  const towedModel = useCarModel(towed);
  const [ropeRef, cable] = useRope({
    points: [
      hitchInWorld(TOWED_SPAWN, TOWED_HITCH),
      [0, TOWED_SPAWN[1] - CABLE_SAG, (TOWED_SPAWN[2] + LEADER_SPAWN[2]) / 2],
      hitchInWorld(LEADER_SPAWN, LEADER_HITCH),
    ],
    segments: 20,
    radius: 0.04,
    mass: 3,
    bendCompliance: 1e-3,
    iterations: 10,
    linearDamping: 0.3,
    smoothing: 2,
    attach: {
      start: { body: towed?.carBody, point: TOWED_HITCH },
      end: { body: leader?.carBody, point: LEADER_HITCH },
    },
  });

  const [, getKeys] = useKeyboardControls();
  const follow = useFollowCamera(LEADER_SPAWN, CAMERA_OFFSET);
  const resetLeader = useResetKey(LEADER_SPAWN, FACING);
  const resetTowed = useResetKey(TOWED_SPAWN, FACING);

  useFrame((_, delta) => {
    if (!leader || !towed) return;
    const keys = getKeys() as Record<string, boolean>;
    resetLeader(keys.reset, leader.carBody);
    resetTowed(keys.reset, towed.carBody);

    const driven = leaderModel.show?.(
      leader.update({
        forward: keys.forward,
        backward: keys.backward,
        left: keys.left,
        right: keys.right,
        handbrake: keys.handbrake,
        modifier: keys.boost,
      }),
    );
    towedModel.show?.(towed.update(IDLE));
    if (driven) follow(driven.position, delta);
  });

  return (
    <>
      <CarModel color="#c0392b" bodyRef={leaderModel.bodyRef} wheelRefs={leaderModel.wheelRefs} />
      <CarModel color="#2c6fbb" bodyRef={towedModel.bodyRef} wheelRefs={towedModel.wheelRefs} />
      <group ref={ropeRef}>
        {cable && (
          <mesh geometry={cable.geometry} castShadow>
            <meshStandardMaterial color="#f1c40f" roughness={0.6} />
          </mesh>
        )}
      </group>
    </>
  );
};

export const TowCable = () => (
  <KeyboardControls map={VEHICLE_KEYS}>
    <Floor size={ARENA} color="#242424" friction={1} />
    <Cones />
    <Convoy />
  </KeyboardControls>
);
