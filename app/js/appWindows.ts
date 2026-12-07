// IDs of app windows, like installed web apps. Tabs only carry their `windowId`, so this keeps the
// IDs for Tab Rules to match synchronously. A window keeps its type for its whole life. This is a
// SINGLETON used by both background.ts and the UI, like `tabGroupTitles`.
const appWindowIds = new Set<number>();
let initPromise: Promise<void> | undefined;

const AppWindows = {
  // Loads the IDs of all open app windows. Later changes arrive through the listeners below.
  init(): Promise<void> {
    // Firefox opens web apps in normal windows. Firefox for Android has no windows API.
    if (!HAS_APP_WINDOWS || !chrome.windows) return Promise.resolve();
    initPromise ??= (async () => {
      const windows = await chrome.windows.getAll({ windowTypes: ["app"] });
      windows.forEach((window) => {
        if (window.id != null) appWindowIds.add(window.id);
      });
    })();
    return initPromise;
  },

  has(windowId: number): boolean {
    return appWindowIds.has(windowId);
  },
};

// Registered when the module loads so a service worker adds them synchronously on its first turn.
// Firefox throws on a window event filter.
if (HAS_APP_WINDOWS && chrome.windows) {
  const filter: chrome.windows.WindowEventFilter = { windowTypes: ["app"] };
  chrome.windows.onCreated.addListener((window) => {
    if (window.id != null) appWindowIds.add(window.id);
  }, filter);
  chrome.windows.onRemoved.addListener((windowId) => {
    appWindowIds.delete(windowId);
  }, filter);
}

export default AppWindows;
