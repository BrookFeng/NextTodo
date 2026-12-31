import { Tooltip } from "radix-ui";
import { type ReactNode, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Failures } from "./failures";
import { FeedbackProvider, RootContext, SafeAreaContext } from "./feedback";

/** What the hover tips (`Tip`) need around them, in the app and on the desktop's reminder card alike. */
export function Tips({ children }: { children: ReactNode }) {
  // Esc is for what a tip is over, a dialog say. Radix gives it to the topmost layer alone, which the tip is: so one showing goes first, before
  // the key comes to Radix's listener on the document, by the event that Radix has it go on as another shows.
  useEffect(() => {
    const go = (e: KeyboardEvent) => {
      if (e.key === "Escape") flushSync(() => document.dispatchEvent(new CustomEvent("tooltip.open")));
    };
    window.addEventListener("keydown", go, true);
    return () => window.removeEventListener("keydown", go, true);
  }, []);
  return <Tooltip.Provider delayDuration={500}>{children}</Tooltip.Provider>;
}

/** The app's outer element, which panels and dialogs open inside so that its layout styles apply.
 * `outside`: the app has been opened from outside, to quick add or to a task; dialogs make way. */
export function Root({ className, outside = false, children }: { className: string; outside?: boolean; children: ReactNode }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [safe, setSafe] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setEl} className={className}>
      <div ref={setSafe} className="safe-area" />
      <RootContext value={el}>
        <SafeAreaContext value={safe}>
          <Tips>
            <FeedbackProvider outside={outside}>
              <Failures />
              {children}
            </FeedbackProvider>
          </Tips>
        </SafeAreaContext>
      </RootContext>
    </div>
  );
}
