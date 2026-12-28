import { StorageLocalPersistState, getStorageLocalPersist } from "./queries";
import {
  type TabRule,
  type TabRulesConfig,
  findMatchingRule,
  getStaleAfterMs,
  shouldSaveToCorral,
} from "./tabRules";
import { TabTimes, WrangleNowResult } from "./types";
import { countBy, sortBy } from "lodash-es";
import {
  incrementTotalTabsRemoved,
  removeTabTime,
  setTabTime,
  setTabTimes,
} from "./actions/localStorageActions";
import settings, {
  type LastTabBehaviorOption,
  SettingsSchema,
  SettingsSchemaWrangleOption,
} from "./settings";
import newTabPages from "./newTabPages";
import { withStorageLock } from "./storageLock";

export const AVERAGE_TAB_BYTES_SIZE = 600;

export function findPositionByURL(savedTabs: chrome.tabs.Tab[], url: string | null = ""): number {
  return savedTabs.findIndex((item: chrome.tabs.Tab) => item.url === url && url != null);
}

export function findPositionByHostnameAndTitle(
  savedTabs: chrome.tabs.Tab[],
  url = "",
  title = "",
): number {
  const hostB = new URL(url).hostname;
  return savedTabs.findIndex((tab: chrome.tabs.Tab) => {
    const hostA = new URL(tab.url || "").hostname;
    return hostA === hostB && tab.title === title;
  });
}

export function getURLPositionFilterByWrangleOption(
  savedTabs: chrome.tabs.Tab[],
  option: SettingsSchemaWrangleOption,
): (tab: chrome.tabs.Tab) => number {
  if (option === "hostnameAndTitleMatch") {
    return (tab: chrome.tabs.Tab): number =>
      findPositionByHostnameAndTitle(savedTabs, tab.url, tab.title);
  } else if (option === "exactURLMatch") {
    return (tab: chrome.tabs.Tab): number => findPositionByURL(savedTabs, tab.url);
  }

  // `'withDupes'` && default
  return () => -1;
}

// Note: Mutates `storageLocalPersist`! Returns the tabs saved to the corral.
function wrangleTabs(
  storageLocalPersist: StorageLocalPersistState,
  tabs: Array<chrome.tabs.Tab>,
  tabRules?: TabRulesConfig,
): chrome.tabs.Tab[] {
  // No tabs, nothing to do
  if (tabs.length === 0) return [];

  const maxTabs = settings.get("maxTabs");
  const wrangleOption = settings.get("wrangleOption");
  const findURLPositionByWrangleOption = getURLPositionFilterByWrangleOption(
    storageLocalPersist.savedTabs,
    wrangleOption,
  );

  const savedTabs: chrome.tabs.Tab[] = [];
  const tabIdsToRemove: Array<number> = [];
  for (let i = 0; i < tabs.length; i++) {
    // Set on every tab, saved or not, so undoing a wrangle can match it to its browser session.
    // @ts-expect-error `closedAt` is a TW expando property on tabs
    tabs[i].closedAt = Date.now();

    if (tabRules == null || shouldSaveToCorral(tabs[i], tabRules)) {
      const existingTabPosition = findURLPositionByWrangleOption(tabs[i]);
      if (existingTabPosition > -1) {
        storageLocalPersist.savedTabs.splice(existingTabPosition, 1);
      }

      storageLocalPersist.savedTabs.unshift(tabs[i]);
      savedTabs.push(tabs[i]);
    }
    storageLocalPersist.totalTabsWrangled += 1;

    const tabId = tabs[i].id;
    if (tabId != null) {
      tabIdsToRemove.push(tabId);
    }
  }

  // Intentionally not awaiting tab removal! If removal needs to be awaited then this func must be
  // rewritten to get store values before/after async ops.
  if (tabIdsToRemove.length > 0) {
    tabIdsToRemove.forEach((id) => closingStartedAt.set(id, Date.now()));
    if (settings.get("lastTabBehavior") === "newTab")
      lastWindowCheck = removeTabsKeepingWindows(tabs, lastWindowCheck);
    else removeTabs(tabIdsToRemove);
  }

  // Trim saved tabs to the max allocated by the setting. Browser extension storage is limited and
  // thus cannot allow saved tabs to grow indefinitely.
  if (storageLocalPersist.savedTabs.length - maxTabs > 0) {
    const tabsToTrim = storageLocalPersist.savedTabs.splice(maxTabs);
    console.log("Exceeded maxTabs (%d), trimming older tabs:", maxTabs);
    console.log(tabsToTrim.map((t) => t.url));
    storageLocalPersist.savedTabs = storageLocalPersist.savedTabs.splice(0, maxTabs);
  }

  return savedTabs;
}

function removeTabs(tabIds: number[]) {
  // Close 1 tab at a time because if an invalid/unclosable tabId is passed in array func signature
  // then the *whole call* fails and closes nothing. Close all tabs possible.
  // @see https://github.com/tabwrangler/tabwrangler/issues/597
  tabIds.forEach(async (tabId) => {
    const startedAt = closingStartedAt.get(tabId);
    try {
      await chrome.tabs.remove(tabId);
    } catch (error) {
      console.error("[removeTabs]", error);
    } finally {
      if (closingStartedAt.get(tabId) === startedAt) closingStartedAt.delete(tabId);
    }
  });
}

// Tabs stay open, and `tabs.remove` stays pending, while a page asks the user whether to leave it. So
// batches don't wait for removals, they only check windows one at a time and ignore closing tabs.
// This state is per script context, so always wrangle from the background.
const closingStartedAt = new Map<number, number>();
// Nothing reports that the user chose to stay on the page, so assume it of tabs still open by then.
const CLOSING_TIMEOUT_MS = 60_000;
let lastWindowCheck: Promise<void> = Promise.resolve();

function isTabClosing(tab: chrome.tabs.Tab): boolean {
  const startedAt = tab.id == null ? undefined : closingStartedAt.get(tab.id);
  return startedAt != null && Date.now() - startedAt < CLOSING_TIMEOUT_MS;
}

/**
 * Removes the tabs. Before that, opens the New Tab page in each normal window that would lose all
 * of its tabs, so the window stays open.
 */
async function removeTabsKeepingWindows(
  tabs: chrome.tabs.Tab[],
  previousWindowCheck: Promise<void>,
): Promise<void> {
  await previousWindowCheck;
  const tabIds = tabs.flatMap((tab) => (tab.id == null ? [] : [tab.id]));
  const windowIds = new Set(tabs.map((tab) => tab.windowId));
  await Promise.all(
    Array.from(windowIds, async (windowId) => {
      try {
        const windowTabs = await chrome.tabs.query({ windowId, windowType: "normal" });
        if (windowTabs.length > 0 && windowTabs.every(isTabClosing)) {
          // Chrome focuses the window if the new tab is active. Closing the other tabs activates it.
          const newTab = await chrome.tabs.create({ active: false, windowId });
          if (newTab.id != null) await newTabPages.add(newTab.id);
        }
      } catch (error) {
        console.error("[removeTabsKeepingWindows]", error);
      }
    }),
  );
  removeTabs(tabIds);
}

// Both automatic checks and Wrangle Now select candidates before acquiring the Corral lock.
// Skip pending removals and recheck IDs that may already have closed while waiting. Only
// report this batch's tabs to Undo, including those intentionally omitted from the Corral.
export function wrangleCandidates(
  candidates: chrome.tabs.Tab[],
  tabRules: TabRulesConfig,
): Promise<WrangleNowResult> {
  if (!candidates.length) return Promise.resolve({ savedTabs: [], tabs: [] });
  return withStorageLock("persist:localStorage", async () => {
    const available = candidates.filter((tab) => !isTabClosing(tab));
    const openIds = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    const tabs = available.filter((tab) => tab.id != null && openIds.has(tab.id));
    const savedTabs = await persistWrangle(tabs, tabRules);
    return { savedTabs, tabs };
  });
}

// Explicit tab commands share the same lock, but can retry a cancelled close immediately.
export function wrangleTabsAndPersist(tabs: chrome.tabs.Tab[]): Promise<chrome.tabs.Tab[]> {
  return withStorageLock("persist:localStorage", () => persistWrangle(tabs));
}

async function persistWrangle(
  tabs: chrome.tabs.Tab[],
  tabRules?: TabRulesConfig,
): Promise<chrome.tabs.Tab[]> {
  if (tabs.length === 0) return [];

  const storageLocalPersist = await getStorageLocalPersist();
  const savedTabs = wrangleTabs(storageLocalPersist, tabs, tabRules);
  await chrome.storage.local.set({
    "persist:localStorage": storageLocalPersist,
  });
  return savedTabs;
}

/**
 * Restarts the timer of each tab whose stale timeout got shorter than the time it has already been
 * inactive, so a Tab Rules change doesn't close it right away. Other tabs keep their progress.
 */
export async function resetTabTimesPastTimeout(prev: TabRulesConfig, next: TabRulesConfig) {
  const [tabs, { tabTimes }] = await Promise.all([
    chrome.tabs.query({}),
    chrome.storage.local.get<{ tabTimes: TabTimes }>({ tabTimes: {} }),
  ]);
  const now = Date.now();
  const tabIds = tabs.flatMap((tab) => {
    const tabTime = tabTimes[String(tab.id)];
    const staleAfterMs = getStaleAfterMs(next, tab);
    return tabTime != null &&
      now - tabTime > staleAfterMs &&
      staleAfterMs < getStaleAfterMs(prev, tab)
      ? [String(tab.id)]
      : [];
  });
  if (tabIds.length > 0) await setTabTimes(tabIds, now);
}

export function onNewTab(tab: chrome.tabs.Tab) {
  console.debug("[onNewTab] updating new tab", tab);
  // Track new tab's time to close.
  if (tab.id != null) updateLastAccessed(tab.id);
}

export async function removeTab(tabId: number) {
  await incrementTotalTabsRemoved();
  settings.unlockTab(tabId);
  await removeTabTime(String(tabId));
}

export async function updateClosedCount(
  showBadgeCount: boolean = settings.get("showBadgeCount"),
): Promise<void> {
  let text;
  if (showBadgeCount) {
    const localStorage = await getStorageLocalPersist();
    const savedTabsLength = localStorage.savedTabs.length;
    text = savedTabsLength === 0 ? "" : savedTabsLength.toString();
  } else {
    text = "";
  }
  chrome.action.setBadgeText({ text });
}

export async function updateLastAccessed(tabOrTabId: chrome.tabs.Tab | number): Promise<void> {
  let tabId;
  if (typeof tabOrTabId !== "number" && typeof tabOrTabId.id !== "number") {
    console.log("Error: `tabOrTabId.id` is not an number", tabOrTabId.id);
    return;
  } else if (typeof tabOrTabId === "number") {
    tabId = tabOrTabId;
    await setTabTime(String(tabId), Date.now());
  } else {
    tabId = tabOrTabId.id;
    await setTabTime(String(tabId), tabOrTabId?.lastAccessed ?? new Date().getTime());
  }
}

export type TabLockStatus =
  | { locked: false }
  | { locked: true; reason: "manual" }
  | { locked: true; reason: "rule"; rule: TabRule }
  | { locked: true; reason: "window" };

export function getTabLockStatus(
  tab: chrome.tabs.Tab,
  { lockedIds, lockedWindowIds, tabRules }: LockSettings,
): TabLockStatus {
  const rule = findMatchingRule(tab, tabRules);
  if (rule?.then.action === "lock") return { locked: true, reason: "rule", rule };
  if (tab.id != null && lockedIds.indexOf(tab.id) !== -1) return { locked: true, reason: "manual" };
  if (lockedWindowIds.indexOf(tab.windowId) !== -1) return { locked: true, reason: "window" };

  return { locked: false };
}

export function isTabLocked(tab: chrome.tabs.Tab, options: LockSettings): boolean {
  return getTabLockStatus(tab, options).locked;
}

export function makeTabPersistKey(tab: chrome.tabs.Tab): string | undefined {
  return tab.index == null ? tab.url : `${tab.index}::${tab.url}`;
}

export function makeWindowPersistKey(tabs: chrome.tabs.Tab[]): string | undefined {
  const keys = tabs
    .map(makeTabPersistKey)
    .filter((k): k is string => k != null)
    .sort();
  return keys.length > 0 ? keys.join("|") : undefined;
}

/** The tab selected in the last focused window and when it was first seen selected there. */
export type SelectedTab = { id: number; since: number };

/**
 * Returns the ID of the active tab in the last focused window, or `undefined` if that window is
 * not accessible (e.g. a private window).
 */
export function findSelectedTabId(
  windows: chrome.windows.Window[],
  lastFocusedWindowId: number | undefined,
): number | undefined {
  return windows.find((win) => win.id === lastFocusedWindowId)?.tabs?.find((tab) => tab.active)?.id;
}

/**
 * Returns the selected tab to remember: unchanged while `tabId` stays selected, so `since` keeps
 * the time it was first seen, and started over at `nowMs` once another tab is selected.
 */
export function trackSelectedTab(
  selectedTab: SelectedTab | undefined,
  tabId: number | undefined,
  nowMs: number,
): SelectedTab | undefined {
  if (tabId == null) return undefined;
  return selectedTab?.id === tabId ? selectedTab : { id: tabId, since: nowMs };
}

/** Whether a tab has stayed selected long enough for its timer to reset. */
export function hasBeenSelectedFor(
  selectedTab: SelectedTab,
  delayMs: number,
  nowMs: number,
): boolean {
  return nowMs - selectedTab.since >= delayMs;
}

/**
 * Returns the ID of the tab whose timer should be frozen: the active tab in the last focused
 * window. If that window is not accessible (e.g. a private window), falls back to the tab with the
 * most time remaining.
 */
export function findTabToFreeze(
  windows: chrome.windows.Window[],
  lastFocusedWindowId: number | undefined,
  tabTimes: TabTimes,
): number | undefined {
  const activeTabId = findSelectedTabId(windows, lastFocusedWindowId);
  if (activeTabId != null) return activeTabId;

  let newestTabId: number | undefined;
  let newestTime = -Infinity;
  for (const win of windows) {
    for (const tab of win.tabs ?? []) {
      if (tab.id == null) continue;
      const time = tabTimes[tab.id];
      if (time != null && time > newestTime) {
        newestTime = time;
        newestTabId = tab.id;
      }
    }
  }
  return newestTabId;
}

type LockSettings = Pick<SettingsSchema, "lockedIds" | "lockedWindowIds" | "tabRules">;

export type WrangleNowSettings = LockSettings &
  Pick<SettingsSchema, "lastTabBehavior" | "minTabs" | "minTabsStrategy">;

/**
 * Returns the tabs that are not locked. With `lastTabBehavior` "newTab", also leaves out the New Tab
 * page when it is the only tab of its window: closing it would only open a new New Tab page.
 */
function filterUnlockedTabs(
  tabs: chrome.tabs.Tab[],
  lockSettings: LockSettings,
  lastTabBehavior: LastTabBehaviorOption,
): chrome.tabs.Tab[] {
  const tabCounts = countBy(tabs, (tab) => tab.windowId);
  return tabs.filter(
    (tab) =>
      !isTabLocked(tab, lockSettings) &&
      !(lastTabBehavior === "newTab" && tabCounts[tab.windowId] === 1 && newTabPages.has(tab)),
  );
}

export function findTabsToCloseCandidates(
  tabTimes: TabTimes,
  tabs: chrome.tabs.Tab[],
): chrome.tabs.Tab[] {
  const now = Date.now();
  const minTabs = settings.get("minTabs");
  const unlockedTabs = filterUnlockedTabs(
    tabs,
    {
      lockedIds: settings.get("lockedIds"),
      lockedWindowIds: settings.get("lockedWindowIds"),
      tabRules: settings.get("tabRules"),
    },
    settings.get("lastTabBehavior"),
  );

  if (unlockedTabs.length - minTabs <= 0) return [];

  const candidates = unlockedTabs.filter((tab) => {
    const tabTime = tab.id == null ? undefined : tabTimes[tab.id];
    return tabTime != null && tabTime < now - settings.stayOpen(tab);
  });
  candidates.sort((a, b) => {
    if (a.lastAccessed == null || b.lastAccessed == null) return 0;
    return a.lastAccessed - b.lastAccessed;
  });

  return candidates.splice(0, unlockedTabs.length - minTabs);
}

/**
 * Tabs "Wrangle Now" would close: ignores time remaining and closes unlocked tabs with the least
 * time remaining until only `minTabs` unlocked tabs are left, respecting `minTabsStrategy`. Tabs
 * that are not closed keep their current time remaining.
 */
export function findTabsToWrangleNow(
  tabTimes: TabTimes,
  tabs: chrome.tabs.Tab[],
  protectedTabId: number | undefined,
  { lastTabBehavior, minTabs, minTabsStrategy, ...lockSettings }: WrangleNowSettings,
): chrome.tabs.Tab[] {
  const now = Date.now();

  // Each tab's rule sets its own timeout, so the time it goes stale orders tabs by time remaining.
  function staleAt(tab: chrome.tabs.Tab): number {
    return (tabTimes[tab.id!] ?? now) + getStaleAfterMs(lockSettings.tabRules, tab);
  }

  function findInGroup(groupTabs: chrome.tabs.Tab[]): chrome.tabs.Tab[] {
    const unlockedTabs = filterUnlockedTabs(groupTabs, lockSettings, lastTabBehavior);
    const excess = unlockedTabs.length - minTabs;
    if (excess <= 0) return [];
    return sortBy(
      unlockedTabs.filter((tab) => tab.id != null && tab.id !== protectedTabId),
      staleAt,
    ).slice(0, excess);
  }

  switch (minTabsStrategy) {
    case "allWindows":
      return findInGroup(tabs);
    case "givenWindow": {
      const tabsByWindowId = new Map<number, chrome.tabs.Tab[]>();
      for (const tab of tabs) {
        const windowTabs = tabsByWindowId.get(tab.windowId) ?? [];
        windowTabs.push(tab);
        tabsByWindowId.set(tab.windowId, windowTabs);
      }
      return Array.from(tabsByWindowId.values()).flatMap(findInGroup);
    }
    default:
      minTabsStrategy satisfies never;
      return [];
  }
}

export function sessionFuzzyMatchesTab(
  session: chrome.sessions.Session,
  tab: chrome.tabs.Tab,
): boolean {
  // Sessions' `lastModified` is only accurate to the second in Chrome whereas `closedAt` is
  // accurate to the millisecond. Convert to ms if needed.
  const lastModifiedMs =
    session.lastModified < 10000000000 ? session.lastModified * 1000 : session.lastModified;

  return (
    session.tab != null &&
    // Tabs with no favIcons have the value `undefined`, but once converted into a session the tab
    // has an empty string (`''`) as its favIcon value. Account for that case for "equality".
    (session.tab.favIconUrl === tab.favIconUrl ||
      (session.tab.favIconUrl === "" && tab.favIconUrl == null)) &&
    session.tab.title === tab.title &&
    session.tab.url === tab.url &&
    // Ensure the browser's last modified time is within 1s of Tab Wrangler's close to as a fuzzy,
    // but likely always correct, match.
    // @ts-expect-error `closedAt` is a TW expando property on tabs
    Math.abs(lastModifiedMs - tab.closedAt) < 1000
  );
}
