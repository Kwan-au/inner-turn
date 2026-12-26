import { json, requireSession } from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  TURN_STATUSES,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns,
  projectTurnForAccount
} from "../lib/progress-data.mjs";

export default async (req) => {
  if (req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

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
  const note = cleanText(body?.note, 300);

  if (!turnId || !TURN_STATUSES.includes(status)) {
    return json({ ok: false, error: "Valid turnId and status (Scheduled, Started, Complete) are required." }, 400);
  }

  const store = dataStore();
  const turns = await loadAllEnrichedTurns(store, { includeLegacy: true });
  const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
  if (!turn) {
    return json({ ok: false, error: "Turn not found." }, 404);
  }

  if (account.role === "cleaner" && normalizeEmail(turn.cleanerEmail) !== account.email) {
    return json({ ok: false, error: "You are not assigned to this turn." }, 403);
  }

  const nowIso = new Date().toISOString();
  const nowAedt = formatAedt(nowIso);
  const record = {
    turnId: turn.id,
    status,
    note,
    updatedAt: nowIso,
    updatedAtAedt: nowAedt,
    updatedBy: account.name || account.email,
    updatedByRole: account.role
  };

  await store.setJSON("turn-status:" + turn.id, record);

  const updatedTurn = {
    ...turn,
    status: record.status,
    statusNote: record.note,
    statusUpdatedAt: record.updatedAt,
    statusUpdatedAtAedt: record.updatedAtAedt,
    statusUpdatedBy: record.updatedBy
  };

  return json({
    ok: true,
    turn: projectTurnForAccount(updatedTurn, account)
  });
};

export const config = {
  path: "/api/progress/turn-status"
};
