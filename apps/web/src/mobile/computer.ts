// The computer the app is paired with, found again as its address changes (docs/local/lan.md#地址变了).

import { api, connectedLocally, keepComputer, moveServer, pairedComputer, serverUrl, syncToken } from "../api/http";
import type { SetupNeeded } from "../api/types/SetupNeeded";
import type { User } from "../api/types/User";
import { NextTodo } from "../native";

/** How long the app looks for the computer it is paired with (docs/local/lan.md#地址变了). */
const FINDING_MS = 3000;

/** Remembers the id of the computer the app is connected to, as it is online there, to find it by when
 * its address changes; paired before the computers told it, too. */
export async function learnComputer(user: User) {
  if (!user.local || connectedLocally() || pairedComputer()) return;
  const still = connectedAsNow();
  const { computer } = await api<SetupNeeded>("GET", "/auth/setup");
  if (computer && still()) await keepComputer(computer);
}

/** Looks on the local network for the computer the app is paired with, which did not answer at its
 * address, and connects to it where it is: whether that is somewhere else. */
export async function findComputer(): Promise<boolean> {
  const computer = pairedComputer();
  if (!computer) return false;
  const still = connectedAsNow();
  const { server } = await NextTodo.findComputer({ computer, ms: FINDING_MS });
  if (!server || server === serverUrl() || !still()) return false;
  await moveServer(server);
  return true;
}

/** Whether the app still connects where and as it does now: not signed out, nor in elsewhere, while an
 * answer about this server was waited for. */
function connectedAsNow() {
  const [url, token] = [serverUrl(), syncToken()];
  return () => serverUrl() === url && syncToken() === token;
}
