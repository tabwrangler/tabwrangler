import { isBrowserInBackground } from "./browserFocus";

function mockWindows(windows: Array<Partial<chrome.windows.Window>>) {
  // jest-webextension-mock has no windows.
  chrome.windows = {
    getAll: jest.fn(() => Promise.resolve(windows)),
  } as unknown as typeof chrome.windows;
}

function mockPopups(count: number) {
  chrome.runtime.getContexts = jest.fn(() =>
    Promise.resolve(Array.from({ length: count }, () => ({}))),
  ) as unknown as typeof chrome.runtime.getContexts;
}

describe("isBrowserInBackground", () => {
  beforeEach(() => {
    mockPopups(0);
  });

  afterEach(() => {
    delete (chrome as Partial<typeof chrome>).windows;
    delete (chrome.runtime as Partial<typeof chrome.runtime>).getContexts;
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

  test("counts a focused DevTools window as using the browser", async () => {
    mockWindows([{ id: 1, focused: false }]);
    await isBrowserInBackground();
    expect(chrome.windows.getAll).toHaveBeenCalledWith({
      windowTypes: expect.arrayContaining(["devtools"]),
    });
  });

  test("is false while Tab Wrangler's popup is open, which can take focus from its window", async () => {
    mockWindows([{ id: 1, focused: false }]);
    mockPopups(1);
    expect(await isBrowserInBackground()).toBe(false);
  });

  test("goes by window focus alone in browsers that cannot list open popups", async () => {
    mockWindows([{ id: 1, focused: false }]);
    delete (chrome.runtime as Partial<typeof chrome.runtime>).getContexts;
    expect(await isBrowserInBackground()).toBe(true);
  });

  test("is false in browsers without windows", async () => {
    expect(await isBrowserInBackground()).toBe(false);
  });
});
