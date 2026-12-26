import {
  auditProgress,
  authStore,
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns
} from "../lib/progress-data.mjs";
import {
  REVIEW_STATUSES,
  classifyGuestReady,
  guestReadyLabel,
  projectTurnReport,
  reviewBlobKey
} from "../lib/progress-phase3.mjs";
import { sendDeskAlert } from "../lib/progress-notify.mjs";

export default async (req, context) => {
  if (req.method !== "GET" && req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }
  if (req.method === "POST") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;
  if (account.role !== "manager" && account.role !== "admin") {
    return json({ ok: false, error: "Turn reports are available to managers and the Inner Turn desk." }, 403);
  }

  const store = dataStore();
  const turns = await loadAllEnrichedTurns(store, { includeLegacy: true });

  if (req.method === "GET") {
    const url = new URL(req.url);
    const turnId = cleanText(url.searchParams.get("turnId"), 80);
    if (!turnId) return json({ ok: false, error: "Turn id is required." }, 400);
    const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
    if (!turn || !canAccountAccessTurn(account, turn)) {
      return json({ ok: false, error: "Forbidden." }, 403);
    }
    return json({ ok: true, report: projectTurnReport(turn, account) });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const turnId = cleanText(body?.turnId, 80);
  const action = cleanText(body?.action, 20).toLowerCase();
  const note = cleanText(body?.note, 300);
  const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
  if (!turn) return json({ ok: false, error: "Turn not found." }, 404);
  if (!canAccountAccessTurn(account, turn)) {
    return json({ ok: false, error: "Forbidden." }, 403);
  }
  if (account.role !== "manager" && account.role !== "admin") {
    return json({ ok: false, error: "Forbidden." }, 403);
  }

  const status = action === "approve" ? "approved" : action === "flag" ? "flagged" : "";
  if (!REVIEW_STATUSES.includes(status)) {
    return json({ ok: false, error: "Choose Approve or Flag issue." }, 400);
  }
  if (status === "flagged" && !note) {
    return json({ ok: false, error: "Add a short note when flagging an issue." }, 400);
  }

  const nowIso = new Date().toISOString();
  const record = {
    turnId: turn.id,
    status,
    note,
    updatedAt: nowIso,
    updatedAtAedt: formatAedt(nowIso),
    updatedByName: account.name || account.email,
    updatedByEmail: account.email,
    updatedByRole: account.role
  };
  await store.setJSON(reviewBlobKey(turn.id), record);

  turn.managerReview = record;
  turn.guestReadyStatus = classifyGuestReady(turn);
  turn.guestReadyLabel = guestReadyLabel(turn.guestReadyStatus);

  await auditProgress(authStore(), {
    ...clientMeta(req, context),
    email: account.email,
    role: account.role,
    event: status === "approved" ? "turn_report_approve" : "turn_report_flag",
    result: "ok",
    target: turn.id,
    detail: `property=${turn.property}`
  });

  if (account.role === "manager") {
    await sendDeskAlert({
      subject: `${status === "approved" ? "Turn approved" : "Turn flagged"}: ${turn.property}`,
      replyTo: account.email,
      lines: [
        `Property: ${turn.property}`,
        `Date: ${turn.date}`,
        `Manager: ${account.name || account.email}`,
        `Action: ${status === "approved" ? "Approved guest-ready" : "Flagged issue"}`,
        note ? `Note: ${note}` : ""
      ].filter(Boolean)
    });
  }

  return json({ ok: true, report: projectTurnReport(turn, account) });
};

export const config = {
  path: "/api/progress/turn-report"
};
