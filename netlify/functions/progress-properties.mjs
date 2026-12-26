import {
  auditProgress,
  authStore,
  clientMeta,
  json,
  rejectUntrustedMutation,
  requireSession
} from "../lib/progress-auth.mjs";
import { normalizeEmail } from "../lib/progress-roster.mjs";
import {
  canAccountAccessTurn,
  cleanText,
  dataStore,
  formatAedt,
  loadAllEnrichedTurns
} from "../lib/progress-data.mjs";
import {
  loadSopRecord,
  projectSopForAccount,
  saveSopRecord
} from "../lib/progress-phase3.mjs";
import { propertyKey } from "../lib/progress-zones.mjs";

async function visibleProperties(account, store) {
  const turns = await loadAllEnrichedTurns(store, { includeLegacy: true });
  const map = new Map();
  for (const turn of turns) {
    if (!canAccountAccessTurn(account, turn)) continue;
    const key = propertyKey(turn.property);
    if (!key) continue;
    const owner = normalizeEmail(turn.managerEmail);
    const mapKey = owner + "|" + key;
    if (!map.has(mapKey)) {
      map.set(mapKey, {
        property: turn.property,
        propertyKey: key,
        managerEmail: owner,
        suburb: turn.suburb || "",
        referencePhotos: turn.referencePhotos || {}
      });
    }
  }
  return Array.from(map.values());
}

function canEditProperty(account, propertyRow) {
  if (!account || !propertyRow) return false;
  if (account.role === "admin") return true;
  if (account.role === "manager") {
    return normalizeEmail(propertyRow.managerEmail) === normalizeEmail(account.email);
  }
  return false;
}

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
  if (account.role === "cleaner") {
    return json({ ok: false, error: "Standing property notes are shown on assigned turns only." }, 403);
  }
  if (account.role !== "manager" && account.role !== "admin") {
    return json({ ok: false, error: "Forbidden." }, 403);
  }

  const store = dataStore();
  const properties = await visibleProperties(account, store);

  if (req.method === "GET") {
    const url = new URL(req.url);
    const wanted = cleanText(url.searchParams.get("property"), 200);
    const rows = [];
    for (const row of properties) {
      if (wanted && propertyKey(wanted) !== row.propertyKey) continue;
      const sop = await loadSopRecord(row.managerEmail, row.property);
      rows.push({
        property: row.property,
        propertyKey: row.propertyKey,
        suburb: row.suburb,
        managerEmail: account.role === "admin" ? row.managerEmail : undefined,
        sop: projectSopForAccount(
          sop || {
            property: row.property,
            propertyKey: row.propertyKey,
            managerEmail: row.managerEmail,
            accessInstructions: "",
            parkingLiftNotes: "",
            ownersCorpRules: "",
            linenSetup: ""
          },
          account,
          row.referencePhotos
        )
      });
    }
    if (wanted && !rows.length) {
      return json({ ok: false, error: "Forbidden." }, 403);
    }
    return json({ ok: true, properties: rows });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const property = cleanText(body?.property, 200);
  if (!property) return json({ ok: false, error: "Property is required." }, 400);
  const match = properties.find((row) => propertyKey(row.property) === propertyKey(property));
  if (!match || !canEditProperty(account, match)) {
    return json({ ok: false, error: "You can only update standing notes for your own properties." }, 403);
  }

  const nowIso = new Date().toISOString();
  const saved = await saveSopRecord({
    property: match.property,
    propertyKey: match.propertyKey,
    managerEmail: match.managerEmail,
    accessInstructions: body?.accessInstructions,
    parkingLiftNotes: body?.parkingLiftNotes,
    ownersCorpRules: body?.ownersCorpRules,
    linenSetup: body?.linenSetup,
    updatedAt: nowIso,
    updatedAtAedt: formatAedt(nowIso),
    updatedByName: account.name || account.email,
    updatedByRole: account.role
  });
  if (!saved) {
    return json({ ok: false, error: "Could not save standing property notes." }, 500);
  }

  await auditProgress(authStore(), {
    ...clientMeta(req, context),
    email: account.email,
    role: account.role,
    event: "property_sop_update",
    result: "ok",
    target: match.propertyKey,
    detail: `property=${match.property}`
  });

  return json({
    ok: true,
    property: match.property,
    sop: projectSopForAccount(saved, account, match.referencePhotos)
  });
};

export const config = {
  path: "/api/progress/properties"
};
