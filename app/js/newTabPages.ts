const NEW_TAB_URLS = ["about:newtab", "chrome://newtab/", "edge://newtab/"];

// IDs of the New Tab pages Tab Wrangler opened to keep windows open. Browsers and extensions can
// give the New Tab page any URL, so `NEW_TAB_URLS` can't identify them all. In session storage
// because tab IDs outlive the service worker but not the browser. This is a SINGLETON used by both
// background.ts and the UI, like `appWindows`.
const openedTabIds = new Set<number>();
let initPromise: Promise<void> | undefined;

const NewTabPages = {
  init(): Promise<void> {
    initPromise ??= (async () => {
      const { openedNewTabIds } = await chrome.storage.session.get<{ openedNewTabIds: number[] }>({
        openedNewTabIds: [],
      });
      openedNewTabIds.forEach((tabId) => openedTabIds.add(tabId));
    })();
    return initPromise;
  },

  // Requires `init` to have finished, or this overwrites the stored IDs.
  async add(tabId: number): Promise<void> {
    openedTabIds.add(tabId);
    await chrome.storage.session.set({ openedNewTabIds: Array.from(openedTabIds) });
  },

  // A page opened by Tab Wrangler stops being a New Tab page once it is used to visit a site.
  has(tab: chrome.tabs.Tab): boolean {
    const url = tab.url ?? "";
    return (
      NEW_TAB_URLS.includes(url) ||
      (tab.id != null && openedTabIds.has(tab.id) && !/^(https?|file):/.test(url))
    );
  },
};

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "session") return;
  const tabIds: number[] = changes.openedNewTabIds?.newValue ?? [];
  tabIds.forEach((tabId) => openedTabIds.add(tabId));
});

export default NewTabPages;
