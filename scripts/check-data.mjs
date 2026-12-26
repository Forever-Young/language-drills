// Checks every language's data: ids unique, answers present, options contain the answer.
import fs from "node:fs";
const root = new URL("../public/data/", import.meta.url);
const langs = JSON.parse(fs.readFileSync(new URL("languages.json", root))).languages;
const KINDS = ["gap", "translate", "dictation", "hear", "error", "transform", "build", "reply"]; // see public/app.js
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
  if (index.speed) {
    const d = JSON.parse(fs.readFileSync(new URL(`${code}/${index.speed.file}.json`, root)));
    if (!index.speed.title || !index.speed.text) fail(`${code}: speed needs a title and a text`);
    for (const v of d.verbs) for (const t of d.tenses) {
      const f = v.forms[t.id];
      if (d.persons.length ? f?.length !== d.persons.length : f && f.length !== 1) fail(`${code}/${index.speed.file}: ${v.inf} ${t.id}`);
      if (f && f.some((x) => !x)) fail(`${code}/${index.speed.file}: empty form, ${v.inf} ${t.id}`);
    }
  }
  for (const meta of index.topics) {
    if (!groups.includes(meta.group)) fail(`${code}/${meta.id}: unknown group ${meta.group}`);
    if (["stats", "today", "training", "test", "speed"].includes(meta.slug) || !/^[a-z0-9-]+$/.test(meta.slug || "")) fail(`${code}/${meta.id}: bad or missing slug`);
    const t = JSON.parse(fs.readFileSync(new URL(`${code}/${meta.id}.json`, root)));
    const subs = new Set(t.subs.map((s) => s.id));
    const kinds = new Map(t.subs.map((s) => [s.id, s.kind || (s.id === "translate" ? "translate" : "gap")]));
    for (const k of kinds.values()) if (!KINDS.includes(k)) fail(`${code}/${t.id}: unknown kind ${k}`);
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
      if (it.ref && !/^\d\d\.html(#[^\s:#]*(:~:text=[^\s#"]+)?)?$/.test(it.ref)) fail(`${where}: bad ref ${it.ref}`);
      const kind = kinds.get(it.sub);
      const audio = ["dictation", "hear", "build"].includes(kind);
      if (audio ? it.q : !it.q) fail(`${where}: ${audio ? "unused" : "no"} question`);
      if ((kind === "gap") !== Boolean(it.q && it.q.includes("___"))) fail(`${where}: gap does not match kind ${kind}`);
      if (audio && !it.ru) fail(`${where}: no translation`);
      if (["hear", "reply"].includes(kind) && !it.opts) fail(`${where}: no options`);
      if (kind === "transform" && !it.task) fail(`${where}: no task`);
      if (kind === "error" && it.a.includes(it.q)) fail(`${where}: the sentence with a mistake is also an answer`);
      if (it.opts && new Set(it.opts).size !== it.opts.length) fail(`${where}: duplicate options`);
      if (kind === "build") {
        const bag = (x) => x.toLowerCase().replace(/[.!?¡¿,]/g, "").split(" ").sort().join(" ");
        if (it.a.some((a) => bag(a) !== bag(it.a[0]))) fail(`${where}: an answer uses other words`);
      }
      if (it.opts && !it.a.every((a) => it.opts.includes(a))) fail(`${where}: answer not among options`);
    }
  }
}
if (errors) process.exit(1);
console.log("data ok");
