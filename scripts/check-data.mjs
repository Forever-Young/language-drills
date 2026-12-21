// Checks every language's data: ids unique, answers present, options contain the answer.
import fs from "node:fs";
const root = new URL("../public/data/", import.meta.url);
const langs = JSON.parse(fs.readFileSync(new URL("languages.json", root))).languages;
let errors = 0;
const fail = (m) => { console.error(m); errors++; };
for (const { code } of langs) {
  if (!fs.existsSync(new URL(`../og/${code}.png`, root))) fail(`${code}: no link-preview image public/og/${code}.png (scripts/og-images.mjs)`);
  const index = JSON.parse(fs.readFileSync(new URL(`${code}/index.json`, root)));
  const groups = (index.groups || []).map((g) => g.id);
  if (!groups.length || new Set(groups).size !== groups.length) fail(`${code}: no groups or duplicate group ids`);
  for (const g of index.groups || []) {
    if (!/^[a-z0-9-]+$/.test(g.id) || !g.title) fail(`${code}: bad group ${g.id}`);
    if (!index.topics.some((t) => t.group === g.id)) fail(`${code}: empty group ${g.id}`);
  }
  for (const meta of index.topics) {
    if (!groups.includes(meta.group)) fail(`${code}/${meta.id}: unknown group ${meta.group}`);
    if (meta.slug === "stats" || !/^[a-z0-9-]+$/.test(meta.slug || "")) fail(`${code}/${meta.id}: bad or missing slug`);
    const t = JSON.parse(fs.readFileSync(new URL(`${code}/${meta.id}.json`, root)));
    const subs = new Set(t.subs.map((s) => s.id));
    const ids = new Set();
    if (meta.count !== t.items.length) fail(`${code}/${t.id}: index count ${meta.count} != ${t.items.length}`);
    for (const it of t.items) {
      const where = `${code}/${t.id}/${it.id}`;
      if (!/^[\w-]+$/.test(it.id || "")) fail(`${where}: bad id`);
      if (ids.has(it.id)) fail(`${where}: duplicate id`);
      ids.add(it.id);
      if (!subs.has(it.sub)) fail(`${where}: unknown sub ${it.sub}`);
      if (!Array.isArray(it.a) || !it.a.length) fail(`${where}: no answers`);
      if (!it.why) fail(`${where}: no explanation`);
      if (it.sub !== "translate" && !it.q.includes("___")) fail(`${where}: no gap`);
      if (it.opts && !it.a.every((a) => it.opts.includes(a))) fail(`${where}: answer not among options`);
    }
  }
}
if (errors) process.exit(1);
console.log("data ok");
