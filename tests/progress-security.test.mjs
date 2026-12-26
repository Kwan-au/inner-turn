import { afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COOKIE_NAME,
  hashPassword,
  json,
  rejectUntrustedMutation,
  signSession,
  userBlobKey,
  verifySessionCookie
} from "../netlify/lib/progress-auth.mjs";
import {
  SEEDED_TURNS,
  canAccountAccessTurn,
  projectTurnForAccount
} from "../netlify/lib/progress-data.mjs";
import { getAccount } from "../netlify/lib/progress-roster.mjs";
import {
  clearProgressStoreOverrides,
  setProgressStoreOverrides
} from "../netlify/lib/progress-stores.mjs";
import { createMemoryStore } from "./memory-store.mjs";

import loginHandler from "../netlify/functions/progress-auth-login.mjs";
import logoutHandler from "../netlify/functions/progress-auth-logout.mjs";
import resetConfirmHandler from "../netlify/functions/progress-auth-reset-confirm.mjs";
import sessionHandler from "../netlify/functions/progress-auth-session.mjs";
import adminManagersHandler from "../netlify/functions/progress-auth-admin-managers.mjs";
import adminCleanersHandler from "../netlify/functions/progress-auth-admin-cleaners.mjs";
import turnsHandler from "../netlify/functions/progress-turns.mjs";
import turnStatusHandler from "../netlify/functions/progress-turn-status.mjs";
import availabilityHandler from "../netlify/functions/progress-availability.mjs";
import photosHandler from "../netlify/functions/progress-photos.mjs";
import photoHandler from "../netlify/functions/progress-photo.mjs";
import requestsHandler from "../netlify/functions/progress-requests.mjs";
import checklistsHandler from "../netlify/functions/progress-checklists.mjs";
import adminTurnsHandler from "../netlify/functions/progress-admin-turns.mjs";
import resetRequestHandler from "../netlify/functions/progress-auth-reset-request.mjs";
import auditHandler from "../netlify/functions/progress-auth-audit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "test-progress-auth-secret-value-32chars";
const ORIGIN = "https://www.innerturn.com.au";
const PASSWORD = "correct-horse-battery";

const MANAGER = getAccount("ryan@whelan.tc");
const CLEANER = getAccount("info@ecoquickclean.com.au");
const OTHER_CLEANER = getAccount("hello@sparklingcleaningservices.com.au");
const ADMIN = getAccount("desk@innerturn.com.au");

const MANAGER_FORBIDDEN = [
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
  "availability"
];

const CLEANER_FORBIDDEN = [
  "clientRate",
  "clientRateLabel",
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

function assertApiPrivacyHeaders(res) {
  assert.equal(res.headers.get("Cache-Control"), "private, no-store, max-age=0, must-revalidate");
  assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  const csp = res.headers.get("Content-Security-Policy") || "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /script-src-attr 'none'/);
}

describe("progress portal security", () => {
  let authMem;
  let dataMem;
  let photoMem;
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
    legacyMem = createMemoryStore();
    setProgressStoreOverrides({
      auth: authMem,
      data: dataMem,
      photos: photoMem,
      issues: createMemoryStore(),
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
    const setCookie = res.headers.get("Set-Cookie") || "";
    const token = setCookie.split(";")[0].slice(COOKIE_NAME.length + 1);
    assert.ok(token);
    return token;
  }

  it("projects manager turns without cleaner pay, notes, or payouts", () => {
    const turn = {
      ...SEEDED_TURNS[0],
      statusNote: "Gate code is 1234, guest still inside",
      statusUpdatedBy: "Ricky",
      acceptanceNote: "Cannot attend, van broke down",
      availability: { days: ["Mon"] }
    };
    const projected = projectTurnForAccount(turn, MANAGER);
    assert.ok(projected);
    assert.equal(projected.clientRate, 189);
    assertNoKeys(projected, MANAGER_FORBIDDEN, "manager payload");
    assert.equal(canAccountAccessTurn(MANAGER, SEEDED_TURNS[3]), true);
    assert.equal(canAccountAccessTurn(CLEANER, SEEDED_TURNS[3]), false);
  });

  it("projects cleaner turns without client card rates or manager email", () => {
    const projected = projectTurnForAccount(SEEDED_TURNS[0], CLEANER);
    assert.ok(projected);
    assert.equal(projected.cleanerPay, 140);
    assertNoKeys(projected, CLEANER_FORBIDDEN, "cleaner payload");
    assert.equal(projectTurnForAccount(SEEDED_TURNS[3], CLEANER), null);
  });

  it("does not leak other cleaners or manager-only fields through /api/progress/turns", async () => {
    await bootStores();
    await dataMem.setJSON("turn-status:kttc-t1", {
      status: "Started",
      note: "Running 20 min late, lockbox jammed",
      updatedAt: new Date().toISOString(),
      updatedBy: "Ricky"
    });

    const managerToken = await login(MANAGER.email);
    const managerTurns = await readJson(await turnsHandler(makeRequest("/api/progress/turns", { token: managerToken })));
    assert.equal(managerTurns.res.status, 200);
    assertApiPrivacyHeaders(managerTurns.res);
    assert.ok(managerTurns.data.turns.length >= 6);
    for (const turn of managerTurns.data.turns) {
      assert.equal(turn.managerName, "Ryan Whelan");
      assertNoKeys(turn, MANAGER_FORBIDDEN, "manager /turns");
    }
    const leakedNote = JSON.stringify(managerTurns.data);
    assert.equal(leakedNote.includes("lockbox jammed"), false);
    assert.equal(leakedNote.includes("Ricky"), true); // cleaner display name is allowed

    const cleanerToken = await login(CLEANER.email);
    const cleanerTurns = await readJson(await turnsHandler(makeRequest("/api/progress/turns", { token: cleanerToken })));
    assert.equal(cleanerTurns.res.status, 200);
    assert.equal(cleanerTurns.data.turns.length, 3);
    for (const turn of cleanerTurns.data.turns) {
      assertNoKeys(turn, CLEANER_FORBIDDEN, "cleaner /turns");
      assert.equal(JSON.stringify(turn).includes("sparklingcleaning"), false);
      assert.equal(JSON.stringify(turn).includes("ryan@whelan.tc"), false);
    }
  });

  it("blocks IDOR and privilege escalation across manager, cleaner, and admin routes", async () => {
    await bootStores();
    const managerToken = await login(MANAGER.email);
    const cleanerToken = await login(CLEANER.email);
    const otherCleanerToken = await login(OTHER_CLEANER.email);

    const managerAdmin = await adminTurnsHandler(makeRequest("/api/progress/admin-turns", { token: managerToken }));
    assert.equal(managerAdmin.status, 403);

    const cleanerAdmin = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", { token: cleanerToken }));
    assert.equal(cleanerAdmin.status, 403);

    const managerCleanerRoute = await availabilityHandler(makeRequest("/api/progress/availability", { token: managerToken }));
    assert.equal(managerCleanerRoute.status, 403);

    const cleanerManagerStatus = await turnStatusHandler(makeRequest("/api/progress/turn-status", {
      method: "POST",
      token: managerToken,
      body: { turnId: "kttc-t1", status: "Started" }
    }));
    assert.equal(cleanerManagerStatus.status, 403);

    const otherTurn = await turnStatusHandler(makeRequest("/api/progress/turn-status", {
      method: "POST",
      token: cleanerToken,
      body: { turnId: "kttc-t4", status: "Started" }
    }));
    assert.equal(otherTurn.status, 403);

    const otherAvailWrite = await availabilityHandler(makeRequest("/api/progress/availability", {
      method: "PUT",
      token: cleanerToken,
      body: { days: ["Mon"], suburbs: "Richmond", window: "9-3", notes: "own only" }
    }));
    assert.equal(otherAvailWrite.status, 200);
    const otherAvailRead = await readJson(await availabilityHandler(makeRequest("/api/progress/availability", {
      token: otherCleanerToken
    })));
    assert.equal(otherAvailRead.res.status, 200);
    assert.notEqual(otherAvailRead.data.availability?.notes, "own only");

    await dataMem.setJSON("photo-meta:ph-other", { turnId: "kttc-t4", contentType: "image/jpeg" });
    const stolenPhoto = await photoHandler(makeRequest("/api/progress/photo?id=ph-other", { token: cleanerToken }));
    assert.equal(stolenPhoto.status, 403);

    const managerChecklist = await checklistsHandler(makeRequest("/api/progress/checklists?scope=/progress/kttc-fri-1jan-ricky.html:job", {
      token: managerToken
    }));
    assert.equal(managerChecklist.status, 403);

    const cleanerAdminTurns = await adminTurnsHandler(makeRequest("/api/progress/admin-turns", {
      method: "POST",
      token: cleanerToken,
      body: { property: "x" }
    }));
    assert.equal(cleanerAdminTurns.status, 403);
  });

  it("rejects copied session cookies after logout, password reset, and admin revoke", async () => {
    await bootStores();

    const logoutToken = await login(MANAGER.email);
    const logoutRes = await logoutHandler(makeRequest("/api/progress-auth/logout", {
      method: "POST",
      token: logoutToken
    }), { ip: "127.0.0.1" });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await verifySessionCookie(logoutToken, authMem);
    assert.equal(afterLogout, null);
    const sessionAfterLogout = await readJson(await sessionHandler(makeRequest("/api/progress-auth/session", { token: logoutToken })));
    assert.equal(sessionAfterLogout.data.authenticated, false);

    const resetToken = await login(CLEANER.email);
    const rawReset = "reset-token-value-abcdefghijklmnopqrstuvwxyz";
    const { resetBlobKey } = await import("../netlify/lib/progress-auth.mjs");
    await authMem.setJSON(resetBlobKey(rawReset), {
      email: CLEANER.email,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 60 * 1000,
      used: false
    });
    const confirm = await resetConfirmHandler(makeRequest("/api/progress-auth/confirm-reset", {
      method: "POST",
      body: { token: rawReset, password: "new-password-ok" }
    }), { ip: "127.0.0.1" });
    assert.equal(confirm.status, 200);
    assert.equal(await verifySessionCookie(resetToken, authMem), null);

    const builtinManagerToken = await login(MANAGER.email);
    const adminToken = await login(ADMIN.email);
    const revokeManager = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", {
      method: "DELETE",
      token: adminToken,
      body: { email: MANAGER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(revokeManager.status, 200);
    assert.equal(await verifySessionCookie(builtinManagerToken, authMem), null);
    const disabledLogin = await loginHandler(makeRequest("/api/progress-auth/login", {
      method: "POST",
      body: { email: MANAGER.email, password: PASSWORD }
    }), { ip: "127.0.0.1" });
    assert.equal(disabledLogin.status, 401);

    const enableManager = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", {
      method: "POST",
      token: adminToken,
      body: { action: "enable", email: MANAGER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(enableManager.status, 200);

    const builtinCleanerToken = signSession(OTHER_CLEANER);
    const revokeCleaner = await adminCleanersHandler(makeRequest("/api/progress-auth/admin-cleaners", {
      method: "DELETE",
      token: adminToken,
      body: { email: OTHER_CLEANER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(revokeCleaner.status, 200);
    assert.equal(await verifySessionCookie(builtinCleanerToken, authMem), null);
  });

  it("rejects cross-site mutating /api/progress requests", async () => {
    await bootStores();
    const token = await login(ADMIN.email);
    const mutating = [
      [loginHandler, "/api/progress-auth/login", "POST", { email: ADMIN.email, password: PASSWORD }],
      [logoutHandler, "/api/progress-auth/logout", "POST", {}],
      [resetRequestHandler, "/api/progress-auth/request-reset", "POST", { email: ADMIN.email }],
      [resetConfirmHandler, "/api/progress-auth/confirm-reset", "POST", { token: "x".repeat(24), password: PASSWORD }],
      [adminManagersHandler, "/api/progress-auth/admin-managers", "POST", { action: "enable", email: MANAGER.email }],
      [adminCleanersHandler, "/api/progress-auth/admin-cleaners", "DELETE", { email: CLEANER.email }],
      [turnStatusHandler, "/api/progress/turn-status", "POST", { turnId: "kttc-t1", status: "Started" }],
      [availabilityHandler, "/api/progress/availability", "PUT", { days: ["Mon"] }],
      [photosHandler, "/api/progress/photos", "POST", { turnId: "kttc-t1" }],
      [requestsHandler, "/api/progress/requests", "POST", { details: "Need access update" }],
      [checklistsHandler, "/api/progress/checklists?scope=turn:kttc-t1", "PUT", { items: {} }],
      [adminTurnsHandler, "/api/progress/admin-turns", "PATCH", { id: "kttc-t1", status: "Started" }]
    ];
    const { default: issuesHandler } = await import("../netlify/functions/progress-issues.mjs");
    const { default: refPhotosHandler } = await import("../netlify/functions/progress-ref-photos.mjs");
    mutating.push(
      [issuesHandler, "/api/progress/issues", "POST", { turnId: "kttc-t1", category: "Damage", note: "Chip" }],
      [refPhotosHandler, "/api/progress/ref-photos", "POST", { property: "Unit 6, 78 Oxford St, Collingwood", zone: "kitchen" }]
    );
    const { default: turnReportHandler } = await import("../netlify/functions/progress-turn-report.mjs");
    const { default: propertiesHandler } = await import("../netlify/functions/progress-properties.mjs");
    const { default: icalHandler } = await import("../netlify/functions/progress-ical.mjs");
    const { default: passkeyRegisterOptions } = await import("../netlify/functions/progress-auth-passkey-register-options.mjs");
    const { default: passkeyRegisterVerify } = await import("../netlify/functions/progress-auth-passkey-register-verify.mjs");
    const { default: passkeyLoginOptions } = await import("../netlify/functions/progress-auth-passkey-login-options.mjs");
    const { default: passkeyLoginVerify } = await import("../netlify/functions/progress-auth-passkey-login-verify.mjs");
    const { default: passkeysHandler } = await import("../netlify/functions/progress-auth-passkeys.mjs");
    mutating.push(
      [turnReportHandler, "/api/progress/turn-report", "POST", { turnId: "kttc-t1", action: "approve" }],
      [propertiesHandler, "/api/progress/properties", "PUT", { property: "Unit 6, 78 Oxford St, Collingwood", linenSetup: "King + 2 singles" }],
      [icalHandler, "/api/progress/ical", "POST", { action: "preview", url: "https://example.com/cal.ics" }],
      [passkeyRegisterOptions, "/api/progress-auth/passkey-register-options", "POST", {}],
      [passkeyRegisterVerify, "/api/progress-auth/passkey-register-verify", "POST", { credential: { id: "x" } }],
      [passkeyLoginOptions, "/api/progress-auth/passkey-login-options", "POST", { email: ADMIN.email }],
      [passkeyLoginVerify, "/api/progress-auth/passkey-login-verify", "POST", { challengeToken: "x", credential: { id: "y" } }],
      [passkeysHandler, "/api/progress-auth/passkeys", "DELETE", { id: "z" }]
    );

    for (const [handler, urlPath, method, body] of mutating) {
      const crossOrigin = await handler(makeRequest(urlPath, {
        method,
        token,
        body,
        headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" }
      }), { ip: "127.0.0.1" });
      assert.equal(crossOrigin.status, 403, `${method} ${urlPath} should reject cross-site Origin`);

      const fetchSiteOnly = await handler(makeRequest(urlPath, {
        method,
        token,
        body,
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "cross-site" }
      }), { ip: "127.0.0.1" });
      assert.equal(fetchSiteOnly.status, 403, `${method} ${urlPath} should reject Sec-Fetch-Site: cross-site`);
    }

    const helper = rejectUntrustedMutation(makeRequest("/api/progress/requests", {
      method: "POST",
      headers: { Origin: "https://evil.example" }
    }));
    assert.equal(helper.status, 403);

    const allowed = rejectUntrustedMutation(makeRequest("/api/progress/requests", { method: "POST" }));
    assert.equal(allowed, null);
  });

  it("returns strict CSP and privacy headers from portal API helpers", () => {
    const res = json({ ok: true });
    assertApiPrivacyHeaders(res);
  });

  it("records audit events and blocks non-admin audit log reads", async () => {
    await bootStores();

    const failed = await loginHandler(makeRequest("/api/progress-auth/login", {
      method: "POST",
      body: { email: MANAGER.email, password: "wrong-password-value" }
    }), { ip: "127.0.0.1" });
    assert.equal(failed.status, 401);

    const resetReq = await resetRequestHandler(makeRequest("/api/progress-auth/request-reset", {
      method: "POST",
      body: { email: CLEANER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(resetReq.status, 200);

    const rawReset = "audit-reset-token-abcdefghijklmnopqrstuvwxyz";
    const { resetBlobKey } = await import("../netlify/lib/progress-auth.mjs");
    await authMem.setJSON(resetBlobKey(rawReset), {
      email: CLEANER.email,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 60 * 1000,
      used: false
    });
    const confirm = await resetConfirmHandler(makeRequest("/api/progress-auth/confirm-reset", {
      method: "POST",
      body: { token: rawReset, password: "brand-new-password" }
    }), { ip: "127.0.0.1" });
    assert.equal(confirm.status, 200);

    const adminToken = await login(ADMIN.email);
    const upsert = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Audit Manager",
        company: "Audit Stays",
        email: "audit.manager@example.com",
        confirmationRef: "Written OK 26 Dec 2026",
        dashboardPath: ""
      }
    }), { ip: "127.0.0.1" });
    assert.equal(upsert.status, 200);

    const createdTurn = await adminTurnsHandler(makeRequest("/api/progress/admin-turns", {
      method: "POST",
      token: adminToken,
      body: {
        property: "1 Audit St, Richmond",
        suburb: "Richmond",
        managerEmail: MANAGER.email,
        cleanerEmail: CLEANER.email,
        beds: 2
      }
    }), { ip: "127.0.0.1" });
    assert.equal(createdTurn.status, 201);
    const createdBody = await createdTurn.json();
    const turnId = createdBody.turn?.id;
    assert.ok(turnId);

    const payout = await adminTurnsHandler(makeRequest("/api/progress/admin-turns", {
      method: "PATCH",
      token: adminToken,
      body: { id: turnId, payoutStatus: "Paid", payoutRef: "PAY-AUDIT-1" }
    }), { ip: "127.0.0.1" });
    assert.equal(payout.status, 200);

    const adminAudit = await readJson(await auditHandler(makeRequest("/api/progress-auth/audit", { token: adminToken })));
    assert.equal(adminAudit.res.status, 200);
    assertApiPrivacyHeaders(adminAudit.res);
    const events = adminAudit.data.events || [];
    const types = events.map((ev) => `${ev.event}:${ev.result}`);
    assert.equal(types.some((t) => t === "login:denied"), true);
    assert.equal(types.some((t) => t.startsWith("reset_request:")), true);
    assert.equal(types.some((t) => t === "reset_confirm:ok"), true);
    assert.equal(types.some((t) => t === "admin_upsert_manager:created"), true);
    assert.equal(types.some((t) => t === "admin_turn_create:ok"), true);
    assert.equal(types.some((t) => t === "admin_turn_payout:ok"), true);
    for (const ev of events) {
      assert.ok(ev.at);
      assert.ok(ev.atAedt);
      const blob = JSON.stringify(ev).toLowerCase();
      assert.equal(blob.includes("wrong-password-value"), false);
      assert.equal(blob.includes("brand-new-password"), false);
      assert.equal(blob.includes(rawReset.toLowerCase()), false);
      assert.equal(blob.includes(PASSWORD), false);
    }

    const unauth = await auditHandler(makeRequest("/api/progress-auth/audit"));
    assert.equal(unauth.status, 401);

    const managerToken = await login(MANAGER.email);
    const managerAudit = await auditHandler(makeRequest("/api/progress-auth/audit", { token: managerToken }));
    assert.equal(managerAudit.status, 403);

    const cleanerLogin = await readJson(await loginHandler(makeRequest("/api/progress-auth/login", {
      method: "POST",
      body: { email: CLEANER.email, password: "brand-new-password" }
    }), { ip: "127.0.0.1" }));
    assert.equal(cleanerLogin.res.status, 200, cleanerLogin.data.error || "cleaner login after reset failed");
    const cleanerToken = (cleanerLogin.res.headers.get("Set-Cookie") || "").split(";")[0].slice(COOKIE_NAME.length + 1);
    const cleanerAudit = await auditHandler(makeRequest("/api/progress-auth/audit", { token: cleanerToken }));
    assert.equal(cleanerAudit.status, 403);
  });

  it("keeps /progress HTML and JS free of inline styles, scripts, and handlers", async () => {
    const progressDir = path.join(ROOT, "progress");
    const files = await readdir(progressDir);
    const htmlFiles = files.filter((name) => name.endsWith(".html"));
    const jsFiles = files.filter((name) => name.endsWith(".js"));
    assert.ok(htmlFiles.length >= 8);

    const inlineStyle = /<style[\s>]/i;
    const styleAttr = /\sstyle\s*=/i;
    const inlineScript = /<script(?![^>]*\ssrc=)[^>]*>/i;
    const handlerAttr = /\son[a-z]+\s*=/i;
    const robots = /<meta\s+name=["']robots["']\s+content=["']noindex,\s*nofollow["']/i;

    for (const name of htmlFiles) {
      const html = await readFile(path.join(progressDir, name), "utf8");
      assert.equal(inlineStyle.test(html), false, `${name} has inline <style>`);
      assert.equal(styleAttr.test(html), false, `${name} has style=`);
      assert.equal(inlineScript.test(html), false, `${name} has inline <script>`);
      assert.equal(handlerAttr.test(html), false, `${name} has on* handler`);
      assert.equal(robots.test(html), true, `${name} missing robots noindex`);
    }

    for (const name of jsFiles) {
      const js = await readFile(path.join(progressDir, name), "utf8");
      assert.equal(styleAttr.test(js), false, `${name} writes style=`);
      assert.equal(/\son[a-z]+\s*=/.test(js), false, `${name} writes on* handler`);
    }

    const tracker = await readFile(path.join(progressDir, "tracker.js"), "utf8");
    assert.equal(tracker.includes("$567"), false);
    assert.equal(tracker.includes("$1,134"), false);
    assert.equal(tracker.includes("1134"), false);

    const onFile = await readFile(path.join(progressDir, "on-file.html"), "utf8");
    assert.equal(onFile.includes("Security Activity"), true);
    assert.equal(onFile.includes("data-security-activity"), true);
    assert.equal(onFile.includes("/progress/on-file-admin.js"), true);
  });
});
