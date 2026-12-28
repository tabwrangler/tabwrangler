import { ALWAYS_ACTIVE_HOURS, isWithinActiveHours } from "./js/activeHours";
import {
  ASYNC_LOCK,
  CLOCK_STATE_DEFAULTS,
  type ClockState,
  excludeInactiveHours,
  excludeTimeOutsideActiveHours,
  migrateLocal,
  migrateSync,
  onActiveHoursChanged,
  setIdle,
} from "./js/storage";
import { CHECK_TO_CLOSE_INTERVAL_MS, IDLE_PERMISSIONS } from "./js/constants";
import { RuntimeMessage, UnwrangleTabsResponse } from "./js/messages";
import {
  type SelectedTab,
  findSelectedTabId,
  findTabToFreeze,
  findTabsToCloseCandidates,
  hasBeenSelectedFor,
  isTabLocked,
  makeTabPersistKey,
  makeWindowPersistKey,
  onNewTab,
  removeTab,
  resetTabTimesPastTimeout,
  trackSelectedTab,
  updateClosedCount,
  updateLastAccessed,
  wrangleTabs,
} from "./js/tabUtil";
import { SessionTab, TabTimes } from "./js/types";
import { getStorageLocalPersist, getStorageSyncPersist } from "./js/queries";
import {
  lockUnlockActiveTab,
  lockUnlockCurrentWindow,
  wrangleActiveTab,
  wrangleNow,
  wrangleOtherTabs,
  wrangleTabsToRight,
} from "./js/commands";
import { removeAllSavedTabs, unwrangleTabs } from "./js/actions/localStorageActions";
import Menus from "./js/menus";
import appWindows from "./js/appWindows";
import { getTabOutcome } from "./js/tabRules";
import settings from "./js/settings";
import tabGroupTitles from "./js/tabGroupTitles";

const menus = new Menus();

// Flag to prevent onNewTab from resetting tab times during startup. Chrome fires tabs.onCreated
// for restored tabs on restart, which would reset their countdowns before the startup migration can
// preserve them.
let startupComplete = false;

// Resolves once the browser has finished restoring tabs from the previous session. During
// restoration, Chrome fires tabs.onCreated for each restored tab. We wait up to 5s for the first
// event to arrive; if none arrives, there is nothing to restore. Once restoration starts, we
// debounce: the promise resolves 1s after the last onCreated event. The events only signal timing;
// a tab the user opens in this window looks the same as a restored one, so startup queries tabs
// afterward instead of trusting the events' tabs.
const TABS_RESTORED_FIRST_EVENT_MS = 5_000;
const TABS_RESTORED_DEBOUNCE_MS = 1_000;
let resolveTabsRestored: () => void;
const tabsRestoredPromise = new Promise<void>((resolve) => {
  resolveTabsRestored = resolve;
});

let tabsRestoredTimeout: ReturnType<typeof setTimeout> | null = setTimeout(
  () => resolveTabsRestored(),
  TABS_RESTORED_FIRST_EVENT_MS,
);

const ICON_LOCKED_PATH = "img/icon-locked.png";
const ICON_PATH = "img/icon.png";
const ICON_PAUSED_PATH = "img/icon-paused.png";

let updateIconGeneration = 0;
async function updateIcon(tab?: chrome.tabs.Tab): Promise<void> {
  const generation = ++updateIconGeneration;
  const storageSyncPersist = await getStorageSyncPersist();

  // Ignore any but the most recent callback.
  if (generation !== updateIconGeneration) return;

  if (storageSyncPersist.paused || !isWithinActiveHours(Date.now(), settings.get("activeHours"))) {
    await chrome.action.setIcon({ path: ICON_PAUSED_PATH });
    return;
  }

  // Use the provided tab, or fall back to the active tab in the last focused window.
  let activeTab = tab;
  if (activeTab == null) {
    [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (generation !== updateIconGeneration) return;
  }

  const lockOptions = {
    lockedIds: settings.get("lockedIds"),
    lockedWindowIds: settings.get("lockedWindowIds"),
    tabRules: settings.get("tabRules"),
  };

  await chrome.action.setIcon({
    path: activeTab != null && isTabLocked(activeTab, lockOptions) ? ICON_LOCKED_PATH : ICON_PATH,
  });
}

// The tab selected in the last focused window and since when. Its timer resets once it has stayed
// selected for the reset delay, so a tab that is only passed over keeps its countdown. Copied to
// session storage for the UI and for when the service worker restarts.
let selectedTab: SelectedTab | undefined;
function setSelectedTab(nextSelectedTab: SelectedTab | undefined) {
  if (nextSelectedTab === selectedTab) return;
  selectedTab = nextSelectedTab;
  if (selectedTab == null) chrome.storage.session.remove("selectedTab");
  else chrome.storage.session.set({ selectedTab });
}

function getResetDelayMs(): number {
  return settings.get("debounceOnActivatedSeconds") * 1000;
}

// Browsers fire a `setTimeout` with a longer delay immediately.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
let updateSelectedTabTimeout: NodeJS.Timeout | undefined;
async function updateSelectedTab() {
  // Not `tabs.query({ lastFocusedWindow: true })`: while the browser is in the background it can
  // return a tab of another window than `getLastFocused`, which `checkToClose` and the UI use.
  const lastFocusedWindow = await chrome.windows.getLastFocused({ populate: true });
  if (updateSelectedTabTimeout != null) clearTimeout(updateSelectedTabTimeout);
  const now = Date.now();
  const tabId = findSelectedTabId([lastFocusedWindow], lastFocusedWindow.id);
  setSelectedTab(trackSelectedTab(selectedTab, tabId, now));
  if (selectedTab == null) return;

  const remainingMs = selectedTab.since + getResetDelayMs() - now;
  if (remainingMs > 0)
    updateSelectedTabTimeout = setTimeout(updateSelectedTab, Math.min(remainingMs, MAX_TIMEOUT_MS));
  else await updateLastAccessed(selectedTab.id);
}

chrome.runtime.onInstalled.addListener(async () => {
  // Without a known start time, conservatively treat every saved tab's group as stale
  const { browserStartedAt } = await chrome.storage.local.get("browserStartedAt");
  if (browserStartedAt == null) await chrome.storage.local.set({ browserStartedAt: Date.now() });
  await settings.init();
  if (settings.get("createContextMenu")) Menus.create();
  migrateLocal();
  migrateSync();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.storage.local.set({ browserStartedAt: Date.now() });
});

let onActivatedGeneration = 0;
chrome.tabs.onActivated.addListener(async function onActivated(tabInfo) {
  const generation = ++onActivatedGeneration;
  await Promise.all([appWindows.init(), settings.init(), tabGroupTitles.init()]);

  // *Always* track the tab because onActivated always matters for each tab
  if (getResetDelayMs() === 0) updateLastAccessed(tabInfo.tabId);
  updateSelectedTab();

  // Ignore any but the most recent callback.
  if (generation !== onActivatedGeneration) return;

  if (settings.get("createContextMenu")) menus.updateContextMenus(tabInfo.tabId);

  const tab = await chrome.tabs.get(tabInfo.tabId);

  // Ignore any but the most recent callback.
  if (generation !== onActivatedGeneration) return;

  updateIcon(tab);
});

chrome.tabs.onCreated.addListener((tab: chrome.tabs.Tab) => {
  if (!startupComplete) {
    // During startup, the first event switches from the 5s first-event timeout to a 1s debounce;
    // each subsequent event resets that debounce. Startup's migration gives these tabs their times.
    if (tabsRestoredTimeout != null) clearTimeout(tabsRestoredTimeout);
    tabsRestoredTimeout = setTimeout(() => resolveTabsRestored(), TABS_RESTORED_DEBOUNCE_MS);
  } else {
    onNewTab(tab);
  }
});

chrome.tabs.onRemoved.addListener(removeTab);

chrome.tabs.onReplaced.addListener(function replaceTab(addedTabId: number, removedTabId: number) {
  ASYNC_LOCK.acquire(["local.tabTimes", "persist:settings"], async () => {
    // Read from both storage areas in parallel (they are independent).
    const [{ lockedIds }, { tabTimes }] = await Promise.all([
      chrome.storage.sync.get({ lockedIds: [] }),
      chrome.storage.local.get<{ tabTimes: TabTimes }>({ tabTimes: {} }),
    ]);

    // Replace tab ID in array of locked IDs if the removed tab was locked
    if (lockedIds.indexOf(removedTabId) !== -1) {
      lockedIds.splice(lockedIds.indexOf(removedTabId), 1, addedTabId);
      await chrome.storage.sync.set({ lockedIds });
      console.debug("[onReplaced] Re-locked tab: removedId, addedId", removedTabId, addedTabId);
    }

    // Replace tab ID in object of tab times keeping the same time remaining for the added tab ID
    tabTimes[addedTabId] = tabTimes[removedTabId];
    delete tabTimes[removedTabId];
    await chrome.storage.local.set({
      tabTimes,
    });
    console.debug("[onReplaced] Replaced tab time: removedId, addedId", removedTabId, addedTabId);
  });
});

chrome.tabs.onUpdated.addListener((_tabId, _changeInfo, tab) => {
  if (tab.active) updateIcon(tab);
});

// Switching windows selects another tab without firing `tabs.onActivated`.
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  await settings.init();
  await updateSelectedTab();
});

// Clean up locked window IDs when windows are closed.
chrome.windows.onRemoved.addListener((windowId: number) => {
  settings.unlockWindow(windowId);
});

chrome.commands.onCommand.addListener(async (command) => {
  // A command can be what starts the service worker, before startup has loaded settings.
  await Promise.all([appWindows.init(), settings.init(), tabGroupTitles.init()]);
  switch (command) {
    case "lock-unlock-active-tab":
      await lockUnlockActiveTab();
      break;
    case "lock-unlock-current-window":
      await lockUnlockCurrentWindow();
      break;
    case "wrangle-active-tab":
      await wrangleActiveTab();
      break;
    case "wrangle-other-tabs":
      await wrangleOtherTabs();
      break;
    case "wrangle-tabs-to-right":
      await wrangleTabsToRight();
      break;
    case "wrangle-now":
      await wrangleNow();
      break;
    default:
      console.warn(`[onCommand]: Received unhandled command "${command}"`);
      break;
  }
});

// Before Tab Rules are first saved, the rules in effect are derived from the legacy settings. So a
// migration that saves them changes no timeouts.
async function onTabRulesChanged({ newValue, oldValue }: chrome.storage.StorageChange) {
  await Promise.all([appWindows.init(), settings.init()]);
  await resetTabTimesPastTimeout(
    oldValue ?? settings.getLegacyTabRules(),
    newValue ?? settings.getLegacyTabRules(),
  );
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  switch (areaName) {
    case "local": {
      updateClosedCount();
      break;
    }

    case "sync": {
      if (changes.activeHours != null)
        onActiveHoursChanged(changes.activeHours.oldValue ?? ALWAYS_ACTIVE_HOURS);
      if (changes.tabRules != null) onTabRulesChanged(changes.tabRules);

      if (changes["persist:settings"]) {
        if (
          changes["persist:settings"]?.newValue.paused !==
          changes["persist:settings"]?.oldValue?.paused
        ) {
          updateIcon();
        }
      }

      if (changes.activeHours || changes.lockedIds || changes.lockedWindowIds || changes.tabRules) {
        updateIcon();
      }

      if (changes.showBadgeCount) {
        updateClosedCount(changes.showBadgeCount.newValue);
      }
      break;
    }
  }
});

// Seconds without input before the browser reports it is idle. Matches Chrome's default for
// `chrome.idle.onStateChanged`.
const IDLE_DETECTION_INTERVAL_S = 60;

async function isIdle(): Promise<boolean> {
  if (!settings.get("pauseWhenIdle")) return false;
  if (!(await chrome.permissions.contains(IDLE_PERMISSIONS))) return false;
  // Callback form because `queryState` only returns a Promise in Chrome 116+
  const state = await new Promise<chrome.idle.IdleState>((resolve) => {
    chrome.idle.queryState(IDLE_DETECTION_INTERVAL_S, resolve);
  });
  return state !== "active";
}

let wasWithinActiveHours: boolean | undefined;
let checkToCloseTimeout: NodeJS.Timeout | undefined;
function scheduleCheckToClose() {
  if (checkToCloseTimeout != null) clearTimeout(checkToCloseTimeout);
  checkToCloseTimeout = setTimeout(checkToClose, CHECK_TO_CLOSE_INTERVAL_MS);
}

async function checkToClose() {
  const startTime = Date.now();
  try {
    const storageSyncPersist = await getStorageSyncPersist();

    // Before the idle check, so time outside active hours is excluded even when the first check
    // after a long sleep finds the screen locked.
    await excludeTimeOutsideActiveHours();
    const withinActiveHours = isWithinActiveHours(Date.now(), settings.get("activeHours"));
    if (withinActiveHours !== wasWithinActiveHours) {
      wasWithinActiveHours = withinActiveHours;
      updateIcon();
    }

    // Extension is paused, no work needs to be done.
    if (storageSyncPersist.paused) return;

    const idle = await isIdle();
    await setIdle(idle);
    if (idle) return;

    const tabsToClose = await ASYNC_LOCK.acquire("local.tabTimes", async () => {
      const [lastFocusedWindow, allWindows, { tabTimes }] = await Promise.all([
        // "last focused“ must be queried separately because "last focused" is not a property of
        // `Window`, only whether it is *currently* focused
        chrome.windows.getLastFocused(),
        chrome.windows.getAll({ populate: true }),
        chrome.storage.local.get<{ tabTimes: TabTimes }>({ tabTimes: {} }),
      ]);

      const allTabs = allWindows.flatMap((win) => win.tabs ?? []);
      const lockedIds = new Set(settings.get("lockedIds"));
      const lockedWindowIds = new Set(settings.get("lockedWindowIds"));
      const updatedAt = Date.now();

      // Update active tab in last focused window to make sure it does not get closed. Its timer
      // only resets once it has been selected for the reset delay; until then its time is left as
      // it was, so a tab that is only passed over keeps its countdown.
      setSelectedTab(
        trackSelectedTab(
          selectedTab,
          findSelectedTabId(allWindows, lastFocusedWindow.id),
          updatedAt,
        ),
      );
      const awaitingReset =
        selectedTab != null && !hasBeenSelectedFor(selectedTab, getResetDelayMs(), updatedAt);
      const tabIdToFreeze = findTabToFreeze(allWindows, lastFocusedWindow.id, tabTimes);
      if (tabIdToFreeze != null && !awaitingReset) tabTimes[String(tabIdToFreeze)] = updatedAt;

      // Refresh tabs locked by a rule so they get a full timer once the rule stops matching, like
      // when audio stops or a tab is unpinned.
      const tabRules = settings.get("tabRules");
      allTabs.forEach((tab) => {
        if (getTabOutcome(tab, tabRules)?.action === "lock") tabTimes[String(tab.id)] = updatedAt;
      });

      // Outside active hours nothing closes, but the persist keys below are still stored so locks
      // and tab times survive a browser restart.
      let candidateTabs: chrome.tabs.Tab[] = [];
      // While the selected tab waits for its reset, closing still sees it as just used.
      const closingTabTimes =
        awaitingReset && tabIdToFreeze != null
          ? { ...tabTimes, [tabIdToFreeze]: updatedAt }
          : tabTimes;
      const minTabsStrategy = settings.get("minTabsStrategy");
      if (withinActiveHours) {
        switch (minTabsStrategy) {
          case "allWindows":
            // * "allWindows" - sum tabs across all open browser windows
            candidateTabs = findTabsToCloseCandidates(closingTabTimes, allTabs);
            break;
          case "givenWindow":
            // * "givenWindow" (default) - count tabs within any given window
            candidateTabs = allWindows.flatMap((win) =>
              win.tabs == null ? [] : findTabsToCloseCandidates(closingTabTimes, win.tabs),
            );
            break;
          default:
            minTabsStrategy satisfies never;
        }
      }

      // Populate and cull `tabTimes` before storing again.
      // * Tab was missing from the object? the `tabs.query` will return it and its time will be
      //   populated
      // * Tab no longer exists? reducing `tabs.query` will not yield that dead tab ID and it will
      //   not exist in resulting `nextTabTimes`
      const nextTabTimes: TabTimes = {};
      const nextTabTimesByPersistKey: { [key: string]: number } = {};
      const lockedTabPersistKeys: string[] = [];
      for (const tab of allTabs) {
        if (tab.id == null) continue;
        const time = tabTimes[tab.id] || updatedAt;
        nextTabTimes[tab.id] = time;
        // Store by persist key so countdowns survive browser restart (tab IDs change).
        const tabPersistKey = makeTabPersistKey(tab);
        if (tabPersistKey != null) {
          nextTabTimesByPersistKey[tabPersistKey] = time;
          if (lockedIds.has(tab.id)) lockedTabPersistKeys.push(tabPersistKey);
        }
      }

      const lockedWindowPersistKeys: string[] = [];
      for (const win of allWindows) {
        if (win.id != null && lockedWindowIds.has(win.id) && win.tabs != null) {
          const key = makeWindowPersistKey(win.tabs);
          if (key != null) lockedWindowPersistKeys.push(key);
        }
      }

      await chrome.storage.local.set({
        lockedTabPersistKeys,
        lockedWindowPersistKeys,
        tabTimes: nextTabTimes,
        tabTimesByPersistKey: nextTabTimesByPersistKey,
      });
      return candidateTabs;
    });

    if (tabsToClose.length > 0) {
      await ASYNC_LOCK.acquire("persist:localStorage", async () => {
        const storageLocalPersist = await getStorageLocalPersist();
        wrangleTabs(storageLocalPersist, tabsToClose, settings.get("tabRules"));
        await chrome.storage.local.set({
          "persist:localStorage": storageLocalPersist,
        });
      });
    }
  } catch (error) {
    console.error("[checkToClose]", error);
  } finally {
    const elapsedTime = Date.now() - startTime;
    if (elapsedTime > CHECK_TO_CLOSE_INTERVAL_MS)
      console.warn(`[checkToClose] Took longer than maxExecutionTime: ${elapsedTime}ms`);

    // Record the last time the browser was seen running so startup can correctly compute the
    // offline gap to apply to migrated tab timestamps.
    chrome.storage.local.set({ lastSeenAt: Date.now() });
    scheduleCheckToClose();
  }
}

/**
 * Migrates tab and window data using fingerprinting (not 100% accurate) because tab and window IDs
 * can be lost across browser restarts.
 * @returns Tabs and window IDs that should be re-locked
 */
async function migratePersistedData(
  tabs: chrome.tabs.Tab[],
): Promise<{ tabsToRelock: chrome.tabs.Tab[]; windowIdsToRelock: number[] }> {
  return await ASYNC_LOCK.acquire("local.tabTimes", async () => {
    const now = Date.now();
    const [
      windows,
      {
        lastSeenAt,
        lockedTabPersistKeys,
        lockedWindowPersistKeys,
        tabTimes,
        tabTimesByPersistKey,
        ...clock
      },
      { paused },
    ] = await Promise.all([
      chrome.windows.getAll({ populate: true }),
      chrome.storage.local.get<
        ClockState & {
          lastSeenAt: number | null;
          lockedTabPersistKeys: string[];
          lockedWindowPersistKeys: string[];
          tabTimes: TabTimes;
          tabTimesByPersistKey: { [key: string]: number };
        }
      >({
        ...CLOCK_STATE_DEFAULTS,
        lastSeenAt: null,
        lockedTabPersistKeys: [],
        lockedWindowPersistKeys: [],
        tabTimes: {},
        tabTimesByPersistKey: {},
      }),
      getStorageSyncPersist(),
    ]);

    // Exclude time outside active hours since the last check, which a long sleep can make days.
    // For tabs restored after a browser restart, only until the browser closed: the offline gap
    // excludes the rest.
    const activeHours = settings.get("activeHours");

    // Time the browser was closed. Applied to migrated timestamps so that offline time
    // is not counted against a tab's countdown. Not applied when timers were paused (manually or
    // by idle) as the browser closed: resuming them excludes everything since they paused, which
    // includes the offline time.
    const wasIdleOrPaused = clock.idleAt != null || (paused && clock.pausedAt != null);
    const offlineGap = lastSeenAt == null || wasIdleOrPaused ? 0 : Math.max(0, now - lastSeenAt);

    let migratedLockedIds = 0;
    let migratedTabTimes = 0;
    const lockedTabPersistKeySet = new Set(lockedTabPersistKeys);
    const tabsToRelock: chrome.tabs.Tab[] = [];
    const nextTabTimes: TabTimes = {};
    const nextTabTimesByPersistKey: { [key: string]: number } = {};
    const nextLockedTabPersistKeys: string[] = [];
    for (const tab of tabs) {
      if (tab.id == null) continue;

      let tabTime: number;
      const tabPersistKey = makeTabPersistKey(tab);
      if (tabTimes[tab.id] != null) {
        // Tab ID still exists in storage (no restart, or same ID reused).
        tabTime = excludeInactiveHours(tabTimes[tab.id], now, clock, paused, activeHours);
      } else if (tabPersistKey != null && tabTimesByPersistKey[tabPersistKey] != null) {
        // Tab ID changed (browser restart) - look up by persist key and shift the timestamp
        // forward by the offline gap so time spent with the browser closed is not counted.
        tabTime =
          excludeInactiveHours(
            tabTimesByPersistKey[tabPersistKey],
            lastSeenAt ?? now,
            clock,
            paused,
            activeHours,
          ) + offlineGap;
        migratedTabTimes++;
      } else {
        tabTime = now;
      }

      if (tabPersistKey != null && lockedTabPersistKeySet.has(tabPersistKey)) {
        tabsToRelock.push(tab);
        nextLockedTabPersistKeys.push(tabPersistKey);
        migratedLockedIds++;
      }

      nextTabTimes[tab.id] = tabTime;
      if (tabPersistKey != null) nextTabTimesByPersistKey[tabPersistKey] = tabTime;
    }

    const windowIdsToRelock: number[] = [];
    const nextLockedWindowPersistKeys: string[] = [];
    const lockedWindowPersistKeySet = new Set(lockedWindowPersistKeys);
    let migratedLockedWindowIds = 0;
    for (const window of windows) {
      if (window.id == null || window.tabs == null) continue;
      const key = makeWindowPersistKey(window.tabs);
      if (key != null && lockedWindowPersistKeySet.has(key)) {
        windowIdsToRelock.push(window.id);
        nextLockedWindowPersistKeys.push(key);
        migratedLockedWindowIds++;
      }
    }

    await chrome.storage.local.set({
      clockCheckedAt: now,
      lastSeenAt: now,
      lockedTabPersistKeys: nextLockedTabPersistKeys,
      lockedWindowPersistKeys: nextLockedWindowPersistKeys,
      tabTimes: nextTabTimes,
      tabTimesByPersistKey: nextTabTimesByPersistKey,
    });

    console.debug(
      `[startup] Migrated tabTimes:${migratedTabTimes} / lockedIds:${migratedLockedIds} / lockedWindowIds:${migratedLockedWindowIds}`,
    );

    return { tabsToRelock, windowIdsToRelock };
  });
}

async function startup() {
  // Session storage survives a service worker restart but is cleared when the browser restarts
  // (and when the extension is installed, updated, or reloaded).
  const { selectedTab: storedSelectedTab, startupCompletedAt } = await chrome.storage.session.get<{
    selectedTab?: SelectedTab;
    startupCompletedAt?: number;
  }>(["selectedTab", "startupCompletedAt"]);
  selectedTab ??= storedSelectedTab;
  const isBrowserLaunch = startupCompletedAt == null;

  await Promise.all([
    // Wait for browser to finish restoring tabs from the previous session before migrating data.
    isBrowserLaunch ? tabsRestoredPromise : null,
    settings.init(),
    tabGroupTitles.init(),
    appWindows.init(),
  ]);

  await Promise.all([updateIcon(), updateClosedCount()]);

  if (isBrowserLaunch && settings.get("purgeClosedTabs") !== false) await removeAllSavedTabs();

  const allTabs = await chrome.tabs.query({});
  await settings.cleanupLockedIds(allTabs);

  // Runs on every startup, not only a browser launch: tabs whose IDs survived (a service worker or
  // extension restart) keep their stored data, and only tabs with new IDs (a browser restart) are
  // matched by persist key.
  const { tabsToRelock, windowIdsToRelock } = await migratePersistedData(allTabs);
  await Promise.all([settings.lockTabs(tabsToRelock), settings.lockWindows(windowIdsToRelock)]);

  await chrome.storage.session.set({ startupCompletedAt: Date.now() });
  startupComplete = true;
  scheduleCheckToClose();
}

// Keep the [service worker (Chrome) / background script (Firefox)] alive so background can check
// for tabs to close frequently.
// Self-contained workaround for https://crbug.com/1316588 (Apache License)
// Source: https://bugs.chromium.org/p/chromium/issues/detail?id=1316588#c99
let lastAlarm = 0;
(async function lostEventsWatchdog() {
  let quietCount = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 65000));
    const now = Date.now();
    const age = now - lastAlarm;
    console.debug(
      lastAlarm === 0
        ? `[lostEventsWatchdog]: first alarm`
        : `[lostEventsWatchdog]: last alarm ${age / 1000}s ago`,
    );
    if (age < 95000) {
      quietCount = 0; // alarm still works.
    } else if (++quietCount >= 3) {
      console.warn("[lostEventsWatchdog]: reloading!");
      return chrome.runtime.reload();
    } else {
      chrome.alarms.create(`lostEventsWatchdog/${now}`, { delayInMinutes: 0.5 });
    }
  }
})();

chrome.alarms.onAlarm.addListener(() => (lastAlarm = Date.now()));

async function handleUnwrangleTabs(
  sessionTabs: SessionTab[],
  sendResponse: (response: UnwrangleTabsResponse) => void,
) {
  try {
    await unwrangleTabs(sessionTabs);
    sendResponse({ ok: true });
  } catch (error) {
    console.log("[runtime.onMessage]: Failed to unwrangle tabs", error);
    sendResponse({ error: String(error), ok: false });
  }
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (message === "reload") {
    console.warn("[runtime.onMessage]: Manual reload");
    chrome.runtime.reload();
    return true;
  } else if (typeof message === "object" && message.type === "unwrangleTabs") {
    handleUnwrangleTabs(message.sessionTabs, sendResponse);
    // Keeps the message channel open until `sendResponse` is called asynchronously
    return true;
  } else return false;
});

startup();
