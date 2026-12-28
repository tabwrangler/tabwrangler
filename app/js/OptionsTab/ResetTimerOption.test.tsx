import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ResetTimerOption from "./ResetTimerOption";

const mockState: { settings: Record<string, unknown> } = vi.hoisted(() => ({ settings: {} }));
vi.mock("../useSetting", () => ({ default: (key: string) => mockState.settings[key] }));

const onSaveSetting = vi.fn((key: string, value: unknown) => {
  mockState.settings[key] = value;
});

function pressed(): string[] {
  return screen
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent ?? "");
}

function choose(choice: string) {
  fireEvent.click(screen.getByText(`options_option_resetTimer_${choice}`));
}

function secondsInput(): HTMLInputElement {
  return screen.getByRole("spinbutton") as HTMLInputElement;
}

function renderWithSeconds(seconds: number) {
  mockState.settings.debounceOnActivatedSeconds = seconds;
  return render(<ResetTimerOption onSaveSetting={onSaveSetting} />);
}

beforeEach(() => {
  mockState.settings = {};
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ResetTimerOption", () => {
  test.each([
    [0, "immediately"],
    [1, "afterOneSecond"],
  ])("shows a delay of %j without the seconds input", (seconds, choice) => {
    renderWithSeconds(seconds);
    expect(pressed()).toEqual([`options_option_resetTimer_${choice}`]);
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  test("shows any other delay as custom", () => {
    renderWithSeconds(30);
    expect(pressed()).toEqual(["options_option_resetTimer_custom"]);
    expect(secondsInput().value).toBe("30");
  });

  test.each([
    ["After $1 seconds", "After", "seconds"],
    ["$1 秒後", undefined, "秒後"],
    ["Seconds: $1", "Seconds:", undefined],
  ])("puts the input where %j has the number", (message, before, after) => {
    Object.assign(chrome.i18n, {
      getMessage: (key: string, substitution: string) =>
        key === "options_option_resetTimer_afterSeconds"
          ? message.replace("$1", substitution)
          : key,
    });
    renderWithSeconds(30);
    expect(secondsInput().previousElementSibling?.textContent).toBe(before);
    expect(secondsInput().nextElementSibling?.textContent).toBe(after);
  });

  test("resets timers immediately", () => {
    renderWithSeconds(1);
    choose("immediately");
    expect(onSaveSetting.mock.calls).toEqual([["debounceOnActivatedSeconds", 0]]);
  });

  test("resets timers after 1 second", () => {
    renderWithSeconds(30);
    choose("afterOneSecond");
    expect(onSaveSetting.mock.calls).toEqual([["debounceOnActivatedSeconds", 1]]);
    expect(pressed()).toEqual(["options_option_resetTimer_afterOneSecond"]);
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  test.each([0, 1])("reveals the seconds input for custom, from %j", (seconds) => {
    renderWithSeconds(seconds);
    choose("custom");
    expect(pressed()).toEqual(["options_option_resetTimer_custom"]);
    expect(secondsInput().value).toBe("1");
    expect(mockState.settings.debounceOnActivatedSeconds).toBe(1);
  });

  test("goes back to the previous custom delay", () => {
    renderWithSeconds(30);
    choose("immediately");
    choose("custom");
    expect(onSaveSetting).toHaveBeenLastCalledWith("debounceOnActivatedSeconds", 30);
    expect(secondsInput().value).toBe("30");
  });

  test("saves only the last number typed", () => {
    vi.useFakeTimers();
    renderWithSeconds(5);
    fireEvent.change(secondsInput(), { target: { value: "3" } });
    fireEvent.change(secondsInput(), { target: { value: "30" } });
    expect(onSaveSetting).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_000);
    expect(onSaveSetting.mock.calls).toEqual([["debounceOnActivatedSeconds", 30]]);
  });

  test("keeps the input when 1 second is typed", () => {
    renderWithSeconds(30);
    fireEvent.change(secondsInput(), { target: { value: "1" } });
    fireEvent.blur(secondsInput());
    expect(onSaveSetting.mock.calls).toEqual([["debounceOnActivatedSeconds", 1]]);
    expect(pressed()).toEqual(["options_option_resetTimer_custom"]);
  });

  test.each(["", "0", "-5"])("does not save %j and restores the saved delay", (value) => {
    renderWithSeconds(30);
    fireEvent.change(secondsInput(), { target: { value } });
    fireEvent.blur(secondsInput());
    expect(onSaveSetting).not.toHaveBeenCalled();
    expect(secondsInput().value).toBe("30");
  });
});
