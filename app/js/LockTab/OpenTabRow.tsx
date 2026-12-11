import "./OpenTabRow.css";
import { Button, OverlayTrigger, Tooltip } from "react-bootstrap";
import type { TabCondition, TabRule } from "../tabRules";
import TabGroupIndicator, { getTabGroupColor } from "./TabGroupIndicator";
import { type TabRowHandle, animateRowHeight, fadeIn, rotateChevron } from "./rowAnimations";
import { useContext, useImperativeHandle, useRef } from "react";
import TabFavicon from "../TabFavicon";
import type { TabLockStatus } from "../tabUtil";
import { UseNowContext } from "./LockTab";
import cx from "classnames";
import { inactiveMs } from "../activeHours";
import settings from "../settings";
import { shouldFreezeActiveTabTimer } from "../tabUtil";
import usePauseTimesQuery from "../api/usePauseTimesQuery";
import useSetting from "../useSetting";
import { useStorageSyncPersistQuery } from "../storage";
import useTabLockStatus from "../useTabLockStatus";

interface OpenTabRowProps {
  isFirstInGroup?: boolean;
  isInLastFocusedWindow?: boolean;
  outsideActiveHours: boolean;
  tab: chrome.tabs.Tab;
  tabGroup?: chrome.tabGroups.TabGroup;
  tabTime: number | undefined;
  // The Tab Rule pausing all tab timers, if an open tab matches one.
  timerPausingRule: TabRule | null;
  tabsWillAutoClose: boolean;
  windowId: number;
  windowLocked: boolean;
  ref?: React.Ref<TabRowHandle>;
  onCollapseGroup?: () => void;
  onToggleTab: (
    windowId: number,
    tab: chrome.tabs.Tab,
    selected: boolean,
    multiselect: boolean,
  ) => void;
}

export default function OpenTabRow({
  isFirstInGroup = false,
  isInLastFocusedWindow = false,
  outsideActiveHours,
  tab,
  tabGroup,
  tabTime: tabTimeProp,
  timerPausingRule,
  tabsWillAutoClose,
  windowId,
  windowLocked,
  ref,
  onCollapseGroup,
  onToggleTab,
}: OpenTabRowProps) {
  const tabLockStatus = useTabLockStatus(tab);
  const { data: syncPersistData } = useStorageSyncPersistQuery();
  const { data: pauseTimes } = usePauseTimesQuery();
  const activeHours = useSetting("activeHours");
  const now = useContext(UseNowContext);
  const tabTime = tabTimeProp ?? now;
  const paused = syncPersistData?.paused;

  // Only use `pausedAt` while paused because unpausing from another browser does not remove it here
  const pausedAt = paused ? pauseTimes?.pausedAt : null;
  const idleAt = pauseTimes?.idleAt;
  const clockCheckedAt = pauseTimes?.clockCheckedAt;
  // Tab times exclude a rule's pause only up to the background's last check.
  const rulePausedAt = timerPausingRule == null ? null : pauseTimes?.rulePauseCheckedAt;

  // Timers do not count down while paused or idle, so show them as they were when that began. Tab
  // times exclude time outside active hours only up to `clockCheckedAt`, so leave out the rest
  // until then, as `excludeInactiveHours` will.
  const timersPausedAt = pausedAt ?? idleAt ?? rulePausedAt ?? now;
  const timerNow = Math.max(
    clockCheckedAt == null
      ? timersPausedAt
      : timersPausedAt - inactiveMs(Math.max(tabTime, clockCheckedAt), timersPausedAt, activeHours),
    tabTime,
  );
  const staleAfterMs = settings.stayOpen(tab);
  const cutOff = timerNow - staleAfterMs;
  const timeRemaining = -1 * Math.round((cutOff - tabTime) / 1000);
  const isOverdue =
    !tabLockStatus.locked &&
    !windowLocked &&
    !paused &&
    !outsideActiveHours &&
    timerPausingRule == null &&
    timeRemaining < 0;

  const titleCellRef = useRef<HTMLTableCellElement>(null);
  const titleCellContentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const statusCellRef = useRef<HTMLTableCellElement>(null);
  const statusCellContentRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<HTMLElement>(null);
  useImperativeHandle(ref, () => ({
    animateHeight: (direction) =>
      animateRowHeight(
        [titleCellRef.current, statusCellRef.current],
        [titleCellContentRef.current, statusCellContentRef.current],
        direction,
      ),
    fadeIn: () => fadeIn([titleRef.current, statusCellContentRef.current]),
    rotateChevron: (direction) => rotateChevron(chevronRef.current, direction),
  }));

  function setTabActive() {
    if (tab.id == null) return;
    chrome.tabs.update(tab.id, { active: true });
  }

  return (
    <tr className={cx({ "fst-italic": isOverdue, "table-active": tab.active })}>
      <td
        className="ps-2"
        ref={titleCellRef}
        style={{ paddingBottom: "4px", paddingTop: "4px", position: "relative", width: "100%" }}
      >
        {tabGroup != null && (
          <div
            className="OpenTabRow-group-border"
            style={{ backgroundColor: getTabGroupColor(tabGroup) }}
          />
        )}
        <div
          className={cx("d-flex align-items-center gap-2", { "ps-1": tabGroup != null })}
          ref={titleCellContentRef}
        >
          {isFirstInGroup && (
            <TabGroupIndicator
              chevronRef={chevronRef}
              tabGroup={tabGroup}
              onToggleCollapsed={onCollapseGroup}
            />
          )}
          <div
            className="flex-fill d-flex align-items-center gap-2"
            ref={titleRef}
            style={{ minWidth: 0 }}
          >
            <TabFavicon
              alt=""
              height={16}
              pageUrl={tab.url}
              src={tab.favIconUrl}
              style={{ height: "16px", maxWidth: "none" }}
              width={16}
            />
            <div
              className={cx("flex-fill d-flex min-w-0", {
                "text-muted": isOverdue && !tab.active,
              })}
              role="button"
              style={{ lineHeight: "1.3" }}
              tabIndex={0}
              onClick={setTabActive}
            >
              <div className="flex-fill text-truncate" style={{ width: "1px" }}>
                {tab.title}
                <br />
                <small className={cx({ "text-muted": !tab.active })}>({tab.url})</small>
              </div>
            </div>
          </div>
        </div>
      </td>
      <td
        className="pe-2"
        ref={statusCellRef}
        style={{
          verticalAlign: "middle",
          whiteSpace: "nowrap",
          width: "1px",
        }}
      >
        <div
          className="d-flex align-items-center justify-content-end gap-2"
          ref={statusCellContentRef}
        >
          <TabLockContent
            hasPausedAt={pausedAt != null}
            isBrowserIdle={idleAt != null}
            isOutsideActiveHours={outsideActiveHours}
            timerPausingRule={timerPausingRule}
            isTabActive={tab.active}
            staleAfterMs={staleAfterMs}
            timerFrozen={
              tab.active && isInLastFocusedWindow && shouldFreezeActiveTabTimer(timeRemaining)
            }
            tabLockStatus={tabLockStatus}
            tabsWillAutoClose={tabsWillAutoClose}
            timeRemaining={timeRemaining}
            windowLocked={windowLocked}
          />
          <div className="d-flex gap-1">
            <TabVolumeControl tab={tab} />
            <Button
              active={tabLockStatus.locked}
              className="rounded-circle"
              disabled={tabLockStatus.locked && tabLockStatus.reason !== "manual"}
              title={
                tabLockStatus.locked
                  ? chrome.i18n.getMessage("tabLock_unlockTab")
                  : chrome.i18n.getMessage("tabLock_lockTab")
              }
              // @ts-expect-error "xs" not in type and not is not extensible.
              size="xs"
              type="button"
              variant="outline-secondary"
              onClick={(event) => {
                onToggleTab(windowId, tab, !tabLockStatus.locked, event.shiftKey);
              }}
            >
              {tabLockStatus.locked ? (
                <i className="fas fa-lock" />
              ) : (
                <i className="fas fa-unlock" />
              )}
            </Button>
          </div>
        </div>
      </td>
    </tr>
  );
}

function TabVolumeControl({ tab }: { tab: chrome.tabs.Tab }) {
  if (!tab.audible) return null;
  const isMuted = tab.mutedInfo?.muted;

  function toggleMuted() {
    if (tab.id == null) return;
    chrome.tabs.update(tab.id, { muted: !isMuted });
  }

  return (
    <Button
      active={isMuted}
      className="rounded-circle"
      disabled={tab.id == null}
      // @ts-expect-error "xs" not in type and not is not extensible.
      size="xs"
      title={
        isMuted
          ? chrome.i18n.getMessage("tabLock_unmuteSite")
          : chrome.i18n.getMessage("tabLock_muteSite")
      }
      variant="outline-secondary"
      onClick={toggleMuted}
    >
      {isMuted ? <i className="fas fa-volume-mute" /> : <i className="fas fa-volume-up" />}
    </Button>
  );
}

function TabLockContent({
  hasPausedAt,
  isBrowserIdle,
  isOutsideActiveHours,
  isTabActive,
  staleAfterMs,
  timerFrozen,
  timerPausingRule,
  tabLockStatus,
  tabsWillAutoClose,
  timeRemaining,
  windowLocked,
}: {
  hasPausedAt: boolean;
  isBrowserIdle: boolean;
  isOutsideActiveHours: boolean;
  isTabActive: boolean;
  staleAfterMs: number;
  timerFrozen: boolean;
  timerPausingRule: TabRule | null;
  tabLockStatus: TabLockStatus;
  tabsWillAutoClose: boolean;
  timeRemaining: number;
  windowLocked: boolean;
}) {
  const { data: syncPersistData } = useStorageSyncPersistQuery();
  const paused = syncPersistData?.paused;

  if (tabLockStatus.locked) {
    let reason: React.ReactNode;
    switch (tabLockStatus.reason) {
      case "manual":
        reason = chrome.i18n.getMessage("tabLock_lockedReason_locked");
        break;
      case "rule":
        reason = <RuleLockedReason rule={tabLockStatus.rule} />;
        break;
      case "window":
        reason = chrome.i18n.getMessage("tabLock_lockedReason_window");
        break;
      default:
        tabLockStatus satisfies never;
    }

    return <span className={isTabActive ? undefined : "text-muted"}>{reason}</span>;
  } else {
    let timeLeftContent;
    if (windowLocked) {
      timeLeftContent = chrome.i18n.getMessage("tabLock_lockedReason_window");
    } else if (!Number.isFinite(timeRemaining)) {
      // No rule makes this tab stale, so it has no countdown.
      timeLeftContent = null;
    } else if (timerFrozen) {
      timeLeftContent = (
        <OverlayTrigger
          overlay={<Tooltip>{chrome.i18n.getMessage("tabLock_timerFrozen_tooltip")}</Tooltip>}
        >
          <span>
            <i className="text-primary fas fa-snowflake" />{" "}
            <time className="font-monospace">{formatSecondsToDhms(staleAfterMs / 1000)}</time>
          </span>
        </OverlayTrigger>
      );
    } else if (hasPausedAt) {
      timeLeftContent = <PausedTimeRemaining timeRemaining={timeRemaining} />;
    } else if (paused) {
      // Paused from another browser, so there is no `pausedAt` here to calculate time remaining
      timeLeftContent = chrome.i18n.getMessage("tabLock_lockedReason_paused");
    } else if (isOutsideActiveHours) {
      timeLeftContent = <OutsideActiveHoursTimeRemaining timeRemaining={timeRemaining} />;
    } else if (isBrowserIdle) {
      timeLeftContent = <IdleTimeRemaining timeRemaining={timeRemaining} />;
    } else if (timerPausingRule != null) {
      timeLeftContent = (
        <RulePausedTimeRemaining rule={timerPausingRule} timeRemaining={timeRemaining} />
      );
    } else if (timeRemaining <= 0 && tabsWillAutoClose) {
      // Countdown finished and tabs are eligible to close — waiting for the background interval.
      timeLeftContent = <time className="font-monospace">{formatSecondsToDhms(0)}</time>;
    } else if (timeRemaining <= 0 && !tabsWillAutoClose) {
      // Countdown finished but minTabs is holding this tab open.
      timeLeftContent = (
        <OverlayTrigger
          overlay={<Tooltip>{chrome.i18n.getMessage("tabLock_overdueTooltip")}</Tooltip>}
        >
          <span>
            <small className="fas fa-hourglass text-warning" />{" "}
            <time className="font-monospace">{formatSecondsToDhms(0)}</time>
          </span>
        </OverlayTrigger>
      );
    } else {
      timeLeftContent = (
        <time className="font-monospace">{formatSecondsToDhms(timeRemaining)}</time>
      );
    }

    return timeLeftContent;
  }
}

function RuleLockedReason({ rule }: { rule: TabRule }) {
  if (rule.then.action === "pauseTimers") {
    return (
      <abbr title={describeRule(rule)}>
        <i className="fas fa-pause me-1" />
        {chrome.i18n.getMessage("tabLock_lockedStatus_pausingTimers")}
      </abbr>
    );
  }

  if (rule.when.length > 1) {
    return (
      <abbr title={describeRule(rule)}>
        {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
      </abbr>
    );
  }

  if (rule.when.length === 0) {
    return (
      <abbr title={chrome.i18n.getMessage("tabLock_lockedReason_else")}>
        {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
      </abbr>
    );
  }

  const [condition] = rule.when;
  switch (rule.when.length === 1 ? condition.type : null) {
    case "appWindow":
      return (
        <abbr title={chrome.i18n.getMessage("tabLock_lockedReason_appWindow")}>
          {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
        </abbr>
      );
    case "audible":
      return (
        <abbr title={chrome.i18n.getMessage("tabLock_lockedReason_audible")}>
          {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
        </abbr>
      );
    case "groupId":
      if (condition.type === "groupId" && condition.op === "none")
        return (
          <abbr title={describeCondition(condition)}>
            {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
          </abbr>
        );
      return chrome.i18n.getMessage("tabLock_lockedReason_group");
    case "pinned":
      return chrome.i18n.getMessage("tabLock_lockedReason_pinned");
    case "groupTitle":
    case "title":
      return (
        <abbr title={describeCondition(condition)}>
          {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
        </abbr>
      );
    case "url":
      return (
        <abbr
          title={chrome.i18n.getMessage(
            "tabLock_lockedReason_matches",
            condition.type === "url" ? condition.value : "",
          )}
        >
          {chrome.i18n.getMessage("tabLock_lockedStatus_autolocked")}
        </abbr>
      );
    default:
      return chrome.i18n.getMessage("tabLock_lockedStatus_autolocked");
  }
}

function describeRule(rule: TabRule): string {
  if (rule.when.length === 0) return chrome.i18n.getMessage("tabLock_lockedReason_else");
  const join = chrome.i18n
    .getMessage(rule.match === "some" ? "options_tabRules_or" : "options_tabRules_and")
    .toLocaleUpperCase();
  return rule.when.map(describeCondition).join(` ${join} `);
}

function describeCondition(condition: TabCondition): string {
  switch (condition.type) {
    case "groupTitle":
      return chrome.i18n.getMessage(
        "options_tabRules_condition_groupTitleIncludes",
        condition.value,
      );
    case "title":
      return chrome.i18n.getMessage("options_tabRules_condition_titleIncludes", condition.value);
    case "url":
      return chrome.i18n.getMessage("options_tabRules_condition_urlIncludes", condition.value);
    case "appWindow":
      return chrome.i18n.getMessage("options_tabRules_condition_appWindow");
    case "current":
      return chrome.i18n.getMessage("options_tabRules_condition_current");
    case "audible":
      return chrome.i18n.getMessage("options_tabRules_condition_audible");
    case "groupId":
      return chrome.i18n.getMessage(
        condition.op === "none"
          ? "options_tabRules_condition_notGrouped"
          : "options_tabRules_condition_grouped",
      );
    case "pinned":
      return chrome.i18n.getMessage("options_tabRules_condition_pinned");
    default:
      condition satisfies never;
      return "";
  }
}

function PausedTimeRemaining({ timeRemaining }: { timeRemaining: number }) {
  return (
    <OverlayTrigger
      overlay={<Tooltip>{chrome.i18n.getMessage("tabLock_timerPaused_tooltip")}</Tooltip>}
    >
      <span>
        <i className="text-warning opacity-50 fas fa-pause" />{" "}
        <time className="font-monospace">{formatSecondsToDhms(Math.max(0, timeRemaining))}</time>
      </span>
    </OverlayTrigger>
  );
}

function OutsideActiveHoursTimeRemaining({ timeRemaining }: { timeRemaining: number }) {
  return (
    <OverlayTrigger
      overlay={
        <Tooltip>{chrome.i18n.getMessage("tabLock_timerOutsideActiveHours_tooltip")}</Tooltip>
      }
    >
      <span>
        <i className="text-warning opacity-50 fas fa-moon" />{" "}
        <time className="font-monospace">{formatSecondsToDhms(Math.max(0, timeRemaining))}</time>
      </span>
    </OverlayTrigger>
  );
}

function RulePausedTimeRemaining({
  rule,
  timeRemaining,
}: {
  rule: TabRule;
  timeRemaining: number;
}) {
  return (
    <OverlayTrigger
      overlay={
        <Tooltip>
          {chrome.i18n.getMessage("tabLock_timerRulePaused_tooltip", describeRule(rule))}
        </Tooltip>
      }
    >
      <span>
        <i className="text-warning opacity-50 fas fa-pause" />{" "}
        <time className="font-monospace">{formatSecondsToDhms(Math.max(0, timeRemaining))}</time>
      </span>
    </OverlayTrigger>
  );
}

function IdleTimeRemaining({ timeRemaining }: { timeRemaining: number }) {
  return (
    <OverlayTrigger
      overlay={<Tooltip>{chrome.i18n.getMessage("tabLock_timerIdle_tooltip")}</Tooltip>}
    >
      <span>
        <i className="text-warning opacity-50 fas fa-clock" />{" "}
        <time className="font-monospace">{formatSecondsToDhms(Math.max(0, timeRemaining))}</time>
      </span>
    </OverlayTrigger>
  );
}

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
function formatSecondsToDhms(seconds: number) {
  const days = Math.floor(seconds / SECONDS_PER_DAY);
  const daysRemainder = seconds % SECONDS_PER_DAY;
  const hours = Math.floor(daysRemainder / SECONDS_PER_HOUR);
  const hoursRemainder = seconds % SECONDS_PER_HOUR;
  const minutes = Math.floor(hoursRemainder / 60);
  const s = Math.floor(hoursRemainder % 60);
  const dDisplay = days > 0 ? `${days}:` : "";
  const hDisplay = days > 0 || hours > 0 ? `${zeropad(hours)}:` : "";
  return `${dDisplay}${hDisplay}${zeropad(minutes)}:${zeropad(s)}`;
}

function zeropad(num: number): string {
  return num < 10 ? `0${num}` : String(num);
}
