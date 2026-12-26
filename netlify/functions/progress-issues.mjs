import { randomBytes } from "node:crypto";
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
  loadAllEnrichedTurns,
  photoStore
} from "../lib/progress-data.mjs";
import { issueStore } from "../lib/progress-stores.mjs";
import {
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  projectIssueForAccount
} from "../lib/progress-zones.mjs";
import { sendDeskAlert } from "../lib/progress-notify.mjs";

const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_ISSUES_PER_TURN = 20;

function decodePhoto(body) {
  const rawContentType = cleanText(body?.contentType, 40).toLowerCase();
  if (!rawContentType && !body?.dataBase64) return { ok: true, photo: null };
  const ext = ALLOWED_TYPES.get(rawContentType);
  if (!ext) return { ok: false, error: "Supported photo formats: JPEG, PNG, or WebP." };
  const contentType = rawContentType === "image/jpg" ? "image/jpeg" : rawContentType;
  let b64 = String(body?.dataBase64 || "").trim();
  const commaIdx = b64.indexOf(",");
  if (b64.startsWith("data:") && commaIdx !== -1) b64 = b64.slice(commaIdx + 1);
  if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
    return { ok: false, error: "Invalid image data." };
  }
  const bytes = Buffer.from(b64, "base64");
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) {
    return { ok: false, error: "Photo must be under 2 MB (please retry or pick a smaller image)." };
  }
  return { ok: true, photo: { bytes, contentType } };
}

async function loadTurnIssues(store, turnId) {
  const rec = (await store.get("issues:" + turnId, { type: "json" }).catch(() => null)) || {};
  return Array.isArray(rec.issues) ? rec.issues : [];
}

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
  const dStore = dataStore();
  const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });

  if (req.method === "GET") {
    const url = new URL(req.url);
    const turnId = cleanText(url.searchParams.get("turnId"), 80);
    if (turnId) {
      const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
      if (!turn || !canAccountAccessTurn(account, turn)) {
        return json({ ok: false, error: "Forbidden." }, 403);
      }
      const issues = (await loadTurnIssues(dStore, turn.id))
        .map((issue) => projectIssueForAccount(issue, account))
        .filter(Boolean);
      return json({ ok: true, turnId: turn.id, issues });
    }

    const visible = [];
    for (const turn of turns) {
      if (!canAccountAccessTurn(account, turn)) continue;
      const issues = await loadTurnIssues(dStore, turn.id);
      for (const issue of issues) {
        const projected = projectIssueForAccount({ ...issue, property: turn.property }, account);
        if (projected) visible.push(projected);
      }
    }
    return json({ ok: true, issues: visible });
  }

  if (account.role !== "admin" && account.role !== "cleaner") {
    return json({ ok: false, error: "Only the assigned cleaner or Inner Turn desk can report an issue." }, 403);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const turnId = cleanText(body?.turnId, 80);
  const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
  if (!turn) return json({ ok: false, error: "Turn not found." }, 404);
  if (!canAccountAccessTurn(account, turn)) {
    return json({ ok: false, error: "You can only report issues on turns assigned to your account." }, 403);
  }

  const category = cleanText(body?.category, 40);
  if (!ISSUE_CATEGORIES.includes(category)) {
    return json({ ok: false, error: "Choose a category: Damage, Stain, Missing item, Low stock, or Maintenance." }, 400);
  }
  const severityRaw = cleanText(body?.severity, 20);
  const severity = ISSUE_SEVERITIES.includes(severityRaw) ? severityRaw : "";
  const note = cleanText(body?.note, 300);
  if (!note) {
    return json({ ok: false, error: "Add a short note describing the issue." }, 400);
  }

  const existing = await loadTurnIssues(dStore, turn.id);
  if (existing.length >= MAX_ISSUES_PER_TURN) {
    return json({ ok: false, error: `Maximum ${MAX_ISSUES_PER_TURN} issue reports per turn reached.` }, 400);
  }

  const decoded = decodePhoto(body);
  if (!decoded.ok) return json({ ok: false, error: decoded.error }, 400);

  const issueId = "iss-" + Date.now().toString(36) + "-" + randomBytes(4).toString("hex");
  const nowIso = new Date().toISOString();
  const nowAedt = formatAedt(nowIso);
  let photoId = "";

  if (decoded.photo) {
    photoId = "iph-" + Date.now().toString(36) + "-" + randomBytes(4).toString("hex");
    await photoStore().set("issue/" + photoId, decoded.photo.bytes, {
      metadata: {
        turnId: turn.id,
        issueId,
        contentType: decoded.photo.contentType
      }
    });
    await dStore.setJSON("issue-photo:" + photoId, {
      id: photoId,
      turnId: turn.id,
      issueId,
      contentType: decoded.photo.contentType
    });
  }

  const record = {
    id: issueId,
    turnId: turn.id,
    property: turn.property,
    category,
    severity,
    note,
    photoId,
    createdAt: nowIso,
    createdAtAedt: nowAedt,
    reportedByName: account.name || account.email,
    reportedByEmail: account.email,
    reportedByRole: account.role
  };

  existing.push(record);
  await dStore.setJSON("issues:" + turn.id, {
    version: 1,
    turnId: turn.id,
    updatedAt: nowIso,
    issues: existing
  });
  await issueStore().setJSON(issueId, record);

  await auditProgress(authStore(), {
    ...clientMeta(req, context),
    email: account.email,
    role: account.role,
    event: "issue_report",
    result: "ok",
    target: turn.id,
    detail: `category=${category}${severity ? " severity=" + severity : ""}`
  });

  if (account.role === "cleaner") {
    await sendDeskAlert({
      subject: `Issue reported (${category}): ${turn.property}`,
      replyTo: account.email,
      lines: [
        `Category: ${category}${severity ? " · " + severity : ""}`,
        `Property: ${turn.property}`,
        `Date & Window: ${turn.date} · ${turn.window || "Any time"}`,
        `Cleaner: ${account.name || account.email} (${account.company || "Cleaner"}) <${account.email}>`,
        `Note: ${note}`,
        photoId ? "Photo attached on the turn." : "No photo attached."
      ]
    });
  }

  return json({
    ok: true,
    issue: projectIssueForAccount(record, account)
  }, 201);
};

export const config = {
  path: "/api/progress/issues"
};
