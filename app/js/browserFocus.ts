/**
 * Whether the browser is open but its tabs are not in use: no window with tabs has focus. That is
 * the case while another application is in front, and also in windows without tabs to tend, like
 * a web app installed from the browser, a popup window or undocked DevTools.
 */
export async function isBrowserInBackground(): Promise<boolean> {
  // Firefox for Android has no windows.
  if (!chrome.windows) return false;
  const windows = await chrome.windows.getAll();
  // A browser that does not report window types has only normal windows.
  return !windows.some((window) => window.focused && (window.type ?? "normal") === "normal");
}
