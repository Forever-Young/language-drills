// Sign in with Apple for the web. Apple posts the result back (form_post), so
// the callback is a cross-site POST: its state cookie must be SameSite=None.
// The client secret is a short-lived ES256 JWT signed with the .p8 key.

const STATE_COOKIE = "drills_apple_state";

export function appleEnabled(env) {
  return Boolean(env.APPLE_SERVICES_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY);
}

export function appleStart(env, origin, randomToken) {
  const state = randomToken();
  const nonce = randomToken();
  const auth = new URL("https://appleid.apple.com/auth/authorize");
  auth.search = new URLSearchParams({
    client_id: env.APPLE_SERVICES_ID,
    redirect_uri: `${origin}/api/auth/apple/callback`,
    response_type: "code",
    response_mode: "form_post",
    scope: "name email",
    state,
    nonce,
  }).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: auth.toString(),
      "Set-Cookie": `${STATE_COOKIE}=${state}.${nonce}; Path=/api/auth/apple; HttpOnly; Secure; SameSite=None; Max-Age=600`,
    },
  });
}

// Returns { sub, email, emailVerified, name }, or { failed: reason }.
export async function appleCallback(request, env, origin, getCookie, decodeJwt) {
  const form = await request.formData();
  const code = form.get("code");
  // Apple reports a cancelled sign-in as error=user_cancelled_authorize.
  if (form.get("error")) {
    console.warn("apple sign-in error", form.get("error"));
    return { failed: form.get("error") === "user_cancelled_authorize" ? "cancelled" : "apple_error" };
  }
  const [state, nonce] = (getCookie(request, STATE_COOKIE) || "").split(".");
  if (!code || !state || form.get("state") !== state) {
    // No cookie usually means the sign-in started in another browser or app.
    console.warn("apple state mismatch", { code: Boolean(code), cookie: Boolean(state), formState: Boolean(form.get("state")) });
    return { failed: state ? "state" : "no_cookie" };
  }

  const res = await fetch("https://appleid.apple.com/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.APPLE_SERVICES_ID,
      client_secret: await clientSecret(env),
      code,
      grant_type: "authorization_code",
      redirect_uri: `${origin}/api/auth/apple/callback`,
    }),
  });
  if (!res.ok) {
    console.error("apple token failed", res.status, await res.text());
    return { failed: "token" };
  }
  // Read straight from Apple's token endpoint over TLS, so no signature check.
  const claims = decodeJwt((await res.json()).id_token);
  if (!claims || claims.iss !== "https://appleid.apple.com" || claims.aud !== env.APPLE_SERVICES_ID ||
      !claims.sub || claims.exp * 1000 < Date.now() || claims.nonce !== nonce) {
    console.warn("apple token rejected", { iss: claims?.iss, aud: claims?.aud === env.APPLE_SERVICES_ID, nonce: claims?.nonce === nonce });
    return { failed: "claims" };
  }

  // Apple sends the name only on the very first sign-in, outside the token.
  let name = null;
  try {
    const n = JSON.parse(form.get("user") || "{}").name || {};
    name = [n.firstName, n.lastName].filter(Boolean).join(" ") || null;
  } catch {}
  const verified = claims.email_verified === true || claims.email_verified === "true";
  return { sub: claims.sub, email: claims.email || null, emailVerified: verified, name };
}

export const clearAppleState = `${STATE_COOKIE}=; Path=/api/auth/apple; HttpOnly; Secure; SameSite=None; Max-Age=0`;

async function clientSecret(env) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: env.APPLE_KEY_ID };
  const claims = { iss: env.APPLE_TEAM_ID, iat: now, exp: now + 300, aud: "https://appleid.apple.com", sub: env.APPLE_SERVICES_ID };
  const input = `${b64url(utf8(JSON.stringify(header)))}.${b64url(utf8(JSON.stringify(claims)))}`;
  const pem = env.APPLE_PRIVATE_KEY.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  // WebCrypto returns the raw r||s signature, which is what JWS ES256 expects.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(input)));
  return `${input}.${b64url(sig)}`;
}

const utf8 = (s) => new TextEncoder().encode(s);
function b64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
