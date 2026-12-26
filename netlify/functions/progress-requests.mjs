import { randomBytes } from "node:crypto";
import { json, requireSession } from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  REQUESTS_KEY,
  REQUEST_STATUSES,
  cleanText,
  dataStore,
  formatAedt
} from "../lib/progress-data.mjs";

const VALID_TYPES = new Set([
  "Access / Key Update",
  "Window / Priority Change",
  "Property Note",
  "Issue / Damage Report",
  "General Request"
]);

async function loadRequests(store) {
  const raw = await store.get(REQUESTS_KEY, { type: "json" }).catch(() => null);
  return Array.isArray(raw?.requests) ? raw.requests : [];
}

async function saveRequests(store, requests) {
  const trimmed = requests.slice(0, 300);
  await store.setJSON(REQUESTS_KEY, {
    version: 1,
    updatedAt: new Date().toISOString(),
    requests: trimmed
  });
  return trimmed;
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "PATCH") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;
  const store = dataStore();

  if (req.method === "GET") {
    const all = await loadRequests(store);
    const visible =
      account.role === "admin"
        ? all
        : all.filter((r) => normalizeEmail(r.submittedByEmail) === account.email);
    return json({
      ok: true,
      role: account.role,
      requests: visible
    });
  }

  if (req.method === "POST") {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    const property = cleanText(body?.property, 200);
    const turnId = cleanText(body?.turnId, 60);
    const rawType = cleanText(body?.requestType, 60);
    const requestType = VALID_TYPES.has(rawType) ? rawType : "Access / Key Update";
    const windowChange = cleanText(body?.windowChange, 120);
    const accessNotes = cleanText(body?.accessNotes, 400);
    const details = cleanText(body?.details, 800);
    const dashboardPath = cleanText(body?.dashboardPath, 120);

    if (!property && !details && !accessNotes) {
      return json({ ok: false, error: "Please include a property or request details before submitting." }, 400);
    }

    const nowIso = new Date().toISOString();
    const record = {
      id: "req-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex"),
      turnId,
      property: property || "Portfolio / General",
      requestType,
      windowChange,
      accessNotes,
      details,
      dashboardPath,
      submittedByEmail: account.email,
      submittedByName: account.name || account.email,
      submittedByCompany: account.company || "",
      submittedByRole: account.role,
      status: "Logged",
      adminNote: "",
      createdAt: nowIso,
      createdAtAedt: formatAedt(nowIso),
      updatedAt: nowIso,
      updatedAtAedt: formatAedt(nowIso)
    };

    const all = await loadRequests(store);
    all.unshift(record);
    await saveRequests(store, all);

    return json({ ok: true, request: record }, 201);
  }

  // PATCH — admin-only status update
  if (account.role !== "admin") {
    return json({ ok: false, error: "Admin access required to update request status." }, 403);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const id = cleanText(body?.id, 80);
  const status = cleanText(body?.status, 30);
  const adminNote = cleanText(body?.adminNote, 300);

  if (!id || !REQUEST_STATUSES.includes(status)) {
    return json({ ok: false, error: "Valid request id and status (Logged, Acknowledged, Resolved) are required." }, 400);
  }

  const all = await loadRequests(store);
  const idx = all.findIndex((r) => r.id === id);
  if (idx === -1) {
    return json({ ok: false, error: "Request not found." }, 404);
  }

  const nowIso = new Date().toISOString();
  all[idx] = {
    ...all[idx],
    status,
    adminNote: adminNote !== undefined ? adminNote : (all[idx].adminNote || ""),
    updatedAt: nowIso,
    updatedAtAedt: formatAedt(nowIso),
    updatedBy: account.email
  };

  await saveRequests(store, all);
  return json({ ok: true, request: all[idx] });
};

export const config = {
  path: "/api/progress/requests"
};
