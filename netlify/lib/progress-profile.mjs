// Server-saved per-user profile settings for /progress/ portal.
// Strictly self-only editable fields; never stores or overrides role, email, routes, or rates.

import { cleanText, formatAedt } from "./progress-data.mjs";

export const PROFILE_PREFIX = "profile:";
export const PREFERRED_CONTACTS = Object.freeze(["email", "phone", "sms"]);
export const FORBIDDEN_PROFILE_FIELDS = Object.freeze([
  "role",
  "email",
  "allowedPaths",
  "routes",
  "dashboards",
  "home",
  "disabled",
  "rate",
  "rates",
  "clientRate",
  "cleanerPay",
  "payout",
  "payoutStatus",
  "cardRate",
  "price",
  "margin"
]);

export function profileBlobKey(email) {
  return PROFILE_PREFIX + String(email || "").trim().toLowerCase();
}

export async function loadUserProfileRecord(store, email) {
  if (!store || !email) return null;
  try {
    const rec = await store.get(profileBlobKey(email), { type: "json" });
    return rec && typeof rec === "object" ? rec : null;
  } catch {
    return null;
  }
}

export function mergeUserProfile(account, saved = null, extra = {}) {
  const rec = saved && typeof saved === "object" ? saved : {};
  const displayName = cleanText(rec.displayName, 80) || cleanText(account?.name, 80) || String(account?.email || "");
  const company = rec.company !== undefined
    ? cleanText(rec.company, 100)
    : cleanText(account?.company, 100);
  const preferredContact = PREFERRED_CONTACTS.includes(rec.preferredContact)
    ? rec.preferredContact
    : "email";

  const merged = {
    email: String(account?.email || "").toLowerCase(),
    role: String(account?.role || ""),
    displayName,
    company,
    phone: cleanText(rec.phone, 30),
    preferredContact,
    suburbs: cleanText(rec.suburbs, 200),
    notes: cleanText(rec.notes, 400),
    updatedAt: cleanText(rec.updatedAt, 40),
    updatedAtAedt: cleanText(rec.updatedAtAedt, 60)
  };

  if (typeof extra.passkeyCount === "number") {
    merged.passkeyCount = extra.passkeyCount;
  }

  return merged;
}

export function validateProfileUpdate(body, account) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid JSON payload." };
  }

  const forbidden = new Set(FORBIDDEN_PROFILE_FIELDS);
  for (const key of Object.keys(body)) {
    if (forbidden.has(key)) {
      return { ok: false, error: "Restricted account fields cannot be changed from profile settings." };
    }
  }

  const rawDisplayName = body.displayName !== undefined ? cleanText(body.displayName, 80) : cleanText(account?.name, 80);
  if (!rawDisplayName) {
    return { ok: false, error: "Display name is required." };
  }

  const company = cleanText(body.company, 100);
  const phone = cleanText(body.phone, 30);
  if (phone && !/^[0-9+()\s.-]{6,30}$/.test(phone)) {
    return { ok: false, error: "Please enter a valid phone number (6-30 characters, digits and + - ( ) spaces only)." };
  }

  const preferredContact = body.preferredContact === undefined || body.preferredContact === ""
    ? "email"
    : cleanText(body.preferredContact, 20).toLowerCase();
  if (!PREFERRED_CONTACTS.includes(preferredContact)) {
    return { ok: false, error: "Preferred contact must be email, phone, or sms." };
  }

  const suburbs = cleanText(body.suburbs, 200);
  const notes = cleanText(body.notes, 400);
  const nowIso = new Date().toISOString();

  return {
    ok: true,
    record: {
      email: String(account?.email || "").toLowerCase(),
      displayName: rawDisplayName,
      company,
      phone,
      preferredContact,
      suburbs,
      notes,
      updatedAt: nowIso,
      updatedAtAedt: formatAedt(nowIso)
    }
  };
}
