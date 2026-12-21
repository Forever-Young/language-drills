// Search engines and link previews (Telegram, WhatsApp, Slack) read the HTML
// without running app.js, so pages get their title, description and Open Graph
// tags here, plus a plain list of links for crawlers. Also sitemap, robots, llms.

const SITE = "Тренажёр";
const SITE_DESC = "Упражнения к справочникам по языкам: выбор формы, спряжение и перевод с русского, с проверкой ответа и объяснением. Без регистрации; прогресс можно сохранить в аккаунте.";

// Pages that mix topics; the same names are routes in public/app.js.
const SPECIAL = {
  today: ["Задание дня", "Десять вопросов из разных тем, каждый день новые, с проверкой ответа и объяснением."],
  training: ["Общая тренировка", "Вопросы из всех тем сразу; чаще встречаются те, где вы ошибаетесь."],
  test: ["С чего начать", "Короткий тест: 20 вопросов покажут, с каких тем стоит начать."],
};

const specialPages = (index) => (index.speed ? { ...SPECIAL, speed: [index.speed.title, `${index.speed.text}.`] } : SPECIAL);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function asset(env, origin, path) {
  const res = await env.ASSETS.fetch(new Request(origin + path));
  return res.ok ? res : null;
}

async function assetJSON(env, origin, path) {
  const res = await asset(env, origin, path);
  return res ? res.json() : null;
}

async function languages(env, origin) {
  return (await assetJSON(env, origin, "/data/languages.json"))?.languages || [];
}

// What a page path means: { status, title, description, links, noindex }.
async function describe(env, origin, path) {
  const langs = await languages(env, origin);
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) {
    return {
      status: 200, title: `${SITE}: упражнения к справочникам по языкам`, description: SITE_DESC,
      heading: SITE, links: langs.map((l) => ({ href: `/${l.code}/`, text: l.name })),
    };
  }
  const lang = langs.find((l) => l.code === parts[0]);
  if (!lang || parts.length > 2) return notFound();
  const index = await assetJSON(env, origin, `/data/${lang.code}/index.json`);
  if (!index) return notFound();
  if (parts.length === 1) {
    const names = index.topics.slice(0, 6).map((t) => t.title).join(", ");
    return {
      status: 200, lang: lang.code, canonical: `/${lang.code}/`,
      title: `${lang.name}: упражнения · ${SITE}`,
      description: `${index.topics.length} тем с проверкой ответа: ${names} и другие. Объяснение после каждого ответа и ссылка на правило в справочнике.`,
      heading: `${lang.name}: упражнения`,
      links: index.topics.map((t) => ({ href: `/${lang.code}/${t.slug || t.id}`, text: t.title, note: t.blurb })),
    };
  }
  if (parts[1] === "stats") {
    return { status: 200, lang: lang.code, noindex: true, title: `Статистика · ${lang.name} · ${SITE}`, description: "Ваш прогресс по темам.", heading: "Статистика" };
  }
  const special = specialPages(index);
  if (Object.hasOwn(special, parts[1])) {
    const [title, description] = special[parts[1]];
    return {
      status: 200, lang: lang.code, canonical: `/${lang.code}/${parts[1]}`, title: `${title} · ${lang.name} · ${SITE}`, description,
      heading: title, links: [{ href: `/${lang.code}/`, text: `Все темы: ${lang.name}` }],
    };
  }
  const topic = index.topics.find((t) => (t.slug || t.id) === parts[1] || t.id === parts[1]);
  if (!topic) return notFound();
  return {
    status: 200, lang: lang.code, canonical: `/${lang.code}/${topic.slug || topic.id}`,
    title: `${topic.title}: упражнения · ${lang.name} · ${SITE}`,
    description: `${topic.blurb} ${topic.count} упражнений с проверкой ответа и объяснением.`,
    heading: topic.title,
    links: [{ href: topic.ref.url, text: `Правило в справочнике (${topic.ref.label})` }, { href: `/${lang.code}/`, text: `Все темы: ${lang.name}` }],
  };
}

const notFound = () => ({ status: 404, noindex: true, title: `Страница не найдена · ${SITE}`, description: SITE_DESC, heading: "Страница не найдена", links: [{ href: "/", text: "На главную" }] });

export async function page(request, env, url, origin) {
  const shell = await asset(env, url.origin, "/");
  if (!shell) return new Response("Not found", { status: 404 });
  const info = await describe(env, url.origin, url.pathname);
  const canonical = info.canonical ? origin + info.canonical : origin + url.pathname;
  const image = info.lang ? `${origin}/og/${info.lang}.png` : `${origin}/og-image.png`;
  const head = [
    `<meta name="description" content="${esc(info.description)}">`,
    info.noindex ? `<meta name="robots" content="noindex">` : `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${SITE}">`,
    `<meta property="og:title" content="${esc(info.title)}">`,
    `<meta property="og:description" content="${esc(info.description)}">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:locale" content="ru_RU">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join("\n");
  const list = (info.links || []).map((l) => `<li><a href="${esc(l.href)}">${esc(l.text)}</a>${l.note ? ` — ${esc(l.note)}` : ""}</li>`).join("");
  const fallback = `<noscript><h1>${esc(info.heading)}</h1><p>${esc(info.description)}</p>${list ? `<ul>${list}</ul>` : ""}<p>Для упражнений нужен JavaScript.</p></noscript>`;
  const res = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent(info.title); } })
    .on("head", { element(e) { e.append(head, { html: true }); } })
    .on("main#app", { element(e) { e.prepend(fallback, { html: true }); } })
    .transform(shell);
  const headers = new Headers(res.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(res.body, { status: info.status, headers });
}

export async function sitemap(env, url, origin) {
  const locs = ["/", "/privacy"];
  for (const l of await languages(env, url.origin)) {
    const index = await assetJSON(env, url.origin, `/data/${l.code}/index.json`);
    if (!index) continue;
    const special = Object.keys(specialPages(index));
    locs.push(`/${l.code}/`, ...special.map((k) => `/${l.code}/${k}`), ...index.topics.map((t) => `/${l.code}/${t.slug || t.id}`));
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locs.map((p) => `  <url><loc>${esc(origin + p)}</loc></url>`).join("\n")}\n</urlset>\n`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}

export function robots(origin) {
  return new Response(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export async function llms(env, url, origin) {
  let out = `# ${SITE}\n\n> ${SITE_DESC}\n\nОбъяснения на русском. Каждое упражнение ссылается на правило в справочнике.\n`;
  for (const l of await languages(env, url.origin)) {
    const index = await assetJSON(env, url.origin, `/data/${l.code}/index.json`);
    if (!index) continue;
    out += `\n## ${l.name}\n\nСправочник: ${l.reference}\n\n`;
    out += index.topics.map((t) => `- [${t.title}](${origin}/${l.code}/${t.slug || t.id}): ${t.blurb}`).join("\n") + "\n";
  }
  return new Response(out, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
