// The answers to plugins' calls (docs/design/plugins/runtime.md), by what they are of, in calls/.

import { accountCalls } from "./calls/account";
import { aiCalls } from "./calls/ai";
import type { CallsOf } from "./calls/asking";
import { badgeCalls } from "./calls/badges";
import { dataCalls } from "./calls/data";
import { dateCalls } from "./calls/dates";
import { deviceCalls } from "./calls/device";
import { fetchCalls } from "./calls/fetch";
import { fileCalls } from "./calls/files";
import { filterCalls } from "./calls/filter";
import { notifyCalls } from "./calls/notify";
import { pluginCalls } from "./calls/plugins";
import { storageCalls } from "./calls/storage";
import { uiCalls } from "./calls/ui";

/** What answers each of `nt`'s calls. */
export const CALLS: Required<CallsOf> = {
  ...accountCalls,
  ...aiCalls,
  ...badgeCalls,
  ...dataCalls,
  ...dateCalls,
  ...deviceCalls,
  ...fetchCalls,
  ...fileCalls,
  ...filterCalls,
  ...notifyCalls,
  ...pluginCalls,
  ...storageCalls,
  ...uiCalls,
};
