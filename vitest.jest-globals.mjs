import { vi } from "vitest";

globalThis.jest = {
  advanceTimersByTime: (ms) => vi.advanceTimersByTime(ms),
  fn: (implementation) =>
    implementation === undefined ? vi.fn() : vi.fn().mockImplementation(implementation),
};

globalThis["HAS_APP_WINDOWS"] = true;
globalThis["HAS_FAVICON_API"] = false;
