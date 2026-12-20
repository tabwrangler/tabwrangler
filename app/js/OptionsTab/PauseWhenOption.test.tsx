import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PauseWhenOption from "./PauseWhenOption";

const mockState: { hasIdlePermission: boolean; settings: Record<string, unknown> } = vi.hoisted(
  () => ({ hasIdlePermission: false, settings: {} }),
);
vi.mock("../useSetting", () => ({ default: (key: string) => mockState.settings[key] }));
vi.mock("../api/useIdlePermissionQuery", () => ({
  default: () => ({ data: mockState.hasIdlePermission }),
}));

const permissions = { remove: vi.fn(), request: vi.fn() };

function pressed(): string[] {
  return screen
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent ?? "");
}

beforeEach(() => {
  mockState.hasIdlePermission = false;
  mockState.settings = { pauseWhenIdle: false, pauseWhenInBackground: false };
  permissions.remove.mockResolvedValue(true);
  permissions.request.mockResolvedValue(true);
  // jest-webextension-mock has no permissions.
  Object.assign(chrome, { permissions });
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

describe("PauseWhenOption", () => {
  test("is off until the computer's idle state may be read", () => {
    mockState.settings.pauseWhenIdle = true;
    render(<PauseWhenOption onSaveSetting={vi.fn()} />);
    expect(pressed()).toEqual(["options_option_pauseWhen_off"]);
  });

  test("shows the level in effect and how often it pauses", () => {
    mockState.hasIdlePermission = true;
    mockState.settings.pauseWhenIdle = true;
    const { rerender } = render(<PauseWhenOption onSaveSetting={vi.fn()} />);
    expect(pressed()).toEqual(["options_option_pauseWhen_computerIdle"]);
    expect(screen.getByText("options_option_pauseWhen_computerIdle_help")).toBeTruthy();

    mockState.settings.pauseWhenInBackground = true;
    rerender(<PauseWhenOption onSaveSetting={vi.fn()} />);
    expect(pressed()).toEqual(["options_option_pauseWhen_browserIdle"]);
    expect(screen.getByText("options_option_pauseWhen_browserIdle_help")).toBeTruthy();
  });

  test("pauses for an idle browser and an idle computer together", async () => {
    const onSaveSetting = vi.fn();
    render(<PauseWhenOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByText("options_option_pauseWhen_browserIdle"));
    await waitFor(() => expect(onSaveSetting).toHaveBeenCalledTimes(2));
    expect(permissions.request).toHaveBeenCalledWith({ permissions: ["idle"] });
    expect(onSaveSetting).toHaveBeenCalledWith("pauseWhenIdle", true);
    expect(onSaveSetting).toHaveBeenCalledWith("pauseWhenInBackground", true);
  });

  test("pauses for an idle computer only", async () => {
    mockState.hasIdlePermission = true;
    mockState.settings = { pauseWhenIdle: true, pauseWhenInBackground: true };
    const onSaveSetting = vi.fn();
    render(<PauseWhenOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByText("options_option_pauseWhen_computerIdle"));
    await waitFor(() => expect(onSaveSetting).toHaveBeenCalledTimes(2));
    expect(onSaveSetting).toHaveBeenCalledWith("pauseWhenIdle", true);
    expect(onSaveSetting).toHaveBeenCalledWith("pauseWhenInBackground", false);
  });

  test("changes nothing when the permission is declined", async () => {
    permissions.request.mockResolvedValue(false);
    const onSaveSetting = vi.fn();
    render(<PauseWhenOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByText("options_option_pauseWhen_computerIdle"));
    await waitFor(() => expect(permissions.request).toHaveBeenCalled());
    expect(onSaveSetting).not.toHaveBeenCalled();
  });

  test("turns both off and gives the permission back", async () => {
    mockState.hasIdlePermission = true;
    mockState.settings = { pauseWhenIdle: true, pauseWhenInBackground: true };
    const onSaveSetting = vi.fn();
    render(<PauseWhenOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByText("options_option_pauseWhen_off"));
    await waitFor(() => expect(permissions.remove).toHaveBeenCalledWith({ permissions: ["idle"] }));
    expect(onSaveSetting).toHaveBeenCalledWith("pauseWhenIdle", false);
    expect(onSaveSetting).toHaveBeenCalledWith("pauseWhenInBackground", false);
  });
});
