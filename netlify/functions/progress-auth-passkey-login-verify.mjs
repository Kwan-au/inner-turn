import {
  AuthConfigError,
  LIMITS,
  auditProgress,
  authStore,
  buildSessionCookieHeader,
  checkRateLimit,
  clearRateHits,
  clientMeta,
  json,
  recordRateHit,
  rejectUntrustedMutation,
  signSession
} from "../lib/progress-auth.mjs";
import { verifyAuthenticationAndResolve } from "../lib/progress-passkeys.mjs";
import { safeRedirectFor } from "../lib/progress-roster.mjs";

export default async (req, context) => {
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
  const csrf = rejectUntrustedMutation(req);
  if (csrf) return csrf;

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid request payload." }, 400);
  }

  const meta = clientMeta(req, context);
  const store = authStore();
  const rl = await checkRateLimit(
    store,
    "passkey-login",
    meta.ip,
    "",
    LIMITS.LOGIN_WINDOW_MS,
    LIMITS.LOGIN_MAX_FAILS,
    false
  );
  if (rl.blocked) {
    await auditProgress(store, { ...meta, event: "passkey_login_failed", result: "rate_limited" });
    return json(
      { ok: false, error: "Too many sign-in attempts. Please wait a few minutes and try again." },
      429,
      { "Retry-After": String(Math.max(60, rl.retryAfterSec)) }
    );
  }

  const result = await verifyAuthenticationAndResolve(store, req, body, meta);
  if (result.error) {
    await recordRateHit(store, rl.keys, LIMITS.LOGIN_WINDOW_MS);
    return result.error;
  }

  let token;
  try {
    token = signSession(result.account);
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return json({ ok: false, error: "Portal sign-in is temporarily unavailable." }, 503);
    }
    throw err;
  }

  await clearRateHits(store, rl.keys);
  await auditProgress(store, {
    ...meta,
    email: result.account.email,
    role: result.account.role,
    target: result.account.email,
    event: "passkey_login",
    result: "ok"
  });

  const redirect = safeRedirectFor(result.account, String(body?.next || ""));
  return json(
    {
      ok: true,
      redirect,
      user: {
        email: result.account.email,
        name: result.account.name,
        company: result.account.company,
        role: result.account.role
      }
    },
    200,
    { "Set-Cookie": buildSessionCookieHeader(token) }
  );
};

export const config = {
  path: "/api/progress-auth/passkey-login-verify"
};
