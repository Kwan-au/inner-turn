import { json, rejectUntrustedMutation, requireSession } from "../lib/progress-auth.mjs";
import { WEEKDAYS, cleanText, dataStore, formatAedt } from "../lib/progress-data.mjs";

const AVAILABILITY_PREFIX = "availability:";
const AVAILABILITY_INDEX_KEY = "availability-index";

function sanitizeDays(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = new Set(WEEKDAYS);
  const out = [];
  for (const d of raw) {
    const s = cleanText(d, 10);
    if (valid.has(s) && !out.includes(s)) out.push(s);
  }
  return out;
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

  // Managers must NEVER see cleaner availability
  if (account.role === "manager") {
    return json({ ok: false, error: "Cleaner availability is not accessible to manager accounts." }, 403);
  }

  const store = dataStore();

  if (req.method === "GET") {
    if (account.role === "admin") {
      const idx = (await store.get(AVAILABILITY_INDEX_KEY, { type: "json" }).catch(() => null)) || {};
      const emails = Array.isArray(idx.emails) ? idx.emails : [];
      const records = (
        await Promise.all(
          emails.map((em) => store.get(AVAILABILITY_PREFIX + em, { type: "json" }).catch(() => null))
        )
      ).filter(Boolean);

      records.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      return json({ ok: true, role: "admin", availability: records });
    }

    // Cleaner: read ONLY their own availability
    const rec = await store.get(AVAILABILITY_PREFIX + account.email, { type: "json" }).catch(() => null);
    return json({
      ok: true,
      role: "cleaner",
      availability: rec || {
        email: account.email,
        name: account.name || "",
        company: account.company || "",
        days: [],
        suburbs: "",
        window: "",
        notes: "",
        updatedAt: "",
        updatedAtAedt: ""
      }
    });
  }

  // PUT — cleaner writes ONLY their own availability
  if (account.role !== "cleaner") {
    return json({ ok: false, error: "Only cleaner accounts can update their availability here." }, 403);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const days = sanitizeDays(body?.days);
  const suburbs = cleanText(body?.suburbs, 240);
  const windowStr = cleanText(body?.window, 120);
  const notes = cleanText(body?.notes, 500);
  const nowIso = new Date().toISOString();
  const nowAedt = formatAedt(nowIso);

  const record = {
    email: account.email,
    name: account.name || account.email,
    company: account.company || "",
    days,
    suburbs,
    window: windowStr,
    notes,
    updatedAt: nowIso,
    updatedAtAedt: nowAedt
  };

  await store.setJSON(AVAILABILITY_PREFIX + account.email, record);

  const idx = (await store.get(AVAILABILITY_INDEX_KEY, { type: "json" }).catch(() => null)) || {};
  const emails = Array.isArray(idx.emails) ? idx.emails : [];
  if (!emails.includes(account.email)) {
    emails.push(account.email);
    await store.setJSON(AVAILABILITY_INDEX_KEY, { version: 1, updatedAt: nowIso, emails });
  }

  return json({ ok: true, availability: record });
};

export const config = {
  path: "/api/progress/availability"
};
