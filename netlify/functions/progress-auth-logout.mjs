import {
  auditProgress,
  authStore,
  buildClearCookieHeader,
  clientMeta,
  json,
  readCookieFromRequest,
  verifySessionCookie
} from "../lib/progress-auth.mjs";

export default async (req, context) => {
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);

  const meta = clientMeta(req, context);
  const token = readCookieFromRequest(req);
  const store = authStore();
  const session = await verifySessionCookie(token, store);

  if (session) {
    await auditProgress(store, { ...meta, email: session.account.email, event: "logout", result: "ok" });
  }

  return json(
    { ok: true, redirect: "/progress/login.html" },
    200,
    { "Set-Cookie": buildClearCookieHeader() }
  );
};

export const config = {
  path: "/api/progress-auth/logout"
};
