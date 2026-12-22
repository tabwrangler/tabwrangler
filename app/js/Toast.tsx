import BootstrapToast, { type ToastProps } from "react-bootstrap/Toast";
import { type ComponentProps, forwardRef } from "react";
import { EXITING } from "react-transition-group/Transition";
import Fade from "react-bootstrap/Fade";
import { prefersReducedMotion } from "./util";

// Fades an entering toast in while the toasts stacked above it glide up to make room, rather than
// jump. A negative top margin cancels out the toast's height, and its own top margin is the space
// between it and the toast above, so it takes no room until the margin opens up.
function slideIn(node: HTMLElement) {
  if (prefersReducedMotion()) return;
  node.animate(
    [
      { marginTop: `${-node.offsetHeight}px`, opacity: 0, transform: "translateY(1rem)" },
      { marginTop: getComputedStyle(node).marginTop, opacity: 1, transform: "none" },
    ],
    { duration: 200, easing: "ease-out" },
  );
}

// Bootstrap's toast fade (`ToastFade`) hides a toast while it enters, then fades it in, which
// lags behind the slide. This keeps its fade only for exits; `slideIn` handles entering.
const TRANSITION_CLASSES = { [EXITING]: "showing show" };

// Also plays when a toast mounts already shown, as stacked toasts do.
const ToastSlide = forwardRef<React.ComponentRef<typeof Fade>, ComponentProps<typeof Fade>>(
  function ToastSlide({ onEntering, ...props }, ref) {
    return (
      <Fade
        {...props}
        appear
        onEntering={(node: HTMLElement, isAppearing: boolean) => {
          slideIn(node);
          onEntering?.(node, isAppearing);
        }}
        ref={ref}
        transitionClasses={TRANSITION_CLASSES}
      />
    );
  },
);

function Toast(props: ToastProps) {
  return <BootstrapToast transition={ToastSlide} {...props} />;
}

export default Object.assign(Toast, {
  Body: BootstrapToast.Body,
  Header: BootstrapToast.Header,
});
