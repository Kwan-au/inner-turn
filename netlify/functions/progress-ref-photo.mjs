import { json, progressApiHeaders, requireSession } from "../lib/progress-auth.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  loadAllEnrichedTurns,
  photoStore
} from "../lib/progress-data.mjs";
import { propertyKey } from "../lib/progress-zones.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;

  const url = new URL(req.url);
  const photoId = cleanText(url.searchParams.get("id"), 80);
  if (!photoId || !/^[a-zA-Z0-9_-]+$/.test(photoId)) {
    return json({ ok: false, error: "Invalid photo id." }, 400);
  }

  const dStore = dataStore();
  const meta = await dStore.get("ref-photo-meta:" + photoId, { type: "json" }).catch(() => null);
  if (!meta?.propertyKey) {
    return json({ ok: false, error: "Reference photo not found." }, 404);
  }

  if (account.role !== "admin") {
    const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
    const allowed = turns.some((turn) => propertyKey(turn.property) === meta.propertyKey && canAccountAccessTurn(account, turn));
    if (!allowed) {
      return json({ ok: false, error: "Forbidden." }, 403);
    }
  }

  const data = await photoStore().get("ref/" + photoId, { type: "arrayBuffer" }).catch(() => null);
  if (!data) {
    return json({ ok: false, error: "Photo binary not found." }, 404);
  }

  return new Response(data, {
    status: 200,
    headers: progressApiHeaders({
      "Content-Type": meta.contentType || "image/jpeg"
    })
  });
};

export const config = {
  path: "/api/progress/ref-photo"
};
