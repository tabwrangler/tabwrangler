import { type ComponentProps, type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import cx from "classnames";

/**
 * A `.nav-segmented` group of `.nav-link` buttons. The selected look is a separate indicator that
 * slides to, and takes the size of, the selected button.
 */
export default function SegmentedControl<T extends string | boolean>({
  className,
  onChange,
  options,
  value,
  ...props
}: Omit<ComponentProps<"div">, "onChange"> & {
  onChange: (value: T) => void;
  options: ReadonlyArray<{ label: ReactNode; value: T }>;
  value: T;
}) {
  const controlRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const clickedRef = useRef<T | null>(null);
  const placedRef = useRef(false);

  function place(animate: boolean) {
    const active = activeRef.current;
    const control = controlRef.current;
    const indicator = indicatorRef.current;
    if (control == null || indicator == null) return;

    indicator.hidden = active == null;
    if (active == null) {
      placedRef.current = false;
      return;
    }

    const jump = !animate || !placedRef.current;
    if (jump) control.style.setProperty("--bs-nav-segmented-duration", "0s");
    indicator.style.transform = `translateX(${active.offsetLeft}px)`;
    indicator.style.width = `${active.offsetWidth}px`;
    if (jump) {
      // Apply the jump before restoring the duration, or it animates anyway.
      void control.offsetWidth;
      control.style.removeProperty("--bs-nav-segmented-duration");
    }
    placedRef.current = true;
  }

  // Only a change the user made slides. Values that load after the first render jump into place.
  useLayoutEffect(() => {
    place(clickedRef.current === value);
    clickedRef.current = null;
  }, [value]);

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      place(false);
    });
    if (controlRef.current != null) observer.observe(controlRef.current);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      className={cx("nav nav-pills nav-segmented", className)}
      ref={controlRef}
      role="group"
      {...props}
    >
      <span aria-hidden className="nav-segmented-indicator" ref={indicatorRef} />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            aria-pressed={selected}
            className={cx("nav-link", { active: selected })}
            key={String(option.value)}
            onClick={() => {
              clickedRef.current = option.value;
              onChange(option.value);
            }}
            ref={selected ? activeRef : undefined}
            type="button"
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
