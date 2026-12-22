import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import useDraftInput from "./useDraftInput";

function NumberInput({
  onCommit,
  revertWhenEmpty,
  value,
}: {
  onCommit: (value: number) => void;
  revertWhenEmpty?: boolean;
  value: number;
}) {
  return (
    <input
      aria-label="count"
      type="number"
      {...useDraftInput(value, onCommit, { revertWhenEmpty })}
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useDraftInput", () => {
  test("commits 0 for a cleared field", () => {
    const onCommit = vi.fn();
    render(<NumberInput onCommit={onCommit} value={20} />);
    const input = screen.getByLabelText("count");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(0);
  });

  describe("with revertWhenEmpty", () => {
    test("goes back to the value for a cleared field on blur", () => {
      const onCommit = vi.fn();
      render(<NumberInput onCommit={onCommit} revertWhenEmpty value={20} />);
      const input = screen.getByLabelText("count");
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.blur(input);
      expect(onCommit).not.toHaveBeenCalled();
      expect((input as HTMLInputElement).value).toBe("20");
    });

    test("leaves a cleared field alone while typing", () => {
      const onCommit = vi.fn();
      render(<NumberInput onCommit={onCommit} revertWhenEmpty value={20} />);
      const input = screen.getByLabelText("count");
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "" } });
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(onCommit).not.toHaveBeenCalled();
      expect((input as HTMLInputElement).value).toBe("");
    });

    test("commits a typed number", () => {
      const onCommit = vi.fn();
      render(<NumberInput onCommit={onCommit} revertWhenEmpty value={20} />);
      const input = screen.getByLabelText("count");
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "5" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onCommit).toHaveBeenCalledWith(5);
    });
  });
});
