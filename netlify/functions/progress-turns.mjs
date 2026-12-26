import { json, requireSession } from "../lib/progress-auth.mjs";
import {
  dataStore,
  loadAllEnrichedTurns,
  projectTurnForAccount
} from "../lib/progress-data.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const account = auth.session.account;
  const store = dataStore();

  const allTurns = await loadAllEnrichedTurns(store, { includeLegacy: true });
  const visible = allTurns
    .map((t) => projectTurnForAccount(t, account))
    .filter(Boolean);

  // Sort by dateIso ascending, then id
  visible.sort((a, b) => {
    const da = a.dateIso || "9999-99-99";
    const db = b.dateIso || "9999-99-99";
    if (da !== db) return da.localeCompare(db);
    return String(a.id).localeCompare(String(b.id));
  });

  const upcoming = visible.filter((t) => !t.isPast);
  const past = visible.filter((t) => t.isPast);

  return json({
    ok: true,
    role: account.role,
    email: account.email,
    name: account.name,
    company: account.company,
    counts: {
      total: visible.length,
      upcoming: upcoming.length,
      past: past.length,
      started: visible.filter((t) => t.status === "Started").length,
      complete: visible.filter((t) => t.status === "Complete").length
    },
    turns: visible
  });
};

export const config = {
  path: "/api/progress/turns"
};
