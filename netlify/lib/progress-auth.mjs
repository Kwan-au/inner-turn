import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  DISABLED_ACCOUNTS_BLOB_KEY,
  DYNAMIC_CLEANERS_BLOB_KEY,
  DYNAMIC_MANAGERS_BLOB_KEY,
  getAccount,
  isStaticAdminEmail,
  listDisabledEmails,
  listDynamicCleaners,
  listDynamicManagers,
  normalizeEmail
} from "./progress-roster.mjs";
import { authStore as resolveAuthStore } from "./progress-stores.mjs";
import { formatAedt } from "./progress-data.mjs";

const scrypt = promisify(scryptCb);

export const COOKIE_NAME = "__Host-it-progress";
export const SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 days
export const RESET_TTL_MS = 30 * 60 * 1000;      // 30 minutes
export const MIN_PASSWORD_LEN = 10;
export const MAX_PASSWORD_LEN = 128;

const KDF = "scrypt-n32768-r8-p1";
const SCRYPT_OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_MAX_REQS = 5;

export class AuthConfigError extends Error {}

export function authStore() {
  return resolveAuthStore();
}

export const PROGRESS_API_CSP =
  "default-src 'self'; style-src 'self'; script-src 'self'; script-src-attr 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function loadDynamicManagers(store) {
  try {
    const data = await store.get(DYNAMIC_MANAGERS_BLOB_KEY, { type: "json" });
    return listDynamicManagers(data);
  } catch (err) {
    console.error("progress-auth: failed to load dynamic managers", err?.message);
    return [];
  }
}

export async function saveDynamicManagers(store, managers) {
  const clean = listDynamicManagers(managers);
  await store.setJSON(DYNAMIC_MANAGERS_BLOB_KEY, {
    version: 1,
    updatedAt: new Date().toISOString(),
    managers: clean
  });
  return clean;
}

export async function loadDynamicCleaners(store) {
  try {
    const data = await store.get(DYNAMIC_CLEANERS_BLOB_KEY, { type: "json" });
    return listDynamicCleaners(data);
  } catch (err) {
    console.error("progress-auth: failed to load dynamic cleaners", err?.message);
    return [];
  }
}

export async function saveDynamicCleaners(store, cleaners) {
  const clean = listDynamicCleaners(cleaners);
  await store.setJSON(DYNAMIC_CLEANERS_BLOB_KEY, {
    version: 1,
    updatedAt: new Date().toISOString(),
    cleaners: clean
  });
  return clean;
}

export async function loadDisabledEmails(store) {
  try {
    const data = await store.get(DISABLED_ACCOUNTS_BLOB_KEY, { type: "json" });
    return listDisabledEmails(data);
  } catch (err) {
    console.error("progress-auth: failed to load disabled accounts", err?.message);
    return null;
  }
}

export async function saveDisabledEmails(store, emails) {
  const clean = listDisabledEmails(emails);
  await store.setJSON(DISABLED_ACCOUNTS_BLOB_KEY, {
    version: 1,
    updatedAt: new Date().toISOString(),
    emails: clean
  });
  return clean;
}

export async function disableAccountEmail(store, rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email || isStaticAdminEmail(email)) return listDisabledEmails(await loadDisabledEmails(store) || []);
  const current = (await loadDisabledEmails(store)) || [];
  if (!current.includes(email)) current.push(email);
  return saveDisabledEmails(store, current);
}

export async function enableAccountEmail(store, rawEmail) {
  const email = normalizeEmail(rawEmail);
  const current = (await loadDisabledEmails(store)) || [];
  return saveDisabledEmails(store, current.filter((item) => item !== email));
}

export function sessionsValidAfterKey(email) {
  return "sessions/" + sha256Hex(normalizeEmail(email));
}

export async function loadSessionsValidAfter(store, rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return 0;
  try {
    const row = await store.get(sessionsValidAfterKey(email), { type: "json" });
    const at = Number(row?.validAfter);
    return Number.isFinite(at) && at > 0 ? at : 0;
  } catch (err) {
    console.error("progress-auth: failed to load session revocation", err?.message);
    return Number.POSITIVE_INFINITY;
  }
}

export async function revokeUserSessions(store, rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return 0;
  const validAfter = Date.now();
  await store.setJSON(sessionsValidAfterKey(email), {
    email,
    validAfter,
    updatedAt: new Date(validAfter).toISOString()
  });
  return validAfter;
}

export async function resolveAccount(store, rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return null;
  if (isStaticAdminEmail(email)) {
    return getAccount(email);
  }
  const disabled = await loadDisabledEmails(store);
  if (!disabled) return null;
  if (disabled.includes(email)) return null;
  const [dynamicManagers, dynamicCleaners] = await Promise.all([
    loadDynamicManagers(store),
    loadDynamicCleaners(store)
  ]);
  return getAccount(email, dynamicManagers, dynamicCleaners);
}

export async function requireSession(req, store = null) {
  const token = readCookieFromRequest(req);
  if (!token) {
    return { error: json({ ok: false, error: "Authentication required." }, 401) };
  }
  const activeStore = store || authStore();
  const session = await verifySessionCookie(token, activeStore);
  if (!session) {
    return { error: json({ ok: false, error: "Authentication required." }, 401) };
  }
  return { session, store: activeStore };
}

export async function requireAdminSession(req, store = null) {
  const auth = await requireSession(req, store);
  if (auth.error) return auth;
  if (auth.session.account.role !== "admin") {
    return { error: json({ ok: false, error: "Admin access required." }, 403) };
  }
  return auth;
}

export function getAuthSecret() {
  const s = String(process.env.PROGRESS_AUTH_SECRET || "");
  if (s.length < 32) {
    throw new AuthConfigError("PROGRESS_AUTH_SECRET missing or shorter than 32 characters");
  }
  return s;
}

export function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": PROGRESS_API_CSP,
      ...extraHeaders
    }
  });
}

export function progressApiHeaders(extraHeaders = {}) {
  return {
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": PROGRESS_API_CSP,
    ...extraHeaders
  };
}

function allowedMutationOrigins(req) {
  const origins = new Set([
    "https://www.innerturn.com.au",
    "https://innerturn.com.au"
  ]);
  try {
    origins.add(new URL(req.url).origin);
  } catch {
    // ignore invalid request URLs
  }
  for (const raw of [
    process.env.PROGRESS_PORTAL_ORIGIN,
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
    process.env.DEPLOY_URL
  ]) {
    const value = String(raw || "").trim().replace(/\/+$/, "");
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      origins.add(value);
    }
  }
  return origins;
}

export function rejectUntrustedMutation(req) {
  if (!MUTATING_METHODS.has(String(req.method || "").toUpperCase())) return null;

  const fetchSite = String(req.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return json({ ok: false, error: "Cross-site request blocked." }, 403);
  }

  const origin = String(req.headers.get("origin") || "").trim();
  if (origin) {
    let originValue = origin;
    try {
      originValue = new URL(origin).origin;
    } catch {
      return json({ ok: false, error: "Untrusted origin." }, 403);
    }
    if (!allowedMutationOrigins(req).has(originValue)) {
      return json({ ok: false, error: "Untrusted origin." }, 403);
    }
    return null;
  }

  if (!fetchSite || fetchSite === "same-origin" || fetchSite === "same-site" || fetchSite === "none") {
    return null;
  }
  return json({ ok: false, error: "Untrusted origin." }, 403);
}

export function sha256Hex(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function clientMeta(req, context) {
  const ip = String(context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown").slice(0, 64);
  const ua = String(req.headers.get("user-agent") || "").slice(0, 180);
  return { ip, ua };
}

// ---------- Password hashing (per-user salted scrypt) ----------

export function validatePassword(password) {
  const p = String(password || "");
  if (p.length < MIN_PASSWORD_LEN) {
    return `Password must be at least ${MIN_PASSWORD_LEN} characters long.`;
  }
  if (p.length > MAX_PASSWORD_LEN) {
    return `Password must be ${MAX_PASSWORD_LEN} characters or fewer.`;
  }
  if (!p.trim()) {
    return "Password cannot be blank.";
  }
  return "";
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scrypt(String(password).normalize("NFKC"), salt, 32, SCRYPT_OPTS);
  return {
    kdf: KDF,
    salt,
    hash: derived.toString("hex")
  };
}

export async function verifyPassword(record, password) {
  if (!record || !record.salt || !record.hash || record.kdf !== KDF) return false;
  const derived = await scrypt(String(password || "").normalize("NFKC"), record.salt, 32, SCRYPT_OPTS);
  return safeEqual(derived.toString("hex"), record.hash);
}

export function userBlobKey(email) {
  return "users/" + sha256Hex(normalizeEmail(email));
}

export function resetBlobKey(rawToken) {
  return "resets/" + sha256Hex(String(rawToken || ""));
}

export function generateResetToken() {
  return randomBytes(32).toString("base64url");
}

// ---------- Signed session cookie (HMAC-SHA256) ----------

export function signSession(account) {
  const secret = getAuthSecret();
  const now = Date.now();
  const payload = {
    v: 1,
    email: account.email,
    role: account.role,
    iat: now,
    exp: now + SESSION_TTL_SEC * 1000
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

export function verifySessionPayload(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  let secret;
  try {
    secret = getAuthSecret();
  } catch {
    return null;
  }

  const expectedSig = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  if (!safeEqual(sigB64, expectedSig)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!payload || payload.v !== 1 || typeof payload.email !== "string" || typeof payload.exp !== "number") {
    return null;
  }
  if (payload.exp <= Date.now()) return null;
  if (typeof payload.iat !== "number") return null;

  return payload;
}

export async function verifySessionCookie(token, store = null) {
  const payload = verifySessionPayload(token);
  if (!payload) return null;

  const activeStore = store || authStore();
  const validAfter = await loadSessionsValidAfter(activeStore, payload.email);
  if (payload.iat < validAfter) return null;

  const account = await resolveAccount(activeStore, payload.email);
  if (!account) return null;

  return { payload, account };
}

export function readCookieFromRequest(req, name = COOKIE_NAME) {
  const header = req.headers.get("cookie") || "";
  if (!header) return "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return part.slice(idx + 1).trim();
  }
  return "";
}

export function buildSessionCookieHeader(token) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`;
}

export function buildClearCookieHeader() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

// ---------- Rate limiting ----------

function sanitizeIp(ip) {
  return String(ip || "unknown").replace(/[^0-9a-fA-F:.]/g, "_").slice(0, 64);
}

export async function checkRateLimit(store, bucket, ip, email, windowMs, maxHits, accountExists = false) {
  const keys = [`rl/${bucket}/ip/${sanitizeIp(ip)}`];
  const norm = normalizeEmail(email);
  if (norm && (accountExists || getAccount(norm))) {
    keys.push(`rl/${bucket}/email/${sha256Hex(norm)}`);
  }
  const now = Date.now();
  let blocked = false;
  let retryAfterSec = 0;

  for (const key of keys) {
    const row = (await store.get(key, { type: "json" }).catch(() => null)) || { hits: [] };
    const recent = (Array.isArray(row.hits) ? row.hits : []).filter((t) => t > now - windowMs);
    if (recent.length >= maxHits) {
      blocked = true;
      const oldest = recent[0] || now;
      retryAfterSec = Math.max(retryAfterSec, Math.ceil((oldest + windowMs - now) / 1000));
    }
  }
  return { blocked, retryAfterSec, keys };
}

export async function recordRateHit(store, keys, windowMs) {
  const now = Date.now();
  for (const key of keys) {
    const row = (await store.get(key, { type: "json" }).catch(() => null)) || { hits: [] };
    const recent = (Array.isArray(row.hits) ? row.hits : []).filter((t) => t > now - windowMs);
    recent.push(now);
    await store.setJSON(key, { hits: recent }).catch(() => {});
  }
}

export async function clearRateHits(store, keys) {
  await Promise.all(keys.map((k) => store.delete(k).catch(() => {})));
}

export const LIMITS = {
  LOGIN_WINDOW_MS,
  LOGIN_MAX_FAILS,
  RESET_WINDOW_MS,
  RESET_MAX_REQS
};

// ---------- Audit log (never logs passwords or tokens) ----------

export const AUDIT_PREFIX = "audit/";
export const AUDIT_RECENT_KEY = "audit:recent";
export const AUDIT_RECENT_MAX = 200;
export const AUDIT_BLOB_MAX = 400;

const SECRET_FIELD_RE = /(password|passwd|token|secret|cookie|authorization|reset)/i;

function scrubAuditText(raw, maxLen) {
  let s = String(raw || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/(password|passwd|token|secret|cookie|authorization)\s*[:=]\s*\S+/gi, "$1=[redacted]");
  return s.slice(0, maxLen);
}

function parseTargetFromDetail(detail) {
  const m = String(detail || "").match(/(?:^|\s)target=([^\s]+)/i);
  return m ? normalizeEmail(m[1]) || m[1].slice(0, 120) : "";
}

export function sanitizeAuditEntry(entry = {}) {
  const parsed = entry.at ? new Date(entry.at) : new Date();
  const now = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const event = scrubAuditText(entry.event, 40);
  const email = normalizeEmail(entry.actor || entry.email).slice(0, 120);
  const target = scrubAuditText(entry.target || parseTargetFromDetail(entry.detail), 120);
  const result = scrubAuditText(entry.result, 40);
  const detail = scrubAuditText(entry.detail, 180);
  const role = scrubAuditText(entry.role, 20);
  const summary = scrubAuditText(
    entry.summary || [event, result, target || email, detail].filter(Boolean).join(" · "),
    220
  );
  return {
    at: now.toISOString(),
    atAedt: scrubAuditText(entry.atAedt, 60) || formatAedt(now),
    event,
    email,
    actor: email,
    role,
    target,
    ip: String(entry.ip || "").slice(0, 64),
    ua: String(entry.ua || "").slice(0, 180),
    result,
    detail,
    summary
  };
}

async function pruneAuditBlobs(store) {
  try {
    const listed = await store.list({ prefix: AUDIT_PREFIX });
    const keys = (Array.isArray(listed?.blobs) ? listed.blobs : []).map((b) => b.key).sort();
    if (keys.length <= AUDIT_BLOB_MAX) return;
    const extra = keys.slice(AUDIT_BLOB_MAX);
    await Promise.all(extra.map((key) => store.delete(key).catch((err) => {
      console.error("progress-auth: audit prune delete failed", key, err?.message);
    })));
  } catch (err) {
    console.error("progress-auth: audit prune failed", err?.message);
  }
}

async function appendRecentAudit(store, row) {
  const current = (await store.get(AUDIT_RECENT_KEY, { type: "json" }).catch(() => null)) || {};
  const events = Array.isArray(current.events) ? current.events : [];
  events.unshift(row);
  await store.setJSON(AUDIT_RECENT_KEY, {
    version: 1,
    updatedAt: row.at,
    events: events.slice(0, AUDIT_RECENT_MAX)
  });
}

export async function auditProgress(store, entry) {
  try {
    const row = sanitizeAuditEntry(entry);
    console.log(JSON.stringify({ kind: "progress-auth-audit", ...row, ua: undefined }));
    const key = AUDIT_PREFIX + String(9e15 - Date.now()).padStart(16, "0") + "-" + randomBytes(3).toString("hex");
    try {
      await store.setJSON(key, row);
    } catch (err) {
      console.error("progress-auth: audit blob write failed", err?.message);
    }
    try {
      await appendRecentAudit(store, row);
    } catch (err) {
      console.error("progress-auth: audit recent index write failed", err?.message);
    }
    await pruneAuditBlobs(store);
  } catch (err) {
    console.error("progress-auth: audit logging failed", err?.message);
  }
}

export async function readAuditEvents(store, limit = 80) {
  const cap = Math.max(1, Math.min(AUDIT_RECENT_MAX, Number(limit) || 80));
  try {
    const recent = await store.get(AUDIT_RECENT_KEY, { type: "json" });
    if (Array.isArray(recent?.events) && recent.events.length) {
      return recent.events.slice(0, cap).map((row) => sanitizeAuditEntry(row));
    }
  } catch (err) {
    console.error("progress-auth: audit recent read failed", err?.message);
  }

  try {
    const listed = await store.list({ prefix: AUDIT_PREFIX });
    const keys = (Array.isArray(listed?.blobs) ? listed.blobs : []).map((b) => b.key).sort();
    const rows = await Promise.all(keys.slice(0, cap).map((key) => store.get(key, { type: "json" }).catch(() => null)));
    return rows.filter(Boolean);
  } catch (err) {
    console.error("progress-auth: audit list failed", err?.message);
    return [];
  }
}

// ---------- Outbound reset / setup email via Resend ----------

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendResetEmail({ account, rawToken, mode = "reset" }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from =
    process.env.PROGRESS_AUTH_FROM ||
    process.env.DESK_AGENT_FROM ||
    "Inner Turn Portal <agent@innerturn.com.au>";
  const origin = (process.env.PROGRESS_PORTAL_ORIGIN || "https://www.innerturn.com.au").replace(/\/+$/, "");
  const resetUrl = `${origin}/progress/reset.html?token=${encodeURIComponent(rawToken)}`;

  if (!apiKey) {
    console.error("progress-auth: RESEND_API_KEY not configured; reset email not sent");
    return { sent: false, reason: "no_api_key" };
  }

  const firstName = account.name.split(" ")[0] || "there";
  const isSetup = mode === "setup";
  const subject = isSetup
    ? "Inner Turn portal access: set your password"
    : "Inner Turn portal: set or reset your password";
  const introLine = isSetup
    ? (account.role === "cleaner"
        ? "Your Inner Turn cleaner portal account is now active on file. Use the one-time link below to set your password and open your job sheets."
        : "Your Inner Turn manager portal account is now active on file. Use the one-time link below to set your password and open your changeover dashboard.")
    : "We received a request to set or reset the password for your Inner Turn dashboard portal account.";
  const heading = isSetup ? "Set your portal password" : "Set or reset your password";
  const ctaLabel = isSetup ? "Set Portal Password" : "Set / Reset Password";

  const text = [
    `Hi ${firstName},`,
    "",
    introLine,
    "",
    "Use this one-time link within 30 minutes:",
    resetUrl,
    "",
    "For your security, this link can only be used once and expires automatically after 30 minutes.",
    "Each verified manager and cleaner account only opens its own assigned dashboards.",
    "",
    "If you did not expect this email, reply to desk@innerturn.com.au or call 0451 224 857.",
    "",
    "Inner Turn Melbourne Changeover Desk",
    "desk@innerturn.com.au | 0451 224 857 | ABN 20 235 092 068"
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en-AU">
<body style="margin:0;padding:24px;background:#f6f5f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171717;line-height:1.5;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e6e3dc;border-radius:14px;padding:24px;">
    <p style="margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#184e3b;">Inner Turn Portal</p>
    <h1 style="margin:0 0 12px;font-size:20px;color:#171717;">${escapeHtml(heading)}</h1>
    <p style="margin:0 0 14px;font-size:15px;">Hi ${escapeHtml(firstName)},</p>
    <p style="margin:0 0 18px;font-size:15px;">${escapeHtml(introLine)} (${escapeHtml(account.email)})</p>
    <p style="margin:0 0 18px;">
      <a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#184e3b;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px;font-size:15px;">${escapeHtml(ctaLabel)}</a>
    </p>
    <p style="margin:0 0 12px;font-size:13px;color:#64625d;">This one-time link expires in 30 minutes and can only be used once. If the button does not work, copy and paste this link into your browser:</p>
    <p style="margin:0 0 16px;font-size:12px;word-break:break-all;color:#184e3b;">${escapeHtml(resetUrl)}</p>
    <p style="margin:0 0 16px;font-size:13px;color:#64625d;">If you did not expect this, you can safely ignore this email or contact desk@innerturn.com.au.</p>
    <hr style="border:none;border-top:1px solid #e6e3dc;margin:18px 0;">
    <p style="margin:0;font-size:12px;color:#64625d;">Inner Turn · Melbourne Changeover Desk<br>desk@innerturn.com.au · 0451 224 857 · ABN 20 235 092 068</p>
  </div>
</body>
</html>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [account.email],
        reply_to: "desk@innerturn.com.au",
        subject,
        text,
        html
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("progress-auth: resend error", res.status, errText.slice(0, 200));
      return { sent: false, reason: "resend_http_" + res.status };
    }
    return { sent: true };
  } catch (err) {
    console.error("progress-auth: resend fetch failed", err?.message);
    return { sent: false, reason: "network" };
  }
}
