// Device-only switch for how the app is held (docs/ui.md): kept on this device, heard by
// every window as they change, so a switch takes effect at once wherever the menus are open.

import { useKeptOn } from "./kept";

const LEFT_HANDED = "nexttodo.leftHanded";

/** Whether this device puts the dialog buttons and the pop-up menus on the left, for a left hand. */
export const useLeftHanded = () => useKeptOn(LEFT_HANDED);
