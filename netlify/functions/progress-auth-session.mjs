import { authStore, json, readCookieFromRequest, verifySessionCookie } from "../lib/progress-auth.mjs";

export default async (req) => {
  if (req.method !== "GET") return json({ ok: false, error: "Method not allowed." }, 405);

  const token = readCookieFromRequest(req);
  const store = authStore();
  const session = await verifySessionCookie(token, store);
  if (!session) {
    return json({ authenticated: false }, 200);
  }

  const { account } = session;
  return json({
    authenticated: true,
    user: {
      email: account.email,
      name: account.name,
      company: account.company,
      role: account.role,
      home: account.home,
      dashboards: account.dashboards
    }
  });
};

export const config = {
  path: "/api/progress-auth/session"
};
