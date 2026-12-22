// Device-only switches for how the app is held and read (docs/ui.md): kept on this device, heard by
// every window as they change, so a switch takes effect at once wherever the menus are open.

import { useKeptOn } from "./kept";

const SYSTEM_FONT = "nexttodo.systemFont";
const LEFT_HANDED = "nexttodo.leftHanded";

/** Whether this device keeps the phone's own font, ignoring a theme's serif or a plugin's font. */
export const useSystemFont = () => useKeptOn(SYSTEM_FONT);

/** Whether this device puts the dialog buttons and the pop-up menus on the left, for a left hand. */
export const useLeftHanded = () => useKeptOn(LEFT_HANDED);
