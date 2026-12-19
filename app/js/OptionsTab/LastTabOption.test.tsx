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
  test("shows the two behaviors with the saved one selected", () => {
    mockSettings.lastTabBehavior = "newTab";
    render(<LastTabOption onSaveSetting={vi.fn()} />);
    expect(
      screen.getByRole("combobox", { name: "options_option_lastTabBehavior_label" }),
    ).toHaveProperty("value", "newTab");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "options_option_lastTabBehavior_option_closeWindow",
      "options_option_lastTabBehavior_option_newTab",
    ]);
  });

  test("saves the chosen behavior", () => {
    const onSaveSetting = vi.fn();
    const { rerender } = render(<LastTabOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "newTab" } });
    mockSettings.lastTabBehavior = "newTab";
    rerender(<LastTabOption onSaveSetting={onSaveSetting} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "closeWindow" } });
    expect(onSaveSetting.mock.calls).toEqual([
      ["lastTabBehavior", "newTab"],
      ["lastTabBehavior", "closeWindow"],
    ]);
  });
});
