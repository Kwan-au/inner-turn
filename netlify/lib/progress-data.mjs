import { createHash } from "node:crypto";
import { normalizeEmail } from "./progress-roster.mjs";
import {
  dataStore as resolveDataStore,
  legacyJobsStore as resolveLegacyJobsStore,
  photoStore as resolvePhotoStore
} from "./progress-stores.mjs";
import {
  evaluateCompletionGate,
  projectIssueForAccount,
  projectReferencePhotos,
  propertyKey
} from "./progress-zones.mjs";
import {
  applyStandingSopToTurn,
  classifyGuestReady,
  guestReadyLabel,
  loadSopRecord,
  projectManagerReview,
  projectSopForAccount,
  reviewBlobKey
} from "./progress-phase3.mjs";

function checklistBlobKey(turnId) {
  return "checklists/" + createHash("sha256").update("turn:" + turnId + ":cleaner").digest("hex");
}

export const CARD_RATES = Object.freeze({ 1: 149, 2: 189, 3: 229, 4: 279 });
export const SAME_DAY_EXTRAS = Object.freeze({ 1: 40, 2: 50, 3: 60, 4: 70 });

export const TURN_STATUSES = Object.freeze(["Scheduled", "Started", "Complete"]);
export const ACCEPTANCE_STATUSES = Object.freeze(["Offered", "Accepted", "Declined"]);
export const PAYOUT_STATUSES = Object.freeze(["Pending", "Scheduled", "Paid"]);
export const REQUEST_STATUSES = Object.freeze(["Logged", "Acknowledged", "Resolved"]);
export const WEEKDAYS = Object.freeze(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);

export const DYNAMIC_TURNS_KEY = "turns:dynamic";
export const REQUESTS_KEY = "requests:list";

export function dataStore() {
  return resolveDataStore();
}

export function photoStore() {
  return resolvePhotoStore();
}

export function legacyJobsStore() {
  return resolveLegacyJobsStore();
}

export function cleanText(raw, maxLen = 240) {
  return String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function formatAedt(dateOrIso = new Date()) {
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

export function melbourneTodayIso(nowDate = new Date()) {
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

export function csvEscapeCell(raw) {
  let s = raw === null || raw === undefined ? "" : String(raw);
  s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/^[=+\-@\t]/.test(s)) {
    s = "'" + s;
  }
  if (/[,"\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function buildPayoutsCsv(turns) {
  const header = [
    "Turn ID",
    "Date",
    "Property",
    "Cleaner",
    "Cleaner Email",
    "Status",
    "Acceptance",
    "Agreed Cleaner Pay (AUD)",
    "Payout Status",
    "Payout Reference",
    "Manager",
    "Published Client Rate (AUD)"
  ];
  const rows = [header.map(csvEscapeCell).join(",")];
  for (const t of turns || []) {
    const payVal = t.cleanerPay != null ? String(t.cleanerPay) : (t.cleanerPayLabel || "");
    const rateVal = t.clientRate != null ? String(t.clientRate) : (t.clientRateLabel || "");
    const mgrVal = [t.managerName, t.managerCompany ? "(" + t.managerCompany + ")" : "", t.managerEmail].filter(Boolean).join(" ");
    const cleanerVal = [t.cleanerName, t.cleanerCompany ? "(" + t.cleanerCompany + ")" : ""].filter(Boolean).join(" ") || "Unassigned";
    rows.push(
      [
        t.id || "",
        t.dateIso || t.date || "",
        t.property || "",
        cleanerVal,
        t.cleanerEmail || "",
        t.status || "Scheduled",
        t.acceptanceStatus || "Accepted",
        payVal,
        t.payoutStatus || "Pending",
        t.payoutRef || "",
        mgrVal,
        rateVal
      ].map(csvEscapeCell).join(",")
    );
  }
  return rows.join("\r\n") + "\r\n";
}

export function parseCocExpiryIso(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{4})/i);
  if (m) {
    const months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12" };
    const mm = months[m[2].toLowerCase().slice(0, 4)] || months[m[2].toLowerCase().slice(0, 3)];
    if (mm) return `${m[3]}-${mm}-${String(m[1]).padStart(2, "0")}`;
  }
  return "";
}

export function computeCocAlert(expiryRaw, nowDate = new Date()) {
  const iso = parseCocExpiryIso(expiryRaw);
  if (!iso) return { iso: "", daysLeft: null, severity: "unknown" };
  const todayIso = melbourneTodayIso(nowDate);
  const t0 = Date.parse(todayIso + "T00:00:00Z");
  const t1 = Date.parse(iso + "T00:00:00Z");
  if (Number.isNaN(t0) || Number.isNaN(t1)) return { iso: "", daysLeft: null, severity: "unknown" };
  const daysLeft = Math.round((t1 - t0) / 86400000);
  if (daysLeft < 0) return { iso, daysLeft, severity: "lapsed" };
  if (daysLeft <= 60) return { iso, daysLeft, severity: "expiring" };
  return { iso, daysLeft, severity: "ok" };
}

export const SEEDED_TURNS = Object.freeze([
  {
    id: "kttc-t1",
    domTurnId: "t1",
    source: "seeded",
    property: "Unit 6, 78 Oxford St, Collingwood",
    suburb: "Collingwood",
    beds: 2,
    baths: 1,
    date: "Fri 1 Jan 2027",
    dateIso: "2027-01-01",
    window: "Ready by 3:00pm",
    accessNotes: "Key provided · Access details due Sun 27 Dec",
    linenNotes: "Client supplies linen on site; return used linen with keys",
    managerEmail: "ryan@whelan.tc",
    managerName: "Ryan Whelan",
    managerCompany: "Keys to The Castle",
    cleanerEmail: "info@ecoquickclean.com.au",
    cleanerName: "Ricky",
    cleanerCompany: "Eco Quick Clean",
    clientRate: 189,
    clientRateLabel: "$189",
    cleanerPay: 140,
    cleanerPayLabel: "$140 + GST",
    payoutStatus: "Pending",
    payoutRef: "",
    status: "Scheduled",
    acceptanceStatus: "Accepted",
    dashboardPath: "/progress/kttc-jan-2027.html",
    cleanerSheetPath: "/progress/kttc-fri-1jan-ricky.html"
  },
  {
    id: "kttc-t2",
    domTurnId: "t2",
    source: "seeded",
    property: "Unit 104, 23 Palmerston St, Carlton",
    suburb: "Carlton",
    beds: 2,
    baths: 2,
    date: "Fri 1 Jan 2027",
    dateIso: "2027-01-01",
    window: "Ready by 3:00pm",
    accessNotes: "Key provided · Access details due Sun 27 Dec",
    linenNotes: "Client supplies linen on site; return used linen with keys",
    managerEmail: "ryan@whelan.tc",
    managerName: "Ryan Whelan",
    managerCompany: "Keys to The Castle",
    cleanerEmail: "info@ecoquickclean.com.au",
    cleanerName: "Ricky",
    cleanerCompany: "Eco Quick Clean",
    clientRate: 189,
    clientRateLabel: "$189",
    cleanerPay: 155,
    cleanerPayLabel: "$155 + GST",
    payoutStatus: "Pending",
    payoutRef: "",
    status: "Scheduled",
    acceptanceStatus: "Accepted",
    dashboardPath: "/progress/kttc-jan-2027.html",
    cleanerSheetPath: "/progress/kttc-fri-1jan-ricky.html"
  },
  {
    id: "kttc-t3",
    domTurnId: "t3",
    source: "seeded",
    property: "15 Powell St, South Yarra",
    suburb: "South Yarra",
    beds: 2,
    baths: 1,
    date: "Fri 1 Jan 2027",
    dateIso: "2027-01-01",
    window: "Any time",
    accessNotes: "Door code · Access details due Sun 27 Dec",
    linenNotes: "Client supplies linen on site; return used linen with keys",
    managerEmail: "ryan@whelan.tc",
    managerName: "Ryan Whelan",
    managerCompany: "Keys to The Castle",
    cleanerEmail: "info@ecoquickclean.com.au",
    cleanerName: "Ricky",
    cleanerCompany: "Eco Quick Clean",
    clientRate: 189,
    clientRateLabel: "$189",
    cleanerPay: 140,
    cleanerPayLabel: "$140 + GST",
    payoutStatus: "Pending",
    payoutRef: "",
    status: "Scheduled",
    acceptanceStatus: "Accepted",
    dashboardPath: "/progress/kttc-jan-2027.html",
    cleanerSheetPath: "/progress/kttc-fri-1jan-ricky.html"
  },
  {
    id: "kttc-t4",
    domTurnId: "t4",
    source: "seeded",
    property: "107/35 Simmons St, South Yarra",
    suburb: "South Yarra",
    beds: 1,
    baths: 1,
    date: "Sat 2 Jan 2027",
    dateIso: "2027-01-02",
    window: "10:00am to 3:00pm (Priority first)",
    accessNotes: "Key provided · Access details due Sun 27 Dec",
    linenNotes: "Client supplies linen on site; return used linen with keys",
    managerEmail: "ryan@whelan.tc",
    managerName: "Ryan Whelan",
    managerCompany: "Keys to The Castle",
    cleanerEmail: "hello@sparklingcleaningservices.com.au",
    cleanerName: "Corey Le & Anna",
    cleanerCompany: "Sparkling Cleaning Services",
    clientRate: 149,
    clientRateLabel: "$149",
    cleanerPay: null,
    cleanerPayLabel: "Included in $450 + GST day total ($495 incl. GST)",
    payoutStatus: "Pending",
    payoutRef: "",
    status: "Scheduled",
    acceptanceStatus: "Accepted",
    dashboardPath: "/progress/kttc-jan-2027.html",
    cleanerSheetPath: "/progress/kttc-sat-2jan-corey.html"
  },
  {
    id: "kttc-t5",
    domTurnId: "t5",
    source: "seeded",
    property: "2705/28 Kavanagh St, Southbank",
    suburb: "Southbank",
    beds: 3,
    baths: 2,
    date: "Sat 2 Jan 2027",
    dateIso: "2027-01-02",
    window: "Any time",
    accessNotes: "Key provided · Access details due Sun 27 Dec",
    linenNotes: "Client supplies linen on site; return used linen with keys",
    managerEmail: "ryan@whelan.tc",
    managerName: "Ryan Whelan",
    managerCompany: "Keys to The Castle",
    cleanerEmail: "hello@sparklingcleaningservices.com.au",
    cleanerName: "Corey Le & Anna",
    cleanerCompany: "Sparkling Cleaning Services",
    clientRate: 229,
    clientRateLabel: "$229",
    cleanerPay: null,
    cleanerPayLabel: "Included in $450 + GST day total ($495 incl. GST)",
    payoutStatus: "Pending",
    payoutRef: "",
    status: "Scheduled",
    acceptanceStatus: "Accepted",
    dashboardPath: "/progress/kttc-jan-2027.html",
    cleanerSheetPath: "/progress/kttc-sat-2jan-corey.html"
  },
  {
    id: "kttc-t6",
    domTurnId: "t6",
    source: "seeded",
    property: "27 Myrtle St, South Yarra",
    suburb: "South Yarra",
    beds: 2,
    baths: 1,
    date: "Sat 2 Jan 2027",
    dateIso: "2027-01-02",
    window: "Any time",
    accessNotes: "Door code · Access details due Sun 27 Dec",
    linenNotes: "Client supplies linen on site; return used linen with keys",
    managerEmail: "ryan@whelan.tc",
    managerName: "Ryan Whelan",
    managerCompany: "Keys to The Castle",
    cleanerEmail: "hello@sparklingcleaningservices.com.au",
    cleanerName: "Corey Le & Anna",
    cleanerCompany: "Sparkling Cleaning Services",
    clientRate: 189,
    clientRateLabel: "$189",
    cleanerPay: null,
    cleanerPayLabel: "Included in $450 + GST day total ($495 incl. GST)",
    payoutStatus: "Pending",
    payoutRef: "",
    status: "Scheduled",
    acceptanceStatus: "Accepted",
    dashboardPath: "/progress/kttc-jan-2027.html",
    cleanerSheetPath: "/progress/kttc-sat-2jan-corey.html"
  }
]);

export function sanitizeDynamicTurn(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = cleanText(raw.id, 60).replace(/[^a-zA-Z0-9_-]/g, "");
  const property = cleanText(raw.property, 200);
  const suburb = cleanText(raw.suburb, 100);
  const managerEmail = normalizeEmail(raw.managerEmail);
  const cleanerEmail = normalizeEmail(raw.cleanerEmail);
  if (!id || !property || !managerEmail) return null;

  const bedsNum = Number(raw.beds);
  const beds = Number.isFinite(bedsNum) && bedsNum >= 1 && bedsNum <= 10 ? Math.round(bedsNum) : 2;
  const bathsNum = Number(raw.baths);
  const baths = Number.isFinite(bathsNum) && bathsNum >= 1 && bathsNum <= 10 ? Math.round(bathsNum) : 1;

  const rawClientRate = raw.clientRate !== undefined && raw.clientRate !== "" && raw.clientRate !== null
    ? Number(raw.clientRate)
    : (CARD_RATES[beds] || null);
  const clientRate = Number.isFinite(rawClientRate) && rawClientRate >= 0 ? Math.round(rawClientRate) : null;
  const clientRateLabel = cleanText(raw.clientRateLabel, 60) || (clientRate != null ? `$${clientRate}` : "Quote on file");

  const rawCleanerPay = raw.cleanerPay !== undefined && raw.cleanerPay !== "" && raw.cleanerPay !== null
    ? Number(raw.cleanerPay)
    : null;
  const cleanerPay = Number.isFinite(rawCleanerPay) && rawCleanerPay >= 0 ? Math.round(rawCleanerPay) : null;
  const cleanerPayLabel = cleanText(raw.cleanerPayLabel, 100) || (cleanerPay != null ? `$${cleanerPay}` : "As agreed");

  const status = TURN_STATUSES.includes(raw.status) ? raw.status : "Scheduled";
  const acceptanceStatus = ACCEPTANCE_STATUSES.includes(raw.acceptanceStatus)
    ? raw.acceptanceStatus
    : "Offered";
  const payoutStatus = PAYOUT_STATUSES.includes(raw.payoutStatus) ? raw.payoutStatus : "Pending";
  const dateIso = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.dateIso || "")) ? String(raw.dateIso) : "";
  const date = cleanText(raw.date, 60) || dateIso || "Date TBC";

  return {
    id,
    domTurnId: id,
    source: "dynamic",
    property,
    suburb,
    beds,
    baths,
    date,
    dateIso,
    window: cleanText(raw.window, 120) || "Any time",
    accessNotes: cleanText(raw.accessNotes, 300),
    linenNotes: cleanText(raw.linenNotes, 300),
    managerEmail,
    managerName: cleanText(raw.managerName, 120),
    managerCompany: cleanText(raw.managerCompany, 140),
    cleanerEmail,
    cleanerName: cleanText(raw.cleanerName, 120),
    cleanerCompany: cleanText(raw.cleanerCompany, 140),
    clientRate,
    clientRateLabel,
    cleanerPay,
    cleanerPayLabel,
    payoutStatus,
    payoutRef: cleanText(raw.payoutRef, 120),
    status,
    acceptanceStatus,
    dashboardPath: "/progress/view.html",
    cleanerSheetPath: "/progress/view.html",
    createdAt: cleanText(raw.createdAt, 40),
    createdBy: normalizeEmail(raw.createdBy)
  };
}

export async function loadDynamicTurns(store) {
  try {
    const raw = await store.get(DYNAMIC_TURNS_KEY, { type: "json" });
    const arr = Array.isArray(raw?.turns) ? raw.turns : Array.isArray(raw) ? raw : [];
    const seen = new Map();
    for (const item of arr) {
      const clean = sanitizeDynamicTurn(item);
      if (clean) seen.set(clean.id, clean);
    }
    return Array.from(seen.values());
  } catch (err) {
    console.error("progress-data: loadDynamicTurns error", err?.message);
    return [];
  }
}

export async function saveDynamicTurns(store, turns) {
  const clean = [];
  const seen = new Set();
  for (const t of turns || []) {
    const s = sanitizeDynamicTurn(t);
    if (s && !seen.has(s.id)) {
      seen.add(s.id);
      clean.push(s);
    }
  }
  await store.setJSON(DYNAMIC_TURNS_KEY, {
    version: 1,
    updatedAt: new Date().toISOString(),
    turns: clean
  });
  return clean;
}

// Read-only bridge from existing /dash & /app jobs stored in Netlify Blobs ("inner-turn-jobs")
export async function loadLegacyDashJobs() {
  try {
    const store = legacyJobsStore();
    const listed = await store.list({ prefix: "job:" });
    const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
    if (!blobs.length) return [];

    const jobs = (
      await Promise.all(blobs.slice(0, 60).map((b) => store.get(b.key, { type: "json" }).catch(() => null)))
    ).filter(Boolean);

    return jobs.map((job) => {
      const code = cleanText(job.code, 20).toUpperCase();
      const beds = Number(job.beds) || 2;
      const legacyStatus = String(job.status || "").toUpperCase();
      const status = legacyStatus === "DONE" ? "Complete" : "Scheduled";
      const payoutRaw = String(job.payment?.payout || "").toLowerCase();
      const payoutStatus = payoutRaw === "paid" ? "Paid" : "Pending";
      const winDate = cleanText(job.window?.date || "", 40);
      const winFrom = cleanText(job.window?.from || "", 20);
      const winTo = cleanText(job.window?.to || "", 20);
      const windowStr = winFrom && winTo ? `${winFrom} to ${winTo}` : (winFrom || winTo || "See /app job thread");
      const price = job.payment?.price != null ? Number(job.payment.price) : (CARD_RATES[beds] || null);

      return {
        id: "legacy-" + code.toLowerCase(),
        domTurnId: "legacy-" + code.toLowerCase(),
        source: "dash-app",
        legacyCode: code,
        legacyStatus,
        legacyPackCount: Array.isArray(job.packs) ? job.packs.length : 0,
        property: [cleanText(job.street, 120), cleanText(job.suburb, 80)].filter(Boolean).join(", ") || `Job ${code}`,
        suburb: cleanText(job.suburb, 80),
        beds,
        baths: 1,
        date: winDate || "See /app thread",
        dateIso: /^\d{4}-\d{2}-\d{2}$/.test(winDate) ? winDate : "",
        window: windowStr,
        accessNotes: cleanText(job.accessType, 120) || "See /app job thread",
        linenNotes: "",
        managerEmail: normalizeEmail(job.manager?.email),
        managerName: cleanText(job.manager?.name, 120),
        managerCompany: cleanText(job.manager?.company || job.manager?.name, 140),
        cleanerEmail: normalizeEmail(job.cleaner?.email),
        cleanerName: cleanText(job.cleaner?.name, 120),
        cleanerCompany: cleanText(job.cleaner?.company || job.cleaner?.name, 140),
        clientRate: Number.isFinite(price) ? price : null,
        clientRateLabel: Number.isFinite(price) ? `$${price}` : "Quote on file",
        cleanerPay: null,
        cleanerPayLabel: "Per /app agreement",
        payoutStatus,
        payoutRef: "",
        status,
        acceptanceStatus: "Accepted",
        dashboardPath: "/progress/view.html",
        cleanerSheetPath: "/progress/view.html"
      };
    });
  } catch (err) {
    console.error("progress-data: loadLegacyDashJobs bridge skipped", err?.message);
    return [];
  }
}

export function applyTurnOverride(turn, overrideRec) {
  if (!overrideRec || typeof overrideRec !== "object") return turn;
  const merged = { ...turn };
  const textFields = [
    ["property", 200],
    ["suburb", 100],
    ["date", 60],
    ["window", 120],
    ["accessNotes", 300],
    ["linenNotes", 300],
    ["managerName", 120],
    ["managerCompany", 140],
    ["cleanerName", 120],
    ["cleanerCompany", 140],
    ["clientRateLabel", 60],
    ["cleanerPayLabel", 100]
  ];
  for (const [k, maxLen] of textFields) {
    if (typeof overrideRec[k] === "string" && overrideRec[k] !== "") {
      merged[k] = cleanText(overrideRec[k], maxLen);
    } else if (overrideRec[k] === "" && (k === "accessNotes" || k === "linenNotes" || k === "suburb")) {
      merged[k] = "";
    }
  }
  if (typeof overrideRec.dateIso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(overrideRec.dateIso)) {
    merged.dateIso = overrideRec.dateIso;
  }
  if (overrideRec.beds !== undefined && overrideRec.beds !== null && overrideRec.beds !== "") {
    const b = Number(overrideRec.beds);
    if (Number.isFinite(b) && b >= 1 && b <= 10) merged.beds = Math.round(b);
  }
  if (overrideRec.baths !== undefined && overrideRec.baths !== null && overrideRec.baths !== "") {
    const ba = Number(overrideRec.baths);
    if (Number.isFinite(ba) && ba >= 1 && ba <= 10) merged.baths = Math.round(ba);
  }
  if (typeof overrideRec.managerEmail === "string" && overrideRec.managerEmail) {
    merged.managerEmail = normalizeEmail(overrideRec.managerEmail);
  }
  if (typeof overrideRec.cleanerEmail === "string") {
    merged.cleanerEmail = normalizeEmail(overrideRec.cleanerEmail);
  }
  if (overrideRec.clientRate !== undefined && overrideRec.clientRate !== null && overrideRec.clientRate !== "") {
    const cr = Number(overrideRec.clientRate);
    if (Number.isFinite(cr) && cr >= 0) {
      merged.clientRate = Math.round(cr);
      if (!overrideRec.clientRateLabel) merged.clientRateLabel = `$${merged.clientRate}`;
    }
  }
  if (overrideRec.cleanerPay !== undefined && overrideRec.cleanerPay !== null && overrideRec.cleanerPay !== "") {
    const cp = Number(overrideRec.cleanerPay);
    if (Number.isFinite(cp) && cp >= 0) {
      merged.cleanerPay = Math.round(cp);
      if (!overrideRec.cleanerPayLabel) merged.cleanerPayLabel = `$${merged.cleanerPay}`;
    }
  }
  if (overrideRec.acceptanceStatus && ACCEPTANCE_STATUSES.includes(overrideRec.acceptanceStatus)) {
    merged.acceptanceStatus = overrideRec.acceptanceStatus;
  }
  return merged;
}

export async function loadAllEnrichedTurns(store, { includeLegacy = true } = {}) {
  const [dynamicTurns, legacyTurns] = await Promise.all([
    loadDynamicTurns(store),
    includeLegacy ? loadLegacyDashJobs() : Promise.resolve([])
  ]);

  const baseTurns = [
    ...SEEDED_TURNS.map((t) => ({ ...t })),
    ...dynamicTurns,
    ...legacyTurns
  ];

  const enriched = await Promise.all(
    baseTurns.map(async (turn) => {
      const [overrideRec, statusRec, acceptanceRec, payoutRec, photosRec] = await Promise.all([
        turn.source !== "dynamic"
          ? store.get("turn-override:" + turn.id, { type: "json" }).catch(() => null)
          : Promise.resolve(null),
        store.get("turn-status:" + turn.id, { type: "json" }).catch(() => null),
        store.get("turn-acceptance:" + turn.id, { type: "json" }).catch(() => null),
        store.get("turn-payout:" + turn.id, { type: "json" }).catch(() => null),
        store.get("photos:" + turn.id, { type: "json" }).catch(() => null)
      ]);

      const merged = applyTurnOverride({ ...turn }, overrideRec);

      if (statusRec && TURN_STATUSES.includes(statusRec.status)) {
        merged.status = statusRec.status;
        merged.statusNote = cleanText(statusRec.note, 300);
        merged.statusUpdatedAt = cleanText(statusRec.updatedAt, 40);
        merged.statusUpdatedAtAedt = cleanText(statusRec.updatedAtAedt, 60) || (statusRec.updatedAt ? formatAedt(statusRec.updatedAt) : "");
        merged.statusUpdatedBy = cleanText(statusRec.updatedBy, 120);
      } else {
        merged.statusNote = merged.statusNote || "";
        merged.statusUpdatedAt = merged.statusUpdatedAt || "";
        merged.statusUpdatedAtAedt = merged.statusUpdatedAtAedt || "";
        merged.statusUpdatedBy = merged.statusUpdatedBy || "";
      }

      if (acceptanceRec && ACCEPTANCE_STATUSES.includes(acceptanceRec.acceptanceStatus)) {
        merged.acceptanceStatus = acceptanceRec.acceptanceStatus;
        merged.acceptanceNote = cleanText(acceptanceRec.note, 300);
        merged.acceptanceUpdatedAt = cleanText(acceptanceRec.updatedAt, 40);
        merged.acceptanceUpdatedAtAedt = cleanText(acceptanceRec.updatedAtAedt, 60) || (acceptanceRec.updatedAt ? formatAedt(acceptanceRec.updatedAt) : "");
        merged.acceptanceUpdatedBy = cleanText(acceptanceRec.updatedBy, 120);
      } else {
        merged.acceptanceStatus = ACCEPTANCE_STATUSES.includes(merged.acceptanceStatus) ? merged.acceptanceStatus : "Accepted";
        merged.acceptanceNote = merged.acceptanceNote || "";
        merged.acceptanceUpdatedAt = merged.acceptanceUpdatedAt || "";
        merged.acceptanceUpdatedAtAedt = merged.acceptanceUpdatedAtAedt || "";
        merged.acceptanceUpdatedBy = merged.acceptanceUpdatedBy || "";
      }

      if (payoutRec && PAYOUT_STATUSES.includes(payoutRec.payoutStatus)) {
        merged.payoutStatus = payoutRec.payoutStatus;
        merged.payoutRef = cleanText(payoutRec.payoutRef, 120);
        merged.payoutUpdatedAt = cleanText(payoutRec.updatedAt, 40);
        merged.payoutUpdatedAtAedt = cleanText(payoutRec.updatedAtAedt, 60) || (payoutRec.updatedAt ? formatAedt(payoutRec.updatedAt) : "");
      } else {
        merged.payoutUpdatedAt = merged.payoutUpdatedAt || "";
        merged.payoutUpdatedAtAedt = merged.payoutUpdatedAtAedt || "";
      }

      const rawPhotos = Array.isArray(photosRec?.photos) ? photosRec.photos : [];
      merged.photos = rawPhotos.map((p) => ({
        id: cleanText(p.id, 80),
        turnId: turn.id,
        caption: cleanText(p.caption, 160),
        zone: cleanText(p.zone, 40),
        contentType: cleanText(p.contentType, 40),
        uploadedAt: cleanText(p.uploadedAt, 40),
        uploadedAtAedt: cleanText(p.uploadedAtAedt, 60) || (p.uploadedAt ? formatAedt(p.uploadedAt) : ""),
        uploadedByName: cleanText(p.uploadedByName, 120),
        uploadedByRole: cleanText(p.uploadedByRole, 20),
        url: `/api/progress/photo?id=${encodeURIComponent(p.id)}`
      }));

      const issuesRec = await store.get("issues:" + turn.id, { type: "json" }).catch(() => null);
      merged.issues = Array.isArray(issuesRec?.issues) ? issuesRec.issues : [];

      const propKey = propertyKey(merged.property);
      const refRec = propKey
        ? await store.get("ref-photos:" + propKey, { type: "json" }).catch(() => null)
        : null;
      merged.referencePhotos = projectReferencePhotos(refRec);
      merged.propertyKey = propKey;

      const checklistRec = await store.get(checklistBlobKey(turn.id), { type: "json" }).catch(() => null);
      merged.checklistItems = checklistRec && typeof checklistRec.items === "object" && checklistRec.items
        ? checklistRec.items
        : {};
      merged.completionGate = evaluateCompletionGate(merged, merged.checklistItems);

      const reviewRec = await store.get(reviewBlobKey(turn.id), { type: "json" }).catch(() => null);
      merged.managerReview = reviewRec && typeof reviewRec === "object" ? reviewRec : null;

      const sopRec = await loadSopRecord(merged.managerEmail, merged.property);
      if (sopRec) applyStandingSopToTurn(merged, sopRec);
      else merged.standingSop = null;

      merged.guestReadyStatus = classifyGuestReady(merged);
      merged.guestReadyLabel = guestReadyLabel(merged.guestReadyStatus);

      return merged;
    })
  );

  return enriched;
}

export function canAccountAccessTurn(account, turn) {
  if (!account || !turn) return false;
  if (account.role === "admin") return true;
  if (account.role === "manager") {
    return Boolean(turn.managerEmail) && normalizeEmail(turn.managerEmail) === normalizeEmail(account.email);
  }
  if (account.role === "cleaner") {
    return Boolean(turn.cleanerEmail) && normalizeEmail(turn.cleanerEmail) === normalizeEmail(account.email);
  }
  return false;
}

export function isTurnPast(turn, nowDate = new Date()) {
  if (!turn) return false;
  if (turn.status === "Complete") return true;
  if (turn.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(turn.dateIso)) {
    const endOfDayMelb = Date.parse(turn.dateIso + "T23:59:59+11:00");
    if (!Number.isNaN(endOfDayMelb) && endOfDayMelb < nowDate.getTime()) return true;
  }
  return false;
}

// STRICT ROLE & RATE SEPARATION PROJECTION:
// - Manager NEVER receives cleanerPay, cleanerPayLabel, payoutStatus, payoutRef, payoutUpdatedAt, cleanerEmail,
//   acceptanceStatus, acceptanceNote, acceptanceUpdatedAt, statusNote, statusUpdatedBy
// - Cleaner NEVER receives clientRate, clientRateLabel, managerEmail
// - Admin receives full record
export function projectTurnForAccount(turn, account) {
  if (!canAccountAccessTurn(account, turn)) return null;

  const base = {
    id: turn.id,
    domTurnId: turn.domTurnId || turn.id,
    source: turn.source || "seeded",
    legacyCode: turn.legacyCode || "",
    legacyPackCount: Number(turn.legacyPackCount || 0),
    property: turn.property,
    suburb: turn.suburb || "",
    beds: turn.beds,
    baths: turn.baths,
    date: turn.date,
    dateIso: turn.dateIso || "",
    window: turn.window,
    accessNotes: turn.accessNotes || "",
    linenNotes: turn.linenNotes || "",
    status: turn.status || "Scheduled",
    statusUpdatedAt: turn.statusUpdatedAt || "",
    statusUpdatedAtAedt: turn.statusUpdatedAtAedt || "",
    photos: Array.isArray(turn.photos) ? turn.photos.map((p) => ({
      id: p.id,
      turnId: p.turnId,
      caption: p.caption || "",
      zone: p.zone || "",
      contentType: p.contentType || "",
      uploadedAt: p.uploadedAt || "",
      uploadedAtAedt: p.uploadedAtAedt || "",
      uploadedByName: p.uploadedByName || "",
      uploadedByRole: p.uploadedByRole || "",
      url: p.url
    })) : [],
    photoCount: (Array.isArray(turn.photos) ? turn.photos.length : 0) + Number(turn.legacyPackCount || 0),
    issues: (Array.isArray(turn.issues) ? turn.issues : [])
      .map((issue) => projectIssueForAccount(issue, account))
      .filter(Boolean),
    referencePhotos: turn.referencePhotos || {},
    propertyKey: turn.propertyKey || "",
    standingSop: projectSopForAccount(turn.standingSop, account, turn.referencePhotos),
    isPast: isTurnPast(turn)
  };

  if (account.role === "manager") {
    return {
      ...base,
      managerName: turn.managerName || "",
      managerCompany: turn.managerCompany || "",
      cleanerName: turn.cleanerName || "",
      cleanerCompany: turn.cleanerCompany || "",
      clientRate: turn.clientRate ?? null,
      clientRateLabel: turn.clientRateLabel || (turn.clientRate != null ? `$${turn.clientRate}` : "Quote on file"),
      guestReadyStatus: turn.guestReadyStatus || classifyGuestReady(turn),
      guestReadyLabel: turn.guestReadyLabel || guestReadyLabel(turn.guestReadyStatus || classifyGuestReady(turn)),
      managerReview: projectManagerReview(turn.managerReview, account),
      dashboardPath: turn.dashboardPath || "/progress/view.html"
    };
  }

  if (account.role === "cleaner") {
    return {
      ...base,
      statusNote: turn.statusNote || "",
      statusUpdatedBy: turn.statusUpdatedBy || "",
      cleanerName: turn.cleanerName || "",
      cleanerCompany: turn.cleanerCompany || "",
      cleanerPay: turn.cleanerPay ?? null,
      cleanerPayLabel: turn.cleanerPayLabel || (turn.cleanerPay != null ? `$${turn.cleanerPay}` : "As agreed"),
      payoutStatus: turn.payoutStatus || "Pending",
      payoutRef: turn.payoutRef || "",
      payoutUpdatedAt: turn.payoutUpdatedAt || "",
      payoutUpdatedAtAedt: turn.payoutUpdatedAtAedt || "",
      acceptanceStatus: turn.acceptanceStatus || "Accepted",
      acceptanceNote: turn.acceptanceNote || "",
      acceptanceUpdatedAt: turn.acceptanceUpdatedAt || "",
      acceptanceUpdatedAtAedt: turn.acceptanceUpdatedAtAedt || "",
      completionGate: turn.completionGate || evaluateCompletionGate(turn, turn.checklistItems || {}),
      cleanerSheetPath: turn.cleanerSheetPath || "/progress/view.html"
    };
  }

  // Admin full view
  return {
    ...base,
    statusNote: turn.statusNote || "",
    statusUpdatedBy: turn.statusUpdatedBy || "",
    managerEmail: turn.managerEmail || "",
    managerName: turn.managerName || "",
    managerCompany: turn.managerCompany || "",
    cleanerEmail: turn.cleanerEmail || "",
    cleanerName: turn.cleanerName || "",
    cleanerCompany: turn.cleanerCompany || "",
    clientRate: turn.clientRate ?? null,
    clientRateLabel: turn.clientRateLabel || (turn.clientRate != null ? `$${turn.clientRate}` : "Quote on file"),
    cleanerPay: turn.cleanerPay ?? null,
    cleanerPayLabel: turn.cleanerPayLabel || (turn.cleanerPay != null ? `$${turn.cleanerPay}` : "As agreed"),
    payoutStatus: turn.payoutStatus || "Pending",
    payoutRef: turn.payoutRef || "",
    payoutUpdatedAt: turn.payoutUpdatedAt || "",
    payoutUpdatedAtAedt: turn.payoutUpdatedAtAedt || "",
    acceptanceStatus: turn.acceptanceStatus || "Accepted",
    acceptanceNote: turn.acceptanceNote || "",
    acceptanceUpdatedAt: turn.acceptanceUpdatedAt || "",
    acceptanceUpdatedAtAedt: turn.acceptanceUpdatedAtAedt || "",
    completionGate: turn.completionGate || evaluateCompletionGate(turn, turn.checklistItems || {}),
    guestReadyStatus: turn.guestReadyStatus || classifyGuestReady(turn),
    guestReadyLabel: turn.guestReadyLabel || guestReadyLabel(turn.guestReadyStatus || classifyGuestReady(turn)),
    managerReview: projectManagerReview(turn.managerReview, account),
    dashboardPath: turn.dashboardPath || "/progress/view.html",
    cleanerSheetPath: turn.cleanerSheetPath || "/progress/view.html"
  };
}
