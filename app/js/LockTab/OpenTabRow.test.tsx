import { describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ALWAYS_ACTIVE_HOURS } from "../activeHours";
import OpenTabRow from "./OpenTabRow";
import { UseNowContext } from "./LockTab";
import settings from "../settings";

vi.mock("../TabFavicon", () => ({ default: () => null }));
vi.mock("../api/usePauseTimesQuery", () => ({ default: () => ({ data: {} }) }));
vi.mock("../storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../storage")>()),
  useStorageSyncPersistQuery: () => ({ data: { paused: false } }),
}));
vi.mock("../useSetting", () => ({ default: () => ALWAYS_ACTIVE_HOURS }));
vi.mock("../useTabLockStatus", () => ({
  default: () => ({ locked: false }),
  useGetTabLockStatus: () => () => ({ locked: false }),
}));

const NOW = 1_000_000;

function renderRow(isInLastFocusedWindow: boolean) {
  vi.spyOn(settings, "stayOpen").mockReturnValue(10_000);
  render(
    <UseNowContext.Provider value={NOW}>
      <table>
        <tbody>
          <OpenTabRow
            isInLastFocusedWindow={isInLastFocusedWindow}
            onToggleTab={vi.fn()}
            outsideActiveHours={false}
            tab={{ active: true, id: 1, title: "Tab", windowId: 1 } as chrome.tabs.Tab}
            tabTime={NOW - 4_000}
            tabsWillAutoClose
            windowId={1}
            windowLocked={false}
          />
        </tbody>
      </table>
    </UseNowContext.Provider>,
  );
}

describe("OpenTabRow", () => {
  test("shows the last focused window's active tab as frozen between background checks", () => {
    renderRow(true);
    expect(document.querySelector(".fa-snowflake")).not.toBeNull();
    expect(screen.getByText("00:10")).toBeTruthy();
  });

  test("counts down active tabs in other windows", () => {
    renderRow(false);
    expect(document.querySelector(".fa-snowflake")).toBeNull();
    expect(screen.getByText("00:06")).toBeTruthy();
  });
});
