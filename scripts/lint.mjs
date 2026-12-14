import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const root = join(import.meta.dirname, "..");
const emoji = /\p{Extended_Pictographic}/u;
const url = /https?:\/\/[^\s"'`)]+/;
const bridge = /\b(?:window|globalThis)\s*\.\s*infinitary\b/;
const hex = /#[0-9a-fA-F]{6,8}\b/;
const rgb = /\brgb(?:a)?\s*\(/;

const files = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (/\.(tsx?|json|css|mjs)$/.test(entry.name)) files.push(path);
  }
}
await walk(root);

let refused = 0;
for (const path of files) {
  const text = await readFile(path, "utf8");
  const name = relative(root, path).split(sep).join("/");
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const where = `${name}:${index + 1}`;
    if (emoji.test(line)) {
      console.error(`${where} emoji`);
      refused += 1;
    }
    if (name.endsWith(".mjs")) return;
    if (url.test(line) || bridge.test(line) || hex.test(line) || rgb.test(line)) {
      console.error(`${where} refused pattern`);
      refused += 1;
    }
  });
}

if (refused > 0) {
  console.error(`${refused} lint finding${refused === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log(`lint clean (${files.length} files)`);
