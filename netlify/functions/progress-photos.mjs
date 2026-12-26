import { randomBytes } from "node:crypto";
import { json, requireSession } from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns,
  photoStore
} from "../lib/progress-data.mjs";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PHOTO_BYTES = 3.5 * 1024 * 1024; // 3.5 MB
const MAX_PHOTOS_PER_TURN = 30;

function stripDataUrlPrefix(b64) {
  const s = String(b64 || "").trim();
  const comma = s.indexOf(",");
  if (s.startsWith("data:") && comma !== -1) return s.slice(comma + 1);
  return s;
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "DELETE") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;
  const dStore = dataStore();
  const pStore = photoStore();

  const url = new URL(req.url);

  if (req.method === "GET") {
    const turnId = cleanText(url.searchParams.get("turnId"), 80);
    if (!turnId) return json({ ok: false, error: "Missing turnId." }, 400);

    const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
    const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
    if (!turn) return json({ ok: false, error: "Turn not found." }, 404);
    if (!canAccountAccessTurn(account, turn)) {
      return json({ ok: false, error: "Forbidden." }, 403);
    }

    return json({
      ok: true,
      turnId: turn.id,
      photos: turn.photos || []
    });
  }

  if (req.method === "POST") {
    if (account.role !== "admin" && account.role !== "cleaner") {
      return json({ ok: false, error: "Only the assigned cleaner or Inner Turn desk can upload photo-pack images." }, 403);
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    const turnId = cleanText(body?.turnId, 80);
    const caption = cleanText(body?.caption, 160);
    const contentType = cleanText(body?.contentType, 40).toLowerCase();
    const rawB64 = stripDataUrlPrefix(body?.dataBase64);

    if (!turnId || !rawB64) {
      return json({ ok: false, error: "turnId and image data are required." }, 400);
    }
    if (!ALLOWED_MIME.has(contentType)) {
      return json({ ok: false, error: "Only JPEG, PNG, or WebP images are supported." }, 400);
    }

    const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
    const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
    if (!turn) return json({ ok: false, error: "Turn not found." }, 404);

    if (account.role === "cleaner" && normalizeEmail(turn.cleanerEmail) !== account.email) {
      return json({ ok: false, error: "You are not assigned to this turn." }, 403);
    }

    let bytes;
    try {
      bytes = Buffer.from(rawB64, "base64");
    } catch {
      return json({ ok: false, error: "Invalid base64 image payload." }, 400);
    }
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) {
      return json({ ok: false, error: "Image must be between 1 byte and 3.5 MB." }, 400);
    }

    const existingRec = (await dStore.get("photos:" + turn.id, { type: "json" }).catch(() => null)) || { photos: [] };
    const list = Array.isArray(existingRec.photos) ? existingRec.photos : [];
    if (list.length >= MAX_PHOTOS_PER_TURN) {
      return json({ ok: false, error: `Maximum ${MAX_PHOTOS_PER_TURN} photos per turn reached.` }, 400);
    }

    const photoId = "ph-" + Date.now().toString(36) + "-" + randomBytes(6).toString("hex");
    const nowIso = new Date().toISOString();
    const nowAedt = formatAedt(nowIso);

    const meta = {
      id: photoId,
      turnId: turn.id,
      caption,
      contentType,
      bytes: bytes.length,
      uploadedAt: nowIso,
      uploadedAtAedt: nowAedt,
      uploadedByEmail: account.email,
      uploadedByName: account.name || account.email,
      uploadedByRole: account.role
    };

    // Store binary in progress-photos Blobs store and metadata index in progress-data
    await pStore.set("img/" + photoId, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    await dStore.setJSON("photo-meta:" + photoId, meta);
    list.push(meta);
    await dStore.setJSON("photos:" + turn.id, { turnId: turn.id, photos: list });

    return json({
      ok: true,
      photo: {
        id: meta.id,
        turnId: meta.turnId,
        caption: meta.caption,
        contentType: meta.contentType,
        uploadedAt: meta.uploadedAt,
        uploadedAtAedt: meta.uploadedAtAedt,
        uploadedByName: meta.uploadedByName,
        uploadedByRole: meta.uploadedByRole,
        url: `/api/progress/photo?id=${encodeURIComponent(meta.id)}`
      }
    }, 201);
  }

  // DELETE
  const photoId = cleanText(url.searchParams.get("id"), 80);
  if (!photoId) return json({ ok: false, error: "Missing photo id." }, 400);

  const meta = await dStore.get("photo-meta:" + photoId, { type: "json" }).catch(() => null);
  if (!meta) return json({ ok: false, error: "Photo not found." }, 404);

  if (account.role !== "admin" && normalizeEmail(meta.uploadedByEmail) !== account.email) {
    return json({ ok: false, error: "Forbidden." }, 403);
  }

  await pStore.delete("img/" + photoId).catch(() => {});
  await dStore.delete("photo-meta:" + photoId).catch(() => {});

  const existingRec = (await dStore.get("photos:" + meta.turnId, { type: "json" }).catch(() => null)) || { photos: [] };
  const nextList = (Array.isArray(existingRec.photos) ? existingRec.photos : []).filter((p) => p.id !== photoId);
  await dStore.setJSON("photos:" + meta.turnId, { turnId: meta.turnId, photos: nextList });

  return json({ ok: true, deletedId: photoId, turnId: meta.turnId });
};

export const config = {
  path: "/api/progress/photos"
};
