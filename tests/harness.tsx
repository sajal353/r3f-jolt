import { Component, StrictMode, useEffect, type ReactNode } from "react";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import initDebugJolt from "jolt-physics/debug-wasm-compat";
import type Jolt from "jolt-physics";
import { Physics } from "@/Jolt/Physics";
import type { JoltApi, JoltModule } from "@/Jolt/types";
import type { PhysicsSettingsOptions } from "@/Jolt/internal/physicsSettings";
import { useJolt } from "@/Jolt/useJolt";

let modulePromise: Promise<JoltModule> | null = null;

export const loadDebugModule = () => {
  modulePromise ??= initDebugJolt() as Promise<JoltModule>;
  return modulePromise;
};

let assertFailures: string[] = [];

export const takeAssertFailures = () => {
  const failures = assertFailures;
  assertFailures = [];
  return failures;
};

let assertHandler: Jolt.AssertFailedHandlerJS | null = null;

// Built once and reused: a handler per mount would itself leak 16 bytes a cycle
// and drown out the leak measurements these tests exist to make.
const installAssertHandler = (
  settings: Jolt.JoltSettings,
  jolt: JoltModule,
) => {
  if (!assertHandler) {
    assertHandler = new jolt.AssertFailedHandlerJS();
    assertHandler.OnAssertFailed = (
      _expression: number,
      _message: number,
      _file: number,
      line: number,
    ) => {
      assertFailures.push(`Jolt assertion failed (source line ${line})`);
    };
  }

  settings.mAssertFailedHandler = assertHandler;
};

const capture: { api: JoltApi | null } = { api: null };

const setCaptured = (value: JoltApi | null) => {
  capture.api = value;
};

const CaptureApi = () => {
  const api = useJolt();

  useEffect(() => {
    setCaptured(api);
  }, [api]);

  return null;
};

/** Catches a hook's refusal, so the rest of the world stays mounted to inspect. */
export class Refused extends Component<
  { children: ReactNode; onError: (error: unknown) => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export const getApi = () => {
  if (!capture.api) throw new Error("physics api was not captured");
  return capture.api;
};

export interface RenderOptions {
  strict?: boolean;
  gravity?: [number, number, number];
  timeStep?: number | "vary";
  interpolate?: boolean;
  paused?: boolean;
  debug?: boolean;
  maxBodies?: number;
  physicsSettings?: PhysicsSettingsOptions;
  updateLoop?: "follow" | "independent" | "fixed";
  updatePriority?: number;
  /** Runs after the assert handler is installed, so a test can override both. */
  settingsOverride?: (settings: Jolt.JoltSettings, jolt: JoltModule) => void;
}

export type PhysicsRenderer = Awaited<
  ReturnType<typeof ReactThreeTestRenderer.create>
>;

const physicsTree = (
  children: ReactNode,
  module: JoltModule,
  {
    strict = false,
    gravity,
    timeStep,
    interpolate,
    paused,
    debug,
    maxBodies,
    physicsSettings,
    updateLoop,
    updatePriority,
    settingsOverride,
  }: RenderOptions,
) => {
  const applySettings = (settings: Jolt.JoltSettings, jolt: JoltModule) => {
    installAssertHandler(settings, jolt);
    settingsOverride?.(settings, jolt);
  };

  const tree = (
    <Physics
      module={module}
      gravity={gravity}
      timeStep={timeStep}
      interpolate={interpolate}
      paused={paused}
      debug={debug}
      maxBodies={maxBodies}
      physicsSettings={physicsSettings}
      updateLoop={updateLoop}
      updatePriority={updatePriority}
      settingsOverride={applySettings}
    >
      <CaptureApi />
      {children}
    </Physics>
  );

  return strict ? <StrictMode>{tree}</StrictMode> : tree;
};

/**
 * Re-renders inside the same `<Physics>`. `renderer.update` replaces the root,
 * so calling it with bare children would drop the provider and throw.
 */
export const updatePhysics = async (
  renderer: PhysicsRenderer,
  children: ReactNode,
  options: RenderOptions = {},
) => {
  const module = await loadDebugModule();

  await ReactThreeTestRenderer.act(async () => {
    await renderer.update(physicsTree(children, module, options));
  });
};

export const renderPhysics = async (
  children: ReactNode,
  options: RenderOptions = {},
) => {
  setCaptured(null);
  takeAssertFailures();

  const module = await loadDebugModule();

  const renderer = await ReactThreeTestRenderer.create(
    physicsTree(children, module, options),
  );

  for (let attempt = 0; attempt < 20 && !capture.api; attempt += 1) {
    await ReactThreeTestRenderer.act(async () => {
      await Promise.resolve();
    });
  }

  if (!capture.api) {
    throw new Error("<Physics> never provided a context value");
  }

  return renderer;
};

/**
 * One `advanceFrames` call per frame, deliberately. Asking the test renderer for
 * several frames at once runs each `useFrame` subscriber to completion before
 * moving to the next, so every physics step happens before any body's callback —
 * a body driven from `useFrame` then never sees the world respond to it. Looping
 * restores the real frame order.
 */
export const step = async (
  renderer: PhysicsRenderer,
  frames = 1,
  delta = 1 / 60,
) => {
  for (let frame = 0; frame < frames; frame += 1) {
    await ReactThreeTestRenderer.act(async () => {
      await renderer.advanceFrames(1, delta);
    });
  }
};

export const unmount = async (renderer: PhysicsRenderer) => {
  await ReactThreeTestRenderer.act(async () => {
    await renderer.unmount();
  });
};

export const expectNoAsserts = () => {
  const failures = takeAssertFailures();
  if (failures.length > 0) {
    throw new Error(
      `Jolt debug build reported ${failures.length} assertion failure(s):\n` +
        failures.join("\n"),
    );
  }
};

/** Counts typed arrays built while `run` runs. */
export const countTypedArrays = async (run: () => Promise<void>) => {
  const kinds = ["Float32Array", "Float64Array", "Uint8Array", "Uint16Array", "Uint32Array"] as const;
  const originals = kinds.map((kind) => globalThis[kind]);
  let built = 0;
  kinds.forEach(function countKind(kind, index) {
    const Original = originals[index] as unknown as new (...args: unknown[]) => object;
    globalThis[kind] = class extends Original {
      constructor(...args: unknown[]) {
        super(...args);
        built += 1;
      }
    } as never;
  });
  try {
    await run();
  } finally {
    kinds.forEach(function restoreKind(kind, index) {
      globalThis[kind] = originals[index] as never;
    });
  }
  return built;
};
