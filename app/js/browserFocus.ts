/**
 * Whether the browser is open but not in use: another application is in front, so no browser
 * window has focus.
 */
export async function isBrowserInBackground(): Promise<boolean> {
  // Firefox for Android has no windows.
  if (!chrome.windows) return false;
  const windows = await chrome.windows.getAll();
  return !windows.some((window) => window.focused);
}
