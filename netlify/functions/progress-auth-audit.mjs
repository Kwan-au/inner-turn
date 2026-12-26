import {
  authStore,
  json,
  readAuditEvents,
  requireAdminSession
} from "../lib/progress-auth.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const store = authStore();
  const auth = await requireAdminSession(req, store);
  if (auth.error) return auth.error;

  const url = new URL(req.url);
  const limit = Number(url.searchParams.get("limit") || 80);
  const events = await readAuditEvents(store, limit);

  return json({
    ok: true,
    count: events.length,
    events
  });
};

export const config = {
  path: "/api/progress-auth/audit"
};
