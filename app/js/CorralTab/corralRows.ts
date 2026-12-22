import { TabWithIndex } from "../types";

export type CorralRow =
  | { type: "day"; day: Date }
  // `tabIndex` is the position among the visible tabs, not counting day headers
  | { type: "tab"; tabIndex: number; tabWithIndex: TabWithIndex };

/**
 * Builds the rows of the Tab Corral. When grouping by day, `tabs` must be sorted by closing time;
 * a header row precedes the first tab of each local calendar day.
 */
export function getCorralRows(tabs: TabWithIndex[], groupByDay: boolean): CorralRow[] {
  const rows: CorralRow[] = [];
  let currentDay: string | null = null;
  tabs.forEach((tabWithIndex, tabIndex) => {
    if (groupByDay) {
      // @ts-expect-error `closedAt` is a TW expando property on tabs
      const day = new Date(tabWithIndex.tab.closedAt);
      const dayKey = day.toDateString();
      // Imported tabs are not guaranteed to have a valid `closedAt`
      if (!Number.isNaN(day.getTime()) && dayKey !== currentDay) {
        rows.push({ type: "day", day });
        currentDay = dayKey;
      }
    }
    rows.push({ type: "tab", tabIndex, tabWithIndex });
  });
  return rows;
}

export function formatDay(day: Date, now = new Date()): string {
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(day);
  if (day.toDateString() === now.toDateString())
    return chrome.i18n.getMessage("corral_dayToday", date);

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day.toDateString() === yesterday.toDateString())
    return chrome.i18n.getMessage("corral_dayYesterday", date);

  return date;
}
