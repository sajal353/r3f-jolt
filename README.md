# r3f-jolt

Jolt Physics hooks for React Three Fiber.

[![Version](https://img.shields.io/npm/v/r3f-jolt?style=flat)](https://www.npmjs.com/package/r3f-jolt)
[![Downloads](https://img.shields.io/npm/dt/r3f-jolt.svg?style=flat)](https://www.npmjs.com/package/r3f-jolt)

## Requirements

| Peer                  | Range      |
| --------------------- | ---------- |
| `react` / `react-dom` | `>=19`     |
| `@react-three/fiber`  | `>=9`      |
| `three`               | `>=0.156`  |
| `jolt-physics`        | `>=1.1.2`  |

React 19 and R3F 9 are required — R3F 8 cannot run on React 19. The ranges have no ceiling; tested with React 19.3, R3F 9.8, three 0.187 and jolt-physics 1.1.2.

## Install

`jolt-physics` is a **peer** dependency, so you install it yourself. That is what lets you pick the WASM build (see [Choosing a Jolt build](#choosing-a-jolt-build)).

```bash
pnpm add r3f-jolt jolt-physics
```

## Quick start

```tsx
import { Canvas } from "@react-three/fiber";
import { Physics, useBox } from "r3f-jolt";

const Floor = () => {
  const [ref] = useBox({
    size: [50, 1, 50],
    position: [0, -0.5, 0],
    motionType: "static",
  });

  return (
    <mesh ref={ref}>
      <boxGeometry args={[50, 1, 50]} />
      <meshStandardMaterial />
    </mesh>
  );
};

const Crate = () => {
  const [ref] = useBox({
    size: [1, 1, 1],
    position: [0, 8, 0],
    motionType: "dynamic",
    mass: 20,
  });

  return (
    <mesh ref={ref}>
      <boxGeometry args={[1, 1, 1]} />
      <meshNormalMaterial />
    </mesh>
  );
};

export default () => (
  <Canvas>
    <ambientLight />
    <Physics>
      <Floor />
      <Crate />
    </Physics>
  </Canvas>
);
```

Every body hook returns `[ref, api]`. Attach `ref` to the mesh you want driven by the body; `api` is `undefined` on the first render and populated once the body exists.

## Concepts

Read this section once — it explains most of the surprises.

### Props are read at mount

Body hooks create a Jolt body when they mount and **ignore later prop changes**. Creating a body is expensive, and silently rebuilding one mid-flight loses its velocity and contacts. To rebuild a body from new props, change the component's `key`:

```tsx
<Crate key={size.join(",")} size={size} />
```

Anything you want to change at runtime lives on the `api` or on `<Physics>` (`gravity`, `paused`, `debug`).

### `api` is `undefined` on the first render

The body is created in an effect, so guard on it:

```tsx
const [ref, api] = useConvex({ vertices, position: [0, 5, 0], motionType: "dynamic" });

useFrame(() => {
  if (!api) return;
  // …
});

return api ? <mesh ref={ref} geometry={api.geometry} /> : null;
```

Once it exists, every method on it is also safe to call after the body has been killed or the world torn down — they no-op rather than reaching into a dead world. The `undefined` check is only about the first render.

### `<Physics>` renders nothing until the WASM module resolves

Loading Jolt is asynchronous. `<Physics>` returns `null` until the module is ready, so its children never mount early and no hook inside it runs against a missing world. It does not suspend, so it needs no `<Suspense>` boundary — but anything of yours that *does* suspend (`useGLTF`) still needs its own. If the module fails to load, or `settingsOverride` throws, `<Physics>` throws to the nearest error boundary, and the next mount loads again.

### Stepping happens before syncing

`<Physics>` steps the world on `useFrame` with priority `-1`, which runs ahead of every body's transform sync at the default priority, so meshes always show post-step transforms. The priority stays negative on purpose: R3F hands rendering over to a subscriber only when priority is greater than zero.

### Fixed timestep

The world advances in fixed `timeStep` increments (default `1/60`) drawn from an accumulator, so simulation is independent of frame rate. At most `maxSubSteps` (default `4`) steps run per frame; beyond that the accumulator is dropped rather than spiralling. Pass `timeStep="vary"` for frame-delta stepping.

### Interpolation

A fixed timestep almost never lines up with the display's refresh rate: at 60 Hz physics and 144 Hz rendering, most frames have no new simulation state to show. Snapping to the last step makes a body advance on some frames and not others, which reads as judder even though the simulation itself is perfectly smooth.

`interpolate` (on by default) renders each body between the last two steps instead, using the leftover accumulator as the blend factor.

The cost is **one step of latency** — what you see is the world as it was up to `timeStep` seconds ago. That is invisible for scenery and physics props, but if you are drawing a crosshair on a body the player is aiming at, read `api.body.GetPosition()` directly rather than the mesh transform, or turn interpolation off:

```tsx
<Physics interpolate={false}>
```

It is forced off for `timeStep="vary"`, which already lands exactly one step on every frame and so has no gap to fill.

Static bodies are never interpolated, and a body that has just been created or teleported with `setPositionAndRotation` snaps rather than sliding in from where it used to be.

A sleeping body is drawn at the exact pose it came to rest in and is not read again until it wakes, so a scene of settled bodies costs nothing per frame. A sleeping body moved through `bodyInterface` without activating it is not redrawn until it wakes; `api.setPositionAndRotation` handles this for you.

### Units

Jolt is tuned for metres, kilograms and seconds. A 1-unit cube weighing 20 is a sensible crate. Very small or very large shapes need solver tuning; prefer scaling your world to metres.

## `<Physics>`

| Prop                | Default           | Notes                                             |
| ------------------- | ----------------- | ------------------------------------------------- |
| `gravity`           | `[0, -9.81, 0]`   | Live — changing it calls `SetGravity`             |
| `paused`            | `false`           | Stops stepping; bodies stay alive                 |
| `debug`             | `false`           | Default for every child hook's `debug`. Live      |
| `timeStep`          | `1/60`            | Or `"vary"` for frame-delta stepping              |
| `interpolate`       | `true`            | Render between steps; ignored when `timeStep="vary"` |
| `maxSubSteps`       | `4`               | Fixed steps allowed per frame                     |
| `collisionSteps`    | `1`               | Collision sub-steps passed to `Step`              |
| `broadPhaseLayers`  | static + moving   | See [Collision groups](#collision-groups-and-masks) |
| `maxBodies`         | Jolt's default    | Hard cap on bodies in the world; sized at construction |
| `maxBodyPairs`      | Jolt's default    | Broadphase pair cap                               |
| `maxContactConstraints` | Jolt's default | Contact constraint cap                            |
| `maxWorkerThreads`  | Jolt's default    | Only a `…-multithread` build has threads to create |
| `physicsSettings`   | —                 | Solver and sleep settings, [below](#solver-settings). Live |
| `updatePriority`    | `-1`              | Where the step sits in R3F's frame. Must stay negative     |
| `updateLoop`        | `"follow"`        | `"independent"` takes the world off the frame loop; `"fixed"` (experimental) puts it on a timer. [Below](#stepping-it-yourself) |
| `module`            | —                 | An already-initialised Jolt module                |
| `init`              | `wasm-compat`     | A custom module initialiser                       |
| `settingsOverride`  | —                 | `(settings, jolt) => void`, applied last          |

Everything above the `physicsSettings` row except `gravity`, `paused`, `debug` and `physicsSettings` is read when the world is built. Changing one afterwards does nothing until the world is rebuilt, which you do by giving `<Physics>` a new `key`.

`debug` adds and removes the per-hook overlays of every hook that does not set its own `debug`, without touching a body. A hook's own `debug` is read once, at mount.

### Solver settings

`physicsSettings` is applied over whatever the world was built with, so an option you do not name keeps Jolt's default rather than becoming zero. Unlike the caps above it is live: change a value and it takes effect on the next step.

```tsx
<Physics physicsSettings={{ numVelocitySteps: 10, numPositionSteps: 2 }}>…</Physics>
```

The names map one-to-one onto Jolt's `PhysicsSettings` fields with the `m` prefix dropped: `numVelocitySteps`, `numPositionSteps`, `baumgarte`, `speculativeContactDistance`, `penetrationSlop`, `linearCastThreshold`, `linearCastMaxPenetration`, `manifoldTolerance`, `maxPenetrationDistance`, `minVelocityForRestitution`, `timeBeforeSleep`, `pointVelocitySleepThreshold`, `constraintWarmStart`, `useBodyPairContactCache`, `useManifoldReduction`, `useLargeIslandSplitter`, `allowSleeping`, `checkActiveEdges`, `maxInFlightBodyPairs`, `stepListenersBatchSize`, `stepListenerBatchesPerJob`.

Removing the prop does not put the previous values back — there is nothing to put back to, since the settings are the world's own. Name the values you want.

Raising `numVelocitySteps` / `numPositionSteps` stiffens *everything* — every joint, every stack, every contact. If one rope is stretchy, the per-constraint `numVelocityStepsOverride` and `numPositionStepsOverride` are the cheaper tool.

### Stepping it yourself

`updateLoop: "independent"` subscribes to no frame at all. The world then advances only through `api.step()`, which runs exactly what a frame runs — the same accumulator, the same [step callbacks](#step-callbacks), the same event flushes.

```tsx
const { step, timing } = useJolt();

<button onClick={() => step()}>step once</button>   // one `timeStep`
<button onClick={() => step(1 / 10)}>a tenth of a second</button>
```

`step(delta)` feeds `delta` through the accumulator, so it runs as many fixed steps as fit and keeps the remainder — `step()` with no argument is exactly one. It does nothing while `paused`.

`updateLoop: "fixed"` (experimental) runs the world off a timer and the wall clock, as well as on each frame. It keeps time in a background tab, where frames stop, and it never drops a step: time past `maxSubSteps` is what `"follow"` throws away, whereas `"fixed"` ignores that cap and catches up, spending at most 50 ms per tick and leaving the rest for the next. Use it when the step count has to follow real time, as with a [peer](#rollback). It needs a numeric `timeStep`, and `paused` stops its clock. It runs on the page's main thread, so a long task there holds it up until the task ends, and a hidden tab's throttled timer ticks it less often.

**`frameloop="demand"` works out of the box.** On demand, R3F draws a frame only when something asks for one, so a physics world would otherwise freeze mid-fall. `<Physics>` asks for the next frame while any body is awake, and stops asking once they have all gone to sleep — which is the point of demand rather than a workaround for it.

`updatePriority` must stay **negative**. R3F hands rendering to the subscriber the moment any `useFrame` priority is above zero, so a positive value means nothing draws the scene unless you draw it yourself; the library warns if you set one.

## Collision groups and masks

Jolt object layers are built from a **group** and a **mask**: what a body *is*, and what it is willing to collide with.

```tsx
const PLAYER = 1 << 2;
const ENEMY = 1 << 3;

useCapsule({
  height: 1.8,
  radius: 0.35,
  position: [0, 4, 0],
  motionType: "dynamic",
  group: PLAYER,
  mask: ENEMY, // collide with enemies only
});
```

Two bodies collide when each one's group appears in the other's mask. Omit `group`/`mask` and bodies use the default static/moving split. `layer` sets a raw object layer if you have built one yourself.

> **Group and mask are 16 bits each**, not 32 — the object layer packs them as `(mask << 16) | group`, so you get 16 collision groups. A 32-bit filter value brought in from elsewhere silently loses its high half.

`interactionGroups(group, mask)` packs the same pair without a `useJolt()` call, for the places that take a raw layer — a query's `layer` option, or a body's:

```tsx
import { interactionGroups } from "r3f-jolt";

useClosestHitRaycaster({ layer: interactionGroups(PLAYER, ENEMY) });
```

It throws on a value past 16 bits rather than dropping the high half quietly.

Broad-phase layers are configured on `<Physics>`, one entry per layer:

```tsx
<Physics broadPhaseLayers={[{ include: STATIC }, { include: PLAYER | ENEMY }]} />
```

### Group filters

Layers decide what a body **is**. Group filters work one level down and decide which **individual** bodies ignore each other — the ragdoll problem, where a forearm and an upper arm overlap by design and must not shove each other apart.

```tsx
const table = useGroupFilterTable(BONES, (t) => {
  for (let i = 0; i < BONES - 1; i += 1) t.disableCollision(i, i + 1);
});

// …then, on each body:
collisionGroup: { filter: table.filter, groupID: RAGDOLL_ID, subGroupID: bone }
```

The rule in one sentence: **two bodies in different groups always collide; two in the same group collide only if the table allows their two sub-groups.** So one table per ragdoll, with a `groupID` of its own, keeps the filtering local to it.

Worth knowing:

- The table is `undefined` on its owner's first render, and a body reads its filter at **creation** — so bodies needing one belong in a child component the owner renders only once the table exists. `api.setCollisionGroup(...)` is the path for a body that already exists.
- `GroupFilterTable` is refcounted. The hook holds one reference and releases it on unmount; every body built with it holds its own, so a table outlives its owner if bodies still reference it. Do not `destroy()` one yourself.
- This is orthogonal to layers. A filter cannot make two bodies collide that their layers already keep apart.

## Choosing a Jolt build

`jolt-physics` ships several builds. The default is `wasm-compat`, which works everywhere. Override it with `init` (lazy) or `module` (already initialised):

```tsx
import initJolt from "jolt-physics/wasm";

<Physics init={() => initJolt()}>…</Physics>;
```

| Entry point                     | Use for                                                              |
| ------------------------------- | -------------------------------------------------------------------- |
| `jolt-physics/wasm-compat`      | Default; broadest bundler and browser support                        |
| `jolt-physics/wasm`             | Smaller and faster, needs a bundler that emits the `.wasm` asset     |
| `jolt-physics/asm`              | No WASM at all; slow, last resort                                    |
| `jolt-physics/debug-wasm-compat`| Assertions on. Catches double frees and bad parameters — use in tests |
| `…-multithread` variants        | Multithreaded, see below                                             |

The multithreaded builds need `SharedArrayBuffer`, which requires **COOP/COEP headers** on the host:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Many static hosts do not set these, and without them the multithreaded build will not start. Cap worker threads with the `maxWorkerThreads` prop:

```tsx
<Physics init={() => initJolt()} maxWorkerThreads={2} />
```

The prop is accepted by every build and ignored by the single-threaded ones, which have no threads to create. Main-thread is the default, and is the right default: the multithreaded builds buy throughput on worlds large enough to need it and cost you the header requirement above on every page that loads them.

Modules are cached per initialiser, so mounting several `<Physics>` trees instantiates the WASM once.

## Body hooks

`useBox` · `useSphere` · `useCapsule` · `useCylinder` · `useTaperedCapsule` · `useTaperedCylinder` · `useConvex` · `useCompound` · `useMutableCompound` · `useTrimesh` · `usePlane` · `useHeightField` · `useEmpty` · `useAutoCollider`

Plus [`useInstancedBodies`](#useinstancedbodies--one-mesh-one-shape-many-bodies) for many bodies of one kind.

All of them take these options and return `[ref, api]`.

### Shared options

| Option                     | Default                     | Notes                                              |
| -------------------------- | --------------------------- | -------------------------------------------------- |
| `position`                 | —                           | `[x, y, z]`                                        |
| `rotation`                 | `[0, 0, 0, 1]`              | Quaternion                                         |
| `motionType`               | —                           | `"static"`, `"kinematic"` or `"dynamic"`           |
| `mass`                     | Jolt's density-derived mass | Dynamic bodies only; ignored on the others         |
| `massProperties`           | —                           | `{ mass?, inertia? }` — full control, see below     |
| `overrideMassProperties`   | narrowest that fits         | `"calculateMassAndInertia"` · `"calculateInertia"` · `"massAndInertiaProvided"` |
| `scale`                    | —                           | `[x, y, z]`, applied to the collider at creation    |
| `material`                 | —                           | `{ friction?, restitution? }`; `0` is respected    |
| `initialVelocity`          | —                           | `[x, y, z]`, applied at creation                   |
| `initialAngularVelocity`   | —                           | `[x, y, z]`, applied at creation                   |
| `debug`                    | `<Physics debug>`           | Wireframe of the real collider                     |
| `enabled`                  | `true`                      | `false` creates the body without adding it         |
| `userData`                 | —                           | 32-bit uint, readable in contact handlers          |
| `shapeUserData`            | —                           | 32-bit uint, set on the shape                      |
| `motionQuality`            | `"discrete"`                | `"linearCast"` for fast movers                     |
| `group` / `mask` / `layer` | static/moving split         | See [Collision groups](#collision-groups-and-masks) |
| `collisionGroup`           | —                           | `{ filter?, groupID?, subGroupID? }` — which individuals ignore each other |
| `allowDynamicOrKinematic`  | `false`                     | Required to promote a **static** body later        |
| `sensor`                   | `false`                     | Reports contacts, imparts no impulse               |
| `linearDamping`            | `0.05`                      | Jolt's default; set `0` for exact impulse maths    |
| `angularDamping`           | `0.05`                      |                                                    |
| `gravityFactor`            | `1`                         | `0` makes a body float                             |
| `allowSleeping`            | `true`                      |                                                    |
| `onWake` / `onSleep`       | —                           | Delivered after the step, not from inside it       |
| `floats`                   | `true`                      | `false` ignores [water](#water); a number scales its buoyancy |
| `stateId`                  | —                           | The body's Jolt id, for [`saveState`](#save-and-restore) |
| `onEnterWater` / `onExitWater` | —                       | Dry to wet and back, delivered after the step      |
| `allowedDOFs`              | all six                     | Raw `EAllowedDOFs` bit mask                        |
| `lockRotations` / `lockTranslations` | `false`           | Ergonomic wrappers over `allowedDOFs`              |
| `enabledRotations` / `enabledTranslations` | —         | `[x, y, z]` booleans                               |
| `enhancedInternalEdgeRemoval` | `false`                  | Kills ghost bumps when sliding over trimesh terrain |
| `applyGyroscopicForce`     | `false`                     | Spinning bodies precess                            |
| `collideKinematicVsNonDynamic` | `false`                 | Lets a sensor see kinematic and static bodies      |
| `maxLinearVelocity` / `maxAngularVelocity` | Jolt's caps | Clamps a runaway body                              |
| `numVelocityStepsOverride` / `numPositionStepsOverride` | global | Per-body solver iterations           |
| `bodySettingsOverride`     | —                           | `(settings) => void` before the body is created    |

`userData` is **32-bit** — Jolt narrowed it from 64-bit because WebIDL could not marshal 64-bit integers. Larger ids truncate; the library warns in development.

**Kinematic bodies** are moved by you, not by forces, and push dynamic bodies out of the way. Drive them with `moveKinematic` — see [Moving things by hand](#moving-things-by-hand).

**DOF locks are world-space, not local-space.** Jolt changed this in 0.18.0 to match other engines. Locking rotation X locks the *world* X axis however the body happens to be oriented, which is not what most people assume.

**`scale` scales the collider, not your mesh.** The hook wraps its shape in a `ScaledShape` — the same one `api.setScale` builds later, so a later `setScale` *replaces* this rather than compounding with it. The hook's own debug mesh is scaled to match; your mesh is yours. Non-uniform scale is invalid on spheres and capsules and is refused with a warning rather than silently corrected.

**`massProperties` supersedes `mass`.** `{ mass }` alone is the same thing the scalar `mass` does. Adding `inertia` — the diagonal of the inertia tensor about the centre of mass, in kg·m² — is the only way to make a body resist rotation differently from how its shape says it should: a hollow shell, a weighted die, a flywheel. Both survive a `setScale`, which would otherwise recompute them from density × the new volume. Jolt replaces an inertia below about `1e-6` × `mass` (a radius of gyration under a millimetre) with a 1 m sphere's.

Jolt has **no centre-of-mass override**. That comes from the shape, so shift it by building a `useCompound` whose child sits off-centre. And Jolt stores a full inertia tensor but hands it back eigen-decomposed into a diagonal plus a rotation, with the diagonal sorted — the three numbers survive a round trip while their order does not.

**`allowDynamicOrKinematic` cannot be added later.** A static body created without it has no `MotionProperties` at all, so nothing can promote it afterwards. `setMotionType` and `grab` refuse with a warning rather than letting Jolt corrupt memory — in a release build the assertion that catches this is compiled out.

### Shape-specific options

| Hook                | Options                                          |
| ------------------- | ------------------------------------------------ |
| `useBox`            | `size: [x, y, z]`, `convexRadius?`               |
| `useSphere`         | `radius`, `segments?`                            |
| `useCapsule`        | `height`, `radius`, `segments?`                  |
| `useCylinder`       | `height`, `radius`, `convexRadius?`, `segments?` |
| `useTaperedCapsule` | `topRadius`, `bottomRadius`, `height`            |
| `useTaperedCylinder`| `topRadius`, `bottomRadius`, `height`, `convexRadius?`, `renderSegments?` |
| `useConvex`         | `vertices: number[][]`                           |
| `useCompound`       | `shapes: CompoundChild[]`                        |
| `useMutableCompound`| `shapes: CompoundChild[]`                        |
| `useTrimesh`        | `mesh: BufferGeometry \| { position, index? }`, `buildQuality?`, `triangleUserData?` |
| `usePlane`          | `normal?`, `constant?`, `point?`, `halfExtent?`, `renderSize?`, `renderSegments?` |
| `useHeightField`    | `heights`, `sampleCount`, `offset?`, `sampleScale?`, `blockSize?`, `bitsPerSample?`, `range?`, `materialIndices?` |
| `useEmpty`          | `centerOfMass?`                                  |

`convexRadius` defaults to a value derived from the shape's size rather than a fixed `0.05`, which was wrong on small shapes.

`useTrimesh` accepts a `BufferGeometry` directly and derives the index when the geometry is non-indexed. **A trimesh body is always static** — Jolt mesh shapes cannot be dynamic.

`useCompound` children are `{ type, position, rotation?, … }` where `type` is `box`, `sphere`, `capsule`, `cylinder`, `taperedCapsule` or `convex`. An invalid child is skipped with a console error and the rest of the compound still builds.

#### `useMutableCompound` — children that change

```tsx
const [ref, crate] = useMutableCompound({
  shapes: planks,
  position: [0, 2, 0],
  motionType: "dynamic",
});

crate.removeShape(index);
crate.adjustCenterOfMass();

<mesh ref={ref} geometry={crate.geometry} />;
```

| Method | |
| --- | --- |
| `addShape(child, index?)` | Returns the child's index, or -1 for a child that could not be built |
| `removeShape(index)` | Later children move down one. Refuses the last child of a body that moves, which would have no mass |
| `modifyShape(index, position, rotation?, child?)` | Moves a child, and swaps what it is when given `child` |
| `modifyShapes(start, positions, rotations)` | Moves a run of children in one go |
| `adjustCenterOfMass()` | Makes the body turn about the middle of what it now holds |
| `getShapeCount()` / `getShape(index)` | A child's `position` and `rotation` |

- Positions stay in the frame `shapes` was written in, whatever the centre of mass does. The body does not move when the centre of mass does, and a spinning body's children keep their velocities.
- **Nothing moves the centre of mass but `adjustCenterOfMass`**, so call it after a change big enough to feel. A body that lost one side keeps turning about a point it no longer has until you do.
- Mass follows the children. `mass` scales with what is left: 8 kg across eight equal children is 7 kg with one gone. `massProperties` stays as given.
- `api.geometry` is rebuilt in place on every change, and whatever rested on a removed child wakes and falls.
- **A joint on the body moves with the centre of mass**, because Jolt's JS bindings cannot tell a constraint it changed. `adjustCenterOfMass` warns; rebuild the joint with `key`.
- It is slower to collide with than `useCompound`, so use it only when the children really do change.

`useTaperedCylinder` is a cylinder with two radii, and with one of them at zero it is a cone. Flat ends are the whole difference from `useTaperedCapsule`: this stands where a tapered capsule rolls.

`useEmpty` is a body with no collision at all. It moves, sleeps, carries velocity and can be jointed to — it simply never touches anything, which makes it the anchor a one-sided constraint cannot be (that one bolts to the world and cannot move). `api.geometry` is empty, so bring your own mesh.

#### `usePlane` — the ground

**Jolt's plane is not infinite.** It is a half space bounded by `halfExtent`, whose Jolt default is **1000** — and `<PhysicsDebug />` triangulates every body in the world, so leaving it there paints a two-kilometre wireframe quad over your scene. This hook defaults it to **100** instead, and sizes the render mesh separately with `renderSize` (default 20):

```tsx
const [ref, api] = usePlane({ position: [0, 0, 0], motionType: "static" });

return <mesh ref={ref} geometry={api?.geometry} receiveShadow />;
```

The plane is every point where `dot(normal, x) + constant` is zero, so a surface one unit **above** the body's origin has a `constant` of `-1`. Pass `point` instead if that is the wrong way round for you. The render geometry is baked to the plane's orientation and offset, so the mesh needs no transform of its own.

#### `useHeightField` — terrain

Samples are quantised into blocks with a per-block range, so both the shape and the queries walk far less memory than the equivalent `useTrimesh`.

`heights` takes three shapes, all indexed the same way — `z * sampleCount + x`, with sample `(0, 0)` at `offset`:

```tsx
// a function, called once per sample; `null` is a hole
useHeightField({ heights: (x, z) => noise(x, z), sampleCount: 128 });

// a row-major array, `sampleCount²` long; `NaN` is a hole
useHeightField({ heights: loadedFloats, sampleCount: 128 });

// greyscale image data — RGBA reads the red channel
useHeightField({
  heights: { data: imageData, heightRange: [0, 16] },
  sampleCount: 128,
});
```

Worth knowing:

- **`sampleCount` must be a multiple of `blockSize`**, and `blockSize` a power of two in [2, 8]. Both are checked with a readable error rather than left to a Jolt assert.
- **`range` is the span the field can *store*.** It defaults to the span of the samples you gave it, which means `setHeights` can never push a sample outside the terrain's own extremes — silently clamped, not warned. Widen it now for terrain that will be deformed later.
- **`getHeights` and `setHeights` work in whole blocks.** `x`, `z`, `sizeX` and `sizeZ` must all be multiples of `blockSize`. Jolt only asserts on this in a debug build; in a release build a misaligned region reads past the end of the heap, so the hook refuses instead.
- An 8-bit `bitsPerSample` over a wide `range` is 256 discrete steps however precise the samples were, and terrain terraces visibly when the two are mismatched.
- Render geometry is the collider's own triangulation, and `setHeights` regenerates it in place, so the mesh and the physics cannot drift apart. It also wakes whatever sits on the patch, so a body falls into a crater dug beneath it.
- `setHeights` re-quantises every block it touches and the blocks around them, so reading a patch and writing it back moves it slightly: up to 1.2 cm on a test terrain with a 16 m `range` at 8 bits, and it does not settle with more passes.

### Returned api

`api` is `undefined` until the body exists. Once it does, every method below also no-ops if the body has been killed or the world torn down, so a handler that fires during teardown is safe.

Vectors take a three `Vector3` or a `[x, y, z]` tuple; rotations take a `Quaternion` or `[x, y, z, w]`. Arguments are converted into pooled Jolt temporaries, so none of these allocate.

| Field                                   | Notes                                                     |
| --------------------------------------- | --------------------------------------------------------- |
| `body`                                  | `Jolt.Body`                                               |
| `shape`                                 | The **base** shape (see below)                            |
| `geometry`                              | A `BufferGeometry` matching the collider, disposed on unmount |
| `debugMesh`                             | The wireframe mesh, or `null`                             |
| `kill()` / `revive()`                   | Remove from / add back to the simulation without unmounting |
| `setEnabled(bool)`                      | The same pair, as one call                                |
| **Forces** — Jolt spells these `Add*`   |                                                           |
| `applyForce(force, point?)`             | Accumulates for one step                                  |
| `applyTorque(torque)`                   |                                                           |
| `applyForceAndTorque(force, torque)`    |                                                           |
| `applyImpulse(impulse, point?)`         | Instant velocity change                                   |
| `applyAngularImpulse(impulse)`          |                                                           |
| **State**                               |                                                           |
| `setLinearVelocity` / `setAngularVelocity` |                                                        |
| `setVelocities(linear, angular)`        | Both in one call                                          |
| `setPositionAndRotation(p, r, activate?)` | A **teleport** — no implied velocity                    |
| `setMotionType(type)`                   | Refuses an illegal promotion, see above                   |
| `setLayer(layer)` / `setGravityFactor(f)` |                                                         |
| `setCollisionGroup(group)`              | `{ filter?, groupID?, subGroupID? }` — see [Group filters](#group-filters) |
| `sleep()` / `wake()` / `isSleeping()`   |                                                           |
| `resetSleepTimer()`                     |                                                           |
| **Manual control**                      | See [Picking things up](#picking-things-up)               |
| `grab()` / `release()` / `isGrabbed()`  |                                                           |
| `moveKinematic(p, r, deltaTime?)`       | The correct way to drive a kinematic body                 |
| `moveTo(p, r, deltaTime?)`              | The same call, named for a grab loop                      |
| `setScale(scale, updateMassProperties?)` | Replaces the collider with a scaled one                  |
| `saveState()` / `restoreState(bytes)`   | This body alone; see [Save and restore](#save-and-restore) |
| **Shape-specific** | Only on the hooks that can support them                                |
| `setMaterial(m)` / `getMaterial()` | `usePlane` and `useConvex` — see below                 |
| `getTriangleUserData(subShapeID)` | `useTrimesh`                                            |
| `getMinHeight()` / `getMaxHeight()` / `getHeight(x, z)` | `useHeightField`                  |
| `getHeights(...)` / `setHeights(...)` / `isNoCollision(x, z)` | `useHeightField`            |

`shape` is the shape the hook built and owns. After a `setScale` the body is running on a `ScaledShape` wrapping it, so `shape` is no longer the body's own shape — read `bodyInterface.GetShape(api.body.GetID())` if you need that.

### Identifying surfaces

Two mechanisms, for two different shapes of problem — footstep audio, per-surface tyre grip, decals.

**Per triangle, on a mesh.** `useTrimesh`'s `triangleUserData` tags every triangle with a 32-bit number, either as an array or as a function of the triangle index. Read it back off any hit through the `subShapeID` the hit carries:

```tsx
const [ref, api] = useTrimesh({ mesh, triangleUserData: (i) => surfaceOf(i) });

const hit = raycaster?.cast(origin, direction);
if (hit?.hit) console.log(SURFACES[api.getTriangleUserData(hit.subShapeID)]);
```

**Per shape, on a plane or a hull.** `setMaterial` takes a `Jolt.PhysicsMaterial`, which binds a refcount and **nothing else** — no friction, no restitution, no name. It is an identity token: hand one to a shape, read it back with `getMaterial()` or `bodyInterface.GetMaterial(bodyID, subShapeID)`, and compare pointers. Friction and restitution live on the body (`material` on any body hook) and are not per-surface. Only `ConvexShape` and `PlaneShape` bind `SetMaterial`, which is why only those two hooks carry it. The shape takes a reference, so a freshly-made material needs no `AddRef` from you and must **not** be destroyed.

## Many bodies, and colliders you do not write twice

### `useAutoCollider` — the collider comes off the mesh

Every other body hook takes its size as an option, which means the number lives in two places: in the hook, and in the geometry the mesh draws. They drift apart silently. `useAutoCollider` reads the collider off the mesh instead, so it is written once.

```tsx
const [ref, api] = useAutoCollider({
  collider: "box",
  position: [0, 5, 0],
  motionType: "dynamic",
});

<mesh ref={ref} scale={[2, 2, 2]}>
  <boxGeometry args={[1.4, 1.4, 1.4]} />   {/* the only size in the file */}
  <meshStandardMaterial />
</mesh>
```

| `collider` | Derived from                       | Notes                                        |
| ---------- | ---------------------------------- | -------------------------------------------- |
| `"box"`    | `geometry.boundingBox`             | The default                                  |
| `"sphere"` | `geometry.boundingSphere`          | Coarse on anything that is not round         |
| `"hull"`   | The position attribute             | What a dynamic body wants for a complex mesh |
| `"trimesh"`| The triangles themselves           | **Static only** — Jolt does not move a mesh  |

- **The mesh's own `scale` is applied.** Half-extents and hull points are multiplied through it. A sphere cannot take a non-uniform scale, so it uses the largest axis and says so in a warning; reach for `"hull"` for a squashed shape.
- **Geometry that is not centred on its origin is handled**, not ignored. A mesh modelled with its feet at zero gets a `RotatedTranslatedShape` so the collider sits over the mesh rather than half a body below it.
- Everything else is an ordinary body: the whole of the [shared options](#shared-options) and the whole of the [api](#returned-api).
- Read at mount, like every hook. A geometry that changes afterwards needs a new `key`.

### `useInstancedBodies` — one mesh, one shape, many bodies

A body hook is one React component, one mesh and one `useFrame` subscriber per body. That is the right trade up to a few hundred bodies and the wrong one past that. `useInstancedBodies` drives a single `InstancedMesh` instead: one shared Jolt shape, one batched add, one loop writing instance matrices.

```tsx
const [ref, swarm] = useInstancedBodies({
  count: 150,
  collider: { type: "box", size: [0.6, 0.6, 0.6] },
  transforms: (index) => ({ position: [index - 75, 20, 0] }),
  motionType: "dynamic",
});

<instancedMesh ref={ref} args={[undefined, undefined, 150]} frustumCulled={false}>
  <meshStandardMaterial />
</instancedMesh>
```

`collider` is a descriptor — `box`, `sphere`, `capsule`, `cylinder`, `taperedCapsule`, `taperedCylinder`, `convex`, `trimesh`, `compound`, `empty` — with the same fields the matching body hook takes. For anything the descriptors do not cover, pass a function instead: it is the same factory contract the hooks use internally, and it must hand back a shape you own one reference to.

```tsx
collider: (jolt) => {
  const settings = new jolt.SomethingExoticShapeSettings(…);
  const result = settings.Create();
  jolt.destroy(settings);
  const shape = result.Get();
  shape.AddRef();
  result.Clear();
  return { shape, geometry: shapeToGeometry(jolt, shape) };
}
```

Alongside `count`, `collider` and `transforms` it takes `motionType`, `mass`, `massProperties`, `material`, `layer` / `group` / `mask`, `collisionGroup`, `userData` (a value or a function of the index), the damping and sleep options, `activate`, `interpolate`, and `bodySettingsOverride(settings, index)` for the rest.

The api carries `bodies`, `ids`, `count`, the shared `shape` and `geometry`, and `at(index)`:

```tsx
swarm?.at(7)?.applyImpulse([0, 4000, 0]);
```

- **`at(index)` is a deliberate subset of `BodyApi`.** An instance has no mesh and no shape of its own, so the parts of that api about either are absent rather than lying: `setPositionAndRotation`, `setLinearVelocity`, `setAngularVelocity`, `applyImpulse`, `applyForce`, `wake`, `sleep`, `isSleeping`, plus `body`, `id` and `index`. It builds a fresh object per call, so holding one is safe.
- **Instances keep the order `transforms` produced them.** Jolt's batch add sorts the id array it is handed, so the hook keeps its own list: index 7 is always the body transform 7 described.
- **Sleeping instances are skipped.** Reading a transform out of WASM is several boundary crossings; at these counts, paying only for the bodies still moving is the difference that makes the hook worth having. The instance matrix buffer is re-uploaded only when something in that swarm moved.
- **`<PhysicsDebug />` draws every instance**, off one cached geometry. It is still a thousand wireframes: expect it to cost.

## Moving things by hand

There is exactly one rule, and getting it wrong is the most common way to make a physics scene feel dead:

> To **move** a body under your control, use `moveKinematic`. To **teleport** it, use `setPositionAndRotation`.

`setPositionAndRotation` puts the body somewhere with zero velocity. A platform moved that way carries nothing standing on it, and a body carried that way pushes nothing and drops straight down the moment you let go.

`moveKinematic(target, rotation)` instead sets the velocity needed to *arrive* at the target over one step. Jolt then integrates it like any other motion, so it sweeps, pushes and collides properly — and the velocity it built up is still on the body afterwards.

`deltaTime` is optional and defaults to the world's step duration, which is what makes the body land exactly on target. Pass one only to deliberately over- or undershoot, and **do not pass `useFrame`'s delta**: under a fixed timestep that is a different clock, and the error compounds rather than merely scaling — the body overshoots, the next correction is computed from the overshot position, and the drive runs away.

```tsx
const [ref, api] = useBox({ motionType: "kinematic", position: [0, 1, 0] });
const t = useRef(0);

useFrame((_, delta) => {
  t.current += delta;
  api?.moveKinematic([Math.sin(t.current) * 4, 1, 0], [0, 0, 0, 1]);
});
```

## Step callbacks

`useFrame` runs once per rendered frame. A fixed timestep runs however many steps that frame's delta paid for — two, or none, or four. Anything that has to be *integrated* — a force, a thruster, buoyancy, a custom gravity field — has to arrive once per step, or it is applied at the wrong strength and the result depends on the viewer's refresh rate.

```tsx
import { useBeforePhysicsStep, useAfterPhysicsStep } from "r3f-jolt";

const Attracted = () => {
  const [ref, api] = useSphere({ position: [3, 4, 0], gravityFactor: 0 });

  useBeforePhysicsStep(() => {
    api?.applyForce(pullTowards(api.body.GetPosition(), origin));
  });

  useAfterPhysicsStep((delta, index) => {
    // Sampled at the rate the world actually simulates at.
    trail.push(api.body.GetPosition());
  });

  return <mesh ref={ref}>…</mesh>;
};
```

Both take `(delta, index)`: the duration of that step, and its number. `index` is what `api.timing.stepCount` reads while a `before` callback runs, and one less than it reads in the matching `after` one.

**Worth knowing**

- They run **between** Jolt's steps, not inside one. This is not Jolt's `PhysicsStepListener`: no lock is held, so reading positions, applying forces, even creating a body are all fine.
- **Do not call `setState` from one.** A render scheduled from inside the step loop fires once per sub-step, from a `useFrame` at negative priority — the worst place in the frame to schedule one. Write to a ref and read it from a `useFrame` if something on screen has to change.
- Nothing runs while `<Physics paused>`, because nothing is stepping.
- With `timeStep="vary"` there is exactly one step per frame, so these behave like a `useFrame`.
- Subscribers run in the order they mounted. A callback that subscribes another one from inside a step is held until the next step rather than run twice.
- Contact events are still delivered once per frame, after the last step, so a contact made in this step has not been dispatched when your `after` callback runs. Saving a snapshot delivers them first, so with [`useRollback`](#rollback) they arrive once per step.
- A [rollback](#rollback) runs a step again under the same `index`, with `timing.resimulating` true.

## `useConveyor` — belts, walkways and turntables

A conveyor belt is a body whose *surface* moves while the body stays where it is. Jolt applies this per contact, so it drags only what is actually resting on it.

```tsx
const [ref, api] = useBox({
  position: [0, 0.25, 0],
  size: [3, 0.5, 20],
  motionType: "static",
  material: { friction: 1 },
});

const belt = useConveyor(api, { linear: [0, 0, -5] });

// later
belt?.setLinear([0, 0, 5]);
belt?.stop();
```

`linear` is metres per second and `angular` is radians per second about the body's centre of mass — an `angular`-only belt is a turntable. Both default to zero.

`space` decides how those vectors are read. The default `"local"` rotates them by the belt's own rotation, so a belt laid down at an angle carries along itself; `"world"` takes them as given.

Options are read at mount like every other hook. The returned api is what changes a running belt, and is `undefined` until the body exists.

For a belt that never changes speed, skip the hook and declare it on the body:

```tsx
useBox({
  // …
  surfaceVelocity: { linear: [0, 0, -5] },
});
```

Both routes share one record per body, so a hook on a body that already declared `surfaceVelocity` takes over that belt rather than fighting it.

Three things worth knowing:

- **Friction does the dragging.** A belt with `friction: 0` carries nothing, and a light crate on a slow belt slips before it grips.
- **Sleeping bodies report no contacts at all**, so a crate that dozed off on a stopped belt would never notice it start. `wake` handles this and is on by default; turn it off only if you are managing activation yourself.
- **A `useCharacter` is carried too**, friction or not: it reads the belt as the ground's own velocity.

## Constraints

Twelve hooks, one per Jolt constraint type. Each takes two bodies and an options object, and returns `[api]` — `undefined` until both bodies exist, like every other hook here.

```tsx
const Door = () => {
  const [ref, door] = useBox({
    size: [2, 3, 0.2],
    position: [1.3, 2, 0],
    motionType: "dynamic",
    mass: 20,
  });

  const [hinge] = useHingeConstraint(null, door, {
    point: [0, 2, 0],
    hingeAxis: [0, 1, 0],
    normalAxis: [1, 0, 0],
    limits: { min: -Math.PI / 2, max: 0 },
    motor: { state: "position", targetAngle: 0, maxTorqueLimit: 4000 },
  });

  useEffect(() => hinge?.setTargetAngle(open ? -Math.PI / 2 : 0), [hinge, open]);

  return <mesh ref={ref}>{/* … */}</mesh>;
};
```

| Hook | Holds | Leaves free |
| --- | --- | --- |
| `useFixedConstraint` | everything | nothing — a weld |
| `usePointConstraint` | one point | all three rotations |
| `useHingeConstraint` | a point and an axis | one rotation |
| `useSliderConstraint` | orientation and two axes | one translation |
| `useDistanceConstraint` | a distance range | everything else |
| `useConeConstraint` | a point, limits the lean | twist about the axis |
| `useSwingTwistConstraint` | a point, limits lean **and** twist | within the limits |
| `useSixDOFConstraint` | whatever you say | whatever you say |
| `usePathConstraint` | a point on a curve | travel along it; rotation by `rotation` |
| `useGearConstraint` | two rotations in a ratio | everything else: pair with hinges |
| `useRackAndPinionConstraint` | a rotation and a travel in a ratio | everything else: pair with a hinge and a slider |
| `usePulleyConstraint` | a rope's length over two fixed points | everything else |

### The two bodies

Either side takes a body api, a raw `Jolt.Body`, or `null` for the world:

- **`null`** anchors that side to Jolt's fixed world body — a door in a frame that is not itself a body, a chain hanging from nothing. There is no need to create a static body just to have something to join to.
- **`undefined`** means "not ready yet". Body hooks return `undefined` on their first render, so passing one straight through is expected; the joint is created on the render where both bodies exist.

### Points and axes

Every point and axis option comes in three forms: a shared one (`point`, `hingeAxis`) applied to both bodies, and per-body overrides (`point1`/`point2`, `hingeAxis1`/`hingeAxis2`) for the cases where they differ. Values are world-space by default; pass `space: "local"` to give them relative to each body's centre of mass instead.

`useFixedConstraint` and `useSliderConstraint` also accept `autoDetectPoint`, which ignores the points and uses wherever the bodies currently are. It is on by default for the fixed joint, since a weld almost always means "keep these exactly as I placed them".

### Motors

`useHingeConstraint`, `useSliderConstraint`, `useSwingTwistConstraint` and `useSixDOFConstraint` take a `motor`, and expose setters for changing it at runtime:

- **`state: "position"`** drives toward a target and holds it, carrying load. Set `targetAngle` (hinge) or `targetPosition` (slider).
- **`state: "velocity"`** turns or travels at a rate. Set `targetAngularVelocity` or `targetVelocity`.
- **`state: "off"`** releases the joint back to the simulation.
- `maxForceLimit` / `maxTorqueLimit` cap what the motor may apply. Leave them out and the motor is unlimited.
- `spring` decides how hard the motor tracks its target. The default is soft enough that a loaded position motor settles noticeably short of where it was pointed; raise `frequency` (or set `stiffness`) if you want it to arrive.

### Springs and limits

`limits: { min, max }` bounds a hinge (radians) or a slider (metres), and `limitsSpring` makes that bound springy rather than hard. A spring is `{ frequency, damping }` or `{ stiffness, damping }` — setting `stiffness` selects that mode.

### Breaking

`breakForce` (newtons) and `breakTorque` (newton-metres) switch a joint off on the first step that loads it past the limit, and `onBreak({ force, torque })` fires after that step with the load that did it. `setEnabled(true)` mends it.

The load is averaged over the last 1/30 s, so the same impact breaks the same joint at any step rate. A steady load reads its true value; an impact reads its impulse spread over 1/30 s.

```tsx
usePointConstraint(null, plank, { point: [0, 4, 0], breakForce: 5000, onBreak });
```

- The load is what holds the joint together. Limits count; motors do not.
- A limit only takes load once it is reached, so a joint whose limit catches a falling body reads an impact well above the static load.
- `useFixedConstraint` cannot break: Jolt binds no load readout for it, and setting either option warns. A `useSixDOFConstraint` with every axis `"fixed"` holds the same and can break.

### Paths

`usePathConstraint(body1, body2, options)` holds body 2 to a curve fixed to body 1, or to the world with `null`, and leaves it free along the curve.

```tsx
const [ref, car] = useBox({
  size: [1, 0.5, 1],
  position: [0, 1, 0],
  motionType: "dynamic",
  mass: 80,
});

const [path] = usePathConstraint(null, car, {
  points: [
    { position: [0, 1, 0] },
    { position: [8, 3, 0], normal: [0, 1, 0] },
    { position: [8, 1, 8], tangent: [-8, 0, 0] },
  ],
  looping: true,
  rotation: "path",
  motor: { state: "velocity", targetVelocity: 6 },
});
```

| Option | Default | Notes |
| --- | --- | --- |
| `points` | — | `{ position, tangent?, normal? }`. The curve passes through each; fraction `i` is at point `i`. `tangent` defaults to from the point before to the point after, `normal` to world up |
| `looping` | `false` | Joins the last point to the first. Do not repeat the first point |
| `path` | — | In place of `points`: `{ maxFraction, looping?, at(fraction, out), closest?(position, hint) }`, called by Jolt during the step |
| `pathPosition`, `pathRotation` | origin | Where the path sits on body 1 |
| `pathFraction` | `0` | Where body 2 starts. It keeps its offset from that point |
| `rotation` | `"free"` | `"path"` turns body 2 with the curve, `"fixed"` keeps it as it was; `"aroundTangent"`, `"aroundNormal"` and `"aroundBinormal"` leave one rotation free |
| `maxFrictionForce` | `0` | Resists sliding along the path |
| `motor` | off | `{ state, targetFraction, targetVelocity, …limits }` |

The api adds `setMotorState`, `setTargetVelocity`, `setTargetFraction`, `setMaxFrictionForce` and `getPathFraction`. `samplePath({ points, looping }, perFraction?)` returns the curve as `Vector3[]`, for drawing a rail. `debug: true` draws it too; `<PhysicsDebug />` draws only the joint.

- **`targetVelocity` is metres per second, `targetFraction` is a fraction.** A position motor's spring works in fractions, so it pulls harder across long spans than short ones. As with any position motor, walk a far target over rather than jumping to it, and a load sags against the spring.
- **A path with a `normal` along its tangent throws at mount**, naming the fraction: nothing says which way is up there. The default normal is world up, so a path that goes vertical, a loop for one, needs its own.
- **A `points` path looks for body 2 near where it last was**, up to one fraction either way, so a coaster stays on its own track where the path crosses itself. A body knocked further than that is pulled back rather than moved along. A `path` searches all of itself unless you give it `closest`.
- It runs through JS rather than Jolt's own Hermite path, which the bindings cannot construct: about 50 µs per joint per step on the debug build.
- It cannot break: Jolt binds no load readout for it.

### Gears, racks and pulleys

These tie motions together and hold nothing in place, so each moving part still needs a joint of its own.

```tsx
const [hinge1] = useHingeConstraint(null, small, { point: [0, 2, 0], hingeAxis: [0, 0, 1], normalAxis: [1, 0, 0] });
const [hinge2] = useHingeConstraint(null, large, { point: [3, 2, 0], hingeAxis: [0, 0, 1], normalAxis: [1, 0, 0] });

useGearConstraint(small, large, {
  hingeAxis: [0, 0, 1],
  teeth: [10, 20],
  hinges: [hinge1, hinge2],
});
```

| Hook | Options | Ratio |
| --- | --- | --- |
| `useGearConstraint(gear1, gear2, …)` | `hingeAxis` (or `hingeAxis1`, `hingeAxis2`), `teeth: [n1, n2]` or `ratio`, `hinges` | Gear 1 turns `-n2 / n1` times gear 2 |
| `useRackAndPinionConstraint(pinion, rack, …)` | `hingeAxis`, `sliderAxis`, `teeth: { pinion, rack, length }` or `ratio`, `hinge`, `slider` | `ratio` radians of pinion per metre of rack |
| `usePulleyConstraint(body1, body2, …)` | `bodyPoint` (or `bodyPoint1`, `bodyPoint2`), `fixedPoint1`, `fixedPoint2`, `ratio`, `minLength`, `maxLength` | The rope is `length1 + ratio × length2` long |

- **Pass `hinges`, or `hinge` and `slider`.** Without them only the speeds are tied, so the two parts slowly slip out of step. They are read live, since those joints exist a render later. Each must turn the same way as the axis given here and start at its zero angle, or the correction pulls the wrong way.
- **Gear `hinges` need one gear to turn a whole number of times per turn of the other**, 10:30 or 30:10. Jolt's correction reads hinge angles that wrap at ±π, which at a ratio like 20:30 reads as a false error each time round, so `hinges` is ignored there with a warning and only the speeds stay tied.
- A gear or rack can take `breakTorque`; it reads no force. A pulley cannot break: Jolt binds no load readout for it.
- A pulley goes slack rather than pushing: `minLength` is 0 and `maxLength` is the length at mount. `setLength(min, max)` winches it, and `getCurrentLength()`, `getMinLength()` and `getMaxLength()` read it.
- **Nothing stops a body at a fixed point.** The rope is a sum of distances, so a body pulled up to one carries on through it. Leave room, or use limits of your own.
- A hinge reads its angle wrapped to ±π, so compare gears with that in mind.
- `debug` draws these as a line between the two bodies, which does not mean the joint is failing: they hold no shared point.

### Worth knowing

- **Every runtime setter wakes both bodies.** A settled joint puts its bodies to sleep, and a sleeping body ignores a retargeted motor until something else wakes it. The hooks call Jolt's `ActivateConstraint` for you; `api.activate()` is there if you need it directly.
- **Options are read once at mount**, like the body hooks. Change a joint at runtime through its setters, or rebuild it with `key`.
- **`debug: true`** draws the joint: body 1's centre → its anchor → body 2's anchor → body 2's centre. The middle segment has zero length while the constraint holds, so a visible line there is the solver failing to close the gap. `<PhysicsDebug />` draws every joint in the world the same way, in a single buffer — see [Debug rendering](#debug-rendering).
- **`useFixedConstraint` returns a `TwoBodyConstraint`**, not a `FixedConstraint`. Jolt binds the settings but not the class; nothing is lost, since a weld has no runtime controls.
- **Two joined bodies still collide with each other** unless you keep them apart or filter them. A hinge whose door overlaps its own frame is held open by the contact, not by the joint.
- **`stateId`** names the joint for [`saveState`](#save-and-restore), and `saveState()` / `restoreState(bytes)` on the api save it alone: its accumulated impulses and motor state.

## Picking things up

Grabbing, carrying, resizing and throwing a body — the WebXR "pick it up" case, though nothing here is XR-specific. The library owns no input: these are the same calls a controller, a pointer or a gamepad would drive.

```tsx
const [ref, api] = useBox({ size: [1, 1, 1], position: [0, 1, 0], motionType: "dynamic", mass: 4 });

// Grab: switches to kinematic, remembering what it was.
const onSelectStart = () => api?.grab();

// Carry: drive it, do not teleport it.
useFrame(() => {
  if (api?.isGrabbed()) api.moveTo(controllerPosition, controllerRotation);
});

// Resize while held. Jolt shapes are immutable, so this swaps the collider.
const bigger = () => api?.setScale([1.5, 1.5, 1.5]);

// Release: hands it back to the simulation.
const onSelectEnd = () => api?.release();
```

**The throw is free.** `release()` applies no impulse. The velocity the carry accumulated is already on the body, so letting go while moving throws it in the direction of travel at the speed you were moving. If you want a stronger throw, carry faster or add an `applyImpulse` yourself.

**Grabbing a static body** needs `allowDynamicOrKinematic: true` at creation. Without it `grab()` warns and does nothing.

### Runtime scale

Jolt shapes are immutable, so `setScale` replaces the body's collider with a `ScaledShape`. Three things follow from that:

- It is **always rebuilt from the base shape**, so calls replace rather than compound: `setScale([2,2,2])` twice leaves the body at 2×, not 4×.
- **Non-uniform scale is invalid on spheres and capsules.** `setScale([2,1,1])` on a sphere is refused with a warning naming what Jolt's `MakeScaleValid` would have suggested. Boxes, cylinders and hulls take any scale.
- **An explicit `mass` is preserved.** `SetShape` recomputes mass from density × the new volume, silently discarding what you asked for; the hook reapplies it. Pass `setScale(s, false)` to skip the recompute entirely.

Scale the collider and your mesh together — the hook mirrors the scale onto its own `debugMesh`, but your mesh is yours:

```tsx
const [scale, setScale] = useState(1);
const resize = (next: number) => {
  setScale(next);
  api?.setScale([next, next, next]);
};

return <mesh ref={ref} scale={scale}>…</mesh>;
```

A `useTrimesh` body stays static however you scale it, and a negative scale component on a mesh shape flips its winding.

## Sleep and wake

Jolt deactivates bodies that have come to rest, and reactivates them when something disturbs them. Both are reported per body:

```tsx
const [ref, api] = useBox({
  position: [0, 5, 0],
  motionType: "dynamic",
  onSleep: () => console.log("settled"),
  onWake: () => console.log("disturbed"),
});

api?.isSleeping();
```

Handlers are read fresh on every render, so unlike the creation options they always see the current closure.

Jolt reports activation from *inside* the step, where touching the world is unsafe, so events are queued and delivered right after it — the same deferral contacts use. The listener is only installed while at least one body asks for these, and `allowSleeping: false` opts a body out of sleeping entirely.

## `useCharacter`

A character controller built on `CharacterVirtual`.

```tsx
const [api] = useCharacter({
  position: [0, 4, 0],
  options: {
    height: { standing: 1.8, crouching: 0.9 },
    radius: { standing: 0.35, crouching: 0.35 },
    moveSpeed: 6,
    jumpSpeed: 7,
  },
});

useFrame((_, delta) => {
  api?.update(direction, jump, crouch, Math.min(delta, 1 / 30));
});
```

`update(direction, jump, crouched, deltaTime, options?)` — `direction` is a world-space `Vector3` and is **not** mutated. The trailing options are `{ ignoreHorizontalMovementLock?, addToVelocity?, overrideUpdate? }`. `overrideUpdate(velocity, up, deltaTime)` replaces the velocity before the move.

`options` is optional and deep-merged with the defaults. Alongside the movement settings it exposes `maxSlopeAngle`, `maxStrength`, `characterPadding`, `penetrationRecoverySpeed`, `predictiveContactDistance`, `enhancedInternalEdgeRemoval` (stops catching on a triangle mesh's inner edges) and `uprightSpeed`.

**The feet point along gravity, and up is the other way.** Change `gravity` on `<Physics>` to any direction and the character turns itself to it at `uprightSpeed` (radians a second, `2π` by default, `Infinity` at once), about its middle, while it falls; reversed gravity turns it head over heels. Ground, slopes, steps and jumping follow the new up at once. `rotation` is its facing at mount, and `direction` stays world-space.

The character's position is its **feet**, so a settled character on a floor whose top face is `y = 0` reports `y ≈ 0`. The shape is swapped only when the crouch state changes, and a stand-up with no room overhead is retried on the next update rather than taken. `api.setShape(children | shape | null)` swaps in a shape of your own, placed from the feet, until `null` hands back the standing or crouching one; it returns `false` and changes nothing when the shape has no room. Compound children are built and freed by the hook; a Jolt shape stays yours. A shape that does not reach down to the feet leaves the character unsupported on land. Debug meshes track the character every frame whether or not you call `update`.

Its weight presses on a dynamic body it stands on, under its centre, and never more than that body's own weight, so a heavy character on a light float sinks it rather than spinning it.

Top-level options, all init-once:

- `shape: { standing, crouching? }` replaces the capsules with compound children placed from the feet (the same children `useCompound` takes).
- `innerBody: true | { standing, crouching? }` adds a kinematic body that follows the character, so raycasts, sensors and the solver see it. Without it a `CharacterVirtual` is invisible to the rest of the world. `innerBodyLayer` and `innerBodyIDOverride` set its layer and a fixed body ID. `stateId` names the character for [`saveState`](#save-and-restore).
- `collideWithCharacters` (on by default) adds the character to the world's character-vs-character registry, so characters block each other.
- `collideWithSoftBodies` (off by default): the character walks through cloth, and its `innerBody` pushes the cloth aside. Jolt's character queries report contacts well short of a soft body, so a character colliding with one stops about a metre away.
- `userData` is what the character reports itself as in other characters' contacts.

The api adds `characterID`, `innerBodyID`, `hasCollidedWith(bodyID)`, `hasCollidedWithCharacter(api | characterID)` and `getActiveContacts(target?)`, which fills plain objects instead of allocating each call.

All eleven `CharacterContactListener` callbacks are options and stay live: `onContactValidate`, `onCharacterContactValidate`, `onContactAdded`, `onContactPersisted`, `onContactRemoved`, `onCharacterContactAdded`, `onCharacterContactPersisted`, `onCharacterContactRemoved`, `onContactSolve`, `onCharacterContactSolve` and `onAdjustBodyVelocity`. They run synchronously inside `update`, and the contact object passed to them is reused: copy what you keep. Normals point from the character towards what it touches. Belts from `useConveyor` carry a character.

## Water

`<WaterVolume>` is a box of water. Bodies in it float, are dragged towards its `flow`, and report crossing in and out.

```tsx
<WaterVolume
  position={[0, -2, 0]}
  size={[20, 4, 20]}
  surfaceLevel={-0.3}
  waves={(x, z, time) => 0.1 * Math.sin(x - time)}
  flow={[1, 0, 0]}
  onEnter={(event) => splash(event.position, event.velocity)}
>
  <mesh>{/* drawn at the box's centre */}</mesh>
</WaterVolume>
```

Props, all live except `layer`: `position` (the box's centre), `size`, `surfaceLevel` (defaults to the top of the box), `waves`, `buoyancy` (`1.2`), `linearDrag` (`0.5`), `angularDrag` (`0.05`), `flow`, `priority`, `layer`, `onEnter`, `onExit`, `debug`.

- **Buoyancy is relative to each body's own density**: `1` hovers, above floats, below sinks, whatever the body's mass. Jolt has no volume for a mesh, height field or plane, so those don't float.
- **It runs before every physics step**, not every frame, so a float bobs the same at any frame rate.
- **`waves(x, z, time)`** is the surface's height above `surfaceLevel` on the physics clock (`api.timing.elapsed`). Each body floats on the wave under it, tilted to its slope. Leave room in `size` for the crests.
- **Overlapping volumes**: the one with the highest `priority` owns a body; on a tie, the one mounted first.
- **A body asleep in the water is still in it**, and fires no exit. Changing a volume wakes what is in it.
- Only the box picks bodies; the surface is level in world space unless `waves` moves it.
- Jolt's drag grows with the square of speed, so it is weak near rest: a float takes a while to settle, and a fast one can leap clean out, unless `linearDrag` is raised.
- `onEnter`/`onExit` fire for each volume a body crosses into or out of, with `{ bodyID, userData, position, velocity }`. The body options `onEnterWater`/`onExitWater` fire only between dry and wet. `api.water.sample(point)` answers how deep a point is.

### `useSwimming(character, options?)`

Swimming for a `useCharacter`, as its `overrideUpdate`:

```tsx
const swim = useSwimming(character, { depth: 1.2 });

useFrame((_, delta) => {
  swim.setVertical(keys.up ? 1 : keys.down ? -1 : 0);
  character?.update(direction, jump, false, delta, {
    overrideUpdate: swim.overrideUpdate,
  });
});
```

In water deeper than `depth` the character floats with its feet that far down, swims at `speed` of its walking speed, rises or dives at `verticalSpeed` on `setVertical`, and drifts with the flow unless `followFlow` is off. Read `swimming`, `moving` (across the water rather than treading it) and `depth` back each frame.

The shape is yours. To put a swimmer in a swimming position, swap a shape in with `api.setShape` when `moving` turns true, turned with `character.SetRotation` to face the way it swims, and float the feet at the depth that shape needs with `swim.setFloatDepth(depth | null)`. **Systems › Water** does this, keeping the body's centre where it is as the shape changes.

## Soft bodies

`useSoftBody(geometry, options?)` simulates a `BufferGeometry` as cloth or an inflatable, and hands back a copy of it that follows the simulation:

```tsx
const flag = useMemo(() => new PlaneGeometry(3, 2, 24, 16), []);
const [ref, api] = useSoftBody(flag, {
  position: [0, 4, 0],
  pinned: (point) => point.x < -1.49,
  mass: 1.5,
  wind: [3, 0, 1.5],
});

return <mesh ref={ref} geometry={api?.geometry} />;
```

Read at mount: `position`, `rotation`, `weld` (`1e-4`), `pinned` (geometry indices or `(position, index) => boolean`), `mass` (total; Jolt's default is 1 kg a vertex), `compliance` and `shearCompliance` (`1e-5` × a vertex's inverse mass), `bendCompliance`, `bend` (`"none"` · `"distance"` · `"dihedral"`), `angleTolerance`, `lra` (`"none"` · `"euclidean"` · `"geodesic"`), `lraMaxDistanceMultiplier`, `tetrahedra` with `volumeCompliance`, `maxLinearVelocity`, `facesDoubleSided`, `allowSleeping`, `selfCollision`, `userData`, `layer`, `group`, `mask`, `collisionGroup`, `enabled`, `debug`, `normals`, `settingsOverride(shared, creation)`. Live: `pressure`, `iterations`, `vertexRadius`, `friction`, `restitution`, `gravityFactor`, `linearDamping`, `wind`, `airDrag` (`1`), `floats`, `onEnterWater`, `onExitWater`.

The api: `body`, `geometry`, `debugMesh`, `vertexCount`, `setEnabled`, `applyForce`, `applyImpulse`, `setLinearVelocity`, `setPosition`, `wake`, `sleep`, `isSleeping`, `getVertex`, `setVertex`, `setVertexVelocity`, `pin`, `isPinned`, `setWind`, `faceOf`.

- **Vertices are welded by position**, so a `BoxGeometry`'s 24 seam vertices simulate as 8 corners while the copy keeps its UVs and seams. Every vertex index in the api is a geometry index.
- **Positions are interpolated** between steps like every body, and normals are recomputed when they move (`normals: false` skips it). A sleeping soft body uploads nothing.
- **`airDrag` and `wind`** push each face along its normal, against its motion through the air, before every step. Air drag is what lets cloth drift and settle rather than swing like chain.
- **`pressure`** inflates a closed mesh. Build balls from an `IcosahedronGeometry`: a UV sphere's poles fan sliver triangles into one vertex that never stops trembling. `restitution` on a resting body trembles the same way.
- **Hanging cloth** wants some `bendCompliance` (`0.01`–`0.1`) and, with `lra` tethers, a `lraMaxDistanceMultiplier` of about `1.02`; at exactly rest length the tethers fight the edges and the pinned rows shimmer.
- **Stiff fine cloth explodes**: past about 40 × 40 quads, edges, shear or bending near `0` compliance fight each other until the sheet flies apart. The default `compliance` stays clear of that. A long sheet hanging from one edge stretches instead; `lra` tethers or more `iterations` hold it to length.
- **To drag a vertex**, call `setVertexVelocity` towards the target from `useBeforePhysicsStep`. `pin` + `setVertex` moves a point the cloth cannot pull back on, and a hard pull whips it.
- `applyForce` acts on every vertex alike. `applyImpulse` and `setLinearVelocity` go to the free vertices; a pinned one moves only when set.
- Rays and shape casts hit soft bodies; `faceOf(hit.subShapeID)` names the geometry triangle. `useBodyContacts` and `useSensor` work on soft bodies and on whatever touches them, and `useSoftBodyContactListener` is the raw listener. A `useCharacter` walks through soft bodies; give it an `innerBody` to push them. Soft bodies float in `<WaterVolume>` per vertex, so a light ball wants a high `floats`.
- Collision is per vertex: thin or fast shapes can slip between vertices, and `vertexRadius` keeps cloth off what it rests on.

Soft bodies are the most expensive thing in Jolt. Step time grows with vertices × `iterations` (release build, 5 iterations):

| Vertices | ms per step |
| -------- | ----------- |
| 100      | 0.08        |
| 576      | 0.39        |
| 1024     | 0.70        |
| 2025     | 1.38        |
| 4096     | 2.78        |

A few hundred vertices per cloth and a couple of thousand in a scene leave room for everything else.

### Skinned cloth

`skin` puts cloth on a character: a cape, a skirt, a banner on a back. Each vertex follows bones the way a skinned mesh does, and may stray from there only as far as you allow.

```tsx
const [ref, cape] = useSoftBody(capeGeometry, {
  skin: { mesh: model.mesh, maxDistance: (point) => (point.y > 1.52 ? 0 : 0.5) },
  iterations: 10,
});
```

- **`skin.mesh`** is the `SkinnedMesh` whose skeleton the cloth follows. The geometry is in that mesh's own space, as a garment exported with the character is, and it is weighted through its own `skinIndex`/`skinWeight` (indices into `mesh.skeleton.bones`), or entirely to **`skin.bone`**. The cloth is placed from the mesh, so `position` and `rotation` are ignored.
- **`skin.maxDistance`** (number or `(position, index) => number`, metres) is how far a vertex may leave its skinned position; unlimited by default. `0` holds a vertex to the skin, and so do `pinned` vertices. **`skin.backStopDistance`** and **`skin.backStopRadius`** keep a vertex out of a sphere behind the skinned surface — the body under the cloth. "Behind" is against the face normals, so wind faces counter-clockwise seen from outside. Use it where cloth rests on the body, like a cape's top over the shoulders: on hanging cloth that keeps touching it, the hard push out jitters.
- Live: **`skinConstraints`** (`true`; off, only the held vertices follow) and **`skinnedMaxDistanceMultiplier`** (`1`). **`snapToSkin()`** puts every vertex back on the skin, at rest, on the next step: after teleporting the character.
- The bones are three.js's own matrices, scale included, so the cloth sits exactly where the skin is drawn. They go to Jolt before every step, and the cloth is drawn against the bones as they are when it renders, so it does not trail the character. **Call `useSoftBody` after whatever moves the bones** (a mixer, `useRagdoll`) so it draws on this frame's pose.
- Hold pinned and `maxDistance: 0` vertices to bones that move together. If the skin stretches the distances between held vertices, the rigid edges between them can never be met and the cloth shakes, harder with more `iterations`. A little `bendCompliance` (`0.001`) keeps air drag from rippling the cloth near a held edge.
- Collide cloth with a ragdoll's torso at most: collision is per vertex, so a thin limb slips between vertices and tangles it, and cloth trapped under a lying body thrashes. A ragdolling character's cape wants `skinConstraints: false`, since the skin may lie under the floor.

### Self-collision

Jolt's soft bodies collide only with rigid bodies: cloth folds through itself and two soft bodies pass through each other. `selfCollision` keeps vertices apart, in a pass after each step.

```tsx
const napkinOnJelly = { thickness: 0.15, group: 1 };
useSoftBody(jellyGeometry, { pressure: 40, selfCollision: napkinOnJelly });
useSoftBody(napkinGeometry, { selfCollision: napkinOnJelly });
```

- **`thickness`** (metres) is how near two vertices may come. It is vertex against vertex, so give at least 1.25 × the vertex spacing of the coarser body or vertices slip between each other. What rests on a body sits `thickness` above it.
- **`group`**: soft bodies with the same number also keep apart from each other; without one, a body keeps apart only from itself. Neighbours along an edge or segment, and vertices built nearer than `thickness`, never collide.
- **`stiffness`** (`1`) is how much of an overlap goes each step and **`friction`** (`0.5`) how much of their sliding touching vertices lose, both 0 to 1. All read at mount, on `useSoftBody`, `useRope` and `useHair`.
- A sleeping body holds still under an awake one, and wakes when hit faster than 0.5 m/s.
- Cloth draped over a soft body's edges slides off, since Jolt's own constraints pull its vertices back together during the step; it rests on a top it fits on. Thin, fast parts can pass through each other between steps.
- It costs about 0.6 µs a vertex each step, in JS.

## Ropes

`useRope(options)` simulates a rope, cable or strand as a Cosserat rod: every segment carries an orientation, so unlike a chain of distance joints it resists twisting and has a frame to draw along.

```tsx
const [ref, rope] = useRope({
  points: [[-1, 3, 0], [1, 3, 0]],
  segments: 24,
  pinned: "both",
});

return (
  <group ref={ref}>
    {rope && (
      <mesh geometry={rope.geometry}>
        <meshStandardMaterial />
      </mesh>
    )}
  </group>
);
```

Read at mount: `points` (relative to `position`) or `curve` (a three.js `Curve<Vector3>`), `segments` (resamples `points` into equal segments; `16` for a `curve`), `position`, `pinned` (`"start"` · `"end"` · `"both"` · vertex indices), `clamp`, `curl`, `stretchCompliance` (`0`), `bendCompliance` (`0.01`), `mass` (total; 1 kg a vertex by default), `lra` (`"none"` · `"euclidean"` · `"geodesic"`), `lraMaxDistanceMultiplier`, `render` (`"tube"` · `"ribbon"` · `"line"` · `"none"` · a `BufferGeometry`), `radialSegments` (`8`), `smoothing` (`0`), `stateId`, `maxLinearVelocity`, `allowSleeping`, `userData`, `layer`, `group`, `mask`, `collisionGroup`, `enabled`, `debug`, `settingsOverride(shared, creation)`. Live: `attach`, `radius` (`0.02`), `renderRadius`, `iterations`, `friction`, `restitution`, `gravityFactor`, `linearDamping`, `wind`, `airDrag` (`1`), `floats`, `onEnterWater`, `onExitWater`.

The api: `body`, `geometry`, `debugMesh`, `vertexCount`, `segmentCount`, `restLength`, `length()`, `getRotation(segment, target?)`, `getSegmentMatrix(segment, target?)`, and the soft-body members `setEnabled`, `applyForce`, `applyImpulse`, `setLinearVelocity`, `setPosition`, `wake`, `sleep`, `isSleeping`, `getVertex`, `setVertex`, `setVertexVelocity`, `pin`, `isPinned`, `setWind`, `saveState`, `restoreState`.

- **Tying an end:** `attach: { start?, end? }` takes `{ body, point? }` for each end: a body hook's api or a `Jolt.Body` (a car's `carBody`), with `point` in the body's own space. `body: null` ties the end to `point` in the world; `undefined` waits for a body not mounted yet, holding the end where it is. Before every step the end is put on its point, carrying the body's velocity, and an end tied at mount swings there even with `clamp`. A newly tied end, or one whose body was teleported, travels there at up to 8 m/s rather than jumping, so the rope is not whipped after it. `attach` is live: leave an end out and it lets go, getting back the mass it had before it was tied (an end `pinned`, or held by `pin`, stays put); tie a free end later and it is pinned and travels to its point. A moved `point` moves the pull limit too. A body that leaves the world lets go, leaving the end where it was.
- **Pulling:** a tied end has no mass, so the rope alone only follows. With both ends tied, `attach.pull` (default on) adds a distance limit at the rope's length between the two points, which tows a car or holds a weight; `attach.stateId` names it in `saveState`. It runs straight between the points, so for a rope over a wheel set `pull: false` and carry the load with `usePulleyConstraint`. To hang a body from a fixed point, tie that end to the world rather than pinning it. Tie to a body within the rope's length: one farther off is yanked in. A rope weighs 1 kg a vertex unless given a `mass`, enough to shove a light body it is dragged against.
- **A pinned end swings freely** about its pin. `clamp` holds it in the direction it was built with instead, as a fitting holds a cable.
- **Two stiffnesses, not three.** `stretchCompliance` covers stretch and shear, `bendCompliance` bend and twist: Jolt has one value for each pair. `0.01` hangs like rope, `1e-5` holds its shape like cable.
- **`curl`** makes the authored shape the rest shape, so a pre-curled strand springs back to it. Off, the rest shape is straight.
- **`lra` tethers** stop a rope stretching past its length however hard it is pulled. Each free vertex is tethered to the nearest pin on either side: `"geodesic"` measures along the rope, `"euclidean"` straight across.
- **`geometry`** is the rope as drawn, interpolated, and rewritten in place each frame it moves; a sleeping rope uploads nothing. A `"tube"` of `radius` is turned by each segment's frame, so a striped material shows the twist. A `"ribbon"` `2 × radius` wide turns to face the camera; where the rope points straight at the camera it goes edge-on, so give it a double-sided material. `"line"` is segments for `<lineSegments>`. A tube or ribbon has normals and a `uv`: v is metres along the rope at rest, and a tube's u runs round it. Put it under the `ref` object, which follows the rope. The material is yours.
- **Your own geometry:** pass one as `render`, modelled along +Z with z in metres along the rope at rest and x, y across it. `geometry` is that model bent along the rope each frame, twisting with it, its normals turned and its other attributes, index and groups kept; past either end it carries straight on. The hook neither changes nor disposes yours.
- **Meshes per segment** (chain links, beads): `render: "none"` builds nothing, and `getSegmentMatrix(i, matrix)` gives segment `i`'s world transform as drawn this frame, at its middle and turned by its frame, ready for `InstancedMesh.setMatrixAt`. Read it in a `useFrame` after `useRope`'s, in the same component.
- **`smoothing: n`** draws `n` more points between each two vertices, on a curve through them, so a rope of few segments draws without kinks; the debug overlay still shows the vertices. **`renderRadius`** draws thicker or thinner than `radius`, which still sets the collision thickness and the drag.
- **`getRotation(segment)`** is the segment's material frame as of the last step: local +Z along the segment, +X turning with the twist.
- **`radius`** is the collision thickness: vertices keep that far off what they touch, and `airDrag` acts on a segment `2 × radius` wide, across it only.
- **Rays and shape casts do not hit a rope**: it has no faces. `useBodyContacts` and `useSensor` work on it as on any soft body.
- A hanging rope settles faster and stretches less with more `iterations` (Jolt's default is 5), some `linearDamping` and `lra: "geodesic"`.

## Hair

> **Experimental.** `useHair` and everything on it may change in a minor release.

`useHair(options)` simulates guide strands as Cosserat rods, all in one soft body, their roots following a head, and draws many more strands between them on the GPU.

```tsx
const [ref, hair] = useHair({
  root: { scalp: headMesh },
  grow: { mesh: headMesh, count: 200, length: 0.3, fall: 0.8, where: (point, normal) => normal.y > 0.3 },
  render: { count: 6000, width: 0.0007 },
  hairFriction: 0.25,
});

return (
  <group ref={ref}>
    {hair && (
      <mesh geometry={hair.geometry} customDepthMaterial={hair.depthMaterial ?? undefined} castShadow>
        <meshStandardMaterial color="#4a2e1c" side={DoubleSide} onUpdate={hair.patchMaterial} />
      </mesh>
    )}
  </group>
);
```

Read at mount: `root`, `strands` (polylines, root first, xyz per vertex, in the root's space) or `grow` (`mesh`, `count`, `length`, `segments` (`8`), `fall` (`0.5`), `curl: { radius, turns }`, `seed` (`1`), `where(position, normal)`), `stretchCompliance` (`0`), `bendCompliance` (`10`), `curl` (on), `mass` (total; 1 g a vertex by default), `lra` (`"geodesic"`), `lraMaxDistanceMultiplier` (`1.05`), `maxDistance`, `render` (`"line"` · `"ribbon"` · `"tube"` · `"none"` · `{ count, width, tipWidth, clump, smoothing, seed, lod }`), `radialSegments` (`4`), `stateId` and the soft-body body options. Live: `radius` (`0.004`), `renderRadius`, `render`'s `width` (`0.0008`), `tipWidth`, `clump` (`0.3`), `hairFriction`, `hairFrictionCell`, `iterations`, `friction`, `restitution`, `gravityFactor`, `linearDamping`, `wind`, `airDrag` (`1`).

The api: `body`, `geometry`, `debugMesh`, `strandCount`, `getStrand(i, target?)`, `snapToRoots()`, `patchMaterial(material)`, `depthMaterial` and the soft-body members.

- **`root`** is what the roots follow: `{ object }`, any object's world matrix, such as a bone; `{ body }`, a rigid body or a body hook's api; or `{ scalp }`, a skinned mesh, each strand riding the skin under its root. The hair is built once the root is there, and rebuilt if it changes.
- **Roots are held by Jolt's skinned constraints**: the root vertex and the one after it exactly, so a strand turns with its root; the rest swing. **`maxDistance`** (metres, or a function of the distance along the strand and its length) also keeps every vertex that close to where its root carries its built shape, for hair that keeps a style.
- **`grow`** grows strands on a mesh's surface as modelled, roots spread by area from a seeded generator: the same seed grows the same hair. `fall` bends them from the surface normal towards the ground, `where` keeps roots off the face.
- **Tethers** (`lra`) tie every vertex to its root, so a strand cannot stretch however fast the head moves.
- **Compliance works against vertex mass**: hair is 1 g a vertex, which is why its `bendCompliance` default is 10 where a rope's is 0.01. Scale it with `mass`.
- **Drawn strands.** `render: { count }` draws that many strands in one draw call, each blended from a guide and its two nearest, curved through their points (`smoothing`, default 2 points between) and gathered onto its own guide towards the tip by `clump`. Only the guides' points go to the GPU each frame, as a float texture; the ribbons are spread facing the camera in the vertex shader. `patchMaterial(material)` makes any built-in material draw them (pass it as `onUpdate` or `ref`); `depthMaterial` goes on the mesh's `customDepthMaterial` so they cast shadows. Every guide needs the same number of points; grown hair has. `width` and `tipWidth` are half-widths in metres. `geometry` holds the strands' layout, not positions: its bounds are kept around the guides.
- **`lod: { near, far, minFraction }`** draws all strands within `near` metres of the camera and `minFraction` (`0.1`) of them beyond `far`. The simulated guides do not change; remount with fewer `segments` for that.
- **`hairFriction`** stands in for hair against hair: before each step every vertex's velocity is pulled that far, 0 to 1, towards the average of the vertices in its cell of `hairFrictionCell` metres (default the mean segment length), so a clump moves as one. Strands do not otherwise collide with each other; `selfCollision` makes them, but on thousands of fine strands it is expensive and rarely worth it.
- **Colliders.** Hair collides with rigid bodies at `radius`. Give the hair and a character's neck and shoulder colliders one `collisionGroup` with a table that disables those pairs, and strands rest on the head without catching where it meets the body. Convex hulls, spheres, capsules and compounds of them make the smoothest heads; roots must start outside every collider.
- **`snapToRoots()`** puts every strand back in its built shape on its root, at rest, after teleporting the character; it holds them there for a few steps while the rods come round, and leaves a vertex held by `pin` held.
- A body root is read where it will be as each step ends, so it is exact and replays. An object or a skinned scalp is read as it stands when the step runs, like skinned cloth, and the drawn strands are moved onto it as it is drawn. Animated roots are only as reproducible as the animation.
- Hair sleeps like any body once nearly still, and a slow swing can stop slightly off where gravity would leave it: `allowSleeping: false` keeps it going.

## Ragdolls

`useCharacterModel` fits a ragdoll to a skinned character; `useRagdoll` builds it and drives the bones.

```tsx
const { scene, animations } = useGLTF("/character.glb");
const [mixer] = useState(() => new AnimationMixer(scene));

const model = useCharacterModel(scene, { mass: 70 });
const [ragdoll] = useRagdoll(model, { mode: "hardKeying", mixer });

// later: ragdoll.setMode("passive"), ragdoll.blendToAnimation(0.8)
```

### `useCharacterModel(object, options?)`

Fits from the skin in its **bind pose**, so the current animation does not matter. Every `SkinnedMesh` sharing the first one's skeleton contributes.

- **Bones:** picked by name (UE/Quaternius and Mixamo naming): pelvis, the lowest and highest spine bones, head, upper arm, forearm, hand, thigh, calf, foot. Fingers, toes, twist/IK/helper and end bones, the root and clavicles never become bodies (`NON_PHYSICAL_BONES`); they ride on their nearest kept ancestor, listed in `model.excluded`. `bones` names the set explicitly, `exclude` replaces the patterns.
- **Shapes:** capsules on limbs and head, boxes on pelvis and spine, from the vertices each bone carries (`minWeight` 0.5) — length from the 5th–95th percentile along the bone, radius from the `radiusPercentile` (0.9) of distances.
- **Mass:** `mass` (70 kg) spread by anthropometric share.
- **Joints:** swing-twist with limits by bone kind; knees and elbows bend one way only.
- **`overrides`:** `{ [bone]: { shape: "capsule" | "box" | "convex" | CompoundChild, mass, joint, exclude } }`.
- **`debug`:** draws the fitted bodies on the bones, following the animation. Defaults to `<Physics debug>`.
- **`toJSON()`** returns the config; pass it back as `config` to skip fitting.

Returns `{ mesh, meshes, config, excluded, toJSON }`. `selectRagdollBones` and `classifyBone` are exported for custom selections.

### `useRagdoll(model, options?)`

One body per fitted bone, joined by swing-twist constraints, built in the bind pose and snapped onto the character as it stands. Parents and children never collide, nor do parts overlapping at rest; two ragdolls do.

| `mode`         | Bodies                | Drawn from  |
| -------------- | --------------------- | ----------- |
| `"passive"`    | dynamic, limp         | the bodies  |
| `"hardKeying"` | kinematic, on the animation exactly | the animation |
| `"softKeying"` | dynamic, sprung toward the animation (`keyingFrequency` 3 Hz, `keyingDamping` 1, gravity cancelled) | the bodies |
| `"motors"`     | dynamic, joint motors toward the animation's joint angles (`motorStrength` 10, `motorTorque` cap) | the bodies |

- `setMode` switches at runtime on the same bodies; velocity carries over.
- `kinematicBones` keeps the named bones kinematic and on the animation in every mode but `passive` — legs that stay planted while the upper body reacts. `setKinematicBones` changes them.
- `mixer` is the animation to follow. **The hook updates it**, just before reading the pose; do not also update it elsewhere (drei's `useAnimations` does).
- `motorStrength` is how many times over a joint's motor can hold what hangs off it; a joint sags at most about 1/strength radians.
- Also `layer`, `group`, `mask`, `userData`, `friction`, `restitution`, `linearDamping`, `angularDamping`, `gravityFactor`.

The api: `ragdoll`, `rig`, `bodies`, `bones`, `constraints`, `mode`, `setMode`, `setKinematicBones`, `bodyOf(bone)`, `boneOf(bodyID)`, `applyImpulse(impulse, bone?, point?)`, `setLinearVelocity`, `setLinearAndAngularVelocity`, `getRootTransform`, `bounds`, `setPose` (teleport onto the bones), `blendToAnimation(seconds, then?)` (get-up: blends joint by joint from where the ragdoll lies into whatever the mixer plays — a get-up clip — then hands over to `then`), `activate`, `isActive`, `resetWarmStart`.

Bodies are interpolated like any other and `<PhysicsDebug />` draws them and their joints. Jolt's `Stabilize()` evens out neighbouring masses, so a hand ends up heavier than `config` says.

## `useCar`

A wheeled vehicle built on `VehicleConstraint`.

```tsx
const [api] = useCar({
  position: [0, 2, 0],
  driveType: "awd",
  vehicleSize: { length: 4, width: 1.8, height: 1 },
  wheelSettings: { radius: 0.35, width: 0.28, offsetForward: 1.4, offsetDown: 0.3 },
});

const state = api?.update({ forward, backward, left, right, handbrake, modifier });
```

`update` returns `{ position, rotation, velocity, wheels }`. **The returned object and its vectors are reused between calls** — copy anything you need to keep.

Wheel offsets are named for their axes: `offsetForward` is `+Z` to the front axle, `offsetDown` is the drop from the body centre to the wheel centres. `castType` is `"cylinder"` (default), `"sphere"` or `"ray"`.

### Braking

Braking is independent of `driveType`. The service brake acts on all four wheels, biased towards the front because weight transfers forward under deceleration; the handbrake acts on the **rear axle only**.

| Option            | Default | Notes                                                  |
| ----------------- | ------- | ------------------------------------------------------ |
| `brakeTorque`     | `6000`  | Total service-brake torque, split across both axles    |
| `brakeBias`       | `0.8`   | Fraction of `brakeTorque` sent to the front axle       |
| `handBrakeTorque` | `8000`  | Total handbrake torque, applied to the rear axle only  |

Each axle's share is split evenly between its two wheels, so the defaults give 2400 per front wheel, 600 per rear wheel, and 4000 of handbrake per rear wheel. `brakeBias: 0.5` is a balanced setup; `1` is front-only.

### Drivetrain

`telemetry()` returns `{ rpm, gear, ratio, clutch }`, in an object reused between calls. `gear` is 0 in neutral and negative in reverse; `clutch` runs from 0, disengaged, to 1.

`torqueCurve` is the fraction of `maxTorque` by fraction of the engine's maximum RPM, as `[rpmFraction, torque]` points. Jolt holds the engine at its minimum RPM through the clutch, so a car on a curve of zeros still creeps in first gear under throttle.

```tsx
torqueCurve: [[0, 0.5], [0.7, 1], [1, 0.65]],
```

### Tire callbacks

A tire's friction is already mixed with the `material.friction` of what it is on, so a slippery surface needs no callback. These two are for grip that depends on more than that. Each is a JS call inside the step, so keep it cheap, keep it free of world changes, and keep it pure if the world is replayed.

`tireGrip(tire)` sets how much a grounded tire may push. `tire` carries `wheel`, `bodyID`, `suspensionImpulse`, `longitudinalFriction`, `lateralFriction`, `longitudinalSlip`, `lateralSlip` and `deltaTime`, and is reused between calls. `longitudinalImpulse` and `lateralImpulse` start as friction × suspension impulse; write to them to change the limit. It runs once per wheel per solver iteration, about 9 times a wheel per step. Wheels are 0 front left, 1 front right, 2 rear left, 3 rear right.

```tsx
tireGrip: (tire) => {
  if (tire.bodyID !== ICE_STATE_ID) return;
  tire.longitudinalImpulse *= 0.12;
  tire.lateralImpulse *= 0.12;
},
```

`combineFriction(wheel, direction, tireFriction, body)` returns the friction to use, once per wheel for `"longitudinal"` and once for `"lateral"` each step. Without it the rule is `√(tireFriction × body friction)`.

Either has to be given at mount for it to run. After that, each render's function is the one called.

## `useTank`

Two tracks on a `TrackedVehicleController`. Wheels are the left track front to back, then the right; each track is driven at its rear wheel, and the first and last wheels ride high with no travel, to carry it over what it meets.

```tsx
const [api] = useTank({
  position: [0, 2, 0],
  vehicleSize: { length: 6.4, width: 3.4, height: 1 },
  wheelSettings: { radius: 0.3, width: 0.3, span: 5.7, offsetDown: 0.5 },
});

const state = api?.update({ forward, backward, left, right, brake });
```

`update` returns `{ position, rotation, velocity, wheels }`, reused between calls. `api` also has `body`, `constraint`, `telemetry()`, `debugGroup` and `geometry`.

Turning with no throttle below `pivotSpeed` spins it on the spot, tracks running opposite ways. Under way, the inside track runs at `turnRatio`.

| Option                               | Default              | Notes |
| ------------------------------------ | -------------------- | ----- |
| `wheelSettings.count`                | `9`                  | Wheels per track |
| `wheelSettings.span`                 | required             | First wheel to last, along Z |
| `wheelSettings.offsetDown`           | required             | Hull centre to road wheels. Sets the ground clearance |
| `wheelSettings.endRaise`             | `0.3`                | How far above the road wheels the end wheels ride |
| `suspension`                         | `0.3`, `0.5`, `1` Hz | `{ minLength, maxLength, frequency }` |
| `castType`                           | `"cylinder"`         | `"ray"` is cheapest, but catches on the side of a low obstacle and stays there |
| `turnRatio`                          | `0.6`                | Inside track's speed in a moving turn |
| `pivotSpeed`                         | `1`                  | m/s, below which turning pivots |
| `brakeTorque`                        | `15000`              | Per track |
| `trackFriction`                      | `4`, `2`             | `{ longitudinal, lateral }` |
| `trackInertia`                       | `100`                | kg m². A lighter track slips at a launch, more so at a longer step. Moving the body leaves the tracks spinning: remount with `key` to reset it |
| `trackDamping`                       | `0.05`               | Fraction of a track's spin lost per second. Scale it down as `trackInertia` goes up, or the top speed drops |
| `mass`, `maxTorque`                  | `4000`, `500`        | |
| `maxPitchRollAngle`                  | `60`                 | |

`stateId`, `rotation`, `torqueCurve`, `combineFriction`, `layer` and `debug` work as on `useCar`. A track has no `tireGrip`: Jolt binds that callback for wheeled controllers only.

## `useMotorcycle`

Two wheels on a `MotorcycleController`, whose lean spring tips the bike into a turn and stands it back up. Wheel 0 is the front.

```tsx
const [api] = useMotorcycle({
  position: [0, 1.2, 0],
  vehicleSize: { length: 0.8, width: 0.4, height: 0.6 },
  wheelSettings: { radius: 0.31, width: 0.05, offsetForward: 0.75, offsetDown: 0.27 },
});

const state = api?.update({ forward, backward, left, right, handbrake, modifier });
```

`update` returns the same reused object as `useCar`. `api` also has `body`, `constraint`, `telemetry()`, `setLeanController(enabled)`, `debugGroup` and `geometry`. With the lean controller off, nothing holds the bike up.

| Option                  | Default         | Notes |
| ----------------------- | --------------- | ----- |
| `lean.maxAngle`         | `45`            | Degrees |
| `lean.springConstant`   | `5000`          | |
| `lean.springDamping`    | `1000`          | |
| `lean.integrationCoefficient`, `lean.integrationCoefficientDecay` | `0`, `4` | |
| `lean.smoothingFactor`  | `0.8`           | |
| `steerRate`             | `4`             | Full lock per `1 / steerRate` seconds, counted in steps |
| `maxSteerAngle`, `casterAngle` | `30`, `30` | Degrees |
| `suspension`            | `0.3`, `0.5`, `1.5` and `2` Hz | `{ minLength, maxLength, frontFrequency, rearFrequency }` |
| `brakeTorque`, `brakeBias` | `750`, `2/3` | Split front to rear |
| `handBrakeTorque`       | `1500`          | Rear wheel only |
| `mass`, `maxTorque`, `clutchStrength` | `240`, `150`, `2` | |

`stateId`, `rotation`, `castType`, `torqueCurve`, `tireGrip`, `combineFriction`, `maxPitchRollAngle`, `layer` and `debug` work as on `useCar`.

**The lean spring limits the step.** With the default spring the bike is stable up to a step of about 1/35 s. Steady steps of 1/30 s or longer throw it over, and it warns once. Use a fixed `timeStep` of 1/60, which holds at any frame rate, or halve the spring: `lean: { springConstant: 2500, springDamping: 500 }` holds at 1/30 s. With `timeStep: "vary"`, a slow frame or two is fine but a low frame rate is not.

## Queries

Five ways to ask the world a question, none of which move anything or add anything to it.

| Hook | Asks |
| ---- | ---- |
| `useClosestHitRaycaster` · `useAnyHitRaycaster` · `useAllHitsRaycaster` | what does this **ray** hit |
| `useShapeCaster` | what does this **shape** hit, swept along a direction |
| `useShapeOverlap` | what would this shape be **touching**, placed here |
| `usePointQuery` | which body is **at this point** |
| `useBroadphaseQuery` | what is **near** here, by bounding box alone |

Every one of them takes `layer`, `broadPhaseLayer` and `ignoreBodies`, and every one reuses its result objects between calls — copy anything you need to keep. All of them are cheap enough to call every frame; only `useShapeCaster` allocates, and only when it is re-aimed (see below).

### Raycasting

Three hooks, same options and same hit shape, differing only in which hits they keep:

| Hook                      | Returns              | Use it for                                        |
| ------------------------- | -------------------- | ------------------------------------------------- |
| `useClosestHitRaycaster`  | the nearest hit      | picking, ground checks, aiming                    |
| `useAnyHitRaycaster`      | *a* hit, cheapest    | line of sight — "is anything in the way"          |
| `useAllHitsRaycaster`     | every hit, nearest first | shooting through glass, listing what a beam crosses |

```tsx
const [raycaster] = useClosestHitRaycaster();

useFrame(() => {
  const hit = raycaster?.cast(origin, direction);
  if (hit?.hit) console.log(hit.point, hit.normal, hit.bodyID);
});
```

`cast(origin?, direction?)` accepts `Vector3`s or tuples and returns `{ hit, fraction, distance, point, normal, bodyID, subShapeID }`. `subShapeID` names the part of a composite shape that was hit — the triangle of a mesh, the child of a compound — and is what [identifying surfaces](#identifying-surfaces) is looked up by. `fraction` is along the ray; `distance` is `fraction × |direction|`, so the ray's length is meaningful.

`useAllHitsRaycaster` returns an **array** of that shape, sorted nearest-first, and empty on a miss.

Result objects and the array are reused between casts — copy anything you need to keep. Casting allocates nothing, so calling one every frame is fine.

Any-hit stops at the first hit the traversal meets rather than comparing distances, which is why it is the cheapest and why the hit it reports is *not* necessarily the nearest.

Pass `layer` to cast against something other than the moving layer. The default (`LAYER_MOVING`) masks both groups, so it sees static geometry too.

### `useShapeCaster` — sweeping a shape

A ray is a line with no width, so it cannot answer *would this fit through there*. A shape cast can: it sweeps a real collider along a direction and reports what stops it.

```tsx
const [, body] = useCapsule({ height: 1.2, radius: 0.45, position: [0, 1, 0] });

const [caster] = useShapeCaster({
  shape: body?.shape,
  direction: [0, 0, -10],
});

useFrame(() => {
  const hit = caster?.cast(position, rotation);
  if (hit?.hit) console.log(hit.fraction, hit.contactPointOn2);
});
```

`shape` is usually a body's own `api.shape`, which is `undefined` until that body mounts — the caster waits for it and stays `undefined` in the meantime, exactly as a constraint waits for its bodies. It holds a reference to the shape while it lives, so a caster outliving its body is safe rather than a crash.

`cast(position?, rotation?, direction?)` — each argument falls back to the last one used, so a caster that only moves can be called with one. The length of `direction` is how far the sweep reaches.

Re-aiming rebuilds Jolt's `ShapeCast`, which is the one allocation any query here makes — a few percent of the cost of the cast itself, and only when the aim actually changes. It is not avoidable: a `ShapeCast` caches the shape's world bounds when it is built, so one that is nudged in place keeps searching where it used to be and silently finds nothing.

`mode` picks the collector and, with it, the return type:

| `mode` | Returns |
| ------ | ------- |
| `"closest"` (default) | the first thing the sweep meets |
| `"any"` | *a* hit, cheapest — for "is the path blocked" |
| `"all"` | every body along the sweep, nearest first |

A hit carries `fraction`, `distance`, `bodyID`, `subShapeID`, `contactPointOn1` (on your shape), `contactPointOn2` (on the body hit), `penetrationAxis`, `penetrationDepth` and `isBackFaceHit`.

Also: `scale`, `backFaces` (hit the inside of triangles), and `returnDeepestPoint` for a sweep that starts already overlapping.

### `useShapeOverlap` — what is in this region

```tsx
const [probe] = useShapeOverlap({ shape: blastShape, mode: "all" });

const detonate = (at: Vec3Tuple) => {
  for (const hit of probe?.overlap(at) ?? []) damage(hit.bodyID, hit.penetrationDepth);
};
```

Same three modes and the same hit shape minus `fraction`, `distance` and `isBackFaceHit`. Trigger volumes, blast radii, "is this spawn point clear", "select everything in the box" — all of them are this rather than a ray.

`maxSeparationDistance` also reports bodies within that distance of touching. `internalEdgeRemoval` drops the ghost hits a shape gets from the interior edges of a triangle mesh, where two triangles meet and neither is really a wall.

### `usePointQuery` — what is here

```tsx
const [query] = usePointQuery();
const hit = query?.query([x, y, z]);
```

The cheapest question in the library: no shape, no direction, no sweep. It returns `{ hit, bodyID, subShapeID }`, or an array of them in `"all"` mode.

A very short ray is the usual substitute and answers a different question — a ray has to *enter* a body, so one starting inside reports nothing.

### `useBroadphaseQuery` — what is near

```tsx
const [broad] = useBroadphaseQuery();
const nearby = broad?.collideSphere(position, 20); // body ids
```

`castRay` · `collideAABox` · `collideSphere` · `collidePoint` · `collideOrientedBox` · `castAABox`, all returning an array of body ids and nothing else.

This is the acceleration structure alone: **bounding boxes, no shape ever looked at**. Its answer is always a *superset* of the exact one, so it is right for AI perception, spatial culling, and narrowing a set before an exact test — and wrong for anything that has to be true.

Jolt binds no ready-made broadphase collectors, so the library supplies its own and every hit costs one call into JS. That is affordable precisely because the answers are meant to be small; it is not a query to run against the whole world every frame.

### Filtering

| Option | Effect |
| ------ | ------ |
| `layer` | Object layer to query against. Defaults to `LAYER_MOVING`, which masks both groups and so sees static geometry too |
| `broadPhaseLayer` | Skip whole regions of the tree before any shape is looked at. Index into `broadPhaseLayers` on `<Physics>` |
| `ignoreBodies` | Bodies the query pretends are not there |

`ignoreBodies` is also settable at runtime — `api.setIgnoredBodies([body])` — which is usually necessary rather than convenient: the body doing the asking does not exist yet when the query hook mounts, and without it a self-query reports itself at zero distance.

### `overlapsAABox` / `overlapsOrientedBox`

Two plain functions, not hooks — box-against-box with no world involved, for culling and region tests you want answered without asking the simulation anything.

```tsx
const { Jolt } = useJolt();

overlapsAABox(Jolt, { centre, halfExtents, rotation }, { min, max });
```

## Contact events

Jolt allows exactly **one** contact listener per physics system, its callbacks run *inside* the step, and the `Body` / `ContactManifold` pointers are valid only for the duration of the call. Both hooks below hide that.

### `useBodyContacts` — the common case

Filtered to one body, with data copied out of the manifold and **delivery deferred to the next frame**, so calling `setState` in a handler is safe.

```tsx
const [ref, api] = useSphere({ radius: 0.4, position: [0, 5, 0], motionType: "dynamic" });

useBodyContacts(api?.body, {
  onEnter: (contact) => {
    if (contact.userData === HAZARD) api?.kill();
  },
});
```

A `ContactInfo` is `{ bodyID, userData, shapeUserData, point, normal, penetrationDepth, impactSpeed, impulse, frictionImpulse }` describing **the other** body. It is pooled — copy anything you keep past the handler. On `onExit` only `bodyID` and `userData` are meaningful, because the manifold is already gone.

`normal` points **from your body towards the other one**, so negating it is the direction your body was pushed. Both sides of a contact therefore read a normal that means the same thing to each of them, which Jolt's own does not: its manifold normal runs from body 1 to body 2 in an ordering the subscriber cannot see. `useContactListener` gets that raw manifold unchanged.

#### How hard it hit

`impactSpeed`, `impulse` and `frictionImpulse` are `0` unless you ask for them, because the estimate runs a solver pass per contact per step:

```tsx
useBodyContacts(api?.body, { onEnter: (c) => bang(c.impulse) }, { contactForce: true });
```

`impactSpeed` is the closing speed along the contact normal in m/s, read before the solver ran. `impulse` is the normal impulse in kg·m/s and `frictionImpulse` the tangential one, so a scrape reads a large `frictionImpulse` and a straight drop reads none.

Both come from Jolt's `EstimateCollisionResponse`, which runs the contact solver on this one contact, including restitution, friction, rotation and surface velocity. They match what the solver applies within a couple of percent. They are still estimates, because the real solver also sees every other contact on both bodies.

`impulse` is *momentum*, so it scales with the mass of what was hit. To threshold across bodies of different sizes, divide that back out: `impulse * body.GetMotionProperties().GetInverseMass()` is the velocity change the blow would have caused, and compares a boulder against a pebble where the raw number does not.

A body that is not dynamic — static *or* kinematic — counts as immovable, which is what Jolt's solver does.

### `useSensor` — what is inside a volume

A body created with `sensor: true` reports contacts and imparts no impulse. `useSensor` gives those contacts their own names and, more usefully, keeps the set of bodies currently inside:

```tsx
const [ref, api] = useBox({ position: [0, 2, 0], size: [4, 4, 4], motionType: "static", sensor: true });

const [inside] = useSensor(api?.body, {
  onIntersectionEnter: (contact) => arm(contact.bodyID),
  onIntersectionExit: (contact) => disarm(contact.bodyID),
});
```

`inside` is a `readonly number[]` of body ids in entry order. Keeping that list by hand from a pair of enter/exit counters looks right and drifts, because a body can leave in two ways that are not moving:

- **It falls asleep.** Jolt only keeps a sensor contact while the other body is awake, so a crate that settles inside a trigger fires an exit one step later without having moved, and an enter again when it wakes. `useSensor` holds that exit back and keeps the body in `inside`; pass `keepSleeping: false` for Jolt's raw behaviour.
- **It is destroyed.** A body killed while asleep inside gets no exit from Jolt at all — its contact went away when it slept. The held exit is delivered instead, so the list still empties.

One case survives either way: if the **sensor** moves off a sleeping body, no exit fires until that body wakes, because Jolt has no contact left to remove. Set `allowSleeping: false` on the bodies you track if that matters.

`useSensor` and `useBodyContacts` can both subscribe to the same body.

### `useContactListener` — raw

Every contact, delivered synchronously inside the step, with arguments already `wrapPointer`ed.

```tsx
useContactListener({
  onContactValidate: (body1, body2) => body1.GetUserData() !== body2.GetUserData(),
  onContactAdded: (body1, body2, manifold, settings) => {
    settings.mCombinedRestitution = 0.9;
  },
});
```

Many components can subscribe; the library multiplexes them onto Jolt's single listener. `useSoftBodyContactListener({ onSoftBodyContactValidate, onSoftBodyContactAdded })` is the same for soft bodies, whose contacts Jolt reports once per step and pair. `onContactValidate` accepts by default and handlers run in registration order — the first `false` rejects the pair.

Inside these handlers: **do not** retain a `Body` or manifold past the call, **do not** call `setState`, and **do not** create or destroy bodies. Use `useBodyContacts` when you need any of that.

### Subscribing a store

`useJolt().contacts` exposes `subscribe(cb) => unsubscribe` and `getSnapshot()`, so you can drive `useSyncExternalStore` or a zustand store from contact activity without the library owning your state.

## Save and restore

`saveState()` returns the whole world as a `Uint8Array`: every body, contact, constraint and character, and the step clock. `restoreState(bytes)` puts it back, `timing.stepCount` included. Both are on `useJolt()`.

```tsx
const { saveState, restoreState } = useJolt();

const checkpoint = saveState();
// …later
restoreState(checkpoint);
```

**Everything needs a `stateId`.** A snapshot names bodies by their Jolt id, and Jolt hands ids out in whatever order things mount, so a world mounted in a different order could not take the snapshot. A `stateId` makes the id yours.

| Hook | What its `stateId` names |
| --- | --- |
| Body hooks, `useSoftBody` | The body |
| `useCar`, `useTank`, `useMotorcycle` | The chassis body, and the vehicle constraint in the constraint numbering |
| `useInstancedBodies` | Instance `i` is body `stateId + i` |
| `useRagdoll` | Part `i` is body `stateId + i`; the joint into part `i` is constraint `stateId + i` |
| Constraint hooks | The constraint. Numbered apart from bodies |
| `useCharacter` | The character, and its inner body unless `innerBodyIDOverride` says otherwise |

Body ids run from 0 to `maxBodies - 1` and are unique per world; constraints and characters each have their own numbering. `saveState` throws, naming the hooks, if anything lacks one; a clash throws at mount, naming whoever holds the id; `restoreState` throws, listing the ids that differ, if the world does not hold exactly what the snapshot does. Constraints with a `stateId` are also solved in `stateId` order, so two worlds mounted differently simulate a snapshot alike.

`saveState({ body, constraint, character })` saves only what the filters pick, each a function of `stateId`; a kind with no filter is left out. A filtered snapshot carries no contacts, gravity or step clock, and restores into any world that holds at least its ids. Body, soft-body, constraint and character apis each have `saveState()` / `restoreState(bytes)` for themselves alone.

**A big world restores in parts**: save it as several filtered snapshots, a share of the ids each, and restore one a frame. Each leaves a world that can step, its restored bodies beside ones still to come; all of them together put the bodies where a whole restore would, without its contacts and clock. A restore costs about 5 µs a body (release build).

`isSameState(a, b)` compares two snapshots byte for byte, which is the determinism check: the same scene run twice to the same step gives the same bytes.

- **The same build and platform only.** Jolt is deterministic across runs of one build; a different wasm build, browser or CPU is not guaranteed to round floats alike.
- **Ragdolls and soft bodies must be built identically** on both sides, from the same model and options.
- **Your own state is not saved.** What the hooks keep in JS to run the world is: a character's inertia and posture, a car's reverse logic, `useSwimming`, a joint's load towards `breakForce`, a sensor's `inside`. A shape given to a character's `setShape` is not. Contact and water events already delivered are not taken back; later ones follow the restored world.
- A character is moved by its `update` call, not by the step, so it replays only if your code calls `update` the same way.
- **A ragdoll driven by animation and skinned cloth do not replay**, because they read the animation at frame rate. A passive ragdoll does.

Shapes that change are saved too, when the hook has a `stateId`:

- **`useMutableCompound`** restores to the byte, children and centre of mass and all. It can only bring back children it has held, so a fresh mount refuses a snapshot holding one added later, unless the same child has been added since.
- **`useHeightField`** adds 8 bytes per sample in the area `setHeights` has touched. A restore that has to write heights is only exact to `setHeights`' quantisation, about 1 cm, so a replay across a dig is close rather than byte-identical. With nothing dug since the snapshot it writes nothing and stays exact.

## Rollback

> **Experimental.** `useRollback`, `api.replay`, `timing.resimulating` and `updateLoop: "fixed"` may change in a minor release.

`useRollback({ capacity })` keeps a snapshot of the last `capacity` steps. When an input turns up late, `rewind(step)` goes back to it and runs forward to the present, so the world ends up where it would be had the input come on time. This is the core of rollback netcode: predict, then correct.

```tsx
const inputs = new Map<number, Input>();

const Player = ({ socket }) => {
  const rollback = useRollback({ capacity: 120 });
  const [ref, api] = useSphere({ stateId: 1, radius: 0.5, position: [0, 1, 0] });

  // Read inputs by step, here and only here, so a re-run sees the corrected one.
  useBeforePhysicsStep((_, step) => {
    const input = inputs.get(step) ?? lastKnownBefore(inputs, step);
    if (input) api?.applyForce(input.force);
  });

  useEffect(() => {
    socket.onmessage = ({ step, input }) => {
      inputs.set(step, input);
      if (!rollback.rewind(step)) requestFullState();
    };
  }, [rollback, socket]);

  return <mesh ref={ref}>…</mesh>;
};
```

| `useRollback` returns | |
| --- | --- |
| `rewind(step)` | Re-simulates from the start of `step`. True if the world now reflects it, which includes a step not yet reached. False, with the world untouched, if `step` has left the history |
| `snapshotAt(step)` | The world as `step` began, or `null`. Compare two peers' with `isSameState` to detect a desync. The bytes are written over once `step` leaves the history: `slice()` them to keep them |

`api.replay(bytes, untilStep)` is the primitive underneath, for your own history: restore a snapshot and run forward to a step.

- **Everything that changes the world belongs in a step callback, keyed by step.** A force applied from a `useFrame` or a click is not in the re-run.
- **Check `timing.resimulating` before a side effect.** Re-run steps fire step callbacks, contact events and `onBreak` again, with it true. A sound belongs behind it.
- **The bodies must stay the same across the history.** A `rewind` past a body that mounted or unmounted throws, naming it, so keep a pool rather than spawning.
- **`rewind` and `restoreState` throw inside a step callback.** The step under way would carry on with the old clock. Call them where the input or snapshot arrives.
- **Each step saves the whole world**, at about 6 µs and 135 bytes a body: comfortable at a few hundred bodies, a third of a 60 Hz frame at a thousand.
- A rewind costs one restore plus every step it re-runs, within a single frame, so long rewinds in a busy world will show. A corrected body jumps to its new place; smoothing that is the game's call.
- A restore from anywhere else, of the world or of one object, empties the history, since a rewind past it would undo it. `timeStep` must be numeric.
- The [limits of save and restore](#save-and-restore) apply: the same build and platform only.

## `useJolt`

Returns the physics context: `Jolt` (the module), `joltInterface`, `physicsSystem`, `bodyInterface`, `layers`, `groups`, `objectLayer(group, mask)`, `contacts`, `activation`, `constraints`, `steps`, `temps`, `timing`, [`step(delta?)`](#stepping-it-yourself), [`saveState(filter?)` / `restoreState(bytes)`](#save-and-restore), [`replay(bytes, untilStep)`](#rollback) (experimental), `stateIds`, `snapshots`, `debug` and `state`. Use it to reach anything the hooks do not wrap.

## State management

The library holds no store. Transforms are written straight onto `mesh.position` / `mesh.quaternion` inside `useFrame`, never through React state — pushing 60 Hz physics data through state or context re-renders the subtree every frame. Contact events are the exception, and are deferred to a frame boundary so `setState` is safe.

## Debug rendering

Two routes, for two different questions.

### `<PhysicsDebug />` — everything in the world

```tsx
<Physics>
  <PhysicsDebug />
  <YourScene />
</Physics>
```

Walks the world every frame and draws a wireframe for **every** body, including ones you created directly through `useJolt()` — which the per-hook flag cannot see, because it only knows about bodies it built itself. Reach for this when something is colliding and you cannot tell what with.

Coloured by motion type rather than by shape, since it has no hook to ask:

| Motion type | Colour     |
| ----------- | ---------- |
| `static`    | seagreen   |
| `kinematic` | dodgerblue |
| `dynamic`   | violet     |

Override any of them with `<PhysicsDebug colors={{ static: "red" }} />`. The defaults are exported as `debugMotionColors`. Geometry is cached per shape, so a hundred bodies sharing one shape cost one `BufferGeometry` between them, and wireframes interpolate along with the bodies.

It also draws every [constraint](#constraints) as a gold line running body 1's centre → its anchor → body 2's anchor → body 2's centre, all of them sharing one buffer so the whole set is a single draw call. Turn it off with `<PhysicsDebug constraints={false} />`.

Unlike bodies, joints are drawn from the library's own registry: Jolt exposes no way to ask a world what constraints it holds, so a constraint built by hand through `useJolt()` is the one thing here that cannot be drawn.

### Per-hook `debug` — one body

`debug` on a hook (or `<Physics debug>` for all of them, live) overlays a wireframe of that collider only, coloured by shape kind. Better when you are looking at one thing. Colours come from the exported `debugColors`, so you can match them in your own UI.

| Hook                     | Colour                       |
| ------------------------ | ---------------------------- |
| `useBox`                 | violet                       |
| `useSphere`              | yellow                       |
| `useCapsule`             | blue                         |
| `useCylinder`            | green                        |
| `useTaperedCapsule`      | orange                       |
| `useConvex`              | magenta                      |
| `useCompound`, `useMutableCompound` | crimson           |
| `useTrimesh`             | hotpink                      |
| `usePlane`               | cyan                         |
| `useHeightField`         | tomato                       |
| `useTaperedCylinder`     | turquoise                    |
| `useEmpty`               | silver                       |
| `useCharacter`           | black                        |
| `useCar`, `useTank`, `useMotorcycle` body / wheels | lawngreen / mediumslateblue |
| `useSoftBody`            | coral                        |
| `useRope`                | sandybrown                   |
| `useHair`                | goldenrod                    |

## Migrating from 0.1.x

- **Peers changed.** React 19, R3F 9, and `jolt-physics` is now a peer you install yourself.
- **`useCar` wheel options renamed.** `offsetHorizontal` → `offsetForward`, `offsetVertical` → `offsetDown`.
- **`useCar` braking is no longer tied to `driveType`** and is configurable via `brakeTorque`, `brakeBias` and `handBrakeTorque`. The handbrake is rear-axle only.
- **`useCar().update` returns reused objects.** It used to allocate fresh ones every call.
- **`useClosestHitRaycaster().cast` returns hit data**, not just a collector: `{ hit, fraction, distance, point, normal, bodyID }`. `distance` previously held the fraction.
- **`useCharacter().update` trailing arguments** moved into an options object.
- **`useCharacter({ options })` is optional** and deep-merged with defaults.
- **`useTrimesh` takes a `BufferGeometry`** (the `{ position, index }` form still works).
- **`mass` no longer defaults to `1000`.** Omit it for Jolt's density-derived mass. It is ignored on static bodies, where it previously corrupted the heap.
- **`material.friction: 0` now works.** Falsy values used to be dropped.
- **Every hook returns a `geometry`**, and it is disposed on unmount.
- **`<Physics>` is no longer wrapped in `memo`** and gains `paused`, `debug`, `timeStep`, `maxSubSteps`, `collisionSteps`, `broadPhaseLayers`, `module`, `init` and `settingsOverride`.

## Troubleshooting

**Bodies fall through thin floors.** Fast movers tunnel. Set `motionQuality: "linearCast"` on the moving body, or make the floor thicker than the distance travelled in one step.

**Nothing renders and there are no errors.** `<Physics>` renders `null` until the WASM module resolves. If it never resolves, your bundler is probably not serving the `.wasm` asset — use the default `wasm-compat` entry point. A load that fails outright throws to the nearest error boundary instead.

**`SharedArrayBuffer is not defined`.** You selected a multithreaded build without COOP/COEP headers. See [Choosing a Jolt build](#choosing-a-jolt-build).

**Changing a prop does nothing.** Body props are read once at mount. Change the component's `key` to rebuild.

**A body's visual sits inside the floor.** The mesh and collider disagree. Turn on `debug` — the wireframe is the collider, and geometry whose origin is not at its centre needs the same offset applied to the mesh.

**Contact handlers crash or corrupt memory.** You retained a `Body` or manifold past the handler, or created/destroyed a body inside one. Use `useBodyContacts`, which copies the data out and defers delivery.

**Memory grows over time.** Run against `jolt-physics/debug-wasm-compat`, which asserts on double frees and invalid parameters, and compare `JoltInterface.prototype.sGetFreeMemory()` across mount/unmount cycles.

**A carried body pushes nothing, and drops straight down when released.** You are teleporting it with `setPositionAndRotation` instead of driving it with `moveKinematic`. See [Moving things by hand](#moving-things-by-hand).

**A body driven by `moveKinematic` flies off at a wild speed.** You passed `useFrame`'s delta as `deltaTime`. Omit the argument — it defaults to the physics step, which is a different clock from the render delta.

**A kinematic body passes through the static world.** It was probably given an explicit `group`/`mask` meant for a static body. Kinematic bodies default to the moving group for exactly this reason.

**`setMotionType` warns and does nothing.** The body was created `static` without `allowDynamicOrKinematic: true`, so Jolt never gave it `MotionProperties`. The flag has to be set at creation.

**`setScale` warns about `MakeScaleValid`.** Spheres and capsules can only scale uniformly. Pass equal components, or use a box or hull.

**Meshes look smooth but the wireframes lag.** They should not — both interpolate. If you are positioning your own object from `api.body.GetPosition()`, that is the un-interpolated transform; see [Interpolation](#interpolation).

## Demo

```bash
pnpm install
pnpm dev
```

79 scenes in seven categories, one per hook or feature:

| Category         | Covers                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| **Shapes**       | all 12 shape hooks, one scene each · craters · terrain from all three `heights` forms · per-triangle surface types |
| **Body options** | motion types · mass & material · damping · DOF locks · sensors · sleep/wake · gravity factor · layers & masks · collision groups · auto colliders · motion quality |
| **Control**      | forces & impulses · velocities · teleport vs drive · kinematic platform · grab & scale · conveyor    |
| **Constraints**  | all 12 constraint hooks · motors · springs · breaking joints · rope built from chained distance joints · coaster and lift · gear train, rack, pulley · crane, turret, drawbridge |
| **Queries**      | closest hit · any hit · all hits · shape cast · shape overlap + broadphase · point query             |
| **Events**       | `useBodyContacts` · `useContactListener` · `useSensor` · contact force                             |
| **Systems**      | character · gravity in any direction, with a ragdoll that gets up on any wall · character contacts · water · cloth, with a napkin resting on a jelly · rope · rope ties: a pulley and a crane · tow cable between two cars · hair on the mannequin (experimental) · car · tank · motorcycle · ragdoll · ragdoll character · ragdoll fit · interpolation · step callbacks · debug rendering · stress test · instancing · manual stepping · save & restore · rollback · breakable objects |

Toolbar toggles for `<PhysicsDebug />`, `<Physics debug>`, `paused`, `interpolate`, and a `1/60` · `1/30` · `1/15` · `vary` timestep switch, so the scenes that exist to show a difference can actually show it.

Switching scenes remounts the whole world, which doubles as the mount/unmount stress test.

Each scene lives in `demo/scenes/<category>/<Name>.tsx` and is written to be read — short, one idea each, commented where the behaviour is surprising rather than where the code is obvious.

## License

MIT
