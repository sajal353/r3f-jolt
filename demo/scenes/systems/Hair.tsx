import { useEffect, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  DoubleSide,
  Quaternion,
  SkinnedMesh,
  Vector3,
  type Bone,
  type Object3D,
} from "three";
import { useCapsule } from "@/Jolt/useCapsule";
import { useHair, type UseHairOptions } from "@/Jolt/useHair";
import type { Vec3Tuple } from "@/Jolt/types";
import { Controls, Floor } from "../../shared/Stage";
import { tilt } from "../../shared/helpers";
import { useMannequin } from "../../shared/mannequin";

const VIEW: Vec3Tuple = [-0.9, 1.85, 1.35];
const CENTRE: Vec3Tuple = [0, 1.55, 0];
/** Inside the scalp everywhere, so no root starts inside the collider. */
const HEAD_RADIUS = 0.072;
const HEAD_HEIGHT = 0.08;
const SHOULDER_RADIUS = 0.07;
const SHOULDER_SPAN = 0.26;
const GUIDES = 220;
const STRANDS = 7000;
const WIND: Vec3Tuple = [2, 0, 1];
const STILL: Vec3Tuple = [0, 0, 0];
/** Across the shoulders, in the spine bone's space, once found. */
const ACROSS = tilt([0, 0, 1], Math.PI / 2);

/** The crown and the back of the head, as modelled: not the face. */
const scalp = (point: Vector3, normal: Vector3) =>
  point.y > 1.68 && point.z < 0.02 && (normal.y > 0.2 || normal.z < -0.35);

const useOrbitAround = () => {
  const camera = useThree((state) => state.camera);
  const orbit = useThree((state) => state.controls) as unknown as { target: Vector3 } | null;

  useEffect(() => {
    const start = camera.position.clone();
    const target = orbit?.target.clone();
    camera.position.set(...VIEW);
    orbit?.target.set(...CENTRE);
    return () => {
      camera.position.copy(start);
      if (target) orbit?.target.copy(target);
    };
  }, [camera, orbit]);
};

const findBone = (character: Object3D, name: string) => {
  const bone = character.getObjectByName(name);
  if (!bone) throw new Error(`The mannequin has no ${name} bone.`);
  return bone as Bone;
};

const findHeadMesh = (character: Object3D) => {
  const mesh = character.getObjectByName("Mannequin_1");
  if (!(mesh instanceof SkinnedMesh)) throw new Error("The mannequin has no head mesh.");
  return mesh;
};

/** Where `world` sits in `bone`'s space now, so a collider can ride the bone. */
const offsetIn = (bone: Bone, world: Vector3) => {
  bone.updateWorldMatrix(true, false);
  return bone.worldToLocal(world.clone());
};

/** The middle of the head's skinned vertices, in the pose it stands in. */
const headCentre = (mesh: SkinnedMesh, head: number) => {
  const skinIndex = mesh.geometry.getAttribute("skinIndex");
  const skinWeight = mesh.geometry.getAttribute("skinWeight");
  const centre = new Vector3();
  const point = new Vector3();
  let count = 0;
  for (let vertex = 0; vertex < skinIndex.count; vertex += 1) {
    for (let slot = 0; slot < 4; slot += 1) {
      if (skinIndex.getComponent(vertex, slot) !== head) continue;
      if (skinWeight.getComponent(vertex, slot) < 0.5) continue;
      mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld);
      centre.add(point);
      count += 1;
    }
  }
  return centre.divideScalar(Math.max(1, count));
};

/** A kinematic collider riding a bone, `offset` and `turn` in the bone's space. */
const useRide = (bone: Bone, offset: Vector3, turn: Quaternion) => {
  const [scratch] = useState(() => ({ at: new Vector3(), facing: new Quaternion() }));
  return (move: ((position: Vector3, rotation: Quaternion) => void) | undefined) => {
    bone.updateWorldMatrix(true, false);
    scratch.at.copy(offset).applyMatrix4(bone.matrixWorld);
    bone.getWorldQuaternion(scratch.facing).multiply(turn);
    move?.(scratch.at, scratch.facing);
  };
};

/** Head and shoulders the hair falls on, kept on the animated skeleton. */
const Colliders = ({ character, mesh }: { character: Object3D; mesh: SkinnedMesh }) => {
  const [rig] = useState(() => {
    // Posed by the clip since the copy was placed: every bone's world matrix is stale.
    character.updateMatrixWorld(true);
    const head = findBone(character, "Head");
    const spine = findBone(character, "spine_03");
    const left = findBone(character, "upperarm_l").getWorldPosition(new Vector3());
    const right = findBone(character, "upperarm_r").getWorldPosition(new Vector3());
    const shoulders = left.add(right).multiplyScalar(0.5);
    shoulders.y += 0.02;
    const across = spine.getWorldQuaternion(new Quaternion()).invert();
    return {
      head,
      spine,
      headOffset: offsetIn(head, headCentre(mesh, mesh.skeleton.bones.indexOf(head))),
      headTurn: head.getWorldQuaternion(new Quaternion()).invert(),
      shoulderOffset: offsetIn(spine, shoulders),
      shoulderTurn: across.multiply(new Quaternion(...ACROSS)),
    };
  });

  const [, head] = useCapsule({
    radius: HEAD_RADIUS,
    height: HEAD_HEIGHT,
    position: [0, 1.7, 0],
    motionType: "kinematic",
  });
  const [, shoulders] = useCapsule({
    radius: SHOULDER_RADIUS,
    height: SHOULDER_SPAN,
    position: [0, 1.45, 0],
    motionType: "kinematic",
  });
  const rideHead = useRide(rig.head, rig.headOffset, rig.headTurn);
  const rideShoulders = useRide(rig.spine, rig.shoulderOffset, rig.shoulderTurn);

  useFrame(function followSkeleton() {
    rideHead(head?.moveKinematic);
    rideShoulders(shoulders?.moveKinematic);
  });
  return null;
};

type Look = "strands" | "guides";

const HairOn = ({
  mesh,
  look,
  friction,
  wind,
}: {
  mesh: SkinnedMesh;
  look: Look;
  friction: boolean;
  wind: boolean;
}) => {
  const options: UseHairOptions = {
    root: { scalp: mesh },
    grow: { mesh, count: GUIDES, length: 0.32, segments: 8, fall: 0.85, seed: 5, where: scalp },
    radius: 0.006,
    iterations: 8,
    linearDamping: 0.4,
    render:
      look === "strands"
        ? { count: STRANDS, width: 0.0007, tipWidth: 0.0002, clump: 0.45, lod: { near: 2, far: 8 } }
        : "line",
    hairFriction: friction ? 0.25 : 0,
    wind: wind ? WIND : STILL,
  };
  const [ref, hair] = useHair(options);

  return (
    <group ref={ref}>
      {hair && look === "strands" && (
        <mesh geometry={hair.geometry} customDepthMaterial={hair.depthMaterial ?? undefined} castShadow>
          <meshStandardMaterial
            onUpdate={hair.patchMaterial}
            color="#4a2e1c"
            roughness={0.55}
            side={DoubleSide}
          />
        </mesh>
      )}
      {hair && look === "guides" && (
        <lineSegments geometry={hair.geometry}>
          <lineBasicMaterial color="#d9a25b" />
        </lineSegments>
      )}
    </group>
  );
};

/**
 * Turns and nods the head on top of the idle clip, so the hair has something
 * to follow. The clip's own pose is kept apart, so the turn never adds up.
 */
const createNod = (head: Bone) => {
  const posed = head.quaternion.clone();
  const written = new Quaternion();
  const turn = new Quaternion();
  const axis = new Vector3();
  let time = 0;
  return (delta: number) => {
    time += delta;
    if (!head.quaternion.equals(written)) posed.copy(head.quaternion);
    turn.setFromAxisAngle(axis.set(0, 1, 0), Math.sin(time * 0.8) * 0.45);
    head.quaternion.copy(posed).multiply(turn);
    turn.setFromAxisAngle(axis.set(1, 0, 0), Math.sin(time * 1.3) * 0.15);
    head.quaternion.multiply(turn);
    written.copy(head.quaternion);
  };
};

export const Hair = () => {
  useOrbitAround();
  const { character, mixer } = useMannequin([0, 0, 0], "Idle_Loop");
  const [mesh] = useState(() => findHeadMesh(character));
  const [head] = useState(() => findBone(character, "Head"));
  const [nod] = useState(() => createNod(head));
  const [look, setLook] = useState<Look>("strands");
  const [friction, setFriction] = useState(true);
  const [wind, setWind] = useState(false);

  useFrame(function animate(_, delta) {
    mixer.update(delta);
    nod(delta);
  });

  return (
    <>
      <Floor />
      <primitive object={character} />
      <Colliders character={character} mesh={mesh} />
      <HairOn key={look} mesh={mesh} look={look} friction={friction} wind={wind} />
      <Controls position={[0, 1.05, 0.4]}>
        <button aria-pressed={look === "strands"} onClick={() => setLook("strands")}>
          strands
        </button>
        <button aria-pressed={look === "guides"} onClick={() => setLook("guides")}>
          guides
        </button>
        <button aria-pressed={friction} onClick={() => setFriction((value) => !value)}>
          hair friction
        </button>
        <button aria-pressed={wind} onClick={() => setWind((value) => !value)}>
          wind
        </button>
      </Controls>
    </>
  );
};
