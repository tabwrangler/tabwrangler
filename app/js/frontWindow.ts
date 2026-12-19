// The ID of the browser window used last. Tabs only carry `active`, which is true for the selected
// tab of every window, so this lets Tab Rules tell the current tab from those synchronously. The
// window stays the same one while another application has focus. This is a SINGLETON used by both
// background.ts and the UI, like `tabGroupTitles`.
const listeners = new Set<() => void>();
let initPromise: Promise<void> | undefined;
let version = 0;
let windowId: number | undefined;

const FrontWindow = {
  // Loads the window used last. Later changes arrive through the listener below.
  init(): Promise<void> {
    // Firefox for Android has no windows API.
    if (!chrome.windows) return Promise.resolve();
    initPromise ??= (async () => {
      // Resolves without a tab when no window is open, where `windows.getLastFocused` rejects.
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      // A focus change that arrived meanwhile is newer than this result.
      if (version === 0) FrontWindow.set(tab?.windowId);
    })().catch((error) => {
      // Let the next call try again.
      initPromise = undefined;
      throw error;
    });
    return initPromise;
  },

  get(): number | undefined {
    return windowId;
  },

  // Changes whenever the window does, for `useSyncExternalStore`.
  getVersion(): number {
    return version;
  },

  set(nextWindowId: number | undefined) {
    if (nextWindowId === windowId) return;
    windowId = nextWindowId;
    version += 1;
    listeners.forEach((listener) => listener());
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

// Registered when the module loads so a service worker adds it synchronously on its first turn.
if (chrome.windows) {
  chrome.windows.onFocusChanged.addListener((focusedWindowId) => {
    // `WINDOW_ID_NONE` means every browser window lost focus, like to another application.
    if (focusedWindowId !== chrome.windows.WINDOW_ID_NONE) FrontWindow.set(focusedWindowId);
  });
}

export default FrontWindow;
