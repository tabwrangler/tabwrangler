import { vi } from "vitest";

if (typeof globalThis.jest === "undefined") {
  globalThis.jest = {
    advanceTimersByTime: (ms) => vi.advanceTimersByTime(ms),
  };
}
