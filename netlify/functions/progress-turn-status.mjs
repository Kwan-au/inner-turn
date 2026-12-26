import {
  auditProgress,
  authStore,
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  ACCEPTANCE_STATUSES,
  TURN_STATUSES,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns,
  projectTurnForAccount
} from "../lib/progress-data.mjs";
import { sendDeskAlert } from "../lib/progress-notify.mjs";
import { evaluateCompletionGate } from "../lib/progress-zones.mjs";

export default async (req, context) => {
  if (req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }
  const csrf = rejectUntrustedMutation(req);
  if (csrf) return csrf;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;

  if (account.role !== "admin" && account.role !== "cleaner") {
    return json({ ok: false, error: "Only the assigned cleaner or Inner Turn desk can update live turn status." }, 403);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const turnId = cleanText(body?.turnId, 80);
  const status = cleanText(body?.status, 30);
  const acceptanceStatus = cleanText(body?.acceptanceStatus, 30);
  const note = cleanText(body?.note, 300);
  const adminOverride = body?.adminOverride === true;

  if (!turnId) {
    return json({ ok: false, error: "Turn id is required." }, 400);
  }

  const isAcceptanceUpdate = Boolean(acceptanceStatus) || body?.action === "acceptance";
  if (isAcceptanceUpdate) {
    const allowed = account.role === "admin" ? ACCEPTANCE_STATUSES : ["Accepted", "Declined"];
    if (!allowed.includes(acceptanceStatus)) {
      return json({ ok: false, error: "Valid acceptance status (Accepted or Declined) is required." }, 400);
    }
  } else if (!TURN_STATUSES.includes(status)) {
    return json({ ok: false, error: "Valid status (Scheduled, Started, or Complete) is required." }, 400);
  }

  const store = dataStore();
  const turns = await loadAllEnrichedTurns(store, { includeLegacy: true });
  const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);

  if (!turn) {
    return json({ ok: false, error: "Turn not found." }, 404);
  }

  if (account.role === "cleaner" && normalizeEmail(turn.cleanerEmail) !== account.email) {
    return json({ ok: false, error: "You can only update turns assigned to your account." }, 403);
  }

  const nowIso = new Date().toISOString();
  const nowAedt = formatAedt(nowIso);

  if (!isAcceptanceUpdate && status === "Complete") {
    const gate = turn.completionGate || evaluateCompletionGate(turn, turn.checklistItems || {});
    const adminCanOverride = account.role === "admin";
    if (!gate.canComplete && !adminCanOverride) {
      return json({
        ok: false,
        error: "Upload a photo for every required zone and finish the required checklist items before marking this turn Complete.",
        missingZones: gate.missingZones,
        missingZoneLabels: gate.missingZoneLabels,
        missingChecklist: gate.missingChecklist
      }, 400);
    }
    if (!gate.canComplete && adminCanOverride) {
      await auditProgress(authStore(), {
        ...clientMeta(req, context),
        email: account.email,
        role: account.role,
        event: "admin_complete_override",
        result: "ok",
        target: turn.id,
        detail: `override=${adminOverride ? "1" : "role"} missingZones=${(gate.missingZones || []).join(",") || "none"}`
      });
    }
  }

  if (isAcceptanceUpdate) {
    await store.setJSON("turn-acceptance:" + turn.id, {
      turnId: turn.id,
      acceptanceStatus,
      note,
      updatedAt: nowIso,
      updatedAtAedt: nowAedt,
      updatedBy: account.name || account.email,
      updatedByEmail: account.email,
      updatedByRole: account.role
    });

    const updated = {
      ...turn,
      acceptanceStatus,
      acceptanceNote: note,
      acceptanceUpdatedAt: nowIso,
      acceptanceUpdatedAtAedt: nowAedt,
      acceptanceUpdatedBy: account.name || account.email
    };

    if (account.role === "cleaner") {
      await sendDeskAlert({
        subject: `Cleaner ${acceptanceStatus} turn: ${turn.property} (${turn.date})`,
        replyTo: account.email,
        lines: [
          `Action: Cleaner marked turn as ${acceptanceStatus}`,
          `Property: ${turn.property}`,
          `Date & Window: ${turn.date} · ${turn.window || "Any time"}`,
          `Cleaner: ${account.name || account.email} (${account.company || "Cleaner"}) <${account.email}>`,
          note ? `Note: ${note}` : "Note: (none)"
        ]
      });
    }

    return json({
      ok: true,
      turn: projectTurnForAccount(updated, account)
    });
  }

  await store.setJSON("turn-status:" + turn.id, {
    turnId: turn.id,
    status,
    note,
    updatedAt: nowIso,
    updatedAtAedt: nowAedt,
    updatedBy: account.name || account.email,
    updatedByEmail: account.email,
    updatedByRole: account.role
  });

  const updated = {
    ...turn,
    status,
    statusNote: note,
    statusUpdatedAt: nowIso,
    statusUpdatedAtAedt: nowAedt,
    statusUpdatedBy: account.name || account.email
  };

  if (account.role === "cleaner" && (status === "Started" || status === "Complete")) {
    await sendDeskAlert({
      subject: `Turn ${status}: ${turn.property} (${turn.date})`,
      replyTo: account.email,
      lines: [
        `Live status: ${status}`,
        `Property: ${turn.property}`,
        `Date & Window: ${turn.date} · ${turn.window || "Any time"}`,
        `Cleaner: ${account.name || account.email} (${account.company || "Cleaner"}) <${account.email}>`,
        note ? `Status note: ${note}` : "Status note: (none)"
      ]
    });
  }

  return json({
    ok: true,
    turn: projectTurnForAccount(updated, account)
  });
};

export const config = {
  path: "/api/progress/turn-status"
};
