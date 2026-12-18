import { useEffect, useState } from "react";
import { BoxGeometry, PlaneGeometry } from "three";
import { describe, expect, it } from "vitest";
import { useBox } from "@/Jolt/useBox";
import { useRope, type RopeApi } from "@/Jolt/useRope";
import { useSoftBody, type SoftBodyApi } from "@/Jolt/useSoftBody";
import type { SelfCollisionOptions } from "@/Jolt/internal/softCollision";
import {
  countTypedArrays,
  expectNoAsserts,
  getApi,
  Refused,
  renderPhysics,
  step,
  unmount,
  updatePhysics,
} from "./harness";

const held: { ropes: RopeApi[]; soft: SoftBodyApi[] } = { ropes: [], soft: [] };

const reset = () => {
  held.ropes = [];
  held.soft = [];
};

const Floor = ({ stateId }: { stateId?: number }) => {
  useBox({ size: [20, 1, 20], position: [0, -0.5, 0], motionType: "static", stateId });
  return null;
};

const COIL_VERTICES = 121;
/** Metres between a coil's neighbouring vertices. */
const COIL_SPACING = 0.088;

/** A rising helix that falls into a pile. */
const coil = (x: number) =>
  Array.from({ length: COIL_VERTICES }, (_, index) => {
    const angle = index * 0.35;
    return [x + Math.cos(angle) * 0.25, 0.3 + index * 0.012, Math.sin(angle) * 0.25] as [
      number,
      number,
      number,
    ];
  });

const Coil = ({ slot, x, selfCollision }: { slot: number; x: number; selfCollision?: SelfCollisionOptions }) => {
  const [, api] = useRope({ points: coil(x), radius: 0.01, iterations: 8, selfCollision });
  useEffect(() => {
    if (api) held.ropes[slot] = api;
  }, [api, slot]);
  return null;
};

/** The closest two vertices of a rope more than `apart` segments from each other. */
const closestApart = (rope: RopeApi, apart: number) => {
  const vertices = Array.from({ length: rope.vertexCount }, (_, index) => rope.getVertex(index));
  let closest = Infinity;
  for (let a = 0; a < vertices.length; a += 1) {
    for (let b = a + apart; b < vertices.length; b += 1) {
      closest = Math.min(closest, vertices[a].distanceTo(vertices[b]));
    }
  }
  return closest;
};

const Soft = ({
  slot,
  geometry,
  ...options
}: Parameters<typeof useSoftBody>[1] & { slot: number; geometry: () => BoxGeometry | PlaneGeometry }) => {
  const [shape] = useState(geometry);
  const [, api] = useSoftBody(shape, options);
  useEffect(() => {
    if (api) held.soft[slot] = api;
  }, [api, slot]);
  return null;
};

const jelly = () => new BoxGeometry(0.8, 0.8, 0.8, 6, 6, 6);
const napkin = () => new PlaneGeometry(0.6, 0.6, 6, 6).rotateX(-Math.PI / 2);
const THICKNESS = 0.14;

const vertices = (api: SoftBodyApi) =>
  Array.from({ length: api.vertexCount }, (_, index) => api.getVertex(index));

const closestBetween = (first: SoftBodyApi, second: SoftBodyApi) => {
  let closest = Infinity;
  for (const a of vertices(first)) for (const b of vertices(second)) closest = Math.min(closest, a.distanceTo(b));
  return closest;
};

/** A 2 m sheet held flat by its rim. */
const hammock = () => new PlaneGeometry(2, 2, 16, 16).rotateX(-Math.PI / 2);

describe("selfCollision", () => {
  it("keeps a coiled rope's turns apart in a pile", async () => {
    reset();
    const thickness = 1.25 * COIL_SPACING;
    const renderer = await renderPhysics(
      <>
        <Floor />
        <Coil slot={0} x={-1} />
        <Coil slot={1} x={1} selfCollision={{ thickness }} />
      </>,
    );
    await step(renderer, 240);

    // Two vertices four segments apart would be closer than this on a straight rope.
    expect(closestApart(held.ropes[0], 4)).toBeLessThan(0.3 * thickness);
    expect(closestApart(held.ropes[1], 4)).toBeGreaterThan(0.9 * thickness);
    await unmount(renderer);
    expectNoAsserts();
  });

  it("rests a napkin on a jelly in its group, and lets one outside it fall through", async () => {
    reset();
    const together = { thickness: THICKNESS, group: 1 };
    const renderer = await renderPhysics(
      <>
        <Floor />
        <Soft slot={0} geometry={jelly} position={[-1.5, 0.5, 0]} pressure={40} mass={2} />
        <Soft slot={1} geometry={napkin} position={[-1.5, 1.25, 0]} mass={0.8} />
        <Soft
          slot={2}
          geometry={jelly}
          position={[1.5, 0.5, 0]}
          pressure={40}
          mass={2}
          selfCollision={together}
        />
        <Soft slot={3} geometry={napkin} position={[1.5, 1.25, 0]} mass={0.8} selfCollision={together} />
      </>,
    );
    await step(renderer, 180);

    const top = (api: SoftBodyApi) => Math.max(...vertices(api).map((vertex) => vertex.y));
    const centre = (api: SoftBodyApi) => api.getVertex(24).y;
    expect(centre(held.soft[1])).toBeLessThan(top(held.soft[0]) - 0.2);
    expect(centre(held.soft[3])).toBeGreaterThan(top(held.soft[2]));
    // Read after the step: the pass runs after it, undoing what Jolt's constraints pushed back.
    expect(closestBetween(held.soft[2], held.soft[3])).toBeGreaterThan(0.9 * THICKNESS);
    await unmount(renderer);
    expectNoAsserts();
  });

  it("catches a napkin falling fast onto a hammock", async () => {
    reset();
    const together = { thickness: THICKNESS, group: 5 };
    const renderer = await renderPhysics(
      <>
        <Soft
          slot={0}
          geometry={hammock}
          position={[0, 1, 0]}
          pinned={(point) => Math.abs(point.x) > 0.99 || Math.abs(point.z) > 0.99}
          selfCollision={together}
        />
        <Soft
          slot={1}
          geometry={napkin}
          position={[0, 20, 0]}
          mass={0.8}
          airDrag={0}
          selfCollision={together}
        />
      </>,
    );
    await step(renderer, 150);

    const lowest = Math.min(...vertices(held.soft[0]).map((vertex) => vertex.y));
    expect(held.soft[1].getVertex(24).y).toBeGreaterThan(lowest);
    await unmount(renderer);
    expectNoAsserts();
  });

  it("changes nothing while no two vertices come near", async () => {
    reset();
    const run = async (selfCollision?: SelfCollisionOptions) => {
      const renderer = await renderPhysics(
        <>
          <Floor stateId={1} />
          <Soft slot={0} geometry={napkin} position={[0, 1, 0]} stateId={2} selfCollision={selfCollision} />
        </>,
      );
      await step(renderer, 120);
      const bytes = getApi().saveState();
      await unmount(renderer);
      return bytes;
    };

    const without = await run();
    // Wider than the napkin's 0.1 m spacing: its neighbours must be left alone.
    const within = await run({ thickness: 0.15 });
    expect(within).toEqual(without);
    expectNoAsserts();
  });

  it("wakes a sleeping jelly that a napkin lands on, and lets both sleep once it rests", async () => {
    reset();
    const together = { thickness: THICKNESS, group: 4 };
    const Scene = ({ dropped }: { dropped: boolean }) => (
      <>
        <Floor />
        <Soft slot={0} geometry={jelly} position={[0, 0.5, 0]} pressure={40} mass={2} selfCollision={together} />
        {dropped && (
          <Soft slot={1} geometry={napkin} position={[0, 1.25, 0]} mass={0.8} selfCollision={together} />
        )}
      </>
    );
    const renderer = await renderPhysics(<Scene dropped={false} />);
    for (let frame = 0; frame < 600 && !held.soft[0]?.isSleeping(); frame += 1) await step(renderer);
    expect(held.soft[0].isSleeping()).toBe(true);

    await updatePhysics(renderer, <Scene dropped />);
    let woke = false;
    for (let frame = 0; frame < 60; frame += 1) {
      await step(renderer);
      woke ||= !held.soft[0].isSleeping();
    }
    const top = Math.max(...vertices(held.soft[0]).map((vertex) => vertex.y));

    expect(woke).toBe(true);
    expect(held.soft[1].getVertex(24).y).toBeGreaterThan(top);

    // Asleep, the jelly is left alone even with the napkin still settling on it.
    let sleptAt = -1;
    let asleep: number[] | null = null;
    let drift = 0;
    for (let frame = 0; frame < 900 && sleptAt < 0; frame += 1) {
      await step(renderer);
      const heights = vertices(held.soft[0]).map((vertex) => vertex.y);
      if (!held.soft[0].isSleeping()) asleep = null;
      else if (!asleep) asleep = heights;
      else heights.forEach((height, index) => (drift = Math.max(drift, Math.abs(height - asleep![index]))));
      if (held.soft[0].isSleeping() && held.soft[1].isSleeping()) sleptAt = frame;
    }
    expect(sleptAt).toBeGreaterThan(0);
    expect(drift).toBe(0);
    await unmount(renderer);
    expectNoAsserts();
  });

  it("allocates nothing while it runs", async () => {
    reset();
    const renderer = await renderPhysics(
      <>
        <Floor />
        <Soft
          slot={0}
          geometry={jelly}
          position={[0, 0.5, 0]}
          pressure={40}
          mass={2}
          selfCollision={{ thickness: THICKNESS, group: 2 }}
        />
        <Soft
          slot={1}
          geometry={napkin}
          position={[0, 1.25, 0]}
          mass={0.8}
          allowSleeping={false}
          selfCollision={{ thickness: THICKNESS, group: 2 }}
        />
      </>,
    );
    await step(renderer, 30);
    const built = await countTypedArrays(async function stepTogether() {
      await step(renderer, 60);
    });

    expect(built).toBe(0);
    await unmount(renderer);
    expectNoAsserts();
  });

  it("is installed with the first member and gone with the last", async () => {
    reset();
    const Scene = ({ shown }: { shown: number }) => (
      <>
        <Floor />
        {shown > 0 && <Soft slot={0} geometry={napkin} position={[0, 1, 0]} selfCollision={{ thickness: 0.1, group: 3 }} />}
        {shown > 1 && <Soft slot={1} geometry={napkin} position={[0, 2, 0]} selfCollision={{ thickness: 0.1, group: 3 }} />}
      </>
    );
    const renderer = await renderPhysics(<Scene shown={0} />);
    const { steps } = getApi();
    const live = new Set<unknown>();
    const add = steps.add;
    steps.add = (phase, callback) => {
      const remove = add(phase, callback);
      if (callback.name === "keepVerticesApart") {
        live.add(callback);
      }
      return () => {
        live.delete(callback);
        remove();
      };
    };

    await updatePhysics(renderer, <Scene shown={2} />);
    await step(renderer, 20);
    const both = live.size;
    await updatePhysics(renderer, <Scene shown={1} />);
    await step(renderer, 20);
    const one = live.size;
    await updatePhysics(renderer, <Scene shown={0} />);
    await step(renderer, 5);

    expect(both).toBe(1);
    expect(one).toBe(1);
    expect(live.size).toBe(0);
    steps.add = add;
    await unmount(renderer);
    expectNoAsserts();
  });

  it("refuses a thickness, stiffness or friction out of range before it builds", async () => {
    reset();
    const errors: unknown[] = [];
    const record = (error: unknown) => errors.push(error);
    const bad: [string, SelfCollisionOptions][] = [
      ["zero", { thickness: 0 }],
      ["endless", { thickness: Infinity }],
      ["stiff", { thickness: 0.1, stiffness: 1.5 }],
      ["slippy", { thickness: 0.1, friction: -0.1 }],
    ];
    const renderer = await renderPhysics(
      <>
        {bad.map(([name, selfCollision]) => (
          <Refused key={name} onError={record}>
            <Soft slot={0} geometry={napkin} selfCollision={selfCollision} />
          </Refused>
        ))}
        <Refused key="rope" onError={record}>
          <Coil slot={0} x={0} selfCollision={{ thickness: -1 }} />
        </Refused>
      </>,
    );

    expect(errors.map(String)).toEqual([
      expect.stringMatching(/useSoftBody: `selfCollision.thickness` must be a positive number, received 0/),
      expect.stringMatching(/`selfCollision.thickness` must be a positive number, received Infinity/),
      expect.stringMatching(/`selfCollision.stiffness` must be between 0 and 1, received 1.5/),
      expect.stringMatching(/`selfCollision.friction` must be between 0 and 1, received -0.1/),
      expect.stringMatching(/useRope: `selfCollision.thickness` must be a positive number, received -1/),
    ]);
    expect(getApi().physicsSystem.GetNumBodies()).toBe(0);
    await unmount(renderer);
    expectNoAsserts();
  });
});
