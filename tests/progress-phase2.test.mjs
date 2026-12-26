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
import { ZONE_CHECKLIST_ITEMS, REQUIRED_ZONE_IDS } from "../netlify/lib/progress-zones.mjs";
import { createMemoryStore } from "./memory-store.mjs";

import loginHandler from "../netlify/functions/progress-auth-login.mjs";
import turnsHandler from "../netlify/functions/progress-turns.mjs";
import turnStatusHandler from "../netlify/functions/progress-turn-status.mjs";
import photosHandler from "../netlify/functions/progress-photos.mjs";
import checklistsHandler from "../netlify/functions/progress-checklists.mjs";
import issuesHandler from "../netlify/functions/progress-issues.mjs";
import auditHandler from "../netlify/functions/progress-auth-audit.mjs";

const SECRET = "test-progress-auth-secret-value-32chars";
const ORIGIN = "https://www.innerturn.com.au";
const PASSWORD = "correct-horse-battery";
const TINY_JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

const MANAGER = getAccount("ryan@whelan.tc");
const CLEANER = getAccount("info@ecoquickclean.com.au");
const OTHER_CLEANER = getAccount("hello@sparklingcleaningservices.com.au");
const ADMIN = getAccount("desk@innerturn.com.au");

const MANAGER_ISSUE_FORBIDDEN = [
  "cleanerPay",
  "cleanerPayLabel",
  "payoutStatus",
  "reportedByEmail",
  "reportedByName",
  "acceptanceNote",
  "cleanerEmail"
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

describe("progress portal phase 2", () => {
  let authMem;
  let dataMem;
  let photoMem;
  let issueMem;
  let legacyMem;

  before(async () => {
    process.env.PROGRESS_AUTH_SECRET = SECRET;
    passwordRecord = await hashPassword(PASSWORD);
  });

  afterEach(() => {
    clearProgressStoreOverrides();
  });

  async function bootStores() {
    authMem = createMemoryStore();
    dataMem = createMemoryStore();
    photoMem = createMemoryStore();
    issueMem = createMemoryStore();
    legacyMem = createMemoryStore();
    setProgressStoreOverrides({
      auth: authMem,
      data: dataMem,
      photos: photoMem,
      issues: issueMem,
      properties: createMemoryStore(),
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

  async function uploadZone(token, turnId, zone) {
    const { res, data } = await readJson(await photosHandler(makeRequest("/api/progress/photos", {
      method: "POST",
      token,
      body: {
        turnId,
        zone,
        caption: zone,
        contentType: "image/jpeg",
        dataBase64: TINY_JPEG,
        notifyDesk: false
      }
    })));
    assert.equal(res.status, 201, data.error || "upload failed");
    assert.equal(data.photo.zone, zone);
    return data.photo;
  }

  async function completeChecklist(token, turnId) {
    const items = {};
    for (const item of ZONE_CHECKLIST_ITEMS) items[item.id] = true;
    const { res, data } = await readJson(await checklistsHandler(makeRequest("/api/progress/checklists?scope=" + encodeURIComponent("turn:" + turnId), {
      method: "PUT",
      token,
      body: { items }
    })));
    assert.equal(res.status, 200, data.error || "checklist save failed");
  }

  it("blocks cleaner completion without required zone photos and checklist items", async () => {
    await bootStores();
    const token = await login(CLEANER.email);
    const blocked = await readJson(await turnStatusHandler(makeRequest("/api/progress/turn-status", {
      method: "POST",
      token,
      body: { turnId: "kttc-t1", status: "Complete" }
    }), { ip: "127.0.0.1" }));
    assert.equal(blocked.res.status, 400);
    assert.ok(Array.isArray(blocked.data.missingZones));
    assert.equal(blocked.data.missingZones.length, REQUIRED_ZONE_IDS.length);
    assert.ok(blocked.data.missingChecklist.length > 0);
  });

  it("allows cleaner completion once every zone photo and required checklist item is present", async () => {
    await bootStores();
    const token = await login(CLEANER.email);
    for (const zone of REQUIRED_ZONE_IDS) {
      await uploadZone(token, "kttc-t1", zone);
    }
    await completeChecklist(token, "kttc-t1");
    const done = await readJson(await turnStatusHandler(makeRequest("/api/progress/turn-status", {
      method: "POST",
      token,
      body: { turnId: "kttc-t1", status: "Complete" }
    }), { ip: "127.0.0.1" }));
    assert.equal(done.res.status, 200, done.data.error || "complete failed");
    assert.equal(done.data.turn.status, "Complete");
  });

  it("lets admin override completion and records the override in the audit log", async () => {
    await bootStores();
    const token = await login(ADMIN.email);
    const done = await readJson(await turnStatusHandler(makeRequest("/api/progress/turn-status", {
      method: "POST",
      token,
      body: { turnId: "kttc-t2", status: "Complete", adminOverride: true }
    }), { ip: "127.0.0.1" }));
    assert.equal(done.res.status, 200, done.data.error || "admin override failed");
    assert.equal(done.data.turn.status, "Complete");

    const audit = await readJson(await auditHandler(makeRequest("/api/progress-auth/audit", { token })));
    assert.equal(audit.res.status, 200);
    const events = audit.data.events || [];
    assert.equal(events.some((ev) => ev.event === "admin_complete_override" && ev.target === "kttc-t2"), true);
  });

  it("lets a cleaner report and read issues only on their own turns", async () => {
    await bootStores();
    const cleanerToken = await login(CLEANER.email);
    const otherToken = await login(OTHER_CLEANER.email);

    const created = await readJson(await issuesHandler(makeRequest("/api/progress/issues", {
      method: "POST",
      token: cleanerToken,
      body: {
        turnId: "kttc-t1",
        category: "Low stock",
        severity: "Medium",
        note: "Toilet paper down to one roll",
        contentType: "image/jpeg",
        dataBase64: TINY_JPEG
      }
    }), { ip: "127.0.0.1" }));
    assert.equal(created.res.status, 201, created.data.error || "issue create failed");
    assert.equal(created.data.issue.category, "Low stock");
    assert.ok(created.data.issue.createdAtAedt);

    const ownRead = await readJson(await issuesHandler(makeRequest("/api/progress/issues?turnId=kttc-t1", {
      token: cleanerToken
    })));
    assert.equal(ownRead.res.status, 200);
    assert.equal(ownRead.data.issues.length, 1);

    const stolenWrite = await issuesHandler(makeRequest("/api/progress/issues", {
      method: "POST",
      token: cleanerToken,
      body: { turnId: "kttc-t4", category: "Damage", note: "Should not land" }
    }), { ip: "127.0.0.1" });
    assert.equal(stolenWrite.status, 403);

    const stolenRead = await issuesHandler(makeRequest("/api/progress/issues?turnId=kttc-t4", {
      token: cleanerToken
    }));
    assert.equal(stolenRead.status, 403);

    const otherRead = await issuesHandler(makeRequest("/api/progress/issues?turnId=kttc-t1", {
      token: otherToken
    }));
    assert.equal(otherRead.status, 403);
  });

  it("shows managers a clean issue report without cleaner pay or internal fields", async () => {
    await bootStores();
    const cleanerToken = await login(CLEANER.email);
    await issuesHandler(makeRequest("/api/progress/issues", {
      method: "POST",
      token: cleanerToken,
      body: { turnId: "kttc-t1", category: "Stain", note: "Sofa arm stain near window" }
    }), { ip: "127.0.0.1" });

    const managerToken = await login(MANAGER.email);
    const managerIssues = await readJson(await issuesHandler(makeRequest("/api/progress/issues?turnId=kttc-t1", {
      token: managerToken
    })));
    assert.equal(managerIssues.res.status, 200);
    assert.equal(managerIssues.data.issues.length, 1);
    const issue = managerIssues.data.issues[0];
    assert.equal(issue.category, "Stain");
    assert.equal(issue.note, "Sofa arm stain near window");
    assert.ok(issue.createdAtAedt);
    assertNoKeys(issue, MANAGER_ISSUE_FORBIDDEN, "manager issue");
    const blob = JSON.stringify(managerIssues.data);
    assert.equal(blob.includes("cleanerPay"), false);
    assert.equal(blob.includes("info@ecoquickclean.com.au"), false);
    assert.equal(blob.includes("$140"), false);

    const managerTurns = await readJson(await turnsHandler(makeRequest("/api/progress/turns", { token: managerToken })));
    const turn = (managerTurns.data.turns || []).find((t) => t.id === "kttc-t1");
    assert.ok(turn);
    assert.equal(Array.isArray(turn.issues), true);
    assert.equal(turn.issues[0].category, "Stain");
    assertNoKeys(turn, ["cleanerPay", "cleanerPayLabel", "payoutStatus", "acceptanceNote", "cleanerEmail"], "manager turn");
    if (turn.issues[0]) {
      assertNoKeys(turn.issues[0], MANAGER_ISSUE_FORBIDDEN, "manager turn issue");
    }

    const otherManagerTurn = await issuesHandler(makeRequest("/api/progress/issues?turnId=kttc-t1", {
      token: await login(OTHER_CLEANER.email)
    }));
    assert.equal(otherManagerTurn.status, 403);
  });

  it("lets admin read full issue attribution", async () => {
    await bootStores();
    const cleanerToken = await login(CLEANER.email);
    await issuesHandler(makeRequest("/api/progress/issues", {
      method: "POST",
      token: cleanerToken,
      body: { turnId: "kttc-t1", category: "Maintenance", note: "Bathroom fan rattling" }
    }), { ip: "127.0.0.1" });
    const adminToken = await login(ADMIN.email);
    const adminIssues = await readJson(await issuesHandler(makeRequest("/api/progress/issues?turnId=kttc-t1", {
      token: adminToken
    })));
    assert.equal(adminIssues.res.status, 200);
    assert.equal(adminIssues.data.issues[0].reportedByEmail, CLEANER.email);
    assert.equal(adminIssues.data.issues[0].category, "Maintenance");
  });
});
