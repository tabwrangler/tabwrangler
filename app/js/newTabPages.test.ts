import { beforeEach, describe, expect, test, vi } from "vitest";

type StorageListener = (
  changes: { [key: string]: chrome.storage.StorageChange },
  areaName: string,
) => void;

let listener: StorageListener;

async function loadNewTabPages(openedNewTabIds: number[] = []) {
  Object.assign(chrome.storage, {
    onChanged: { addListener: (added: StorageListener) => (listener = added) },
    session: { get: vi.fn(() => Promise.resolve({ openedNewTabIds })), set: vi.fn() },
  });
  vi.resetModules();
  return (await import("./newTabPages")).default;
}

function createTab(id: number, url: string) {
  return { id, url } as chrome.tabs.Tab;
}

describe("newTabPages", () => {
  let newTabPages: Awaited<ReturnType<typeof loadNewTabPages>>;
  beforeEach(async () => {
    newTabPages = await loadNewTabPages([5]);
    await newTabPages.init();
  });

  test("has tabs at a browser's New Tab URL", () => {
    expect(newTabPages.has(createTab(1, "chrome://newtab/"))).toBe(true);
    expect(newTabPages.has(createTab(1, "about:privatebrowsing"))).toBe(false);
  });

  test("has opened tabs at any URL until they visit a site", () => {
    expect(newTabPages.has(createTab(5, "about:privatebrowsing"))).toBe(true);
    expect(newTabPages.has(createTab(5, "moz-extension://abc/newtab.html"))).toBe(true);
    expect(newTabPages.has(createTab(5, "https://example.com/"))).toBe(false);
  });

  test("stores added tabs with the ones stored before", async () => {
    await newTabPages.add(6);
    expect(chrome.storage.session.set).toHaveBeenCalledWith({ openedNewTabIds: [5, 6] });
    expect(newTabPages.has(createTab(6, "about:blank"))).toBe(true);
  });

  test("picks up tabs added in another context", () => {
    listener({ openedNewTabIds: { newValue: [5, 8] } }, "session");
    expect(newTabPages.has(createTab(8, "about:blank"))).toBe(true);
  });
});
