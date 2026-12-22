import { createContext, useContext, useMemo, useState } from "react";
import CloseButton from "react-bootstrap/CloseButton";
import Toast from "./Toast";
import ToastContainer from "react-bootstrap/ToastContainer";
import { type ToastProps } from "react-bootstrap/Toast";
import { createPortal } from "react-dom";

type SharedToast = Pick<ToastProps, "autohide" | "bg" | "children" | "delay" | "onExited">;

interface SharedToastEntry {
  // Error toasts list every error shown since they opened.
  errors?: Error[];
  key: string;
  // False while the toast fades out, after which the entry is dropped.
  show: boolean;
  toast: SharedToast;
}

interface Toasts {
  hide(key: string): void;
  /** Shows the toast under `key`, or updates it in place if it is already up. */
  show(key: string, toast: SharedToast): void;
  /** Adds `error` to the error toast under `key`, which stays up until closed or hidden. */
  showError(key: string, title: string, error: Error): void;
}

const ToastContainerContext = createContext<HTMLDivElement | null | undefined>(undefined);
const ToastsContext = createContext<Toasts | undefined>(undefined);

function upsert(
  entries: SharedToastEntry[],
  key: string,
  next: (entry: SharedToastEntry | undefined) => SharedToastEntry,
) {
  const index = entries.findIndex((entry) => entry.key === key);
  return index === -1
    ? [...entries, next(undefined)]
    : entries.map((entry, i) => (i === index ? next(entry) : entry));
}

export function ToastPortalProvider({ children }: { children: React.ReactNode }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [entries, setEntries] = useState<SharedToastEntry[]>([]);

  const toasts = useMemo<Toasts>(() => {
    function hide(key: string) {
      setEntries((previous) =>
        previous.map((entry) => (entry.key === key ? { ...entry, show: false } : entry)),
      );
    }
    return {
      hide,
      show(key, toast) {
        setEntries((previous) => upsert(previous, key, () => ({ key, show: true, toast })));
      },
      showError(key, title, error) {
        setEntries((previous) =>
          upsert(previous, key, (entry) => {
            const errors = [...(entry?.show ? entry.errors ?? [] : []), error];
            return {
              errors,
              key,
              show: true,
              toast: {
                bg: "danger",
                children: (
                  <Toast.Body className="d-flex align-items-start justify-content-between gap-2">
                    <div>
                      <strong>{title}</strong>
                      <ul className="mb-0">
                        {errors.map((err, i) => (
                          <li key={i}>{err.message}</li>
                        ))}
                      </ul>
                    </div>
                    <CloseButton
                      onClick={() => {
                        hide(key);
                      }}
                    />
                  </Toast.Body>
                ),
              },
            };
          }),
        );
      },
    };
  }, []);

  return (
    <ToastsContext.Provider value={toasts}>
      <ToastContainerContext.Provider value={container}>
        {children}
        <ToastContainer className="p-3" containerPosition="fixed" position="bottom-start">
          <div className="toast-group">
            {entries.map(({ key, show, toast: { onExited, ...toast } }) => (
              <Toast
                {...toast}
                key={key}
                onClose={() => {
                  toasts.hide(key);
                }}
                onExited={(node) => {
                  setEntries((previous) =>
                    previous.filter((entry) => entry.key !== key || entry.show),
                  );
                  onExited?.(node);
                }}
                show={show}
              />
            ))}
          </div>
          <div className="toast-group" ref={setContainer} />
        </ToastContainer>
      </ToastContainerContext.Provider>
    </ToastsContext.Provider>
  );
}

/**
 * Toasts kept by the provider rather than a component, so they stay up after the component that
 * showed them unmounts, like when the user switches tabs. They stack above `ToastPortal` toasts.
 */
export function useToasts(): Toasts {
  const toasts = useContext(ToastsContext);
  if (toasts === undefined) {
    throw new Error("useToasts must be used within a ToastPortalProvider");
  }
  return toasts;
}

/**
 * Renders toasts into the page's single shared container so toasts from different components
 * stack instead of overlap. They unmount with the component that renders them.
 */
export function ToastPortal({ children }: { children: React.ReactNode }) {
  const container = useContext(ToastContainerContext);
  if (container === undefined) {
    throw new Error("ToastPortal must be rendered within a ToastPortalProvider");
  }
  // `null` until the provider's container has mounted
  return container == null ? null : createPortal(children, container);
}
