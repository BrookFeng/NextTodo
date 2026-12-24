import { language } from "../i18n";
import { zoneOf } from "../time-zone";

/** How `zone` is written in the interface's language, in one of the ways there are. */
export const zoneText = (zone: string, timeZoneName: Intl.DateTimeFormatOptions["timeZoneName"], at = Date.now()) =>
  new Intl.DateTimeFormat(language, { timeZone: zone, timeZoneName }).formatToParts(at).find((p) => p.type === "timeZoneName")!.value;

/** The zone's name, such as 中国标准时间, summer and winter alike; as it is, one the browser doesn't know. */
export const zoneName = (zone: string) => (zoneOf(zone) === null ? zone : zoneText(zone, zone === "UTC" ? "long" : "longGeneric"));
