// Drills Worker: serves the static app and a small JSON API for accounts.
// Guest mode works without any of this; the API is only used after sign-in.

import { mailMode, sendLoginMail } from "./mail.js";
import { page, sitemap, robots, llms } from "./seo.js";
import { addReport, sendReports } from "./reports.js";
import { appleEnabled, appleStart, appleCallback, clearAppleState } from "./apple.js";

const SESSION_COOKIE = "drills_session";
const STATE_COOKIE = "drills_oauth_state";
const SESSION_DAYS = 90;
const LANG_RE = /^[a-z]{2,3}$/;
const ITEM_RE = /^[\w-]{1,80}\/[\w-]{1,80}$/;
const MAX_ITEMS = 5000;
const MAX_DAYS = 5000; // more than 13 years of daily practice
const LINK_MINUTES = 15;
const NEXT_COOKIE = "drills_next";
const NEXT_RE = /^\/(?:[a-z]{2,3}(?:\/[a-z0-9-]{0,80})?)?$/;
const safeNext = (value) => (NEXT_RE.test(String(value || "")) ? String(value) : "/");
const EMAIL_RE = /^[^\s@<>",;]{1,64}@[^\s@<>",;]{1,190}\.[a-z]{2,}$/i;

// wrangler dev rewrites the host to the production domain; PUBLIC_ORIGIN in
// .dev.vars points links and redirects back at the local server.
let publicOrigin = "";
const siteOrigin = (url) => publicOrigin || url.origin;

// Pages, sitemap and friends; everything else is a static file.
async function site(request, env, url) {
  const origin = siteOrigin(url);
  const p = url.pathname;
  if (p === "/sitemap.xml") return sitemap(env, url, origin);
  if (p === "/robots.txt") return robots(origin);
  if (p === "/llms.txt") return llms(env, url, origin);
  // App routes: "/", "/es", "/es/<topic>"; static pages such as /privacy stay as they are.
  const isPage = (request.method === "GET" || request.method === "HEAD") && (p === "/" || /^\/[a-z]{2,3}(\/[^/.]*)?\/?$/.test(p));
  return isPage ? page(request, env, url, origin) : env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    publicOrigin = env.PUBLIC_ORIGIN || "";
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      try {
        return await site(request, env, url);
      } catch (err) {
        console.error(err);
        return env.ASSETS.fetch(request);
      }
    }
    try {
      return await api(request, env, url);
    } catch (err) {
      console.error(url.pathname, err);
      // Sign-in callbacks are page navigations: send the person back to the site, not to raw JSON.
      if (/^\/api\/auth\/[a-z]+\/(callback|verify)$/.test(url.pathname)) return redirectHome(url, "login_failed");
      return json({ error: "server_error" }, 500);
    }
  },

  // Once a day (triggers.crons): reported mistakes go to the owner.
  async scheduled(controller, env) {
    const n = await sendReports(env, env.PUBLIC_ORIGIN);
    console.log(`reports sent: ${n}`);
  },
};

async function api(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/me" && method === "GET") {
    const user = await currentUser(request, env);
    return json({
      user: user ? { name: user.name, email: user.email } : null,
      auth: { google: googleEnabled(env), apple: appleEnabled(env), email: Boolean(mailMode(env)), dev: env.DEV_LOGIN === "1" },
    });
  }

  if (path === "/api/auth/google/start" && method === "GET") return googleStart(env, url);
  if (path === "/api/auth/google/callback" && method === "GET") return googleCallback(request, env, url);
  if (path === "/api/auth/apple/start" && method === "GET") {
    if (!appleEnabled(env)) return json({ error: "apple_disabled" }, 404);
    const response = appleStart(env, siteOrigin(url), randomToken);
    response.headers.append("Set-Cookie", nextCookie(url, url.searchParams.get("next")));
    return response;
  }
  if (path === "/api/auth/apple/callback" && method === "POST") {
    if (!appleEnabled(env)) return json({ error: "apple_disabled" }, 404);
    const who = await appleCallback(request, env, siteOrigin(url), getCookie, decodeJwt);
    if (who.failed) {
      const status = who.failed === "cancelled" ? "login_cancelled" : who.failed === "no_cookie" ? "login_other_browser" : "login_failed";
      return redirectHome(url, status, readNext(request));
    }
    const user = await upsertUser(env, "apple", who.sub, who.email, who.name, who.emailVerified);
    const response = redirectHome(url, "signed_in", readNext(request));
    response.headers.append("Set-Cookie", clearAppleState);
    return withSession(env, user.id, response, url);
  }
  if (path === "/api/auth/email/start" && method === "POST") return emailStart(request, env, url);
  if (path === "/api/auth/email/verify" && method === "GET") return emailConfirmPage(url);
  if (path === "/api/auth/email/verify" && method === "POST") return emailVerify(request, env, url);
  if (path === "/api/auth/dev" && method === "POST" && env.DEV_LOGIN === "1") {
    const user = await upsertUser(env, "dev", "local-tester", "tester@example.com", "Тестовый пользователь");
    return withSession(env, user.id, json({ ok: true }), url);
  }
  if (path === "/api/auth/logout" && method === "POST") {
    if (!sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
    const token = getCookie(request, SESSION_COOKIE);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "Set-Cookie": cookie(SESSION_COOKIE, "", 0, url) });
  }

  if (path === "/api/progress") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "unauthorized" }, 401);
    const lang = url.searchParams.get("lang") || "";
    if (!LANG_RE.test(lang)) return json({ error: "bad_lang" }, 400);

    if (method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT item_id, seen, wrong, streak, last FROM progress WHERE user_id = ? AND lang = ?"
      ).bind(user.id, lang).all();
      const items = {};
      for (const r of results) items[r.item_id] = { seen: r.seen, wrong: r.wrong, streak: r.streak, last: r.last };
      const act = await env.DB.prepare("SELECT day, answers, correct FROM activity WHERE user_id = ? AND lang = ?")
        .bind(user.id, lang).all();
      const days = {};
      for (const r of act.results) days[r.day] = { n: r.answers, ok: r.correct };
      return json({ items, days });
    }

    if (method === "POST") {
      if (!sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
      const body = await request.json().catch(() => null);
      const mode = body && body.mode;
      const items = clean(body && body.items);
      const days = cleanDays(body && body.days);
      if (!items || !days || !["put", "merge", "replace"].includes(mode)) return json({ error: "bad_body" }, 400);
      const stmts = [];
      if (mode === "replace") {
        stmts.push(env.DB.prepare("DELETE FROM progress WHERE user_id = ? AND lang = ?").bind(user.id, lang));
        stmts.push(env.DB.prepare("DELETE FROM activity WHERE user_id = ? AND lang = ?").bind(user.id, lang));
      }
      // Day counters always arrive as increments: new answers, or imported guest days.
      for (const [day, d] of Object.entries(days)) {
        stmts.push(env.DB.prepare(
          `INSERT INTO activity (user_id, lang, day, answers, correct) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, lang, day) DO UPDATE SET answers = answers + excluded.answers, correct = correct + excluded.correct`
        ).bind(user.id, lang, day, d.n, d.ok));
      }
      // put: the client sends the new state of items it just answered.
      // merge: importing guest progress adds counts to what the account has.
      const sql = mode === "merge"
        ? `INSERT INTO progress (user_id, lang, item_id, seen, wrong, streak, last) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, lang, item_id) DO UPDATE SET
             seen = seen + excluded.seen, wrong = wrong + excluded.wrong,
             streak = CASE WHEN excluded.last > last THEN excluded.streak ELSE streak END,
             last = MAX(last, excluded.last)`
        : `INSERT INTO progress (user_id, lang, item_id, seen, wrong, streak, last) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, lang, item_id) DO UPDATE SET
             seen = excluded.seen, wrong = excluded.wrong, streak = excluded.streak, last = excluded.last`;
      for (const [id, s] of Object.entries(items)) {
        stmts.push(env.DB.prepare(sql).bind(user.id, lang, id, s.seen, s.wrong, s.streak, s.last));
      }
      if (stmts.length) await env.DB.batch(stmts);
      return json({ ok: true, count: Object.keys(items).length });
    }
  }

  if (path === "/api/report" && method === "POST") {
    if (!sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
    const result = await addReport(env, await request.json().catch(() => null), clientIp(request, env));
    return json(result.body, result.status);
  }

  if (path === "/api/account" && method === "DELETE") {
    if (!sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
    const user = await currentUser(request, env);
    if (!user) return json({ error: "unauthorized" }, 401);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM progress WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM activity WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM identities WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
    ]);
    return json({ ok: true }, 200, { "Set-Cookie": cookie(SESSION_COOKIE, "", 0, url) });
  }

  return json({ error: "not_found" }, 404);
}

function clean(items) {
  if (!items || typeof items !== "object" || Array.isArray(items)) return null;
  const out = {};
  const entries = Object.entries(items);
  if (entries.length > MAX_ITEMS) return null;
  const int = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), 1e13) : 0);
  for (const [id, s] of entries) {
    if (!ITEM_RE.test(id) || !s || typeof s !== "object") return null;
    out[id] = { seen: int(s.seen), wrong: int(s.wrong), streak: int(s.streak), last: int(s.last) };
  }
  return out;
}

function cleanDays(days) {
  if (days === undefined) return {};
  if (!days || typeof days !== "object" || Array.isArray(days)) return null;
  const entries = Object.entries(days);
  if (entries.length > MAX_DAYS) return null;
  const int = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), 1e6) : 0);
  const out = {};
  for (const [day, d] of entries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !d || typeof d !== "object") return null;
    const n = int(d.n);
    out[day] = { n, ok: Math.min(int(d.ok), n) };
  }
  return out;
}

// --- E-mail sign-in links ---
// The link opens a page with a button; only the button's POST signs in, so mail
// scanners that fetch links do not use up the one-time token.

async function emailStart(request, env, url) {
  if (!sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
  if (!mailMode(env)) return json({ error: "email_disabled" }, 404);
  const body = await request.json().catch(() => null);
  const email = String((body && body.email) || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return json({ error: "bad_email" }, 400);
  const ip = clientIp(request, env);
  const now = Date.now();
  const recent = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM login_tokens WHERE email = ? AND created_at > ?) AS by_email,
       (SELECT COUNT(*) FROM login_tokens WHERE ip = ? AND created_at > ?) AS by_ip`
  ).bind(email, now - 15 * 60e3, ip, now - 60 * 60e3).first();
  if (recent.by_email >= 3 || recent.by_ip >= 10) return json({ error: "too_many" }, 429);

  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_tokens WHERE created_at < ?").bind(now - 24 * 3600e3),
    env.DB.prepare("INSERT INTO login_tokens (token_hash, email, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256(token), email, ip, now, now + LINK_MINUTES * 60e3),
  ]);
  const next = safeNext(body.next);
  const link = `${siteOrigin(url)}/api/auth/email/verify?token=${token}${next === "/" ? "" : `&next=${encodeURIComponent(next)}`}`;
  try {
    const sent = await sendLoginMail(env, email, link);
    return json({ ok: true, ...(sent.devLink ? { devLink: sent.devLink } : {}) });
  } catch (err) {
    console.error(err);
    return json({ error: "send_failed" }, 502);
  }
}

function emailConfirmPage(url) {
  const token = (url.searchParams.get("token") || "").replace(/[^\w-]/g, "");
  const next = safeNext(url.searchParams.get("next"));
  const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Вход в тренажёр</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css"></head><body><main>
<h1>Вход в тренажёр</h1><p class="lead">Нажмите кнопку, чтобы войти в этом браузере.</p>
<form method="post" style="text-align:center"><input type="hidden" name="token" value="${token}"><input type="hidden" name="next" value="${next}">
<button class="btn" type="submit">Войти</button></form></main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "same-origin" } });
}

async function emailVerify(request, env, url) {
  if (!sameOrigin(request, url)) return redirectHome(url, "login_failed");
  const form = await request.formData().catch(() => null);
  const token = form && form.get("token");
  const next = safeNext(form && form.get("next"));
  if (!token) return redirectHome(url, "login_failed", next);
  const hash = await sha256(String(token));
  const row = await env.DB.prepare("SELECT email, expires_at FROM login_tokens WHERE token_hash = ?").bind(hash).first();
  await env.DB.prepare("DELETE FROM login_tokens WHERE token_hash = ?").bind(hash).run();
  if (!row || row.expires_at < Date.now()) return redirectHome(url, "link_expired", next);
  // Every other unused link for this address stops working too.
  await env.DB.prepare("DELETE FROM login_tokens WHERE email = ?").bind(row.email).run();
  const user = await upsertUser(env, "email", row.email, row.email, null);
  return withSession(env, user.id, redirectHome(url, "signed_in", next), url);
}

// --- Google sign-in (OpenID Connect, authorization code flow) ---

function googleEnabled(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function googleStart(env, url) {
  if (!googleEnabled(env)) return json({ error: "google_disabled" }, 404);
  const state = randomToken();
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${siteOrigin(url)}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  }).toString();
  return new Response(null, {
    status: 302,
    headers: [["Location", auth.toString()], ["Set-Cookie", cookie(STATE_COOKIE, state, 600, url)], ["Set-Cookie", nextCookie(url, url.searchParams.get("next"))]],
  });
}

async function googleCallback(request, env, url) {
  if (!googleEnabled(env)) return json({ error: "google_disabled" }, 404);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = getCookie(request, STATE_COOKIE);
  if (!code || !state || !expected || state !== expected) return redirectHome(url, "login_failed");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${siteOrigin(url)}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) return redirectHome(url, "login_failed");
  const tokens = await res.json();
  // The ID token comes straight from Google's token endpoint over TLS, so its
  // claims can be read without verifying the signature (OIDC Core 3.1.3.7).
  const claims = decodeJwt(tokens.id_token);
  const issuerOk = claims && ["https://accounts.google.com", "accounts.google.com"].includes(claims.iss);
  if (!issuerOk || claims.aud !== env.GOOGLE_CLIENT_ID || !claims.sub || claims.exp * 1000 < Date.now()) {
    return redirectHome(url, "login_failed");
  }
  const user = await upsertUser(env, "google", claims.sub, claims.email || null, claims.name || null, claims.email_verified === true);
  const response = redirectHome(url, "signed_in", readNext(request));
  response.headers.append("Set-Cookie", cookie(STATE_COOKIE, "", 0, url));
  return withSession(env, user.id, response, url);
}

function decodeJwt(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

// Back to the page the person signed in from (only site paths, never another host).
function redirectHome(url, status, next = "/") {
  return new Response(null, { status: 303, headers: { Location: `${siteOrigin(url)}${safeNext(next)}?auth=${status}` } });
}

// Google and Apple keep the return page in a cookie for the round trip. Apple
// comes back with a cross-site POST, so the cookie is SameSite=None on https.
function nextCookie(url, next, maxAge = 600) {
  const attrs = url.protocol === "https:" ? "; Secure; SameSite=None" : "; SameSite=Lax";
  return `${NEXT_COOKIE}=${encodeURIComponent(safeNext(next))}; Path=/api/auth; HttpOnly; Max-Age=${maxAge}${attrs}`;
}
const readNext = (request) => safeNext(decodeURIComponent(getCookie(request, NEXT_COOKIE) || ""));

// --- users and sessions ---

// Finds the account for a sign-in. A new method is attached to an existing
// account when the e-mail matches and the provider has verified it, so Google
// and an e-mail link for the same address lead to the same progress.
async function upsertUser(env, provider, subject, email, name, emailVerified = true) {
  const now = Date.now();
  email = email ? email.toLowerCase() : null;
  const known = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = ? AND subject = ?")
    .bind(provider, subject).first();
  let id = known && known.user_id;
  if (!id && email && emailVerified) {
    const byEmail = await env.DB.prepare("SELECT id FROM users WHERE email = ? ORDER BY created_at LIMIT 1").bind(email).first();
    id = byEmail && byEmail.id;
  }
  if (id) {
    await env.DB.prepare("UPDATE users SET email = COALESCE(email, ?), name = COALESCE(?, name) WHERE id = ?").bind(email, name, id).run();
  } else {
    id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO users (id, provider, subject, email, name, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, provider, subject, email, name, now).run();
  }
  if (!known) {
    await env.DB.prepare("INSERT OR IGNORE INTO identities (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(provider, subject, id, now).run();
  }
  return { id };
}

async function withSession(env, userId, response, url) {
  const token = randomToken();
  const expires = Date.now() + SESSION_DAYS * 864e5;
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, expires).run();
  response.headers.append("Set-Cookie", cookie(SESSION_COOKIE, token, SESSION_DAYS * 86400, url));
  return response;
}

async function currentUser(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT users.id, users.name, users.email FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`
  ).bind(await sha256(token), Date.now()).first();
}

// --- helpers ---

// Behind the anti-blocking proxy every request comes from the proxy's address;
// the proxy passes the visitor's IP with a shared secret, so only it is trusted.
function clientIp(request, env) {
  const secret = env.PROXY_SECRET;
  if (secret && request.headers.get("X-Drills-Proxy") === secret) {
    return request.headers.get("X-Drills-Client-IP") || "proxy";
  }
  return request.headers.get("CF-Connecting-IP") || "local";
}

function sameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  return !origin || origin === url.origin || origin === siteOrigin(url);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function cookie(name, value, maxAge, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
