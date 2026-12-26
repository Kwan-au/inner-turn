import type { Config, Context } from "@netlify/edge-functions";
import { getStore } from "@netlify/blobs";
import {
  DISABLED_ACCOUNTS_BLOB_KEY,
  DYNAMIC_CLEANERS_BLOB_KEY,
  DYNAMIC_MANAGERS_BLOB_KEY,
  canAccessPath,
  getAccount,
  isStaticAdminEmail,
  listDisabledEmails,
  listDynamicCleaners,
  listDynamicManagers,
  normalizeEmail
} from "../lib/progress-roster.mjs";

const COOKIE_NAME = "__Host-it-progress";

const PROGRESS_SECURITY_HEADERS: Record<string, string> = {
  "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  "Cache-Control": "private, no-store, max-age=0, must-revalidate",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self'; script-src 'self'; script-src-attr 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://www.innerturn.com.au"
};

function base64UrlToBytes(b64url: string): Uint8Array | null {
  try {
    const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
    const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function authBlobStore() {
  return getStore({ name: "progress-auth", consistency: "strong" });
}

async function resolveEdgeAccount(email: string) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  if (isStaticAdminEmail(normalized)) {
    return getAccount(normalized);
  }
  try {
    const store = authBlobStore();
    const [rawManagers, rawCleaners, rawDisabled] = await Promise.all([
      store.get(DYNAMIC_MANAGERS_BLOB_KEY, { type: "json" }),
      store.get(DYNAMIC_CLEANERS_BLOB_KEY, { type: "json" }),
      store.get(DISABLED_ACCOUNTS_BLOB_KEY, { type: "json" })
    ]);
    const disabled = listDisabledEmails(rawDisabled);
    if (disabled.includes(normalized)) return null;
    const dynamicManagers = listDynamicManagers(rawManagers);
    const dynamicCleaners = listDynamicCleaners(rawCleaners);
    return getAccount(normalized, dynamicManagers, dynamicCleaners);
  } catch (err) {
    console.error("progress-auth edge: blobs read failed", err);
    return null;
  }
}

async function sessionRevoked(email: string, issuedAt: number): Promise<boolean> {
  try {
    const store = authBlobStore();
    const key = "sessions/" + await sha256Hex(normalizeEmail(email));
    const row = await store.get(key, { type: "json" }) as { validAfter?: number } | null;
    const validAfter = Number(row?.validAfter);
    return Number.isFinite(validAfter) && validAfter > 0 && issuedAt < validAfter;
  } catch (err) {
    console.error("progress-auth edge: session revocation read failed", err);
    return true;
  }
}

async function verifySession(token: string, secret: string) {
  if (!token || !secret || secret.length < 32) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = base64UrlToBytes(sigB64);
  if (!sigBytes) return null;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expectedBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const expectedBytes = new Uint8Array(expectedBuf);
  if (!constantTimeEqual(sigBytes, expectedBytes)) return null;

  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!payloadBytes) return null;

  let payload: { v?: number; email?: string; role?: string; iat?: number; exp?: number };
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }

  if (payload.v !== 1 || typeof payload.email !== "string" || typeof payload.exp !== "number" || typeof payload.iat !== "number") {
    return null;
  }
  if (payload.exp <= Date.now()) return null;
  if (await sessionRevoked(payload.email, payload.iat)) return null;

  const account = await resolveEdgeAccount(payload.email);
  if (!account) return null;
  return account;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function forbiddenResponse(account: { email: string; home: string; name: string }): Response {
  const html = `<!DOCTYPE html>
<html lang="en-AU">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Access Restricted | Inner Turn</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/progress/tracker.css">
  <link rel="stylesheet" href="/progress/auth.css">
</head>
<body class="auth-page">
  <div class="wrap auth-wrap">
    <header class="topbar">
      <a class="brand" href="https://www.innerturn.com.au/">Inner Turn</a>
      <nav class="site-nav" aria-label="Inner Turn site">
        <a class="nav-link" href="https://www.innerturn.com.au/">Inner Turn Home</a>
        <a class="nav-link nav-link-quote" href="https://www.innerturn.com.au/quote">Quote a Listing</a>
      </nav>
    </header>
    <main class="auth-card" role="main">
      <span class="badge wait">Access restricted</span>
      <h1>This dashboard is not assigned to your account</h1>
      <p class="auth-sub">You are signed in as <strong>${escapeHtml(account.email)}</strong>. For client and contractor privacy, each Inner Turn account can only view its own assigned dashboards.</p>
      <div class="auth-actions">
        <a class="btn btn-primary" href="${escapeHtml(account.home || "/progress/portal.html")}">Go to my dashboard</a>
        <a class="btn" href="/progress/portal.html">Open my portal</a>
      </div>
      <p class="auth-help">Think this is a mistake? Contact <a href="mailto:desk@innerturn.com.au">desk@innerturn.com.au</a> or call <a href="tel:0451224857">0451 224 857</a>.</p>
    </main>
  </div>
</body>
</html>`;
  return new Response(html, {
    status: 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...PROGRESS_SECURITY_HEADERS
    }
  });
}

export default async (request: Request, context: Context) => {
  const enabled = Netlify.env.get("PROGRESS_AUTH_ENABLED") === "true";
  if (!enabled) return;

  const secret = Netlify.env.get("PROGRESS_AUTH_SECRET") || "";
  if (secret.length < 32) {
    return new Response("Portal authentication is not configured.", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...PROGRESS_SECURITY_HEADERS
      }
    });
  }

  const url = new URL(request.url);
  const pathname = url.pathname;

  // Always allow public auth pages and static styles/scripts
  if (
    pathname === "/progress/login.html" ||
    pathname === "/progress/reset.html" ||
    pathname.endsWith(".css") ||
    pathname.endsWith(".js")
  ) {
    return;
  }

  const token = context.cookies.get(COOKIE_NAME) || "";
  const account = await verifySession(token, secret);

  if (!account) {
    const loginUrl = new URL("/progress/login.html", url.origin);
    if (pathname.startsWith("/progress/") && pathname !== "/progress/" && pathname !== "/progress") {
      loginUrl.searchParams.set("next", pathname);
    }
    const headers = new Headers({
      Location: loginUrl.toString(),
      ...PROGRESS_SECURITY_HEADERS
    });
    if (token) {
      headers.append("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    }
    return new Response(null, { status: 302, headers });
  }

  // Visiting /progress/ or /progress redirects authenticated user to their home dashboard
  if (pathname === "/progress" || pathname === "/progress/") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL(account.home || "/progress/portal.html", url.origin).toString(),
        ...PROGRESS_SECURITY_HEADERS
      }
    });
  }

  if (!canAccessPath(account, pathname)) {
    return forbiddenResponse(account);
  }

  // Authorized: continue to static HTML (which receives netlify.toml /progress/* headers)
  return;
};

export const config: Config = {
  path: "/progress/*",
  excludedPath: [
    "/progress/login.html",
    "/progress/reset.html",
    "/progress/*.css",
    "/progress/*.js"
  ]
};
