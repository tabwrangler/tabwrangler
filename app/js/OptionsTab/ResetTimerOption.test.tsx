import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ResetTimerOption from "./ResetTimerOption";

const mockState: { settings: Record<string, unknown> } = vi.hoisted(() => ({ settings: {} }));
vi.mock("../useSetting", () => ({ default: (key: string) => mockState.settings[key] }));

function pressed(): string[] {
  return screen
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent ?? "");
}

beforeEach(() => {
  mockState.settings = { debounceOnActivated: true };
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

describe("ResetTimerOption", () => {
  test("shows the choice in effect", () => {
    const { rerender } = render(<ResetTimerOption onSaveSetting={vi.fn()} />);
    expect(pressed()).toEqual(["options_option_resetTimer_afterOneSecond"]);

    mockState.settings.debounceOnActivated = false;
    rerender(<ResetTimerOption onSaveSetting={vi.fn()} />);
    expect(pressed()).toEqual(["options_option_resetTimer_immediately"]);
  });

  test("resets timers immediately", () => {
    const onSaveSetting = vi.fn();
    render(<ResetTimerOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByText("options_option_resetTimer_immediately"));
    expect(onSaveSetting).toHaveBeenCalledWith("debounceOnActivated", false);
  });

  test("resets timers after 1 second", () => {
    mockState.settings.debounceOnActivated = false;
    const onSaveSetting = vi.fn();
    render(<ResetTimerOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByText("options_option_resetTimer_afterOneSecond"));
    expect(onSaveSetting).toHaveBeenCalledWith("debounceOnActivated", true);
  });
});
