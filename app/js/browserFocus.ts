/**
 * Whether the browser is open but not in use: another application is in front, so no browser
 * window has focus.
 */
export async function isBrowserInBackground(): Promise<boolean> {
  // Firefox for Android has no windows.
  if (!chrome.windows) return false;

  // Includes DevTools windows, which are left out by default: working in one is using the browser.
  const windows = await chrome.windows.getAll({ windowTypes: ["normal", "popup", "devtools"] });
  if (windows.some((window) => window.focused)) return false;

  // On some platforms Tab Wrangler's own popup takes focus from the window it opens over.
  if (typeof chrome.runtime.getContexts !== "function") return true;
  const popups = await chrome.runtime.getContexts({
    contextTypes: ["POPUP" as chrome.runtime.ContextType],
  });
  return popups.length === 0;
}
