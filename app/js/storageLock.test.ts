import { afterEach, describe, expect, test, vi } from "vitest";
import { withStorageLock } from "./storageLock";

afterEach(() => {
  vi.useRealTimers();
});

describe("withStorageLock", () => {
  test("runs tasks for the same key one at a time", async () => {
    const events: string[] = [];
    const task = (name: string) => async () => {
      events.push(`${name} start`);
      await Promise.resolve();
      events.push(`${name} end`);
    };

    await Promise.all([
      withStorageLock("tabTimes", task("a")),
      withStorageLock("tabTimes", task("b")),
    ]);

    expect(events).toEqual(["a start", "a end", "b start", "b end"]);
  });

  test("releases the lock when a task fails", async () => {
    await expect(
      withStorageLock("tabTimes", () => Promise.reject(new Error("failed"))),
    ).rejects.toThrow("failed");
    await expect(withStorageLock("tabTimes", () => Promise.resolve("next"))).resolves.toBe("next");
  });

  test("releases the lock when a task never finishes", async () => {
    vi.useFakeTimers();
    const stuck = expect(
      withStorageLock("tabTimes", () => new Promise<void>(() => {})),
    ).rejects.toThrow("timed out");
    const next = withStorageLock("tabTimes", () => Promise.resolve("next"));

    await vi.advanceTimersByTimeAsync(5_000);

    await stuck;
    await expect(next).resolves.toBe("next");
  });
});
