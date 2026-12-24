// Writes src/domain/pinyin-table.ts: how each Chinese character is read, for searching by its pinyin
// (docs/design.md#搜索). Run it from apps/web with `node scripts/pinyin.js`; the readings are pinyin-pro's.
import { writeFileSync } from "node:fs";
import { pinyin } from "pinyin-pro";

// The characters of GB 2312, all but the rarest in use.
const gb = new TextDecoder("gb2312", { fatal: true });
const chars = [];
for (let row = 0xb0; row <= 0xf7; row++) {
  // The first level's last row ends early.
  for (let cell = 0xa1; cell <= (row === 0xd7 ? 0xf9 : 0xfe); cell++) chars.push(gb.decode(Uint8Array.of(row, cell)));
}
/** The characters of each reading, without its tone, ü as v. */
const read = new Map();
for (const c of chars) {
  for (const r of new Set(pinyin(c, { multiple: true, toneType: "none", type: "array", v: true }))) read.set(r, (read.get(r) ?? "") + c);
}
const table = [...read].sort(([a], [b]) => (a < b ? -1 : 1)).map(([r, cs]) => `${r} ${cs}`);
writeFileSync(
  "src/domain/pinyin-table.ts",
  `// Written by scripts/pinyin.js, from pinyin-pro's readings: a reading, then the characters read so, a line each.\nexport const PINYIN = \`${table.join("\n")}\`;\n`,
);
