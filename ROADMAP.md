# r3f-jolt — roadmap

Where this library is going, and why. Jolt Physics exposes far more than `r3f-jolt` currently surfaces; this document tracks what is scheduled, in what order, and what forces that order.

---

## Release train

| Release   | Contents                                                                                                                                                                                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0.2.0** | React 19 / R3F 9 / jolt-physics 1.1, a large batch of bug, leak and lifecycle fixes, contact events, reworked demo, rewritten docs, first tests                                                                                                                               |
| **0.2.1** | Everything Jolt already supported that the hooks had not yet reached — kinematic bodies, sensors, damping, DOF locks, sleep control, any/all raycasts, an imperative force/impulse api, interpolation, a global debug renderer. Purely additive |
| **0.3.0** | Foundations — constraints + motors, instancing, auto-colliders, shape/point queries, before/after-step hooks                                                                                                                                                                  |
| **0.4.0** | Character & water systems — ragdolls (active + passive), skinned-model binding, water volumes with flow, soft bodies & cloth                                                                                                                                                  |
| **0.5.0** | Advanced vehicles, destruction & dynamic worlds, determinism / save-load / netcode                                                                                                                                                                                            |
| **0.6.0** | Hair, rope and cables via Cosserat rods; soft-body self-collision                                                                                                                                                                                                                  |

### Why this order

- `Ragdoll` is built on `TwoBodyConstraint`, and active ragdolls need `MotorSettings`, so **0.3.0's constraint work is a hard prerequisite** for 0.4.0.
- Cloth ships with the character work rather than alongside vehicles: `SoftBodyMotionProperties.SkinVertices()` consumes the _same_ `SkeletonPose.GetJointMatrices()` array the ragdoll↔`SkinnedMesh` bridge produces. One piece of plumbing serves both, so a cape on a character is nearly free once ragdolls land.
- Water needs the per-sub-step callback (`useBeforePhysicsStep`) that arrives in 0.3.0. Buoyancy applied per _frame_ rather than per sub-step makes objects bob visibly differently at 30 fps than at 120.
- Vehicles, destruction and determinism share no machinery with the character pipeline, so they sequence cleanly afterwards.
- Hair and rope (0.6.0) are Cosserat rods, which live on the _same_ `SoftBodySharedSettings` structure as cloth — a different constraint topology on the same primitive rather than a new subsystem. They therefore need 0.4.0's soft-body sync and skeleton bridge already in place.

---

## 0.3.0 — Foundations

### Constraints — the single biggest functional gap

Jolt supports Fixed, Point, Hinge, Slider, Distance, Cone, SwingTwist, SixDOF, Path, Pulley, Gear and RackAndPinion. r3f-jolt exposes **none** of them, so no ragdoll, door, chain or lift is buildable today.

- [x] `useFixedConstraint`
- [x] `usePointConstraint`
- [x] `useHingeConstraint`
- [x] `useSliderConstraint`
- [x] `useDistanceConstraint`
- [x] `useConeConstraint` / `useSwingTwistConstraint`
- [x] `useSixDOFConstraint`
- [x] Shared constraint lifecycle helper — `AddConstraint`/`RemoveConstraint` + destroy, `disposed`-aware. The pre-0.2.0 `useCar` never removed its constraint or step listener on unmount; that is exactly this class of mistake, so it gets solved once, centrally

### Required by 0.4.0 and 0.5.0 — prerequisites, not nice-to-haves

- [x] `MotorSettings` + `SetMotorState` / `SetTargetAngle` / `SetTargetVelocity` on the applicable constraints — required for active ragdolls, doors, cranes and turrets
- [x] `SpringSettings` on constraints — shared by ragdoll joints, motorcycle lean and suspension
- [x] Constraint priority exposed on the constraint lifecycle helper, as a `priority` option plus `api.setPriority`. **Amended:** `PhysicsSystem.CalculateConstraintPriorities` does not exist in the JS bindings — it is bound only on `RagdollSettings`. Per-constraint `SetConstraintPriority` is the whole of what is available
- [x] `useBeforePhysicsStep` / `useAfterPhysicsStep` — water buoyancy must run per sub-step, not per frame. **Amended:** they run *between* `Step()` calls, not inside one. The accumulator drives the loop from JS, so each iteration already is a sub-step and a plain JS callback needs no `PhysicsStepListenerJS` — and, unlike a real step listener, holds no lock, so the world is safe to touch from one

### Queries and events

- [x] Shape casting (`CastShape`) with closest / any / all collectors — `CastShapeClosestHitCollisionCollector`, `…AnyHit…`, `…AllHit…`. One `useShapeCaster` with a typed `mode` rather than three hooks
- [x] Shape overlap (`CollideShape`) with closest / any / all collectors — the same three variants exist
- [x] Point queries (`CollidePoint`)
- [x] `useBroadphaseQuery` → `BroadPhaseQuery.CastRay` / `CollideAABox` / `CollideSphere` / `CollidePoint` / `CollideOrientedBox` / `CastAABox` — cheap "what might be near me" tests for AI perception and spatial culling, with no narrow-phase cost. **Amended:** no concrete broadphase collectors are bound — only the `*JS` bases, whose `AddHit` hands back a raw pointer — so the library supplies its own and every hit costs a call into JS. That is why it returns body ids only
- [x] `CollideShapeWithInternalEdgeRemoval` as an option on shape overlap — avoids ghost hits against dense triangle meshes
- [x] `SpecifiedBroadPhaseLayerFilter` alongside the default filters, for querying one specific broadphase layer. Plus `ignoreBodies` on every query including the raycasters, settable at runtime
- [x] `OrientedBox.OverlapsAABox` / `OverlapsOrientedBox` exposed as cheap CPU-side overlap helpers — plain functions, not hooks
- [x] Sensor/intersection events (`onIntersectionEnter`/`Exit`) building on 0.2.1's `sensor` — shipped as `useSensor`, which also keeps the set of bodies currently inside. **Worth recording: Jolt keeps a sensor contact only while the other body is awake**, so a body that settles inside a trigger fires an exit one step after it falls asleep without having moved, and one destroyed while asleep inside fires no exit at all. The hook holds that exit back and delivers it when the body really goes
- [x] Contact force payload, so a consumer can tell a scrape from an impact. **Amended: `totalForceMagnitude` and `maxForceDirection` are not on the manifold** — `ContactManifold` binds a normal, a penetration depth, two sub-shape ids and the contact points, and no applied impulse is bound anywhere in the library, verified three times. So `impactSpeed` and `impulse` are **derived**: the closing speed along the normal, times the pair's effective mass, computed only for a subscriber that opted in. Labelled an estimate everywhere it appears. **Amended again in 0.4.0:** jolt-physics 1.1.1 binds `EstimateCollisionResponse`, so `impulse` and the new `frictionImpulse` now come from Jolt's own solver estimate
- [x] `useConveyor` → `ContactSettings.mRelativeLinearSurfaceVelocity` / `mRelativeAngularSurfaceVelocity` — belts, moving walkways and turntables, with `setLinear` / `setAngular` for runtime control
- [x] `surfaceVelocity` on the body hooks — the same belt declared at mount, for one that never changes speed

### Shapes

- [x] `usePlane` → `PlaneShapeSettings(plane, material?, halfExtent?)` — the most common static collider there is, and today it has to be faked with a very wide box. **Amended: Jolt's plane is not infinite** — it is a half space bounded by `halfExtent`, whose Jolt default of 1000 puts a 2 km quad into every debug overlay, so the hook defaults it to 100 and sizes the render mesh separately. The constructor's `inHalfExtent` argument is also dropped by the bindings when no material is passed; only the `mHalfExtent` field takes
- [x] `useHeightField` → `HeightFieldShapeSettings` — terrain without paying trimesh cost. `heights` takes a sampler function, a row-major array or greyscale image data
- [x] `useTaperedCylinder` → `TaperedCylinderShapeSettings` (upstream's name; also how you get a cone)
- [x] `useEmpty` → `EmptyShape` — a body with no collision, for markers, attachment points and the anchor of a joint that has to move
- [x] Shape `scale` support at creation → wraps the collider in the same `ScaledShape` `api.setScale` builds, seeding one slot so the two paths cannot disagree (runtime `api.setScale` shipped earlier, in 0.2.1)
- [x] Full mass properties via `mMassPropertiesOverride` — today only a scalar `mass`. **Amended: there is no centre-of-mass override.** `MassProperties` binds `mMass` and `mInertia` only; the centre of mass comes from the shape, so shifting it means an off-centre compound child. `massProperties: { mass?, inertia? }` plus `overrideMassProperties`
- [x] `MeshShapeSettings.mBuildQuality` — trade mesh build time against runtime query speed, which matters when streaming terrain
- [x] Per-triangle user data on `MeshShape` — how you get surface types out of a collision, for footstep audio and per-surface tire grip. Needed `subShapeID` added to `RaycastHit`, which the shape-cast and overlap results already carried
- [x] Heightfield extras: `GetMinHeightValue` / `GetMaxHeightValue`, `getHeights` / `setHeights`, `isNoCollision`, and `materialIndices` for per-cell surface types. **Worth recording: `setHeights` clamps to the range the field was *built* with**, so terrain meant to be deformed has to reserve headroom through `range` up front; and Jolt reads and writes whole blocks, asserting on a misaligned region in a debug build and walking off the heap in a release one
- [x] `Shape.SetMaterial` / `PlaneShape.SetMaterial`. **Amended: only `ConvexShape` and `PlaneShape` bind it**, so it is on `useConvex` and `usePlane` and nowhere else — and `PhysicsMaterial` binds a refcount and nothing else, no friction or restitution or name, so a material is an identity token rather than a surface description. Per-triangle user data is the mechanism for a mesh

### Ergonomics

- [x] Auto-collider generation from a wrapped mesh — `useAutoCollider`, reading the collider off the mesh the ref is attached to, so the size is written once in the JSX. Box and sphere from the geometry's bounds, hull from its points, trimesh from its triangles, with the mesh's own `scale` applied. **Worth recording: geometry that is not centred on its origin needs a `RotatedTranslatedShape`**, and `RotatedTranslatedShapeSettings` takes a `ShapeSettings` rather than a `Shape`, so the primitive is built from settings on that path
- [x] Instanced bodies — `useInstancedBodies`, one shared shape and one `InstancedMesh` for the whole swarm, with `at(index)` for per-instance access. The demo's hand-written instancing scene was rewritten onto it, which is what proved the api. Sleeping instances are skipped and the matrix buffer is uploaded only when something moved
- [x] Batch body add/remove — `AddBodiesPrepare` / `AddBodiesFinalize` / `AddBodiesAbort` / `RemoveBodies` through `ArrayBodyID.data()`, and `useInstancedBodies` is built on it rather than looping `AddBody`. Two caveats: **`AddBodiesPrepare` sorts `ioBodies` in place**, so an index captured before the add does not name the same slot afterwards and the caller must keep its own list; and **`BodyInterface_AddState` is not ours to free** — `destroy` on one throws "Cannot destroy object", and leaving it alone leaks nothing
- [x] Per-body collision filtering via `mCollisionGroup` + an `interactionGroups()` helper for building the group/mask pair, layered on 0.2.0's configurable object layers. `collisionGroup` at creation on every body hook, `useGroupFilterTable` to build the refcounted filter, `api.setCollisionGroup` to change it later — the ragdoll self-collision mechanism 0.4.0 needs, and the fix for two joined bodies still colliding
- [x] `updatePriority` prop, defaulting to the `-1` it was hard-coded at, with a warning when it is set positive — R3F hands rendering to the subscriber as soon as any frame priority is above zero, so a positive value means a black canvas rather than an error
- [x] `updateLoop: "follow" | "independent"` plus `api.step(delta?)`, which runs exactly what a frame runs — same accumulator, same step callbacks, same event flushes. `frameloop="demand"` works with it: `<Physics>` asks for the next frame while any body is awake and stops once they have all slept, so a world settles into genuinely not rendering rather than freezing mid-fall

### World configuration

- [x] `maxBodies` / `maxBodyPairs` / `maxContactConstraints` on `Physics` — `JoltSettings` defaults are hard-coded, so consumers hit a body cap they cannot raise. Plus `maxWorkerThreads`, and a guard in `useBody` so hitting the cap is an error message rather than a null dereference
- [x] Solver settings passthrough (`PhysicsSettings`) — velocity/position iteration counts and the rest, currently fixed at Jolt's defaults. Live, applied over the world's own defaults. `GetPhysicsSettings()` hands back a **borrowed** struct, so destroying it would be a double free
- [x] Multithreaded simulation guidance — the entry point is already selectable via 0.2.0's injected `module` prop, so what remains is `JoltSettings.mMaxWorkerThreads` plumbing plus honest docs on the COOP/COEP headers it requires. Main-thread by default
- [ ] Typedoc API site + hosted examples. **Amended:** deferred out of 0.3.0 by decision — the readme and the demo are the documentation this release ships, and a generated site is a release-mechanics job rather than a feature one

---

## 0.4.0 — Character & water systems

**Agreed scope:** active + passive ragdolls · auto-fit skeleton binding with per-bone overrides · water volumes with flow · soft bodies & cloth.

### Carried over from 0.3.0

- [x] `breakForce` / `breakTorque` + `onBreak` on the constraint hooks, read from Jolt's `GetTotalLambda*`. Ragdoll joints and destructible structures need it. **Amended:** not on `useFixedConstraint` — Jolt binds `FixedConstraintSettings` but no `FixedConstraint` class, so there is nothing to read the load from
- [x] `<Physics debug>` live, without rebuilding the world
- [x] Sleeping bodies skip the per-frame transform readback, as instanced bodies already did

### Skeleton bridge — `internal/skeleton.ts`

The shared foundation for ragdolls _and_ skinned cloth. Its own module because both consume it.

- [x] Build a `Jolt.Skeleton` from a three.js `SkinnedMesh` bone hierarchy via `AddJoint(new Jolt.JPHString(name, len), parentIndex)`
- [x] Topologically sort bones parent-before-child — `Skeleton.AreJointsCorrectlyOrdered()` requires it and three.js `skeleton.bones` order is not guaranteed. Assert with it after building, or ragdolls break on some rigs and not others
- [x] Call `CalculateParentJointIndices()`
- [x] Maintain a stable bone-name → joint-index map, exposed for overrides and debugging
- [x] Derive a **low-detail ragdoll skeleton** from a bone subset — production ragdolls use ~15 bodies for a 100+ bone rig. Fewer bodies is both faster and more stable, and twist/IK/helper bones must never become bodies
- [x] Two-way mapper between the full animation skeleton and the ragdoll skeleton. Upstream C++ has `SkeletonMapper`; **it is not bound in JS**, so this is ours to write
- [x] Map both directions every frame: animation → ragdoll to drive it, ragdoll → animation to render the simulated result on the full-detail rig
- [ ] `PhysicsSystem.SetSimShapeFilter` — lets one body carry a cheap simulation shape and a detailed query shape, filtering collisions between sub-shapes of the same body. Same problem the low-detail ragdoll solves, so design the two together rather than having them fight **Amended:** not wrapped. With 8 piled ragdolls on the release build, a no-op `SimShapeFilterJS` runs 373 times a step at about 0.45 µs each, +4–7% on a 2.6 ms step — affordable, but the low-detail ragdoll already keeps simulation shapes cheap, so nothing here needs it. Reachable through `useJolt().physicsSystem`
- [ ] `SkeletalAnimation.SetIsLooping` / `IsLooping` for the driving animation. **Amended:** the driving animation is a three.js `AnimationMixer` and the bridge reads the posed bones, so no Jolt animation is sampled; looping is the `AnimationAction`'s `loop`
- [x] `SkeletonPose` setup: `SetSkeleton`, `SetRootOffset`, per-joint `GetJoint(i)` → `SkeletalAnimationJointState` write of translation + rotation, then `CalculateJointMatrices()`. **Amended:** `SetSkeleton` and `SetRootOffset` are in place; the bridge writes joint matrices and derives the states with `CalculateJointStates()`, and the get-up blends in world space, so no local-state write is needed
- [x] **Jolt pose → three.js bones**: `GetJointMatrices()` yields _model-space_ `Mat44`; three.js bones need local matrices. Convert by composing with the parent's inverse, accounting for `skeleton.boneInverses` (bind pose). **This is the riskiest code in the phase** — get it subtly wrong and characters look _almost_ right, the worst failure mode. Unit-test the round-trip against a known rig before building anything on it
- [x] **three.js bones → Jolt pose** (for `DriveToPoseUsingMotors`): read animated bone world matrices into joint states, then `CalculateJointStates()`
- [x] Allocation-free: `Mat44MemRef` heap views + reusable scratch `Matrix4`/`Quaternion`; this runs every frame per ragdoll
- [x] Handle non-uniform bone scale, and warn rather than silently producing wrong colliders

### `useRagdoll` — passive + active

- [x] Build `RagdollSettings`: `mSkeleton`, `mParts` (`ArrayRagdollPart`: a `BodyCreationSettings` + constraint settings per bone), `mAdditionalConstraints` **Amended:** `mAdditionalConstraints` stays empty: a skeleton is a tree, so every joint is a part's `mToParent`
- [x] Call the required setup **in order**: `Stabilize()`, `DisableParentChildCollisions()`, `CalculateBodyIndexToConstraintIndex()`, `CalculateConstraintIndexToBodyIdxPair()`, `CalculateConstraintPriorities()` — skipping any of these produces a jittering or exploding ragdoll
- [x] `CreateRagdoll(collisionGroup, userData, physicsSystem)` → `Ragdoll`
- [x] Self-collision control via `GroupFilterTable(numGroups)` + `DisableCollision(sub1, sub2)` for adjacent bones, and a `CollisionGroup(filter, groupID, subGroupID)` per part **Amended:** `DisableParentChildCollisions(jointMatrices, 0.05)` builds the `GroupFilterTable` and the per-part `CollisionGroup`s itself, and also parts that overlap at rest; `useGroupFilterTable` is not involved. Each ragdoll gets its own group ID, so two ragdolls collide
- [x] Lifecycle through the 0.3.0 shared constraint/body helper: `AddToPhysicsSystem` on mount, `RemoveFromPhysicsSystem` + destroy on unmount, `disposed`-aware. A ragdoll is one body **and** one constraint per ragdoll part, so the `useCar` leak class costs dozens of leaked objects per instance here rather than a handful **Amended:** its own effect in `useRagdoll` rather than the shared helper, which takes one body or one constraint; the leak test covers every mode and the get-up
- [x] Mode `"passive"` — free simulation; drive the `SkinnedMesh` from `GetPose()` **Amended:** the bones are drawn from the interpolated bodies rather than `GetPose()`, so ragdolls interpolate like every other body
- [x] Mode `"hardKeying"` — kinematic bodies via `DriveToPoseUsingKinematics(pose, deltaTime)`: animation wins, physics only reacts to the environment. Cheapest and most stable
- [x] Mode `"softKeying"` — velocities set on **dynamic** bodies to chase the target pose, so the ragdoll can be pushed off its animation (hard keying cannot be) **Amended:** a critically damped spring on each body's velocity, integrated implicitly and with gravity cancelled, rather than setting it — setting it erased every shove on the next step
- [x] Mode `"motors"` — `DriveToPoseUsingMotors(prevPose, pose, deltaTime)`: true active ragdoll for hit reactions **Amended:** the one-pose `DriveToPoseUsingMotors(pose)`. Motor springs are stiffness-based and sized per joint by what hangs off it: a frequency spring is sized by the child body alone, and a spine joint holding up the chest, head and arms sagged until gravity balanced it
- [x] Partial ragdoll: per-bone `dynamic | kinematic` so an arm goes limp while the body keeps animating **Amended:** `kinematicBones`, in every mode but `passive`
- [x] Blend back to animation (get-up): capture the ragdoll pose, crossfade toward the animation pose over N frames, then hand control back **Amended:** in world space over `seconds` of step time, the parts kinematic throughout
- [x] `ResetWarmStart()` after teleporting or a pose snap
- [x] api: `applyImpulse`, `setLinearVelocity` / `setLinearAndAngularVelocity`, `getRootTransform`, `bodies`, `constraints`, `bounds` (`GetWorldSpaceBounds`), `activate`, `isActive`
- [x] Debug view of ragdoll bodies + constraint frames, hooked into `<PhysicsDebug />`

### `useCharacterModel` — auto-fit binding with per-bone overrides

- [x] Cluster skinned vertices per bone from the `skinIndex`/`skinWeight` attributes (weight-thresholded)
- [x] Fit a capsule per bone in bone-local space from that point cloud: radius from a distance percentile (not the max — outliers ruin it), half-height from the extent along the bone→child axis **Amended:** pelvis and spine default to boxes: a torso segment is as wide as it is tall, so its capsule rounded up to a sphere as deep as the chest is wide
- [x] Box or convex fit as an opt-in alternative for hands, feet and hips
- [x] Mass distribution from anthropometric ratios keyed off bone-name heuristics, total normalized to a `mass` prop
- [x] Default joint limits per bone class using `SwingTwistConstraintSettings` — shoulders/hips wide cone, elbows/knees narrow with near-zero twist, spine limited **Amended:** knees and elbows are one-way: the parent's twist axis is turned by half the range, so the symmetric cone covers 0…range in the direction the joint bends
- [x] Overrides API: `{ [boneName]: { shape, mass, constraint, exclude } }` **Amended:** the key is `joint`, not `constraint`
- [x] Exclude non-physical bones (twist/IK/helper) by default via name patterns; log what was excluded **Amended:** logged when the fit overlay is shown, and always listed in `model.excluded`
- [x] Use `boneInverses` so fitting happens in bind pose, not whatever pose the mesh currently holds
- [x] Debug overlay of the fitted colliders on the mesh — the primary tuning tool, so build it early
- [x] Escape hatch: dump the generated config as JSON so a rig can be tuned once and committed

### Character upgrades

- [x] **Inner rigid body** — `mInnerBodyShape` / `SetInnerBodyShape` / `GetInnerBodyID`. `CharacterVirtual` has no body in the simulation, so today other bodies pass straight through it. An inner body fixes that, and is the answer to the most common complaint about virtual characters
- [x] `mInnerBodyIDOverride` — pin the inner body's ID, which exists specifically to keep client/server simulations deterministic
- [x] `mEnhancedInternalEdgeRemoval` on the character — stops the character catching on internal edges of triangle-mesh terrain
- [x] Compound shapes as the character shape (jolt 0.37.0), not just a capsule — for non-humanoid or asymmetric characters
- [x] `CharacterID` exposed, so a character stays identifiable after removal and character-vs-character collisions resolve deterministically. Read-only: `CharacterID` cannot be built with a chosen value, so setting one is left for the determinism work
- [x] `HasCollidedWith` / `HasCollidedWithCharacter` / `GetActiveContacts` on the returned api
- [x] Full `CharacterContactListener` callback set — the current hook wires only `OnAdjustBodyVelocity`, `OnContactValidate`, `OnContactAdded` and `OnContactSolve`; jolt 0.32.0 added `OnContactPersisted`, `OnContactRemoved` and the four `OnCharacterContact*` variants
- [x] Carry a character on a conveyor belt. `CharacterContactSettings` has no surface-velocity field, so 0.3.0's `useConveyor` does not reach characters. Done through `OnAdjustBodyVelocity` rather than `OnContactSolve`, as Jolt's own character sample does: the belt becomes the ground's velocity

### Character-vs-character collision

- [x] `CharacterVsCharacterCollisionSimple` registry on `Physics`; `Add`/`Remove` as `useCharacter` instances mount and unmount, so characters stop walking through each other (multiplayer / crowds)
- [x] `SetCharacterVsCharacterCollision` wired in `useCharacter`

### Water volumes with flow

Verified: `Body.ApplyBuoyancyImpulse` and `BodyInterface.ApplyBuoyancyImpulse(bodyID, surfacePosition, surfaceNormal, buoyancy, linearDrag, angularDrag, fluidVelocity, gravity, deltaTime)`.

- [x] `<WaterVolume>` region component: AABox or box shape, with `surfaceLevel`, `buoyancy`, `linearDrag`, `angularDrag`, `flow: Vector3`. **Amended:** an axis-aligned box only, with `waves` added: a height function bodies float on, tilted to its slope
- [x] Apply from `useBeforePhysicsStep` — **per sub-step, not per frame**; applied per frame, floating objects visibly bob differently at 30 fps than at 120
- [x] Find submerged bodies with a broadphase query per region (`BroadPhaseQuery.CollideAABox` / `CollectTransformedShapes`), never by iterating every body in the world
- [x] Pooled Jolt temporaries throughout: this runs for every floating body every sub-step and is the single worst place for a per-frame WASM leak
- [x] Per-body opt-out and per-body buoyancy multiplier (`floats?: boolean | number`)
- [x] `onEnterWater` / `onExitWater` events for splash VFX and audio, deferred to the frame boundary
- [x] Swimming mode for `useCharacter`: switch gravity handling and clamp vertical velocity when submerged, implemented through the existing `overrideUpdate` hook rather than forking the update loop. **Amended:** shipped as `useSwimming`. The shape stays the caller's: `moving` says when to take a swimming position, and `useCharacter`'s `setShape` swaps the shape
- [x] Overlapping regions resolve deterministically (highest priority, or deepest surface — pick one and document it). **Amended:** highest priority, ties to the first mounted

### Soft bodies & cloth

- [x] `useSoftBody` from a `BufferGeometry`: vertices → `SoftBodySharedSettingsVertex`, faces → `AddFace`, then `CreateConstraints(vertexAttributes, len, bendType, angleTolerance)` and `Optimize()`
- [x] Expose `mNumIterations`, `mLinearDamping`, `mPressure` (inflatables), `mFriction`, `mRestitution`, `mGravityFactor` — all on `SoftBodyCreationSettings`
- [x] `mVertexRadius` — note it lives on `SoftBodyCreationSettings`, **not** `SoftBodySharedSettings`; it moved in jolt 0.37.0. Avoids z-fighting between cloth and the geometry it rests on
- [x] `mFacesDoubleSided` — renders and collides cloth faces from both sides, which is what a flag needs
- [x] Pinned vertices via `mInvMass = 0` for flags, banners and curtains
- [x] `CalculateVolumeConstraintVolumes()` for closed volumes
- [x] LRA / tether constraints for cloth (`mLRAType` = `EuclideanDistance` | `GeodesicDistance`, `mLRAMaxDistanceMultiplier`) — the standard fix for a cape stretching when the wearer sprints. `CreateConstraints` can auto-generate them
- [x] Note for the 0.2.1 imperative api: `AddForce` on a soft body applies to the **whole body** as of jolt 0.31.0, not per vertex as it did before. **Amended:** Jolt's `AddImpulse` and `SetLinearVelocity` write the rigid velocity a soft body never reads, so `useSoftBody`'s `applyImpulse` and `setLinearVelocity` write the vertices instead
- [x] **Skinned cloth on a character**: `mSkinnedConstraints` + `SoftBodyMotionProperties.SkinVertices(rootTransform, jointMatrices, numJoints, hardSkinAll, tempAllocator)`, fed the _same_ joint matrices the skeleton bridge produces. This is the cape-on-a-character path, and it is nearly free once that bridge exists. **Amended:** fed three.js's own bone matrices rather than the bridge's, which keeps a subset of bones and strips scale, so the cloth lands exactly where the skin is drawn; `useSoftBody`'s `skin` option
- [x] `SetEnableSkinConstraints` / `SetSkinnedMaxDistanceMultiplier` for how far cloth may leave the skinned shape
- [x] Ray and shape casts against soft bodies via `SoftBodyShape`, so cloth is hittable rather than invisible to queries. **Amended:** Jolt already routes queries through `SoftBodyShape`; `api.faceOf(subShapeID)` maps a hit to the geometry's triangle
- [x] Render sync: read `SoftBodyMotionProperties.GetVertices()` into a `BufferAttribute` each frame via a heap view + `needsUpdate` — allocation-free, and recompute normals only on request (not cheap). **Amended:** normals are recomputed whenever the vertices move, opt out with `normals: false` — next to the solver they cost almost nothing, and a lit cloth with stale normals looks broken
- [x] `SoftBodyContactListenerJS` for cloth contact events, multiplexed like the rigid contact listener
- [x] Document the cost honestly: soft bodies are the most expensive thing in Jolt. Give vertex-count guidance

### Verification

- [x] Unit test the skeleton bridge round-trip: three.js bones → `SkeletonPose` → back to bones reproduces the original pose within epsilon
- [x] Test `AreJointsCorrectlyOrdered()` passes for a bone hierarchy deliberately supplied out of order
- [x] Test a ragdoll mount/unmount cycle returns `GetNumBodies()` **and** constraint count to baseline, `sGetFreeMemory` flat over N cycles
- [x] Test ragdoll self-collision: adjacent bones do not push each other apart at rest
- [x] Test buoyancy runs per sub-step (a body bobs identically at a 30 Hz and a 120 Hz fixed step)
- [x] Test water enter/exit events fire once per crossing, not per frame
- [x] Test soft-body vertex readback allocates nothing across N frames
- [x] Demo: ragdoll scene with a real glTF character — passive flop, hit reaction via motors, get-up blend
- [x] Demo: auto-fit collider debug overlay on that character
- [x] Demo: pool with a current, floating crates, swimming character
- [x] Demo: cape skinned to the character (shares the skeleton bridge's joint matrices). **Amended:** on the Ragdoll character, skinned from three.js's bone matrices

---

## 0.5.0 — Vehicles, destruction, determinism

### Advanced vehicles

- [x] Extract a shared vehicle core from `useCar` (constraint + step listener + collision tester + teardown) so all three vehicle types share one correct lifecycle
- [x] `useTank` — `TrackedVehicleControllerSettings`, `WheelSettingsTV`, `VehicleTrackSettings` with left/right tracks and `mDrivenWheel`
- [x] `useMotorcycle` — `MotorcycleControllerSettings` including lean angle and lean spring
- [x] Drivetrain telemetry for audio and UI: `VehicleEngine.GetCurrentRPM()`, `VehicleTransmission.GetCurrentGear()` / `GetCurrentRatio()` / `GetClutchFriction()` — engine pitch, shift SFX, tachometer
- [x] Engine torque curve via `LinearCurve` on `VehicleEngineSettings`
- [x] Surface-dependent grip through `WheeledVehicleControllerCallbacksJS` + `TireMaxImpulseCallbackResult` (tarmac / gravel / ice)
- [x] `VehicleConstraintCallbacksJS` for slip combining **Amended:** it combines friction, not slip: `combineFriction`, per wheel and direction

### Destruction & dynamic worlds

- [x] `useMutableCompound` — `MutableCompoundShape.AddShape` / `RemoveShape` / `ModifyShape` / `ModifyShapes` at runtime plus `AdjustCenterOfMass()`: the breakable-crate primitive. **Amended:** the bindings have no `Constraint::NotifyShapeChanged`, so `adjustCenterOfMass` warns about joints on the body rather than carrying them across
- [x] Deformable terrain — `HeightFieldShape.SetHeights(x, y, sx, sy, heights, stride, tempAllocator)` for craters and digging, `GetHeights` for readback, with matching three.js geometry updates. **Amended:** the api shipped in 0.3.0 without notifying the body, which 0.5.0 fixes; this is Shapes › Craters
- [x] Rails and platforms — `PathConstraint` + `PathConstraintPathHermite.AddPoint(position, tangent, normal)` for elevators, moving platforms and coasters; `PathConstraintPathJS` for procedural paths; `SetIsLooping`. **Amended:** `usePathConstraint`. The bindings give `PathConstraintPathHermite` no constructor, so `points` runs its spline through `PathConstraintPathJS`, searching near the last fraction where Jolt searches the whole path
- [x] Machinery — `GearConstraint`, `RackAndPinionConstraint`, `PulleyConstraint`. **Amended:** `useGearConstraint`, `useRackAndPinionConstraint`, `usePulleyConstraint`
- [x] Motorised constraints — doors, cranes, turrets, drawbridges via `MotorSettings` + `SetMotorState`. **Amended:** the motors shipped in 0.3.0; this is Constraints › Motorised, with the door in Constraints › Motors
- [x] Trigger volumes built on 0.2.1 sensors + the contact registry. **Amended:** shipped in 0.3.0 as `useSensor`

### Determinism, save/load, netcode

- [x] Snapshot / restore — `StateRecorderImpl` + `PhysicsSystem.SaveState` / `RestoreState`, exposed as `api.saveState()` / `api.restoreState(bytes)`. **Amended:** `StateRecorderImpl` binds no accessor for its bytes, so snapshots go through `StateRecorderJS`. Constraints and characters are saved one at a time by `stateId` after Jolt's stream, since Jolt saves constraints by their slot in the world
- [x] `StateRecorderImpl.IsEqual` as a determinism assertion, wired into a CI test that runs a scene twice and compares. **Amended:** `isSameState(a, b)` compares the bytes, since snapshots are not held in a `StateRecorderImpl`
- [x] `StateRecorderJS` for custom streams (network transport). **Amended:** `saveState` is built on it and returns plain bytes, which any transport carries
- [x] **Per-object** `SaveState` / `RestoreState` on `Body`, `Constraint` and `CharacterBase` (jolt 0.30.0) — snapshot only what changed instead of the whole world, which is what makes rollback affordable. **Amended:** a body's goes through `PhysicsSystem.SaveState` with a filter, so its broadphase bounds and sleep state are restored with it
- [x] `StateRecorderFilter` plus multi-part save/restore (jolt 0.27.0), so a snapshot can be split across frames or across a network MTU. **Amended:** the filter is `saveState({ body, constraint, character })`. A snapshot is plain bytes, so splitting one across packets needs nothing from Jolt. Restoring in parts across frames moves to 0.6.0
- [x] Deterministic character identity — `CharacterID` and `CharacterVirtual`'s `mInnerBodyIDOverride`, both added upstream specifically for client/server setups. **Amended:** `CharacterID` cannot be built with a chosen value, so a character is named by its `stateId`, which also sets `mInnerBodyIDOverride`
- [x] Rollback support — a ring buffer of snapshots plus re-simulation on late input, with a documented worked example. **Amended:** `useRollback({ capacity })` on `api.replay`. Step callbacks already carried the step's index, so no `stepIndex` was added. A ragdoll driven by animation and skinned cloth read the animation at frame rate and do not replay. Marked experimental: it has not run over a real network
- [x] Strictly fixed-step loop decoupled from rendering, building on 0.3.0's `updateLoop: "independent"`. **Amended:** `updateLoop: "fixed"`, on a timer and the wall clock; it still runs on the page's main thread, and a worker moves to 0.6.0. Marked experimental
- [x] **Creation-order stability** — snapshots only restore correctly if bodies are created in the same order, which React's mount order does **not** guarantee. Needs an explicit stable-id mechanism; the hardest correctness problem in this phase, and it should fail loudly rather than silently scrambling bodies. **Amended:** `stateId` on every hook, created with `CreateBodyWithID`. `CreateRagdoll` takes no ids, so `useRagdoll` frees its range just before so Jolt allocates onto it in order. Constraints with a `stateId` are kept in `stateId` order, since Jolt solves an island's constraints in the order they were added
- [x] Document the honest limits: determinism holds for the same build and platform; cross-browser float determinism is not guaranteed, and soft bodies/ragdolls must be constructed identically

### Verification

- [x] Test tank and motorcycle mount/unmount teardown parity with `useCar`
- [x] Test `MutableCompoundShape` add/remove/modify keeps mass properties sane after `AdjustCenterOfMass()`
- [x] Test heightfield `SetHeights` updates both physics and render geometry
- [x] CI determinism test: identical scene run twice, `StateRecorderImpl.IsEqual` passes. **Amended:** `isSameState` on the bytes
- [x] Test snapshot restore with bodies created in a different mount order fails loudly. **Amended:** with `stateId`s it restores exactly and simulates alike; without them `saveState` refuses, and a snapshot of a different set of ids is refused with the differences listed

---

## 0.6.0 — Hair, rope and cables (Cosserat rods)

**Agreed scope:** hair with guide strands · rope and cables · oriented strand rendering. Cosserat rods carry an orientation per segment, so unlike a distance chain they resist twisting and expose a material frame for rendering. Same primitive serves hair, rope, cables, chains, tails and vines.

### Carried over from 0.5.0

- [x] Restore a snapshot in parts across frames, with Jolt's `SetIsLastPart`, for a world too large to restore in one. **Amended:** no new api. Filtered snapshots, a share of the ids each, already restore a world over several frames, each part leaving a world that can step. `SetIsLastPart` would only spare the earlier parts Jolt's broadphase refresh, about 15 % of Jolt's share of a restore, and leave a world that cannot step until the last part
- [ ] Physics in a worker. Hooks hand out live Jolt objects and run step callbacks inside the step, so a worker needs a message-based API of its own. **Amended:** deferred to 0.7.0 — a separate API rather than a rod feature

### Rod primitive

- [x] `useRope` from a polyline: one `RodStretchShear` per segment, one `RodBendTwist` per adjacent pair, then `CalculateRodProperties()`. **Amended:** one hook, no `useCable` — a cable is a rope with stiff bend/twist compliance
- [x] Stretch, shear and bend/twist compliance exposed separately — they are independent constraints, and tuning them as one is what makes rope feel wrong. **Amended:** two values, not three. Jolt has one compliance per rod constraint, so stretch and shear share `stretchCompliance` and bend and twist share `bendCompliance`
- [x] Pin either or both ends via `mInvMass = 0`. **Amended:** Jolt gives a segment touching a pinned vertex no mass and never turns it, so a pinned end would keep its direction. The hook gives that segment its mass back, so a pinned end swings; `clamp` keeps the fixed direction
- [x] Attach an end to a rigid body, for grapples, tow ropes and pulleys. **Amended:** an end has no mass and cannot pull, so with both ends tied a distance limit at the rope's length does the pulling. It runs straight between the ends, so a rope over a wheel leaves the load to `usePulleyConstraint`
- [x] Set `mOmega0` from the rest geometry so a pre-curled strand relaxes to its authored curl. **Amended:** `CalculateRodProperties` fills it; `curl` keeps it, and without it the rest shape is straight

### Hair

- [x] `useHair` taking guide strands, from a groom export or generated from a scalp mesh. **Amended:** a groom export comes in as polylines the app converts; growth is seeded, so the same seed grows the same hair. Marked experimental: it may change in a minor release
- [x] Root pinning to a skeleton bone, reusing the 0.4.0 skeleton bridge. **Amended:** through the skinned-cloth skin driver rather than the ragdoll's: a root follows any object's world matrix, a bone included, or a rigid body
- [x] `mSkinnedConstraints` + `SkinVertices()` as an alternative binding, keeping strands near an animated shape. **Amended:** every root is held this way; `maxDistance` extends it along the strand
- [x] LRA constraints (`ELRAType_EuclideanDistance` / `GeodesicDistance`) to stop strands stretching under fast head motion — the classic hair failure mode
- [x] Roots skinned to a scalp **mesh**, alongside pinning to a bone
- [x] Guide-strand → rendered-strand interpolation, so a few hundred simulated strands drive thousands of rendered ones
- [x] Collision against the character's own colliders without strands catching. **Amended:** through a collision group whose table disables hair against neck and shoulders
- [x] Environment collision: expect convex-hull and compound shapes to behave best — upstream's hair system supports only those. **Amended:** documented; hair collides with any shape at its `radius`
- [x] Hair-vs-hair collision by accumulating average velocity in a grid and driving strands from it — the technique upstream's GPU system uses, and the affordable alternative to the self-collision below. **Amended:** `hairFriction`, on the CPU before each step
- [x] Self-collision: document as expensive and usually not worth enabling

### Rendering

The bulk of the work is here, not in the simulation.

- [x] Tube geometry per strand, oriented from `GetRodRotation(i)` — a distance chain has no frame, so its tubes twist arbitrarily
- [x] Camera-facing ribbon mode for hair cards
- [x] Instanced strand rendering, thousands of strands in a handful of draw calls. **Amended:** one draw call, not instancing: every strand is in one geometry whose ribbons the vertex shader builds from a texture of the guides, through `patchMaterial`
- [x] Allocation-free per-frame update: heap views straight into `BufferAttribute`s, matching the 0.4.0 soft-body sync discipline. **Amended:** through the interpolated vertex tracker, as cloth is drawn, rather than straight from the heap; nothing is uploaded while a rope sleeps
- [x] Optional LOD: fewer simulated segments and interpolated strands with distance. **Amended:** drawn strands only; simulated segments are fixed at mount, so fewer means a remount with fewer `segments`

### Self-collision

Jolt soft bodies collide only with rigid bodies: cloth folding onto itself passes through and tangles, and two soft bodies pass through each other. Strands tangle the same way.

- [x] Opt-in `selfCollision: { thickness }` on `useSoftBody`: a spatial hash before each step pushes apart non-neighbouring vertices closer than `thickness`, on the heap like the 0.4.0 wind pass. **Amended:** after each step rather than before, since what it undoes is what Jolt's own constraints pushed back together during the step; also on `useRope` and `useHair`, with `stiffness` and `friction`
- [x] The same pass between soft bodies, so a tablecloth rests on a jelly instead of sinking into it. **Amended:** through a shared `group`; cloth rests on a top it fits on, but draped over a soft body's edges it slides off
- [x] Measure the cost per vertex and the smallest `thickness`, relative to vertex spacing, that stops a fast fold slipping through. **Amended:** about 0.6 µs a vertex a step; 1.25 × the vertex spacing holds a pile of rope, but thin, fast parts can still pass through between steps

### Verification

- [x] Test a pinned rope reaches a stable catenary and stays within epsilon of it
- [x] Test rod rotations produce a continuous frame along a strand (no flips between adjacent segments)
- [x] Test hair roots track a bone exactly while tips lag. **Amended:** exactly for a rigid-body root, read where it will be as the step ends; an object root is read as the step runs, as skinned cloth is
- [x] Test strands do not stretch beyond the LRA limit under a fast root snap
- [x] Test per-frame strand update allocates nothing across N frames
- [x] Demo: character with simulated hair plus a tow cable between two vehicles. **Amended:** two scenes, Systems › Hair and Systems › Tow cable

---

## Not available in the JS bindings

Upstream Jolt C++ has these; `jolt-physics@1.1.0` does not bind them, so they are absent from the roadmap rather than overlooked. Verified against its type declarations.

| Feature | Consequence |
|---|---|
| Rigid-body character (`Character`) | Only `CharacterVirtual` is available. Upstream's rigid-body character is the cheaper option and interacts more accurately with dynamic bodies, so this is a genuine capability gap |
| `SkeletonMapper` | High-detail ↔ low-detail skeleton mapping is implemented in JS instead — see 0.4.0 |
| GPU strand-based hair system | Not exposed — upstream's 1.1.0 notes state "new hair system is not exposed as compute is not JS compatible yet". Only the underlying Cosserat rod constraints are bound, so 0.6.0 rebuilds the guide/follow split and velocity-grid collision on top of them |
| Double precision / large worlds | Supported as a cmake build option since jolt 0.18.0, but **no double-precision build is published to npm** — every published entry point is single precision. `RVec3`/`RMat44` appear in the type surface because the C++ is templated. Using it means building the bindings yourself |

---

## Jolt capability inventory — what is exposed vs. available

From the 336 classes in `jolt-physics@1.1.0`. Useful for spotting future opportunities.

| Subsystem                                                               | Status                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Closest-hit raycast | exposed (broken; fixed in 0.2.0) |
| Rigid bodies, 8 shape types | exposed (being fixed in 0.2.0) |
| `CharacterVirtual` | exposed |
| `WheeledVehicleController` | exposed |
| Contact events | 0.2.0 |
| Injected Jolt module — unlocks multithreaded / debug / asm / custom builds | 0.2.0 |
| Mask-based collision filtering (`BroadPhaseLayerInterfaceMask`, `ObjectLayerPairFilterMask`) | 0.2.0 |
| `AssertFailedHandlerJS` + debug build, for the test suite | 0.2.0 |
| Any/all raycasts | 0.2.1 |
| Kinematic, sensors, damping, DOF locks, sleep | 0.2.1 |
| All 12 constraint types + motors | 0.3.0 for 8 hooks and motors; 0.5.0 for path, gear, rack-and-pinion and pulley |
| Batch body add/remove · per-triangle mesh user data · heightfield materials | 0.3.0 |
| Heightfield, tapered cylinder, scaled shapes | 0.3.0 |
| Instancing, auto-colliders | 0.3.0 |
| Shape casts, point/overlap queries | 0.3.0 |
| Buoyancy | 0.4.0 |
| Character inner rigid body, compound character shapes, `CharacterID` | 0.4.0 |
| Soft bodies, cloth, skinned constraints | 0.4.0 |
| `CharacterVsCharacterCollision` | 0.4.0 |
| `Ragdoll`, `Skeleton`, `SkeletonPose`, `SkeletalAnimation` | 0.4.0 |
| `SimShapeFilter` — cheap sim shape + detailed query shape in one body | 0.4.0 |
| `MutableCompoundShape`, terrain deformation | 0.5.0 |
| `PathConstraint`, gear/rack/pulley | 0.5.0 |
| `StateRecorder`, save/load, determinism | 0.5.0 — `saveState`, `restoreState`, `stateId`, `useRollback` |
| `TrackedVehicleController`, `MotorcycleController` | 0.5.0 |
| Cosserat rods (`RodStretchShear` / `RodBendTwist`) — hair, rope, cables | 0.6.0 — `useRope`, `useHair` (experimental) |
| **Deliberately not scheduled** | `GroupFilterJS` — a JS callback per potential collision pair, inside the step. One WASM→JS crossing per pair would dominate the frame; `GroupFilterTable` covers ragdoll self-collision declaratively · custom `BroadPhaseLayerInterface` / `ObjectVsBroadPhaseLayerFilter` from JS — same cost profile, and the mask and table variants cover every realistic scheme · `PhysicsStepListenerJS` — **not needed**: with the accumulator calling `Step(fixedDt, 1)` in a JS loop, each iteration already *is* a sub-step, so `useBeforePhysicsStep` is pure JS and cheaper. Only required if a caller passes `numCollisionSteps > 1` |
