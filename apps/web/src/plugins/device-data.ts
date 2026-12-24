// What a plugin keeps on this device alone, `nt.device.storage` (docs/design/plugins/data.md): an entry of
// localStorage a key, for windows writing different keys at once not to undo each other; under the generation of the
// plugin's data it was written in, for a window still showing another not to touch it. Another's stays till sign-out.

import type { PluginId } from "../api/types/PluginId";
import { dataSize } from "../domain/apply/plugins";
import { forgetOf, forgetOthers, keysFrom, read } from "../kept";
import type { Json } from "./api";

const PREFIX = "nexttodo.pluginDevice:";

/** The most each plugin keeps on a device for each user, counted as its data is: what NextTodo keeps there has room left. */
export const DEVICE_DATA_MAX = 20 * 1024;

/** Plugin `plugin`'s, kept for `user` in its data's `generation`. */
export function deviceData(user: string, plugin: PluginId, generation: string) {
  // Neither plugin ids nor generations have colons.
  const prefix = `${PREFIX}${user}:${plugin}:${generation}:`;
  return {
    get: (key: string) => read<Json>(prefix + key),
    keys: () => keysFrom(prefix).map((n) => n.slice(prefix.length)),
    /** How much it keeps with `key` set to `value`. */
    sizeWith: (key: string, value: Json) =>
      keysFrom(prefix).reduce((n, name) => {
        const kept = name === prefix + key ? undefined : read<Json>(name);
        return kept === undefined ? n : n + dataSize({ key: name.slice(prefix.length), value: kept });
      }, dataSize({ key, value })),
    set: (key: string, value: Json) => localStorage.setItem(prefix + key, JSON.stringify(value)),
    remove: (key: string) => localStorage.removeItem(prefix + key),
  };
}

export const forgetDeviceData = (user: string) => forgetOf(PREFIX, user);

export const forgetOtherDeviceData = (users: string[]) => forgetOthers(PREFIX, users);
