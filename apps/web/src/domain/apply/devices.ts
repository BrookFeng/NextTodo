// Changes to the user's devices.

import type { Device } from "../../api/types/Device";
import { tr } from "../../i18n";
import { same } from "../data";
import { type Cx, type OpOf, push, Rejected } from "./cx";

export function deviceSet(cx: Cx, op: OpOf<"device.set">) {
  const was = knownDevices(cx).get(op.id);
  const request = was?.request?.at === op.answered ? undefined : was?.request;
  // As `DeviceApp::said` and `DeviceKind::said`: an older app says only whether it is the desktop app.
  const [app, kind] = [op.app ?? (op.desktop ? "desktop" : "browser"), op.kind ?? "computer"];
  setDevice(cx, was, { id: op.id, name: op.name, app, kind, pin: op.pin !== false, ...(was?.alias && { alias: was.alias }), ...(was?.note && { note: was.note }), locked: op.locked, ...(request && { request }) });
}

export function deviceRequest(cx: Cx, op: OpOf<"device.request">) {
  const was = knownDevices(cx).get(op.id);
  if (!was) throw new Rejected("not_found", tr("这台设备已不在列表中"));
  if (was.app !== "browser" && was.app !== "desktop") throw new Rejected("invalid", tr("仅可远程锁定网页和桌面 App"));
  setDevice(cx, was, { ...was, request: { lock: op.lock, by: op.by, at: op.at } });
}

export function deviceAlias(cx: Cx, op: OpOf<"device.alias">) {
  const was = knownDevices(cx).get(op.id);
  if (!was) throw new Rejected("not_found", tr("这台设备已不在列表中"));
  const { alias: _, ...own } = was;
  setDevice(cx, was, op.alias ? { ...own, alias: op.alias } : own);
}

export function deviceNote(cx: Cx, op: OpOf<"device.note">) {
  const was = knownDevices(cx).get(op.id);
  if (!was) throw new Rejected("not_found", tr("这台设备已不在列表中"));
  const { note: _, ...rest } = was;
  setDevice(cx, was, op.note ? { ...rest, note: op.note } : rest);
}

export function deviceRemove(cx: Cx, op: OpOf<"device.remove">) {
  const was = knownDevices(cx).get(op.id);
  if (was) push(cx, { kind: "device", before: was, after: null });
}

function knownDevices(cx: Cx) {
  if (!cx.d.devices) throw new Rejected("invalid", tr("服务器版本过旧，无法远程锁定"));
  return cx.d.devices;
}

function setDevice(cx: Cx, was: Device | undefined, d: Device) {
  if (!same(was, d)) push(cx, { kind: "device", before: was ?? null, after: d });
}
