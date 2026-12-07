import {
  type LegacyRuleSettings,
  type TabRule,
  type TabRulesConfig,
  alwaysPausesTimers,
  buildTabRulesFromLegacySettings,
  findElseRule,
  findMatchingRule,
  findTimerPausingTab,
  getStaleAfterMs,
  getTabOutcome,
  isLockOutcome,
  isTabRulesConfig,
  shouldSaveToCorral,
  withElseRule,
} from "./tabRules";
import frontWindow from "./frontWindow";
import tabGroupTitles from "./tabGroupTitles";

// Window 7 is an app window.
jest.mock("./appWindows", () => ({
  __esModule: true,
  default: { has: (windowId: number) => windowId === 7 },
}));

const LEGACY_DEFAULTS: LegacyRuleSettings = {
  filterAudio: true,
  filterGroupedTabs: false,
  minutesInactive: 60,
  secondsInactive: 0,
  whitelist: ["about:", "chrome://"],
};

function elseOf(config: TabRulesConfig) {
  return findElseRule(config)?.then;
}

function createTab(overrides: Partial<chrome.tabs.Tab> = {}): chrome.tabs.Tab {
  return {
    active: false,
    autoDiscardable: false,
    discarded: false,
    frozen: false,
    groupId: -1,
    highlighted: false,
    id: 1,
    index: 1,
    incognito: false,
    pinned: false,
    selected: false,
    url: "https://example.com/",
    windowId: 1,
    ...overrides,
  };
}

describe("buildTabRulesFromLegacySettings", () => {
  test("maps legacy settings to rules in the order the Tab Rules UI shows them", () => {
    const config = buildTabRulesFromLegacySettings({ ...LEGACY_DEFAULTS, filterGroupedTabs: true });
    expect(config.version).toBe(1);
    expect(config.rules.map(({ then, when }) => ({ then, when }))).toEqual([
      { then: { action: "lock" }, when: [{ type: "pinned" }] },
      {
        then: { action: "lock" },
        when: [{ type: "url", op: "includes", value: "about:" }],
      },
      {
        then: { action: "lock" },
        when: [{ type: "url", op: "includes", value: "chrome://" }],
      },
      { then: { action: "lock" }, when: [{ type: "audible" }] },
      { then: { action: "lock" }, when: [{ type: "groupId", op: "some" }] },
      { then: { action: "stale", afterSeconds: 3600, save: "corral" }, when: [] },
    ]);
    expect(config.rules.every((rule) => rule.match === "every")).toBe(true);
  });

  test("omits audio and tab group rules whose toggles were off, but always locks pinned tabs", () => {
    const config = buildTabRulesFromLegacySettings({
      ...LEGACY_DEFAULTS,
      filterAudio: false,
      filterGroupedTabs: false,
      whitelist: [],
    });
    expect(config.rules.map((rule) => rule.when)).toEqual([[{ type: "pinned" }], []]);
  });

  test("gives every rule a unique ID", () => {
    const config = buildTabRulesFromLegacySettings({ ...LEGACY_DEFAULTS, whitelist: ["a", "a"] });
    expect(new Set(config.rules.map((rule) => rule.id)).size).toBe(config.rules.length);
  });

  test("combines minutes and seconds into one timeout", () => {
    expect(
      elseOf(
        buildTabRulesFromLegacySettings({
          ...LEGACY_DEFAULTS,
          minutesInactive: 20,
          secondsInactive: 30,
        }),
      ),
    ).toEqual({ action: "stale", afterSeconds: 1230, save: "corral" });
  });

  test("coerces timeouts stored as strings", () => {
    expect(
      elseOf(
        buildTabRulesFromLegacySettings({
          ...LEGACY_DEFAULTS,
          minutesInactive: "5",
          secondsInactive: "15",
        }),
      ),
    ).toEqual({ action: "stale", afterSeconds: 315, save: "corral" });
  });

  test("falls back to the default timeout when the stored one is not a number", () => {
    expect(
      elseOf(buildTabRulesFromLegacySettings({ ...LEGACY_DEFAULTS, minutesInactive: "abc" })),
    ).toEqual({ action: "stale", afterSeconds: 3600, save: "corral" });
  });

  test("ignores a whitelist that is not an array of strings", () => {
    expect(
      buildTabRulesFromLegacySettings({ ...LEGACY_DEFAULTS, whitelist: undefined }).rules,
    ).toHaveLength(3);
    expect(
      buildTabRulesFromLegacySettings({ ...LEGACY_DEFAULTS, whitelist: ["a", 1, null] }).rules,
    ).toHaveLength(4);
  });

  test("matches whitelist entries by substring of the raw URL, like the legacy whitelist", () => {
    const config = buildTabRulesFromLegacySettings({
      ...LEGACY_DEFAULTS,
      // `*` is literal and matching is case-sensitive against the raw URL
      whitelist: ["Example.com?q=a*b", "Example.com/x?q"],
    });
    expect(findMatchingRule(createTab({ url: "https://Example.com?q=a*b" }), config)).toBe(
      config.rules[1],
    );
    expect(findMatchingRule(createTab({ url: "https://Example.com?q=aXb" }), config)).toBe(
      findElseRule(config),
    );
    expect(findMatchingRule(createTab({ url: "https://example.com/x?q" }), config)).toBe(
      findElseRule(config),
    );
  });
});

describe("getTabOutcome", () => {
  const config: TabRulesConfig = buildTabRulesFromLegacySettings({
    ...LEGACY_DEFAULTS,
    filterGroupedTabs: true,
  });

  test("locks tabs matching a rule", () => {
    expect(getTabOutcome(createTab({ url: "chrome://extensions" }), config)).toEqual({
      action: "lock",
    });
    expect(getTabOutcome(createTab({ audible: true }), config)).toEqual({ action: "lock" });
    expect(getTabOutcome(createTab({ groupId: 4 }), config)).toEqual({ action: "lock" });
  });

  test("locks tabs in app windows with an app window rule", () => {
    const appWindowRule: TabRulesConfig = {
      version: 1,
      rules: [{ id: "a", match: "every", when: [{ type: "appWindow" }], then: { action: "lock" } }],
    };
    expect(isTabRulesConfig(appWindowRule)).toBe(true);
    expect(getTabOutcome(createTab({ windowId: 7 }), appWindowRule)).toEqual({ action: "lock" });
    expect(getTabOutcome(createTab({ windowId: 1 }), appWindowRule)).toBeNull();
  });

  test("uses the final rule for tabs no other rule matches", () => {
    expect(getTabOutcome(createTab(), config)).toEqual({
      action: "stale",
      afterSeconds: 3600,
      save: "corral",
    });
  });

  test("leaves tabs that match no rule alone", () => {
    expect(getTabOutcome(createTab(), { ...config, rules: config.rules.slice(0, -1) })).toBeNull();
  });

  test("uses the first matching rule", () => {
    const ordered: TabRulesConfig = {
      ...config,
      rules: [
        {
          id: "a",
          match: "every",
          when: [{ type: "url", op: "includes", value: "example" }],
          then: { action: "stale", afterSeconds: 10, save: "corral" },
        },
        ...config.rules,
      ],
    };
    expect(getTabOutcome(createTab({ audible: true }), ordered)).toEqual({
      action: "stale",
      afterSeconds: 10,
      save: "corral",
    });
  });

  test("matches groupId none for ungrouped tabs only", () => {
    const none: TabRulesConfig = {
      ...config,
      rules: [
        {
          id: "a",
          match: "every",
          when: [{ type: "groupId", op: "none" }],
          then: { action: "lock" },
        },
      ],
    };
    expect(getTabOutcome(createTab({ groupId: -1 }), none)?.action).toBe("lock");
    expect(getTabOutcome(createTab({ groupId: 3 }), none)).toBeNull();
  });
});

describe("getStaleAfterMs", () => {
  const config: TabRulesConfig = {
    version: 1,
    rules: [
      {
        id: "a",
        match: "every",
        when: [{ type: "url", op: "includes", value: "news" }],
        then: { action: "stale", afterSeconds: 7200, save: "corral" },
      },
      {
        id: "b",
        match: "every",
        when: [],
        then: { action: "stale", afterSeconds: 60, save: "corral" },
      },
    ],
  };

  test("uses the timeout of the outcome matching the tab", () => {
    expect(getStaleAfterMs(config, createTab({ url: "https://news.example" }))).toBe(7_200_000);
    expect(getStaleAfterMs(config, createTab())).toBe(60_000);
  });

  test("never makes a tab that matches no rule stale", () => {
    expect(getStaleAfterMs({ ...config, rules: config.rules.slice(0, 1) }, createTab())).toBe(
      Infinity,
    );
  });

  test("uses the longest timeout without a tab", () => {
    expect(getStaleAfterMs(config)).toBe(7_200_000);
  });
});

describe("shouldSaveToCorral", () => {
  const config: TabRulesConfig = {
    version: 1,
    rules: [
      {
        id: "a",
        match: "every",
        when: [{ type: "url", op: "includes", value: "search" }],
        then: { action: "stale", afterSeconds: 60, save: "none" },
      },
      {
        id: "b",
        match: "every",
        when: [{ type: "pinned" }],
        then: { action: "lock" },
      },
      {
        id: "c",
        match: "every",
        when: [],
        then: { action: "stale", afterSeconds: 3600, save: "corral" },
      },
    ],
  };

  test("follows the save option of the stale rule matching the tab", () => {
    expect(shouldSaveToCorral(createTab({ url: "https://example.com/search" }), config)).toBe(
      false,
    );
    expect(shouldSaveToCorral(createTab(), config)).toBe(true);
  });

  test("saves tabs whose rule doesn't make them stale", () => {
    expect(shouldSaveToCorral(createTab({ pinned: true }), config)).toBe(true);
    expect(shouldSaveToCorral(createTab(), { ...config, rules: [] })).toBe(true);
  });
});

describe("match", () => {
  const rule = (match: "every" | "some"): TabRulesConfig => ({
    version: 1,
    rules: [
      {
        id: "a",
        match,
        when: [{ type: "url", op: "includes", value: "youtube.com" }, { type: "audible" }],
        then: { action: "lock" },
      },
    ],
  });
  const youtube = "https://www.youtube.com/watch";

  test("requires every condition with every", () => {
    expect(getTabOutcome(createTab({ audible: true, url: youtube }), rule("every"))).toEqual({
      action: "lock",
    });
    expect(getTabOutcome(createTab({ url: youtube }), rule("every"))).toBeNull();
  });

  test("requires at least one condition with some", () => {
    expect(getTabOutcome(createTab({ url: youtube }), rule("some"))).toEqual({ action: "lock" });
    expect(getTabOutcome(createTab({ audible: true }), rule("some"))).toEqual({ action: "lock" });
    expect(getTabOutcome(createTab(), rule("some"))).toBeNull();
  });

  test("matches titles that include the text", () => {
    const config: TabRulesConfig = {
      version: 1,
      rules: [
        {
          id: "a",
          match: "every",
          when: [{ type: "title", op: "includes", value: "Google Search" }],
          then: { action: "lock" },
        },
      ],
    };
    expect(getTabOutcome(createTab({ title: "tabs - Google Search" }), config)).toEqual({
      action: "lock",
    });
    expect(getTabOutcome(createTab({ title: "Google" }), config)).toBeNull();
    expect(getTabOutcome(createTab({ title: undefined }), config)).toBeNull();
  });

  test("matches tab group names that include the text", () => {
    tabGroupTitles.set(7, "Work: Q4 planning");
    tabGroupTitles.set(8, "");
    const config: TabRulesConfig = {
      version: 1,
      rules: [
        {
          id: "a",
          match: "every",
          when: [{ type: "groupTitle", op: "includes", value: "Work" }],
          then: { action: "lock" },
        },
      ],
    };
    expect(getTabOutcome(createTab({ groupId: 7 }), config)).toEqual({ action: "lock" });
    expect(getTabOutcome(createTab({ groupId: 8 }), config)).toBeNull();
    expect(getTabOutcome(createTab({ groupId: -1 }), config)).toBeNull();
  });

  test("matches every tab when a rule has no conditions, whatever its match", () => {
    const config: TabRulesConfig = {
      version: 1,
      rules: [{ id: "a", match: "some", when: [], then: { action: "lock" } }],
    };
    expect(getTabOutcome(createTab(), config)).toEqual({ action: "lock" });
  });
});

describe("withElseRule", () => {
  test("adds an Else rule that locks tabs to an empty list", () => {
    const config = withElseRule({ version: 1, rules: [] });
    expect(config.rules).toHaveLength(1);
    expect(elseOf(config)).toEqual({ action: "lock" });
  });

  test("adds an Else rule after a last rule that has conditions", () => {
    const urlRule = buildTabRulesFromLegacySettings(LEGACY_DEFAULTS).rules[1];
    const config = withElseRule({ version: 1, rules: [urlRule] });
    expect(config.rules[0]).toBe(urlRule);
    expect(elseOf(config)).toEqual({ action: "lock" });
  });

  test("keeps rules that already end with an Else rule", () => {
    const config = buildTabRulesFromLegacySettings(LEGACY_DEFAULTS);
    expect(withElseRule(config)).toBe(config);
  });
});

describe("active condition", () => {
  const config: TabRulesConfig = {
    version: 1,
    rules: [{ id: "a", match: "every", when: [{ type: "active" }], then: { action: "lock" } }],
  };

  beforeEach(() => {
    frontWindow.set(1);
  });

  test("matches the selected tab of the front window", () => {
    expect(getTabOutcome(createTab({ active: true, windowId: 1 }), config)).toEqual({
      action: "lock",
    });
  });

  test("does not match the front window's other tabs", () => {
    expect(getTabOutcome(createTab({ active: false, windowId: 1 }), config)).toBeNull();
  });

  test("does not match the selected tab of a window behind the front one", () => {
    expect(getTabOutcome(createTab({ active: true, windowId: 2 }), config)).toBeNull();
  });

  test("follows the front window as focus moves", () => {
    const tab = createTab({ active: true, windowId: 2 });
    frontWindow.set(2);
    expect(getTabOutcome(tab, config)).toEqual({ action: "lock" });
    frontWindow.set(1);
    expect(getTabOutcome(tab, config)).toBeNull();
  });

  test("matches no tab while the front window is unknown", () => {
    frontWindow.set(undefined);
    expect(getTabOutcome(createTab({ active: true, windowId: 1 }), config)).toBeNull();
  });
});

describe("findTimerPausingTab", () => {
  const youtube = "https://www.youtube.com/watch";
  const config: TabRulesConfig = {
    version: 1,
    rules: [
      {
        id: "video",
        match: "every",
        when: [{ type: "url", op: "includes", value: "youtube.com" }, { type: "active" }],
        then: { action: "pauseTimers" },
      },
      { id: "pinned", match: "every", when: [{ type: "pinned" }], then: { action: "lock" } },
      {
        id: "else",
        match: "every",
        when: [],
        then: { action: "stale", afterSeconds: 3600, save: "corral" },
      },
    ],
  };

  beforeEach(() => {
    frontWindow.set(1);
  });

  test("finds the tab matching a rule that pauses timers", () => {
    const watching = createTab({ active: true, id: 2, url: youtube });
    expect(findTimerPausingTab([createTab(), watching, createTab({ pinned: true })], config)).toBe(
      watching,
    );
  });

  test("finds none once the tab no longer matches, like after switching away from it", () => {
    const tabs = [createTab({ active: true }), createTab({ active: false, id: 2, url: youtube })];
    expect(findTimerPausingTab(tabs, config)).toBeNull();
  });

  test("finds none while the tab is selected in a window behind the front one", () => {
    const behind = createTab({ active: true, id: 2, url: youtube, windowId: 2 });
    expect(findTimerPausingTab([createTab({ active: true }), behind], config)).toBeNull();
  });

  test("finds none among tabs that are only locked or going stale", () => {
    expect(findTimerPausingTab([createTab(), createTab({ pinned: true })], config)).toBeNull();
    expect(findTimerPausingTab([], config)).toBeNull();
  });

  test("ignores a tab an earlier rule matches first", () => {
    const earlier: TabRulesConfig = {
      ...config,
      rules: [
        {
          id: "lock",
          match: "every",
          when: [{ type: "url", op: "includes", value: "youtube.com" }],
          then: { action: "lock" },
        },
        ...config.rules,
      ],
    };
    expect(findTimerPausingTab([createTab({ active: true, url: youtube })], earlier)).toBeNull();
  });

  test("gives the pausing tab no timeout of its own", () => {
    expect(getStaleAfterMs(config, createTab({ active: true, url: youtube }))).toBe(Infinity);
  });
});

describe("isLockOutcome", () => {
  test("is true for outcomes that keep the tab open", () => {
    expect(isLockOutcome({ action: "lock" })).toBe(true);
    expect(isLockOutcome({ action: "pauseTimers" })).toBe(true);
  });

  test("is false for going stale and for no outcome", () => {
    expect(isLockOutcome({ action: "stale", afterSeconds: 60, save: "corral" })).toBe(false);
    expect(isLockOutcome(null)).toBe(false);
  });
});

describe("alwaysPausesTimers", () => {
  const url = { type: "url", op: "includes", value: "youtube.com" } as const;
  const rule = (fields: Partial<TabRule>): TabRule => ({
    id: "a",
    match: "every",
    when: [],
    then: { action: "pauseTimers" },
    ...fields,
  });

  test("is true for a rule without conditions, which matches every tab", () => {
    expect(alwaysPausesTimers(rule({}))).toBe(true);
  });

  test("is true when any active tab matches, since every window has one", () => {
    expect(alwaysPausesTimers(rule({ when: [{ type: "active" }] }))).toBe(true);
    expect(alwaysPausesTimers(rule({ match: "some", when: [url, { type: "active" }] }))).toBe(true);
  });

  test("is false when the active tab must also match another condition", () => {
    expect(alwaysPausesTimers(rule({ when: [url, { type: "active" }] }))).toBe(false);
    expect(alwaysPausesTimers(rule({ when: [url] }))).toBe(false);
  });

  test("is false for rules that do not pause timers", () => {
    expect(alwaysPausesTimers(rule({ then: { action: "lock" }, when: [{ type: "active" }] }))).toBe(
      false,
    );
  });
});

describe("isTabRulesConfig", () => {
  const config = (rule: Record<string, unknown>) => ({
    version: 1,
    rules: [{ id: "a", match: "every", when: [], then: { action: "lock" }, ...rule }],
  });

  test("accepts the default rules and rules built from legacy settings", () => {
    expect(isTabRulesConfig(buildTabRulesFromLegacySettings(LEGACY_DEFAULTS))).toBe(true);
    expect(isTabRulesConfig({ version: 1, rules: [] })).toBe(true);
  });

  test("accepts a stale timeout of 0 seconds, which legacy settings can produce", () => {
    expect(
      isTabRulesConfig(config({ then: { action: "stale", afterSeconds: 0, save: "corral" } })),
    ).toBe(true);
  });

  test("accepts conditions and actions it does not know, as a newer version writes them", () => {
    expect(isTabRulesConfig(config({ when: [{ type: "newer", anything: 1 }] }))).toBe(true);
    expect(isTabRulesConfig(config({ then: { action: "newer" } }))).toBe(true);
  });

  test.each<[string, unknown]>([
    ["a value that is not an object", "rules"],
    ["another rules version", { version: 2, rules: [] }],
    ["rules that are not a list", { version: 1, rules: {} }],
    ["a rule without an ID", config({ id: undefined })],
    ["an unknown way to combine conditions", config({ match: "none" })],
    ["conditions that are not a list", config({ when: { type: "pinned" } })],
    ["a condition without a type", config({ when: [{ op: "includes", value: "a" }] })],
    ["a known condition missing its text", config({ when: [{ type: "url", op: "includes" }] })],
    ["a known condition with another operator", config({ when: [{ type: "groupId", op: "any" }] })],
    ["an outcome without an action", config({ then: {} })],
    [
      "a stale outcome with a negative timeout",
      config({ then: { action: "stale", afterSeconds: -5, save: "corral" } }),
    ],
    [
      "a stale outcome that saves somewhere unknown",
      config({ then: { action: "stale", afterSeconds: 60, save: "elsewhere" } }),
    ],
  ])("rejects %s", (_label, value) => {
    expect(isTabRulesConfig(value)).toBe(false);
  });
});
