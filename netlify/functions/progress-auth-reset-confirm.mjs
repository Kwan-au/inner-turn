import {
  auditProgress,
  authStore,
  clientMeta,
  hashPassword,
  json,
  rejectUntrustedMutation,
  resetBlobKey,
  resolveAccount,
  revokeUserSessions,
  userBlobKey,
  validatePassword
} from "../lib/progress-auth.mjs";

const INVALID_TOKEN_MSG =
  "This reset link is invalid, already used, or has expired. Please request a new reset link.";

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

  const rawToken = String(body?.token || "").trim();
  const password = String(body?.password || "");
  const meta = clientMeta(req, context);

  if (!rawToken || rawToken.length < 20) {
    return json({ ok: false, error: INVALID_TOKEN_MSG }, 400);
  }

  const pwError = validatePassword(password);
  if (pwError) {
    return json({ ok: false, error: pwError }, 400);
  }

  const store = authStore();
  const key = resetBlobKey(rawToken);
  const tokenRecord = await store.get(key, { type: "json" }).catch(() => null);

  if (
    !tokenRecord ||
    tokenRecord.used === true ||
    typeof tokenRecord.expiresAt !== "number" ||
    tokenRecord.expiresAt <= Date.now()
  ) {
    if (tokenRecord && tokenRecord.expiresAt <= Date.now()) {
      await store.delete(key).catch(() => {});
    }
    await auditProgress(store, { ...meta, email: tokenRecord?.email || "", event: "reset_confirm", result: "invalid_token" });
    return json({ ok: false, error: INVALID_TOKEN_MSG }, 400);
  }

  const account = await resolveAccount(store, tokenRecord.email);
  if (!account) {
    await store.delete(key).catch(() => {});
    await auditProgress(store, { ...meta, email: tokenRecord.email, event: "reset_confirm", result: "not_on_file" });
    return json({ ok: false, error: INVALID_TOKEN_MSG }, 400);
  }

  const existing = (await store.get(userBlobKey(account.email), { type: "json" }).catch(() => null)) || {};
  const hashed = await hashPassword(password);
  await store.setJSON(userBlobKey(account.email), {
    email: account.email,
    ...hashed,
    updatedAt: new Date().toISOString(),
    resetCount: Number(existing.resetCount || 0) + 1
  });

  // Invalidate token immediately (single-use) and revoke every existing session cookie
  await store.delete(key).catch(() => {});
  await revokeUserSessions(store, account.email);
  await auditProgress(store, { ...meta, email: account.email, role: account.role, target: account.email, event: "reset_confirm", result: "ok" });

  return json({
    ok: true,
    message: "Your password has been saved. You can now sign in with your email and new password."
  });
};

export const config = {
  path: "/api/progress-auth/confirm-reset"
};
