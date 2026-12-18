export { Physics, type PhysicsProps } from "@/Jolt/Physics";
export { PhysicsDebug, type PhysicsDebugProps } from "@/Jolt/PhysicsDebug";
export { useJolt } from "@/Jolt/useJolt";

export { useBox, type UseBoxOptions } from "@/Jolt/useBox";
export { useSphere, type UseSphereOptions } from "@/Jolt/useSphere";
export { useCapsule, type UseCapsuleOptions } from "@/Jolt/useCapsule";
export { useCylinder, type UseCylinderOptions } from "@/Jolt/useCylinder";
export {
  useTaperedCapsule,
  type UseTaperedCapsuleOptions,
} from "@/Jolt/useTaperedCapsule";
export {
  useConvex,
  type UseConvexOptions,
  type ConvexApi,
} from "@/Jolt/useConvex";
export {
  useCompound,
  type UseCompoundOptions,
  type CompoundChild,
} from "@/Jolt/useCompound";
export {
  useMutableCompound,
  type UseMutableCompoundOptions,
  type MutableCompoundExtras,
} from "@/Jolt/useMutableCompound";
export {
  useTrimesh,
  type UseTrimeshOptions,
  type TrimeshSource,
  type TrimeshBuildQuality,
  type TrimeshExtras,
} from "@/Jolt/useTrimesh";
export { usePlane, type UsePlaneOptions, type PlaneApi } from "@/Jolt/usePlane";
export {
  useHeightField,
  type UseHeightFieldOptions,
  type HeightFieldExtras,
  type HeightFieldSamples,
  type HeightFieldSampler,
  type HeightFieldImage,
} from "@/Jolt/useHeightField";
export {
  useTaperedCylinder,
  type UseTaperedCylinderOptions,
} from "@/Jolt/useTaperedCylinder";
export { useEmpty, type UseEmptyOptions } from "@/Jolt/useEmpty";
export type { ShapeMaterialApi } from "@/Jolt/internal/shapeMaterial";

export {
  useCharacter,
  defaultCharacterOptions,
  type UseCharacterOptions,
  type CharacterApi,
  type CharacterShapeOptions,
  type CharacterUpdateOptions,
  type CharacterShapes,
  type CharacterActiveContact,
} from "@/Jolt/useCharacter";
export {
  useSwimming,
  type UseSwimmingOptions,
  type SwimmingApi,
} from "@/Jolt/useSwimming";
export { WaterVolume, type WaterVolumeProps } from "@/Jolt/WaterVolume";
export {
  useSoftBody,
  type UseSoftBodyOptions,
  type SoftBodyApi,
  type BendType,
  type LRAType,
  type SoftBodySkinOptions,
} from "@/Jolt/useSoftBody";
export type {
  SoftBodyBaseApi,
  SoftBodyBodyOptions,
} from "@/Jolt/internal/softBodyLifecycle";
export type { SelfCollisionOptions } from "@/Jolt/internal/softCollision";
export {
  useRope,
  type UseRopeOptions,
  type RopeApi,
  type RopePin,
  type RopeAttach,
  type RopeAttachment,
  type AttachBody,
} from "@/Jolt/useRope";
export type { StrandRender } from "@/Jolt/internal/strandGeometry";
export {
  useHair,
  type UseHairOptions,
  type HairApi,
  type HairRoot,
  type HairRender,
  type HairGrowth,
  type HoldDistance,
  type HairStrandsRender,
} from "@/Jolt/useHair";
export { useSoftBodyContactListener } from "@/Jolt/useSoftBodyContactListener";
export type {
  CharacterContactHandlers,
  CharacterBodyContact,
  CharacterToCharacterContact,
  CharacterContactVelocities,
} from "@/Jolt/internal/characterContacts";

export {
  useCar,
  type UseCarOptions,
  type CarApi,
  type CarInput,
  type CarState,
  type CarWheelState,
} from "@/Jolt/useCar";
export {
  useTank,
  type UseTankOptions,
  type TankApi,
  type TankInput,
} from "@/Jolt/useTank";
export {
  useMotorcycle,
  type UseMotorcycleOptions,
  type MotorcycleApi,
  type MotorcycleInput,
} from "@/Jolt/useMotorcycle";
export type {
  TireContact,
  TireFrictionDirection,
  VehicleState,
  VehicleTelemetry,
  VehicleWheelState,
} from "@/Jolt/internal/vehicle";

export {
  useClosestHitRaycaster,
  type UseClosestHitRaycasterOptions,
  type ClosestHitRaycasterApi,
  type RaycastHit,
} from "@/Jolt/useClosestHitRaycaster";

export {
  useAnyHitRaycaster,
  type UseAnyHitRaycasterOptions,
  type AnyHitRaycasterApi,
} from "@/Jolt/useAnyHitRaycaster";

export {
  useAllHitsRaycaster,
  type UseAllHitsRaycasterOptions,
  type AllHitsRaycasterApi,
} from "@/Jolt/useAllHitsRaycaster";

export type { RaycasterOptions } from "@/Jolt/internal/raycast";

export {
  useShapeCaster,
  type UseShapeCasterOptions,
  type ShapeCasterApi,
} from "@/Jolt/useShapeCaster";
export {
  useShapeOverlap,
  type UseShapeOverlapOptions,
  type ShapeOverlapApi,
} from "@/Jolt/useShapeOverlap";
export {
  usePointQuery,
  type UsePointQueryOptions,
  type PointQueryApi,
  type PointHit,
} from "@/Jolt/usePointQuery";
export {
  useBroadphaseQuery,
  type UseBroadphaseQueryOptions,
  type BroadphaseQueryApi,
} from "@/Jolt/useBroadphaseQuery";

export {
  overlapsAABox,
  overlapsOrientedBox,
  type AABoxInput,
  type OrientedBoxInput,
} from "@/Jolt/boxOverlap";

export { isSameState } from "@/Jolt/internal/snapshot";

export type {
  QueryBody,
  QueryMode,
  QueryFilterOptions,
  OverlapHit,
  ShapeCastHit,
} from "@/Jolt/internal/query";

export {
  useFixedConstraint,
  type UseFixedConstraintOptions,
  type FixedConstraintApi,
} from "@/Jolt/useFixedConstraint";
export {
  usePointConstraint,
  type UsePointConstraintOptions,
  type PointConstraintApi,
} from "@/Jolt/usePointConstraint";
export {
  useHingeConstraint,
  type UseHingeConstraintOptions,
  type HingeConstraintApi,
  type HingeConstraintExtras,
} from "@/Jolt/useHingeConstraint";
export {
  useSliderConstraint,
  type UseSliderConstraintOptions,
  type SliderConstraintApi,
  type SliderConstraintExtras,
} from "@/Jolt/useSliderConstraint";
export {
  usePathConstraint,
  type UsePathConstraintOptions,
  type PathConstraintApi,
  type PathConstraintExtras,
  type PathMotorOptions,
  type PathRotation,
} from "@/Jolt/usePathConstraint";
export {
  samplePath,
  type CustomPath,
  type PathPoint,
  type PathSample,
} from "@/Jolt/internal/constraintPath";
export {
  useGearConstraint,
  type UseGearConstraintOptions,
  type GearConstraintApi,
} from "@/Jolt/useGearConstraint";
export {
  useRackAndPinionConstraint,
  type UseRackAndPinionConstraintOptions,
  type RackAndPinionConstraintApi,
} from "@/Jolt/useRackAndPinionConstraint";
export {
  usePulleyConstraint,
  type UsePulleyConstraintOptions,
  type PulleyConstraintApi,
  type PulleyConstraintExtras,
} from "@/Jolt/usePulleyConstraint";
export {
  useDistanceConstraint,
  type UseDistanceConstraintOptions,
  type DistanceConstraintApi,
  type DistanceConstraintExtras,
} from "@/Jolt/useDistanceConstraint";
export {
  useConeConstraint,
  type UseConeConstraintOptions,
  type ConeConstraintApi,
  type ConeConstraintExtras,
} from "@/Jolt/useConeConstraint";
export {
  useSwingTwistConstraint,
  type UseSwingTwistConstraintOptions,
  type SwingTwistConstraintApi,
  type SwingTwistConstraintExtras,
  type SwingType,
} from "@/Jolt/useSwingTwistConstraint";
export {
  useSixDOFConstraint,
  type UseSixDOFConstraintOptions,
  type SixDOFConstraintApi,
  type SixDOFConstraintExtras,
  type SixDOFAxis,
  type SixDOFAxisOptions,
} from "@/Jolt/useSixDOFConstraint";

export type {
  ConstraintApi,
  ConstraintApiContext,
  ConstraintBody,
  ConstraintLoad,
  ConstraintOptions,
} from "@/Jolt/internal/useConstraint";
export type {
  ConstraintSpace,
  MotorState,
  MotorLimits,
  AngularMotorOptions,
  LinearMotorOptions,
  SpringOptions,
  LimitOptions,
} from "@/Jolt/internal/constraintSettings";

export {
  useCharacterModel,
  type CharacterModel,
  type UseCharacterModelOptions,
} from "@/Jolt/useCharacterModel";
export {
  useRagdoll,
  type RagdollApi,
  type RagdollMode,
  type UseRagdollOptions,
} from "@/Jolt/useRagdoll";
export {
  classifyBone,
  selectRagdollBones,
  type BoneClass,
  type FitShapeKind,
  type RagdollBoneConfig,
  type RagdollBoneOverride,
  type RagdollConfig,
  type RagdollFitOptions,
  type RagdollJointConfig,
} from "@/Jolt/internal/ragdollFit";
export {
  NON_PHYSICAL_BONES,
  type SkeletonRig,
} from "@/Jolt/internal/skeleton";

export { useBeforePhysicsStep } from "@/Jolt/useBeforePhysicsStep";
export {
  useRollback,
  type RollbackApi,
  type UseRollbackOptions,
} from "@/Jolt/useRollback";
export { useAfterPhysicsStep } from "@/Jolt/useAfterPhysicsStep";
export type { PhysicsSettingsOptions } from "@/Jolt/internal/physicsSettings";

export { useContactListener } from "@/Jolt/useContactListener";
export { useBodyContacts } from "@/Jolt/useBodyContacts";
export {
  useSensor,
  type SensorHandlers,
  type UseSensorOptions,
} from "@/Jolt/useSensor";
export {
  useConveyor,
  type UseConveyorOptions,
  type ConveyorApi,
} from "@/Jolt/useConveyor";

export {
  useInstancedBodies,
  type UseInstancedBodiesOptions,
  type InstancedBodiesApi,
  type InstanceApi,
  type InstanceTransform,
} from "@/Jolt/useInstancedBodies";
export {
  useAutoCollider,
  type UseAutoColliderOptions,
  type AutoColliderKind,
} from "@/Jolt/useAutoCollider";
export type {
  ColliderDescriptor,
  ColliderFactory,
  ColliderSource,
} from "@/Jolt/internal/colliderShape";

export type {
  BodyOptions,
  BodyApi,
  BodyApiContext,
  CollisionGroupOptions,
} from "@/Jolt/internal/useBody";
export {
  useGroupFilterTable,
  type GroupFilterTableApi,
} from "@/Jolt/useGroupFilterTable";
export { interactionGroups } from "@/Jolt/internal/interactionGroups";
export type {
  MassPropertiesOptions,
  MassPropertiesOverride,
} from "@/Jolt/internal/massProperties";

/**
 * Triangulates any Jolt shape. The body hooks hand this back as `api.geometry`;
 * it is exported for the case where you are not using one — instancing a few
 * thousand bodies through `useJolt()`, where a tapered capsule, a hull or a
 * compound has no equivalent primitive in three to draw it with.
 */
export {
  shapeToGeometry,
  refillShapeGeometry,
} from "@/Jolt/internal/shapeToGeometry";
export {
  debugColors,
  debugMotionColors,
  type DebugShapeKind,
} from "@/Jolt/internal/debugMaterial";

export type {
  JoltApi,
  JoltModule,
  JoltInit,
  Vec3Tuple,
  QuatTuple,
  Vec3Input,
  QuatInput,
  AxisTriple,
  Temps,
  MotionType,
  PhysicsTiming,
  StateFilter,
  BodyMaterial,
  BroadPhaseLayerConfig,
  LayerConfig,
  ContactHandlers,
  SoftBodyContactHandlers,
  ContactInfo,
  ContactRegistry,
  SurfaceVelocity,
  SurfaceVelocityHandle,
  BodyContactHandlers,
  BodyContactOptions,
  ActivationHandlers,
  ActivationRegistry,
  StepCallback,
  StepPhase,
  StepRegistry,
  WaterEvent,
  WaterEventHandler,
  WaterSample,
  WaterRegistry,
  WaveHeight,
} from "@/Jolt/types";
