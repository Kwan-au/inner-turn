import {
  RESET_TTL_MS,
  auditProgress,
  authStore,
  clientMeta,
  generateResetToken,
  disableAccountEmail,
  enableAccountEmail,
  json,
  loadDisabledEmails,
  loadDynamicManagers,
  readCookieFromRequest,
  rejectUntrustedMutation,
  resetBlobKey,
  resolveAccount,
  revokeUserSessions,
  saveDynamicManagers,
  sendResetEmail,
  userBlobKey,
  verifySessionCookie
} from "../lib/progress-auth.mjs";
import {
  buildDynamicManagerAccount,
  isStaticAdminEmail,
  isStaticCleanerEmail,
  isStaticManagerEmail,
  isValidEmail,
  normalizeEmail,
  validateManagerDashboardPath
} from "../lib/progress-roster.mjs";

function cleanField(val, maxLen) {
  return String(val || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

async function requireAdmin(req, store) {
  const token = readCookieFromRequest(req);
  if (!token) {
    return { error: json({ ok: false, error: "Authentication required." }, 401) };
  }
  const session = await verifySessionCookie(token, store);
  if (!session) {
    return { error: json({ ok: false, error: "Authentication required." }, 401) };
  }
  if (session.account.role !== "admin") {
    return { error: json({ ok: false, error: "Admin access required." }, 403) };
  }
  return { session };
}

async function purgeResetTokensForEmail(store, email) {
  try {
    const listed = await store.list({ prefix: "resets/" });
    const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
    for (const b of blobs) {
      const rec = await store.get(b.key, { type: "json" }).catch(() => null);
      if (rec && normalizeEmail(rec.email) === email) {
        await store.delete(b.key).catch(() => {});
      }
    }
  } catch (err) {
    console.error("progress-auth admin: reset token cleanup error", err?.message);
  }
}

async function issueAndSendSetupEmail(store, account) {
  const rawToken = generateResetToken();
  const now = Date.now();
  await store.setJSON(resetBlobKey(rawToken), {
    email: account.email,
    createdAt: now,
    expiresAt: now + RESET_TTL_MS,
    used: false
  });
  return sendResetEmail({ account, rawToken, mode: "setup" });
}

export default async (req, context) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "DELETE") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const store = authStore();
  const auth = await requireAdmin(req, store);
  if (auth.error) return auth.error;
  if (req.method !== "GET") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }

  const adminEmail = auth.session.account.email;
  const meta = clientMeta(req, context);

  if (req.method === "GET") {
    const managers = await loadDynamicManagers(store);
    const disabled = (await loadDisabledEmails(store)) || [];
    return json({
      ok: true,
      managers,
      disabled,
      adminEmail
    });
  }

  if (req.method === "POST") {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    const action = cleanField(body?.action || "upsert", 32).toLowerCase();

    if (action === "send-setup") {
      const email = normalizeEmail(body?.email);
      if (!isValidEmail(email)) {
        return json({ ok: false, error: "Please provide a valid manager email address." }, 400);
      }
      if (isStaticAdminEmail(email) || isStaticCleanerEmail(email)) {
        return json({ ok: false, error: "Setup emails from this endpoint are restricted to manager accounts." }, 400);
      }

      const account = await resolveAccount(store, email);
      if (!account || account.role !== "manager") {
        return json({ ok: false, error: "No confirmed manager account found for that email." }, 404);
      }

      const mail = await issueAndSendSetupEmail(store, account);
      const nowIso = new Date().toISOString();

      let managers = await loadDynamicManagers(store);
      const idx = managers.findIndex((m) => m.email === email);
      if (idx !== -1 && mail.sent) {
        managers[idx] = { ...managers[idx], setupEmailSentAt: nowIso, updatedAt: nowIso, updatedBy: adminEmail };
        managers = await saveDynamicManagers(store, managers);
      }

      await auditProgress(store, {
        ...meta,
        email: adminEmail,
        role: "admin",
        event: "admin_send_setup",
        result: mail.sent ? "sent" : "mail_failed",
        detail: `target=${email}${mail.reason ? " reason=" + mail.reason : ""}`
      });

      return json({
        ok: true,
        action: "send-setup",
        email,
        emailSent: mail.sent,
        emailError: mail.sent ? "" : (mail.reason || "send_failed"),
        setupEmailSentAt: mail.sent ? nowIso : "",
        managers
      });
    }

    if (action === "enable") {
      const email = normalizeEmail(body?.email);
      if (!isValidEmail(email)) {
        return json({ ok: false, error: "Please provide a valid manager email address." }, 400);
      }
      if (isStaticAdminEmail(email) || isStaticCleanerEmail(email)) {
        return json({ ok: false, error: "Only manager accounts can be re-enabled from this endpoint." }, 400);
      }
      const disabled = await enableAccountEmail(store, email);
      await auditProgress(store, {
        ...meta,
        email: adminEmail,
        role: "admin",
        event: "admin_enable_manager",
        result: "enabled",
        detail: `target=${email}`
      });
      return json({
        ok: true,
        action: "enable",
        email,
        disabled,
        managers: await loadDynamicManagers(store)
      });
    }

    if (action === "disable") {
      const email = normalizeEmail(body?.email);
      if (!isValidEmail(email)) {
        return json({ ok: false, error: "Please provide a valid manager email address." }, 400);
      }
      if (isStaticAdminEmail(email) || isStaticCleanerEmail(email)) {
        return json({ ok: false, error: "Static admin and cleaner accounts cannot be disabled from this endpoint." }, 400);
      }
      const account = await resolveAccount(store, email);
      const isKnown = Boolean(account && account.role === "manager") || isStaticManagerEmail(email);
      if (!isKnown) {
        return json({ ok: false, error: "No manager account found for that email." }, 404);
      }
      const disabled = await disableAccountEmail(store, email);
      await store.delete(userBlobKey(email)).catch(() => {});
      await purgeResetTokensForEmail(store, email);
      await revokeUserSessions(store, email);
      await auditProgress(store, {
        ...meta,
        email: adminEmail,
        role: "admin",
        event: "admin_disable_manager",
        result: "disabled",
        detail: `target=${email}`
      });
      return json({
        ok: true,
        action: "disable",
        email,
        disabled,
        managers: await loadDynamicManagers(store)
      });
    }

    if (action !== "upsert") {
      return json({ ok: false, error: "Unsupported action." }, 400);
    }

    const name = cleanField(body?.name, 120);
    const company = cleanField(body?.company, 140);
    const email = normalizeEmail(body?.email);
    const phone = cleanField(body?.phone, 40);
    const suburbs = cleanField(body?.suburbs, 240);
    const lotSummary = cleanField(body?.lotSummary, 300);
    const confirmationRef = cleanField(body?.confirmationRef, 300);
    const sendSetup = body?.sendSetupEmail === true;

    if (name.length < 2) {
      return json({ ok: false, error: "Manager full name is required (at least 2 characters)." }, 400);
    }
    if (company.length < 2) {
      return json({ ok: false, error: "Company or agency name is required." }, 400);
    }
    if (!isValidEmail(email)) {
      return json({ ok: false, error: "Please enter a valid confirmed email address." }, 400);
    }
    if (isStaticAdminEmail(email)) {
      return json({ ok: false, error: "Static admin accounts cannot be overwritten." }, 400);
    }
    if (isStaticCleanerEmail(email)) {
      return json({ ok: false, error: "This email is already on file as a cleaner account and cannot be added as a manager." }, 400);
    }
    if (confirmationRef.length < 4) {
      return json({ ok: false, error: "A written email confirmation reference is required before granting portal access." }, 400);
    }

    const pathCheck = validateManagerDashboardPath(body?.dashboardPath);
    if (!pathCheck.ok) {
      return json({ ok: false, error: pathCheck.error }, 400);
    }

    const existingList = await loadDynamicManagers(store);
    const existingIdx = existingList.findIndex((m) => m.email === email);
    const existing = existingIdx !== -1 ? existingList[existingIdx] : null;
    const nowIso = new Date().toISOString();

    const record = {
      email,
      name,
      company,
      phone,
      suburbs,
      lotSummary,
      confirmationRef,
      dashboardPath: pathCheck.path,
      role: "manager",
      addedAt: existing?.addedAt || nowIso,
      addedBy: existing?.addedBy || adminEmail,
      updatedAt: nowIso,
      updatedBy: adminEmail,
      setupEmailSentAt: existing?.setupEmailSentAt || ""
    };

    const nextList = [...existingList];
    if (existingIdx !== -1) {
      nextList[existingIdx] = record;
    } else {
      nextList.unshift(record);
    }

    let savedList = await saveDynamicManagers(store, nextList);

    let emailSent = false;
    let emailError = "";
    if (sendSetup) {
      const account = buildDynamicManagerAccount(record);
      const mail = await issueAndSendSetupEmail(store, account);
      emailSent = mail.sent;
      emailError = mail.sent ? "" : (mail.reason || "send_failed");
      if (mail.sent) {
        record.setupEmailSentAt = nowIso;
        const idx = savedList.findIndex((m) => m.email === email);
        if (idx !== -1) {
          savedList[idx] = { ...savedList[idx], setupEmailSentAt: nowIso };
          savedList = await saveDynamicManagers(store, savedList);
        }
      }
    }

    await auditProgress(store, {
      ...meta,
      email: adminEmail,
      role: "admin",
      event: "admin_upsert_manager",
        result: existing ? "updated" : "created",
        target: email,
        detail: `target=${email} path=${record.dashboardPath || "portal"} setupEmail=${sendSetup ? (emailSent ? "sent" : "failed") : "skipped"}`
    });

    return json({
      ok: true,
      created: !existing,
      manager: record,
      emailSent,
      emailError,
      managers: savedList
    });
  }

  // DELETE — revoke dynamically added manager and clear stored credentials/reset tokens
  let targetEmail = "";
  const url = new URL(req.url);
  targetEmail = normalizeEmail(url.searchParams.get("email"));
  if (!targetEmail) {
    try {
      const body = await req.json();
      targetEmail = normalizeEmail(body?.email);
    } catch {
      // ignore empty body
    }
  }

  if (!isValidEmail(targetEmail)) {
    return json({ ok: false, error: "A valid manager email is required to revoke access." }, 400);
  }
  if (isStaticAdminEmail(targetEmail) || isStaticCleanerEmail(targetEmail)) {
    return json({ ok: false, error: "Static admin and cleaner accounts cannot be revoked from this endpoint." }, 400);
  }

  const current = await loadDynamicManagers(store);
  const existsDynamic = current.some((m) => m.email === targetEmail);
  const isBuiltIn = isStaticManagerEmail(targetEmail);
  if (!existsDynamic && !isBuiltIn) {
    return json({ ok: false, error: "No manager account found for that email." }, 404);
  }

  let saved = current;
  if (existsDynamic) {
    saved = await saveDynamicManagers(store, current.filter((m) => m.email !== targetEmail));
  }
  const disabled = isBuiltIn ? await disableAccountEmail(store, targetEmail) : ((await loadDisabledEmails(store)) || []);

  // Revoke stored password hash, pending reset tokens, and every outstanding session cookie
  await store.delete(userBlobKey(targetEmail)).catch(() => {});
  await purgeResetTokensForEmail(store, targetEmail);
  await revokeUserSessions(store, targetEmail);

  await auditProgress(store, {
    ...meta,
    email: adminEmail,
    role: "admin",
    event: "admin_revoke_manager",
    result: "revoked",
    detail: `target=${targetEmail}${isBuiltIn ? " builtin=1" : ""}`
  });

  return json({
    ok: true,
    revokedEmail: targetEmail,
    disabledBuiltin: isBuiltIn,
    disabled,
    managers: saved
  });
};

export const config = {
  path: "/api/progress-auth/admin-managers"
};
