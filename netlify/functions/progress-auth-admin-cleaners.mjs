import {
  RESET_TTL_MS,
  auditProgress,
  authStore,
  clientMeta,
  generateResetToken,
  json,
  loadDynamicCleaners,
  requireAdminSession,
  resetBlobKey,
  resolveAccount,
  saveDynamicCleaners,
  sendResetEmail,
  userBlobKey
} from "../lib/progress-auth.mjs";
import {
  buildDynamicCleanerAccount,
  isStaticAdminEmail,
  isStaticManagerEmail,
  isValidEmail,
  normalizeEmail,
  validateCleanerDashboardPath
} from "../lib/progress-roster.mjs";

function cleanField(val, maxLen) {
  return String(val || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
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
    console.error("progress-auth admin-cleaners: reset token cleanup error", err?.message);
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
  const auth = await requireAdminSession(req, store);
  if (auth.error) return auth.error;

  const adminEmail = auth.session.account.email;
  const meta = clientMeta(req, context);

  if (req.method === "GET") {
    const cleaners = await loadDynamicCleaners(store);
    return json({ ok: true, cleaners, adminEmail });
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
        return json({ ok: false, error: "Please provide a valid cleaner email address." }, 400);
      }
      if (isStaticAdminEmail(email) || isStaticManagerEmail(email)) {
        return json({ ok: false, error: "Setup emails from this endpoint are restricted to cleaner accounts." }, 400);
      }

      const account = await resolveAccount(store, email);
      if (!account || account.role !== "cleaner") {
        return json({ ok: false, error: "No cleaner account found on file for that email." }, 404);
      }

      const mail = await issueAndSendSetupEmail(store, account);
      const nowIso = new Date().toISOString();

      let cleaners = await loadDynamicCleaners(store);
      const idx = cleaners.findIndex((c) => c.email === email);
      if (idx !== -1 && mail.sent) {
        cleaners[idx] = { ...cleaners[idx], setupEmailSentAt: nowIso, updatedAt: nowIso, updatedBy: adminEmail };
        cleaners = await saveDynamicCleaners(store, cleaners);
      }

      await auditProgress(store, {
        ...meta,
        email: adminEmail,
        event: "admin_cleaner_send_setup",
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
        cleaners
      });
    }

    if (action !== "upsert") {
      return json({ ok: false, error: "Unsupported action." }, 400);
    }

    const email = normalizeEmail(body?.email);
    const name = cleanField(body?.name, 120);
    const businessName = cleanField(body?.businessName || body?.company, 140);
    const abn = cleanField(body?.abn, 40);
    const phone = cleanField(body?.phone, 40);
    const suburbs = cleanField(body?.suburbs, 240);
    const cocInsurer = cleanField(body?.cocInsurer, 120);
    const cocExpiry = cleanField(body?.cocExpiry, 40);
    const agreementRaw = cleanField(body?.agreementStatus, 30).toLowerCase();
    const agreementStatus = agreementRaw === "on file" ? "On file" : "Pending";
    const rate1 = cleanField(body?.rate1, 40);
    const rate2 = cleanField(body?.rate2, 40);
    const rate3 = cleanField(body?.rate3, 40);
    const rate4 = cleanField(body?.rate4, 40);
    const sendSetupEmail = Boolean(body?.sendSetupEmail);

    if (!name) return json({ ok: false, error: "Cleaner full name is required." }, 400);
    if (!businessName) return json({ ok: false, error: "Business name is required." }, 400);
    if (!isValidEmail(email)) return json({ ok: false, error: "A valid cleaner email address is required." }, 400);
    if (isStaticAdminEmail(email) || isStaticManagerEmail(email)) {
      return json({ ok: false, error: "That email belongs to an existing admin or manager account and cannot be overwritten." }, 409);
    }

    const pathCheck = validateCleanerDashboardPath(body?.dashboardPath);
    if (!pathCheck.ok) {
      return json({ ok: false, error: pathCheck.error }, 400);
    }

    const existingList = await loadDynamicCleaners(store);
    const prevIdx = existingList.findIndex((c) => c.email === email);
    const prev = prevIdx !== -1 ? existingList[prevIdx] : null;
    const nowIso = new Date().toISOString();

    const record = {
      email,
      name,
      businessName,
      company: businessName,
      abn,
      phone,
      suburbs,
      cocInsurer,
      cocExpiry,
      agreementStatus,
      rate1,
      rate2,
      rate3,
      rate4,
      dashboardPath: pathCheck.path,
      role: "cleaner",
      addedAt: prev?.addedAt || nowIso,
      addedBy: prev?.addedBy || adminEmail,
      updatedAt: nowIso,
      updatedBy: adminEmail,
      setupEmailSentAt: prev?.setupEmailSentAt || ""
    };

    const nextList = prevIdx !== -1
      ? existingList.map((c, i) => (i === prevIdx ? record : c))
      : [record, ...existingList];

    let savedList = await saveDynamicCleaners(store, nextList);

    let emailSent = false;
    let emailError = "";
    if (sendSetupEmail) {
      const account = buildDynamicCleanerAccount(record);
      if (account) {
        const mail = await issueAndSendSetupEmail(store, account);
        emailSent = mail.sent;
        emailError = mail.sent ? "" : (mail.reason || "send_failed");
        if (mail.sent) {
          record.setupEmailSentAt = nowIso;
          savedList = await saveDynamicCleaners(
            store,
            savedList.map((c) => (c.email === email ? { ...c, setupEmailSentAt: nowIso } : c))
          );
        }
      }
    }

    await auditProgress(store, {
      ...meta,
      email: adminEmail,
      event: prev ? "admin_update_cleaner" : "admin_add_cleaner",
      result: "ok",
      detail: `target=${email} path=${record.dashboardPath || "/progress/portal.html"} setup_mail=${emailSent}`
    });

    return json({
      ok: true,
      created: !prev,
      cleaner: record,
      emailSent,
      emailError,
      cleaners: savedList
    });
  }

  // DELETE — revoke dynamic cleaner access
  let body = {};
  try {
    body = await req.json();
  } catch {
    const url = new URL(req.url);
    body = { email: url.searchParams.get("email") || "" };
  }

  const email = normalizeEmail(body?.email);
  if (!isValidEmail(email)) {
    return json({ ok: false, error: "Valid cleaner email is required." }, 400);
  }
  if (isStaticAdminEmail(email) || isStaticManagerEmail(email)) {
    return json({ ok: false, error: "Protected accounts cannot be revoked here." }, 400);
  }

  const existingList = await loadDynamicCleaners(store);
  const found = existingList.some((c) => c.email === email);
  if (!found) {
    return json({ ok: false, error: "Dynamic cleaner record not found." }, 404);
  }

  const nextList = existingList.filter((c) => c.email !== email);
  const savedList = await saveDynamicCleaners(store, nextList);

  await store.delete(userBlobKey(email)).catch(() => {});
  await purgeResetTokensForEmail(store, email);

  await auditProgress(store, {
    ...meta,
    email: adminEmail,
    event: "admin_revoke_cleaner",
    result: "ok",
    detail: `target=${email}`
  });

  return json({
    ok: true,
    revoked: email,
    cleaners: savedList
  });
};

export const config = {
  path: "/api/progress-auth/admin-cleaners"
};
