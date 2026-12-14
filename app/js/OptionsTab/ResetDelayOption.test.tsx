import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ResetDelayOption from "./ResetDelayOption";

const mockState: { settings: Record<string, unknown> } = vi.hoisted(() => ({ settings: {} }));
vi.mock("../useSetting", () => ({ default: (key: string) => mockState.settings[key] }));

function secondsInput(): HTMLInputElement {
  return screen.getByRole("spinbutton") as HTMLInputElement;
}

beforeEach(() => {
  mockState.settings = { debounceOnActivated: true, debounceOnActivatedSeconds: 1 };
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

describe("ResetDelayOption", () => {
  test("shows the saved delay", () => {
    mockState.settings.debounceOnActivatedSeconds = 30;
    render(<ResetDelayOption onSaveSetting={vi.fn()} />);
    expect((screen.getByRole("switch") as HTMLInputElement).checked).toBe(true);
    expect(secondsInput().value).toBe("30");
    expect(secondsInput().disabled).toBe(false);
  });

  test("disables the delay while timers reset right away", () => {
    mockState.settings.debounceOnActivated = false;
    render(<ResetDelayOption onSaveSetting={vi.fn()} />);
    expect((screen.getByRole("switch") as HTMLInputElement).checked).toBe(false);
    expect(secondsInput().disabled).toBe(true);
  });

  test("saves the switch", () => {
    const onSaveSetting = vi.fn();
    render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onSaveSetting).toHaveBeenCalledWith("debounceOnActivated", false);
  });

  test("saves a whole number of seconds as a number", () => {
    const onSaveSetting = vi.fn();
    render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(secondsInput(), { target: { value: "15" } });
    expect(onSaveSetting).toHaveBeenCalledWith("debounceOnActivatedSeconds", 15);
  });

  test.each(["", "0", "-5", "2.5"])("does not save %j and restores the saved delay", (value) => {
    const onSaveSetting = vi.fn();
    render(<ResetDelayOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(secondsInput(), { target: { value } });
    expect(onSaveSetting).not.toHaveBeenCalled();
    expect(secondsInput().value).toBe(value);

    fireEvent.blur(secondsInput());
    expect(secondsInput().value).toBe("1");
  });
});
