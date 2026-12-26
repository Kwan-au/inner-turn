import { createHash } from "node:crypto";

function sha256Hex(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function cleanText(raw, maxLen = 240) {
  return String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export const TURN_ZONES = Object.freeze([
  { id: "kitchen", label: "Kitchen" },
  { id: "bathroom", label: "Bathroom" },
  { id: "bedrooms", label: "Bedrooms / Linens" },
  { id: "living", label: "Living" },
  { id: "final", label: "Final Walkthrough" }
]);

export const REQUIRED_ZONE_IDS = Object.freeze(TURN_ZONES.map((z) => z.id));

export const ZONE_CHECKLIST_ITEMS = Object.freeze([
  { id: "kitchen_surfaces", zone: "kitchen", label: "Kitchen benches, sink, and appliances reset", required: true },
  { id: "kitchen_bins", zone: "kitchen", label: "Kitchen bins emptied and consumables checked", required: true },
  { id: "bath_reset", zone: "bathroom", label: "Bathrooms cleaned, restocked, and guest-ready", required: true },
  { id: "bath_floors", zone: "bathroom", label: "Bathroom floors, mirrors, and fittings finished", required: true },
  { id: "linen_stripped", zone: "bedrooms", label: "Used linen stripped and fresh beds made", required: true },
  { id: "beds_ready", zone: "bedrooms", label: "Bedrooms reset to guest-ready standard", required: true },
  { id: "living_reset", zone: "living", label: "Living areas vacuumed, tidied, and reset", required: true },
  { id: "living_surfaces", zone: "living", label: "Living surfaces wiped and rubbish removed", required: true },
  { id: "access_verified", zone: "final", label: "Access, keys, and door code verified", required: true },
  { id: "locked_keys", zone: "final", label: "Property locked and keys / used linen returned", required: true },
  { id: "photo_pack", zone: "final", label: "Zone photo pack uploaded for every required area", required: true }
]);

export const ISSUE_CATEGORIES = Object.freeze([
  "Damage",
  "Stain",
  "Missing item",
  "Low stock",
  "Maintenance"
]);

export const ISSUE_SEVERITIES = Object.freeze(["Low", "Medium", "High"]);

export function normalizeZoneId(raw) {
  const value = cleanText(raw, 40).toLowerCase().replace(/[^a-z]/g, "");
  if (value === "bedroom" || value === "linen" || value === "linens" || value === "bedroomslinens") return "bedrooms";
  if (value === "finalwalkthrough" || value === "walkthrough") return "final";
  return REQUIRED_ZONE_IDS.includes(value) ? value : "";
}

export function zoneLabel(zoneId) {
  const found = TURN_ZONES.find((z) => z.id === zoneId);
  return found ? found.label : "";
}

export function propertyKey(property) {
  const normalized = cleanText(property, 200).toLowerCase();
  return normalized ? sha256Hex(normalized).slice(0, 24) : "";
}

export function requiredChecklistIds() {
  return ZONE_CHECKLIST_ITEMS.filter((item) => item.required).map((item) => item.id);
}

export function evaluateCompletionGate(turn, checklistItems = {}) {
  const photos = Array.isArray(turn?.photos) ? turn.photos : [];
  const missingZones = REQUIRED_ZONE_IDS.filter((zoneId) => !photos.some((p) => p && p.zone === zoneId));
  const items = checklistItems && typeof checklistItems === "object" ? checklistItems : {};
  const missingChecklist = requiredChecklistIds().filter((id) => items[id] !== true);
  const missingZoneLabels = missingZones.map((id) => zoneLabel(id));
  return {
    requiredZones: TURN_ZONES.map((z) => ({ id: z.id, label: z.label })),
    missingZones,
    missingZoneLabels,
    missingChecklist,
    canComplete: missingZones.length === 0 && missingChecklist.length === 0
  };
}

export function projectIssueForAccount(issue, account) {
  if (!issue || !account) return null;
  const base = {
    id: issue.id,
    turnId: issue.turnId,
    category: issue.category,
    severity: issue.severity || "",
    note: issue.note || "",
    createdAt: issue.createdAt || "",
    createdAtAedt: issue.createdAtAedt || "",
    photoUrl: issue.photoId ? `/api/progress/issue-photo?id=${encodeURIComponent(issue.photoId)}` : "",
    hasPhoto: Boolean(issue.photoId)
  };

  if (account.role === "manager") {
    return base;
  }

  if (account.role === "cleaner") {
    return {
      ...base,
      reportedByName: issue.reportedByName || "",
      reportedByRole: "cleaner"
    };
  }

  return {
    ...base,
    photoId: issue.photoId || "",
    reportedByName: issue.reportedByName || "",
    reportedByEmail: issue.reportedByEmail || "",
    reportedByRole: issue.reportedByRole || "",
    property: issue.property || ""
  };
}

export function projectReferencePhotos(record) {
  const zones = {};
  for (const zone of TURN_ZONES) {
    const row = record?.zones?.[zone.id];
    if (row && row.id) {
      zones[zone.id] = {
        id: row.id,
        zone: zone.id,
        label: zone.label,
        caption: cleanText(row.caption, 160),
        contentType: cleanText(row.contentType, 40),
        updatedAt: cleanText(row.updatedAt, 40),
        updatedAtAedt: cleanText(row.updatedAtAedt, 60),
        url: `/api/progress/ref-photo?id=${encodeURIComponent(row.id)}`
      };
    } else {
      zones[zone.id] = null;
    }
  }
  return zones;
}
