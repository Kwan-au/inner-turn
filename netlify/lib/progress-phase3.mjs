import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { normalizeEmail } from "./progress-roster.mjs";
import {
  TURN_ZONES,
  ZONE_CHECKLIST_ITEMS,
  projectIssueForAccount,
  projectReferencePhotos,
  propertyKey
} from "./progress-zones.mjs";
import { propertiesStore } from "./progress-stores.mjs";

function cleanText(raw, maxLen = 240) {
  return String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function formatAedt(dateOrIso = new Date()) {
  try {
    const d = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
    if (Number.isNaN(d.getTime())) return "";
    const parts = new Intl.DateTimeFormat("en-AU", {
      timeZone: "Australia/Melbourne",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short"
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value || "";
    const tz = get("timeZoneName") || "AEDT";
    const period = (get("dayPeriod") || "").toUpperCase();
    return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${period} ${tz}`.replace(/\s+/g, " ").trim();
  } catch {
    return new Date().toISOString();
  }
}

function melbourneTodayIso(nowDate = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Australia/Melbourne",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(nowDate);
    const get = (t) => parts.find((p) => p.type === t)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export const GUEST_READY_STATUSES = Object.freeze([
  "guest-ready",
  "in-progress",
  "scheduled",
  "action-needed"
]);

export const REVIEW_STATUSES = Object.freeze(["approved", "flagged"]);

export const ICAL_MAX_BYTES = 1024 * 1024;
export const ICAL_TIMEOUT_MS = 5000;
export const ICAL_MAX_REDIRECTS = 3;

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.google.com"
]);

let lookupImpl = dnsLookup;
let fetchImpl = globalThis.fetch.bind(globalThis);

export function setPhase3NetworkOverrides({ lookup, fetch } = {}) {
  lookupImpl = lookup || dnsLookup;
  fetchImpl = fetch || globalThis.fetch.bind(globalThis);
}

export function clearPhase3NetworkOverrides() {
  lookupImpl = dnsLookup;
  fetchImpl = globalThis.fetch.bind(globalThis);
}

function sha256Hex(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

export function reviewBlobKey(turnId) {
  return "turn-review:" + cleanText(turnId, 80);
}

export function sopBlobKey(managerEmail, propKey) {
  const email = normalizeEmail(managerEmail);
  const key = cleanText(propKey, 40);
  if (!email || !key) return "";
  return "sop:" + sha256Hex(email).slice(0, 16) + ":" + key;
}

export function icalTimelineKey(managerEmail) {
  const email = normalizeEmail(managerEmail);
  return email ? "ical:" + sha256Hex(email).slice(0, 24) : "";
}

export function hasOpenIssues(turn) {
  return Array.isArray(turn?.issues) && turn.issues.length > 0;
}

export function classifyGuestReady(turn) {
  const reviewStatus = turn?.managerReview?.status || "";
  if (reviewStatus === "flagged" || hasOpenIssues(turn)) return "action-needed";
  if (turn?.status === "Complete" && reviewStatus === "approved") return "guest-ready";
  if (turn?.status === "Complete") return "action-needed";
  if (turn?.status === "Started") return "in-progress";
  return "scheduled";
}

export function guestReadyLabel(status) {
  if (status === "guest-ready") return "Guest-Ready";
  if (status === "in-progress") return "In Progress";
  if (status === "action-needed") return "Action Needed";
  return "Scheduled";
}

export function projectManagerReview(review, account) {
  if (!review || typeof review !== "object") return null;
  const status = REVIEW_STATUSES.includes(review.status) ? review.status : "";
  if (!status) return null;
  const base = {
    status,
    note: cleanText(review.note, 300),
    updatedAt: cleanText(review.updatedAt, 40),
    updatedAtAedt: cleanText(review.updatedAtAedt, 60) || (review.updatedAt ? formatAedt(review.updatedAt) : "")
  };
  if (account?.role === "admin") {
    return {
      ...base,
      updatedByName: cleanText(review.updatedByName, 120),
      updatedByEmail: normalizeEmail(review.updatedByEmail),
      updatedByRole: cleanText(review.updatedByRole, 20)
    };
  }
  return base;
}

export function sanitizeSopRecord(raw, { managerEmail, property, propKey } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const propertyName = cleanText(raw.property || property, 200);
  const key = cleanText(raw.propertyKey || propKey || propertyKey(propertyName), 40);
  const owner = normalizeEmail(raw.managerEmail || managerEmail);
  if (!propertyName || !key || !owner) return null;
  return {
    property: propertyName,
    propertyKey: key,
    managerEmail: owner,
    accessInstructions: cleanText(raw.accessInstructions, 500),
    parkingLiftNotes: cleanText(raw.parkingLiftNotes, 400),
    ownersCorpRules: cleanText(raw.ownersCorpRules, 500),
    linenSetup: cleanText(raw.linenSetup, 400),
    updatedAt: cleanText(raw.updatedAt, 40),
    updatedAtAedt: cleanText(raw.updatedAtAedt, 60),
    updatedByName: cleanText(raw.updatedByName, 120),
    updatedByRole: cleanText(raw.updatedByRole, 20)
  };
}

export function projectSopForAccount(sop, account, referencePhotos) {
  if (!sop || !account) return null;
  const base = {
    property: sop.property,
    propertyKey: sop.propertyKey,
    accessInstructions: sop.accessInstructions || "",
    parkingLiftNotes: sop.parkingLiftNotes || "",
    ownersCorpRules: sop.ownersCorpRules || "",
    linenSetup: sop.linenSetup || "",
    referencePhotos: referencePhotos || {},
    updatedAt: sop.updatedAt || "",
    updatedAtAedt: sop.updatedAtAedt || ""
  };
  if (account.role === "cleaner") {
    return base;
  }
  if (account.role === "manager") {
    return {
      ...base,
      updatedByName: sop.updatedByName || ""
    };
  }
  return {
    ...base,
    managerEmail: sop.managerEmail || "",
    updatedByName: sop.updatedByName || "",
    updatedByRole: sop.updatedByRole || ""
  };
}

function safePropertiesStore() {
  try {
    return propertiesStore();
  } catch {
    return null;
  }
}

export async function loadSopRecord(managerEmail, property) {
  const key = propertyKey(property);
  const blobKey = sopBlobKey(managerEmail, key);
  if (!blobKey) return null;
  const store = safePropertiesStore();
  if (!store) return null;
  try {
    const raw = await store.get(blobKey, { type: "json" });
    return sanitizeSopRecord(raw, { managerEmail, property, propKey: key });
  } catch {
    return null;
  }
}

export async function saveSopRecord(record) {
  const clean = sanitizeSopRecord(record);
  if (!clean) return null;
  const store = safePropertiesStore();
  if (!store) return null;
  const blobKey = sopBlobKey(clean.managerEmail, clean.propertyKey);
  await store.setJSON(blobKey, clean);
  return clean;
}

export function applyStandingSopToTurn(turn, sop) {
  if (!turn || !sop) return turn;
  if (sop.accessInstructions) turn.accessNotes = sop.accessInstructions;
  if (sop.linenSetup) turn.linenNotes = sop.linenSetup;
  turn.standingSop = sop;
  return turn;
}

export function photosByZone(photos) {
  const grouped = {};
  for (const zone of TURN_ZONES) grouped[zone.id] = [];
  for (const photo of Array.isArray(photos) ? photos : []) {
    const zoneId = TURN_ZONES.some((z) => z.id === photo.zone) ? photo.zone : "";
    const row = {
      id: photo.id,
      caption: photo.caption || "",
      zone: photo.zone || "",
      uploadedAt: photo.uploadedAt || "",
      uploadedAtAedt: photo.uploadedAtAedt || "",
      url: photo.url
    };
    if (zoneId) grouped[zoneId].push(row);
    else {
      if (!grouped.unassigned) grouped.unassigned = [];
      grouped.unassigned.push(row);
    }
  }
  return grouped;
}

export function checklistSummary(items = {}) {
  return ZONE_CHECKLIST_ITEMS.map((item) => ({
    id: item.id,
    zone: item.zone,
    label: item.label,
    done: items[item.id] === true
  }));
}

const REPORT_FORBIDDEN = [
  "cleanerPay",
  "cleanerPayLabel",
  "payoutStatus",
  "payoutRef",
  "payoutUpdatedAt",
  "cleanerEmail",
  "acceptanceStatus",
  "acceptanceNote",
  "acceptanceUpdatedAt",
  "statusNote",
  "statusUpdatedBy",
  "availability",
  "managerEmail"
];

export function projectTurnReport(turn, account) {
  if (!turn || !account) return null;
  if (account.role !== "manager" && account.role !== "admin") return null;

  const report = {
    turnId: turn.id,
    property: turn.property,
    suburb: turn.suburb || "",
    beds: turn.beds,
    baths: turn.baths,
    date: turn.date,
    dateIso: turn.dateIso || "",
    window: turn.window || "",
    status: turn.status || "Scheduled",
    guestReadyStatus: classifyGuestReady(turn),
    guestReadyLabel: guestReadyLabel(classifyGuestReady(turn)),
    clientRate: turn.clientRate ?? null,
    clientRateLabel: turn.clientRateLabel || (turn.clientRate != null ? `$${turn.clientRate}` : "Quote on file"),
    gstNote: "GST not charged",
    photosByZone: photosByZone(turn.photos),
    zones: TURN_ZONES.map((z) => ({ id: z.id, label: z.label })),
    checklist: checklistSummary(turn.checklistItems || {}),
    issues: (Array.isArray(turn.issues) ? turn.issues : [])
      .map((issue) => projectIssueForAccount(issue, account))
      .filter(Boolean),
    managerReview: projectManagerReview(turn.managerReview, account),
    standingSop: projectSopForAccount(turn.standingSop, account, turn.referencePhotos),
    referencePhotos: turn.referencePhotos || projectReferencePhotos(null)
  };

  if (account.role === "admin") {
    report.managerName = turn.managerName || "";
    report.managerCompany = turn.managerCompany || "";
    report.cleanerName = turn.cleanerName || "";
  } else {
    report.managerName = turn.managerName || "";
    report.managerCompany = turn.managerCompany || "";
    report.cleanerName = turn.cleanerName || "";
  }

  for (const key of REPORT_FORBIDDEN) {
    if (Object.prototype.hasOwnProperty.call(report, key)) delete report[key];
  }
  return report;
}

function ipv4ToInt(ip) {
  const parts = String(ip).split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function inCidr(ipInt, base, bits) {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

export function isBlockedIp(rawIp) {
  const ip = String(rawIp || "").trim().toLowerCase();
  if (!ip) return true;

  if (ip.startsWith("::ffff:")) {
    return isBlockedIp(ip.slice(7));
  }

  const v4 = ipv4ToInt(ip);
  if (v4 != null) {
    const ranges = [
      [0x00000000, 8],
      [0x0a000000, 8],
      [0x7f000000, 8],
      [0xa9fe0000, 16],
      [0xac100000, 12],
      [0xc0a80000, 16],
      [0x64400000, 10],
      [0xc0000000, 24],
      [0xc0000200, 24],
      [0xc6336400, 24],
      [0xcb007100, 24],
      [0xe0000000, 4],
      [0xf0000000, 4]
    ];
    return ranges.some(([base, bits]) => inCidr(v4, base, bits));
  }

  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
  if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) return true;
  if (ip.startsWith("ff")) return true;
  return false;
}

export function isBlockedHostname(hostname) {
  const host = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (BLOCKED_HOSTS.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "metadata" || host.endsWith(".metadata.google.internal")) return true;
  return false;
}

export async function assertSafeIcalUrl(rawUrl) {
  const value = cleanText(rawUrl, 500);
  if (!value) return { ok: false, error: "Calendar URL is required." };

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, error: "Calendar URL is invalid." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Calendar URLs must use https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Calendar URLs cannot include credentials." };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(hostname)) {
    return { ok: false, error: "That calendar host is not allowed." };
  }

  if (isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      return { ok: false, error: "That calendar address is not allowed." };
    }
    return { ok: true, url: parsed.toString(), hostname };
  }

  let records;
  try {
    records = await lookupImpl(hostname, { all: true });
  } catch {
    return { ok: false, error: "Could not resolve that calendar host." };
  }
  const list = Array.isArray(records) ? records : [];
  if (!list.length) return { ok: false, error: "Could not resolve that calendar host." };
  for (const rec of list) {
    if (isBlockedIp(rec.address)) {
      return { ok: false, error: "That calendar host resolves to a blocked address." };
    }
  }
  return { ok: true, url: parsed.toString(), hostname };
}

async function readLimitedBody(res, maxBytes) {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    throw new Error("Calendar response is too large.");
  }
  const reader = res.body?.getReader ? res.body.getReader() : null;
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error("Calendar response is too large.");
    return buf.toString("utf8");
  }
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new Error("Calendar response is too large.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchIcalText(rawUrl) {
  let current = rawUrl;
  for (let hop = 0; hop <= ICAL_MAX_REDIRECTS; hop++) {
    const safe = await assertSafeIcalUrl(current);
    if (!safe.ok) return safe;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ICAL_TIMEOUT_MS);
    let res;
    try {
      res = await fetchImpl(safe.url, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { Accept: "text/calendar, text/plain, */*" }
      });
    } catch (err) {
      clearTimeout(timer);
      const aborted = err?.name === "AbortError";
      return { ok: false, error: aborted ? "Calendar request timed out." : "Could not fetch that calendar." };
    }
    clearTimeout(timer);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return { ok: false, error: "Calendar redirect was missing a target." };
      try {
        current = new URL(location, safe.url).toString();
      } catch {
        return { ok: false, error: "Calendar redirect target is invalid." };
      }
      continue;
    }

    if (!res.ok) {
      return { ok: false, error: "Calendar host returned an error." };
    }

    try {
      const text = await readLimitedBody(res, ICAL_MAX_BYTES);
      return { ok: true, text, url: safe.url };
    } catch (err) {
      return { ok: false, error: err?.message || "Could not read that calendar." };
    }
  }
  return { ok: false, error: "Calendar redirected too many times." };
}

function unfoldIcal(text) {
  return String(text || "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function parseIcalDate(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  const dateOnly = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
  const dateTime = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  if (dateTime) return `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}`;
  return "";
}

export function parseIcalCheckouts(icsText, { todayIso = melbourneTodayIso() } = {}) {
  const unfolded = unfoldIcal(icsText);
  const events = [];
  const blocks = unfolded.split("BEGIN:VEVENT");
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i].split("END:VEVENT")[0] || "";
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    let dtStart = "";
    let dtEnd = "";
    let summary = "";
    let uid = "";
    for (const line of lines) {
      const idx = line.indexOf(":");
      if (idx === -1) continue;
      const left = line.slice(0, idx);
      const value = line.slice(idx + 1);
      const name = left.split(";")[0].toUpperCase();
      if (name === "DTSTART") dtStart = parseIcalDate(value);
      if (name === "DTEND") dtEnd = parseIcalDate(value);
      if (name === "SUMMARY") summary = cleanText(value.replace(/\\,/g, ",").replace(/\\n/g, " "), 160);
      if (name === "UID") uid = cleanText(value, 120);
    }
    const checkoutIso = dtEnd || dtStart;
    if (!checkoutIso) continue;
    if (todayIso && checkoutIso < todayIso) continue;
    events.push({
      uid: uid || `${checkoutIso}-${events.length + 1}`,
      checkoutIso,
      summary: summary || "Reserved",
      startIso: dtStart || checkoutIso
    });
  }
  events.sort((a, b) => a.checkoutIso.localeCompare(b.checkoutIso) || a.summary.localeCompare(b.summary));
  return events.slice(0, 80);
}

export function projectIcalTimeline(record, account) {
  if (!record || !account) return null;
  if (account.role !== "manager" && account.role !== "admin") return null;
  return {
    url: record.url || "",
    fetchedAt: record.fetchedAt || "",
    fetchedAtAedt: record.fetchedAtAedt || "",
    checkouts: Array.isArray(record.checkouts) ? record.checkouts : []
  };
}
