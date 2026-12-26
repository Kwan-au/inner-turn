import { authStore, json, readCookieFromRequest, verifySessionCookie } from "../lib/progress-auth.mjs";
import { dataStore } from "../lib/progress-data.mjs";
import { loadUserProfileRecord, mergeUserProfile } from "../lib/progress-profile.mjs";

export default async (req) => {
  if (req.method !== "GET") return json({ ok: false, error: "Method not allowed." }, 405);

  const token = readCookieFromRequest(req);
  const store = authStore();
  const session = await verifySessionCookie(token, store);
  if (!session) {
    return json({ authenticated: false }, 200);
  }

  const { account } = session;
  const savedProfile = await loadUserProfileRecord(dataStore(), account.email);
  const merged = mergeUserProfile(account, savedProfile);

  return json({
    authenticated: true,
    user: {
      email: account.email,
      name: merged.displayName,
      displayName: merged.displayName,
      company: merged.company,
      phone: merged.phone,
      preferredContact: merged.preferredContact,
      role: account.role,
      home: account.home,
      dashboards: account.dashboards
    }
  });
};

export const config = {
  path: "/api/progress-auth/session"
};
