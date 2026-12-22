import { beforeEach, describe, expect, test, vi } from "vitest";
import { formatDay, getCorralRows } from "./corralRows";
import { TabWithIndex } from "../types";

function closedTab(index: number, closedAt: Date | undefined): TabWithIndex {
  return { index, tab: { closedAt: closedAt?.getTime(), id: index } as unknown as chrome.tabs.Tab };
}

function summarize(rows: ReturnType<typeof getCorralRows>) {
  return rows.map((row) => (row.type === "day" ? row.day.getDate() : `tab ${row.tabIndex}`));
}

describe("getCorralRows", () => {
  const tabs = [
    closedTab(7, new Date(2026, 11, 22, 0, 0)),
    closedTab(6, new Date(2026, 11, 21, 23, 59)),
    closedTab(5, new Date(2026, 11, 21, 0, 0)),
    closedTab(4, new Date(2026, 10, 21, 12, 0)),
  ];

  test("puts a header before the first tab of each local day", () => {
    expect(summarize(getCorralRows(tabs, true))).toEqual([
      22,
      "tab 0",
      21,
      "tab 1",
      "tab 2",
      21,
      "tab 3",
    ]);
  });

  test("has no headers when not grouping", () => {
    expect(summarize(getCorralRows(tabs, false))).toEqual(["tab 0", "tab 1", "tab 2", "tab 3"]);
  });

  test("has no rows without tabs", () => {
    expect(getCorralRows([], true)).toEqual([]);
  });

  test("keeps tabs without a closing time and adds no header for them", () => {
    expect(summarize(getCorralRows([tabs[0], closedTab(1, undefined)], true))).toEqual([
      22,
      "tab 0",
      "tab 1",
    ]);
  });
});

describe("formatDay", () => {
  beforeEach(() => {
    vi.mocked(chrome.i18n.getMessage).mockImplementation(
      (key: string, date?: unknown) => `${key}: ${date}`,
    );
  });

  // The first of a month, so yesterday is in the previous month
  const now = new Date(2026, 11, 1, 9, 0);

  test("labels today and yesterday", () => {
    expect(formatDay(new Date(2026, 11, 1, 0, 0), now)).toMatch(/^corral_dayToday: .*2026/);
    expect(formatDay(new Date(2026, 10, 30, 23, 59), now)).toMatch(/^corral_dayYesterday: .*2026/);
  });

  test("shows only the date for other days", () => {
    expect(formatDay(new Date(2026, 10, 29, 12, 0), now)).not.toContain("corral_day");
    expect(formatDay(new Date(2025, 11, 1, 9, 0), now)).not.toContain("corral_day");
  });
});
