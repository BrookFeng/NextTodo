// `nt.ai`.

import type { AiAnswer } from "../../api/types/AiAnswer";
import type { AiAsk } from "../../api/types/AiAsk";
import type { AiSaid } from "../../api/types/AiSaid";
import type { AiSettings } from "../../api/types/AiSettings";
import type { AiThinking } from "../../api/types/AiThinking";
import { localAiConfig, serverInUse } from "../../ai";
import { api, ApiError } from "../../api/http";
import { MAX_SENT, MAX_SENT_SIZE, SENT_PICTURES } from "../../attach";
import { tr } from "../../i18n";
import { base64 } from "../../mobile/files";
import { forUser } from "../../ui/feedback";
import type { ErrorCode } from "../api";
import { onHere } from "../on-device";
import { type Asking, type CallsOf, asked, denied, Refused } from "./asking";

const THINKING: readonly unknown[] = ["off", "low", "high"] satisfies AiThinking[];

/** The most a call to the model takes of images together, as crates/server/src/ai/plugin.rs has it. */
const MAX_SENT_TOTAL = 20 * 1024 * 1024;

/** How long a call to the model is waited for: the server's 5 minutes, and a little. */
const AI_MS = 330_000;

/** The plugins with a call to the model under way here, by user and plugin: another is turned down before its
 * images are read. */
const asking = new Set<string>();

/** `v`, a request as `nt.ai.complete` takes it, as the server takes it but for whose it is. */
async function aiAsk(v: unknown): Promise<Omit<AiAsk, "plugin" | "config">> {
  const r: Partial<Record<keyof AiAsk, unknown>> = typeof v === "object" && v !== null ? v : {};
  const { system = "", messages, images = [], json = false, thinking = null } = r;
  const said = (m: unknown): m is AiSaid => {
    const s = m as Partial<AiSaid> | null;
    return typeof s?.content === "string" && (s.role === "user" || s.role === "assistant");
  };
  if (typeof system !== "string" || !Array.isArray(messages) || !messages.every(said) || typeof json !== "boolean" || (thinking !== null && !THINKING.includes(thinking)))
    throw new Refused("invalid", tr("请求应为 {system?, messages, images?, json?, thinking?}：messages 为 [{role, content}]，role 为 user 或 assistant，thinking 为 off、low、high 之一"));
  const pictures = (i: unknown[]): i is Blob[] => i.every((b) => b instanceof Blob && SENT_PICTURES.has(b.type) && b.size <= MAX_SENT_SIZE);
  if (!Array.isArray(images) || !pictures(images) || images.length > MAX_SENT || images.reduce((n, b) => n + b.size, 0) > MAX_SENT_TOTAL)
    throw new Refused("invalid", tr("images 应为 PNG、JPEG、WebP 或 GIF 图片，单张不超过 5 MB，最多 10 张，合起来不超过 20 MB"));
  return {
    system,
    messages: messages.map(({ role, content }) => ({ role, content })),
    images: await Promise.all(
      images.map(async (b) => ({
        type: b.type,
        data: await base64(b).catch(() => {
          throw new Refused("failed", tr("无法读取图片"));
        }),
      })),
    ),
    json,
    thinking: thinking as AiThinking | null,
  };
}

function checkAi({ may, store }: Asking) {
  if (!may("ai")) throw denied("ai");
  if (!onHere(store.getView().board, "ai")) throw new Refused("forbidden", tr("这台设备未启用 AI 整理"));
}

export const aiCalls = {
  "ai.complete": async (cx, args) => {
    const { plugin, user, live } = cx;
    checkAi(cx);
    const mine = `${user.id} ${plugin.id}`;
    if (asking.has(mine)) throw new Refused("too_fast", tr("插件上一次调用 AI 还没有回答"));
    asking.add(mine);
    try {
      const ask: AiAsk = { plugin: plugin.id, ...(await aiAsk(args[0])), config: localAiConfig(user.id) };
      if (!live()) return;
      return await api<AiAnswer>("POST", "/ai/complete", ask, AI_MS, { user: user.id }).catch((e: unknown) => {
        if (!(e instanceof ApiError)) throw e;
        const codes: Partial<Record<number, ErrorCode>> = { 400: "invalid", 403: "forbidden", 409: "unsupported", 429: "too_fast" };
        throw new Refused(codes[e.status] ?? "failed", forUser(tr("AI 回答"), e));
      });
    } finally {
      asking.delete(mine);
    }
  },
  "ai.available": async (cx) => {
    const { user } = cx;
    checkAi(cx);
    const c = localAiConfig(user.id) ?? serverInUse(await asked(tr("读取 AI 设置"), api<AiSettings | null>("GET", "/ai/settings", undefined, undefined, { user: user.id })));
    return c ? { model: c.model, images: c.vision } : null;
  },
} satisfies CallsOf;
