type WindowListener = (window: chrome.windows.Window) => void;
type RemovedListener = (windowId: number) => void;

function loadAppWindows(openWindows: Partial<chrome.windows.Window>[]) {
  const listeners: { created?: WindowListener; removed?: RemovedListener } = {};
  Object.assign(chrome, {
    windows: {
      getAll: jest.fn(() => Promise.resolve(openWindows)),
      onCreated: {
        addListener: jest.fn((listener: WindowListener) => (listeners.created = listener)),
      },
      onRemoved: {
        addListener: jest.fn((listener: RemovedListener) => (listeners.removed = listener)),
      },
    },
  });
  let appWindows!: typeof import("./appWindows").default;
  jest.isolateModules(() => {
    appWindows = jest.requireActual("./appWindows").default;
  });
  return { appWindows, listeners };
}

afterEach(() => {
  Object.assign(chrome, { windows: undefined });
  Object.assign(globalThis, { HAS_APP_WINDOWS: true });
});

describe("appWindows", () => {
  test("loads the open app windows", async () => {
    const { appWindows } = loadAppWindows([{ id: 7, type: "app" }]);
    await appWindows.init();
    expect(chrome.windows.getAll).toHaveBeenCalledWith({ windowTypes: ["app"] });
    expect(appWindows.has(7)).toBe(true);
  });

  test("loads the open app windows once for all callers", async () => {
    const { appWindows } = loadAppWindows([{ id: 7, type: "app" }]);
    await Promise.all([appWindows.init(), appWindows.init()]);
    await appWindows.init();
    expect(chrome.windows.getAll).toHaveBeenCalledTimes(1);
    expect(appWindows.has(7)).toBe(true);
  });

  test("adds app windows as they open and removes them as they close", async () => {
    const { appWindows, listeners } = loadAppWindows([]);
    await appWindows.init();
    const filter = { windowTypes: ["app"] };
    expect(chrome.windows.onCreated.addListener).toHaveBeenCalledWith(expect.any(Function), filter);
    expect(chrome.windows.onRemoved.addListener).toHaveBeenCalledWith(expect.any(Function), filter);
    listeners.created!({ id: 8, type: "app" } as chrome.windows.Window);
    expect(appWindows.has(8)).toBe(true);
    listeners.removed!(8);
    expect(appWindows.has(8)).toBe(false);
  });

  test("does nothing in builds without app windows", async () => {
    Object.assign(globalThis, { HAS_APP_WINDOWS: false });
    const { appWindows } = loadAppWindows([{ id: 7, type: "app" }]);
    await appWindows.init();
    expect(chrome.windows.getAll).not.toHaveBeenCalled();
    expect(chrome.windows.onCreated.addListener).not.toHaveBeenCalled();
    expect(chrome.windows.onRemoved.addListener).not.toHaveBeenCalled();
    expect(appWindows.has(7)).toBe(false);
  });
});
