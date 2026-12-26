import { randomBytes } from "node:crypto";
import {
  auditProgress,
  authStore,
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireAdminSession,
  requireSession
} from "../lib/progress-auth.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns,
  photoStore
} from "../lib/progress-data.mjs";
import {
  TURN_ZONES,
  normalizeZoneId,
  projectReferencePhotos,
  propertyKey
} from "../lib/progress-zones.mjs";

const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

async function accountCanAccessProperty(account, property, store) {
  if (account.role === "admin") return true;
  const turns = await loadAllEnrichedTurns(store, { includeLegacy: true });
  const key = propertyKey(property);
  return turns.some((turn) => propertyKey(turn.property) === key && canAccountAccessTurn(account, turn));
}

export default async (req, context) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "DELETE") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }
  if (req.method !== "GET") {
    const csrf = rejectUntrustedMutation(req);
    if (csrf) return csrf;
  }

  const dStore = dataStore();

  if (req.method === "GET") {
    const auth = await requireSession(req);
    if (auth.error) return auth.error;
    const url = new URL(req.url);
    const property = cleanText(url.searchParams.get("property"), 200);
    if (!property) return json({ ok: false, error: "Property is required." }, 400);
    if (!(await accountCanAccessProperty(auth.session.account, property, dStore))) {
      return json({ ok: false, error: "Forbidden." }, 403);
    }
    const key = propertyKey(property);
    const rec = (await dStore.get("ref-photos:" + key, { type: "json" }).catch(() => null)) || {};
    return json({
      ok: true,
      property,
      propertyKey: key,
      zones: projectReferencePhotos(rec)
    });
  }

  const auth = await requireAdminSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;

  if (req.method === "DELETE") {
    const url = new URL(req.url);
    let property = cleanText(url.searchParams.get("property"), 200);
    let zone = normalizeZoneId(url.searchParams.get("zone"));
    if (!property || !zone) {
      try {
        const body = await req.json();
        property = property || cleanText(body?.property, 200);
        zone = zone || normalizeZoneId(body?.zone);
      } catch {}
    }
    if (!property || !zone) {
      return json({ ok: false, error: "Property and zone are required." }, 400);
    }
    const key = propertyKey(property);
    const rec = (await dStore.get("ref-photos:" + key, { type: "json" }).catch(() => null)) || { zones: {} };
    const current = rec.zones?.[zone];
    if (current?.id) {
      await photoStore().delete("ref/" + current.id).catch(() => {});
      await dStore.delete("ref-photo-meta:" + current.id).catch(() => {});
    }
    const zones = { ...(rec.zones || {}) };
    delete zones[zone];
    await dStore.setJSON("ref-photos:" + key, {
      version: 1,
      property,
      propertyKey: key,
      updatedAt: new Date().toISOString(),
      zones
    });
    await auditProgress(authStore(), {
      ...clientMeta(req, context),
      email: account.email,
      role: "admin",
      event: "admin_ref_photo_delete",
      result: "ok",
      target: key,
      detail: `zone=${zone}`
    });
    return json({ ok: true, property, zones: projectReferencePhotos({ zones }) });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const property = cleanText(body?.property, 200);
  const zone = normalizeZoneId(body?.zone);
  if (!property) return json({ ok: false, error: "Property is required." }, 400);
  if (!zone) {
    return json({
      ok: false,
      error: "Zone must be one of: " + TURN_ZONES.map((z) => z.label).join(", ") + "."
    }, 400);
  }

  const rawContentType = cleanText(body?.contentType, 40).toLowerCase();
  const ext = ALLOWED_TYPES.get(rawContentType);
  if (!ext) return json({ ok: false, error: "Supported photo formats: JPEG, PNG, or WebP." }, 400);
  const contentType = rawContentType === "image/jpg" ? "image/jpeg" : rawContentType;
  let b64 = String(body?.dataBase64 || "").trim();
  const commaIdx = b64.indexOf(",");
  if (b64.startsWith("data:") && commaIdx !== -1) b64 = b64.slice(commaIdx + 1);
  if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
    return json({ ok: false, error: "Invalid image data." }, 400);
  }
  const bytes = Buffer.from(b64, "base64");
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) {
    return json({ ok: false, error: "Photo must be under 2 MB." }, 400);
  }

  const key = propertyKey(property);
  const rec = (await dStore.get("ref-photos:" + key, { type: "json" }).catch(() => null)) || { zones: {} };
  const previous = rec.zones?.[zone];
  if (previous?.id) {
    await photoStore().delete("ref/" + previous.id).catch(() => {});
    await dStore.delete("ref-photo-meta:" + previous.id).catch(() => {});
  }

  const photoId = "ref-" + Date.now().toString(36) + "-" + randomBytes(4).toString("hex");
  const nowIso = new Date().toISOString();
  await photoStore().set("ref/" + photoId, bytes, {
    metadata: { propertyKey: key, zone, contentType }
  });
  await dStore.setJSON("ref-photo-meta:" + photoId, {
    id: photoId,
    property,
    propertyKey: key,
    zone,
    contentType
  });

  const zones = {
    ...(rec.zones || {}),
    [zone]: {
      id: photoId,
      zone,
      caption: cleanText(body?.caption, 160),
      contentType,
      updatedAt: nowIso,
      updatedAtAedt: formatAedt(nowIso),
      updatedBy: account.email
    }
  };
  await dStore.setJSON("ref-photos:" + key, {
    version: 1,
    property,
    propertyKey: key,
    updatedAt: nowIso,
    zones
  });

  await auditProgress(authStore(), {
    ...clientMeta(req, context),
    email: account.email,
    role: "admin",
    event: "admin_ref_photo_upsert",
    result: "ok",
    target: key,
    detail: `zone=${zone}`
  });

  return json({
    ok: true,
    property,
    propertyKey: key,
    zones: projectReferencePhotos({ zones })
  }, 201);
};

export const config = {
  path: "/api/progress/ref-photos"
};
