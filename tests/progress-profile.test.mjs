import { afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COOKIE_NAME,
  readAuditEvents,
  signSession
} from "../netlify/lib/progress-auth.mjs";
import { getAccount } from "../netlify/lib/progress-roster.mjs";
import {
  clearProgressStoreOverrides,
  setProgressStoreOverrides
} from "../netlify/lib/progress-stores.mjs";
import { createMemoryStore } from "./memory-store.mjs";

import profileHandler from "../netlify/functions/progress-profile.mjs";
import sessionHandler from "../netlify/functions/progress-auth-session.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "test-progress-auth-secret-value-32chars";
const ORIGIN = "https://www.innerturn.com.au";

const MANAGER = getAccount("ryan@whelan.tc");
const CLEANER = getAccount("info@ecoquickclean.com.au");
const ADMIN = getAccount("desk@innerturn.com.au");

function cookieFor(account) {
  return COOKIE_NAME + "=" + signSession(account);
}

function makeReq(urlPath, { method = "GET", cookie = "", origin = ORIGIN, secFetchSite = "same-origin", body } = {}) {
  const headers = { Accept: "application/json" };
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  if (secFetchSite) headers["Sec-Fetch-Site"] = secFetchSite;
  const init = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(ORIGIN + urlPath, init);
}

before(() => {
  process.env.PROGRESS_AUTH_SECRET = SECRET;
});

afterEach(() => {
  clearProgressStoreOverrides();
});

describe("progress profile API & portal polish", () => {
  it("rejects unauthenticated GET and PUT with 401 and strict API security headers", async () => {
    setProgressStoreOverrides({ auth: createMemoryStore(), data: createMemoryStore() });

    const getRes = await profileHandler(makeReq("/api/progress/profile", { method: "GET" }), {});
    assert.equal(getRes.status, 401);
    assert.match(getRes.headers.get("content-security-policy") || "", /default-src 'self'.*script-src-attr 'none'/);
    assert.match(getRes.headers.get("cache-control") || "", /private,\s*no-store/);
    assert.equal(getRes.headers.get("referrer-policy"), "no-referrer");
    assert.match(getRes.headers.get("x-robots-tag") || "", /noindex/i);

    const putRes = await profileHandler(
      makeReq("/api/progress/profile", { method: "PUT", body: { displayName: "Anon" } }),
      {}
    );
    assert.equal(putRes.status, 401);
  });

  it("blocks cross-origin CSRF mutations on PUT /api/progress/profile", async () => {
    setProgressStoreOverrides({ auth: createMemoryStore(), data: createMemoryStore() });

    const res = await profileHandler(
      makeReq("/api/progress/profile", {
        method: "PUT",
        cookie: cookieFor(MANAGER),
        origin: "https://evil.example",
        secFetchSite: "cross-site",
        body: { displayName: "Spoofed" }
      }),
      {}
    );
    assert.equal(res.status, 403);
  });

  it("saves self-only profile updates, enriches session displayName, isolates users, and records audit log", async () => {
    const auth = createMemoryStore();
    const data = createMemoryStore();
    setProgressStoreOverrides({ auth, data });

    // Manager updates own profile
    const putRes = await profileHandler(
      makeReq("/api/progress/profile", {
        method: "PUT",
        cookie: cookieFor(MANAGER),
        body: {
          displayName: "Ryan Whelan (KTTC)",
          company: "Keys to The Castle Melbourne",
          phone: "0412 345 678",
          preferredContact: "sms",
          suburbs: "Richmond, South Yarra",
          notes: "Text before 8am for urgent access updates"
        }
      }),
      {}
    );
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.ok, true);
    assert.equal(putData.profile.displayName, "Ryan Whelan (KTTC)");
    assert.equal(putData.profile.preferredContact, "sms");
    assert.equal(putData.profile.email, MANAGER.email);
    assert.equal(putData.profile.role, "manager");
    assert.ok(putData.profile.updatedAtAedt);

    // Enriched session returns saved displayName & company
    const sessRes = await sessionHandler(
      makeReq("/api/progress-auth/session", { method: "GET", cookie: cookieFor(MANAGER) })
    );
    assert.equal(sessRes.status, 200);
    const sessData = await sessRes.json();
    assert.equal(sessData.authenticated, true);
    assert.equal(sessData.user.displayName, "Ryan Whelan (KTTC)");
    assert.equal(sessData.user.company, "Keys to The Castle Melbourne");

    // Cleaner profile remains completely isolated
    const clRes = await profileHandler(
      makeReq("/api/progress/profile", { method: "GET", cookie: cookieFor(CLEANER) }),
      {}
    );
    assert.equal(clRes.status, 200);
    const clData = await clRes.json();
    assert.equal(clData.profile.email, CLEANER.email);
    assert.notEqual(clData.profile.displayName, "Ryan Whelan (KTTC)");
    assert.equal(clData.profile.phone, "");

    // Security Audit Log recorded profile_updated
    const events = await readAuditEvents(auth, 20);
    const found = events.find((e) => e.event === "profile_updated" && e.email === MANAGER.email);
    assert.ok(found, "Expected profile_updated event in audit log");
  });

  it("rejects privilege-escalation and rate-mutation fields on PUT /api/progress/profile", async () => {
    setProgressStoreOverrides({ auth: createMemoryStore(), data: createMemoryStore() });

    const forbiddenPayloads = [
      { displayName: "Ricky", role: "admin" },
      { displayName: "Ricky", email: ADMIN.email },
      { displayName: "Ricky", allowedPaths: ["/progress/on-file.html"] },
      { displayName: "Ricky", disabled: false },
      { displayName: "Ricky", cleanerPay: 999 },
      { displayName: "Ricky", clientRate: 10 },
      { displayName: "Ricky", rates: { 1: 999 } }
    ];

    for (const payload of forbiddenPayloads) {
      const res = await profileHandler(
        makeReq("/api/progress/profile", {
          method: "PUT",
          cookie: cookieFor(CLEANER),
          body: payload
        }),
        {}
      );
      assert.equal(res.status, 400, "Expected 400 for payload keys: " + Object.keys(payload).join(","));
    }
  });

  it("validates displayName, phone, and preferredContact", async () => {
    setProgressStoreOverrides({ auth: createMemoryStore(), data: createMemoryStore() });

    const blankName = await profileHandler(
      makeReq("/api/progress/profile", {
        method: "PUT",
        cookie: cookieFor(MANAGER),
        body: { displayName: "   " }
      }),
      {}
    );
    assert.equal(blankName.status, 400);

    const badContact = await profileHandler(
      makeReq("/api/progress/profile", {
        method: "PUT",
        cookie: cookieFor(MANAGER),
        body: { displayName: "Ryan", preferredContact: "carrier-pigeon" }
      }),
      {}
    );
    assert.equal(badContact.status, 400);

    const badPhone = await profileHandler(
      makeReq("/api/progress/profile", {
        method: "PUT",
        cookie: cookieFor(MANAGER),
        body: { displayName: "Ryan", phone: "<script>alert(1)</script>" }
      }),
      {}
    );
    assert.equal(badPhone.status, 400);
  });

  it("includes profile dropdown and tabbed portal structure across /progress/ pages", async () => {
    const [portalHtml, reportHtml, trackerJs] = await Promise.all([
      readFile(path.join(ROOT, "progress", "portal.html"), "utf8"),
      readFile(path.join(ROOT, "progress", "report.html"), "utf8"),
      readFile(path.join(ROOT, "progress", "tracker.js"), "utf8")
    ]);

    assert.ok(portalHtml.includes('data-portal-tab="profile"'));
    assert.ok(portalHtml.includes('data-portal-tab="security"'));
    assert.ok(portalHtml.includes('data-profile-form'));
    assert.ok(portalHtml.includes('data-portal-kpis'));
    assert.ok(reportHtml.includes('/progress/tracker.js'));
    assert.ok(trackerJs.includes('data-profile-trigger'));
    assert.ok(trackerJs.includes('data-profile-dropdown'));
    assert.ok(trackerJs.includes('InnerTurnProfileMenu'));
  });
});
