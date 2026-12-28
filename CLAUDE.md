# CLAUDE.md

## Commands

```bash
npm run start         # Build in watch mode (dev, both Chrome + Firefox targets)
npm run build         # Production build + zip archives for both targets
npm run check-types   # TypeScript type checking (use this, not npx tsc)
npm run lint          # Lint
npm run lint -- --fix # Lint and auto-fix all auto-fixable errors
npm test              # Run tests
npm test -- tabUtil   # Run a single test file by pattern
```

## Architecture

Tab Wrangler is a browser extension with three compiled entry points:

- `app/background.ts` — service worker; owns the tab-closing loop, writes `tabTimes` to
  `chrome.storage.local`, updates the badge
- `app/popup.tsx` / `app/options.tsx` — React UIs; both boot the same `App.tsx` shell

**Build** uses a dual-compiler webpack setup producing `dist/chrome/` (Manifest v3 service worker)
and `dist/firefox/` (Manifest v3 background scripts array). `webpack.config.js` is dev;
`webpack.production.config.js` wraps it and adds a zip plugin.

### Communication between background and UI

The UI sends messages (`app/js/messages.ts`) only for work that must run in the background:
`"reload"`, `unwrangleTabs`, and `wrangleNow`. All other coordination goes through storage events:

- Background writes → storage → UI React Query hooks invalidate → re-render
- UI mutates settings/locks → storage → background `onChanged` listener reacts

### Storage layout

| Area      | Key                    | Contents                                                                                                                                           |
| --------- | ---------------------- | --------------------------------------------------------------------------------------------                                                       |
| `sync`    | one key per setting    | User settings (`SettingsSchema` in `settings.ts`: thresholds, Tab Rules, locked IDs, …)                                                            |
| `sync`    | `persist:settings`     | Pause state and theme                                                                                                                              |
| `local`   | `persist:localStorage` | Saved/closed tabs, statistics, install date                                                                                                        |
| `local`   | `tabTimes`             | `{ [tabId]: lastAccessedTimestamp }` — written frequently, kept separate                                                                           |
| `local`   | `pausedAt`             | Timestamp when paused; absent when running                                                                                                         |
| `local`   | `idleAt`               | Timestamp when timers stopped for an idle computer (`pauseWhenIdle`) or a browser in the background (`pauseWhenInBackground`); absent when running |
| `local`   | `browserStartedAt`     | Timestamp of last browser start; saved `groupId`s older than it are stale                                                                          |
| `local`   | `clockCheckedAt`       | `tabTimes` exclude time outside `activeHours` up to this timestamp                                                                                 |
| `session` | `openedNewTabIds`      | IDs of New Tab pages opened to keep windows open (`lastTabBehavior`)                                                                               |
| `session` | `selectedTab`          | Tab selected in the last focused window and since when, for the delay before its timer resets                                                      |
| `session` | `startupCompletedAt`   | Timestamp startup last finished; absent means a browser launch, not a service worker restart                                                       |

Storage has no transactions, so code that reads a key and writes back a change to it runs in
`withStorageLock(key, task)` (`app/js/storageLock.ts`), which holds the lock until the task settles.
It uses the Web Locks API, whose locks are shared by the background and all extension pages.

React Query hooks (`useStorageSyncPersistQuery`, `useStorageLocalPersistQuery`) subscribe to
`chrome.storage.onChanged` and self-invalidate.

### Settings system (`app/js/settings.ts`)

Singleton with synchronous `get(key)` / async `set(key, value)` / `subscribe(key, fn)`. Loaded from
`chrome.storage.sync` at startup. In React components, use the `useSetting(key)` hook (backed by
`useSyncExternalStore`) rather than reading `settings.get()` directly, so components re-render on
change.

### Tab-closing logic (`app/js/tabUtil.ts`)

`findTabsToCloseCandidates(tabTimes, tabs)` is the core function. It filters out locked tabs
(locked by a Tab Rule, manually locked, or window-locked), keeps tabs that aren't stale yet under
their matching rule's timeout, respects `minTabs` / `minTabsStrategy` (`"givenWindow"` counts per
window; `"allWindows"` counts across all windows), and returns the oldest eligible tabs up to the
configured `maxTabs` limit.

The active tab in the last focused window never closes. Its timer resets only once it has stayed
selected for `debounceOnActivatedSeconds`; until then `checkToClose` leaves its time in `tabTimes`
as it was, so a tab that is only passed over keeps its countdown. `background.ts` tracks that tab
(`trackSelectedTab`) and copies it to `selectedTab` in session storage for the UI.

### Tab Rules (`app/js/tabRules.ts`)

The `tabRules` sync setting is an ordered list of rules, and the first matching rule decides
a tab's outcome: `lock` or `stale` after `afterSeconds`. A rule matches when `every` or `some` of its
conditions match (`url`, `title`, or tab group name includes, `audible`, `groupId`, `pinned`). The last rule has no conditions
and is the "Else" row. `migrateSync()` in `storage.ts` builds it once from the legacy settings
(`whitelist`, `filterAudio`, `filterGroupedTabs`, `minutesInactive`, `secondsInactive`), which are
left in place. When none of those were changed, nothing is stored: until `tabRules` is first
saved, `settings` derives it from whatever legacy settings exist, or uses the default rules.

### UI layer

- `LockTab/` — open-tabs view with countdown timers, lock controls, window grouping
- `CorralTab/` — closed-tabs view; uses `react-virtualized` for large lists
- `OptionsTab/` — settings form
- React Query handles storage-as-server-state; `UndoContext` provides undo for tab operations

### i18n

All user-visible strings go through `chrome.i18n.getMessage(key)`. Messages live in
`app/_locales/{locale}/messages.json`. When adding a new string, add it to
`app/_locales/en/messages.json` with a `description` field (used by translators on Crowdin) and
`placeholders` for any substitution values.
