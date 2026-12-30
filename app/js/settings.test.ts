import { type Mock, beforeEach, describe, expect, test, vi } from "vitest";
import Settings, { SETTINGS_DEFAULTS } from "./settings";

function mockSyncStorage(items: Record<string, unknown>) {
  (chrome.storage.sync.get as Mock).mockResolvedValue(items);
  (chrome.storage.sync.set as Mock).mockResolvedValue(undefined);
}

// Each test loads settings again, as a fresh extension page would.
function resetSettings() {
  vi.resetAllMocks();
  Settings._initPromise = undefined;
  Settings._stored = {};
  Settings.cache = { ...SETTINGS_DEFAULTS };
}

describe("settings", () => {
  beforeEach(async () => {
    resetSettings();
    mockSyncStorage({});
    await Settings.init();
  });

  test("sets maxTabs to 1000", () => {
    Settings.set("maxTabs", 1000);
    expect(Settings.get("maxTabs")).toBe(1000);
    expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
  });

  test("sets maxTabs to 1", () => {
    Settings.set("maxTabs", 1);
    expect(Settings.get("maxTabs")).toBe(1);
    expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
  });

  test("throws an exception when maxTabs is < 1", () => {
    expect(() => Settings.set("maxTabs", 0)).toThrowError();
  });

  test("throws an exception when maxTabs would exceed browser quota", () => {
    expect(() => Settings.set("maxTabs", 10000)).toThrowError();
  });

  test.each([0, 30])("stores %j for debounceOnActivatedSeconds", (seconds) => {
    Settings.set("debounceOnActivatedSeconds", seconds);
    expect(Settings.get("debounceOnActivatedSeconds")).toBe(seconds);
  });

  test.each([-1, 1.5, NaN, "30"])(
    "throws an exception when debounceOnActivatedSeconds is %j",
    (seconds) => {
      expect(() =>
        Settings.set("debounceOnActivatedSeconds", seconds as unknown as number),
      ).toThrowError();
    },
  );

  test("sets minTabs to 0", () => {
    Settings.set("minTabs", 0);
    expect(Settings.get("minTabs")).toBe(0);
    expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
  });

  // The options page once saved its number inputs as the strings they held, and "" passes `isNaN`.
  test.each([
    ["maxTabs", ""],
    ["maxTabs", "500"],
    ["maxTabs", 1.5],
    ["minTabs", ""],
    ["minTabs", "12"],
    ["minTabs", -1],
    ["minTabs", 1.5],
    ["minTabs", NaN],
  ] as const)("does not store %s of %j", (key, value) => {
    expect(() => Settings.set(key, value as unknown as number)).toThrowError();
    expect(Settings.get(key)).toBe(SETTINGS_DEFAULTS[key]);
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();
  });
});

describe("tabRules migration", () => {
  beforeEach(() => {
    resetSettings();
  });

  test("derives tabRules from legacy settings when none are stored", async () => {
    mockSyncStorage({
      filterAudio: false,
      filterGroupedTabs: true,
      minutesInactive: 5,
      secondsInactive: 30,
      whitelist: ["github.com"],
    });
    await Settings.init();
    const tabRules = Settings.get("tabRules");
    expect(tabRules.rules.map(({ then, when }) => ({ then, when }))).toEqual([
      { then: { action: "lock" }, when: [{ type: "pinned" }] },
      { then: { action: "lock" }, when: [{ type: "url", op: "includes", value: "github.com" }] },
      { then: { action: "lock" }, when: [{ type: "groupId", op: "some" }] },
      { then: { action: "stale", afterSeconds: 330, save: "corral" }, when: [] },
    ]);
  });

  test("uses legacy defaults for legacy settings that were never changed", async () => {
    mockSyncStorage({ minutesInactive: 30 });
    await Settings.init();
    const { rules } = Settings.get("tabRules");
    expect(rules.map(({ when }) => when)).toEqual([
      [{ type: "pinned" }],
      [{ type: "url", op: "includes", value: "about:" }],
      [{ type: "url", op: "includes", value: "chrome://" }],
      [{ type: "audible" }],
      [],
    ]);
    expect(rules[4].then).toEqual({ action: "stale", afterSeconds: 1800, save: "corral" });
  });

  test("uses the default rules when no legacy settings are stored", async () => {
    mockSyncStorage({});
    await Settings.init();
    expect(Settings.get("tabRules")).toEqual(SETTINGS_DEFAULTS.tabRules);
  });

  test("prefers stored tabRules", async () => {
    const stored = {
      version: 1,
      rules: [
        {
          id: "a",
          match: "every",
          when: [],
          then: { action: "stale", afterSeconds: 10, save: "corral" },
        },
      ],
    };
    mockSyncStorage({ tabRules: stored, whitelist: ["github.com"] });
    await Settings.init();
    expect(Settings.get("tabRules")).toEqual(stored);
  });

  test("adds a locking Else rule to stored tabRules without one", async () => {
    mockSyncStorage({ tabRules: { version: 1, rules: [] } });
    await Settings.init();
    expect(Settings.get("tabRules").rules).toEqual([
      expect.objectContaining({ then: { action: "lock" }, when: [] }),
    ]);
  });
});

describe("storage changes", () => {
  beforeEach(async () => {
    resetSettings();
    mockSyncStorage({ maxTabs: 500 });
    await Settings.init();
  });

  test("updates the cache and notifies subscribers", () => {
    const listener = vi.fn();
    Settings.subscribe("maxTabs", listener);
    Settings._onStorageChanged({ maxTabs: { newValue: 200, oldValue: 500 } }, "sync");
    expect(Settings.get("maxTabs")).toBe(200);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("ignores other storage areas", () => {
    Settings._onStorageChanged({ maxTabs: { newValue: 200 } }, "local");
    expect(Settings.get("maxTabs")).toBe(500);
  });

  test("falls back to the default when a setting is removed", () => {
    Settings._onStorageChanged({ maxTabs: { oldValue: 500 } }, "sync");
    expect(Settings.get("maxTabs")).toBe(SETTINGS_DEFAULTS.maxTabs);
  });

  test("derives tabRules from legacy settings when they are removed", () => {
    Settings._onStorageChanged(
      { tabRules: { oldValue: SETTINGS_DEFAULTS.tabRules }, whitelist: { newValue: [] } },
      "sync",
    );
    expect(Settings.get("tabRules").rules.map(({ when }) => when)).toEqual([
      [{ type: "pinned" }],
      [{ type: "audible" }],
      [],
    ]);
  });

  test("follows legacy settings that sync in before tabRules are saved", () => {
    const listener = vi.fn();
    Settings.subscribe("tabRules", listener);
    Settings._onStorageChanged({ whitelist: { newValue: ["github.com"] } }, "sync");
    expect(Settings.get("tabRules").rules.map(({ when }) => when)).toEqual([
      [{ type: "pinned" }],
      [{ type: "url", op: "includes", value: "github.com" }],
      [{ type: "audible" }],
      [],
    ]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("ignores legacy settings once tabRules are saved", () => {
    const stored = { version: 1 as const, rules: [] };
    Settings._onStorageChanged({ tabRules: { newValue: stored } }, "sync");
    const tabRules = Settings.get("tabRules");
    Settings._onStorageChanged({ whitelist: { newValue: ["github.com"] } }, "sync");
    expect(Settings.get("tabRules")).toBe(tabRules);
  });

  test("keeps a change made while settings were loading", async () => {
    resetSettings();
    let resolveGet: (items: Record<string, unknown>) => void = () => {};
    (chrome.storage.sync.get as Mock).mockReturnValue(
      new Promise((resolve) => {
        resolveGet = resolve;
      }),
    );
    const init = Settings.init();
    Settings._onStorageChanged({ maxTabs: { newValue: 200 } }, "sync");
    resolveGet({ maxTabs: 500, minTabs: 3 });
    await init;
    expect(Settings.get("maxTabs")).toBe(200);
    expect(Settings.get("minTabs")).toBe(3);
  });
});

describe("locked IDs", () => {
  let stored: { lockedIds?: number[]; lockedWindowIds?: number[] };

  beforeEach(async () => {
    resetSettings();
    stored = {};
    (chrome.storage.sync.get as Mock).mockImplementation((defaults) =>
      Promise.resolve({ ...defaults, ...stored }),
    );
    (chrome.storage.sync.set as Mock).mockImplementation((items) => {
      Object.assign(stored, items);
      return Promise.resolve();
    });
    await Settings.init();
  });

  const tab = (id: number) => ({ id }) as chrome.tabs.Tab;

  test("two concurrent window toggles cancel each other", async () => {
    await Promise.all([Settings.toggleWindow(7), Settings.toggleWindow(7)]);
    expect(stored.lockedWindowIds).toEqual([]);
  });

  test("two concurrent tab toggles cancel each other", async () => {
    await Promise.all([Settings.toggleTabs([tab(1)]), Settings.toggleTabs([tab(1)])]);
    expect(stored.lockedIds).toEqual([]);
  });

  test("toggles stored IDs in one write without adding a manual lock to a pinned tab", async () => {
    stored.lockedIds = [1, 4];
    await Settings.toggleTabs([tab(1), tab(2), { ...tab(3), pinned: true }]);
    expect(stored.lockedIds).toEqual([4, 2]);
    expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
  });

  test("keeps IDs another page locked that have not reached the cache yet", async () => {
    stored.lockedIds = [1];
    await Settings.lockTab(tab(2));
    expect(stored.lockedIds).toEqual([1, 2]);
  });

  test("keeps every ID when tabs are locked and unlocked at the same time", async () => {
    stored.lockedIds = [1];
    await Promise.all([Settings.lockTab(tab(2)), Settings.unlockTab(1), Settings.lockTab(tab(3))]);
    expect(stored.lockedIds).toEqual([2, 3]);
  });

  test("locks many tabs with one write", async () => {
    await Settings.lockTabs([tab(1), tab(2), tab(3)]);
    expect(stored.lockedIds).toEqual([1, 2, 3]);
    expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
  });

  test("does not write when nothing changes", async () => {
    stored.lockedIds = [1];
    await Settings.lockTab(tab(1));
    await Settings.unlockTab(2);
    await Settings.unlockWindow(3);
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();
  });

  test("moves a lock to a tab's new ID", async () => {
    stored.lockedIds = [1, 2];
    await Settings.replaceTabId(1, 3);
    expect(stored.lockedIds).toEqual([3, 2]);
  });

  test("removes locks of tabs that no longer exist", async () => {
    stored.lockedIds = [1, 2];
    await Settings.cleanupLockedIds([tab(2)]);
    expect(stored.lockedIds).toEqual([2]);
  });
});
