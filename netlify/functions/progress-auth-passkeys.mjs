import {
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import {
  loadUserPasskeys,
  publicPasskeyView,
  removeUserPasskey
} from "../lib/progress-passkeys.mjs";

async function readBody(req) {
  if (req.method === "GET") return {};
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export default async (req, context) => {
  const method = String(req.method || "GET").toUpperCase();
  if (!["GET", "DELETE", "POST"].includes(method)) {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  if (method !== "GET") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;

  const account = auth.session.account;
  if (method === "GET") {
    const user = await loadUserPasskeys(auth.store, account.email);
    return json({
      ok: true,
      passkeys: user.credentials.map(publicPasskeyView)
    });
  }

  const body = await readBody(req);
  const action = String(body?.action || (method === "DELETE" ? "delete" : "")).toLowerCase();
  if (action !== "delete") {
    return json({ ok: false, error: "Unsupported passkey action." }, 400);
  }

  const result = await removeUserPasskey(
    auth.store,
    account,
    body?.id || body?.credentialID,
    clientMeta(req, context)
  );
  if (result.error) return result.error;
  return json({ ok: true });
};

export const config = {
  path: "/api/progress-auth/passkeys"
};
