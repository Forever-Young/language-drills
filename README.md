# Тренажёр (language drills)

Короткие упражнения к языковым справочникам: выбрать форму, вставить слово, перевести фразу. Ответ проверяется сразу, с объяснением и ссылкой на правило. Сейчас есть испанский (две темы); новые языки и темы добавляются файлами данных.

Сайт: https://drills.f-y.name/ · правила: https://spanish.f-y.name/

## Возможности

- **Два режима хранения прогресса**, выбор при первом визите:
  - в этом браузере — без входа и сервера, всё в `localStorage`;
  - в аккаунте — вход по ссылке на e-mail, через Google или Apple; прогресс на сервере (Cloudflare D1). Прогресс браузера переносится в аккаунт только по явному выбору.
- **Интервальные повторения**: каждый верный ответ подряд откладывает упражнение на 1, 3, 7, 21, 60 дней, ошибка возвращает его сразу.
- **Режимы подхода**: вперемешку, к повторению, трудные, новые.
- **Прогресс и статистика**: полоска на карточке темы, страница `/<язык>/stats` с календарём занятий и точностью по типам заданий.
- Адреса вида `/<язык>/<тема>`, например `/es/ser-estar`; после входа человек возвращается на ту же страницу.
- Светлая и тёмная тема, десктоп и телефон.

## Устройство

Один Cloudflare Worker: отдаёт статические файлы из `public/` и обрабатывает `/api/*`.

- `public/` — страница (`index.html`, `app.js`, `style.css`, `privacy.html`).
- `public/data/languages.json` — языки.
- `public/data/<язык>/index.json` — темы языка: `id`, `slug` (часть адреса), название, ссылка на раздел справочника, число упражнений.
- `public/data/<язык>/<id темы>.json` — упражнения темы.
- `src/worker.js` — API: `/api/me`, `/api/progress`, `/api/account`, `/api/auth/*`.
- `src/mail.js` — письма со ссылкой для входа через Gmail API (сервисный аккаунт с делегированием на домен).
- `src/apple.js` — вход через Apple.
- `migrations/` — схема D1.
- `scripts/check-data.mjs` — проверка данных.

### Формат упражнения

| Поле | Что это |
|---|---|
| `id` | стабильный идентификатор; на нём держится прогресс, не менять |
| `sub` | тип задания (из `subs` темы) |
| `q` | вопрос; `___` — пропуск |
| `opts` | варианты ответа (если есть) |
| `a` | все правильные ответы |
| `ru` | перевод или подсказка |
| `why` | объяснение после ответа |

Новый язык — новая папка в `public/data/` и строка в `languages.json`. Новая тема — файл упражнений и запись в `index.json`.

## Локальный запуск

```
npm install
npm run db:local
printf 'DEV_LOGIN=1\nPUBLIC_ORIGIN=http://localhost:8799\n' > .dev.vars
npm run dev -- --port 8799
npm run check
```

`DEV_LOGIN=1` включает тестовый вход без внешних сервисов. Без настроек почты ссылка для входа не отправляется, а возвращается в ответе API.

## Настройка и деплой

Переменные (`vars` в `wrangler.jsonc`): `PUBLIC_ORIGIN`, `GOOGLE_CLIENT_ID`, `MAIL_SENDER`, `MAIL_FROM`, `GMAIL_SA_EMAIL`, `APPLE_SERVICES_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`.

Секреты (`npx wrangler secret put <имя>`):

- `GOOGLE_CLIENT_SECRET` — OAuth-клиент Google;
- `GMAIL_SA_KEY` — закрытый ключ сервисного аккаунта для отправки писем;
- `APPLE_PRIVATE_KEY` — ключ Sign in with Apple (`.p8`);
- `PROXY_SECRET` — общий секрет с обратным прокси (см. ниже).

Способ входа без своих настроек просто не показывается.

Деплой автоматический: Cloudflare Workers Builds на каждый пуш в `main` запускает `npm run check` и `npx wrangler deploy`. Миграции базы применяются вручную, до пуша кода, которому они нужны:

```
npx wrangler d1 migrations apply drills --remote
```

## Обратный прокси

В Испании провайдеры во время футбольных матчей блокируют общие IP-адреса Cloudflare. Поэтому домен сайта указывает не на Cloudflare, а на свой сервер с Caddy, который пересылает запросы на адрес Worker'а в `workers.dev`:

```
drills.example.org {
	reverse_proxy https://<worker>.<subdomain>.workers.dev {
		header_up Host {upstream_hostport}
		header_up X-Drills-Client-IP {remote_host}
		header_up X-Drills-Proxy {env.DRILLS_PROXY_SECRET}
		header_up -CF-Connecting-IP
	}
}
```

- Worker берёт свой публичный адрес из `PUBLIC_ORIGIN`, а не из запроса.
- IP посетителя (для ограничения частоты писем) Worker берёт из `X-Drills-Client-IP`, только если `X-Drills-Proxy` совпадает с `PROXY_SECRET`.
- В `wrangler.jsonc` нет custom domain: иначе деплой снова привяжет домен к Cloudflare.

## Данные пользователей

Что хранится и зачем — на странице [`/privacy`](https://drills.f-y.name/privacy). Удаление аккаунта сразу стирает все его данные на сервере.
