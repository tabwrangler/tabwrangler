import { ToastPortal, ToastPortalProvider, useToasts } from "./ToastPortal";
import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import Toast from "./Toast";

function Tab() {
  const toasts = useToasts();
  return (
    <>
      <button
        onClick={() => {
          toasts.show("shared", { children: <Toast.Body>shared toast</Toast.Body> });
        }}
      >
        show
      </button>
      <button
        onClick={() => {
          toasts.showError("error", "title", new Error("first"));
          toasts.showError("error", "title", new Error("second"));
        }}
      >
        fail
      </button>
      <ToastPortal>
        <Toast>
          <Toast.Body>own toast</Toast.Body>
        </Toast>
      </ToastPortal>
    </>
  );
}

function renderTab() {
  // jsdom has no Web Animations API; reduced motion skips the animations.
  window.matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
  return render(<Tab />, { wrapper: ToastPortalProvider });
}

test("only shared toasts outlive the component that shows them", () => {
  const { rerender } = renderTab();
  fireEvent.click(screen.getByText("show"));
  const shared = screen.getByText("shared toast");
  const own = screen.getByText("own toast");
  expect(shared.compareDocumentPosition(own)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  rerender(<div />);
  expect(screen.getByText("shared toast")).toBeTruthy();
  expect(screen.queryByText("own toast")).toBeNull();
});

test("collects errors in one toast until it is closed", async () => {
  renderTab();
  fireEvent.click(screen.getByText("fail"));
  expect(screen.getAllByText("title")).toHaveLength(1);
  expect(screen.getAllByRole("listitem").map((el) => el.textContent)).toEqual(["first", "second"]);

  fireEvent.click(screen.getByLabelText("Close"));
  await waitFor(() => {
    expect(screen.queryByText("title")).toBeNull();
  });
});
