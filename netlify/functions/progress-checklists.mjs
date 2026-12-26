import {
  json,
  rejectUntrustedMutation,
  requireSession,
  sha256Hex
} from "../lib/progress-auth.mjs";
import { canAccessPath, normalizeProgressPath } from "../lib/progress-roster.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns
} from "../lib/progress-data.mjs";

const SAFE_SCOPE_RE = /^[a-zA-Z0-9/_:.-]{2,180}$/;

async function authorizeScope(account, scope, store) {
  if (!SAFE_SCOPE_RE.test(scope)) return { ok: false, error: "Invalid checklist scope." };

  // Format 1: "/progress/<page>.html:<subscope>" (e.g., manager checklist per property/portfolio)
  if (scope.startsWith("/progress/")) {
    const colonIdx = scope.indexOf(":");
    const pagePath = normalizeProgressPath(colonIdx === -1 ? scope : scope.slice(0, colonIdx));
    if (!pagePath || !canAccessPath(account, pagePath)) {
      return { ok: false, error: "Forbidden checklist scope." };
    }
    return { ok: true, ownerKey: `${account.role === "admin" ? "shared" : account.email}|${scope}` };
  }

  // Format 2: "turn:<turnId>" or legacy "cleaner-turn-<turnId>"
  if (scope.startsWith("turn:") || scope.startsWith("cleaner-turn-")) {
    const turnId = scope.startsWith("turn:")
      ? scope.slice(5).split(":")[0]
      : scope.slice("cleaner-turn-".length);
    const turns = await loadAllEnrichedTurns(store);
    const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
    if (!turn || !canAccountAccessTurn(account, turn)) {
      return { ok: false, error: "Forbidden turn checklist scope." };
    }
    // Separate manager vs cleaner checklists on the same turn so they never overwrite each other.
    // Admin job-sheet ticks share the cleaner completion checklist used by the photo gate.
    const bucketRole = account.role === "manager" ? "manager" : "cleaner";
    return { ok: true, ownerKey: `turn:${turn.id}:${bucketRole}` };
  }

  return { ok: false, error: "Unsupported checklist scope." };
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "PUT") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }
  if (req.method === "PUT") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;
  const store = dataStore();

  const url = new URL(req.url);
  const scope = cleanText(url.searchParams.get("scope"), 180);
  if (!scope) {
    return json({ ok: false, error: "Missing scope query parameter." }, 400);
  }

  const check = await authorizeScope(account, scope, store);
  if (!check.ok) {
    return json({ ok: false, error: check.error }, 403);
  }

  const blobKey = "checklists/" + sha256Hex(check.ownerKey);

  if (req.method === "GET") {
    const saved = (await store.get(blobKey, { type: "json" }).catch(() => null)) || null;
    return json({
      ok: true,
      scope,
      items: saved && typeof saved.items === "object" && saved.items ? saved.items : {},
      updatedAt: saved?.updatedAt || "",
      updatedAtAedt: saved?.updatedAtAedt || "",
      updatedBy: saved?.updatedBy || ""
    });
  }

  // PUT
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const rawItems = body?.items && typeof body.items === "object" ? body.items : {};
  const cleanItems = {};
  const entries = Object.entries(rawItems).slice(0, 60);
  for (const [k, v] of entries) {
    const ck = cleanText(k, 80).replace(/[^a-zA-Z0-9_-]/g, "");
    if (ck && v === true) cleanItems[ck] = true;
  }

  const nowIso = new Date().toISOString();
  const nowAedt = formatAedt(nowIso);
  const record = {
    scope,
    items: cleanItems,
    updatedAt: nowIso,
    updatedAtAedt: nowAedt,
    updatedBy: account.name || account.email
  };

  await store.setJSON(blobKey, record);
  return json({
    ok: true,
    ...record
  });
};

export const config = {
  path: "/api/progress/checklists"
};
