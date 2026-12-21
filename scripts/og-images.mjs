// Renders the link-preview images (1200x630): public/og-image.png for the
// home page and public/og/<code>.png per language. Needs Playwright and
// Chrome: npm i --no-save playwright && node scripts/og-images.mjs
import { chromium } from "playwright";
const out = new URL("../public/", import.meta.url).pathname;
const items = [
  { file: "og-image.png", title: "Тренажёр<br>по языкам", tag: "Español · Italiano · Français · Deutsch · English · Esperanto", sub: "Упражнения к справочникам с проверкой ответа", a: "#1b4f7f", b: "#2b7bb5" },
  { file: "og/es.png", title: "Тренажёр<br>по испанскому", tag: "Español", sub: "Упражнения к справочнику с проверкой ответа", a: "#8f2a22", b: "#c4532c" },
  { file: "og/it.png", title: "Тренажёр<br>по итальянскому", tag: "Italiano", sub: "Упражнения к справочнику с проверкой ответа", a: "#165c3d", b: "#2a8a5c" },
  { file: "og/fr.png", title: "Тренажёр<br>по французскому", tag: "Français", sub: "Упражнения к справочнику с проверкой ответа", a: "#22337f", b: "#3c58b8" },
  { file: "og/de.png", title: "Тренажёр<br>по немецкому", tag: "Deutsch", sub: "Упражнения к справочнику с проверкой ответа", a: "#262a33", b: "#4a505e", accent: "#e8b923" },
  { file: "og/en.png", title: "Тренажёр<br>по английскому", tag: "English", sub: "Упражнения к справочнику с проверкой ответа", a: "#5e1830", b: "#94304f" },
  { file: "og/eo.png", title: "Тренажёр<br>по эсперанто", tag: "Esperanto", sub: "Упражнения к справочнику с проверкой ответа", a: "#0d5a61", b: "#1b8a8f" },
];
const html = (i) => `<!doctype html><meta charset="utf-8"><style>
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;font-family:"Helvetica Neue",Arial,sans-serif;color:#fff;
 background:linear-gradient(180deg,${i.a},${i.b});position:relative;overflow:hidden}
.tag{position:absolute;left:80px;top:62px;font-size:${i.file === "og-image.png" ? 26 : 30}px;font-weight:600;
 padding:8px 20px;border-radius:999px;background:rgba(255,255,255,.16);color:${i.accent || "#fff"}}
h1{position:absolute;left:80px;top:${i.file === "og-image.png" ? 150 : 140}px;font-size:${i.title.split("<br>")[1].length > 13 ? 72 : 88}px;line-height:1.08;font-weight:700;letter-spacing:-.5px}
.bar{position:absolute;left:80px;top:${i.file === "og-image.png" ? 365 : 355}px;width:120px;height:5px;background:${i.accent || "#fff"}}
.sub{position:absolute;left:80px;top:${i.file === "og-image.png" ? 395 : 385}px;width:640px;font-size:34px;line-height:1.35;color:rgba(255,255,255,.85)}
.site{position:absolute;left:80px;bottom:56px;font-size:30px;font-weight:700}
svg{position:absolute;right:90px;top:250px}
</style>
<div class="tag">${i.tag}</div><h1>${i.title}</h1><div class="bar"></div>
<div class="sub">${i.sub}</div><div class="site">drills.f-y.name</div>
<svg width="290" height="275" viewBox="0 0 290 275"><path d="M30 0h230a30 30 0 0 1 30 30v156a30 30 0 0 1-30 30H130l-58 56v-56H30A30 30 0 0 1 0 186V30A30 30 0 0 1 30 0z" fill="rgba(255,255,255,.22)"/>
<path d="M85 105l45 45 85-85" fill="none" stroke="${i.accent || "rgba(255,255,255,.55)"}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round" opacity="${i.accent ? .8 : 1}"/></svg>`;
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const i of items) {
  await page.setContent(html(i));
  await page.screenshot({ path: `${out}/${i.file}` });
}
await browser.close();
