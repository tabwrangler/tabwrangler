import { type Mock, afterEach, beforeEach, describe, expect, test, vi } from "vitest";

type FocusListener = (windowId: number) => void;

const WINDOW_ID_NONE = -1;

describe("frontWindow", () => {
  let focusListeners: FocusListener[];

  function focus(windowId: number) {
    focusListeners.forEach((listener) => listener(windowId));
  }

  beforeEach(() => {
    focusListeners = [];
    // jest-webextension-mock has no windows.
    chrome.windows = {
      WINDOW_ID_NONE,
      onFocusChanged: { addListener: (listener: FocusListener) => focusListeners.push(listener) },
    } as unknown as typeof chrome.windows;
    (chrome.tabs.query as Mock).mockResolvedValue([{ id: 7, windowId: 1 }]);
  });

  afterEach(() => {
    delete (chrome as Partial<typeof chrome>).windows;
  });

  test("loads the window used last, then follows focus", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    const listener = vi.fn();
    frontWindow.subscribe(listener);
    expect(frontWindow.get()).toBeUndefined();

    await frontWindow.init();
    expect(chrome.tabs.query).toHaveBeenCalledWith({ active: true, lastFocusedWindow: true });
    expect(frontWindow.get()).toBe(1);

    focus(2);
    expect(frontWindow.get()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("keeps the window while another application has focus", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    await frontWindow.init();
    focus(WINDOW_ID_NONE);
    expect(frontWindow.get()).toBe(1);
  });

  test("keeps a focus change that arrives while loading", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    const loading = frontWindow.init();
    focus(2);
    await loading;
    expect(frontWindow.get()).toBe(2);
  });

  test("loads once, however often it is asked to", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    (chrome.tabs.query as Mock).mockClear();
    await Promise.all([frontWindow.init(), frontWindow.init()]);
    expect(chrome.tabs.query).toHaveBeenCalledTimes(1);
  });

  test("has no window when none is open", async () => {
    (chrome.tabs.query as Mock).mockResolvedValue([]);
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    await frontWindow.init();
    expect(frontWindow.get()).toBeUndefined();
  });

  test("loads again after a failure", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    (chrome.tabs.query as Mock).mockRejectedValueOnce(new Error("no tabs API yet"));
    await expect(frontWindow.init()).rejects.toThrow("no tabs API yet");
    await frontWindow.init();
    expect(frontWindow.get()).toBe(1);
  });

  test("does not notify when focus stays on the same window", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    await frontWindow.init();
    const listener = vi.fn();
    const unsubscribe = frontWindow.subscribe(listener);
    focus(1);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
    focus(2);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("frontWindow without the windows API", () => {
  test("loads nothing, like on Firefox for Android", async () => {
    vi.resetModules();
    const { default: frontWindow } = await import("./frontWindow");
    (chrome.tabs.query as Mock).mockClear();
    await frontWindow.init();
    expect(chrome.tabs.query).not.toHaveBeenCalled();
    expect(frontWindow.get()).toBeUndefined();
  });
});
