import { afterEach, describe, expect, test, vi } from "vitest";
import { isBrowserInBackground } from "./browserFocus";

function mockWindows(windows: Array<Partial<chrome.windows.Window>>) {
  // jest-webextension-mock has no windows.
  chrome.windows = {
    getAll: vi.fn(() => Promise.resolve(windows)),
  } as unknown as typeof chrome.windows;
}

describe("isBrowserInBackground", () => {
  afterEach(() => {
    delete (chrome as Partial<typeof chrome>).windows;
  });

  test("is false while a browser window has focus", async () => {
    mockWindows([
      { id: 1, focused: false },
      { id: 2, focused: true },
    ]);
    expect(await isBrowserInBackground()).toBe(false);
  });

  test("is true while no browser window has focus", async () => {
    mockWindows([
      { id: 1, focused: false },
      { id: 2, focused: false },
    ]);
    expect(await isBrowserInBackground()).toBe(true);
  });

  test.each(["app", "popup", "devtools"])(
    "is true while the focused window is of type %s, which has no tabs to tend",
    async (type) => {
      mockWindows([
        { id: 1, focused: false, type: "normal" },
        { id: 2, focused: true, type: type as chrome.windows.Window["type"] },
      ]);
      expect(await isBrowserInBackground()).toBe(true);
    },
  );

  test("is false while a window of type normal has focus", async () => {
    mockWindows([
      { id: 1, focused: true, type: "normal" },
      { id: 2, focused: false, type: "app" },
    ]);
    expect(await isBrowserInBackground()).toBe(false);
  });

  test("is false in browsers without windows", async () => {
    expect(await isBrowserInBackground()).toBe(false);
  });
});
