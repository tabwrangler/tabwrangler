import { isBrowserInBackground } from "./browserFocus";

function mockWindows(windows: Array<Partial<chrome.windows.Window>>) {
  // jest-webextension-mock has no windows.
  chrome.windows = {
    getAll: jest.fn(() => Promise.resolve(windows)),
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

  test("is false in browsers without windows", async () => {
    expect(await isBrowserInBackground()).toBe(false);
  });
});
