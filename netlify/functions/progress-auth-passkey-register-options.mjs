import {
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import { createRegistrationOptions } from "../lib/progress-passkeys.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
  const csrf = rejectUntrustedMutation(req);
  if (csrf) return csrf;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;

  try {
    const { options } = await createRegistrationOptions(auth.store, req, auth.session.account, auth.session);
    return json({ ok: true, options });
  } catch (err) {
    console.error("progress-passkeys: register options failed", err?.message);
    return json({ ok: false, error: "Could not start passkey registration." }, 500);
  }
};

export const config = {
  path: "/api/progress-auth/passkey-register-options"
};
