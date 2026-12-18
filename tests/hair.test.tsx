import { useEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import {
  Bone,
  BoxGeometry,
  MeshStandardMaterial,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from "three";
import type Jolt from "jolt-physics";
import { useBox, type UseBoxOptions } from "@/Jolt/useBox";
import { useSphere } from "@/Jolt/useSphere";
import { useCapsule } from "@/Jolt/useCapsule";
import { useGroupFilterTable } from "@/Jolt/useGroupFilterTable";
import { seededRandom } from "@/Jolt/internal/hairBuild";
import { useHair, type HairApi, type UseHairOptions } from "@/Jolt/useHair";
import { growStrands } from "@/Jolt/internal/hairBuild";
import type { BodyApi } from "@/Jolt/internal/useBody";
import {
  countTypedArrays,
  expectNoAsserts,
  getApi,
  loadDebugModule,
  Refused,
  renderPhysics,
  step,
  unmount,
  updatePhysics,
} from "./harness";

const held: { hair: HairApi[]; boxes: (BodyApi<Jolt.BoxShape> | undefined)[] } = {
  hair: [],
  boxes: [],
};

const Hair = ({ slot = 0, ...options }: UseHairOptions & { slot?: number }) => {
  const [, api] = useHair(options);
  useEffect(() => {
    if (api) held.hair[slot] = api;
  }, [api, slot]);
  return null;
};

/** Hair whose roots follow a box, both in one component. */
const BoxHead = ({
  box,
  ...options
}: Omit<UseHairOptions, "root"> & { box: UseBoxOptions }) => {
  const [, head] = useBox(box);
  useEffect(() => {
    held.boxes[0] = head;
  }, [head]);
  return <Hair {...options} root={{ body: head }} />;
};

const hair = (slot = 0) => {
  const found = held.hair[slot];
  if (!found) throw new Error(`hair ${slot} was never created`);
  return found;
};

const head = () => {
  const found = held.boxes[0];
  if (!found) throw new Error("head was never created");
  return found;
};

/** Straight strands hanging from `y`, along x, `count` of them, in the root's space. */
const hanging = (count: number, y: number, length: number, segments: number) =>
  Array.from({ length: count }, (_, strand) => {
    const points = new Float32Array((segments + 1) * 3);
    for (let vertex = 0; vertex <= segments; vertex += 1) {
      points[vertex * 3] = (strand - (count - 1) / 2) * 0.1;
      points[vertex * 3 + 1] = y - (length * vertex) / segments;
    }
    return points;
  });

const vertexOf = (points: Float32Array, index: number) =>
  new Vector3(points[index * 3], points[index * 3 + 1], points[index * 3 + 2]);

const worldMatrixOf = (body: Jolt.Body) => {
  const jolt = getApi().Jolt;
  const at = jolt.getPointer(body.GetWorldTransform()) >> 2;
  return new Matrix4().fromArray(jolt.HEAPF32, at);
};

const boxHead: UseBoxOptions = {
  size: [0.5, 0.5, 0.5],
  position: [0, 2, 0],
  motionType: "kinematic",
};

const STRANDS = hanging(4, -0.25, 0.5, 5);

describe("useHair", () => {
  it("keeps roots exactly on a moving head while the tips lag, then hang again", async () => {
    held.hair = [];
    const renderer = await renderPhysics(
      // Asleep, a strand can stop mid-swing: Jolt's sleep threshold is one for the world.
      <BoxHead box={boxHead} strands={STRANDS} iterations={10} linearDamping={1} allowSleeping={false} />,
      { strict: true },
    );
    await step(renderer, 30);
    head().setLinearVelocity([1.5, 0, 0]);

    const api = getApi();
    const rootMisses: number[] = [];
    const stop = api.steps.add("after", function measureRoots() {
      const frame = worldMatrixOf(head().body);
      for (let strand = 0; strand < 4; strand += 1) {
        const root = vertexOf(hair().getStrand(strand), 0);
        rootMisses.push(root.distanceTo(vertexOf(STRANDS[strand], 0).applyMatrix4(frame)));
      }
    });
    await step(renderer, 40);
    stop();

    expect(Math.max(...rootMisses)).toBeLessThan(1e-4);
    const moving = hair().getStrand(0);
    expect(vertexOf(moving, 5).x).toBeLessThan(vertexOf(moving, 0).x - 0.02);

    head().setLinearVelocity([0, 0, 0]);
    await step(renderer, 400);
    const still = hair().getStrand(0);
    expect(Math.abs(vertexOf(still, 5).x - vertexOf(still, 0).x)).toBeLessThan(0.01);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("never stretches a strand past its tethers when the head jumps three metres", async () => {
    held.hair = [];
    const renderer = await renderPhysics(
      <BoxHead box={boxHead} strands={STRANDS} iterations={1} />,
      { strict: true },
    );
    await step(renderer, 30);

    const over: number[] = [];
    const stop = getApi().steps.add("after", function measureStretch() {
      for (let strand = 0; strand < 4; strand += 1) {
        const points = hair().getStrand(strand);
        const root = vertexOf(points, 0);
        for (let vertex = 1; vertex <= 5; vertex += 1) {
          over.push(root.distanceTo(vertexOf(points, vertex)) - 0.1 * vertex * 1.05);
        }
      }
    });
    head().setPositionAndRotation([3, 2, 0], [0, 0, 0, 1]);
    await step(renderer, 30);
    stop();

    expect(Math.max(...over)).toBeLessThan(1e-3);
    expect(vertexOf(hair().getStrand(0), 0).x).toBeGreaterThan(2.8);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("turns each strand with its root, a stiff one whole", async () => {
    held.hair = [];
    const group = new Group();
    group.position.set(0, 2, 0);
    const upright = hanging(3, 0, 0.4, 4).map((points) => {
      for (let index = 1; index < points.length; index += 3) points[index] = -points[index];
      return points;
    });
    const renderer = await renderPhysics(
      <Hair
        root={{ object: group }}
        strands={upright}
        gravityFactor={0}
        bendCompliance={1e-4}
        iterations={10}
      />,
      { strict: true },
    );
    await step(renderer, 10);

    group.rotation.set(0, 0, Math.PI / 2);
    await step(renderer, 1);
    const turned = new Vector3(0, 1, 0).applyAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    const angleOf = (strand: number, from: number, to: number) => {
      const points = hair().getStrand(strand);
      return vertexOf(points, to).sub(vertexOf(points, from)).normalize().angleTo(turned);
    };
    for (let strand = 0; strand < 3; strand += 1) {
      expect(angleOf(strand, 0, 1)).toBeLessThan(1e-3);
    }

    // The rest follows through the rods: Jolt turns no rod between two pinned vertices.
    await step(renderer, 30);
    for (let strand = 0; strand < 3; strand += 1) {
      expect(angleOf(strand, 0, 4)).toBeLessThan((2 * Math.PI) / 180);
    }

    expectNoAsserts();
    await unmount(renderer);
  });

  it("rides a skinned scalp, each root where the skin puts it", async () => {
    held.hair = [];
    const geometry = new BoxGeometry(0.4, 0.4, 0.4);
    const count = geometry.getAttribute("position").count;
    geometry.setAttribute("skinIndex", new Float32BufferAttribute(new Array(count * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    geometry.setAttribute("skinWeight", new Float32BufferAttribute(new Array(count * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const base = new Bone();
    const neck = new Bone();
    neck.position.set(0.05, 0.15, -0.1);
    base.add(neck);
    const scalp = new SkinnedMesh(geometry);
    scalp.add(base);
    scalp.bind(new Skeleton([base, neck]));
    scalp.position.set(0, 2, 0);
    scalp.updateMatrixWorld(true);

    const grow = {
      mesh: scalp,
      count: 6,
      length: 0.3,
      segments: 4,
      seed: 3,
      where: (_point: Vector3, normal: Vector3) => normal.y > 0.5,
    };
    const renderer = await renderPhysics(
      <Hair root={{ scalp }} grow={grow} iterations={10} />,
      { strict: true },
    );
    await step(renderer, 5);
    // The same seed grows the same roots, in the scalp's own space.
    const roots = growStrands(grow, new Vector3(0, -1, 0)).map((strand) => vertexOf(strand, 0));
    roots.forEach(function compareBound(local, strand) {
      const expected = local.clone().applyMatrix4(scalp.matrixWorld);
      expect(vertexOf(hair().getStrand(strand), 0).distanceTo(expected)).toBeLessThan(1e-4);
    });

    neck.position.set(0.3, 0.1, 0);
    neck.rotation.set(0.6, 0, 0.4);
    await step(renderer, 3);

    scalp.updateMatrixWorld(true);
    roots.forEach(function compareRoot(local, strand) {
      const expected = scalp.applyBoneTransform(0, local.clone()).applyMatrix4(scalp.matrixWorld);
      expect(vertexOf(hair().getStrand(strand), 0).distanceTo(expected)).toBeLessThan(1e-4);
    });

    expectNoAsserts();
    await unmount(renderer);
  });

  it("holds every vertex within maxDistance of its built shape", async () => {
    held.hair = [];
    const group = new Group();
    group.position.set(0, 2, 0);
    const renderer = await renderPhysics(
      <Hair root={{ object: group }} strands={STRANDS} maxDistance={0.05} iterations={10} />,
      { strict: true },
    );
    await step(renderer, 10);

    let worst = 0;
    for (let frame = 0; frame < 40; frame += 1) {
      group.position.x += 0.06;
      await step(renderer);
      group.updateMatrixWorld();
      for (let strand = 0; strand < 4; strand += 1) {
        const points = hair().getStrand(strand);
        for (let vertex = 0; vertex <= 5; vertex += 1) {
          const rest = vertexOf(STRANDS[strand], vertex).applyMatrix4(group.matrixWorld);
          worst = Math.max(worst, vertexOf(points, vertex).distanceTo(rest));
        }
      }
    }
    // Jolt clamps to the skin before the rods' own corrections in each iteration.
    expect(worst).toBeLessThan(0.05 * 1.05);
    expect(worst).toBeGreaterThan(0.02);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("puts every strand back on its root, at rest, with snapToRoots", async () => {
    held.hair = [];
    const renderer = await renderPhysics(
      <BoxHead box={boxHead} strands={STRANDS} gravityFactor={0} />,
      { strict: true },
    );
    await step(renderer, 5);
    hair().setLinearVelocity([0, 0, 3]);
    await step(renderer, 10);
    expect(vertexOf(hair().getStrand(0), 5).z).toBeGreaterThan(0.1);

    hair().snapToRoots();
    const misses: number[] = [];
    for (let frame = 0; frame < 20; frame += 1) {
      await step(renderer, 1);
      const placed = worldMatrixOf(head().body);
      let worst = 0;
      for (let vertex = 0; vertex <= 5; vertex += 1) {
        const built = vertexOf(STRANDS[0], vertex).applyMatrix4(placed);
        worst = Math.max(worst, vertexOf(hair().getStrand(0), vertex).distanceTo(built));
      }
      misses.push(worst);
    }
    // On its root from the first step, and still there once let go at rest.
    expect(Math.max(...misses)).toBeLessThan(1e-4);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("leaves a vertex pinned with pin pinned through snapToRoots", async () => {
    held.hair = [];
    const renderer = await renderPhysics(
      <BoxHead box={boxHead} strands={STRANDS} gravityFactor={0} />,
      { strict: true },
    );
    await step(renderer, 5);
    hair().pin(5, true);
    hair().snapToRoots();
    await step(renderer, 20);

    expect(hair().isPinned(5)).toBe(true);
    expect(hair().isPinned(4)).toBe(false);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("restores to the same bytes", async () => {
    held.hair = [];
    const renderer = await renderPhysics(
      <BoxHead box={{ ...boxHead, stateId: 1 }} strands={STRANDS} stateId={2} />,
      { strict: true },
    );
    await step(renderer, 5);
    head().setLinearVelocity([1, 0, 0]);
    await step(renderer, 10);
    const api = getApi();
    const start = api.saveState();
    await step(renderer, 30);
    const first = api.saveState();

    api.restoreState(start);
    await step(renderer, 30);
    expect(api.saveState()).toEqual(first);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("draws roots on an object root as it stands now, not as the step saw it", async () => {
    held.hair = [];
    const group = new Group();
    group.position.set(0, 2, 0);
    const scene = <Hair root={{ object: group }} strands={STRANDS} render="line" />;
    const renderer = await renderPhysics(scene, { strict: true });
    await step(renderer, 10);
    await updatePhysics(renderer, scene, { strict: true, paused: true });

    group.position.x = 0.5;
    await step(renderer, 1);

    const drawn = hair().geometry.getAttribute("position");
    const origin = hair().body.GetPosition();
    const root = new Vector3(drawn.getX(0), drawn.getY(0), drawn.getZ(0)).add(
      new Vector3(origin.GetX(), origin.GetY(), origin.GetZ()),
    );
    group.updateMatrixWorld();
    expect(root.distanceTo(vertexOf(STRANDS[0], 0).applyMatrix4(group.matrixWorld))).toBeLessThan(1e-4);
    expect(vertexOf(hair().getStrand(0), 0).x).toBeCloseTo(STRANDS[0][0], 4);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("draws strands between the guides on the GPU, and the guides themselves for debug", async () => {
    held.hair = [];
    const group = new Group();
    group.position.set(0, 2, 0);
    const renderer = await renderPhysics(
      <>
        <Hair slot={0} root={{ object: group }} strands={STRANDS} render={{ count: 300 }} debug />
        <Hair slot={1} root={{ object: group }} strands={STRANDS} />
      </>,
      { strict: true },
    );
    await step(renderer, 3);

    const drawn = hair(0);
    expect(drawn.geometry.getAttribute("hairGuide")).toBeDefined();
    expect(drawn.geometry.getIndex()!.count).toBe(300 * (5 * 3) * 6);
    expect(drawn.depthMaterial).not.toBeNull();
    expect(drawn.debugMesh?.geometry.getAttribute("position").count).toBe(drawn.vertexCount);
    const material = new MeshStandardMaterial();
    drawn.patchMaterial(material);
    expect(material.customProgramCacheKey()).toBe("r3f-jolt-hair");

    const plain = new MeshStandardMaterial();
    hair(1).patchMaterial(plain);
    expect(plain.customProgramCacheKey()).not.toBe("r3f-jolt-hair");
    expect(hair(1).depthMaterial).toBeNull();

    expectNoAsserts();
    await unmount(renderer);
  });

  it("pulls neighbouring strands' velocities together with hairFriction", async () => {
    held.hair = [];
    // Twenty strands within a centimetre: one clump.
    const bundle = Array.from({ length: 20 }, (_, strand) => {
      const points = new Float32Array(6 * 3);
      for (let vertex = 0; vertex < 6; vertex += 1) {
        points[vertex * 3] = (strand % 5) * 0.002;
        points[vertex * 3 + 1] = -0.03 * vertex;
        points[vertex * 3 + 2] = Math.floor(strand / 5) * 0.002;
      }
      return points;
    });
    const left = new Group();
    left.position.set(-1, 2, 0);
    const right = new Group();
    right.position.set(1, 2, 0);
    const renderer = await renderPhysics(
      <>
        <Hair slot={0} root={{ object: left }} strands={bundle} gravityFactor={0} hairFriction={0} />
        <Hair slot={1} root={{ object: right }} strands={bundle} gravityFactor={0} hairFriction={0.8} hairFrictionCell={0.05} />
      </>,
      { strict: true },
    );
    await step(renderer, 5);

    const random = seededRandom(4);
    const kicks = Array.from({ length: 120 }, () => [random() - 0.5, random() - 0.5, random() - 0.5] as const);
    const before = [0, 1].map((slot) => Array.from({ length: 20 }, (_, strand) => hair(slot).getStrand(strand)));
    for (const slot of [0, 1]) {
      for (let strand = 0; strand < 20; strand += 1) {
        for (let vertex = 2; vertex < 6; vertex += 1) {
          const [x, y, z] = kicks[strand * 6 + vertex];
          hair(slot).setVertexVelocity(strand * 6 + vertex, [x, y, z]);
        }
      }
    }
    await step(renderer, 1);

    /** How far apart the tips moved, as the spread of their steps. */
    const spread = (slot: number) => {
      const moves = Array.from({ length: 20 }, (_, strand) =>
        vertexOf(hair(slot).getStrand(strand), 5).sub(vertexOf(before[slot][strand], 5)),
      );
      const mean = moves.reduce((sum, move) => sum.add(move), new Vector3()).divideScalar(20);
      return Math.sqrt(moves.reduce((sum, move) => sum + move.distanceToSquared(mean), 0) / 20);
    };
    expect(spread(1)).toBeLessThan(spread(0) * 0.5);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("hangs on its head without catching on a neck in its own group", async () => {
    held.hair = [];
    const NECK = 2;
    const HAIR = 3;
    const Figure = ({ filtered }: { filtered: boolean }) => {
      const table = useGroupFilterTable(4, (built) => built.disableCollision(NECK, HAIR));
      return table ? <Body table={table.filter} filtered={filtered} /> : null;
    };
    const Body = ({ table, filtered }: { table: Jolt.GroupFilter; filtered: boolean }) => {
      const x = filtered ? 1 : -1;
      const [head] = useState(() => new Group());
      useSphere({ radius: 0.1, position: [x, 2, 0], motionType: "static", collisionGroup: { filter: table, groupID: 1, subGroupID: 1 } });
      useCapsule({ radius: 0.06, height: 0.2, position: [x, 1.8, 0], motionType: "static", collisionGroup: { filter: table, groupID: 1, subGroupID: NECK } });
      head.position.set(x, 2, 0);
      return (
        <Hair
          slot={filtered ? 1 : 0}
          root={{ object: head }}
          strands={[0, 1, 2, 3].map((strand) => {
            const angle = (strand / 4) * Math.PI * 2;
            const points = new Float32Array(9 * 3);
            for (let vertex = 0; vertex < 9; vertex += 1) {
              points[vertex * 3] = Math.cos(angle) * 0.06;
              points[vertex * 3 + 1] = -0.09 - 0.04 * vertex;
              points[vertex * 3 + 2] = Math.sin(angle) * 0.06;
            }
            return points;
          })}
          curl={false}
          radius={0.005}
          collisionGroup={filtered ? { filter: table, groupID: 1, subGroupID: HAIR } : undefined}
        />
      );
    };
    const renderer = await renderPhysics(
      <>
        <Figure filtered={false} />
        <Figure filtered />
      </>,
      { strict: true },
    );
    await step(renderer, 120);

    /** The nearest any vertex comes to the neck's axis. */
    const closestToNeck = (slot: number, x: number) => {
      let nearest = Infinity;
      for (let strand = 0; strand < 4; strand += 1) {
        const points = hair(slot).getStrand(strand);
        for (let vertex = 2; vertex < 9; vertex += 1) {
          const point = vertexOf(points, vertex);
          if (point.y < 1.7 || point.y > 1.9) continue;
          nearest = Math.min(nearest, Math.hypot(point.x - x, point.z));
        }
      }
      return nearest;
    };
    expect(closestToNeck(0, -1)).toBeGreaterThan(0.06);
    expect(closestToNeck(1, 1)).toBeLessThan(0.06);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("refuses strands drawn between guides of different lengths", async () => {
    const errors: unknown[] = [];
    const group = new Group();
    const renderer = await renderPhysics(
      <Refused key="uneven" onError={(error) => errors.push(error)}>
        <Hair root={{ object: group }} strands={[STRANDS[0], STRANDS[1].subarray(0, 12)]} render={{ count: 10 }} />
      </Refused>,
    );
    await step(renderer, 1);
    expect(String(errors[0])).toMatch(/every guide to have the same number of points/);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("refuses hair with no strands, and too few sides", async () => {
    const errors: unknown[] = [];
    const group = new Group();
    const renderer = await renderPhysics(
      <>
        <Refused key="none" onError={(error) => errors.push(error)}>
          <Hair root={{ object: group }} />
        </Refused>
        <Refused key="sides" onError={(error) => errors.push(error)}>
          <Hair root={{ object: group }} strands={STRANDS} render="tube" radialSegments={2} />
        </Refused>
      </>,
    );
    await step(renderer, 1);

    expect(errors.map(String)).toEqual([
      expect.stringMatching(/needs `strands` or `grow`/),
      expect.stringMatching(/`radialSegments` must be a whole number of 3 or more/),
    ]);

    expectNoAsserts();
    await unmount(renderer);
  });

  it("draws without building typed arrays, and leaves the heap flat", async () => {
    held.hair = [];
    const group = new Group();
    group.position.set(0, 2, 0);
    const renderer = await renderPhysics(
      <>
        <Hair slot={0} root={{ object: group }} strands={STRANDS} render="ribbon" />
        <Hair slot={1} root={{ object: group }} strands={STRANDS} render="tube" debug />
        <Hair slot={2} root={{ object: group }} strands={STRANDS} />
        <Hair
          slot={3}
          root={{ object: group }}
          strands={STRANDS}
          render={{ count: 500, lod: { near: 1, far: 4 } }}
          hairFriction={0.5}
        />
      </>,
    );
    const module = await loadDebugModule();
    await step(renderer, 20);
    const free = module.JoltInterface.prototype.sGetFreeMemory();
    const built = await countTypedArrays(async function drawFrames() {
      for (let frame = 0; frame < 200; frame += 1) {
        group.position.x = Math.sin(frame / 10);
        await step(renderer);
      }
    });

    expect(built).toBe(0);
    expect(module.JoltInterface.prototype.sGetFreeMemory()).toBe(free);

    expectNoAsserts();
    await unmount(renderer);
  });
});

describe("growStrands", () => {
  const head = new Mesh(new BoxGeometry(0.4, 0.4, 0.4));
  const crown = (_point: Vector3, normal: Vector3) => normal.y > 0.5;

  it("grows the same hair from the same seed, other hair from another", () => {
    const grow = { mesh: head, count: 20, length: 0.3, segments: 5, seed: 7, where: crown };
    const first = growStrands(grow, new Vector3(0, -1, 0));
    const again = growStrands(grow, new Vector3(0, -1, 0));
    const other = growStrands({ ...grow, seed: 8 }, new Vector3(0, -1, 0));

    expect(first).toHaveLength(20);
    expect(first.map((strand) => Array.from(strand))).toEqual(again.map((strand) => Array.from(strand)));
    expect(Array.from(other[0])).not.toEqual(Array.from(first[0]));
  });

  it("roots only where asked, each strand its length, falling as it grows", () => {
    const strands = growStrands(
      { mesh: head, count: 30, length: 0.3, segments: 6, fall: 1, where: crown },
      new Vector3(0, -1, 0),
    );
    for (const strand of strands) {
      expect(strand[1]).toBeCloseTo(0.2, 5);
      let length = 0;
      for (let vertex = 1; vertex <= 6; vertex += 1) {
        length += vertexOf(strand, vertex).distanceTo(vertexOf(strand, vertex - 1));
      }
      expect(length).toBeCloseTo(0.3, 5);
      const first = vertexOf(strand, 1).sub(vertexOf(strand, 0));
      const last = vertexOf(strand, 6).sub(vertexOf(strand, 5));
      expect(first.y).toBeGreaterThan(0);
      expect(last.y).toBeLessThan(0);
    }
  });

  it("refuses a `where` that leaves too little room", () => {
    expect(() =>
      growStrands(
        { mesh: head, count: 5, length: 0.3, where: () => false },
        new Vector3(0, -1, 0),
      ),
    ).toThrow(/left room for 0 of 5 strands/);
  });
});
