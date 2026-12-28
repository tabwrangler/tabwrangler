import { SessionTab, TabTimes, TabWithIndex } from "../types";
import { StorageLocalPersistState, getStorageLocalPersist } from "../queries";
import { getRestorableGroupId, serializeTab } from "../util";
import { omit, sortBy } from "lodash-es";
import settings from "../settings";
import { withStorageLock } from "../storageLock";

/**
 * Changes closed tabs or statistics. Reads the current ones and writes the change back under a lock,
 * so another change made at the same time is not lost.
 */
function updateLocalPersist(
  update: (state: StorageLocalPersistState) => Partial<StorageLocalPersistState>,
): Promise<void> {
  return withStorageLock("persist:localStorage", async () => {
    const state = await getStorageLocalPersist();
    await chrome.storage.local.set({ "persist:localStorage": { ...state, ...update(state) } });
  });
}

function updateTabTimes(update: (tabTimes: TabTimes) => TabTimes): Promise<void> {
  return withStorageLock("tabTimes", async () => {
    const { tabTimes } = await chrome.storage.local.get<{ tabTimes: TabTimes }>({ tabTimes: {} });
    await chrome.storage.local.set({ tabTimes: update(tabTimes) });
  });
}

function withoutTabs(savedTabs: chrome.tabs.Tab[], tabs: chrome.tabs.Tab[]): chrome.tabs.Tab[] {
  const removedTabs = new Set(tabs.map(serializeTab));
  return savedTabs.filter((tab) => !removedTabs.has(serializeTab(tab)));
}

export function removeAllSavedTabs(): Promise<void> {
  return updateLocalPersist(() => ({ savedTabs: [] }));
}

export function removeSavedTabs(tabs: Array<chrome.tabs.Tab>): Promise<void> {
  return updateLocalPersist(({ savedTabs }) => ({ savedTabs: withoutTabs(savedTabs, tabs) }));
}

export function insertSavedTabsAt(tabsWithIndices: TabWithIndex[]): Promise<void> {
  return updateLocalPersist((state) => {
    const savedTabs = [...state.savedTabs];
    // Ascending so insertions don't affect later indices. An index past the end inserts at the end.
    sortBy(tabsWithIndices, "index").forEach(({ tab, index }) => {
      savedTabs.splice(index, 0, tab);
    });
    return { savedTabs };
  });
}

export function addSavedTabs(tabs: Array<chrome.tabs.Tab>): Promise<void> {
  return updateLocalPersist(({ savedTabs }) => ({
    savedTabs: [...savedTabs, ...withoutTabs(tabs, savedTabs)],
  }));
}

export function setSavedTabs(savedTabs: Array<chrome.tabs.Tab>): Promise<void> {
  return updateLocalPersist(() => ({ savedTabs }));
}

export function openTabs(tabs: Array<chrome.tabs.Tab>): Promise<chrome.tabs.Tab[]> {
  return Promise.all(tabs.map((tab) => chrome.tabs.create({ active: false, url: tab.url })));
}

export function setTabTime(tabId: string, tabTime: number): Promise<void> {
  return setTabTimes([tabId], tabTime);
}

export function setTabTimes(tabIds: string[], tabTime: number): Promise<void> {
  return updateTabTimes((tabTimes) => ({
    ...tabTimes,
    ...Object.fromEntries(tabIds.map((tabId) => [tabId, tabTime])),
  }));
}

export function shiftTabTimes(pausedAtMs: number): Promise<void> {
  return updateTabTimes((tabTimes) => {
    const now = Date.now();
    const deltaMs = now - pausedAtMs;
    const shifted: TabTimes = {};
    const minShiftedTimeMs = now - settings.stayOpen();
    for (const [tabId, tabTimeMs] of Object.entries(tabTimes)) {
      // Timers do not count down while paused: a tab resumes with the time it had remaining when
      // paused, and a tab activated during the pause resumes with a full timer.
      const shiftedTimeMs = Math.min(tabTimeMs, pausedAtMs) + deltaMs;

      // Clamp new tabTimes to `stayOpen` setting in case the setting changed while paused
      shifted[tabId] = Math.max(shiftedTimeMs, minShiftedTimeMs);
    }
    console.debug(`[shiftTabTimes] Shifted tabTimes by ${deltaMs}ms pause`);
    return shifted;
  });
}

// Keeps the time remaining when the browser gives a tab a new ID.
export function replaceTabTime(removedTabId: number, addedTabId: number): Promise<void> {
  return updateTabTimes(({ [removedTabId]: tabTime, ...tabTimes }) => ({
    ...tabTimes,
    [addedTabId]: tabTime,
  }));
}

export function removeTabTime(tabId: string): Promise<void> {
  return updateTabTimes((tabTimes) => omit(tabTimes, tabId));
}

export function incrementTotalTabsRemoved(): Promise<void> {
  return updateLocalPersist(({ totalTabsRemoved }) => ({ totalTabsRemoved: totalTabsRemoved + 1 }));
}

export async function unwrangleTabs(sessionTabs: Array<SessionTab>): Promise<void> {
  const tabs = sessionTabs.map((sessionTab) => sessionTab.tab);
  await updateLocalPersist(({ installDate, savedTabs, totalTabsUnwrangled }) => ({
    savedTabs: withoutTabs(savedTabs, tabs),
    // Count only those tabs closed after install date because users who upgrade will not have
    // an accurate count of all tabs closed. The updaters' install dates will be the date of
    // the upgrade, after which point TW will keep an accurate count of closed tabs.
    totalTabsUnwrangled:
      totalTabsUnwrangled +
      // @ts-expect-error `closedAt` is a TW expando property on tabs
      tabs.filter((tab) => tab.closedAt >= installDate).length,
  }));

  const { browserStartedAt } = await chrome.storage.local.get<{ browserStartedAt?: number }>(
    "browserStartedAt",
  );
  await Promise.all(
    sessionTabs.map(async (sessionTab) => {
      const restoredTab = await restoreSessionTab(sessionTab);
      if (restoredTab != null)
        await regroupRestoredTab(
          restoredTab,
          getRestorableGroupId(sessionTab.tab, browserStartedAt),
        );
    }),
  );
}

async function restoreSessionTab(sessionTab: SessionTab): Promise<chrome.tabs.Tab | undefined> {
  const sessionId = sessionTab.session?.tab?.sessionId;
  if (sessionId != null) {
    try {
      const restoredSession = await chrome.sessions.restore(sessionId);
      return restoredSession.tab;
    } catch (error) {
      // The session list the popup matched against can be stale, e.g. the browser already
      // restored that session, so the ID is no longer valid
      console.log(`[restoreSessionTab] Failed to restore session ${sessionId}, opening URL`, error);
    }
  }
  return chrome.tabs.create({
    active: false,
    pinned: sessionTab.tab.pinned,
    url: sessionTab.tab.url,
  });
}

async function regroupRestoredTab(
  restoredTab: chrome.tabs.Tab,
  groupId: number | null,
): Promise<void> {
  if (
    chrome.tabGroups == null ||
    restoredTab.id == null ||
    groupId == null ||
    // The browser's own session restore may have already put the tab back in a group
    (restoredTab.groupId != null && restoredTab.groupId >= 0)
  )
    return;

  try {
    await chrome.tabGroups.get(groupId);
  } catch {
    // The group no longer exists, e.g. it was closed or emptied when its last tab was wrangled
    return;
  }

  try {
    await chrome.tabs.group({ groupId, tabIds: restoredTab.id });
    console.info(`[regroupRestoredTab] Added tab ${restoredTab.id} to group ${groupId}`);
  } catch (error) {
    console.log(`[regroupRestoredTab] Failed to add tab to group ${groupId}`, error);
  }
}
