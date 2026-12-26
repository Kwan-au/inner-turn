import {
  LIMITS,
  RESET_TTL_MS,
  auditProgress,
  authStore,
  checkRateLimit,
  clientMeta,
  generateResetToken,
  json,
  recordRateHit,
  rejectUntrustedMutation,
  resetBlobKey,
  resolveAccount,
  sendResetEmail
} from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";

const GENERIC_OK =
  "If that email is on file with Inner Turn, we have sent a one-time password link. Please check your inbox and spam folder.";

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
  if (!email || !email.includes("@")) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }

  const meta = clientMeta(req, context);
  const store = authStore();
  const account = await resolveAccount(store, email);

  const rl = await checkRateLimit(
    store,
    "reset",
    meta.ip,
    email,
    LIMITS.RESET_WINDOW_MS,
    LIMITS.RESET_MAX_REQS,
    Boolean(account)
  );

  if (rl.blocked) {
    await auditProgress(store, { ...meta, email, event: "reset_request", result: "rate_limited" });
    // Always return the same generic 200 response so callers cannot enumerate emails
    return json({ ok: true, message: GENERIC_OK }, 200);
  }

  await recordRateHit(store, rl.keys, LIMITS.RESET_WINDOW_MS);

  if (!account) {
    await auditProgress(store, { ...meta, email, event: "reset_request", result: "ignored", detail: "not_on_file" });
    return json({ ok: true, message: GENERIC_OK }, 200);
  }

  const rawToken = generateResetToken();
  const now = Date.now();
  await store.setJSON(resetBlobKey(rawToken), {
    email: account.email,
    createdAt: now,
    expiresAt: now + RESET_TTL_MS,
    used: false
  });

  const mail = await sendResetEmail({ account, rawToken, mode: "reset" });
  await auditProgress(store, {
    ...meta,
    email: account.email,
    role: account.role,
    target: account.email,
    event: "reset_request",
    result: mail.sent ? "sent" : "mail_failed",
    detail: mail.reason || ""
  });

  return json({ ok: true, message: GENERIC_OK }, 200);
};

export const config = {
  path: "/api/progress-auth/request-reset"
};
