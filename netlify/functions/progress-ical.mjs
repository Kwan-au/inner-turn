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
  REQUESTS_KEY,
  cleanText,
  dataStore,
  formatAedt
} from "../lib/progress-data.mjs";
import {
  fetchIcalText,
  icalTimelineKey,
  parseIcalCheckouts,
  projectIcalTimeline
} from "../lib/progress-phase3.mjs";
import { propertiesStore } from "../lib/progress-stores.mjs";
import { sendDeskAlert } from "../lib/progress-notify.mjs";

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
    return json({ ok: false, error: "Calendar preview is available to managers and the Inner Turn desk." }, 403);
  }

  const ownerEmail = account.role === "admin"
    ? cleanText(new URL(req.url).searchParams.get("managerEmail"), 120) || account.email
    : account.email;
  const timelineKey = icalTimelineKey(account.role === "manager" ? account.email : ownerEmail);

  if (req.method === "GET") {
    let rec = null;
    try {
      rec = await propertiesStore().get(timelineKey, { type: "json" });
    } catch {
      rec = null;
    }
    return json({
      ok: true,
      timeline: projectIcalTimeline(rec, account) || { url: "", checkouts: [] }
    });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const action = cleanText(body?.action, 40) || "preview";

  if (action === "preview") {
    const fetched = await fetchIcalText(body?.url);
    if (!fetched.ok) {
      return json({ ok: false, error: fetched.error }, 400);
    }
    const checkouts = parseIcalCheckouts(fetched.text);
    const nowIso = new Date().toISOString();
    const record = {
      url: fetched.url,
      fetchedAt: nowIso,
      fetchedAtAedt: formatAedt(nowIso),
      checkouts,
      managerEmail: account.role === "manager" ? account.email : ownerEmail
    };
    try {
      await propertiesStore().setJSON(timelineKey, record);
    } catch (err) {
      console.error("progress-ical: timeline save failed", err?.message);
    }

    await auditProgress(authStore(), {
      ...clientMeta(req, context),
      email: account.email,
      role: account.role,
      event: "ical_preview",
      result: "ok",
      target: account.email,
      detail: `checkouts=${checkouts.length}`
    });

    return json({ ok: true, timeline: projectIcalTimeline(record, account) });
  }

  if (action === "cover-request") {
    const selected = Array.isArray(body?.checkouts) ? body.checkouts : [];
    const checkouts = selected
      .map((row) => ({
        checkoutIso: cleanText(row?.checkoutIso || row, 20),
        summary: cleanText(row?.summary, 160),
        property: cleanText(row?.property || body?.property, 200)
      }))
      .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.checkoutIso))
      .slice(0, 20);
    if (!checkouts.length) {
      return json({ ok: false, error: "Tick at least one checkout date for overflow cover." }, 400);
    }

    const property = cleanText(body?.property, 200) || "Portfolio / General";
    const nowIso = new Date().toISOString();
    const dateList = checkouts.map((row) => row.checkoutIso + (row.summary ? " (" + row.summary + ")" : "")).join("; ");
    const record = {
      id: "req-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex"),
      type: "new-turn",
      turnId: "",
      property,
      suburb: cleanText(body?.suburb, 100),
      requestType: "New Overflow Turn Request",
      preferredDate: checkouts[0].checkoutIso,
      beds: "",
      sameDay: false,
      icalUrl: "",
      windowChange: "",
      accessNotes: "",
      details: "Draft request only — nothing books without written confirmation. Checkout dates: " + dateList,
      dashboardPath: "/progress/view.html",
      submittedByEmail: account.email,
      submittedByName: account.name || account.email,
      submittedByCompany: account.company || "",
      submittedByRole: account.role,
      status: "Logged",
      adminNote: "",
      draftOnly: true,
      createdAt: nowIso,
      createdAtAedt: formatAedt(nowIso),
      updatedAt: nowIso,
      updatedAtAedt: formatAedt(nowIso)
    };

    const dStore = dataStore();
    const all = await loadRequests(dStore);
    all.unshift(record);
    await saveRequests(dStore, all);

    await auditProgress(authStore(), {
      ...clientMeta(req, context),
      email: account.email,
      role: account.role,
      event: "ical_cover_request",
      result: "ok",
      target: record.id,
      detail: `dates=${checkouts.length}`
    });

    if (account.role !== "admin") {
      await sendDeskAlert({
        subject: `Draft overflow cover request: ${property}`,
        replyTo: account.email,
        lines: [
          "Draft request only — nothing books without written confirmation.",
          `Property: ${property}`,
          `Submitted by: ${record.submittedByName} <${account.email}>`,
          `Checkout dates: ${dateList}`
        ]
      });
    }

    return json({
      ok: true,
      request: record,
      notice: "Draft request only — nothing books without written confirmation"
    }, 201);
  }

  return json({ ok: false, error: "Unsupported calendar action." }, 400);
};

export const config = {
  path: "/api/progress/ical"
};
