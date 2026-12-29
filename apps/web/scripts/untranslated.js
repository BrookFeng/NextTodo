// Fails while a translation, the web app's or the Rust parts', still has Chinese in it, its characters or
// its punctuation: a string added to the code and extracted, but not yet translated
// (docs/design/languages.md#实现). For a language written with neither: one that is, as Japanese, needs
// another way to tell. Or while the Chinese, by which they are kept, calls the user 你, the one rule of its wording a script can tell
// (docs/ui.md#文案).
import { readFileSync, readdirSync } from "node:fs";

let failed = false;
for (const path of ["src/locales", "../../crates/core/locales"].flatMap((dir) => readdirSync(dir).map((file) => `${dir}/${file}`))) {
  const strings = Object.entries(JSON.parse(readFileSync(path, "utf8")));
  for (const [key] of strings.filter(([key]) => /[你您]/.test(key))) {
    console.error(`文案不称“你”（docs/ui.md#文案）：${key}`);
    failed = true;
  }
  const left = strings.filter(([, text]) => /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u.test(text));
  if (!left.length) continue;
  console.error(`${path} 里还有 ${left.length} 条没翻译：`);
  for (const [key] of left) console.error(`  ${key}`);
  failed = true;
}
if (failed) process.exit(1);
