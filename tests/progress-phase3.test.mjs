import { afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COOKIE_NAME,
  hashPassword,
  userBlobKey
} from "../netlify/lib/progress-auth.mjs";
import { getAccount } from "../netlify/lib/progress-roster.mjs";
import {
  clearProgressStoreOverrides,
  setProgressStoreOverrides
} from "../netlify/lib/progress-stores.mjs";
import {
  assertSafeIcalUrl,
  classifyGuestReady,
  clearPhase3NetworkOverrides,
  isBlockedIp,
  parseIcalCheckouts,
  setPhase3NetworkOverrides
} from "../netlify/lib/progress-phase3.mjs";
import { createMemoryStore } from "./memory-store.mjs";

import loginHandler from "../netlify/functions/progress-auth-login.mjs";
import turnsHandler from "../netlify/functions/progress-turns.mjs";
import turnReportHandler from "../netlify/functions/progress-turn-report.mjs";
import propertiesHandler from "../netlify/functions/progress-properties.mjs";
import icalHandler from "../netlify/functions/progress-ical.mjs";
import issuesHandler from "../netlify/functions/progress-issues.mjs";

const SECRET = "test-progress-auth-secret-value-32chars";
const ORIGIN = "https://www.innerturn.com.au";
const PASSWORD = "correct-horse-battery";

const MANAGER = getAccount("ryan@whelan.tc");
const CLEANER = getAccount("info@ecoquickclean.com.au");
const OTHER_CLEANER = getAccount("hello@sparklingcleaningservices.com.au");
const ADMIN = getAccount("desk@innerturn.com.au");

const REPORT_FORBIDDEN = [
  "cleanerPay",
  "cleanerPayLabel",
  "payoutStatus",
  "payoutRef",
  "cleanerEmail",
  "acceptanceNote",
  "statusNote",
  "managerEmail"
];

let passwordRecord;

function cookieHeader(token) {
  return `${COOKIE_NAME}=${token}`;
}

function makeRequest(urlPath, { method = "GET", token = "", body, headers = {} } = {}) {
  const init = {
    method,
    headers: {
      Accept: "application/json",
      Origin: ORIGIN,
      "Sec-Fetch-Site": "same-origin",
      ...headers
    }
  };
  if (token) init.headers.Cookie = cookieHeader(token);
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(ORIGIN + urlPath, init);
}

async function readJson(res) {
  const data = await res.json();
  return { res, data };
}

function assertNoKeys(obj, keys, label) {
  for (const key of keys) {
    assert.equal(Object.prototype.hasOwnProperty.call(obj, key), false, `${label} leaked ${key}`);
  }
}

const SAMPLE_ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:stay-1",
  "DTSTART:20270101",
  "DTEND:20270103",
  "SUMMARY:Guest checkout Collingwood",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:stay-old",
  "DTSTART:20200101",
  "DTEND:20200102",
  "SUMMARY:Past stay",
  "END:VEVENT",
  "END:VCALENDAR"
].join("\r\n");

describe("progress portal phase 3", () => {
  let authMem;
  let dataMem;
  let photoMem;
  let issueMem;
  let propertiesMem;
  let legacyMem;

  before(async () => {
    process.env.PROGRESS_AUTH_SECRET = SECRET;
    passwordRecord = await hashPassword(PASSWORD);
  });

  afterEach(() => {
    clearProgressStoreOverrides();
    clearPhase3NetworkOverrides();
  });

  async function bootStores() {
    authMem = createMemoryStore();
    dataMem = createMemoryStore();
    photoMem = createMemoryStore();
    issueMem = createMemoryStore();
    propertiesMem = createMemoryStore();
    legacyMem = createMemoryStore();
    setProgressStoreOverrides({
      auth: authMem,
      data: dataMem,
      photos: photoMem,
      issues: issueMem,
      properties: propertiesMem,
      legacy: legacyMem
    });
    for (const account of [MANAGER, CLEANER, OTHER_CLEANER, ADMIN]) {
      await authMem.setJSON(userBlobKey(account.email), {
        email: account.email,
        ...passwordRecord,
        updatedAt: new Date().toISOString()
      });
    }
  }

  async function login(email) {
    const { res, data } = await readJson(await loginHandler(makeRequest("/api/progress-auth/login", {
      method: "POST",
      body: { email, password: PASSWORD }
    }), { ip: "127.0.0.1" }));
    assert.equal(res.status, 200, data.error || "login failed");
    return (res.headers.get("Set-Cookie") || "").split(";")[0].slice(COOKIE_NAME.length + 1);
  }

  it("classifies guest-ready states from completion, approval, and issues", () => {
    assert.equal(classifyGuestReady({ status: "Scheduled", issues: [] }), "scheduled");
    assert.equal(classifyGuestReady({ status: "Started", issues: [] }), "in-progress");
    assert.equal(classifyGuestReady({ status: "Complete", issues: [] }), "action-needed");
    assert.equal(classifyGuestReady({ status: "Complete", issues: [], managerReview: { status: "approved" } }), "guest-ready");
    assert.equal(classifyGuestReady({ status: "Complete", issues: [{ id: "1" }], managerReview: { status: "approved" } }), "action-needed");
  });

  it("lets a manager approve or flag only their own turn report without leaking cleaner pay", async () => {
    await bootStores();
    const managerToken = await login(MANAGER.email);
    const cleanerToken = await login(CLEANER.email);

    const cleanerReport = await turnReportHandler(makeRequest("/api/progress/turn-report?turnId=kttc-t1", {
      token: cleanerToken
    }));
    assert.equal(cleanerReport.status, 403);

    const stolen = await turnReportHandler(makeRequest("/api/progress/turn-report?turnId=kttc-t1", {
      token: await login(OTHER_CLEANER.email)
    }));
    assert.equal(stolen.status, 403);

    const loaded = await readJson(await turnReportHandler(makeRequest("/api/progress/turn-report?turnId=kttc-t1", {
      token: managerToken
    })));
    assert.equal(loaded.res.status, 200, loaded.data.error || "report load failed");
    const report = loaded.data.report;
    assert.equal(report.property, "Unit 6, 78 Oxford St, Collingwood");
    assert.equal(report.clientRate, 189);
    assert.equal(report.clientRateLabel, "$189");
    assertNoKeys(report, REPORT_FORBIDDEN, "manager turn report");
    const blob = JSON.stringify(loaded.data);
    assert.equal(blob.includes("cleanerPay"), false);
    assert.equal(blob.includes("$140"), false);
    assert.equal(blob.includes("info@ecoquickclean.com.au"), false);

    const approved = await readJson(await turnReportHandler(makeRequest("/api/progress/turn-report", {
      method: "POST",
      token: managerToken,
      body: { turnId: "kttc-t1", action: "approve" }
    }), { ip: "127.0.0.1" }));
    assert.equal(approved.res.status, 200, approved.data.error || "approve failed");
    assert.equal(approved.data.report.managerReview.status, "approved");
    assertNoKeys(approved.data.report, REPORT_FORBIDDEN, "approved report");

    const flagged = await readJson(await turnReportHandler(makeRequest("/api/progress/turn-report", {
      method: "POST",
      token: managerToken,
      body: { turnId: "kttc-t2", action: "flag", note: "Hair in bathroom drain" }
    }), { ip: "127.0.0.1" }));
    assert.equal(flagged.res.status, 200, flagged.data.error || "flag failed");
    assert.equal(flagged.data.report.managerReview.status, "flagged");
    assert.equal(flagged.data.report.guestReadyStatus, "action-needed");

    const adminToken = await login(ADMIN.email);
    const adminReport = await readJson(await turnReportHandler(makeRequest("/api/progress/turn-report?turnId=kttc-t2", {
      token: adminToken
    })));
    assert.equal(adminReport.res.status, 200);
    assert.equal(adminReport.data.report.managerReview.status, "flagged");
    assert.equal(adminReport.data.report.managerReview.updatedByEmail, MANAGER.email);
  });

  it("scopes standing SOPs to the owning manager and shows them to the assigned cleaner without client rates", async () => {
    await bootStores();
    const managerToken = await login(MANAGER.email);
    const cleanerToken = await login(CLEANER.email);
    const otherToken = await login(OTHER_CLEANER.email);

    const saved = await readJson(await propertiesHandler(makeRequest("/api/progress/properties", {
      method: "PUT",
      token: managerToken,
      body: {
        property: "Unit 6, 78 Oxford St, Collingwood",
        accessInstructions: "Lockbox on the left fence, code with desk",
        parkingLiftNotes: "Visitor park behind building, lift to level 1",
        ownersCorpRules: "Quiet hours after 10pm",
        linenSetup: "King bed + 2 bath sheets"
      }
    }), { ip: "127.0.0.1" }));
    assert.equal(saved.res.status, 200, saved.data.error || "sop save failed");
    assert.equal(saved.data.sop.linenSetup, "King bed + 2 bath sheets");
    assert.equal(JSON.stringify(saved.data).includes("clientRate"), false);

    const stolenWrite = await propertiesHandler(makeRequest("/api/progress/properties", {
      method: "PUT",
      token: managerToken,
      body: { property: "Someone Else St, Fitzroy", linenSetup: "Nope" }
    }), { ip: "127.0.0.1" });
    assert.equal(stolenWrite.status, 403);

    const cleanerList = await propertiesHandler(makeRequest("/api/progress/properties", { token: cleanerToken }));
    assert.equal(cleanerList.status, 403);

    const cleanerTurns = await readJson(await turnsHandler(makeRequest("/api/progress/turns", { token: cleanerToken })));
    const own = (cleanerTurns.data.turns || []).find((t) => t.id === "kttc-t1");
    assert.ok(own);
    assert.equal(own.standingSop.linenSetup, "King bed + 2 bath sheets");
    assert.equal(own.accessNotes, "Lockbox on the left fence, code with desk");
    assert.equal(Object.prototype.hasOwnProperty.call(own, "clientRate"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(own, "clientRateLabel"), false);
    assert.equal(JSON.stringify(own).includes("$189"), false);
    assert.equal(JSON.stringify(own.standingSop).includes("ryan@whelan.tc"), false);

    const otherTurns = await readJson(await turnsHandler(makeRequest("/api/progress/turns", { token: otherToken })));
    const otherHas = (otherTurns.data.turns || []).some((t) => t.standingSop && t.standingSop.linenSetup === "King bed + 2 bath sheets");
    assert.equal(otherHas, false);
  });

  it("parses upcoming iCal checkouts and rejects SSRF targets", async () => {
    const parsed = parseIcalCheckouts(SAMPLE_ICS, { todayIso: "2026-12-26" });
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].checkoutIso, "2027-01-03");
    assert.equal(parsed[0].summary, "Guest checkout Collingwood");

    assert.equal(isBlockedIp("127.0.0.1"), true);
    assert.equal(isBlockedIp("10.0.0.8"), true);
    assert.equal(isBlockedIp("192.168.1.20"), true);
    assert.equal(isBlockedIp("169.254.169.254"), true);
    assert.equal(isBlockedIp("8.8.8.8"), false);

    const blocked = [
      "http://example.com/cal.ics",
      "https://localhost/cal.ics",
      "https://127.0.0.1/cal.ics",
      "https://169.254.169.254/latest/meta-data",
      "https://10.1.2.3/cal.ics",
      "https://192.168.0.10/cal.ics"
    ];
    for (const url of blocked) {
      const check = await assertSafeIcalUrl(url);
      assert.equal(check.ok, false, url + " should be rejected");
    }

    await bootStores();
    const managerToken = await login(MANAGER.email);
    for (const url of blocked) {
      const res = await icalHandler(makeRequest("/api/progress/ical", {
        method: "POST",
        token: managerToken,
        body: { action: "preview", url }
      }), { ip: "127.0.0.1" });
      assert.equal(res.status, 400, url + " should return 400");
    }

    setPhase3NetworkOverrides({
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
      fetch: async () => new Response(SAMPLE_ICS, { status: 200, headers: { "Content-Type": "text/calendar" } })
    });
    const preview = await readJson(await icalHandler(makeRequest("/api/progress/ical", {
      method: "POST",
      token: managerToken,
      body: { action: "preview", url: "https://calendar.example.com/kttc.ics" }
    }), { ip: "127.0.0.1" }));
    assert.equal(preview.res.status, 200, preview.data.error || "preview failed");
    assert.equal(preview.data.timeline.checkouts.length, 1);

    const cover = await readJson(await icalHandler(makeRequest("/api/progress/ical", {
      method: "POST",
      token: managerToken,
      body: {
        action: "cover-request",
        property: "Unit 6, 78 Oxford St, Collingwood",
        checkouts: preview.data.timeline.checkouts
      }
    }), { ip: "127.0.0.1" }));
    assert.equal(cover.res.status, 201, cover.data.error || "cover request failed");
    assert.match(cover.data.notice, /Draft request only/);
    assert.match(cover.data.request.details, /nothing books without written confirmation/);

    const cleanerIcal = await icalHandler(makeRequest("/api/progress/ical", {
      token: await login(CLEANER.email)
    }));
    assert.equal(cleanerIcal.status, 403);
  });

  it("keeps manager issue payloads free of cleaner internals on the turn report", async () => {
    await bootStores();
    const cleanerToken = await login(CLEANER.email);
    await issuesHandler(makeRequest("/api/progress/issues", {
      method: "POST",
      token: cleanerToken,
      body: { turnId: "kttc-t1", category: "Damage", note: "Chip on vanity" }
    }), { ip: "127.0.0.1" });

    const managerToken = await login(MANAGER.email);
    const loaded = await readJson(await turnReportHandler(makeRequest("/api/progress/turn-report?turnId=kttc-t1", {
      token: managerToken
    })));
    assert.equal(loaded.res.status, 200);
    assert.equal(loaded.data.report.issues[0].note, "Chip on vanity");
    assert.equal(loaded.data.report.guestReadyStatus, "action-needed");
    assert.equal(JSON.stringify(loaded.data.report.issues[0]).includes("info@ecoquickclean.com.au"), false);
  });
});
