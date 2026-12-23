// What slides in from the left over a phone's page, as its sidebar does (docs/ui/pages.md#手机上的左栏): a tap beside it,
// swiping it back to the left, back and Esc close it.

import { Dialog } from "radix-ui";
import { type ReactNode, useContext, useRef } from "react";
import { useBack } from "./back";
import { RootContext } from "./feedback";
import { useFocusBack } from "./focus";
import { useLeave } from "./leave";
import { useSideways } from "./swipe";

export function Drawer({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const root = useContext(RootContext);
  const scrim = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { own, back } = useFocusBack();
  useBack("dialog", onClose);
  useLeave([scrim, panel]);
  /** Out to the left by `px`, the page lighter with it. */
  const out = (px: number) => {
    panel.current!.style.transform = px ? `translateX(${-px}px)` : "";
    scrim.current!.style.opacity = px ? `${1 - px / panel.current!.offsetWidth}` : "";
  };
  const swipe = useSideways(panel, {
    take: () => panel.current!.classList.add("dragging"),
    move: (dx) => out(Math.max(-dx, 0)),
    end(dx, far) {
      panel.current!.classList.remove("dragging");
      // Closed, it goes on from where it was let go.
      if (far && dx < 0) onClose();
      else out(0);
    },
  });
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={root}>
        <Dialog.Overlay ref={scrim} className="scrim enter" />
        <Dialog.Content
          ref={(el) => {
            panel.current = el;
            own(el);
          }}
          className="drawer enter"
          aria-describedby={undefined}
          {...swipe}
          onCloseAutoFocus={back}
          // The snackbar over it tells of what was done in it, such as moving a folder.
          onInteractOutside={(e) => (e.target as Element).closest(".snackbar") && e.preventDefault()}
        >
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
