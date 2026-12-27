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

  test("a slow write finishes before the next task reads its state", async () => {
    vi.useFakeTimers();
    let savedTabs = ["old"];
    const writes = Promise.all([
      withStorageLock("persist:localStorage", async () => {
        const snapshot = [...savedTabs];
        await new Promise((resolve) => setTimeout(resolve, 6_000));
        savedTabs = [...snapshot, "new"];
      }),
      withStorageLock("persist:localStorage", () => {
        savedTabs = savedTabs.filter((tab) => tab !== "old");
        return Promise.resolve();
      }),
    ]);

    await vi.advanceTimersByTimeAsync(6_000);
    await writes;
    expect(savedTabs).toEqual(["new"]);
  });
});
