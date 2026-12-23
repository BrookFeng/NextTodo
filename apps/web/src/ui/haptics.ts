// Light touches of the phone's motor as a finger does something (docs/ui.md#触感反馈), on unless turned off here.

import { app, harmonyComputer, phoneApp } from "../api/http";
import { NextTodo } from "../native";

export const HAPTICS = "nexttodo.haptics";

/** A task done; a row picked up; a step passed: rows changing places, a swipe far enough, the next hour of a wheel. */
export type Touch = "done" | "lift" | "tick";

/** Whether this device has them: an iPad has no motor, nor has a computer, its browser one in name alone. */
export const hasHaptics = app === "ios" ? /iPhone/.test(navigator.userAgent) : (phoneApp && !harmonyComputer) || (app !== "desktop" && "vibrate" in navigator && matchMedia("(pointer: coarse)").matches);

export function haptic(touch: Touch) {
  if (!hasHaptics || localStorage.getItem(HAPTICS) === "off") return;
  if (phoneApp) void NextTodo.haptic({ touch });
  else navigator.vibrate(touch === "tick" ? 5 : 10);
}
