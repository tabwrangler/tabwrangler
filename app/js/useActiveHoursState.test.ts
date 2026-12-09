import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type DayOfWeek } from "./activeHours";
import useActiveHoursState from "./useActiveHoursState";

const mockSettings: Record<string, unknown> = vi.hoisted(() => ({}));
vi.mock("./useSetting", () => ({
  default: (key: string) => mockSettings[key],
}));

const MINUTE_MS = 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  mockSettings.activeHours = ([1, 2, 3, 4, 5] as DayOfWeek[]).map((dayOfWeek) => ({
    dayOfWeek,
    startMinute: 9 * 60,
    endMinute: 17 * 60,
  }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useActiveHoursState", () => {
  test("changes when active hours end", () => {
    vi.setSystemTime(new Date("2026-10-07T16:00"));
    const { result } = renderHook(() => useActiveHoursState());
    expect(result.current.active).toBe(true);

    act(() => vi.advanceTimersByTime(60 * MINUTE_MS));
    expect(result.current.active).toBe(false);
  });

  test("still changes when its timer fires early because the clock was set back", () => {
    vi.setSystemTime(new Date("2026-10-07T16:00"));
    const { result } = renderHook(() => useActiveHoursState());
    act(() => vi.advanceTimersByTime(0));

    vi.setSystemTime(new Date("2026-10-07T15:59"));
    act(() => vi.advanceTimersByTime(60 * MINUTE_MS));
    expect(result.current.active).toBe(true);

    act(() => vi.advanceTimersByTime(MINUTE_MS));
    expect(result.current.active).toBe(false);
  });
});
