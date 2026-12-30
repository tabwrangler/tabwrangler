import { ALWAYS_ACTIVE_HOURS, type ActiveHours, isActiveHours } from "./activeHours";
import { AVERAGE_TAB_BYTES_SIZE, TabLockStatus, getTabLockStatus } from "./tabUtil";
import {
  DEFAULT_STALE_AFTER_SECONDS,
  LEGACY_RULE_SETTINGS,
  type LegacyRuleSettings,
  TAB_RULES_VERSION,
  type TabRulesConfig,
  buildTabRulesFromLegacySettings,
  getStaleAfterMs,
  getTabOutcome,
  isTabRulesConfig,
  withElseRule,
} from "./tabRules";
import { isEqual, union, without } from "lodash-es";
import Menus from "./menus";
import { withStorageLock } from "./storageLock";

export type LockTabSortOrderOption =
  | "alpha"
  | "chrono"
  | "reverseAlpha"
  | "reverseChrono"
  | "reverseTabOrder"
  | "tabOrder";
export type LastTabBehaviorOption = "closeWindow" | "newTab";
export type MinTabsStrategyOption = "allWindows" | "givenWindow";
export type SettingsSchemaWrangleOption = "exactURLMatch" | "hostnameAndTitleMatch" | "withDupes";

export interface SettingsSchema {
  activeHours: ActiveHours;
  corralTabSortOrder: string | null;
  createContextMenu: boolean;
  debounceOnActivatedSeconds: number;
  filterAudio: boolean;
  filterGroupedTabs: boolean;
  lastTabBehavior: LastTabBehaviorOption;
  lockedIds: number[];
  lockedWindowIds: number[];
  lockTabSortOrder: LockTabSortOrderOption | null;
  maxTabs: number;
  minTabs: number;
  minTabsStrategy: MinTabsStrategyOption;
  minutesInactive: number;
  pauseWhenIdle: boolean;
  pauseWhenInBackground: boolean;
  purgeClosedTabs: boolean;
  secondsInactive: number;
  showBadgeCount: boolean;
  tabRules: TabRulesConfig;
  whitelist: string[];
  wrangleOption: SettingsSchemaWrangleOption;
}

const defaultLockedIds: Array<number> = [];
const defaultLockedWindowIds: Array<number> = [];

export const SETTINGS_DEFAULTS: SettingsSchema = {
  // Hours of each day Tab Wrangler runs. Outside them it is paused.
  activeHours: ALWAYS_ACTIVE_HOURS,

  // Saved sort order for list of closed tabs. When null, default sort is used (resverse chrono.)
  corralTabSortOrder: null,

  // Create a context menu for accessing Tab Wrangler functionality on click
  createContextMenu: true,

  // How long a tab must stay active before its timer resets, or 0 to reset it immediately
  debounceOnActivatedSeconds: 1,

  // Superseded by `tabRules`; read only to migrate.
  filterAudio: true,

  // Superseded by `tabRules`; read only to migrate.
  filterGroupedTabs: false,

  // What Tab Wrangler does when it would close all tabs of a window:
  // * "closeWindow" (default) - close them all, and the window closes
  // * "newTab" - keep one tab and go to the New Tab page in it
  lastTabBehavior: "closeWindow",

  // An array of tabids which have been explicitly locked by the user.
  lockedIds: defaultLockedIds,

  // An array of windowids that have been explicitly locked by the user.
  lockedWindowIds: defaultLockedWindowIds,

  // Saved sort order for list of open tabs. When null, default sort is used (tab order)
  lockTabSortOrder: null,

  // Max number of tabs stored before the list starts getting truncated.
  maxTabs: 1000,

  // Stop acting if there are only minTabs tabs open.
  minTabs: 20,

  // Strategy for counting minTabs
  // * "allWindows" - sum tabs across all open browser windows
  // * "givenWindow" (default) - count tabs within any given window
  minTabsStrategy: "givenWindow",

  // Superseded by `tabRules`; read only to migrate.
  minutesInactive: 60,

  // Stop tab timers from counting down while the computer is idle or locked. Requires the "idle"
  // permission.
  pauseWhenIdle: false,

  // Stop tab timers from counting down while another application is in front of the browser.
  pauseWhenInBackground: false,

  // Save closed tabs in between browser sessions.
  purgeClosedTabs: false,

  // Superseded by `tabRules`; read only to migrate.
  secondsInactive: 0,

  // When true, shows the number of closed tabs in the list as a badge on the browser icon.
  showBadgeCount: false,

  // Rules deciding which tabs are locked and when the rest become stale. Equivalent to the defaults
  // of the legacy settings they replace.
  tabRules: {
    version: TAB_RULES_VERSION,
    rules: [
      {
        id: "pinned",
        match: "every",
        when: [{ type: "pinned" }],
        then: { action: "lock" },
      },
      {
        id: "audible",
        match: "every",
        when: [{ type: "audible" }],
        then: { action: "lock" },
      },
      {
        id: "about",
        match: "every",
        when: [{ type: "url", op: "includes", value: "about:" }],
        then: { action: "lock" },
      },
      {
        id: "chrome",
        match: "every",
        when: [{ type: "url", op: "includes", value: "chrome://" }],
        then: { action: "lock" },
      },
      {
        id: "else",
        match: "every",
        when: [],
        then: { action: "stale", afterSeconds: DEFAULT_STALE_AFTER_SECONDS, save: "corral" },
      },
    ],
  },

  // Superseded by `tabRules`; read only to migrate.
  whitelist: ["about:", "chrome://"],

  // Allow duplicate entries in the closed/wrangled tabs list
  wrangleOption: "withDupes",
};

const LOCK_TAB_SORT_ORDERS: readonly unknown[] = [
  "alpha",
  "chrono",
  "reverseAlpha",
  "reverseChrono",
  "reverseTabOrder",
  "tabOrder",
] satisfies LockTabSortOrderOption[];
const LAST_TAB_BEHAVIORS: readonly unknown[] = [
  "closeWindow",
  "newTab",
] satisfies LastTabBehaviorOption[];
const MIN_TABS_STRATEGIES: readonly unknown[] = [
  "allWindows",
  "givenWindow",
] satisfies MinTabsStrategyOption[];
const WRANGLE_OPTIONS: readonly unknown[] = [
  "exactURLMatch",
  "hostnameAndTitleMatch",
  "withDupes",
] satisfies SettingsSchemaWrangleOption[];

function isBoolean(value: unknown): boolean {
  return typeof value === "boolean";
}

function isCount(value: unknown, min: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= min;
}

/**
 * How each setting is checked when it comes from outside the extension, like an imported file, or
 * `null` for a setting that is not exported or imported:
 *
 * - `lockedIds` and `lockedWindowIds` are tab and window IDs, which belong to one browser session.
 * - `filterAudio`, `filterGroupedTabs`, `minutesInactive`, `secondsInactive` and `whitelist` are
 *   superseded by `tabRules`, which is exported as the rules in effect.
 *
 * Every setting is listed, so a new one cannot be added without deciding which it is.
 */
const PORTABLE_SETTING_CHECKS: {
  [K in keyof SettingsSchema]: ((value: unknown) => boolean) | null;
} = {
  activeHours: isActiveHours,
  corralTabSortOrder: (value) => value === null || typeof value === "string",
  createContextMenu: isBoolean,
  debounceOnActivatedSeconds: (value) => isCount(value, 0),
  filterAudio: null,
  filterGroupedTabs: null,
  lastTabBehavior: (value) => LAST_TAB_BEHAVIORS.includes(value),
  lockedIds: null,
  lockedWindowIds: null,
  lockTabSortOrder: (value) => value === null || LOCK_TAB_SORT_ORDERS.includes(value),
  maxTabs: (value) => isCount(value, 1),
  minTabs: (value) => isCount(value, 0),
  minTabsStrategy: (value) => MIN_TABS_STRATEGIES.includes(value),
  minutesInactive: null,
  pauseWhenIdle: isBoolean,
  pauseWhenInBackground: isBoolean,
  purgeClosedTabs: isBoolean,
  secondsInactive: null,
  showBadgeCount: isBoolean,
  tabRules: isTabRulesConfig,
  whitelist: null,
  wrangleOption: (value) => WRANGLE_OPTIONS.includes(value),
};

// The settings that are exported and imported.
export const PORTABLE_SETTING_KEYS = (
  Object.keys(PORTABLE_SETTING_CHECKS) as (keyof SettingsSchema)[]
).filter((key) => PORTABLE_SETTING_CHECKS[key] != null);

/**
 * Returns a setting from outside the extension as the value to store, or `undefined` when this
 * version cannot use it: a setting it does not have, one that is not portable, or a value it does
 * not recognize, like an option added by a newer version.
 */
export function parsePortableSetting(key: string, value: unknown): unknown {
  if (!Object.prototype.hasOwnProperty.call(PORTABLE_SETTING_CHECKS, key)) return undefined;
  const isValid = PORTABLE_SETTING_CHECKS[key as keyof SettingsSchema];
  if (isValid == null) return undefined;

  // The options page saves number inputs as the strings they hold, so a stored count can be "20".
  const parsed =
    (key === "maxTabs" || key === "minTabs") && typeof value === "string" && value.trim() !== ""
      ? Number(value)
      : value;
  return isValid(parsed) ? parsed : undefined;
}

/**
 * Tab Rules equivalent to the legacy settings stored in sync storage, or null when none are stored
 * and the default rules apply. Legacy settings that were never changed use their defaults.
 */
export function buildTabRulesFromStoredLegacySettings(
  stored: Partial<LegacyRuleSettings>,
): TabRulesConfig | null {
  if (LEGACY_RULE_SETTINGS.every((key) => stored[key] == null)) return null;
  return buildTabRulesFromLegacySettings({
    filterAudio: stored.filterAudio ?? SETTINGS_DEFAULTS.filterAudio,
    filterGroupedTabs: stored.filterGroupedTabs ?? SETTINGS_DEFAULTS.filterGroupedTabs,
    minutesInactive: stored.minutesInactive ?? SETTINGS_DEFAULTS.minutesInactive,
    secondsInactive: stored.secondsInactive ?? SETTINGS_DEFAULTS.secondsInactive,
    whitelist: stored.whitelist ?? SETTINGS_DEFAULTS.whitelist,
  });
}

const LEGACY_RULE_SETTINGS_SET = new Set<string>(LEGACY_RULE_SETTINGS);

function validIds(ids: (number | undefined)[]): number[] {
  return ids.filter((id): id is number => id != null && id > 0);
}

// This is a SINGLETON! It is imported both by backgrounnd.ts and by popup.tsx and used in both
// environments.
const Settings = {
  // Keys changed while loading, which the load must not overwrite with its older snapshot. Only set
  // while loading.
  _initChangedKeys: null as Set<string> | null,
  _initPromise: undefined as Promise<void> | undefined,
  _listeners: {} as { [K in keyof SettingsSchema]?: Set<() => void> },
  // Values in sync storage without defaults, which decide where Tab Rules come from.
  _stored: {} as Partial<SettingsSchema>,
  cache: { ...SETTINGS_DEFAULTS } as SettingsSchema,

  // Loads all settings from sync storage into the cache. Later changes, including those made in
  // another extension page, arrive through `_onStorageChanged`.
  init(): Promise<void> {
    if (this._initPromise != null) return this._initPromise;

    const initChangedKeys = new Set<string>();
    this._initChangedKeys = initChangedKeys;
    this._initPromise = (async () => {
      const items = await chrome.storage.sync.get<Partial<SettingsSchema>>(
        Object.keys(SETTINGS_DEFAULTS) as (keyof SettingsSchema)[],
      );

      for (const [key, value] of Object.entries(items)) {
        if (initChangedKeys.has(key)) continue;
        Object.assign(this._stored, { [key]: value });
        if (key !== "tabRules") Object.assign(this.cache, { [key]: value });
      }

      if (!initChangedKeys.has("tabRules")) this.cache.tabRules = this._loadTabRules();

      this._initChangedKeys = null;
    })();

    return this._initPromise;
  },

  _onStorageChanged(changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) {
    if (areaName !== "sync") return;
    const keys = Object.keys(changes).filter(
      (key): key is keyof SettingsSchema => key in SETTINGS_DEFAULTS,
    );

    // `newValue` is undefined when the key was removed from storage.
    for (const key of keys) {
      this._initChangedKeys?.add(key);
      const { newValue } = changes[key];
      if (newValue == null) delete this._stored[key];
      else Object.assign(this._stored, { [key]: newValue });
      if (key !== "tabRules")
        Object.assign(this.cache, { [key]: newValue ?? SETTINGS_DEFAULTS[key] });
    }

    // Until Tab Rules are first saved, they follow the legacy settings.
    if (
      keys.some(
        (key) =>
          key === "tabRules" ||
          (this._stored.tabRules == null && LEGACY_RULE_SETTINGS_SET.has(key)),
      )
    ) {
      this.cache.tabRules = this._loadTabRules();
      if (!keys.includes("tabRules")) keys.push("tabRules");
    }

    keys.forEach((key) => this._listeners[key]?.forEach((l) => l()));
  },

  _loadTabRules(): TabRulesConfig {
    const stored = this._stored.tabRules;
    return stored == null ? this.getLegacyTabRules() : withElseRule(stored);
  },

  // The Tab Rules in effect until they are first saved, by `migrateSync` or by the user.
  getLegacyTabRules(): TabRulesConfig {
    return buildTabRulesFromStoredLegacySettings(this._stored) ?? SETTINGS_DEFAULTS.tabRules;
  },

  cleanupLockedIds(tabs: chrome.tabs.Tab[]): Promise<void> {
    // Remove any tab IDs from the `lockedIds` list that no longer exist so the collection does not
    // grow unbounded. This also ensures tab IDs that are reused are not inadvertently locked.
    const currTabIds = new Set(tabs.map((tab) => tab.id));
    return this._updateIds("lockedIds", (lockedIds) =>
      lockedIds.filter((lockedId) => {
        const lockedIdExists = currTabIds.has(lockedId);
        if (!lockedIdExists)
          console.debug(
            `Locked tab ID ${lockedId} no longer exists; removing from 'lockedIds' list`,
          );
        return lockedIdExists;
      }),
    );
  },

  get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K] {
    return this.cache[key];
  },

  getTabLockStatus(tab: chrome.tabs.Tab): TabLockStatus {
    // Intentionally excludes `lockedWindowIds` so the UI checkbox reflects individual tab lock
    // state only. Window lock state is passed separately as a prop in the UI.
    return getTabLockStatus(tab, {
      lockedIds: this.get("lockedIds"),
      lockedWindowIds: [],
      tabRules: this.get("tabRules"),
    });
  },

  isTabLocked(tab: chrome.tabs.Tab): boolean {
    return this.getTabLockStatus(tab).locked;
  },

  isTabManuallyLockable(tab: chrome.tabs.Tab): boolean {
    const status = this.getTabLockStatus(tab);
    return !status.locked || status.reason === "manual";
  },

  lockTab(tab: chrome.tabs.Tab): Promise<void> {
    return this.lockTabs([tab]);
  },

  lockTabs(tabs: chrome.tabs.Tab[]): Promise<void> {
    return this._updateIds("lockedIds", (ids) => union(ids, validIds(tabs.map((tab) => tab.id))));
  },

  lockWindows(windowIds: number[]): Promise<void> {
    return this._updateIds("lockedWindowIds", (ids) => union(ids, validIds(windowIds)));
  },

  lockWindow(windowId: number): Promise<void> {
    return this.lockWindows([windowId]);
  },

  toggleWindow(windowId: number): Promise<void> {
    return this._updateIds("lockedWindowIds", (ids) =>
      ids.includes(windowId) ? without(ids, windowId) : union(ids, validIds([windowId])),
    );
  },

  unlockWindow(windowId: number): Promise<void> {
    return this._updateIds("lockedWindowIds", (ids) => without(ids, windowId));
  },

  // Magic setter functions keyed by setting name. When `set` is called for one of these keys,
  // the setter is invoked instead of writing directly to storage.
  _setters: {
    createContextMenu(nextCreateContextMenu: boolean): Promise<void> {
      if (nextCreateContextMenu) Menus.create();
      else Menus.destroy();
      return Settings.setValue("createContextMenu", nextCreateContextMenu);
    },

    debounceOnActivatedSeconds(seconds: number): Promise<void> {
      if (!isCount(seconds, 0)) {
        throw Error(
          chrome.i18n.getMessage("settings_setdebounceOnActivatedSeconds_error") ||
            "Error: settings.setdebounceOnActivatedSeconds",
        );
      }
      return Settings.setValue("debounceOnActivatedSeconds", seconds);
    },

    maxTabs(maxTabs: number): Promise<void> {
      const storageQuota = Settings._getStorageQuota();
      const tabsUpperBound = Math.floor(storageQuota / AVERAGE_TAB_BYTES_SIZE);

      if (!isCount(maxTabs, 1)) {
        throw Error(
          chrome.i18n.getMessage("settings_setmaxTabs_error_invalid") ||
            "Error: settings.setmaxTabs",
        );
      } else if (maxTabs > tabsUpperBound) {
        throw Error(
          chrome.i18n.getMessage("settings_setmaxTabs_error_too_big", [
            tabsUpperBound.toString(),
            storageQuota.toString(),
          ]) || "Error: settings.setmaxTabs",
        );
      }
      return Settings.setValue("maxTabs", maxTabs);
    },

    minTabs(minTabs: number): Promise<void> {
      if (!isCount(minTabs, 0)) {
        throw Error(
          chrome.i18n.getMessage("settings_setminTabs_error") || "Error: settings.setminTabs",
        );
      }
      return Settings.setValue("minTabs", minTabs);
    },
  } as Partial<{ [K in keyof SettingsSchema]: (value: SettingsSchema[K]) => Promise<void> }>,

  set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): Promise<void> {
    const setter = this._setters[key];
    if (setter != null) {
      return setter(value);
    } else {
      return Settings.setValue(key, value);
    }
  },

  _getStorageQuota(): number {
    const quota: number | undefined = chrome.storage.local.QUOTA_BYTES;
    if (quota === undefined) {
      // Firefox doesn't implement QUOTA_BYTES
      // According to https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/local
      // it'll use the "same storage limits as applied to IndexedDB databases"
      // According to https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria#how_much_data_can_be_stored
      // that should be "10% of the total disk size where the profile of the user is store"
      // But to be conservative, and since that's the documented limit for window.localStorage, we're going to limit it to 5MiB
      return 5 * 1024 * 1024;
    } else {
      return quota;
    }
  },

  subscribe<K extends keyof SettingsSchema>(key: K, listener: () => void): () => void {
    let set = this._listeners[key];
    if (set == null) {
      set = new Set();
      this._listeners[key] = set;
    }
    set.add(listener);
    return () => this._listeners[key]?.delete(listener);
  },

  setValue<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): Promise<void> {
    this._initChangedKeys?.add(key);
    this._stored[key] = value;
    this.cache[key] =
      key === "tabRules" ? (withElseRule(value as TabRulesConfig) as typeof value) : value;
    this._listeners[key]?.forEach((l) => l());
    return chrome.storage.sync.set({ [key]: value });
  },

  /**
   * Returns the number of milliseconds a tab may stay inactive before it is stale. Without a tab,
   * returns the longest such duration of any rule.
   */
  stayOpen(tab?: chrome.tabs.Tab): number {
    return getStaleAfterMs(this.get("tabRules"), tab);
  },

  toggleTabs(tabs: chrome.tabs.Tab[]): Promise<void> {
    return this._updateIds("lockedIds", (ids) => {
      const nextIds = new Set(ids);
      const tabRules = this.get("tabRules");
      for (const tab of tabs) {
        if (tab.id == null || tab.id <= 0) continue;
        if (nextIds.has(tab.id)) nextIds.delete(tab.id);
        else if (getTabOutcome(tab, tabRules)?.action !== "lock") nextIds.add(tab.id);
      }
      return [...nextIds];
    });
  },

  // Keeps a locked tab locked when the browser gives it a new ID.
  replaceTabId(removedTabId: number, addedTabId: number): Promise<void> {
    return this._updateIds("lockedIds", (ids) =>
      ids.map((id) => (id === removedTabId ? addedTabId : id)),
    );
  },

  unlockTab(tabId: number): Promise<void> {
    return this.unlockTabs([tabId]);
  },

  unlockTabs(tabIds: number[]): Promise<void> {
    return this._updateIds("lockedIds", (ids) => without(ids, ...tabIds));
  },

  // Reads the IDs from storage, not `cache`, because another page may have just changed them. Writes
  // only when they change because browsers limit how often sync storage can be written.
  _updateIds(
    key: "lockedIds" | "lockedWindowIds",
    update: (ids: number[]) => number[],
  ): Promise<void> {
    return withStorageLock(key, async () => {
      const { [key]: ids } = await chrome.storage.sync.get<
        Pick<SettingsSchema, "lockedIds" | "lockedWindowIds">
      >({ lockedIds: [], lockedWindowIds: [] });
      const nextIds = update(ids);
      if (!isEqual(ids, nextIds)) await this.set(key, nextIds);
    });
  },
};

// Register when the module loads so a service worker adds it synchronously as required by
// Chrome's [service worker documentation][0].
// [0]: https://developer.chrome.com/docs/extensions/get-started/tutorial/service-worker-events
chrome.storage.onChanged.addListener((changes, areaName) => {
  Settings._onStorageChanged(changes, areaName);
});

export default Settings;
