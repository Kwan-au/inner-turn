import {
  auditProgress,
  authStore,
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import { dataStore } from "../lib/progress-data.mjs";
import { loadUserPasskeys } from "../lib/progress-passkeys.mjs";
import {
  loadUserProfileRecord,
  mergeUserProfile,
  profileBlobKey,
  validateProfileUpdate
} from "../lib/progress-profile.mjs";

export default async (req, context) => {
  if (req.method !== "GET" && req.method !== "PUT") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  if (req.method === "PUT") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;

  const account = auth.session.account;
  const dStore = dataStore();
  const aStore = authStore();

  const passkeys = await loadUserPasskeys(aStore, account.email).catch(() => []);
  const passkeyCount = Array.isArray(passkeys) ? passkeys.length : 0;

  if (req.method === "GET") {
    const saved = await loadUserProfileRecord(dStore, account.email);
    const profile = mergeUserProfile(account, saved, { passkeyCount });
    return json({ ok: true, profile });
  }

  // PUT: self-only profile update
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const checked = validateProfileUpdate(body, account);
  if (!checked.ok) {
    return json({ ok: false, error: checked.error }, 400);
  }

  await dStore.setJSON(profileBlobKey(account.email), checked.record);

  const meta = clientMeta(req, context);
  const touched = ["displayName", "company", "phone", "preferredContact", "suburbs", "notes"]
    .filter((k) => body[k] !== undefined);
  await auditProgress(aStore, {
    event: "profile_updated",
    email: account.email,
    role: account.role,
    target: account.email,
    result: "ok",
    detail: touched.length ? "fields: " + touched.join(", ") : "profile saved",
    ip: meta.ip,
    ua: meta.ua
  });

  const profile = mergeUserProfile(account, checked.record, { passkeyCount });
  return json({ ok: true, profile });
};

export const config = {
  path: "/api/progress/profile"
};
