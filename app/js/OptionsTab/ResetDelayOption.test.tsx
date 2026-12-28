import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ResetDelayOption from "./ResetDelayOption";

const mockState: { settings: Record<string, unknown> } = vi.hoisted(() => ({ settings: {} }));
vi.mock("../useSetting", () => ({ default: (key: string) => mockState.settings[key] }));

function secondsInput(): HTMLInputElement {
  return screen.getByRole("spinbutton") as HTMLInputElement;
}

function delaySwitch(): HTMLInputElement {
  return screen.getByRole("switch") as HTMLInputElement;
}

beforeEach(() => {
  mockState.settings = { debounceOnActivatedSeconds: 1 };
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ResetDelayOption", () => {
  test("shows the saved delay", () => {
    mockState.settings.debounceOnActivatedSeconds = 30;
    render(<ResetDelayOption onSaveSetting={vi.fn()} />);
    expect(delaySwitch().checked).toBe(true);
    expect(secondsInput().value).toBe("30");
    expect(secondsInput().disabled).toBe(false);
  });

  test("disables the delay while timers reset right away", () => {
    mockState.settings.debounceOnActivatedSeconds = 0;
    render(<ResetDelayOption onSaveSetting={vi.fn()} />);
    expect(delaySwitch().checked).toBe(false);
    expect(secondsInput().disabled).toBe(true);
  });

  test("saves 0 when switched off and the previous delay when switched on again", () => {
    mockState.settings.debounceOnActivatedSeconds = 30;
    const onSaveSetting = vi.fn();
    const { rerender } = render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(delaySwitch());
    expect(onSaveSetting).toHaveBeenLastCalledWith("debounceOnActivatedSeconds", 0);

    mockState.settings.debounceOnActivatedSeconds = 0;
    rerender(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    expect(secondsInput().value).toBe("30");
    fireEvent.click(delaySwitch());
    expect(onSaveSetting).toHaveBeenLastCalledWith("debounceOnActivatedSeconds", 30);
  });

  test("saves only the last number typed", () => {
    vi.useFakeTimers();
    const onSaveSetting = vi.fn();
    render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(secondsInput(), { target: { value: "3" } });
    fireEvent.change(secondsInput(), { target: { value: "30" } });
    expect(onSaveSetting).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_000);
    expect(onSaveSetting.mock.calls).toEqual([["debounceOnActivatedSeconds", 30]]);
  });

  test("saves on blur", () => {
    const onSaveSetting = vi.fn();
    render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(secondsInput(), { target: { value: "15" } });
    fireEvent.blur(secondsInput());
    expect(onSaveSetting.mock.calls).toEqual([["debounceOnActivatedSeconds", 15]]);
  });

  test.each(["", "0", "-5"])("does not save %j and restores the saved delay", (value) => {
    const onSaveSetting = vi.fn();
    render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(secondsInput(), { target: { value } });
    fireEvent.blur(secondsInput());
    expect(onSaveSetting).not.toHaveBeenCalled();
    expect(secondsInput().value).toBe("1");
  });
});
