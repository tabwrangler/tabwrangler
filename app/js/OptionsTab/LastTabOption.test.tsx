import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import LastTabOption from "./LastTabOption";

const mockSettings: Record<string, unknown> = vi.hoisted(() => ({}));
vi.mock("../useSetting", () => ({
  default: (key: string) => mockSettings[key],
}));

beforeEach(() => {
  Object.assign(mockSettings, { lastTabBehavior: "closeWindow" });
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

describe("LastTabOption", () => {
  test("shows one switch, off for closeWindow", () => {
    render(<LastTabOption onSaveSetting={vi.fn()} />);
    expect(screen.queryAllByRole("radio")).toEqual([]);
    expect(
      screen.getByRole("switch", { name: "options_option_lastTabBehavior_label" }),
    ).toHaveProperty("checked", false);
    expect(screen.queryByText("options_option_lastTabBehavior_help")).toBeNull();
  });

  test("shows the switch on for newTab", () => {
    mockSettings.lastTabBehavior = "newTab";
    render(<LastTabOption onSaveSetting={vi.fn()} />);
    expect(screen.getByRole("switch")).toHaveProperty("checked", true);
  });

  test("saves newTab when turned on and closeWindow when turned off", () => {
    const onSaveSetting = vi.fn();
    const { rerender } = render(<LastTabOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByRole("switch"));
    mockSettings.lastTabBehavior = "newTab";
    rerender(<LastTabOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onSaveSetting.mock.calls).toEqual([
      ["lastTabBehavior", "newTab"],
      ["lastTabBehavior", "closeWindow"],
    ]);
  });
});
