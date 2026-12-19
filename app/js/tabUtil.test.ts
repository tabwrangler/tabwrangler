import { ALWAYS_ACTIVE_HOURS, DAYS_OF_WEEK } from "./activeHours";
import {
  AVERAGE_TAB_BYTES_SIZE,
  type WrangleNowSettings,
  excludeTimeSince,
  findPositionByHostnameAndTitle,
  findPositionByURL,
  findTabToFreeze,
  findTabsToCloseCandidates,
  findTabsToWrangleNow,
  getTabLockStatus,
  getURLPositionFilterByWrangleOption,
  makeTabPersistKey,
  resetTabTimesPastTimeout,
  shouldFreezeActiveTabTimer,
  wrangleTabsAndPersist,
} from "./tabUtil";
import {
  type TabRulesConfig,
  buildTabRulesFromLegacySettings,
  createUrlIncludesRule,
} from "./tabRules";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import settings, { type LastTabBehaviorOption } from "./settings";
import { TabTimes } from "./types";
import { TextEncoder } from "util";
import frontWindow from "./frontWindow";
import { setSavedTabs } from "./actions/localStorageActions";
import { waitFor } from "@testing-library/react";

// Window 7 is an app window.
vi.mock("./appWindows", () => ({
  __esModule: true,
  default: { has: (windowId: number) => windowId === 7 },
}));

function withAppWindowLockRule(tabRules: TabRulesConfig): TabRulesConfig {
  return {
    ...tabRules,
    rules: [
      { id: "app", match: "every", when: [{ type: "appWindow" }], then: { action: "lock" } },
      ...tabRules.rules,
    ],
  };
}

function createTabRules({
  filterAudio = false,
  filterGroupedTabs = false,
  whitelist = [] as string[],
} = {}) {
  return buildTabRulesFromLegacySettings({
    filterAudio,
    filterGroupedTabs,
    minutesInactive: 60,
    secondsInactive: 0,
    whitelist,
  });
}

function createTab(overrides: Partial<chrome.tabs.Tab>): chrome.tabs.Tab {
  return {
    active: false,
    autoDiscardable: false,
    discarded: false,
    frozen: false,
    groupId: 1,
    highlighted: false,
    id: 1,
    index: 1,
    incognito: false,
    pinned: false,
    selected: false,
    title: "",
    url: "https://github.com/tabwrangler/tabwrangler",
    windowId: 1,
    ...overrides,
  };
}

beforeEach(async () => {
  await chrome.storage.local.clear();
});

describe("wrangleTabsAndPersist", () => {
  test("wrangles new tabs", async () => {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore:next-line
    settings.get = vi.fn(() => 5); //maxTabs

    const testTabs = [createTab({ id: 2 }), createTab({ id: 3 }), createTab({ id: 4 })];
    await wrangleTabsAndPersist(testTabs);

    expect(window.chrome.tabs.remove).toHaveBeenCalledTimes(3);

    const data = await chrome.storage.local.get("persist:localStorage");
    expect(data["persist:localStorage"].savedTabs.map((tab: chrome.tabs.Tab) => tab.id)).toEqual([
      4, 3, 2,
    ]);
  });

  test("wrangles max tabs", async () => {
    const testTabs = [
      createTab({ id: 2 }),
      createTab({ id: 3 }),
      createTab({ id: 4 }),
      createTab({ id: 5 }),
    ];

    await wrangleTabsAndPersist(testTabs);

    expect(window.chrome.tabs.remove).toHaveBeenCalledTimes(4);

    const data = await chrome.storage.local.get("persist:localStorage");
    expect(data["persist:localStorage"].totalTabsWrangled).toEqual(4);
  });

  test("replaces duplicate tab in the corral if exact URL matches", async () => {
    settings.get = vi
      .fn()
      .mockImplementationOnce(() => 100)
      .mockImplementationOnce(() => "exactURLMatch");
    await setSavedTabs([
      createTab({ id: 1, url: "https://www.github.com" }),
      createTab({ id: 2, url: "https://www.google.com" }),
      createTab({ id: 3, url: "https://www.nytimes.com" }),
    ]);

    const testTabs = [createTab({ id: 4, url: "https://www.nytimes.com" })];

    await wrangleTabsAndPersist(testTabs);
    expect(window.chrome.tabs.remove).toHaveBeenCalledWith(4);
    const data = await chrome.storage.local.get("persist:localStorage");
    expect(data["persist:localStorage"].totalTabsWrangled).toEqual(1);
  });

  test("replaces duplicate tab in the corral if hostname and title match", async () => {
    settings.get = vi
      .fn()
      .mockImplementationOnce(() => 100)
      .mockImplementationOnce(() => "hostnameAndTitleMatch");
    await setSavedTabs([
      createTab({ id: 1, url: "https://www.github.com", title: "Github" }),
      createTab({ id: 2, url: "https://www.google.com", title: "Google" }),
      createTab({ id: 3, url: "https://www.nytimes.com", title: "New York Times" }),
    ]);

    const testTabs = [
      createTab({ id: 4, url: "https://www.nytimes.com", title: "New York Times" }),
    ];

    await wrangleTabsAndPersist(testTabs);

    expect(window.chrome.tabs.remove).toHaveBeenCalledTimes(1);
    expect(window.chrome.tabs.remove).toHaveBeenCalledWith(4);
    const data = await chrome.storage.local.get("persist:localStorage");
    expect(data["persist:localStorage"].totalTabsWrangled).toEqual(1);
  });

  test("closes tabs without saving them when their stale rule doesn't save", async () => {
    settings.get = vi
      .fn()
      .mockImplementationOnce(() => 100)
      .mockImplementationOnce(() => "exactURLMatch");
    const searchUrl = "https://www.google.com/search?q=tabs";
    await setSavedTabs([createTab({ id: 1, url: searchUrl })]);
    const tabRules = createTabRules();
    tabRules.rules.unshift({
      ...createUrlIncludesRule("google.com/search"),
      then: { action: "stale", afterSeconds: 60, save: "none" },
    });

    const tabs = [
      createTab({ id: 2, url: searchUrl }),
      createTab({ id: 3, url: "https://www.nytimes.com" }),
    ];
    const savedTabs = await wrangleTabsAndPersist(tabs, tabRules);

    expect(savedTabs.map((tab) => tab.id)).toEqual([3]);
    // Both get `closedAt` so undo can find their browser sessions.
    expect(tabs).toEqual([
      expect.objectContaining({ closedAt: expect.any(Number) }),
      expect.objectContaining({ closedAt: expect.any(Number) }),
    ]);
    expect(window.chrome.tabs.remove).toHaveBeenCalledWith(2);
    expect(window.chrome.tabs.remove).toHaveBeenCalledWith(3);
    const data = await chrome.storage.local.get("persist:localStorage");
    // The earlier copy of the unsaved tab's URL stays in the corral.
    expect(data["persist:localStorage"].savedTabs.map((tab: chrome.tabs.Tab) => tab.id)).toEqual([
      3, 1,
    ]);
    expect(data["persist:localStorage"].totalTabsWrangled).toEqual(2);
  });

  test("Tab saved size should not be higher than average", async () => {
    // respectively: 237, 1050 and 240 bytes as stored, when this test has been added
    const testTabs = [
      createTab({ id: 1, url: "https://www.github.com" }),
      createTab({
        id: 2,
        url: "https://httpbin.org/get?a=longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls",
      }),
      createTab({ id: 3, url: "https://www.wikipedia.org" }),
    ];

    await wrangleTabsAndPersist(testTabs);

    const encodedSize = (value: Array<chrome.tabs.Tab>) =>
      new TextEncoder().encode(JSON.stringify(value)).length;

    const data = await chrome.storage.local.get("persist:localStorage");

    const wrangledTabs = data["persist:localStorage"].totalTabsWrangled;
    const savedTabsSize = encodedSize(
      data["persist:localStorage"].savedTabs.splice(0, wrangledTabs),
    );
    expect(savedTabsSize).toBeGreaterThan(0);
    expect(savedTabsSize / testTabs.length).toBeLessThanOrEqual(AVERAGE_TAB_BYTES_SIZE);
  });

  test.fails("Tab saved size should not be higher than average (using getBytesInUse)", async () => {
    // respectively: 237, 1050 and 240 bytes as stored, when this test has been added
    const testTabs = [
      createTab({ id: 1, url: "https://www.github.com" }),
      createTab({
        id: 2,
        url: "https://httpbin.org/get?a=longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls_longargumenttochecksizeofurls",
      }),
      createTab({ id: 3, url: "https://www.wikipedia.org" }),
    ];

    await wrangleTabsAndPersist(testTabs);

    // StorageLocalPersistState has some extra overhead compared to the bare `savedTabs`
    // but AVERAGE_TAB_BYTES_SIZE should be generous enough to cover that
    const size = await chrome.storage.local.getBytesInUse();

    expect(size).toBeGreaterThan(0); // fails here because getBytesInUse() returns 0 in nodejs
    expect(size / testTabs.length).toBeLessThanOrEqual(AVERAGE_TAB_BYTES_SIZE);
  });
});

describe("wrangleTabsAndPersist last tab of a window", () => {
  // A small browser: the open tabs and the type of each window. Tab removal finishes later, as in a
  // real browser.
  let openTabs: chrome.tabs.Tab[];
  let originalTabs: typeof chrome.tabs;
  let originalSettingsGet: typeof settings.get;
  const windowTypes: { [windowId: number]: string } = { 1: "normal", 2: "popup" };

  function windowTabIds(windowId: number): Array<number | undefined> {
    return openTabs.filter((tab) => tab.windowId === windowId).map((tab) => tab.id);
  }

  beforeEach(() => {
    // Window 1 (normal) holds tabs 1, 2 and 3. Window 2 (popup) holds tab 4.
    openTabs = [
      createTab({ id: 1, windowId: 1 }),
      createTab({ id: 2, windowId: 1 }),
      createTab({ id: 3, windowId: 1 }),
      createTab({ id: 4, windowId: 2 }),
    ];
    let nextTabId = 100;
    originalTabs = { ...chrome.tabs };
    originalSettingsGet = settings.get;
    chrome.tabs.query = vi.fn(({ windowId, windowType }: chrome.tabs.QueryInfo) =>
      Promise.resolve(
        openTabs.filter(
          (tab) =>
            tab.windowId === windowId &&
            (windowType == null || windowTypes[windowId] === windowType),
        ),
      ),
    ) as unknown as typeof chrome.tabs.query;
    chrome.tabs.create = vi.fn(({ windowId }: chrome.tabs.CreateProperties) => {
      const tab = createTab({ id: nextTabId++, url: "chrome://newtab/", windowId });
      openTabs.push(tab);
      return Promise.resolve(tab);
    }) as unknown as typeof chrome.tabs.create;
    chrome.tabs.remove = vi.fn(async (tabId: number) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      openTabs = openTabs.filter((tab) => tab.id !== tabId);
    }) as unknown as typeof chrome.tabs.remove;
    // The tab stays open on another page.
    chrome.tabs.update = vi.fn((tabId: number) =>
      Promise.resolve(openTabs.find((tab) => tab.id === tabId)),
    ) as unknown as typeof chrome.tabs.update;
  });

  afterEach(() => {
    Object.assign(chrome.tabs, originalTabs);
    settings.get = originalSettingsGet;
    vi.restoreAllMocks();
  });

  function mockSettings(lastTabBehavior: LastTabBehaviorOption) {
    settings.get = vi.fn((key: keyof typeof settings.cache) => {
      switch (key) {
        case "lastTabBehavior":
          return lastTabBehavior;
        case "maxTabs":
          return 100;
        default:
          return settings.cache[key];
      }
    }) as unknown as typeof settings.get;
  }

  test("closes the last tab of a normal window and opens a New Tab page in the window", async () => {
    mockSettings("newTab");
    const tabs = openTabs.filter((tab) => tab.windowId === 1);
    const savedTabs = await wrangleTabsAndPersist(tabs);

    await waitFor(() => expect(windowTabIds(1)).toEqual([100]));
    expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1 });
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    expect(savedTabs.map((tab) => tab.id)).toEqual([1, 2, 3]);
  });

  test("keeps the window open when two wrangles run back to back", async () => {
    mockSettings("newTab");
    const [tab1, tab2, tab3] = openTabs;
    await wrangleTabsAndPersist([tab1, tab2]);
    await wrangleTabsAndPersist([tab3]);

    await waitFor(() => expect(windowTabIds(1)).toEqual([100]));
  });

  test("closes the last tab of a popup window", async () => {
    mockSettings("newTab");
    await wrangleTabsAndPersist([openTabs[3]]);

    await waitFor(() => expect(windowTabIds(2)).toEqual([]));
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome.tabs.update).not.toHaveBeenCalled();
  });

  test("closes the last tab when opening the New Tab page fails", async () => {
    mockSettings("newTab");
    chrome.tabs.create = vi.fn(() =>
      Promise.reject(new Error("cannot create tab")),
    ) as unknown as typeof chrome.tabs.create;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await wrangleTabsAndPersist(openTabs.filter((tab) => tab.windowId === 1));

    await waitFor(() => expect(windowTabIds(1)).toEqual([]));
  });

  test("closes the window by default", async () => {
    mockSettings("closeWindow");
    await wrangleTabsAndPersist(openTabs.filter((tab) => tab.windowId === 1));

    await waitFor(() => expect(windowTabIds(1)).toEqual([]));
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});

describe("filter", () => {
  const savedTabs = [
    createTab({ id: 1, url: "https://www.github.com", title: "GitHub" }),
    createTab({ id: 2, url: "https://www.google.com", title: "Google" }),
    createTab({
      id: 3,
      url: "https://www.nytimes.com",
      title: "The New York Times - Breaking News, World News & Multimedia",
    }),
  ];

  test("should return index of tab if the url matches", () => {
    expect(findPositionByURL(savedTabs, "https://www.nytimes.com")).toBe(2);
  });

  test("should return -1 if the url does not match any tab", () => {
    expect(findPositionByURL(savedTabs, "https://www.mozilla.org")).toBe(-1);
  });

  test("should return -1 if the url is undefined", () => {
    expect(findPositionByURL(savedTabs)).toBe(-1);
  });

  test("should return -1 if the url is null", () => {
    expect(findPositionByURL(savedTabs, null)).toBe(-1);
  });

  test("should return index of tab if the url matches", () => {
    expect(
      findPositionByHostnameAndTitle(
        savedTabs,
        "https://www.nytimes.com",
        "The New York Times - Breaking News, World News & Multimedia",
      ),
    ).toBe(2);
  });

  test("should return -1 of tab if no title provided", () => {
    expect(findPositionByHostnameAndTitle(savedTabs, "https://www.nytimes.com")).toBe(-1);
  });
});

describe("getTabLockStatus", () => {
  const defaultOptions = {
    lockedIds: [],
    lockedWindowIds: [],
    tabRules: createTabRules(),
  };

  test("locks a tab in an app window with an app window rule", () => {
    const options = { ...defaultOptions, tabRules: withAppWindowLockRule(createTabRules()) };
    expect(getTabLockStatus(createTab({ windowId: 7 }), options)).toMatchObject({
      locked: true,
      reason: "rule",
    });
    expect(getTabLockStatus(createTab({ windowId: 1 }), options)).toEqual({ locked: false });
  });

  test("returns not locked for a normal tab", () => {
    expect(getTabLockStatus(createTab({ groupId: -1 }), defaultOptions)).toEqual({
      locked: false,
    });
  });

  test("locks a tab whose rule pauses all tab timers, so it is never a candidate to close", () => {
    const rule = {
      id: "video",
      match: "every" as const,
      when: [{ type: "current" as const }, { type: "audible" as const }],
      then: { action: "pauseTimers" as const },
    };
    const tabRules = {
      ...defaultOptions.tabRules,
      rules: [rule, ...defaultOptions.tabRules.rules],
    };

    const watching = createTab({ active: true, audible: true });
    frontWindow.set(watching.windowId);

    expect(getTabLockStatus(watching, { ...defaultOptions, tabRules })).toEqual({
      locked: true,
      reason: "rule",
      rule,
    });
    expect(
      getTabLockStatus(createTab({ active: false, audible: true }), {
        ...defaultOptions,
        tabRules,
      }),
    ).toEqual({ locked: false });
  });

  test("locks a pinned tab with the migrated pinned rule", () => {
    expect(getTabLockStatus(createTab({ pinned: true }), defaultOptions)).toEqual({
      locked: true,
      reason: "rule",
      rule: expect.objectContaining({ when: [{ type: "pinned" }] }),
    });
  });

  test("locks an audible tab when the audio rule is enabled", () => {
    expect(
      getTabLockStatus(createTab({ audible: true }), {
        ...defaultOptions,
        tabRules: createTabRules({ filterAudio: true }),
      }),
    ).toEqual({
      locked: true,
      reason: "rule",
      rule: expect.objectContaining({ when: [{ type: "audible" }] }),
    });
  });

  test("does not lock an audible tab when the audio rule is disabled", () => {
    expect(
      getTabLockStatus(createTab({ audible: true, groupId: -1 }), {
        ...defaultOptions,
        tabRules: createTabRules({ filterAudio: false }),
      }),
    ).toEqual({ locked: false });
  });

  test("locks a grouped tab when the tab group rule is enabled", () => {
    // groupId > 0 means the tab is in a group
    expect(
      getTabLockStatus(createTab({ groupId: 2 }), {
        ...defaultOptions,
        tabRules: createTabRules({ filterGroupedTabs: true }),
      }),
    ).toEqual({
      locked: true,
      reason: "rule",
      rule: expect.objectContaining({ when: [{ type: "groupId", op: "some" }] }),
    });
  });

  test("does not lock a grouped tab when the tab group rule is disabled", () => {
    expect(
      getTabLockStatus(createTab({ groupId: 2 }), {
        ...defaultOptions,
        tabRules: createTabRules({ filterGroupedTabs: false }),
      }),
    ).toEqual({ locked: false });
  });

  test("locks a tab whose URL includes a rule's value", () => {
    expect(
      getTabLockStatus(createTab({ groupId: -1, url: "https://www.github.com" }), {
        ...defaultOptions,
        tabRules: createTabRules({ whitelist: ["github.com"] }),
      }),
    ).toEqual({
      locked: true,
      reason: "rule",
      rule: expect.objectContaining({
        when: [{ type: "url", op: "includes", value: "github.com" }],
      }),
    });
  });

  test("locks tabs matched by a final rule that locks", () => {
    const tabRules = createTabRules();
    tabRules.rules[tabRules.rules.length - 1].then = { action: "lock" };
    expect(getTabLockStatus(createTab({ groupId: -1 }), { ...defaultOptions, tabRules })).toEqual({
      locked: true,
      reason: "rule",
      rule: expect.objectContaining({ when: [] }),
    });
  });

  test("manual locks override a rule that makes the tab stale", () => {
    const tabRules = createTabRules({ whitelist: ["github.com"] });
    tabRules.rules[1].then = { action: "stale", afterSeconds: 60, save: "corral" };
    expect(
      getTabLockStatus(createTab({ groupId: -1, id: 42, url: "https://github.com" }), {
        ...defaultOptions,
        lockedIds: [42],
        tabRules,
      }),
    ).toEqual({ locked: true, reason: "manual" });
  });

  test("locks a tab whose ID is in lockedIds", () => {
    expect(
      getTabLockStatus(createTab({ groupId: -1, id: 42 }), {
        ...defaultOptions,
        lockedIds: [42],
      }),
    ).toEqual({ locked: true, reason: "manual" });
  });

  test("locks a tab whose windowId is in lockedWindowIds", () => {
    expect(
      getTabLockStatus(createTab({ groupId: -1, windowId: 7 }), {
        ...defaultOptions,
        lockedWindowIds: [7],
      }),
    ).toEqual({ locked: true, reason: "window" });
  });
});

describe("excludeTimeSince", () => {
  test("adds the time since then back to every tab", () => {
    const tabTimes: TabTimes = { 1: 1_000, 2: 4_000 };
    excludeTimeSince(tabTimes, 5_000, 10_000, ALWAYS_ACTIVE_HOURS);
    expect(tabTimes).toEqual({ 1: 6_000, 2: 9_000 });
  });

  test("leaves a tab used since then with a full timer", () => {
    const tabTimes: TabTimes = { 1: 8_000, 2: 10_000 };
    excludeTimeSince(tabTimes, 5_000, 10_000, ALWAYS_ACTIVE_HOURS);
    expect(tabTimes).toEqual({ 1: 10_000, 2: 10_000 });
  });

  test("leaves out time outside active hours, which is excluded separately", () => {
    // Asleep from 4:59 PM until 9:30 AM the next day, with active hours from 9 to 5
    const since = new Date("2026-10-07T16:59").getTime();
    const now = new Date("2026-10-08T09:30").getTime();
    const activeHours = DAYS_OF_WEEK.map((dayOfWeek) => ({
      dayOfWeek,
      startMinute: 9 * 60,
      endMinute: 17 * 60,
    }));
    const tabTimes: TabTimes = { 1: since - 60 * 60_000 };
    excludeTimeSince(tabTimes, since, now, activeHours);
    expect(tabTimes).toEqual({ 1: since - 60 * 60_000 + 31 * 60_000 });
  });
});

describe("makeTabPersistKey", () => {
  test("returns index::url when both are present", () => {
    expect(makeTabPersistKey(createTab({ index: 45, url: "https://www.github.com" }))).toBe(
      "45::https://www.github.com",
    );
  });

  test("falls back to url alone when index is absent", () => {
    expect(makeTabPersistKey(createTab({ index: undefined, url: "https://www.github.com" }))).toBe(
      "https://www.github.com",
    );
  });

  test("returns undefined when url is absent and index is absent", () => {
    expect(makeTabPersistKey(createTab({ index: undefined, url: undefined }))).toBeUndefined();
  });
});

describe("getURLPositionFilterByWrangleOption", () => {
  test("should return function that always returns -1", () => {
    const filterFunction = getURLPositionFilterByWrangleOption([], "withDupes");
    expect(filterFunction).not.toBeNull();
    expect(filterFunction(createTab({ url: "http://www.test.com" }))).toBe(-1);
  });

  test("should return function that will return the tab position by exact URL match", () => {
    const filterFunction = getURLPositionFilterByWrangleOption([], "exactURLMatch");
    expect(filterFunction).not.toBeNull();
    expect(filterFunction(createTab({ url: "http://www.test.com" }))).toBe(-1);
  });

  test("should return function that will return the tab position by hostname and title", () => {
    const filterFunction = getURLPositionFilterByWrangleOption([], "hostnameAndTitleMatch");
    expect(filterFunction).not.toBeNull();
    expect(filterFunction(createTab({ url: "http://www.test.com", title: "test" }))).toBe(-1);
  });
});

describe("shouldFreezeActiveTabTimer", () => {
  test("returns true when timeRemaining is at or beyond twice the check interval", () => {
    expect(shouldFreezeActiveTabTimer(10)).toBe(true);
  });

  test("returns false when timeRemaining is less than twice the check interval", () => {
    expect(shouldFreezeActiveTabTimer(9)).toBe(false);
  });
});

describe("findTabsToCloseCandidates", () => {
  const OLD_TIME = 0; // always older than any real cutOff

  function mockSettings({
    lastTabBehavior = "closeWindow" as LastTabBehaviorOption,
    minTabs = 2,
    stayOpen = 60_000,
  } = {}) {
    settings.get = vi.fn().mockImplementation((key: string) => {
      switch (key) {
        case "lastTabBehavior":
          return lastTabBehavior;
        case "minTabs":
          return minTabs;
        case "lockedIds":
          return [];
        case "lockedWindowIds":
          return [];
        case "tabRules":
          return createTabRules();
        default:
          return undefined;
      }
    });
    vi.spyOn(settings, "stayOpen").mockReturnValue(stayOpen);
  }

  test("returns [] when total tabs does not exceed minTabs", () => {
    mockSettings({ minTabs: 3 });
    const tabs = [createTab({ id: 1 }), createTab({ id: 2 }), createTab({ id: 3 })];
    expect(
      findTabsToCloseCandidates({ "1": OLD_TIME, "2": OLD_TIME, "3": OLD_TIME }, tabs),
    ).toEqual([]);
  });

  test("returns [] when no tabs are old enough", () => {
    mockSettings({ minTabs: 1 });
    const now = Date.now();
    const tabs = [createTab({ id: 1 }), createTab({ id: 2 })];
    expect(findTabsToCloseCandidates({ "1": now, "2": now }, tabs)).toEqual([]);
  });

  test("returns old closable tabs when above minTabs", () => {
    mockSettings({ minTabs: 1 });
    const oldTab = createTab({ id: 1, groupId: -1 });
    const freshTab = createTab({ id: 2 });
    expect(
      findTabsToCloseCandidates({ "1": OLD_TIME, "2": Date.now() }, [oldTab, freshTab]),
    ).toEqual([oldTab]);
  });

  test("limits results so total tabs does not fall below minTabs", () => {
    mockSettings({ minTabs: 2 });
    const tabs = [
      createTab({ id: 1, groupId: -1 }),
      createTab({ id: 2, groupId: -1 }),
      createTab({ id: 3, groupId: -1 }),
      createTab({ id: 4, groupId: -1 }),
    ];
    // 4 tabs, minTabs=2 → at most 2 may be closed
    const result = findTabsToCloseCandidates(
      { "1": OLD_TIME, "2": OLD_TIME, "3": OLD_TIME, "4": OLD_TIME },
      tabs,
    );
    expect(result).toHaveLength(2);
  });

  test("includes active tabs in candidates when their timer has expired", () => {
    // Active tabs in non-focused windows have expired tabTimes and should be closable.
    // The last-focused-window active tab is protected by background.ts refreshing its tabTime
    // (making it appear fresh here), not by excluding active tabs from candidates.
    mockSettings({ minTabs: 1 });
    const activeOldTab = createTab({ id: 1, active: true });
    const inactiveOldTab = createTab({ id: 2, groupId: -1 });
    const freshTab = createTab({ id: 3 });
    expect(
      findTabsToCloseCandidates({ "1": OLD_TIME, "2": OLD_TIME, "3": Date.now() }, [
        activeOldTab,
        inactiveOldTab,
        freshTab,
      ]),
    ).toEqual([activeOldTab, inactiveOldTab]);
  });

  test("excludes locked (pinned) tabs from candidates", () => {
    mockSettings({ minTabs: 1 });
    const pinnedOldTab = createTab({ id: 1, pinned: true });
    const normalOldTab = createTab({ id: 2, groupId: -1 });
    const freshTab = createTab({ id: 3 });
    expect(
      findTabsToCloseCandidates({ "1": OLD_TIME, "2": OLD_TIME, "3": Date.now() }, [
        pinnedOldTab,
        normalOldTab,
        freshTab,
      ]),
    ).toEqual([normalOldTab]);
  });

  test("sorts candidates by lastAccessed ascending (oldest first)", () => {
    mockSettings({ minTabs: 1 });
    const olderTab = createTab({ id: 1, lastAccessed: 100, groupId: -1 });
    const newerTab = createTab({ id: 2, lastAccessed: 200, groupId: -1 });
    const freshTab = createTab({ id: 3 });
    // Pass newerTab first to ensure sorting is applied, not array order
    const result = findTabsToCloseCandidates({ "1": OLD_TIME, "2": OLD_TIME, "3": Date.now() }, [
      newerTab,
      olderTab,
      freshTab,
    ]);
    expect(result.map((t) => t.id)).toEqual([1, 2]);
  });

  test("active tab counts toward minTabs total and can itself be closed", () => {
    // 3 non-locked tabs, minTabs=2 → only 1 may close.
    // The active tab counts toward the total and is itself a candidate (its tabTime would be
    // fresh if it were the last-focused-window active tab, which is not simulated here).
    mockSettings({ minTabs: 2 });
    const activeTab = createTab({ id: 1, active: true });
    const oldTab1 = createTab({ id: 2, groupId: -1 });
    const oldTab2 = createTab({ id: 3, groupId: -1 });
    const result = findTabsToCloseCandidates({ "1": OLD_TIME, "2": OLD_TIME, "3": OLD_TIME }, [
      activeTab,
      oldTab1,
      oldTab2,
    ]);
    expect(result).toHaveLength(1);
  });

  test("closes active tab that is the last remaining tab in a non-focused window (issue #579)", () => {
    // Regression: active tabs were unconditionally excluded from candidates, so a window's last
    // tab would stall at 00:00 and never close. The active tab in the last-focused window is
    // protected by background.ts keeping its tabTime fresh — not by this function.
    mockSettings({ minTabs: 0 });
    const activeOldTab = createTab({ id: 1, active: true });
    expect(findTabsToCloseCandidates({ "1": OLD_TIME }, [activeOldTab])).toEqual([activeOldTab]);
  });

  test("locked tabs do not count toward minTabs total", () => {
    // 4 tabs: 2 pinned (locked) + 1 active + 1 old closable. minTabs=2.
    // Non-locked count = 2. 2 - 2 = 0 → nothing should be closed.
    // If locked tabs were mistakenly counted (tabs.length=4), 4 - 2 = 2 would allow 1 closure.
    mockSettings({ minTabs: 2 });
    const pinnedTab1 = createTab({ id: 1, pinned: true });
    const pinnedTab2 = createTab({ id: 2, pinned: true });
    const activeTab = createTab({ id: 3, active: true });
    const oldTab = createTab({ id: 4, groupId: -1 });
    const result = findTabsToCloseCandidates(
      { "1": OLD_TIME, "2": OLD_TIME, "3": OLD_TIME, "4": OLD_TIME },
      [pinnedTab1, pinnedTab2, activeTab, oldTab],
    );
    expect(result).toHaveLength(0);
  });

  test("skips a stale New Tab page that is the only tab of its window when keeping windows open", () => {
    const newTab = createTab({ id: 1, url: "chrome://newtab/", windowId: 1 });
    const otherNewTab = createTab({ id: 2, url: "chrome://newtab/", windowId: 2 });
    const page = createTab({ id: 3, windowId: 2 });
    const tabTimes = { "1": OLD_TIME, "2": OLD_TIME, "3": OLD_TIME };

    mockSettings({ lastTabBehavior: "newTab", minTabs: 0 });
    expect(findTabsToCloseCandidates(tabTimes, [newTab, otherNewTab, page])).toEqual([
      otherNewTab,
      page,
    ]);

    mockSettings({ lastTabBehavior: "closeWindow", minTabs: 0 });
    expect(findTabsToCloseCandidates(tabTimes, [newTab, otherNewTab, page])).toEqual([
      newTab,
      otherNewTab,
      page,
    ]);
  });
});

describe("findTabsToWrangleNow", () => {
  function makeSettings(overrides: Partial<WrangleNowSettings> = {}): WrangleNowSettings {
    return {
      lastTabBehavior: "closeWindow",
      lockedIds: [],
      lockedWindowIds: [],
      minTabs: 2,
      minTabsStrategy: "givenWindow",
      tabRules: createTabRules(),
      ...overrides,
    };
  }

  test("closes tabs with the least time remaining regardless of cutoff", () => {
    const now = Date.now();
    const tabs = [
      createTab({ id: 1 }),
      createTab({ id: 2 }),
      createTab({ id: 3 }),
      createTab({ id: 4 }),
    ];
    // Matches the example in https://github.com/tabwrangler/tabwrangler/issues/240
    const result = findTabsToWrangleNow(
      { "1": now - 4000, "2": now - 1000, "3": now - 3000, "4": now - 2000 },
      tabs,
      undefined,
      makeSettings({ minTabs: 2 }),
    );
    expect(result.map((t) => t.id)).toEqual([1, 3]);
  });

  test("orders tabs by time remaining under their own rule's timeout", () => {
    const now = Date.now();
    const tabRules = createTabRules();
    tabRules.rules.unshift({
      ...createUrlIncludesRule("example.com"),
      then: { action: "stale", afterSeconds: 7 * 24 * 60 * 60, save: "corral" },
    });
    const tabs = [
      // Inactive longer, but has days left under its rule.
      createTab({ id: 1, url: "https://example.com" }),
      // Already past the default 1 hour timeout.
      createTab({ id: 2 }),
      createTab({ id: 3 }),
    ];
    const result = findTabsToWrangleNow(
      { "1": now - 2 * 60 * 60 * 1000, "2": now - 90 * 60 * 1000, "3": now },
      tabs,
      undefined,
      makeSettings({ minTabs: 1, tabRules }),
    );
    expect(result.map((t) => t.id)).toEqual([2, 3]);
  });

  test("never closes tabs in app windows locked by an app window rule", () => {
    const tabs = [
      createTab({ id: 1, windowId: 7 }),
      createTab({ id: 2, windowId: 7 }),
      createTab({ id: 3 }),
    ];
    const result = findTabsToWrangleNow({}, tabs, undefined, {
      ...makeSettings({ minTabs: 0, minTabsStrategy: "allWindows" }),
      tabRules: withAppWindowLockRule(createTabRules()),
    });
    expect(result.map((t) => t.id)).toEqual([3]);
  });

  test("returns [] when unlocked tabs do not exceed minTabs", () => {
    const tabs = [createTab({ id: 1 }), createTab({ id: 2 }), createTab({ id: 3 })];
    expect(
      findTabsToWrangleNow(
        { "1": 0, "2": 0, "3": 0 },
        tabs,
        undefined,
        makeSettings({ minTabs: 3 }),
      ),
    ).toEqual([]);
  });

  test("never closes the protected tab or locked tabs, but counts the protected tab", () => {
    const tabs = [
      createTab({ id: 1, active: true }),
      createTab({ id: 2, pinned: true }),
      createTab({ id: 3 }),
      createTab({ id: 4 }),
    ];
    const result = findTabsToWrangleNow(
      { "1": 0, "2": 0, "3": 10, "4": 20 },
      tabs,
      1,
      makeSettings({ minTabs: 1 }),
    );
    expect(result.map((t) => t.id)).toEqual([3, 4]);
  });

  test("keeps minTabs per window with the givenWindow strategy", () => {
    const tabs = [
      createTab({ id: 1, windowId: 1 }),
      createTab({ id: 2, windowId: 1 }),
      createTab({ id: 3, windowId: 2 }),
    ];
    const result = findTabsToWrangleNow(
      { "1": 0, "2": 10, "3": 0 },
      tabs,
      undefined,
      makeSettings({ minTabs: 1, minTabsStrategy: "givenWindow" }),
    );
    expect(result.map((t) => t.id)).toEqual([1]);
  });

  test("keeps minTabs across windows with the allWindows strategy", () => {
    const tabs = [
      createTab({ id: 1, windowId: 1 }),
      createTab({ id: 2, windowId: 1 }),
      createTab({ id: 3, windowId: 2 }),
    ];
    const result = findTabsToWrangleNow(
      { "1": 0, "2": 10, "3": 5 },
      tabs,
      undefined,
      makeSettings({ minTabs: 1, minTabsStrategy: "allWindows" }),
    );
    expect(result.map((t) => t.id)).toEqual([1, 3]);
  });
  test("skips a New Tab page that is the only tab of its window when keeping windows open", () => {
    const newTab = createTab({ id: 1, url: "about:newtab", windowId: 1 });
    const page = createTab({ id: 2, windowId: 2 });

    expect(
      findTabsToWrangleNow(
        {},
        [newTab, page],
        undefined,
        makeSettings({ lastTabBehavior: "newTab", minTabs: 0 }),
      ),
    ).toEqual([page]);
    expect(
      findTabsToWrangleNow({}, [newTab, page], undefined, makeSettings({ minTabs: 0 })),
    ).toEqual([newTab, page]);
  });
});

describe("findTabToFreeze", () => {
  const windows: chrome.windows.Window[] = [
    {
      id: 1,
      tabs: [createTab({ id: 1, windowId: 1, active: true }), createTab({ id: 2, windowId: 1 })],
    } as chrome.windows.Window,
    {
      id: 2,
      tabs: [createTab({ id: 3, windowId: 2, active: true }), createTab({ id: 4, windowId: 2 })],
    } as chrome.windows.Window,
  ];
  const tabTimes = { "1": 10, "2": 40, "3": 20, "4": 30 };

  test("returns the active tab in the last focused window", () => {
    expect(findTabToFreeze(windows, 2, tabTimes)).toBe(3);
  });

  test("falls back to the tab with the most time left when the window is inaccessible", () => {
    expect(findTabToFreeze(windows, 99, tabTimes)).toBe(2);
  });

  test("falls back to the tab with the most time left when there is no focused window", () => {
    expect(findTabToFreeze(windows, undefined, tabTimes)).toBe(2);
  });

  test("returns undefined when no tabs have times", () => {
    expect(findTabToFreeze(windows, undefined, {})).toBeUndefined();
  });
});

describe("resetTabTimesPastTimeout", () => {
  const MINUTE_MS = 60_000;
  // Every tab is stale after 60 minutes.
  const prev = createTabRules();

  async function getTabTimesAfterReset(
    next: TabRulesConfig,
    tabTimes: TabTimes,
    tabs: chrome.tabs.Tab[],
  ): Promise<TabTimes> {
    // Like the browser: a `windowType` filter leaves out tabs of app window 7.
    Object.assign(chrome.tabs, {
      query: ({ windowType }: chrome.tabs.QueryInfo) =>
        Promise.resolve(windowType == null ? tabs : tabs.filter((tab) => tab.windowId !== 7)),
    });
    await chrome.storage.local.set({ tabTimes });
    await resetTabTimesPastTimeout(prev, next);
    return (await chrome.storage.local.get<{ tabTimes: TabTimes }>("tabTimes")).tabTimes;
  }

  test("restarts tabs inactive longer than their shortened timeout", async () => {
    const now = Date.now();
    const next: TabRulesConfig = {
      ...prev,
      rules: prev.rules.map((rule) =>
        rule.when.length === 0
          ? { ...rule, then: { action: "stale", afterSeconds: 600, save: "corral" } }
          : rule,
      ),
    };
    const tabTimes = await getTabTimesAfterReset(
      next,
      { "1": now - 30 * MINUTE_MS, "2": now - 5 * MINUTE_MS },
      [createTab({ id: 1 }), createTab({ id: 2 })],
    );
    expect(tabTimes["1"]).toBeGreaterThanOrEqual(now);
    expect(tabTimes["2"]).toBe(now - 5 * MINUTE_MS);
  });

  test("restarts tabs in app windows too, which auto-close also checks", async () => {
    const now = Date.now();
    const next: TabRulesConfig = {
      ...prev,
      rules: prev.rules.map((rule) =>
        rule.when.length === 0
          ? { ...rule, then: { action: "stale", afterSeconds: 600, save: "corral" } }
          : rule,
      ),
    };
    const tabTimes = await getTabTimesAfterReset(next, { "1": now - 30 * MINUTE_MS }, [
      createTab({ id: 1, windowId: 7 }),
    ]);
    expect(tabTimes["1"]).toBeGreaterThanOrEqual(now);
  });

  test("leaves tabs whose timeout did not get shorter", async () => {
    const now = Date.now();
    const next: TabRulesConfig = {
      ...prev,
      rules: [
        {
          ...createUrlIncludesRule("news"),
          then: { action: "stale", afterSeconds: 600, save: "corral" },
        },
        ...prev.rules,
      ],
    };
    const tabTimes = await getTabTimesAfterReset(
      next,
      { "1": now - 30 * MINUTE_MS, "2": now - 90 * MINUTE_MS },
      [createTab({ id: 1, url: "https://news.example.com/" }), createTab({ id: 2 })],
    );
    expect(tabTimes["1"]).toBeGreaterThanOrEqual(now);
    expect(tabTimes["2"]).toBe(now - 90 * MINUTE_MS);
  });
});
