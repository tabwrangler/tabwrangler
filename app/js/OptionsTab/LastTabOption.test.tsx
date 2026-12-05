import { fireEvent, render, screen } from "@testing-library/react";
import LastTabOption from "./LastTabOption";

const mockSettings: Record<string, unknown> = {};
jest.mock("../useSetting", () => (key: string) => mockSettings[key]);

beforeEach(() => {
  Object.assign(mockSettings, { lastTabBehavior: "closeWindow" });
  Object.assign(chrome.i18n, { getMessage: (key: string) => key });
});

describe("LastTabOption", () => {
  test("shows the two choices as radio buttons, with the saved one checked", () => {
    mockSettings.lastTabBehavior = "newTab";
    render(<LastTabOption onSaveSetting={jest.fn()} />);
    const radios = screen.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).value);
    expect(radios).toEqual(["closeWindow", "newTab"]);
    expect(screen.getByRole("radio", { checked: true })).toHaveProperty("value", "newTab");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  test("saves the radio at once", () => {
    const onSaveSetting = jest.fn();
    render(<LastTabOption onSaveSetting={onSaveSetting} />);
    fireEvent.click(screen.getAllByRole("radio")[1]);
    expect(onSaveSetting.mock.calls).toEqual([["lastTabBehavior", "newTab"]]);
  });
});
