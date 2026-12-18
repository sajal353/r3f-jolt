import { beforeAll } from "vitest";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

/**
 * R3F hands React `reportError` for caught errors as well as uncaught ones, and
 * jsdom 31 has one, which raises an error event: every refusal a test catches in
 * an error boundary would read as uncaught. Only the uncaught still go through.
 */
const reportUncaught = () => {
  const report = globalThis.reportError;
  if (typeof report !== "function") return;
  globalThis.reportError = function reportIfUncaught(
    error: unknown,
    info?: { errorBoundary?: unknown },
  ) {
    if (info?.errorBoundary) return;
    report(error);
  } as typeof reportError;
};

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  reportUncaught();

  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});
