import { afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COOKIE_NAME,
  hashPassword,
  readAuditEvents,
  signSession,
  userBlobKey
} from "../netlify/lib/progress-auth.mjs";
import { DYNAMIC_MANAGERS_BLOB_KEY, getAccount } from "../netlify/lib/progress-roster.mjs";
import {
  authenticationChallengeKey,
  registrationChallengeKey
} from "../netlify/lib/progress-passkeys.mjs";
import {
  clearProgressStoreOverrides,
  setProgressStoreOverrides
} from "../netlify/lib/progress-stores.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createSoftwareAuthenticator } from "./webauthn-authenticator.mjs";

import loginHandler from "../netlify/functions/progress-auth-login.mjs";
import registerOptionsHandler from "../netlify/functions/progress-auth-passkey-register-options.mjs";
import registerVerifyHandler from "../netlify/functions/progress-auth-passkey-register-verify.mjs";
import loginOptionsHandler from "../netlify/functions/progress-auth-passkey-login-options.mjs";
import loginVerifyHandler from "../netlify/functions/progress-auth-passkey-login-verify.mjs";
import passkeysHandler from "../netlify/functions/progress-auth-passkeys.mjs";
import adminManagersHandler from "../netlify/functions/progress-auth-admin-managers.mjs";
import adminCleanersHandler from "../netlify/functions/progress-auth-admin-cleaners.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "test-progress-auth-secret-value-32chars";
const ORIGIN = "https://www.innerturn.com.au";
const RP_ID = "www.innerturn.com.au";
const PASSWORD = "correct-horse-battery";

const MANAGER = getAccount("ryan@whelan.tc");
const CLEANER = getAccount("info@ecoquickclean.com.au");
const ADMIN = getAccount("desk@innerturn.com.au");

let passwordRecord;

function cookieHeader(token) {
  return `${COOKIE_NAME}=${token}`;
}

function makeRequest(urlPath, { method = "GET", token = "", body, headers = {}, origin = ORIGIN } = {}) {
  const init = {
    method,
    headers: {
      Accept: "application/json",
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
      ...headers
    }
  };
  if (token) init.headers.Cookie = cookieHeader(token);
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(origin + urlPath, init);
}

async function readJson(res) {
  const data = await res.json();
  return { res, data };
}

describe("progress portal passkeys", () => {
  let authMem;

  before(async () => {
    process.env.PROGRESS_AUTH_SECRET = SECRET;
    passwordRecord = await hashPassword(PASSWORD);
  });

  afterEach(() => {
    clearProgressStoreOverrides();
  });

  async function bootStores() {
    authMem = createMemoryStore();
    setProgressStoreOverrides({
      auth: authMem,
      data: createMemoryStore(),
      photos: createMemoryStore(),
      issues: createMemoryStore(),
      properties: createMemoryStore(),
      legacy: createMemoryStore()
    });
    for (const account of [MANAGER, CLEANER, ADMIN]) {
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
    return setCookie.split(";")[0].slice(COOKIE_NAME.length + 1);
  }

  async function registerPasskey(token, authenticator, label = "Test device") {
    const optionsRes = await readJson(await registerOptionsHandler(makeRequest("/api/progress-auth/passkey-register-options", {
      method: "POST",
      token,
      body: {}
    }), { ip: "127.0.0.1" }));
    assert.equal(optionsRes.res.status, 200, optionsRes.data.error || "register options failed");
    const credential = authenticator.register({
      challenge: optionsRes.data.options.challenge,
      origin: ORIGIN,
      rpID: RP_ID
    });
    const verifyRes = await readJson(await registerVerifyHandler(makeRequest("/api/progress-auth/passkey-register-verify", {
      method: "POST",
      token,
      body: { credential, label }
    }), { ip: "127.0.0.1" }));
    assert.equal(verifyRes.res.status, 200, verifyRes.data.error || "register verify failed");
    return { options: optionsRes.data.options, credential, passkey: verifyRes.data.passkey };
  }

  async function loginWithPasskey(authenticator, { email = "", origin = ORIGIN, rpID = RP_ID, next = "" } = {}) {
    const optionsRes = await readJson(await loginOptionsHandler(makeRequest("/api/progress-auth/passkey-login-options", {
      method: "POST",
      body: { email }
    }), { ip: "127.0.0.1" }));
    assert.equal(optionsRes.res.status, 200, optionsRes.data.error || "login options failed");
    const credential = authenticator.authenticate({
      challenge: optionsRes.data.options.challenge,
      origin,
      rpID
    });
    return readJson(await loginVerifyHandler(makeRequest("/api/progress-auth/passkey-login-verify", {
      method: "POST",
      body: {
        challengeToken: optionsRes.data.challengeToken,
        credential,
        next
      }
    }), { ip: "127.0.0.1" }));
  }

  it("registers a passkey, lists it, and signs in with a standard session cookie", async () => {
    await bootStores();
    const token = await login(MANAGER.email);
    const authenticator = createSoftwareAuthenticator();
    const registered = await registerPasskey(token, authenticator, "Ryan iPhone");
    assert.equal(registered.passkey.label, "Ryan iPhone");
    assert.equal(registered.options.rp.id, RP_ID);

    const listed = await readJson(await passkeysHandler(makeRequest("/api/progress-auth/passkeys", { token })));
    assert.equal(listed.res.status, 200);
    assert.equal(listed.data.passkeys.length, 1);
    assert.equal(listed.data.passkeys[0].label, "Ryan iPhone");
    assert.equal(Object.prototype.hasOwnProperty.call(listed.data.passkeys[0], "publicKey"), false);
    assert.equal(JSON.stringify(listed.data).includes("publicKey"), false);

    const signedIn = await loginWithPasskey(authenticator, { email: MANAGER.email, next: "/progress/portal.html" });
    assert.equal(signedIn.res.status, 200, signedIn.data.error || "passkey login failed");
    const setCookie = signedIn.res.headers.get("Set-Cookie") || "";
    assert.match(setCookie, /__Host-it-progress=/);
    assert.match(setCookie, /HttpOnly/);
    assert.equal(signedIn.data.user.email, MANAGER.email);

    const after = await readJson(await passkeysHandler(makeRequest("/api/progress-auth/passkeys", {
      token: setCookie.split(";")[0].slice(COOKIE_NAME.length + 1)
    })));
    assert.ok(after.data.passkeys[0].lastUsedAt);
  });

  it("rejects replayed and expired WebAuthn challenges", async () => {
    await bootStores();
    const token = await login(CLEANER.email);
    const authenticator = createSoftwareAuthenticator();
    const optionsRes = await readJson(await registerOptionsHandler(makeRequest("/api/progress-auth/passkey-register-options", {
      method: "POST",
      token,
      body: {}
    }), { ip: "127.0.0.1" }));
    const credential = authenticator.register({
      challenge: optionsRes.data.options.challenge,
      origin: ORIGIN,
      rpID: RP_ID
    });
    const first = await registerVerifyHandler(makeRequest("/api/progress-auth/passkey-register-verify", {
      method: "POST",
      token,
      body: { credential, label: "Pixel" }
    }), { ip: "127.0.0.1" });
    assert.equal(first.status, 200);
    const replay = await registerVerifyHandler(makeRequest("/api/progress-auth/passkey-register-verify", {
      method: "POST",
      token,
      body: { credential, label: "Pixel" }
    }), { ip: "127.0.0.1" });
    assert.equal(replay.status, 400);

    const loginOptions = await readJson(await loginOptionsHandler(makeRequest("/api/progress-auth/passkey-login-options", {
      method: "POST",
      body: { email: CLEANER.email }
    }), { ip: "127.0.0.1" }));
    const assertion = authenticator.authenticate({
      challenge: loginOptions.data.options.challenge,
      origin: ORIGIN,
      rpID: RP_ID
    });
    const firstLogin = await loginVerifyHandler(makeRequest("/api/progress-auth/passkey-login-verify", {
      method: "POST",
      body: { challengeToken: loginOptions.data.challengeToken, credential: assertion }
    }), { ip: "127.0.0.1" });
    assert.equal(firstLogin.status, 200);
    const replayLogin = await loginVerifyHandler(makeRequest("/api/progress-auth/passkey-login-verify", {
      method: "POST",
      body: { challengeToken: loginOptions.data.challengeToken, credential: assertion }
    }), { ip: "127.0.0.1" });
    assert.equal(replayLogin.status, 401);

    await authMem.setJSON(registrationChallengeKey(CLEANER.email), {
      type: "registration",
      challenge: "expired-challenge",
      email: CLEANER.email,
      sessionIat: 1,
      rpID: RP_ID,
      origin: ORIGIN,
      expiresAt: Date.now() - 1000
    });
    const expiredReg = await registerVerifyHandler(makeRequest("/api/progress-auth/passkey-register-verify", {
      method: "POST",
      token,
      body: { credential, label: "Expired" }
    }), { ip: "127.0.0.1" });
    assert.equal(expiredReg.status, 400);

    const expiredToken = "expired-login-challenge-token";
    await authMem.setJSON(authenticationChallengeKey(expiredToken), {
      type: "authentication",
      challenge: "expired-login",
      email: CLEANER.email,
      rpID: RP_ID,
      origin: ORIGIN,
      expiresAt: Date.now() - 5
    });
    const expiredLogin = await loginVerifyHandler(makeRequest("/api/progress-auth/passkey-login-verify", {
      method: "POST",
      body: { challengeToken: expiredToken, credential: assertion }
    }), { ip: "127.0.0.1" });
    assert.equal(expiredLogin.status, 401);
  });

  it("rejects assertions with the wrong origin or rpID", async () => {
    await bootStores();
    const token = await login(MANAGER.email);
    const authenticator = createSoftwareAuthenticator();
    await registerPasskey(token, authenticator);

    const wrongOrigin = await loginWithPasskey(authenticator, {
      email: MANAGER.email,
      origin: "https://evil.example",
      rpID: RP_ID
    });
    assert.equal(wrongOrigin.res.status, 401);

    const wrongRp = await loginWithPasskey(authenticator, {
      email: MANAGER.email,
      origin: ORIGIN,
      rpID: "evil.example"
    });
    assert.equal(wrongRp.res.status, 401);
  });

  it("blocks passkey login for disabled built-in and dynamic accounts", async () => {
    await bootStores();
    const managerToken = await login(MANAGER.email);
    const managerAuth = createSoftwareAuthenticator();
    await registerPasskey(managerToken, managerAuth, "Manager key");

    const adminToken = await login(ADMIN.email);
    const revokeManager = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", {
      method: "DELETE",
      token: adminToken,
      body: { email: MANAGER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(revokeManager.status, 200);
    const disabledBuiltin = await loginWithPasskey(managerAuth, { email: MANAGER.email });
    assert.equal(disabledBuiltin.res.status, 401);

    const enableManager = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", {
      method: "POST",
      token: adminToken,
      body: { action: "enable", email: MANAGER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(enableManager.status, 200);

    const dynamicEmail = "passkey.manager@example.com";
    await authMem.setJSON(DYNAMIC_MANAGERS_BLOB_KEY, {
      version: 1,
      managers: [{
        email: dynamicEmail,
        name: "Passkey Manager",
        company: "Example Stays",
        confirmationRef: "Written OK 26 Dec 2026",
        dashboardPath: ""
      }]
    });
    await authMem.setJSON(userBlobKey(dynamicEmail), {
      email: dynamicEmail,
      ...passwordRecord,
      updatedAt: new Date().toISOString()
    });
    const dynamicAccount = getAccount(dynamicEmail, [{
      email: dynamicEmail,
      name: "Passkey Manager",
      company: "Example Stays",
      confirmationRef: "Written OK 26 Dec 2026",
      dashboardPath: ""
    }], []);
    assert.ok(dynamicAccount);
    const dynamicToken = signSession(dynamicAccount);
    const dynamicAuth = createSoftwareAuthenticator();
    await registerPasskey(dynamicToken, dynamicAuth, "Dynamic key");
    const revokeDynamic = await adminManagersHandler(makeRequest("/api/progress-auth/admin-managers", {
      method: "DELETE",
      token: adminToken,
      body: { email: dynamicEmail }
    }), { ip: "127.0.0.1" });
    assert.equal(revokeDynamic.status, 200);
    const disabledDynamic = await loginWithPasskey(dynamicAuth, { email: dynamicEmail });
    assert.equal(disabledDynamic.res.status, 401);

    const cleanerToken = await login(CLEANER.email);
    const cleanerAuth = createSoftwareAuthenticator();
    await registerPasskey(cleanerToken, cleanerAuth, "Cleaner key");
    const revokeCleaner = await adminCleanersHandler(makeRequest("/api/progress-auth/admin-cleaners", {
      method: "DELETE",
      token: adminToken,
      body: { email: CLEANER.email }
    }), { ip: "127.0.0.1" });
    assert.equal(revokeCleaner.status, 200);
    const disabledCleaner = await loginWithPasskey(cleanerAuth, { email: CLEANER.email });
    assert.equal(disabledCleaner.res.status, 401);
  });

  it("isolates passkey listing and deletion to the signed-in account", async () => {
    await bootStores();
    const managerToken = await login(MANAGER.email);
    const cleanerToken = await login(CLEANER.email);
    const managerAuth = createSoftwareAuthenticator();
    const cleanerAuth = createSoftwareAuthenticator();
    const managerKey = await registerPasskey(managerToken, managerAuth, "Manager device");
    await registerPasskey(cleanerToken, cleanerAuth, "Cleaner device");

    const managerList = await readJson(await passkeysHandler(makeRequest("/api/progress-auth/passkeys", { token: managerToken })));
    const cleanerList = await readJson(await passkeysHandler(makeRequest("/api/progress-auth/passkeys", { token: cleanerToken })));
    assert.equal(managerList.data.passkeys.length, 1);
    assert.equal(cleanerList.data.passkeys.length, 1);
    assert.equal(managerList.data.passkeys[0].label, "Manager device");
    assert.equal(cleanerList.data.passkeys[0].label, "Cleaner device");
    assert.equal(JSON.stringify(managerList.data).includes(cleanerAuth.credentialId), false);

    const stolenDelete = await passkeysHandler(makeRequest("/api/progress-auth/passkeys", {
      method: "DELETE",
      token: cleanerToken,
      body: { id: managerKey.passkey.id }
    }), { ip: "127.0.0.1" });
    assert.equal(stolenDelete.status, 404);

    const managerStill = await readJson(await passkeysHandler(makeRequest("/api/progress-auth/passkeys", { token: managerToken })));
    assert.equal(managerStill.data.passkeys.length, 1);

    const ownDelete = await passkeysHandler(makeRequest("/api/progress-auth/passkeys", {
      method: "POST",
      token: managerToken,
      body: { action: "delete", id: managerKey.passkey.id }
    }), { ip: "127.0.0.1" });
    assert.equal(ownDelete.status, 200);
    const managerAfter = await readJson(await passkeysHandler(makeRequest("/api/progress-auth/passkeys", { token: managerToken })));
    assert.equal(managerAfter.data.passkeys.length, 0);
  });

  it("enforces CSRF Origin and Sec-Fetch-Site on mutating passkey routes", async () => {
    await bootStores();
    const token = await login(ADMIN.email);
    const mutating = [
      [registerOptionsHandler, "/api/progress-auth/passkey-register-options", "POST", {}],
      [registerVerifyHandler, "/api/progress-auth/passkey-register-verify", "POST", { credential: { id: "x" } }],
      [loginOptionsHandler, "/api/progress-auth/passkey-login-options", "POST", { email: ADMIN.email }],
      [loginVerifyHandler, "/api/progress-auth/passkey-login-verify", "POST", { challengeToken: "x", credential: { id: "y" } }],
      [passkeysHandler, "/api/progress-auth/passkeys", "DELETE", { id: "z" }],
      [passkeysHandler, "/api/progress-auth/passkeys", "POST", { action: "delete", id: "z" }]
    ];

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
  });

  it("records audit events for passkey register, login, failed login, and removal", async () => {
    await bootStores();
    const token = await login(MANAGER.email);
    const authenticator = createSoftwareAuthenticator();
    const registered = await registerPasskey(token, authenticator, "Audit key");
    const signedIn = await loginWithPasskey(authenticator, { email: MANAGER.email });
    assert.equal(signedIn.res.status, 200);

    const failed = await loginWithPasskey(authenticator, {
      email: MANAGER.email,
      origin: "https://evil.example"
    });
    assert.equal(failed.res.status, 401);

    const removed = await passkeysHandler(makeRequest("/api/progress-auth/passkeys", {
      method: "DELETE",
      token,
      body: { id: registered.passkey.id }
    }), { ip: "127.0.0.1" });
    assert.equal(removed.status, 200);

    const events = await readAuditEvents(authMem, 80);
    const types = events.map((ev) => `${ev.event}:${ev.result}`);
    assert.equal(types.some((t) => t === "passkey_registered:ok"), true);
    assert.equal(types.some((t) => t === "passkey_login:ok"), true);
    assert.equal(types.some((t) => t === "passkey_login_failed:denied"), true);
    assert.equal(types.some((t) => t === "passkey_removed:ok"), true);
    for (const ev of events) {
      const blob = JSON.stringify(ev).toLowerCase();
      assert.equal(blob.includes("publickey"), false);
    }
  });

  it("keeps passkey login compatible with sessionsValidAfter revocation", async () => {
    await bootStores();
    const passwordToken = await login(CLEANER.email);
    const authenticator = createSoftwareAuthenticator();
    await registerPasskey(passwordToken, authenticator, "Revoke check");

    const { revokeUserSessions, verifySessionCookie } = await import("../netlify/lib/progress-auth.mjs");
    await revokeUserSessions(authMem, CLEANER.email);
    assert.equal(await verifySessionCookie(passwordToken, authMem), null);

    const signedIn = await loginWithPasskey(authenticator, { email: CLEANER.email });
    assert.equal(signedIn.res.status, 200, signedIn.data.error || "passkey login after revoke failed");
    const newToken = (signedIn.res.headers.get("Set-Cookie") || "").split(";")[0].slice(COOKIE_NAME.length + 1);
    const session = await verifySessionCookie(newToken, authMem);
    assert.ok(session);
    assert.equal(session.account.email, CLEANER.email);
  });

  it("keeps /progress HTML and JS free of inline styles, scripts, and handlers", async () => {
    const progressDir = path.join(ROOT, "progress");
    const files = await readdir(progressDir);
    const htmlFiles = files.filter((name) => name.endsWith(".html"));
    const jsFiles = files.filter((name) => name.endsWith(".js"));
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

    const loginHtml = await readFile(path.join(progressDir, "login.html"), "utf8");
    const portalHtml = await readFile(path.join(progressDir, "portal.html"), "utf8");
    assert.equal(loginHtml.includes("Sign in with Passkey (Face ID / Touch ID)"), true);
    assert.equal(loginHtml.includes("/progress/passkeys.js"), true);
    assert.equal(loginHtml.includes("data-login-form"), true);
    assert.equal(portalHtml.includes("Passkeys (Face ID / Touch ID)"), true);
    assert.equal(portalHtml.includes("/progress/passkeys.js"), true);
    assert.equal(portalHtml.includes("← Back to the public site"), true);
  });
});
