// The code in the plugin authors' guide, as the types have it: what it calls is there and takes what it is given. Names an example
// leaves to its reader, as a button of theirs, count as anything.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guides = ["apps/site/guide/plugins.md", "apps/site/en/guide/plugins.md"].map((g) => join(here, "../..", g));
const examples = new Map();
for (const guide of guides) {
  const lines = readFileSync(guide, "utf8").split("\n");
  let at = null;
  lines.forEach((line, i) => {
    if (at === null && /^```(js|ts)$/.test(line)) at = i + 1;
    else if (at !== null && line === "```") {
      // Each a module, its lines where they are in the guide.
      examples.set(`${guide}.${at}.ts`, `${"\n".repeat(at)}${lines.slice(at, i).join("\n")}\nexport {};\n`);
      at = null;
    }
  });
}
const options = { noEmit: true, strict: false, skipLibCheck: true, target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], types: [] };
const host = ts.createCompilerHost(options);
const { getSourceFile, fileExists, readFile } = host;
host.fileExists = (f) => examples.has(f) || fileExists(f);
host.readFile = (f) => examples.get(f) ?? readFile(f);
host.getSourceFile = (f, ...rest) => (examples.has(f) ? ts.createSourceFile(f, examples.get(f), options.target, true) : getSourceFile(f, ...rest));
const program = ts.createProgram([join(here, "index.d.ts"), ...examples.keys()], options, host);
// Names not found, and modules of theirs.
const OWN = new Set([2304, 2552, 2307, 18004]);
const wrong = ts.getPreEmitDiagnostics(program).filter((d) => d.file && examples.has(d.file.fileName) && !OWN.has(d.code));
for (const d of wrong) {
  const { line } = d.file.getLineAndCharacterOfPosition(d.start);
  console.error(`${d.file.fileName.replace(/\.\d+\.ts$/, "").replace(join(here, "../.."), "").slice(1)}:${line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`);
}
if (!examples.size) throw new Error("no examples found");
if (wrong.length) process.exit(1);
