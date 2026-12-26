// Checks that every exercise's `ref` still points at text that exists in the published reference. Needs the network.
import fs from "node:fs";
const root = new URL("../public/data/", import.meta.url);
const read = (path) => JSON.parse(fs.readFileSync(new URL(path, root)));
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", apos: "'" };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) =>
  e[0] !== "#" ? ENTITIES[e] ?? m : String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)));
const squash = (s) => s.replace(/\s+/g, "").toLowerCase();

const pages = new Map(); // address → exercises that link to it
for (const { code } of read("languages.json").languages) {
  for (const { id, ref } of read(`${code}/index.json`).topics) {
    for (const it of read(`${code}/${id}.json`).items) {
      const url = new URL(it.ref, ref.url);
      const page = url.origin + url.pathname;
      if (!pages.has(page)) pages.set(page, []);
      pages.get(page).push({ where: `${code}/${id}/${it.id}`, hash: it.ref.split("#")[1] || "" });
    }
  }
}

let errors = 0;
const fail = (m) => { console.error(m); errors++; };
async function check(page, links) {
  const res = await fetch(page);
  if (!res.ok) return fail(`${page}: ${res.status}`);
  const html = await res.text();
  const ids = new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((m) => decode(m[1])));
  const text = squash(decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<[^>]+>/g, "")));
  for (const { where, hash } of links) {
    const [id, quote] = hash.split(":~:text=");
    if (id && !ids.has(id)) fail(`${where}: ${page} has no section ${id}`);
    let from = 0;
    for (const part of quote ? quote.split(",") : []) {
      const want = squash(decodeURIComponent(part.replace(/-$/, "")));
      const at = text.indexOf(want, from);
      if (at < 0) { fail(`${where}: ${page} has no text «${decodeURIComponent(part)}»`); break; }
      from = at + want.length;
    }
  }
}
const queue = [...pages];
await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await check(...queue.shift()); }));
if (errors) process.exit(1);
console.log(`refs ok: ${pages.size} pages`);
