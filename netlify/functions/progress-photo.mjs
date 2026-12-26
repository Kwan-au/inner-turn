import { json, progressApiHeaders, requireSession } from "../lib/progress-auth.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  loadAllEnrichedTurns,
  photoStore
} from "../lib/progress-data.mjs";

async function resolvePhotoMeta(dStore, photoId) {
  const direct = await dStore.get("photo-meta:" + photoId, { type: "json" }).catch(() => null);
  if (direct?.turnId) return direct;

  const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
  for (const turn of turns) {
    const photo = (Array.isArray(turn.photos) ? turn.photos : []).find((p) => p.id === photoId);
    if (photo) {
      return {
        id: photoId,
        turnId: turn.id,
        contentType: photo.contentType || "image/jpeg",
        zone: photo.zone || ""
      };
    }
  }
  return null;
}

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
  const meta = await resolvePhotoMeta(dStore, photoId);
  if (!meta || !meta.turnId) {
    return json({ ok: false, error: "Photo not found." }, 404);
  }

  const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
  const turn = turns.find((t) => t.id === meta.turnId);
  if (!turn || !canAccountAccessTurn(account, turn)) {
    return json({ ok: false, error: "Forbidden." }, 403);
  }

  const pStore = photoStore();
  const data = (await pStore.get("img/" + photoId, { type: "arrayBuffer" }).catch(() => null))
    || (await pStore.get(photoId, { type: "arrayBuffer" }).catch(() => null));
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
  path: "/api/progress/photo"
};
