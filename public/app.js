"use strict";

// ---------- small helpers ----------

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- foreign words inside Russian text ----------
// Words of the language are set in italics, single letters and consonant groups also in bold
// ("Escribir — с b"). Names of tenses, moods and cases stay upright, as in the reference books.
const TERM_NAMES = new Set(`subjuntivo indicativo condicional indefinido perfecto pluscuamperfecto pretérito
  congiuntivo condizionale trapassato gerundio gerundios participio imperativo imperfecto imperfetto
  imparfait subjonctif conditionnel indicatif gérondif impératif infinitif participe plus-que-parfait
  konjunktiv dativ akkusativ genitiv nominativ präteritum präsens partizip perfekt plusquamperfekt futur infinitiv passiv zustandspassiv vorgangspassiv`.split(/\s+/));
// These are ordinary words too, so they count as names only when nothing else stands next to them.
const TERM_PARTS = new Set(`presente futuro passato prossimo remoto indicativo infinito simple compuesto composto semplice anteriore
  présent passé composé futur proche antérieur simple récent imperfect present past perfect continuous future passive conditional active
  de du del der i ii`.split(/\s+/));
const LATIN = /[¿¡]?[-~]?\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*(?:['’\-]+[\p{Script=Latin}\p{M}\d]+)*['’\-]?(?: \p{Script=Latin}[\p{Script=Latin}\p{M}\d]*(?:['’\-]+[\p{Script=Latin}\p{M}\d]+)*['’\-]?)*[?!…]*/gu;

// The exact place of the rule; `ref` is relative to the reference of the language.
const ruleUrl = (item) => (item.ref ? new URL(item.ref, item.topic.ref.url).href : item.topic.ref.url);

function mark(text) {
  const src = String(text);
  const letters = (w) => w.replace(/[^\p{L}]/gu, "");
  const isName = (w) => TERM_NAMES.has(w.toLowerCase());
  const isCode = (w) => /^(?:[A-Z]{2,}|[VX]|[A-Z]\d)$/.test(w);
  const style = (t) => {
    const l = letters(t);
    if (!l) return esc(t);
    const letter = !/[ …]/.test(t) && (l.length === 1 || (l.length <= 3 && !/[aeiouyàáâäèéêëìíîïòóôöùúûüœæ]/i.test(l)));
    return letter ? `<i class="letter">${esc(t)}</i>` : `<i>${esc(t)}</i>`;
  };
  let out = "", last = 0;
  for (const m of src.matchAll(LATIN)) {
    out += esc(src.slice(last, m.index));
    last = m.index + m[0].length;
    const words = m[0].split(" "), bare = words.map((w) => w.replace(/[?!…]+$/, "").toLowerCase());
    if (isCode(m[0]) || (bare.every((w) => isName(w) || TERM_PARTS.has(w)) && bare.some((w) => !/^(?:de|du|del|der|i|ii)$/.test(w)))) { out += esc(m[0]); continue; }
    const parts = [];
    for (const w of words) {
      const plain = isName(w) || isCode(w);
      if (parts.length && parts[parts.length - 1].plain === plain) parts[parts.length - 1].text += ` ${w}`;
      else parts.push({ plain, text: w });
    }
    out += parts.map((p) => (p.plain ? esc(p.text) : style(p.text))).join(" ");
  }
  return out + esc(src.slice(last));
}
const MODE_KEY = "drills:mode"; // "guest" | "account"; unset until the person chooses
const ACCENTS = {
  es: ["á", "é", "í", "ó", "ú", "ñ", "ü", "¿", "¡"],
  eo: ["ĉ", "ĝ", "ĥ", "ĵ", "ŝ", "ŭ"],
  fr: ["é", "è", "ê", "à", "â", "ç", "ù", "û", "ô", "î", "ï", "ë", "œ"],
  de: ["ä", "ö", "ü", "ß"],
  it: ["à", "è", "é", "ì", "ò", "ù"],
};
const SPEECH = { es: "es-ES", en: "en-GB", eo: "eo", fr: "fr-FR", de: "de-DE", it: "it-IT" };

async function getJSON(url, opts) {
  const res = await fetch(url, { credentials: "same-origin", ...opts });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

// ---------- progress storage ----------
// Guest progress lives in localStorage, one key per language. Account progress
// lives on the server; this keeps an in-memory copy and sends changes in batches.
// The two never mix unless the person explicitly imports guest progress.

const Guest = {
  key: (lang) => `drills:progress:${lang}`,
  load(lang) {
    if (lang === "es" && !localStorage.getItem(this.key(lang))) this.migrateLegacy();
    try { return JSON.parse(localStorage.getItem(this.key(lang))) || {}; } catch { return {}; }
  },
  save(lang, data) { localStorage.setItem(this.key(lang), JSON.stringify(data)); },
  dayKey: (lang) => `drills:activity:${lang}`,
  loadDays(lang) { try { return JSON.parse(localStorage.getItem(this.dayKey(lang))) || {}; } catch { return {}; } },
  saveDays(lang, days) { localStorage.setItem(this.dayKey(lang), JSON.stringify(days)); },
  count(lang) { return Object.keys(this.load(lang)).length; },
  langsWithData() {
    return Object.keys(localStorage).filter((k) => k.startsWith("drills:progress:")).map((k) => k.slice(16))
      .filter((l) => this.count(l) > 0);
  },
  migrateLegacy() {
    // The first local prototype stored ids as "topic/index"; those cannot be mapped reliably, so drop them.
    localStorage.removeItem("spanish-drills:v1");
  },
};

const Store = {
  lang: null, mode: "guest", data: {}, days: {}, pending: {}, pendingDays: {}, timer: null,
  async open(lang, mode) {
    await this.flush();
    this.lang = lang; this.mode = mode; this.pending = {}; this.pendingDays = {};
    if (mode === "account") {
      const res = await getJSON(`/api/progress?lang=${lang}`);
      this.data = res.items; this.days = res.days || {};
    } else {
      this.data = Guest.load(lang); this.days = Guest.loadDays(lang);
    }
  },
  stats(id) { return this.data[id]; },
  record(id, correct) {
    const s = { ...(this.data[id] || { seen: 0, wrong: 0, streak: 0, last: 0 }) };
    s.seen++; s.last = Date.now();
    if (correct) s.streak++; else { s.wrong++; s.streak = 0; }
    this.data[id] = s;
    const day = today();
    const d = (this.days[day] = this.days[day] || { n: 0, ok: 0 });
    d.n++; if (correct) d.ok++;
    if (this.mode === "account") {
      const p = (this.pendingDays[day] = this.pendingDays[day] || { n: 0, ok: 0 });
      p.n++; if (correct) p.ok++;
      this.pending[id] = s;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 1500);
    } else {
      Guest.save(this.lang, this.data);
      Guest.saveDays(this.lang, this.days);
    }
  },
  async flush(keepalive = false) {
    clearTimeout(this.timer);
    if (this.mode !== "account" || !Object.keys(this.pending).length) return;
    const items = this.pending; this.pending = {};
    const days = this.pendingDays; this.pendingDays = {};
    try {
      await fetch(`/api/progress?lang=${this.lang}`, {
        method: "POST", credentials: "same-origin", keepalive,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "put", items, days }),
      }).then((r) => { if (!r.ok) throw new Error(r.status); });
    } catch {
      Object.assign(this.pending, items, this.pending);
      for (const [k, d] of Object.entries(days)) {
        const p = (this.pendingDays[k] = this.pendingDays[k] || { n: 0, ok: 0 });
        p.n += d.n; p.ok += d.ok;
      }
      notice("Не удалось сохранить прогресс на сервере. Повторю при следующем ответе.");
    }
  },
};
addEventListener("pagehide", () => Store.flush(true));

// ---------- learning state ----------
// Spaced repetition on top of the stored counters: each correct answer in a row
// moves an exercise further out (1, 3, 7, 21, 60 days); a mistake brings it back.

const DAY = 864e5;
const INTERVALS = [0, 1, 3, 7, 21, 60];
const MASTERED_STREAK = 3;

function today(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const dueAt = (s) => s.last + INTERVALS[Math.min(s.streak, INTERVALS.length - 1)] * DAY;
const isHard = (s) => Boolean(s) && s.wrong > 0 && s.streak < 2;
const isDue = (s, now = Date.now()) => Boolean(s) && now >= dueAt(s);
const isMastered = (s) => Boolean(s) && s.streak >= MASTERED_STREAK;

// Counts for one topic straight from stored progress; total comes from the index.
function topicStats(topicId, total, now = Date.now()) {
  const st = { total, seen: 0, mastered: 0, hard: 0, due: 0, answers: 0, wrong: 0 };
  const prefix = `${topicId}/`;
  for (const [key, s] of Object.entries(Store.data)) {
    if (!key.startsWith(prefix)) continue;
    st.seen++; st.answers += s.seen; st.wrong += s.wrong;
    if (isMastered(s)) st.mastered++;
    if (isHard(s)) st.hard++;
    if (isDue(s, now)) st.due++;
  }
  st.fresh = Math.max(total - st.seen, 0);
  st.learning = Math.max(st.seen - st.mastered - st.hard, 0);
  return st;
}

function progressBar(st) {
  const pct = (n) => (st.total ? (n / st.total) * 100 : 0);
  return `<span class="pbar" aria-hidden="true"><span class="p-m" style="width:${pct(st.mastered)}%"></span><span class="p-l" style="width:${pct(st.learning)}%"></span><span class="p-h" style="width:${pct(st.hard)}%"></span></span>`;
}

function progressLine(st) {
  if (!st.seen) return "ещё не начинали";
  const parts = [`освоено ${st.mastered} из ${st.total}`];
  if (st.hard) parts.push(`трудных ${st.hard}`);
  if (st.due) parts.push(`к повторению ${st.due}`);
  if (st.fresh) parts.push(`новых ${st.fresh}`);
  return parts.join(" · ");
}

// ---------- account state ----------

const Account = {
  user: null, auth: { google: false, apple: false, email: false, dev: false }, lastEmail: "",
  get canSignIn() { return this.auth.google || this.auth.apple || this.auth.email || this.auth.dev; },
  get mode() { return localStorage.getItem(MODE_KEY); },
  set mode(m) { localStorage.setItem(MODE_KEY, m); },
  effectiveMode() { return this.mode === "account" && this.user ? "account" : "guest"; },
  async refresh() {
    try {
      const me = await getJSON("/api/me");
      this.user = me.user; this.auth = me.auth;
    } catch {
      this.user = null; // static hosting or offline: guest only
    }
  },
  async signIn() {
    localStorage.setItem("drills:return", location.pathname);
    const a = this.auth;
    const buttons = [];
    if (a.email) buttons.push({ value: "email", label: "Прислать ссылку", primary: true });
    if (a.google) buttons.push({ value: "google", label: "Войти через Google", primary: !a.email });
    if (a.apple) buttons.push({ value: "apple", label: "Войти через Apple" });
    if (a.dev) buttons.push({ value: "dev", label: "Тестовый вход" });
    buttons.push({ value: "cancel", label: "Отмена" });
    const choice = await dialog(
      "Вход",
      a.email
        ? `<p>Введите e-mail — пришлём ссылку для входа. Пароль не нужен.</p>
           <p><input id="dlg-email" type="email" autocomplete="email" placeholder="you@example.com" class="field"></p>`
        : "<p>Выберите способ входа.</p>",
      buttons
    );
    const next = encodeURIComponent(location.pathname);
    if (choice === "google") location.href = `/api/auth/google/start?next=${next}`;
    if (choice === "apple") location.href = `/api/auth/apple/start?next=${next}`;
    if (choice === "dev") { await fetch("/api/auth/dev", { method: "POST" }); location.href = `${location.pathname}?auth=signed_in`; }
    if (choice === "email") await this.sendLink(this.lastEmail);
  },
  async sendLink(email) {
    const res = await fetch("/api/auth/email/start", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, next: location.pathname }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      await dialog("Письмо отправлено",
        `<p>Мы отправили ссылку для входа на <b>${esc(email)}</b>. Она действует 15 минут.</p>
         <p class="muted">Откройте её в этом же браузере. Если письма нет, проверьте папку «Спам».</p>
         ${data.devLink ? `<p><a href="${esc(data.devLink)}">Тестовая ссылка</a></p>` : ""}`,
        [{ value: "ok", label: "Понятно", primary: true }]);
    } else {
      const why = { bad_email: "Проверьте адрес e-mail.", too_many: "Слишком много запросов. Попробуйте через 15 минут." }[data.error]
        || "Не удалось отправить письмо. Попробуйте позже.";
      notice(why);
    }
  },
  async signOut() {
    await Store.flush();
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    this.user = null; this.mode = "guest";
    await reopenStore();
    renderModeBox();
    notice("Вы вышли. Прогресс снова хранится в этом браузере.");
  },
};

// The account button in the corner: outlined for browser mode, filled when signed in.
function renderModeBox() {
  const btn = $("account-btn"), signedIn = Account.effectiveMode() === "account";
  const label = signedIn ? `Аккаунт: ${Account.user.name || Account.user.email || "вход выполнен"}` : "Аккаунт. Прогресс хранится в этом браузере";
  btn.classList.toggle("on", signedIn);
  btn.title = label; btn.setAttribute("aria-label", label);
  btn.onclick = signedIn ? accountMenu : chooseMode;
}

function dialog(title, bodyHtml, buttons) {
  return new Promise((resolve) => {
    $("dlg-title").textContent = title;
    $("dlg-body").innerHTML = bodyHtml;
    const box = $("dlg-buttons");
    box.innerHTML = "";
    for (const b of buttons) {
      const el = document.createElement("button");
      el.value = b.value; el.textContent = b.label; el.className = b.primary ? "btn" : "ghost";
      if (b.disabled) el.disabled = true;
      box.appendChild(el);
    }
    const dlg = $("dlg");
    dlg.onclose = () => {
      const field = $("dlg-email");
      if (field) Account.lastEmail = field.value.trim();
      resolve(dlg.returnValue || "cancel");
    };
    dlg.returnValue = "";
    dlg.showModal();
  });
}

async function chooseMode() {
  const canSign = Account.canSignIn;
  const choice = await dialog(
    "Где хранить прогресс?",
    `${Account.mode ? "<p>Сейчас прогресс хранится в этом браузере.</p>" : ""}
     <p><b>В этом браузере</b> — без входа и без сервера. Прогресс виден только на этом устройстве и пропадёт, если очистить данные браузера.</p>
     <p><b>В аккаунте</b> — нужен вход. Прогресс хранится на сервере и доступен на любом устройстве. Прогресс из браузера можно будет перенести.</p>
     ${canSign ? "" : `<p class="muted">Вход пока не настроен, доступен только режим браузера.</p>`}`,
    [
      { value: "guest", label: "В этом браузере", primary: !canSign },
      { value: "account", label: Account.user ? "В аккаунте" : "Войти и хранить в аккаунте", primary: canSign, disabled: !canSign },
    ]
  );
  if (choice === "guest") {
    Account.mode = "guest";
    await reopenStore(); renderModeBox();
  } else if (choice === "account") {
    Account.mode = "account";
    if (Account.user) { await offerImport(); await reopenStore(); renderModeBox(); }
    else Account.signIn();
  }
}

async function accountMenu() {
  const choice = await dialog(
    "Аккаунт",
    `<p>Вы вошли как <b>${esc(Account.user.name || "")}</b> ${esc(Account.user.email || "")}. Прогресс хранится в аккаунте.</p>
     <p class="muted">Прогресс этого браузера хранится отдельно и не меняется, пока вы его не перенесёте.</p>`,
    [
      { value: "stats", label: "Статистика" },
      { value: "import", label: "Перенести прогресс из браузера" },
      { value: "export", label: "Перенести прогресс в браузер" },
      { value: "guest", label: "Работать без аккаунта" },
      { value: "logout", label: "Выйти" },
      { value: "delete", label: "Удалить аккаунт" },
      { value: "cancel", label: "Закрыть", primary: true },
    ]
  );
  if (choice === "stats") go(`/${State.lang || (await getJSON("/data/languages.json")).languages[0].code}/stats`);
  if (choice === "import") { await offerImport(true); await reopenStore(); }
  if (choice === "export") await exportToBrowser();
  if (choice === "guest") { Account.mode = "guest"; await reopenStore(); renderModeBox(); }
  if (choice === "logout") await Account.signOut();
  if (choice === "delete") await deleteAccount();
}

async function deleteAccount() {
  const sure = await dialog("Удалить аккаунт?", "<p>Аккаунт и весь прогресс в нём будут удалены с сервера. Прогресс в этом браузере останется.</p>",
    [{ value: "no", label: "Отмена", primary: true }, { value: "yes", label: "Удалить" }]);
  if (sure !== "yes") return;
  await fetch("/api/account", { method: "DELETE", credentials: "same-origin" });
  Account.user = null; Account.mode = "guest"; await reopenStore(); renderModeBox();
  notice("Аккаунт удалён.");
}

// Copies account progress into this browser and switches to browser mode.
// For an exercise known to both, the more recent record wins; for a day,
// the larger count, so progress imported earlier from here is not doubled.
async function exportToBrowser() {
  const go_on = await dialog(
    "Перенести прогресс в браузер?",
    `<p>Прогресс аккаунта будет скопирован в этот браузер, и тренажёр перейдёт в режим «В этом браузере».</p>
     <p class="muted">Если упражнение уже есть в браузере, останется более свежая запись. Аккаунт при этом не меняется.</p>`,
    [{ value: "no", label: "Отмена" }, { value: "yes", label: "Перенести", primary: true }]
  );
  if (go_on !== "yes") return;
  await Store.flush();
  let total = 0;
  try {
    for (const { code } of (await getJSON("/data/languages.json")).languages) {
      const res = await getJSON(`/api/progress?lang=${code}`);
      const items = res.items || {}, days = res.days || {};
      const g = Guest.load(code);
      for (const [k, s] of Object.entries(items)) if (!g[k] || s.last >= g[k].last) g[k] = s;
      Guest.save(code, g);
      const gd = Guest.loadDays(code);
      for (const [d, v] of Object.entries(days)) if (!gd[d] || v.n > gd[d].n) gd[d] = v;
      Guest.saveDays(code, gd);
      total += Object.keys(items).length;
    }
  } catch {
    notice("Не удалось получить прогресс с сервера. Ничего не изменилось.");
    return;
  }
  Account.mode = "guest"; await reopenStore(); renderModeBox(); await route();
  const next = await dialog(
    "Прогресс в браузере",
    `<p>Скопировано упражнений: ${total}. Теперь прогресс хранится в этом браузере.</p>
     <p>Аккаунт больше не нужен? Его можно удалить вместе с данными на сервере.</p>`,
    [{ value: "keep", label: "Оставить аккаунт", primary: true }, { value: "delete", label: "Удалить аккаунт" }]
  );
  if (next === "delete") await deleteAccount();
}

// After sign-in, or on request: ask what to do with guest progress.
async function offerImport(force = false) {
  const langs = Guest.langsWithData();
  if (!langs.length) { if (force) notice("В этом браузере нет сохранённого прогресса."); return; }
  const seenKey = `drills:import-asked:${Account.user.email || Account.user.name}`;
  if (!force && localStorage.getItem(seenKey)) return;
  const total = langs.reduce((n, l) => n + Guest.count(l), 0);
  const choice = await dialog(
    "Перенести прогресс из браузера?",
    `<p>В этом браузере есть прогресс по ${total} упражнениям. Его можно добавить к аккаунту: счётчики ответов сложатся.</p>
     <p class="muted">Прогресс браузера при этом не удаляется.</p>`,
    [{ value: "skip", label: "Не переносить" }, { value: "merge", label: "Перенести", primary: true }]
  );
  localStorage.setItem(seenKey, "1");
  if (choice !== "merge") return;
  for (const lang of langs) {
    await fetch(`/api/progress?lang=${lang}`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "merge", items: Guest.load(lang), days: Guest.loadDays(lang) }),
    });
  }
  notice("Прогресс перенесён в аккаунт.");
}

async function reopenStore() {
  if (State.lang) {
    try { await Store.open(State.lang, Account.effectiveMode()); }
    catch { await Store.open(State.lang, "guest"); notice("Сервер недоступен, работаю с прогрессом браузера."); }
  }
}

function notice(text) {
  const n = $("notice");
  n.textContent = text; n.hidden = false;
  clearTimeout(notice.t); notice.t = setTimeout(() => { n.hidden = true; }, 6000);
}

// ---------- quiz logic ----------

// Esperanto typed without the special letters: cx, gx, hx, jx, sx, ux (the x-system).
const X_SYSTEM = { c: "ĉ", g: "ĝ", h: "ĥ", j: "ĵ", s: "ŝ", u: "ŭ" };
function norm(s) {
  s = s.normalize("NFC").toLowerCase().replace(/[’‘ʼ`]/g, "'");
  if (State.lang === "eo") s = s.replace(/([cghjsu])x/g, (_, c) => X_SYSTEM[c]);
  return s.replace(/[¿?¡!.,;:«»„“"()]/g, " ").replace(/\s+/g, " ").trim();
}
function stripAccents(s) {
  return s.replace(/ñ/g, "\u0001").replace(/ß/g, "ss").replace(/œ/g, "oe").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0001/g, "ñ");
}
function check(item, answer) {
  const a = norm(answer);
  if (!a) return null;
  // Options can differ only in a capital letter, so they are compared as they are.
  if (item.opts) return { ok: item.a.includes(answer), exact: true, right: answer };
  for (const right of item.a) if (norm(right) === a) return { ok: true, exact: true, right };
  // An option is clicked, not typed: hablo and habló are different answers there.
  if (!item.strict) for (const right of item.a) if (stripAccents(norm(right)) === stripAccents(a)) return { ok: true, exact: false, right };
  const kind = kindOf(item);
  // The whole sentence instead of the gap alone is right too.
  if (kind === "gap") {
    for (const right of item.a) {
      const whole = norm(sentenceWith(item, right));
      if (whole === a) return { ok: true, exact: true, right };
      if (!item.strict && stripAccents(whole) === stripAccents(a)) return { ok: true, exact: false, right };
    }
  }
  // Only a part of the sentence was typed: ask for the rest, do not count it.
  if (kind === "transform" || kind === "error") {
    const words = (s) => ` ${stripAccents(norm(s)).replace(/'/g, "' ")} `;
    if (item.a.some((right) => words(right).includes(words(answer)))) return { ok: false, partial: true };
  }
  return { ok: false };
}

function pickItems(items, n, extra) {
  const now = Date.now();
  const scored = items.map((it) => {
    const s = Store.stats(it.key);
    let w = Math.random();
    if (extra) w += extra(it);
    if (!s) w += 1;
    else {
      w += Math.min(s.wrong, 5) * 0.3;
      if (isHard(s)) w += 0.8;
      // Due exercises come before new ones; the longer overdue, the sooner.
      if (isDue(s, now)) w += 1.3 + Math.min((now - dueAt(s)) / DAY / 7, 1) * 0.3;
      else w -= 1.5;
    }
    return { it, w };
  });
  scored.sort((x, y) => y.w - x.w);
  return shuffle(scored.slice(0, n).map((x) => x.it));
}

function shuffle(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// The same sequence for the same text, so everybody gets the same daily task.
function seeded(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// "—" as an answer means "nothing goes here" (e.g. no article): drop the gap.
const sentenceWith = (item, answer) => answer === "—"
  ? item.q.replace(/\s*___(\s*\([^)]*\))?/, "").replace(/^\s+/, "").replace(/^\p{Ll}/u, (c) => c.toUpperCase())
  // An elided form joins the next word (l'aide); Italian "po'" is a word of its own.
  : item.q.replace(/['’]$/.test(answer) && !/\bpo['’]$/i.test(answer) ? /___(\s*\([^)]*\))?\s*/ : /___(\s*\([^)]*\))?/, answer);
// What a task asks for. A sub-topic may name its kind; without one it is a gap
// to fill, except "translate".
//   gap        fill ___ (typed, or chosen when there are options)
//   translate  q is Russian, the answer is typed
//   dictation  the first answer is read aloud and typed
//   hear       the first answer is read aloud and found among the options
//   error      q has a mistake; the person edits it
//   transform  q is rewritten as "task" says
//   build      the first answer is put together from its shuffled words
//   reply      q is a line or a situation, the options are whole phrases
const subOf = (item) => item.topic.subs.find((s) => s.id === item.sub);
const kindOf = (item) => subOf(item).kind || (item.sub === "translate" ? "translate" : "gap");
const isAudio = (item) => ["dictation", "hear"].includes(kindOf(item));
// What to do and how much to type: only the gap, or the whole sentence.
function instruction(item) {
  if (subOf(item).ask) return subOf(item).ask;
  const kind = kindOf(item);
  if (kind === "gap") {
    if (item.opts) return "Выберите, что вставить в пропуск.";
    return /___\s*\(/.test(item.q) ? "Впишите только пропущенное. В скобках — подсказка." : "Впишите только пропущенное.";
  }
  if (kind === "reply") return /[а-яё]/i.test(item.a[0]) ? "Выберите, что это значит." : "Выберите подходящую реплику.";
  return {
    translate: "Переведите всю фразу.", dictation: "Запишите всю фразу, которую услышали.", hear: "Выберите, что услышали.",
    error: "Исправьте ошибку, остальную фразу оставьте.", transform: `${item.task} Напишите всю фразу целиком.`, build: "Соберите фразу из слов.",
  }[kind];
}
const fullAnswer = (item, right = item.a[0]) => (kindOf(item) === "gap" ? sentenceWith(item, right) : right);

// ---------- screens and routing ----------

const State = { lang: null, langInfo: null, topics: null, session: null };

function show(screen) {
  for (const s of ["home", "topics", "setup", "quiz", "result"]) $(`screen-${s}`).hidden = s !== screen;
  scrollTo(0, 0);
}

function go(path) { history.pushState(null, "", path); route(); }

document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (a && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(a.getAttribute("href")); }
});
addEventListener("popstate", route);

async function route() {
  const [lang, topicId] = location.pathname.split("/").filter(Boolean);
  if (!lang) return renderHome();
  const langs = (await getJSON("/data/languages.json")).languages;
  const info = langs.find((l) => l.code === lang);
  if (!info) return renderHome();
  if (State.lang !== lang) {
    State.lang = lang; State.langInfo = info;
    State.topics = await getJSON(`/data/${lang}/index.json`);
    await reopenStore();
  }
  if (!topicId) return renderTopics();
  if (topicId === "stats") return renderStats();
  if (Object.hasOwn(SPECIAL, topicId) && (topicId !== "speed" || State.topics.speed)) return SPECIAL[topicId]();
  const meta = State.topics.topics.find((t) => t.slug === topicId) || State.topics.topics.find((t) => t.id === topicId);
  if (!meta) return renderTopics();
  if (meta.slug !== topicId) history.replaceState(null, "", `/${lang}/${meta.slug}`); // old long address
  renderSetup(await loadTopic(meta));
}

async function loadTopic(meta) {
  const topic = await getJSON(`/data/${State.lang}/${meta.id}.json`);
  topic.items.forEach((it) => { it.key = `${topic.id}/${it.id}`; it.strict = Boolean(topic.strict); it.topic = topic; });
  return topic;
}

const loadAll = () => Promise.all(State.topics.topics.map(loadTopic));
const canSpeak = () => "speechSynthesis" in window;


async function renderHome() {
  const langs = (await getJSON("/data/languages.json")).languages;
  $("screen-home").innerHTML = `
    <h1>Тренажёр</h1>
    <p class="lead">Короткие упражнения к языковым справочникам. Ответ проверяется сразу, ошибки возвращаются чаще.</p>
    <h2>Язык</h2>
    <div class="cards">${langs.map((l) => `<a class="card" data-link href="/${l.code}/"><b>${esc(l.name)}</b><small>${esc(l.native)}</small></a>`).join("")}</div>`;
  document.title = "Тренажёр";
  show("home");
}

function renderTopics() {
  const t = State.topics;
  $("screen-topics").innerHTML = `
    <p><a data-link href="/">←&nbsp;Языки</a></p>
    <h1>${esc(State.langInfo.name)}</h1>
    <p class="lead">Правила — в <a href="${esc(t.reference)}" target="_blank" rel="noopener">справочнике</a>.</p>
    <div class="cards starts">${[
      ["today", "Задание дня", "10 вопросов из разных тем, каждый день новые"],
      ["training", "Общая тренировка", "Все темы сразу, чаще — где вы ошибаетесь"],
      ["test", "С чего начать", "20 вопросов покажут, какие темы стоит пройти"],
      ...(t.speed ? [["speed", t.speed.title, t.speed.text]] : []),
    ].map(([path, title, text]) => `<a class="card" data-link href="/${State.lang}/${path}"><b>${title}</b><small>${text}</small></a>`).join("")}</div>
    <nav class="groups" aria-label="Группы тем">${t.groups.map((g) => `<button type="button" class="link" data-group="${esc(g.id)}">${esc(g.title)}</button>`).join("")}</nav>
    ${t.groups.map((g) => `<h2 id="group-${esc(g.id)}" tabindex="-1">${esc(g.title)}</h2>
    <div class="cards">${t.topics.filter((tp) => tp.group === g.id).map((tp) => {
      const st = topicStats(tp.id, tp.count);
      return `
      <a class="card" data-link href="/${State.lang}/${tp.slug}"><b>${esc(tp.title)}</b>${mark(tp.blurb)}<br>
      <small>${tp.count} упражнений · ${esc(tp.ref.label)}</small>
      ${progressBar(st)}<small class="pline">${esc(progressLine(st))}</small></a>`;
    }).join("")}</div>`).join("")}
    <p class="center"><a data-link href="/${State.lang}/stats">Статистика&nbsp;→</a></p>`;
  // Buttons, not #links: a hash change would run the router and jump to the top.
  for (const b of $("screen-topics").querySelectorAll("[data-group]")) {
    b.onclick = () => {
      const h = $(`group-${b.dataset.group}`);
      h.scrollIntoView();
      h.focus({ preventScroll: true });
    };
  }
  document.title = `${State.langInfo.name} · Тренажёр`;
  show("topics");
  markDailyDone();
}

// ---------- practice calendar ----------
// Dates step by calendar day, not by 24 hours: days are 23 or 25 hours long when
// the clocks change.

const CAL_WEEKS = 5;
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
const mondayOf = (date) => addDays(date, -((date.getDay() + 6) % 7));
const daysAgo = (now, n) => today(addDays(new Date(now), -n).getTime());

function practiceSummary(days, now) {
  let active30 = 0, answers30 = 0;
  for (let i = 0; i < 30; i++) { const d = days[daysAgo(now, i)]; if (d) { active30++; answers30 += d.n; } }
  const first = days[today(now)] ? 0 : 1;
  let streak = 0;
  while (days[daysAgo(now, first + streak)]) streak++;
  const all = Object.values(days);
  return { active30, answers30, streak, activeAll: all.length, answersAll: all.reduce((n, d) => n + d.n, 0) };
}

// Page 0 ends with the current week; the last page holds the first day of practice.
function lastPracticePage(days, now) {
  const first = Object.keys(days).sort()[0];
  if (!first) return 0;
  const [y, m, d] = first.split("-").map(Number);
  const weeks = Math.round((mondayOf(new Date(now)) - mondayOf(new Date(y, m - 1, d))) / (7 * DAY));
  return Math.max(0, Math.floor(weeks / CAL_WEEKS));
}

// One row per week (Mon–Sun), one cell per day.
function practiceCalendar(days, now, page) {
  const level = (d) => (!d ? 0 : d.n < 10 ? 1 : d.n < 30 ? 2 : 3);
  const short = (date) => `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  const full = (date) => `${short(date)} ${date.getFullYear()}`;
  const from = addDays(mondayOf(new Date(now)), -7 * (CAL_WEEKS * (page + 1) - 1));
  const to = page ? addDays(from, 7 * CAL_WEEKS - 1) : new Date(now);
  const rows = [];
  for (let w = 0; w < CAL_WEEKS; w++) {
    const start = addDays(from, w * 7);
    const cells = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(start, i);
      if (date.getTime() > now) { cells.push(`<span class="day future"></span>`); continue; }
      const key = today(date.getTime());
      const d = days[key];
      const label = `${full(date)}: ${d ? `${d.n} ответов, верно ${d.ok}` : "нет занятий"}`;
      cells.push(`<span class="day l${level(d)}${key === today(now) ? " today" : ""}" title="${label}" aria-label="${label}">${date.getDate()}</span>`);
    }
    rows.push(`<span class="wk">${short(start)}</span>${cells.join("")}`);
  }
  const dow = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map((d) => `<span class="dow">${d}</span>`).join("");
  const sameYear = from.getFullYear() === to.getFullYear();
  return { period: `${sameYear ? short(from) : full(from)} — ${full(to)}`, cells: `<span></span>${dow}${rows.join("")}` };
}

async function renderStats() {
  const t = State.topics;
  const now = Date.now();
  const topics = await Promise.all(t.topics.map((m) => getJSON(`/data/${State.lang}/${m.id}.json`).then((d) => ({ meta: m, data: d }))));
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");

  const rows = topics.map(({ meta }) => {
    const st = topicStats(meta.id, meta.count, now);
    return `<tr><td><a data-link href="/${State.lang}/${meta.slug}">${esc(meta.title)}</a>${progressBar(st)}</td>
      <td>${st.mastered}/${st.total}</td><td>${st.hard}</td><td>${st.due}</td><td>${st.fresh}</td><td>${pct(st.answers - st.wrong, st.answers)}</td></tr>`;
  }).join("");

  // Mistakes by task type, across topics.
  const bySub = new Map();
  for (const { data } of topics) {
    for (const it of data.items) {
      const s = Store.stats(`${data.id}/${it.id}`);
      if (!s) continue;
      const label = data.subs.find((x) => x.id === it.sub).label;
      const k = `${data.title} — ${label}`;
      const v = bySub.get(k) || { answers: 0, wrong: 0 };
      v.answers += s.seen; v.wrong += s.wrong; bySub.set(k, v);
    }
  }
  const subRows = [...bySub.entries()].sort((a, b) => b[1].wrong / b[1].answers - a[1].wrong / a[1].answers)
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.answers}</td><td>${v.wrong}</td><td>${pct(v.answers - v.wrong, v.answers)}</td></tr>`).join("");

  const { active30, answers30, streak, activeAll, answersAll } = practiceSummary(Store.days, now);
  const lastPage = lastPracticePage(Store.days, now);

  $("screen-setup").innerHTML = `
    <p><a data-link href="/${State.lang}/">←&nbsp;Все темы</a></p>
    <h1>Статистика</h1>
    <p class="lead">${esc(State.langInfo.name)} · ${Account.effectiveMode() === "account" ? "прогресс аккаунта" : "прогресс этого браузера"}</p>
    <h2>Занятия</h2>
    <div class="cal-nav">
      ${lastPage ? `<button type="button" class="icon-btn" id="cal-older" aria-label="Раньше" title="Раньше">←</button>` : ""}
      <span id="cal-period" aria-live="polite"></span>
      ${lastPage ? `<button type="button" class="icon-btn" id="cal-newer" aria-label="Позже" title="Позже">→</button>` : ""}
    </div>
    <div class="cal" id="cal"></div>
    <p class="legend muted small">Клетка — день, число — дата, рамка — сегодня. Цвет — сколько ответов:
      <span class="day l0"></span> нет <span class="day l1"></span> 1–9 <span class="day l2"></span> 10–29 <span class="day l3"></span> 30 и больше</p>
    <p class="muted">За 30 дней: дней с занятиями ${active30}, ответов ${answers30}. Дней подряд: ${streak}.<br>
    За всё время: дней с занятиями ${activeAll}, ответов ${answersAll}.</p>
    <h2>Темы</h2>
    <div class="table-wrap"><table class="stats">
      <thead><tr><th>Тема</th><th>Освоено</th><th>Трудные</th><th>Повтор</th><th>Новые</th><th>Верно</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <h2>Типы заданий</h2>
    ${subRows ? `<div class="table-wrap"><table class="stats">
      <thead><tr><th>Задание</th><th>Ответов</th><th>Ошибок</th><th>Верно</th></tr></thead>
      <tbody>${subRows}</tbody></table></div>` : `<p class="muted">Пока нет ответов.</p>`}
    <p class="muted small">Освоено — 3 верных ответа подряд. Трудные — были ошибки, и ещё нет двух верных ответов подряд.
    Повтор — подошёл срок повторить: после каждого верного ответа подряд упражнение возвращается позже (через 1, 3, 7, 21, 60 дней), после ошибки — сразу.</p>`;
  const days = Store.days;
  let page = 0;
  const drawCalendar = () => {
    const { period, cells } = practiceCalendar(days, now, page);
    $("cal").innerHTML = cells;
    $("cal-period").textContent = period;
    if (lastPage) { $("cal-older").disabled = page >= lastPage; $("cal-newer").disabled = page <= 0; }
  };
  if (lastPage) {
    $("cal-older").onclick = () => { page++; drawCalendar(); };
    $("cal-newer").onclick = () => { page--; drawCalendar(); };
  }
  drawCalendar();
  document.title = `Статистика · ${State.langInfo.name} · Тренажёр`;
  show("setup");
}

function renderSetup(topic) {
  const subs = topic.subs.map((s) => {
    const n = topic.items.filter((i) => i.sub === s.id).length;
    return `<label class="check"><input type="checkbox" name="sub" value="${s.id}" checked> ${esc(s.label)} <span class="muted">(${n})</span></label>`;
  }).join("");
  const st = topicStats(topic.id, topic.items.length);
  const modes = [
    { id: "mix", label: "Вперемешку", hint: "сначала то, что пора повторить, и ошибки", n: topic.items.length },
    { id: "due", label: "К повторению", n: st.due },
    { id: "hard", label: "Трудные", n: st.hard },
    { id: "new", label: "Новые", n: st.fresh },
  ];
  $("screen-setup").innerHTML = `
    <p><a data-link href="/${State.lang}/">←&nbsp;Все темы</a></p>
    <h1>${esc(topic.title)}</h1>
    <p class="muted">${mark(topic.blurb)} Правило: <a href="${esc(topic.ref.url)}" target="_blank" rel="noopener">${esc(topic.ref.label)} справочника</a>.</p>
    <div class="topic-progress">${progressBar(st)}<small class="pline">${esc(progressLine(st))}</small></div>
    <form id="setup-form">
      <fieldset><legend>Какие упражнения</legend><div class="seg">
        ${modes.map((m, i) => `<label title="${esc(m.hint || "")}"><input type="radio" name="mode" value="${m.id}" ${i === 0 ? "checked" : ""} ${m.n ? "" : "disabled"}><span>${m.label}${m.id === "mix" ? "" : ` (${m.n})`}</span></label>`).join("")}
      </div></fieldset>
      <fieldset><legend>Что тренировать</legend>${subs}</fieldset>
      <fieldset><legend>Сколько вопросов</legend><div class="seg">
        ${[10, 20, 40].map((n, i) => `<label><input type="radio" name="n" value="${n}" ${i === 0 ? "checked" : ""}><span>${n}</span></label>`).join("")}
      </div></fieldset>
      <button class="btn" type="submit">Начать&nbsp;→</button>
    </form>`;
  $("setup-form").onsubmit = (e) => {
    e.preventDefault();
    const chosen = [...e.target.querySelectorAll("input[name=sub]:checked")].map((x) => x.value);
    if (!chosen.length) return;
    const n = Number(e.target.querySelector("input[name=n]:checked").value);
    const mode = e.target.querySelector("input[name=mode]:checked").value;
    const now = Date.now();
    const keep = {
      mix: () => true,
      due: (s) => isDue(s, now),
      hard: (s) => isHard(s),
      new: (s) => !s,
    }[mode];
    const pool = topic.items.filter((i) => chosen.includes(i.sub) && keep(Store.stats(i.key)) && (canSpeak() || !isAudio(i)));
    if (!pool.length) {
      notice(canSpeak() ? "В этом режиме для выбранных заданий упражнений нет." : "Этот браузер не умеет читать вслух, а задания здесь на слух. Откройте тему в другом браузере.");
      return;
    }
    start(topic, pickItems(pool, n));
  };
  document.title = `${topic.title} · Тренажёр`;
  show("setup");
}

// "from" is the topic, or one of the SPECIAL pages: { title, again, after }.
function start(from, items) {
  State.session = { from, items, i: 0, right: 0, count: 0, mistakes: [], answered: false };
  const acc = $("q-accents");
  acc.innerHTML = "";
  for (const ch of ACCENTS[State.lang] || []) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = ch;
    b.onclick = () => insertAtCursor($("q-input"), ch);
    acc.appendChild(b);
  }
  $("q-input").lang = State.lang;
  show("quiz");
  renderQuestion();
}

function renderQuestion() {
  const S = State.session;
  const item = S.items[S.i];
  S.answered = false; S.shown = null;
  $("q-count").textContent = `${S.i + 1} / ${S.items.length}`;
  $("q-score").textContent = `Верно: ${S.right}`;
  $("q-progress").style.width = `${(S.i / S.items.length) * 100}%`;
  const kind = kindOf(item);
  const label = subOf(item).label;
  $("q-sub").textContent = S.from.subs ? label : `${item.topic.title} · ${label}`;
  $("q-text").innerHTML = isAudio(item)
    ? `<button type="button" class="ghost" id="q-play">🔊 Прослушать ещё раз</button>`
    : esc(kind === "build" ? item.ru : item.q).replace("___", '<span class="gap">&nbsp;</span>');
  // The translation would give a dictation away; it comes with the answer.
  $("q-do").innerHTML = mark(instruction(item));
  $("q-ru").innerHTML = isAudio(item) || kind === "build" ? "" : mark(item.ru || "");
  $("q-feedback").hidden = true;
  $("q-next").hidden = true;
  $("q-speak").hidden = true;
  const opts = $("q-opts");
  opts.innerHTML = "";
  opts.classList.toggle("column", kind === "reply");
  if (isAudio(item)) {
    $("q-play").onclick = speak;
    speak();
  }
  if (kind === "build") {
    $("q-form").hidden = true;
    renderBuild(item, opts);
  } else if (item.opts) {
    $("q-form").hidden = true;
    for (const o of shuffle(item.opts)) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = o;
      b.onclick = () => answer(o, b);
      opts.appendChild(b);
    }
  } else {
    $("q-form").hidden = false;
    $("q-input").value = kind === "error" ? item.q : "";
    $("q-input").placeholder = kind === "gap" ? "Только пропущенное" : "Вся фраза";
    $("q-input").disabled = false;
    $("q-form").querySelector("button[type=submit]").disabled = false;
    $("q-input").focus();
  }
}

// Words to tap in order; a tap on a chosen word puts it back.
function renderBuild(item, box) {
  const words = item.a[0].replace(/[.!?¡¿,]/g, "").split(" ");
  let bank = shuffle(words);
  if (bank.join(" ") === words.join(" ")) bank = [...bank.slice(1), bank[0]];
  const line = document.createElement("div");
  const rest = document.createElement("div");
  line.className = "built"; rest.className = "opts";
  line.setAttribute("aria-label", "Ваша фраза");
  const done = document.createElement("button");
  done.type = "button"; done.className = "btn"; done.textContent = "Проверить"; done.disabled = true;
  done.onclick = () => answer([...line.children].map((b) => b.textContent).join(" "));
  for (const w of bank) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = w;
    b.onclick = () => {
      (b.parentNode === rest ? line : rest).appendChild(b);
      done.disabled = rest.children.length > 0;
      b.focus();
    };
    rest.appendChild(b);
  }
  box.append(line, rest, done);
}

function answer(value, button) {
  const S = State.session;
  if (S.answered) return;
  const item = S.items[S.i];
  const res = check(item, value);
  if (!res) return;
  if (res.partial) {
    const fb = $("q-feedback");
    fb.className = "feedback";
    fb.innerHTML = "<p>Это только часть. Напишите фразу целиком: ответ пока не засчитан.</p>";
    fb.hidden = false;
    $("q-input").focus();
    return;
  }
  S.answered = true; S.count++;
  Store.record(item.key, res.ok);
  if (res.ok) S.right++; else S.mistakes.push({ item, given: value });

  const kind = kindOf(item);
  if (kind === "build") {
    for (const b of $("q-opts").querySelectorAll("button")) b.disabled = true;
  } else if (item.opts) {
    for (const b of $("q-opts").children) {
      b.disabled = true;
      if (item.a.includes(b.textContent)) b.classList.add("right");
      else if (b === button) b.classList.add("wrong");
    }
  } else {
    $("q-input").disabled = true;
    $("q-form").querySelector("button[type=submit]").disabled = true;
  }
  // Of several right answers, show the one the person gave; the rest go below.
  const right = res.ok ? res.right : item.a[0];
  const main = fullAnswer(item, right);
  S.shown = right;
  let html;
  if (res.ok && res.exact) html = `<p><b>Верно.</b> ${esc(main)}</p>`;
  else if (res.ok) html = `<p><b>Верно, но проверьте ударение:</b> ${esc(res.right)}</p>`;
  else html = `<p><b>Правильно:</b> ${esc(main)}</p>`;
  if (item.a.length > 1) {
    const others = item.a.filter((a) => a !== right);
    const rest = kind === "gap" ? others.join(", ") : others.slice(0, 3).join(" · ");
    html += `<p class="muted">${kind === "gap" ? "Также подходит" : "Другие варианты"}: ${esc(rest)}</p>`;
  }
  if (isAudio(item) && item.ru) html += `<p class="muted">${mark(item.ru)}</p>`;
  html += `<p>${mark(item.why)} <a href="${esc(ruleUrl(item))}" target="_blank" rel="noopener">Правило&nbsp;→</a></p>
    <p class="report"><button type="button" class="link" id="q-report">Сообщить об ошибке</button></p>`;
  const fb = $("q-feedback");
  fb.innerHTML = html;
  $("q-report").onclick = () => report(item, value);
  fb.className = `feedback ${res.ok ? "ok" : "bad"}`;
  fb.hidden = false;
  $("q-next").hidden = false;
  $("q-speak").hidden = !canSpeak() || isAudio(item);
  $("q-score").textContent = `Верно: ${S.right}`;
  $("q-next").focus();
}

// A mistake in the exercise itself. The answer and the exercise go along, so
// the person only picks a reason.
async function report(item, given) {
  const link = $("q-report");
  const reasons = [["answer", "Мой ответ тоже верный"], ["translation", "Ошибка в переводе"], ["explanation", "Ошибка в объяснении"], ["other", "Другое"]];
  const choice = await dialog("Сообщить об ошибке",
    `<p class="muted">Ваш ответ: ${esc(given)}</p>
     ${reasons.map(([id, label], i) => `<label class="check"><input type="radio" name="report-reason" value="${id}" ${i === 0 ? "checked" : ""}> ${label}</label>`).join("")}
     <p><label for="report-comment">Комментарий, если нужен</label>
     <textarea id="report-comment" class="field" rows="3" maxlength="500"></textarea></p>`,
    [{ value: "send", label: "Отправить", primary: true }, { value: "cancel", label: "Отмена" }]);
  if (choice !== "send") return;
  const body = {
    lang: State.lang, item: item.key, answer: given,
    reason: document.querySelector("input[name=report-reason]:checked").value,
    comment: $("report-comment").value,
  };
  link.disabled = true;
  const res = await fetch("/api/report", {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).catch(() => null);
  if (res && res.ok) { link.replaceWith("Спасибо, сообщение отправлено."); return; }
  link.disabled = false;
  notice(res && res.status === 429 ? "Слишком много сообщений. Попробуйте позже." : "Не удалось отправить сообщение. Попробуйте позже.");
}

function speak() {
  const S = State.session;
  const item = S.items[S.i];
  // "What does it mean" has a Russian answer: read the Spanish question instead.
  // An audio task keeps reading its own phrase; elsewhere it is the answer on the screen.
  const phrase = fullAnswer(item, (!isAudio(item) && S.shown) || item.a[0]);
  const u = new SpeechSynthesisUtterance(/[а-яё]/i.test(phrase) ? item.q : phrase);
  const tag = SPEECH[State.lang] || State.lang;
  u.lang = tag;
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang === tag) || voices.find((v) => v.lang.startsWith(State.lang));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

function next() {
  const S = State.session;
  S.i++;
  if (S.i >= S.items.length) renderResult(); else renderQuestion();
}

function renderResult() {
  const S = State.session;
  const again = S.from.again || (() => renderSetup(S.from));
  if (!S.count) { if (S.from.again) go(`/${State.lang}/`); else again(); return; }
  Store.flush();
  const list = S.mistakes.map(({ item, given }) => {
    const main = ["translate", "error", "transform", "reply"].includes(kindOf(item)) ? `${item.q} → ${item.a[0]}` : fullAnswer(item);
    return `<li><b>${esc(main)}</b><br><span class="muted">Ваш ответ: ${esc(given)}</span><br>${mark(item.why)}</li>`;
  }).join("");
  $("screen-result").innerHTML = `
    <p class="score">${S.right} / ${S.count}</p>
    <p class="lead">${S.right === S.count ? "Без ошибок." : `Ошибок: ${S.mistakes.length}. Они вернутся чаще в следующих подходах.`}</p>
    ${S.from.after ? S.from.after(S) : ""}
    ${list ? `<h2>Разбор ошибок</h2><ol class="mistakes">${list}</ol>` : ""}
    <div class="row">
      ${S.mistakes.length ? `<button class="btn" id="r-retry">Повторить ошибки</button>` : ""}
      ${S.from.once ? "" : `<button class="ghost" id="r-again">Ещё подход</button>`}
      <a class="ghost" data-link href="/${State.lang}/">Все темы</a>
    </div>`;
  if (S.mistakes.length) $("r-retry").onclick = () => start(S.from, shuffle(S.mistakes.map((m) => m.item)));
  if ($("r-again")) $("r-again").onclick = again;
  show("result");
}

// ---------- pages that mix topics ----------

const SPECIAL = { today: renderToday, training: renderTraining, test: renderTest, speed: renderSpeed };

function renderIntro(title, text, extra, onStart) {
  $("screen-setup").innerHTML = `
    <p><a data-link href="/${State.lang}/">←&nbsp;Все темы</a></p>
    <h1>${esc(title)}</h1>
    <p>${esc(text)}</p>
    <form id="setup-form">${extra}<button class="btn" type="submit">Начать&nbsp;→</button></form>`;
  $("setup-form").onsubmit = (e) => { e.preventDefault(); onStart(e.target); };
  document.title = `${title} · ${State.langInfo.name} · Тренажёр`;
  show("setup");
}

const COUNTS = `<fieldset><legend>Сколько вопросов</legend><div class="seg">
  ${[10, 20, 40].map((n, i) => `<label><input type="radio" name="n" value="${n}" ${i === 0 ? "checked" : ""}><span>${n}</span></label>`).join("")}
</div></fieldset>`;

const DAILY_COUNT = 10;

function dailyItems(topics, date) {
  const random = seeded(`${State.lang} ${date}`);
  return shuffle(topics, random)
    .map((t) => t.items.filter((i) => !isAudio(i)))
    .filter((list) => list.length).slice(0, DAILY_COUNT)
    .map((list) => list[Math.floor(random() * list.length)]);
}

// Done when every question was answered on that date. This comes from the stored
// progress, so an account knows it on every device.
const dailyDone = (items, date) => items.every((i) => { const s = Store.stats(i.key); return s && today(s.last) === date; });

// The card on the language page. Topics are loaded only when there were enough answers today.
async function markDailyDone() {
  const date = today(), small = document.querySelector("#screen-topics .starts a[href$='/today'] small");
  const day = Store.days[date];
  if (!small || !day || day.n < DAILY_COUNT) return;
  const topics = await loadAll().catch(() => null);
  if (topics && small.isConnected && dailyDone(dailyItems(topics, date), date)) small.textContent = "✓ Сегодня пройдено, завтра будут новые вопросы";
}

async function renderToday() {
  const topics = await loadAll();
  const date = today();
  const items = dailyItems(topics, date);
  const title = `Задание дня, ${date.split("-").reverse().slice(0, 2).join(".")}`;
  const begin = () => start({ title, again: renderToday, once: true }, items);
  if (!dailyDone(items, date)) {
    renderIntro(title, "Десять вопросов из разных тем. Сегодня они одинаковые у всех, завтра будут другие. Страницу можно добавить в закладки.", "", begin);
    return;
  }
  renderIntro(title, "✓ Сегодня вы уже прошли это задание. Пройти ещё раз? Вопросы будут те же, новые появятся завтра.", "", begin);
  // Another practice is the main button here, so a habitual tap does not start a repeat.
  $("setup-form").innerHTML = `<div class="row"><a class="btn" data-link href="/${State.lang}/training">Общая тренировка&nbsp;→</a>
    <button class="ghost" type="submit">Пройти ещё раз</button></div>`;
}

async function renderTraining() {
  const topics = await loadAll();
  // The share of mistakes in a topic, so weak topics come up more often.
  const weak = new Map(topics.map((t) => {
    const st = topicStats(t.id, t.items.length);
    return [t, st.answers ? st.wrong / st.answers : 0];
  }));
  renderIntro("Общая тренировка", "Вопросы из всех тем. Сначала то, что пора повторить; темы, где вы чаще ошибаетесь, попадаются чаще.", COUNTS, (form) => {
    const n = Number(form.querySelector("input[name=n]:checked").value);
    const pool = topics.flatMap((t) => t.items).filter((i) => canSpeak() || !isAudio(i));
    start({ title: "Общая тренировка", again: renderTraining }, pickItems(pool, n, (it) => weak.get(it.topic)));
  });
}

async function renderTest() {
  // The index lists the basic topics first; topics on hearing and rewriting are left out.
  const topics = (await loadAll()).filter((t) => t.items.some((i) => kindOf(i) === "gap")).slice(0, 20);
  renderIntro("С чего начать", `${topics.length} вопросов, по одному из каждой основной темы. В конце — список тем, с которых стоит начать. Один вопрос не измеряет уровень, но слабые места видны.`, "", () => {
    const items = topics.map((t) => shuffle(t.items.filter((i) => kindOf(i) === "gap"))[0]);
    start({ title: "С чего начать", again: renderTest, after: testResult }, items);
  });
}

function testResult(S) {
  const wrong = new Set(S.mistakes.map((m) => m.item.topic.id));
  const done = S.items.slice(0, S.count).map((i) => i.topic.id);
  const link = (t) => `<li><a data-link href="/${State.lang}/${t.slug}">${esc(t.title)}</a></li>`;
  const pick = (f) => State.topics.topics.filter((t) => done.includes(t.id) && f(t.id)).map(link).join("");
  const start = pick((id) => wrong.has(id)), later = pick((id) => !wrong.has(id));
  return `${start ? `<h2>Начните с этих тем</h2><ul>${start}</ul>` : ""}
    ${later ? `<h2>Эти можно отложить</h2><ul>${later}</ul>` : ""}`;
}

// ---------- conjugations against the clock ----------
// No spaced repetition here: only the best result, kept in this browser.

const SPEED_SECONDS = 60;

async function renderSpeed() {
  const data = await getJSON(`/data/${State.lang}/${State.topics.speed.file}.json`);
  const bestKey = `drills:speed:${State.lang}`;
  const best = () => { try { return Number(localStorage.getItem(bestKey)) || 0; } catch { return 0; } };
  const extra = `<fieldset><legend>Что назвать</legend>${data.tenses.map((t, i) =>
    `<label class="check"><input type="checkbox" name="tense" value="${esc(t.id)}" ${i < 3 ? "checked" : ""}> ${esc(t.label)}</label>`).join("")}</fieldset>
    ${best() ? `<p class="muted">Лучший результат: ${best()}</p>` : ""}`;
  renderIntro(State.topics.speed.title, "Минута на то, чтобы назвать как можно больше форм. Пишите форму и нажимайте Enter. Форма засчитывается, только если написана точно, со всеми знаками над буквами.", extra, (form) => {
    const tenses = [...form.querySelectorAll("input[name=tense]:checked")].map((x) => x.value);
    if (tenses.length) runSpeed(data, tenses, bestKey, best());
  });
}

function runSpeed(data, tenses, bestKey, best) {
  const cards = [];
  for (const v of data.verbs) for (const t of data.tenses) {
    // Without persons (three forms of a verb, word building) there is one form per task.
    if (tenses.includes(t.id) && v.forms[t.id]) v.forms[t.id].forEach((form, i) => cards.push({ verb: v, tense: t, person: data.persons[i], form }));
  }
  let deck = shuffle(cards), card, right = 0;
  const missed = [];
  const until = Date.now() + SPEED_SECONDS * 1000;
  const box = $("screen-setup");
  box.innerHTML = `
    <div class="bar"><span id="s-time" role="timer"></span><span id="s-score"></span></div>
    <p class="sub-label" id="s-tense"></p><p class="question" id="s-q"></p>
    <form id="s-form" autocomplete="off"><input id="s-input" class="field" type="text" spellcheck="false" autocapitalize="off" aria-label="Форма глагола" lang="${State.lang}">
      <div class="accents">${(ACCENTS[State.lang] || []).filter((c) => /\p{L}/u.test(c)).map((c) => `<button type="button">${c}</button>`).join("")}</div>
      <button class="btn" type="submit">Дальше&nbsp;→</button></form>
    <p id="s-last" class="muted" aria-live="polite">&nbsp;</p>`;
  const input = $("s-input");
  const shown = (c) => `${c.person || ""} ${c.form.replaceAll("/", " / ")}`.trim();
  for (const b of box.querySelectorAll(".accents button")) b.onclick = () => insertAtCursor(input, b.textContent);
  const draw = () => {
    if (!deck.length) deck = shuffle(cards);
    card = deck.pop();
    $("s-tense").textContent = card.tense.label;
    $("s-q").textContent = card.person ? `${card.person} · ${card.verb.inf}` : card.verb.inf;
    $("s-score").textContent = `Верно: ${right}`;
    input.value = ""; input.focus();
  };
  const tick = () => {
    if (!document.contains(input)) return clearInterval(timer); // the person left the page
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left <= 0) { clearInterval(timer); return finish(); }
    $("s-time").textContent = `${left} с`;
  };
  const finish = () => {
    if (right > best) try { localStorage.setItem(bestKey, String(right)); } catch {}
    box.innerHTML = `<p class="score">${right}</p>
      <p class="lead">${right > best && best ? `Новый рекорд, раньше было ${best}.` : right > best ? "Первый результат записан." : `Лучший результат: ${best}.`}</p>
      ${missed.length ? `<h2>Что не вышло</h2><ul class="mistakes">${missed.map((m) => `<li><b>${esc(shown(m))}</b> <span class="muted">— ${esc(m.verb.inf)}, ${esc(m.tense.label)}. Ваш ответ: ${esc(m.given || "—")}</span></li>`).join("")}</ul>` : ""}
      <div class="row"><button class="btn" id="s-again">Ещё раз</button><a class="ghost" data-link href="/${State.lang}/">Все темы</a></div>`;
    $("s-again").onclick = renderSpeed;
  };
  $("s-form").onsubmit = (e) => {
    e.preventDefault();
    const given = input.value.trim();
    const ok = card.form.split("/").some((f) => norm(f) === norm(given)); // got/gotten
    if (ok) right++; else missed.push({ ...card, given });
    $("s-last").textContent = ok ? `✓ ${card.form}` : `✗ ${shown(card)}`;
    draw();
  };
  const timer = setInterval(tick, 250);
  draw(); tick();
}

function insertAtCursor(input, ch) {
  const { selectionStart: s, selectionEnd: e, value } = input;
  input.value = value.slice(0, s) + ch + value.slice(e);
  input.setSelectionRange(s + 1, s + 1);
  input.focus();
}

// ---------- theme ----------

function initTheme() {
  const root = document.documentElement;
  const buttons = document.querySelectorAll("[data-theme-choice]");
  const current = () => root.getAttribute("data-theme") || "auto";
  const mark = () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeChoice === current())));
  buttons.forEach((b) => b.addEventListener("click", () => {
    const c = b.dataset.themeChoice;
    if (c === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", c);
    try { if (c === "auto") localStorage.removeItem("theme"); else localStorage.setItem("theme", c); } catch {}
    mark();
  }));
  mark();
}

// ---------- start ----------

async function init() {
  initTheme();
  $("q-form").onsubmit = (e) => { e.preventDefault(); answer($("q-input").value); };
  $("q-next").onclick = next;
  $("q-speak").onclick = speak;
  $("q-quit").onclick = renderResult;
  document.addEventListener("keydown", (e) => {
    const S = State.session;
    if ($("screen-quiz").hidden || !S || $("dlg").open) return;
    if (e.key === "Enter" && S.answered && e.target.tagName !== "BUTTON") { e.preventDefault(); next(); }
    const item = S.items[S.i];
    if (!S.answered && item && item.opts && e.target.tagName !== "INPUT" && /^[1-9]$/.test(e.key)) {
      const b = $("q-opts").children[Number(e.key) - 1];
      if (b) b.click();
    }
  });

  await Account.refresh();
  const params = new URLSearchParams(location.search);
  const authStatus = params.get("auth");
  if (authStatus) {
    // The server sends the person back to the page they signed in from; the
    // stored path is only a fallback for links that end on the home page.
    const stored = localStorage.getItem("drills:return");
    const back = location.pathname === "/" && stored ? stored : location.pathname;
    localStorage.removeItem("drills:return");
    history.replaceState(null, "", back);
  }
  if (authStatus === "signed_in" && Account.user) {
    Account.mode = "account";
    await offerImport();
  } else if (authStatus === "link_expired") {
    notice("Ссылка для входа устарела или уже использована. Запросите новую.");
  } else if (authStatus === "login_failed") {
    notice("Войти не удалось. Попробуйте ещё раз или выберите другой способ входа; можно продолжать и без аккаунта.");
  } else if (authStatus === "login_cancelled") {
    notice("Вход отменён. Можно продолжать без аккаунта.");
  } else if (authStatus === "login_other_browser") {
    notice("Вход не завершился: похоже, он начался в другом браузере или приложении. Откройте drills.f-y.name в Safari или Chrome и войдите ещё раз.");
  }
  renderModeBox();
  await route();
  if (!Account.mode) await chooseMode();
}

init();
