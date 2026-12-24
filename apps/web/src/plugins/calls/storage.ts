// `nt.storage` and `nt.device.storage`: what a plugin keeps, with the account and on this device.

import { tr } from "../../i18n";
import type { Json } from "../api";
import { DEVICE_DATA_MAX, deviceData } from "../device-data";
import { OWN_KEYS } from "../sidebar";
import { type Asking, type CallsOf, json, Refused, text, wrote } from "./asking";

/** The data as it is when asked, a change just taken in from another page with it (events.ts). */
const kept = ({ store, plugin }: Asking) => store.getView().board.snapshot.plugin_data.filter((d) => d.plugin === plugin.id && !d.key.startsWith(OWN_KEYS));

const here = ({ user, plugin, k }: Asking) => deviceData(user.id, plugin.id, k.generation);

function checkValue(value: unknown): asserts value is NonNullable<Json> {
  if (value === undefined || !json(value)) throw new Refused("invalid", tr("值应为 JSON"));
  if (value === null) throw new Refused("invalid", tr("值不能为 null，删除请用 remove"));
}

/** Has the plugin keep `value` under `key`; `null`, nothing. */
async function keep({ plugin, k, live, writing, commit }: Asking, given: unknown, value: Json) {
  const key = text(given, 200);
  if (key.startsWith(OWN_KEYS)) throw new Refused("invalid", tr("{{OWN_KEYS}} 开头的键由 NextTodo 使用", { OWN_KEYS }));
  writing();
  await wrote(plugin.id);
  if (!live()) return;
  commit([{ op: "plugin.set", plugin: plugin.id, generation: k.generation, key, value }]);
}

export const storageCalls = {
  "storage.get": (cx, [key]) => kept(cx).find((d) => d.key === key)?.value,
  "storage.keys": (cx) => kept(cx).map((d) => d.key),
  "storage.set": (cx, [key, value]) => {
    checkValue(value);
    return keep(cx, key, value);
  },
  "storage.remove": (cx, [key]) => keep(cx, key, null),
  "device.storage.get": (cx, [key]) => here(cx).get(text(key, 200)),
  "device.storage.keys": (cx) => here(cx).keys(),
  "device.storage.remove": (cx, [key]) => {
    cx.writing();
    if (cx.live()) here(cx).remove(text(key, 200));
  },
  "device.storage.set": (cx, [key, value]) => {
    cx.writing();
    const name = text(key, 200);
    checkValue(value);
    if (here(cx).sizeWith(name, value) > DEVICE_DATA_MAX) throw new Refused("invalid", tr("这台设备上的数据不可超过 20 KB"));
    if (!cx.live()) return;
    try {
      here(cx).set(name, value);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
      throw new Refused("failed", tr("这台设备的存储空间已满"));
    }
  },
} satisfies CallsOf;
