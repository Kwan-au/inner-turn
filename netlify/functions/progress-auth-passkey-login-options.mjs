import {
  LIMITS,
  checkRateLimit,
  clientMeta,
  json,
  recordRateHit,
  rejectUntrustedMutation,
  authStore
} from "../lib/progress-auth.mjs";
import { createAuthenticationOptions } from "../lib/progress-passkeys.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";

export default async (req, context) => {
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
  const csrf = rejectUntrustedMutation(req);
  if (csrf) return csrf;

  let body = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const email = normalizeEmail(body?.email);
  const meta = clientMeta(req, context);
  const store = authStore();
  const rl = await checkRateLimit(
    store,
    "passkey-login",
    meta.ip,
    email,
    LIMITS.LOGIN_WINDOW_MS,
    LIMITS.LOGIN_MAX_FAILS,
    Boolean(email)
  );
  if (rl.blocked) {
    return json(
      { ok: false, error: "Too many sign-in attempts. Please wait a few minutes and try again." },
      429,
      { "Retry-After": String(Math.max(60, rl.retryAfterSec)) }
    );
  }

  try {
    const { options, challengeToken } = await createAuthenticationOptions(store, req, email);
    return json({ ok: true, options, challengeToken });
  } catch (err) {
    console.error("progress-passkeys: login options failed", err?.message);
    await recordRateHit(store, rl.keys, LIMITS.LOGIN_WINDOW_MS);
    return json({ ok: false, error: "Could not start passkey sign-in." }, 500);
  }
};

export const config = {
  path: "/api/progress-auth/passkey-login-options"
};
