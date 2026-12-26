import {
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import { verifyAndStoreRegistration } from "../lib/progress-passkeys.mjs";

export default async (req, context) => {
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
  const csrf = rejectUntrustedMutation(req);
  if (csrf) return csrf;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid request payload." }, 400);
  }

  const result = await verifyAndStoreRegistration(
    auth.store,
    req,
    auth.session.account,
    auth.session,
    body,
    clientMeta(req, context)
  );
  if (result.error) return result.error;
  return json({ ok: true, passkey: result.passkey });
};

export const config = {
  path: "/api/progress-auth/passkey-register-verify"
};
