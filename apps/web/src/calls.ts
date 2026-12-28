// Having plugins do what an AI job asks of them, once the user has seen it (docs/ai.md#确认和执行): the server has a device that runs the
// plugin do each, one after another.

import { api } from "./api/http";
import type { AiCallsRan } from "./api/types/AiCallsRan";
import type { AiJob } from "./api/types/AiJob";
import type { AiJobId } from "./api/types/AiJobId";
import type { AiRunCalls } from "./api/types/AiRunCalls";
import type { Op } from "./api/types/Op";
import type { PluginCall } from "./api/types/PluginCall";
import { isoDate, isoTime } from "./domain/dates";

/** The jobs whose calls this page is having done. */
const asked = new Set<AiJobId>();

/** Whether this page tells how the calls of job `id` went, a change having just come that ended them, as it had them done: once each
 * time. */
export const toldHere = (id: AiJobId) => asked.delete(id);

/** How long the server gives each, and what comes before and after them. */
const EACH_MS = 30_000;
const REST_MS = 30_000;

/** Makes the changes `ops`, then has `calls` of `j` done, the others given up. */
export async function runCalls(j: AiJob, calls: PluginCall[], ops: Op[] = []): Promise<AiCallsRan> {
  const now = new Date();
  asked.add(j.id);
  try {
    return await api<AiCallsRan>("POST", `/ai/jobs/${j.id}/calls`, { calls: calls.map((c) => c.id), ops, today: isoDate(now), time: isoTime(now) } satisfies AiRunCalls, calls.length * EACH_MS + REST_MS);
  } catch (e) {
    // They may be done all the same: the change that ends them tells.
    asked.delete(j.id);
    throw e;
  }
}
