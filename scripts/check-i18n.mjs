// Checks the English UI: every t("…") key used in public/ has an English entry,
// and no user-facing Chinese is left outside t() in the given files.
//   node scripts/check-i18n.mjs            → missing keys across public/js
//   node scripts/check-i18n.mjs --strict   → also list Chinese literals not wrapped in t()
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const dict = {};
for (const f of readdirSync(join(root, "public/js/i18n"))) {
  Object.assign(dict, (await import(pathToFileURL(join(root, "public/js/i18n", f)).href)).default);
}

const files = [
  ...readdirSync(join(root, "public/js")).filter((f) => f.endsWith(".js") && f !== "i18n.js").map((f) => join(root, "public/js", f)),
  join(root, "public/index.html"),
];
const CJK = /[\u4e00-\u9fff]/;
let missing = 0, loose = 0;
for (const file of files) {
  const src = readFileSync(file, "utf8");
  // t("…"), t('…') or t(`…`) with a plain literal first argument
  for (const m of src.matchAll(/\bt\(\s*(["'`])((?:\\.|(?!\1).)*?)\1/gs)) {
    const key = m[2].replace(/\\(["'`\\])/g, "$1").replace(/\\n/g, "\n");
    if (!(key in dict)) { missing++; console.log(`missing  ${file.slice(root.length + 1)}: ${JSON.stringify(key)}`); }
  }
  for (const m of src.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]*)"/g)) {
    if (!(m[1] in dict)) { missing++; console.log(`missing  ${file.slice(root.length + 1)}: ${JSON.stringify(m[1])}`); }
  }
  if (process.argv.includes("--strict")) {
    src.split(/\r?\n/).forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/<!--.*?-->/g, "");
      if (!CJK.test(code)) return;
      const stripped = code
        .replace(/\bt\(\s*(["'`])(?:\\.|(?!\1).)*?\1/g, "")
        .replace(/data-i18n(?:-placeholder|-title)?="[^"]*"/g, "");
      if (CJK.test(stripped)) { loose++; console.log(`loose    ${file.slice(root.length + 1)}:${i + 1}: ${line.trim().slice(0, 110)}`); }
    });
  }
}
const empty = Object.entries(dict).filter(([, v]) => !v || CJK.test(v));
for (const [k] of empty) console.log(`untranslated entry: ${JSON.stringify(k)}`);
console.log(`\n${Object.keys(dict).length} entries, ${missing} missing, ${empty.length} untranslated${process.argv.includes("--strict") ? `, ${loose} loose Chinese lines` : ""}`);
process.exit(missing || empty.length ? 1 : 0);
