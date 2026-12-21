// "Report a mistake" under an answer: reports wait in D1, and the daily cron
// sends them to REPORTS_TO in one e-mail. No new reports, no e-mail.

import { sendMail } from "./mail.js";

const REASONS = {
  answer: "Мой ответ тоже верный",
  translation: "Ошибка в переводе",
  explanation: "Ошибка в объяснении",
  other: "Другое",
};
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const PER_IP_HOUR = 10;
const PER_DAY = 200; // from everybody together: keeps a flood out of the database
const PER_MAIL = 200;
const KEEP_DAYS = 90;

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// The exercise as published, or null when there is no such exercise.
async function findItem(env, lang, key, cache = new Map()) {
  const [topicId, itemId] = key.split("/");
  const path = `/data/${lang}/${topicId}.json`;
  if (!cache.has(path)) {
    const res = await env.ASSETS.fetch(new Request(`https://assets.local${path}`));
    // A missing file comes back as the app's HTML page, so a parse error means "no such topic".
    cache.set(path, res.ok ? await res.json().catch(() => null) : null);
  }
  const topic = cache.get(path);
  const item = topic && Array.isArray(topic.items) && topic.items.find((i) => i.id === itemId);
  return item ? { topic, item } : null;
}

// Returns { status, body } for the API.
export async function addReport(env, body, ip) {
  const lang = String((body && body.lang) || "");
  const key = String((body && body.item) || "");
  const reason = String((body && body.reason) || "");
  if (!/^[a-z]{2,3}$/.test(lang) || !/^[\w-]{1,80}\/[\w-]{1,80}$/.test(key) || !Object.hasOwn(REASONS, reason)) {
    return { status: 400, body: { error: "bad_body" } };
  }
  if (!(await findItem(env, lang, key))) return { status: 400, body: { error: "bad_item" } };
  const now = Date.now();
  const recent = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM reports WHERE ip = ? AND created_at > ?) AS by_ip,
       (SELECT COUNT(*) FROM reports WHERE created_at > ?) AS by_all`
  ).bind(ip, now - HOUR, now - DAY).first();
  if (recent.by_ip >= PER_IP_HOUR || recent.by_all >= PER_DAY) return { status: 429, body: { error: "too_many" } };
  await env.DB.prepare("INSERT INTO reports (lang, item_id, reason, answer, comment, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(lang, key, reason, text(body.answer, 200), text(body.comment, 500), ip, now).run();
  return { status: 200, body: { ok: true } };
}

export async function sendReports(env, origin) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE reports SET ip = NULL WHERE ip IS NOT NULL AND created_at < ?").bind(now - DAY),
    env.DB.prepare("DELETE FROM reports WHERE sent_at < ?").bind(now - KEEP_DAYS * DAY),
  ]);
  if (!env.REPORTS_TO) return 0;
  const { results } = await env.DB.prepare("SELECT * FROM reports WHERE sent_at IS NULL ORDER BY lang, item_id, id LIMIT ?").bind(PER_MAIL).all();
  if (!results.length) return 0;

  const cache = new Map();
  const blocks = [];
  for (const r of results) {
    const found = await findItem(env, r.lang, r.item_id, cache);
    const lines = [`${blocks.length + 1}. ${REASONS[r.reason] || r.reason}`, `Задание: ${r.lang}/${r.item_id}`];
    if (found) {
      if (found.item.q) lines.push(`Вопрос: ${found.item.q}`);
      if (found.item.ru) lines.push(`Перевод: ${found.item.ru}`);
      lines.push(`Верные ответы: ${found.item.a.join(" | ")}`);
    } else {
      lines.push("Этого задания на сайте уже нет.");
    }
    lines.push(`Ответ человека: ${r.answer || "—"}`);
    if (r.comment) lines.push(`Комментарий: ${r.comment}`);
    if (found) lines.push(`${origin}/${r.lang}/${found.topic.id}`);
    blocks.push(lines.join("\n"));
  }
  await sendMail(env, env.REPORTS_TO, `Ошибки в заданиях: ${results.length}`,
    `Сообщения посетителей об ошибках в заданиях.\n\n${blocks.join("\n\n")}\n`);
  // Marked only after the e-mail went out, so a failed send is retried the next day.
  await env.DB.batch(results.map((r) => env.DB.prepare("UPDATE reports SET sent_at = ? WHERE id = ?").bind(now, r.id)));
  return results.length;
}
