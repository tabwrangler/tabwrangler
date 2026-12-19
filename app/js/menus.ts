import { type TabRule, createUrlIncludesRule, isUrlIncludesRule } from "./tabRules";
import appWindows from "./appWindows";
import frontWindow from "./frontWindow";
import settings from "./settings";
import tabGroupTitles from "./tabGroupTitles";
import { wrangleTabsAndPersist } from "./tabUtil";

export default class Menus {
  // Note: intended to be called only once, which is why this function is static. Context menus
  // should be once when the extension is installed.
  static async create() {
    // Failsafe: remove all context menus before creating new ones in case `install` gets called
    // twice. Why does it get called twice? Unknown but have seen it happen and don't want it to
    // break installation.
    await Menus.destroy();

    console.debug("[menus] Creating context menu");
    let contexts: chrome.contextMenus.ContextType[];
    if (HAS_MENU_CONTEXT_TYPE_TAB) {
      // Some browsers (e.g. Firefox) support the "tab" ContextType, which adds entries to the tab
      // strip's right-click menu.
      // @ts-expect-error "tab" is not supported by Chrome and is therefore not in its types
      contexts = ["page", "tab"];
    } else {
      contexts = ["page"];
    }
    chrome.contextMenus.create({
      contexts,
      id: "corralTab",
      title: chrome.i18n.getMessage("contextMenu_corralTab"),
      type: "normal",
    });
    chrome.contextMenus.create({ contexts, id: "separator", type: "separator" });
    chrome.contextMenus.create({
      contexts,
      id: "lockTab",
      title: chrome.i18n.getMessage("contextMenu_lockTab"),
      type: "checkbox",
    });
    chrome.contextMenus.create({
      contexts,
      id: "lockDomain",
      title: chrome.i18n.getMessage("contextMenu_lockDomain"),
      type: "checkbox",
    });
  }

  static destroy(): Promise<void> {
    return new Promise((resolve) => {
      console.debug("[menus] Removing context menu");
      chrome.contextMenus.removeAll(resolve);
    });
  }

  constructor() {
    chrome.contextMenus.onClicked.addListener(this.onClicked.bind(this));
  }

  corralTab(_onClickData: unknown, tab?: chrome.tabs.Tab | undefined) {
    if (tab == null) return;
    wrangleTabsAndPersist([tab]);
  }

  lockTab(_onClickData: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab | undefined) {
    if (tab?.id == null) return;
    settings.lockTab(tab);
  }

  lockDomain({ wasChecked }: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab | undefined) {
    // Tabs don't necessarily have URLs. In those cases there is no domain to lock.
    if (tab?.url == null) return;

    // If the URL doesn't match our regexp for discovering the domain, do nothing because we have no
    // domain to lock.
    const domain = getDomain(tab.url);
    if (domain == null) return;

    const tabRules = settings.get("tabRules");
    settings.set("tabRules", {
      ...tabRules,
      rules: wasChecked
        ? tabRules.rules.filter((rule) => !isDomainLockRule(rule, domain))
        : [createUrlIncludesRule(domain), ...tabRules.rules],
    });
  }

  async onClicked(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab | undefined) {
    // A click can be what starts the service worker. Without loaded settings, locking a domain
    // would save the default rules over the user's.
    await Promise.all([
      appWindows.init(),
      frontWindow.init(),
      settings.init(),
      tabGroupTitles.init(),
    ]);
    switch (info.menuItemId) {
      case "corralTab":
        this.corralTab(info, tab);
        break;
      case "lockDomain":
        this.lockDomain(info, tab);
        break;
      case "lockTab":
        this.lockTab(info, tab);
        break;
      default:
        // No-op, no known item was clicked so there is nothing to do.
        break;
    }
  }

  updateContextMenus(tabId: number) {
    // Sets the title again for each page.
    chrome.tabs.get(tabId, (tab) => {
      if (tab == null || tab.url == null) return;

      const currentDomain = getDomain(tab.url);
      if (currentDomain == null) return;

      console.debug("[menus] Updating context menu for tab ID ", tabId);
      chrome.contextMenus.update("lockDomain", {
        checked: settings
          .get("tabRules")
          .rules.some((rule) => isDomainLockRule(rule, currentDomain)),
        title: chrome.i18n.getMessage("contextMenu_lockSpecificDomain", currentDomain) || "",
      });

      chrome.contextMenus.update("lockTab", {
        checked: settings.isTabLocked(tab),
      });
    });
  }
}

function isDomainLockRule(rule: TabRule, domain: string): boolean {
  return isUrlIncludesRule(rule) && rule.when[0].value === domain;
}

function getDomain(url: string): string | null {
  const match = url.match(/[^:]+:\/\/([^/]+)\//);
  return match == null ? null : match[1];
}
