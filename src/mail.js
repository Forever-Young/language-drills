// Sends e-mail: sign-in links and the daily list of reported mistakes.
// "gmail" uses the Gmail API as MAIL_FROM through a Google service account with
// domain-wide delegation (scope gmail.send only). "log" is for local tests:
// nothing is sent, and the sign-in link is returned to the caller.

export function mailMode(env) {
  if (env.MAIL_SENDER === "gmail" && env.MAIL_FROM && env.GMAIL_SA_EMAIL && env.GMAIL_SA_KEY) return "gmail";
  if (env.DEV_LOGIN === "1") return "log";
  return null;
}

export async function sendLoginMail(env, to, link) {
  const subject = "Вход в тренажёр";
  const text = [
    "Здравствуйте!",
    "",
    "Чтобы войти в тренажёр, откройте ссылку (она действует 15 минут):",
    link,
    "",
    "Если вы не запрашивали вход, просто удалите это письмо.",
  ].join("\n");
  await sendMail(env, to, subject, text);
  return mailMode(env) === "log" ? { devLink: link } : {};
}

export async function sendMail(env, to, subject, text) {
  const mode = mailMode(env);
  if (mode === "log") {
    console.log(`mail to ${to}: ${subject}\n${text}`);
    return;
  }
  if (mode !== "gmail") throw new Error("mail is not configured");
  const token = await gmailAccessToken(env);
  const raw = [
    `From: =?UTF-8?B?${b64(utf8("Тренажёр"))}?= <${env.MAIL_FROM}>`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${b64(utf8(subject))}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(utf8(text)).replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: b64url(utf8(raw)) }),
  });
  if (!res.ok) throw new Error(`gmail send failed: ${res.status} ${await res.text()}`);
}

async function gmailAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: env.GMAIL_SA_EMAIL,
    sub: env.MAIL_FROM,
    scope: "https://www.googleapis.com/auth/gmail.send",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const input = `${b64url(utf8(JSON.stringify(header)))}.${b64url(utf8(JSON.stringify(claims)))}`;
  const pem = env.GMAIL_SA_KEY.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, utf8(input)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${input}.${b64url(sig)}`,
    }),
  });
  if (!res.ok) throw new Error(`google token failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

const utf8 = (s) => new TextEncoder().encode(s);
function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
