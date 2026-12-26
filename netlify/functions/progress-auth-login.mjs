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
  resolveAccount,
  signSession,
  userBlobKey,
  verifyPassword
} from "../lib/progress-auth.mjs";
import { normalizeEmail, safeRedirectFor } from "../lib/progress-roster.mjs";

const GENERIC_DENIED =
  "Invalid email or password. If this is your first time signing in, use Set / Reset Password below.";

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

  const email = normalizeEmail(body?.email);
  const password = String(body?.password || "");
  const requestedNext = String(body?.next || "");
  const meta = clientMeta(req, context);
  const store = authStore();

  const account = await resolveAccount(store, email);

  const rl = await checkRateLimit(
    store,
    "login",
    meta.ip,
    email,
    LIMITS.LOGIN_WINDOW_MS,
    LIMITS.LOGIN_MAX_FAILS,
    Boolean(account)
  );
  if (rl.blocked) {
    await auditProgress(store, { ...meta, email, event: "login", result: "rate_limited" });
    return json(
      { ok: false, error: "Too many sign-in attempts. Please wait a few minutes and try again." },
      429,
      { "Retry-After": String(Math.max(60, rl.retryAfterSec)) }
    );
  }

  if (!email || !password || !account) {
    await recordRateHit(store, rl.keys, LIMITS.LOGIN_WINDOW_MS);
    await auditProgress(store, { ...meta, email, role: account?.role || "", event: "login", result: "denied", target: email, detail: account ? "missing_password" : "not_on_file" });
    return json({ ok: false, error: GENERIC_DENIED }, 401);
  }

  const record = await store.get(userBlobKey(account.email), { type: "json" }).catch(() => null);
  const matched = record ? await verifyPassword(record, password) : false;

  if (!matched) {
    await recordRateHit(store, rl.keys, LIMITS.LOGIN_WINDOW_MS);
    await auditProgress(store, {
      ...meta,
      email: account.email,
      event: "login",
      role: account.role,
      target: account.email,
      result: "denied",
      detail: record ? "wrong_password" : "password_not_set"
    });
    return json({ ok: false, error: GENERIC_DENIED }, 401);
  }

  let token;
  try {
    token = signSession(account);
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return json({ ok: false, error: "Portal sign-in is temporarily unavailable." }, 503);
    }
    throw err;
  }

  await clearRateHits(store, rl.keys);
  await auditProgress(store, { ...meta, email: account.email, role: account.role, target: account.email, event: "login", result: "ok" });

  const redirect = safeRedirectFor(account, requestedNext);
  return json(
    {
      ok: true,
      redirect,
      user: {
        email: account.email,
        name: account.name,
        company: account.company,
        role: account.role
      }
    },
    200,
    { "Set-Cookie": buildSessionCookieHeader(token) }
  );
};

export const config = {
  path: "/api/progress-auth/login"
};
