import { randomBytes } from "node:crypto";
import { json, rejectUntrustedMutation, requireSession } from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  REQUESTS_KEY,
  REQUEST_STATUSES,
  cleanText,
  dataStore,
  formatAedt
} from "../lib/progress-data.mjs";
import { sendDeskAlert } from "../lib/progress-notify.mjs";

const VALID_TYPES = new Set([
  "Access / Key Update",
  "Window / Priority Change",
  "Linen / Scope Note",
  "Issue / Damage Report",
  "Extra Turn / Add-On",
  "New Overflow Turn Request"
]);

const VALID_BEDS = new Set(["1-bed", "2-bed", "3-bed", "4-bed"]);

function sanitizeIcalUrl(raw) {
  const s = cleanText(raw, 400);
  if (!s) return { ok: true, value: "" };
  if (!/^(https?|webcal):\/\/[^\s<>"]+$/i.test(s)) {
    return { ok: false, error: "Calendar / iCal URL must start with https://, http://, or webcal://." };
  }
  return { ok: true, value: s };
}

async function loadRequests(store) {
  try {
    const raw = await store.get(REQUESTS_KEY, { type: "json" });
    return Array.isArray(raw?.requests) ? raw.requests : [];
  } catch {
    return [];
  }
}

async function saveRequests(store, requests) {
  await store.setJSON(REQUESTS_KEY, {
    version: 1,
    updatedAt: new Date().toISOString(),
    requests: requests.slice(0, 300)
  });
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "PATCH") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }
  if (req.method !== "GET") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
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

    const isNewTurn = body?.type === "new-turn" || body?.requestType === "new-turn" || body?.requestType === "New Overflow Turn Request";
    const property = cleanText(body?.property, 200);
    const suburb = cleanText(body?.suburb, 100);
    const turnId = cleanText(body?.turnId, 60);
    const rawType = cleanText(body?.requestType, 60);
    const requestType = isNewTurn
      ? "New Overflow Turn Request"
      : (VALID_TYPES.has(rawType) ? rawType : "Access / Key Update");
    const preferredDate = cleanText(body?.preferredDate, 40);
    const rawBeds = cleanText(body?.beds, 20).toLowerCase();
    const beds = VALID_BEDS.has(rawBeds) ? rawBeds : "";
    const sameDay = Boolean(body?.sameDay);
    const windowChange = cleanText(body?.windowChange || body?.window, 120);
    const accessNotes = cleanText(body?.accessNotes, 400);
    const details = cleanText(body?.details, 800);
    const dashboardPath = cleanText(body?.dashboardPath, 120);

    const icalCheck = sanitizeIcalUrl(body?.icalUrl);
    if (!icalCheck.ok) {
      return json({ ok: false, error: icalCheck.error }, 400);
    }

    if (isNewTurn && (!property || !preferredDate)) {
      return json({ ok: false, error: "Please include the property address/suburb and preferred changeover date." }, 400);
    }
    if (!property && !details && !accessNotes) {
      return json({ ok: false, error: "Please include a property or request details before submitting." }, 400);
    }

    const nowIso = new Date().toISOString();
    const record = {
      id: "req-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex"),
      type: isNewTurn ? "new-turn" : "change-request",
      turnId,
      property: property || "Portfolio / General",
      suburb,
      requestType,
      preferredDate,
      beds,
      sameDay,
      icalUrl: icalCheck.value,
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

    // Non-blocking desk alert
    if (account.role !== "admin") {
      const alertLines = [
        `Request type: ${requestType}`,
        `Property: ${record.property}${suburb ? " (" + suburb + ")" : ""}`,
        `Submitted by: ${record.submittedByName}${record.submittedByCompany ? " (" + record.submittedByCompany + ")" : ""} <${account.email}> [${account.role}]`,
        preferredDate ? `Preferred date: ${preferredDate}` : "",
        beds ? `Bed count: ${beds}${sameDay ? " · Same-day turnaround requested" : ""}` : "",
        windowChange ? `Window: ${windowChange}` : "",
        accessNotes ? `Access / linen notes: ${accessNotes}` : "",
        details ? `Details: ${details}` : "",
        record.icalUrl ? `Calendar / iCal URL (for desk drafting): ${record.icalUrl}` : ""
      ].filter(Boolean);

      await sendDeskAlert({
        subject: `${requestType}: ${record.property}`,
        replyTo: account.email,
        lines: alertLines
      });
    }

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
