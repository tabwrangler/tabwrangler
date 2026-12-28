import { vi } from "vitest";

globalThis.jest = {
  advanceTimersByTime: (ms) => vi.advanceTimersByTime(ms),
  fn: (implementation) =>
    implementation === undefined ? vi.fn() : vi.fn().mockImplementation(implementation),
};

globalThis["HAS_APP_WINDOWS"] = true;
globalThis["HAS_FAVICON_API"] = false;

// jsdom has no ResizeObserver.
globalThis.ResizeObserver = class {
  disconnect() {}
  observe() {}
  unobserve() {}
};

// jsdom has no Web Locks. Runs tasks for the same lock one at a time.
const lastTasks = new Map();
Object.defineProperty(globalThis.navigator, "locks", {
  value: {
    request(name, task) {
      const result = (lastTasks.get(name) ?? Promise.resolve()).then(() => task());
      lastTasks.set(
        name,
        result.catch(() => {}),
      );
      return result;
    },
  },
});
