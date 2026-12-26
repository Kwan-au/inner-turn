import { randomBytes } from "node:crypto";
import { json, rejectUntrustedMutation, requireSession } from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns,
  photoStore
} from "../lib/progress-data.mjs";
import { sendDeskAlert } from "../lib/progress-notify.mjs";
import { normalizeZoneId } from "../lib/progress-zones.mjs";

const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);

const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB after client-side resize/compress
const MAX_PHOTOS_PER_TURN = 24;

export default async (req) => {
  if (req.method !== "POST" && req.method !== "DELETE") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }
  const csrf = rejectUntrustedMutation(req);
  if (csrf) return csrf;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;

  if (account.role !== "admin" && account.role !== "cleaner") {
    return json({ ok: false, error: "Only the assigned cleaner or Inner Turn desk can upload or remove photos." }, 403);
  }

  const dStore = dataStore();
  const pStore = photoStore();

  if (req.method === "POST") {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    const turnId = cleanText(body?.turnId, 80);
    const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
    const turn = turns.find((t) => t.id === turnId || t.domTurnId === turnId);
    if (!turn) {
      return json({ ok: false, error: "Turn not found." }, 404);
    }
    if (account.role === "cleaner" && normalizeEmail(turn.cleanerEmail) !== account.email) {
      return json({ ok: false, error: "You can only upload photos for turns assigned to your account." }, 403);
    }

    // Optional batch summary alert fallback (if last photo in batch failed while earlier ones succeeded)
    if (body?.action === "batch-summary") {
      const batchCount = Math.max(1, Math.min(24, Number(body?.batchCount) || 1));
      if (account.role === "cleaner") {
        await sendDeskAlert({
          subject: `Photo pack uploaded (${batchCount} ${batchCount === 1 ? "photo" : "photos"}): ${turn.property}`,
          replyTo: account.email,
          lines: [
            `Uploaded: ${batchCount} ${batchCount === 1 ? "photo" : "photos"}`,
            `Property: ${turn.property}`,
            `Date & Window: ${turn.date} · ${turn.window || "Any time"}`,
            `Cleaner: ${account.name || account.email} (${account.company || "Cleaner"}) <${account.email}>`
          ]
        });
      }
      return json({ ok: true, notified: true });
    }

    const caption = cleanText(body?.caption, 160);
    const zone = normalizeZoneId(body?.zone);
    const rawContentType = cleanText(body?.contentType, 40).toLowerCase();
    const ext = ALLOWED_TYPES.get(rawContentType);
    if (!ext) {
      return json({ ok: false, error: "Supported photo formats: JPEG, PNG, or WebP." }, 400);
    }
    const contentType = rawContentType === "image/jpg" ? "image/jpeg" : rawContentType;

    let b64 = String(body?.dataBase64 || "").trim();
    const commaIdx = b64.indexOf(",");
    if (b64.startsWith("data:") && commaIdx !== -1) {
      b64 = b64.slice(commaIdx + 1);
    }
    if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
      return json({ ok: false, error: "Invalid image data." }, 400);
    }

    const bytes = Buffer.from(b64, "base64");
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) {
      return json({ ok: false, error: "Photo must be under 2 MB (please retry or pick a smaller image)." }, 400);
    }

    const metaKey = "photos:" + turn.id;
    const existing = (await dStore.get(metaKey, { type: "json" }).catch(() => null)) || { photos: [] };
    const photos = Array.isArray(existing.photos) ? existing.photos : [];
    if (photos.length >= MAX_PHOTOS_PER_TURN) {
      return json({ ok: false, error: `Maximum ${MAX_PHOTOS_PER_TURN} photos per turn reached.` }, 400);
    }

    const photoId = "ph-" + Date.now().toString(36) + "-" + randomBytes(5).toString("hex");
    const nowIso = new Date().toISOString();
    const nowAedt = formatAedt(nowIso);

    await pStore.set(photoId, bytes, {
      metadata: {
        turnId: turn.id,
        contentType,
        zone,
        uploadedAt: nowIso,
        uploadedByEmail: account.email
      }
    });
    await pStore.set("img/" + photoId, bytes, {
      metadata: {
        turnId: turn.id,
        contentType,
        zone,
        uploadedAt: nowIso,
        uploadedByEmail: account.email
      }
    });

    const record = {
      id: photoId,
      turnId: turn.id,
      caption,
      zone,
      contentType,
      bytes: bytes.length,
      uploadedAt: nowIso,
      uploadedAtAedt: nowAedt,
      uploadedByEmail: account.email,
      uploadedByName: account.name || account.email,
      uploadedByRole: account.role
    };

    await dStore.setJSON("photo-meta:" + photoId, {
      id: photoId,
      turnId: turn.id,
      contentType,
      zone,
      uploadedAt: nowIso
    });

    photos.push(record);
    await dStore.setJSON(metaKey, {
      version: 1,
      turnId: turn.id,
      updatedAt: nowIso,
      photos
    });

    // Notify desk once per single upload or once at end of a multi-photo batch
    const shouldNotify = body?.notifyDesk !== false;
    const batchCount = Math.max(1, Math.min(24, Number(body?.batchCount) || 1));
    if (shouldNotify && account.role === "cleaner") {
      await sendDeskAlert({
        subject: `Photo pack uploaded (${batchCount} ${batchCount === 1 ? "photo" : "photos"}): ${turn.property}`,
        replyTo: account.email,
        lines: [
          `Uploaded: ${batchCount} ${batchCount === 1 ? "photo" : "photos"} (total on turn: ${photos.length})`,
          `Property: ${turn.property}`,
          `Date & Window: ${turn.date} · ${turn.window || "Any time"}`,
          `Cleaner: ${account.name || account.email} (${account.company || "Cleaner"}) <${account.email}>`,
          caption ? `Caption: ${caption}` : ""
        ].filter(Boolean)
      });
    }

    return json({
      ok: true,
      photo: {
        ...record,
        url: `/api/progress/photo?id=${encodeURIComponent(photoId)}`
      },
      photoCount: photos.length
    }, 201);
  }

  // DELETE
  const url = new URL(req.url);
  let photoId = cleanText(url.searchParams.get("id"), 80);
  if (!photoId) {
    try {
      const body = await req.json();
      photoId = cleanText(body?.id, 80);
    } catch {}
  }
  if (!photoId) {
    return json({ ok: false, error: "Photo id is required." }, 400);
  }

  const blobMeta = await pStore.getMetadata(photoId).catch(() => null);
  const turnId = cleanText(blobMeta?.metadata?.turnId, 80);
  if (!turnId) {
    return json({ ok: false, error: "Photo not found." }, 404);
  }

  const turns = await loadAllEnrichedTurns(dStore, { includeLegacy: true });
  const turn = turns.find((t) => t.id === turnId);
  if (!turn) {
    return json({ ok: false, error: "Associated turn not found." }, 404);
  }
  if (account.role === "cleaner" && normalizeEmail(turn.cleanerEmail) !== account.email) {
    return json({ ok: false, error: "You can only remove photos from your own assigned turns." }, 403);
  }

  await pStore.delete(photoId).catch(() => {});
  await pStore.delete("img/" + photoId).catch(() => {});
  await dStore.delete("photo-meta:" + photoId).catch(() => {});
  const metaKey = "photos:" + turn.id;
  const existing = (await dStore.get(metaKey, { type: "json" }).catch(() => null)) || { photos: [] };
  const nextPhotos = (Array.isArray(existing.photos) ? existing.photos : []).filter((p) => p.id !== photoId);
  await dStore.setJSON(metaKey, {
    version: 1,
    turnId: turn.id,
    updatedAt: new Date().toISOString(),
    photos: nextPhotos
  });

  return json({ ok: true, deletedId: photoId, photoCount: nextPhotos.length });
};

export const config = {
  path: "/api/progress/photos"
};
