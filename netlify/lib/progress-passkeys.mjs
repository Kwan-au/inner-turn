// WebAuthn / passkey helpers for the /progress portal.
// Challenges and credentials live in the progress-auth Netlify Blobs store.

import { createHash, randomBytes } from "node:crypto";
import {
  auditProgress,
  json,
  resolveAccount,
  sha256Hex
} from "./progress-auth.mjs";
import { normalizeEmail } from "./progress-roster.mjs";

export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const PASSKEY_MAX_PER_USER = 10;
export const PASSKEY_LABEL_MAX = 80;
export const RP_NAME = "Inner Turn";

const PROD_ORIGIN = "https://www.innerturn.com.au";
const PROD_RP_ID = "www.innerturn.com.au";

let simpleWebAuthnPromise = null;

async function loadSimpleWebAuthn() {
  if (!simpleWebAuthnPromise) {
    process.env.CBOR_NATIVE_ACCELERATION_DISABLED = "true";
    simpleWebAuthnPromise = import("@simplewebauthn/server");
  }
  return simpleWebAuthnPromise;
}

export function passkeyUserBlobKey(email) {
  return "passkeys/user/" + sha256Hex(normalizeEmail(email));
}

export function passkeyIdBlobKey(credentialID) {
  return "passkeys/id/" + sha256Hex(String(credentialID || ""));
}

export function registrationChallengeKey(email) {
  return "webauthn/reg/" + sha256Hex(normalizeEmail(email));
}

export function authenticationChallengeKey(challengeToken) {
  return "webauthn/auth/" + sha256Hex(String(challengeToken || ""));
}

export function webauthnUserIdBytes(email) {
  return createHash("sha256").update("inner-turn-webauthn:" + normalizeEmail(email)).digest();
}

function hostnameOf(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    return new URL(value.includes("://") ? value : "https://" + value).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function originOf(raw) {
  const value = String(raw || "").trim().replace(/\/+$/, "");
  if (!value) return "";
  try {
    return new URL(value.includes("://") ? value : "https://" + value).origin;
  } catch {
    return "";
  }
}

function allowedWebAuthnHosts() {
  const hosts = new Set([
    "www.innerturn.com.au",
    "innerturn.com.au",
    "localhost",
    "127.0.0.1"
  ]);
  for (const raw of [
    process.env.PROGRESS_PORTAL_ORIGIN,
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
    process.env.DEPLOY_URL
  ]) {
    const host = hostnameOf(raw);
    if (host) hosts.add(host);
  }
  return hosts;
}

export function resolveWebAuthnRp(req) {
  let requestOrigin = "";
  let requestHost = "";
  try {
    const url = new URL(req.url);
    requestOrigin = url.origin;
    requestHost = url.hostname.toLowerCase();
  } catch {
    requestOrigin = "";
    requestHost = "";
  }

  const allowed = allowedWebAuthnHosts();
  if (requestHost && allowed.has(requestHost) && requestOrigin) {
    const rpID = requestHost === "innerturn.com.au" ? PROD_RP_ID : requestHost;
    const expectedOrigin = requestHost === "innerturn.com.au" ? PROD_ORIGIN : requestOrigin;
    return { rpID, expectedOrigin, rpName: RP_NAME };
  }

  const configuredOrigin = originOf(process.env.PROGRESS_PORTAL_ORIGIN);
  if (configuredOrigin) {
    const host = hostnameOf(configuredOrigin);
    if (host && allowed.has(host)) {
      return {
        rpID: host === "innerturn.com.au" ? PROD_RP_ID : host,
        expectedOrigin: host === "innerturn.com.au" ? PROD_ORIGIN : configuredOrigin,
        rpName: RP_NAME
      };
    }
  }

  return { rpID: PROD_RP_ID, expectedOrigin: PROD_ORIGIN, rpName: RP_NAME };
}

export function sanitizePasskeyLabel(raw, fallback = "Passkey") {
  const cleaned = String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PASSKEY_LABEL_MAX);
  return cleaned || fallback;
}

export function publicPasskeyView(cred) {
  return {
    id: String(cred.credentialID || cred.id || ""),
    label: sanitizePasskeyLabel(cred.label, "Passkey"),
    createdAt: cred.createdAt || "",
    lastUsedAt: cred.lastUsedAt || ""
  };
}

function encodePublicKey(publicKey) {
  return Buffer.from(publicKey).toString("base64url");
}

export function decodePublicKey(stored) {
  return Uint8Array.from(Buffer.from(String(stored || ""), "base64url"));
}

export async function loadUserPasskeys(store, email) {
  const key = passkeyUserBlobKey(email);
  const row = await store.get(key, { type: "json" }).catch(() => null);
  const credentials = Array.isArray(row?.credentials) ? row.credentials : [];
  return {
    email: normalizeEmail(email),
    webauthnUserId: row?.webauthnUserId || Buffer.from(webauthnUserIdBytes(email)).toString("base64url"),
    credentials: credentials.filter((cred) => cred && cred.credentialID && cred.publicKey)
  };
}

export async function saveUserPasskeys(store, email, record) {
  const cleanEmail = normalizeEmail(email);
  await store.setJSON(passkeyUserBlobKey(cleanEmail), {
    version: 1,
    email: cleanEmail,
    webauthnUserId: record.webauthnUserId || Buffer.from(webauthnUserIdBytes(cleanEmail)).toString("base64url"),
    updatedAt: new Date().toISOString(),
    credentials: record.credentials || []
  });
}

export async function lookupPasskeyOwner(store, credentialID) {
  if (!credentialID) return null;
  const row = await store.get(passkeyIdBlobKey(credentialID), { type: "json" }).catch(() => null);
  const email = normalizeEmail(row?.email);
  if (!email) return null;
  const user = await loadUserPasskeys(store, email);
  const credential = user.credentials.find((cred) => cred.credentialID === credentialID) || null;
  if (!credential) return null;
  return { email, credential, user };
}

async function writeChallenge(store, key, payload) {
  const now = Date.now();
  await store.setJSON(key, {
    ...payload,
    createdAt: now,
    expiresAt: now + PASSKEY_CHALLENGE_TTL_MS
  });
}

export async function consumeChallenge(store, key) {
  const row = await store.get(key, { type: "json" }).catch(() => null);
  await store.delete(key).catch(() => {});
  if (!row || typeof row !== "object") return { ok: false, reason: "missing" };
  if (!row.expiresAt || Number(row.expiresAt) <= Date.now()) return { ok: false, reason: "expired" };
  if (!row.challenge) return { ok: false, reason: "missing" };
  return { ok: true, challenge: row };
}

export async function createRegistrationOptions(store, req, account, session) {
  const { generateRegistrationOptions } = await loadSimpleWebAuthn();
  const rp = resolveWebAuthnRp(req);
  const existing = await loadUserPasskeys(store, account.email);
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: account.email,
    userDisplayName: account.name || account.email,
    userID: webauthnUserIdBytes(account.email),
    attestationType: "none",
    excludeCredentials: existing.credentials.map((cred) => ({
      id: cred.credentialID,
      transports: cred.transports
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred"
    }
  });

  await writeChallenge(store, registrationChallengeKey(account.email), {
    type: "registration",
    challenge: options.challenge,
    email: account.email,
    sessionIat: session?.payload?.iat || 0,
    rpID: rp.rpID,
    origin: rp.expectedOrigin
  });

  return { options, rp };
}

export async function verifyAndStoreRegistration(store, req, account, session, body, meta) {
  const consumed = await consumeChallenge(store, registrationChallengeKey(account.email));
  if (!consumed.ok) {
    await auditProgress(store, {
      ...meta,
      email: account.email,
      role: account.role,
      target: account.email,
      event: "passkey_registered",
      result: "denied",
      detail: consumed.reason === "expired" ? "challenge_expired" : "challenge_missing"
    });
    return { error: json({ ok: false, error: "Passkey registration expired. Please try again." }, 400) };
  }

  const challenge = consumed.challenge;
  const rp = resolveWebAuthnRp(req);
  if (challenge.email !== account.email || challenge.rpID !== rp.rpID || challenge.origin !== rp.expectedOrigin) {
    await auditProgress(store, {
      ...meta,
      email: account.email,
      role: account.role,
      target: account.email,
      event: "passkey_registered",
      result: "denied",
      detail: "challenge_mismatch"
    });
    return { error: json({ ok: false, error: "Passkey registration could not be verified." }, 400) };
  }
  if (challenge.sessionIat && session?.payload?.iat && challenge.sessionIat !== session.payload.iat) {
    await auditProgress(store, {
      ...meta,
      email: account.email,
      role: account.role,
      target: account.email,
      event: "passkey_registered",
      result: "denied",
      detail: "session_mismatch"
    });
    return { error: json({ ok: false, error: "Passkey registration could not be verified." }, 400) };
  }

  const credentialJSON = body?.credential || body;
  const { verifyRegistrationResponse } = await loadSimpleWebAuthn();
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: credentialJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: rp.expectedOrigin,
      expectedRPID: rp.rpID,
      requireUserVerification: true
    });
  } catch (err) {
    await auditProgress(store, {
      ...meta,
      email: account.email,
      role: account.role,
      target: account.email,
      event: "passkey_registered",
      result: "denied",
      detail: "attestation_invalid"
    });
    console.error("progress-passkeys: registration verify failed", err?.message);
    return { error: json({ ok: false, error: "Passkey registration could not be verified." }, 400) };
  }

  if (!verification?.verified || !verification.registrationInfo?.credential) {
    await auditProgress(store, {
      ...meta,
      email: account.email,
      role: account.role,
      target: account.email,
      event: "passkey_registered",
      result: "denied",
      detail: "attestation_unverified"
    });
    return { error: json({ ok: false, error: "Passkey registration could not be verified." }, 400) };
  }

  const info = verification.registrationInfo;
  const credentialID = info.credential.id;
  const existingOwner = await lookupPasskeyOwner(store, credentialID);
  if (existingOwner) {
    await auditProgress(store, {
      ...meta,
      email: account.email,
      role: account.role,
      target: account.email,
      event: "passkey_registered",
      result: "denied",
      detail: "credential_exists"
    });
    return { error: json({ ok: false, error: "This passkey is already registered." }, 409) };
  }

  const user = await loadUserPasskeys(store, account.email);
  if (user.credentials.length >= PASSKEY_MAX_PER_USER) {
    return { error: json({ ok: false, error: "This account already has the maximum number of passkeys." }, 400) };
  }

  const now = new Date().toISOString();
  const transports = Array.isArray(credentialJSON?.response?.transports)
    ? credentialJSON.response.transports.map((t) => String(t).slice(0, 32)).slice(0, 8)
    : (info.credential.transports || []);
  const record = {
    credentialID,
    publicKey: encodePublicKey(info.credential.publicKey),
    counter: Number(info.credential.counter) || 0,
    transports,
    label: sanitizePasskeyLabel(body?.label, "Passkey"),
    createdAt: now,
    lastUsedAt: "",
    deviceType: info.credentialDeviceType || "",
    backedUp: Boolean(info.credentialBackedUp)
  };

  user.credentials.push(record);
  await saveUserPasskeys(store, account.email, user);
  await store.setJSON(passkeyIdBlobKey(credentialID), {
    email: account.email,
    credentialID,
    createdAt: now
  });

  await auditProgress(store, {
    ...meta,
    email: account.email,
    role: account.role,
    target: account.email,
    event: "passkey_registered",
    result: "ok",
    detail: "label=" + record.label
  });

  return { passkey: publicPasskeyView(record) };
}

export async function createAuthenticationOptions(store, req, rawEmail) {
  const { generateAuthenticationOptions } = await loadSimpleWebAuthn();
  const rp = resolveWebAuthnRp(req);
  const email = normalizeEmail(rawEmail);
  let allowCredentials;
  if (email) {
    const account = await resolveAccount(store, email);
    if (account) {
      const user = await loadUserPasskeys(store, account.email);
      if (user.credentials.length) {
        allowCredentials = user.credentials.map((cred) => ({
          id: cred.credentialID,
          transports: cred.transports
        }));
      }
    }
  }

  const options = await generateAuthenticationOptions({
    rpID: rp.rpID,
    userVerification: "preferred",
    allowCredentials
  });

  const challengeToken = randomBytes(32).toString("base64url");
  await writeChallenge(store, authenticationChallengeKey(challengeToken), {
    type: "authentication",
    challenge: options.challenge,
    email: email || "",
    rpID: rp.rpID,
    origin: rp.expectedOrigin
  });

  return { options, challengeToken, rp };
}

export async function verifyAuthenticationAndResolve(store, req, body, meta) {
  const challengeToken = String(body?.challengeToken || "");
  const consumed = await consumeChallenge(store, authenticationChallengeKey(challengeToken));
  const fail = async (detail, status = 401, email = "") => {
    await auditProgress(store, {
      ...meta,
      email: normalizeEmail(email || body?.email) || "",
      event: "passkey_login_failed",
      result: "denied",
      detail
    });
    return { error: json({ ok: false, error: "Passkey sign-in failed. Try again or use email and password." }, status) };
  };

  if (!challengeToken || !consumed.ok) {
    return fail(consumed.reason === "expired" ? "challenge_expired" : "challenge_missing");
  }

  const challenge = consumed.challenge;
  const rp = resolveWebAuthnRp(req);
  if (challenge.rpID !== rp.rpID || challenge.origin !== rp.expectedOrigin) {
    return fail("origin_mismatch");
  }

  const credentialJSON = body?.credential || body?.response || null;
  const credentialID = String(credentialJSON?.id || credentialJSON?.rawId || "");
  if (!credentialID) return fail("missing_credential");

  const owner = await lookupPasskeyOwner(store, credentialID);
  if (!owner) return fail("unknown_credential");

  if (challenge.email && challenge.email !== owner.email) {
    return fail("email_mismatch", 401, owner.email);
  }

  const account = await resolveAccount(store, owner.email);
  if (!account) {
    await auditProgress(store, {
      ...meta,
      email: owner.email,
      event: "passkey_login_failed",
      result: "denied",
      detail: "account_disabled"
    });
    return { error: json({ ok: false, error: "Passkey sign-in failed. Try again or use email and password." }, 401) };
  }

  const { verifyAuthenticationResponse } = await loadSimpleWebAuthn();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: credentialJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: rp.expectedOrigin,
      expectedRPID: rp.rpID,
      credential: {
        id: owner.credential.credentialID,
        publicKey: decodePublicKey(owner.credential.publicKey),
        counter: Number(owner.credential.counter) || 0,
        transports: owner.credential.transports
      },
      requireUserVerification: true
    });
  } catch (err) {
    console.error("progress-passkeys: authentication verify failed", err?.message);
    return fail("assertion_invalid", 401, owner.email);
  }

  if (!verification?.verified) return fail("assertion_unverified", 401, owner.email);

  const newCounter = Number(verification.authenticationInfo?.newCounter);
  const user = owner.user;
  const idx = user.credentials.findIndex((cred) => cred.credentialID === credentialID);
  if (idx === -1) return fail("unknown_credential", 401, owner.email);
  user.credentials[idx] = {
    ...user.credentials[idx],
    counter: Number.isFinite(newCounter) ? newCounter : user.credentials[idx].counter,
    lastUsedAt: new Date().toISOString()
  };
  await saveUserPasskeys(store, account.email, user);

  return { account, credentialID };
}

export async function removeUserPasskey(store, account, credentialID, meta) {
  const id = String(credentialID || "").trim();
  if (!id) {
    return { error: json({ ok: false, error: "Passkey id is required." }, 400) };
  }
  const user = await loadUserPasskeys(store, account.email);
  const next = user.credentials.filter((cred) => cred.credentialID !== id);
  if (next.length === user.credentials.length) {
    return { error: json({ ok: false, error: "Passkey not found." }, 404) };
  }
  await saveUserPasskeys(store, account.email, { ...user, credentials: next });
  const owner = await store.get(passkeyIdBlobKey(id), { type: "json" }).catch(() => null);
  if (normalizeEmail(owner?.email) === account.email) {
    await store.delete(passkeyIdBlobKey(id)).catch(() => {});
  }
  await auditProgress(store, {
    ...meta,
    email: account.email,
    role: account.role,
    target: account.email,
    event: "passkey_removed",
    result: "ok",
    detail: "id=" + id.slice(0, 24)
  });
  return { ok: true };
}
