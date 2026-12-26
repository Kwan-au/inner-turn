import { randomBytes } from "node:crypto";
import {
  auditProgress,
  authStore,
  clientMeta,
  json,
  progressApiHeaders,
  rejectUntrustedMutation,
  requireAdminSession
} from "../lib/progress-auth.mjs";
import { isValidEmail, normalizeEmail } from "../lib/progress-roster.mjs";
import {
  ACCEPTANCE_STATUSES,
  CARD_RATES,
  PAYOUT_STATUSES,
  TURN_STATUSES,
  buildPayoutsCsv,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns,
  loadDynamicTurns,
  melbourneTodayIso,
  projectTurnForAccount,
  sanitizeDynamicTurn,
  saveDynamicTurns
} from "../lib/progress-data.mjs";

export default async (req, context) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "PATCH" && req.method !== "DELETE") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const auth = await requireAdminSession(req);
  if (auth.error) return auth.error;
  if (req.method !== "GET") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }
  const adminAccount = auth.session.account;
  const store = dataStore();
  const auditStore = authStore();
  const meta = clientMeta(req, context);

  if (req.method === "GET") {
    const all = await loadAllEnrichedTurns(store, { includeLegacy: true });
    const projected = all.map((t) => projectTurnForAccount(t, adminAccount)).filter(Boolean);
    const url = new URL(req.url);
    if (url.searchParams.get("format") === "csv") {
      const csv = buildPayoutsCsv(projected);
      const today = melbourneTodayIso();
      return new Response(csv, {
        status: 200,
        headers: progressApiHeaders({
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="inner-turn-payouts-${today}.csv"`
        })
      });
    }
    return json({ ok: true, turns: projected });
  }

  if (req.method === "POST") {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    const managerEmail = normalizeEmail(body?.managerEmail);
    const cleanerEmail = normalizeEmail(body?.cleanerEmail);
    const property = cleanText(body?.property, 200);
    const suburb = cleanText(body?.suburb, 100);

    if (!property) return json({ ok: false, error: "Property address is required." }, 400);
    if (!isValidEmail(managerEmail)) return json({ ok: false, error: "Valid manager email is required." }, 400);
    if (cleanerEmail && !isValidEmail(cleanerEmail)) {
      return json({ ok: false, error: "Cleaner email must be valid or left blank." }, 400);
    }

    const beds = Number(body?.beds) || 2;
    const clientRate = body?.clientRate !== undefined && body?.clientRate !== ""
      ? Number(body.clientRate)
      : (CARD_RATES[beds] || 189);

    const existingId = cleanText(body?.id, 60).replace(/[^a-zA-Z0-9_-]/g, "");
    const id = existingId || ("turn-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex"));

    const clean = sanitizeDynamicTurn({
      ...body,
      id,
      property,
      suburb,
      managerEmail,
      cleanerEmail,
      beds,
      clientRate,
      acceptanceStatus: ACCEPTANCE_STATUSES.includes(body?.acceptanceStatus) ? body.acceptanceStatus : "Offered",
      createdAt: new Date().toISOString(),
      createdBy: adminAccount.email
    });

    if (!clean) {
      return json({ ok: false, error: "Could not validate turn fields." }, 400);
    }

    const list = await loadDynamicTurns(store);
    const idx = list.findIndex((t) => t.id === clean.id);
    const next = idx !== -1
      ? list.map((t, i) => (i === idx ? clean : t))
      : [clean, ...list];

    await saveDynamicTurns(store, next);

    await auditProgress(auditStore, {
      ...meta,
      email: adminAccount.email,
      role: "admin",
      event: idx === -1 ? "admin_turn_create" : "admin_turn_update",
      result: "ok",
      target: clean.id,
      detail: `property=${clean.property} manager=${clean.managerEmail}`
    });

    const all = await loadAllEnrichedTurns(store, { includeLegacy: true });
    return json({
      ok: true,
      created: idx === -1,
      turn: clean,
      turns: all.map((t) => projectTurnForAccount(t, adminAccount)).filter(Boolean)
    }, idx === -1 ? 201 : 200);
  }

  if (req.method === "PATCH") {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    const turnId = cleanText(body?.id || body?.turnId, 80);
    if (!turnId) return json({ ok: false, error: "Turn id is required." }, 400);

    if (body?.managerEmail !== undefined && body.managerEmail !== "") {
      if (!isValidEmail(normalizeEmail(body.managerEmail))) {
        return json({ ok: false, error: "Valid manager email is required." }, 400);
      }
    }
    if (body?.cleanerEmail !== undefined && body.cleanerEmail !== "") {
      if (!isValidEmail(normalizeEmail(body.cleanerEmail))) {
        return json({ ok: false, error: "Cleaner email must be valid or left blank." }, 400);
      }
    }

    const nowIso = new Date().toISOString();
    const nowAedt = formatAedt(nowIso);

    // Edit-in-place core fields (works for both dynamic turns AND seeded/legacy turns via turn-override:)
    const editableKeys = [
      "property", "suburb", "date", "dateIso", "window", "beds", "baths",
      "managerEmail", "managerName", "managerCompany",
      "cleanerEmail", "cleanerName", "cleanerCompany",
      "clientRate", "clientRateLabel", "cleanerPay", "cleanerPayLabel",
      "accessNotes", "linenNotes"
    ];
    const hasCoreEdits = editableKeys.some((k) => body && Object.prototype.hasOwnProperty.call(body, k));

    if (hasCoreEdits) {
      const dynList = await loadDynamicTurns(store);
      const dynIdx = dynList.findIndex((t) => t.id === turnId);
      if (dynIdx !== -1) {
        const cur = dynList[dynIdx];
        const merged = {
          ...cur,
          property: body.property !== undefined ? cleanText(body.property, 200) : cur.property,
          suburb: body.suburb !== undefined ? cleanText(body.suburb, 100) : cur.suburb,
          date: body.date !== undefined ? cleanText(body.date, 60) : cur.date,
          dateIso: body.dateIso !== undefined ? cleanText(body.dateIso, 20) : cur.dateIso,
          window: body.window !== undefined ? cleanText(body.window, 120) : cur.window,
          beds: body.beds !== undefined && body.beds !== "" ? Number(body.beds) : cur.beds,
          baths: body.baths !== undefined && body.baths !== "" ? Number(body.baths) : cur.baths,
          managerEmail: body.managerEmail !== undefined ? normalizeEmail(body.managerEmail) : cur.managerEmail,
          managerName: body.managerName !== undefined ? cleanText(body.managerName, 120) : cur.managerName,
          managerCompany: body.managerCompany !== undefined ? cleanText(body.managerCompany, 140) : cur.managerCompany,
          cleanerEmail: body.cleanerEmail !== undefined ? normalizeEmail(body.cleanerEmail) : cur.cleanerEmail,
          cleanerName: body.cleanerName !== undefined ? cleanText(body.cleanerName, 120) : cur.cleanerName,
          cleanerCompany: body.cleanerCompany !== undefined ? cleanText(body.cleanerCompany, 140) : cur.cleanerCompany,
          clientRate: body.clientRate !== undefined ? body.clientRate : cur.clientRate,
          clientRateLabel: body.clientRateLabel !== undefined ? cleanText(body.clientRateLabel, 60) : (body.clientRate !== undefined && body.clientRate !== "" ? "" : cur.clientRateLabel),
          cleanerPay: body.cleanerPay !== undefined ? body.cleanerPay : cur.cleanerPay,
          cleanerPayLabel: body.cleanerPayLabel !== undefined ? cleanText(body.cleanerPayLabel, 100) : (body.cleanerPay !== undefined && body.cleanerPay !== "" ? "" : cur.cleanerPayLabel),
          accessNotes: body.accessNotes !== undefined ? cleanText(body.accessNotes, 300) : cur.accessNotes,
          linenNotes: body.linenNotes !== undefined ? cleanText(body.linenNotes, 300) : cur.linenNotes
        };
        const clean = sanitizeDynamicTurn(merged);
        if (!clean) {
          return json({ ok: false, error: "Could not validate updated turn fields." }, 400);
        }
        dynList[dynIdx] = clean;
        await saveDynamicTurns(store, dynList);
      } else {
        const existingOverride = (await store.get("turn-override:" + turnId, { type: "json" }).catch(() => null)) || {};
        const nextOverride = { ...existingOverride, updatedAt: nowIso, updatedBy: adminAccount.email };
        for (const k of editableKeys) {
          if (Object.prototype.hasOwnProperty.call(body, k)) {
            nextOverride[k] = body[k];
          }
        }
        await store.setJSON("turn-override:" + turnId, nextOverride);
      }
    }

    if (body?.payoutStatus && PAYOUT_STATUSES.includes(body.payoutStatus)) {
      await store.setJSON("turn-payout:" + turnId, {
        turnId,
        payoutStatus: body.payoutStatus,
        payoutRef: cleanText(body?.payoutRef, 120),
        updatedAt: nowIso,
        updatedAtAedt: nowAedt,
        updatedBy: adminAccount.email
      });
    }

    if (body?.status && TURN_STATUSES.includes(body.status)) {
      await store.setJSON("turn-status:" + turnId, {
        turnId,
        status: body.status,
        note: cleanText(body?.statusNote || body?.note, 300),
        updatedAt: nowIso,
        updatedAtAedt: nowAedt,
        updatedBy: adminAccount.name || adminAccount.email,
        updatedByRole: "admin"
      });
    }

    if (body?.acceptanceStatus && ACCEPTANCE_STATUSES.includes(body.acceptanceStatus)) {
      await store.setJSON("turn-acceptance:" + turnId, {
        turnId,
        acceptanceStatus: body.acceptanceStatus,
        note: cleanText(body?.acceptanceNote, 300),
        updatedAt: nowIso,
        updatedAtAedt: nowAedt,
        updatedBy: adminAccount.name || adminAccount.email,
        updatedByRole: "admin"
      });
    }

    const payoutChanged = Boolean(body?.payoutStatus && PAYOUT_STATUSES.includes(body.payoutStatus));
    await auditProgress(auditStore, {
      ...meta,
      email: adminAccount.email,
      role: "admin",
      event: payoutChanged ? "admin_turn_payout" : "admin_turn_edit",
      result: "ok",
      target: turnId,
      detail: payoutChanged
        ? `payout=${body.payoutStatus}${body?.payoutRef ? " ref=" + cleanText(body.payoutRef, 40) : ""}`
        : "fields_updated"
    });

    const all = await loadAllEnrichedTurns(store, { includeLegacy: true });
    return json({
      ok: true,
      turns: all.map((t) => projectTurnForAccount(t, adminAccount)).filter(Boolean)
    });
  }

  // DELETE dynamic turn
  let body = {};
  try {
    body = await req.json();
  } catch {
    const url = new URL(req.url);
    body = { id: url.searchParams.get("id") || "" };
  }
  const id = cleanText(body?.id, 80);
  if (!id) return json({ ok: false, error: "Turn id is required." }, 400);

  const list = await loadDynamicTurns(store);
  const found = list.some((t) => t.id === id);
  if (!found) {
    return json({ ok: false, error: "Dynamic turn not found (seeded/legacy turns cannot be deleted here)." }, 404);
  }

  const next = list.filter((t) => t.id !== id);
  await saveDynamicTurns(store, next);

  await auditProgress(auditStore, {
    ...meta,
    email: adminAccount.email,
    role: "admin",
    event: "admin_turn_delete",
    result: "ok",
    target: id,
    detail: "dynamic_turn_deleted"
  });

  const all = await loadAllEnrichedTurns(store, { includeLegacy: true });
  return json({
    ok: true,
    deletedId: id,
    turns: all.map((t) => projectTurnForAccount(t, adminAccount)).filter(Boolean)
  });
};

export const config = {
  path: "/api/progress/admin-turns"
};
