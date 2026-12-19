export interface SessionTab {
  session: chrome.sessions.Session | undefined;
  tab: chrome.tabs.Tab;
}

export type TabTimes = Record<string, number>;

export interface TabWithIndex {
  tab: chrome.tabs.Tab;
  index: number;
}

export interface WrangleNowResult {
  // The closed tabs that were saved to the corral.
  savedTabs: chrome.tabs.Tab[];
  // All of the closed tabs.
  tabs: chrome.tabs.Tab[];
}
