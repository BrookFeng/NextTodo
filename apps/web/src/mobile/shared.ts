import { inCard } from "../api/http";
import { sizeLimit, tooLarge } from "../attach";
import { convertFileSrc, webFetch } from "../capacitor";
import { tr } from "../i18n";
import { NextTodo } from "../native";
import { forUser } from "../ui/feedback";

/** What another app shared to the quick add card, its files fetched from where the app copied them;
 * and why each of the others is not there. In the card, read as the page starts: its bar waits for it,
 * and it waits for nothing of the app's. */
export function takeShared() {
  const taken = early ?? readShared();
  early = undefined;
  return taken;
}

let early = inCard ? readShared() : undefined;

async function readShared(): Promise<{ text: string; files: File[]; errors: string[] }> {
  const { text = "", files = [] } = await NextTodo.takeShared(sizeLimit());
  const fetched: File[] = [];
  const errors: string[] = [];
  for (const f of files) {
    if ("error" in f) errors.push(f.error);
    else if ("tooLarge" in f) errors.push(tooLarge(f.name));
    else {
      try {
        const r = await webFetch(convertFileSrc(f.path));
        if (!r.ok) throw new Error(`${r.status}`);
        fetched.push(new File([await r.blob()], f.name, { type: f.type }));
      } catch (e) {
        errors.push(forUser(tr("读取“{{name}}”", { name: f.name }), e));
      }
    }
  }
  return { text, files: fetched, errors };
}
