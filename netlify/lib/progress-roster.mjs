// Shared on-file roster and route-isolation policy for /progress/* dashboards.
// Pure ES module (no Node-only APIs) so both Netlify Edge Functions (Deno) and Netlify Functions (Node) can import it.

export const DYNAMIC_MANAGERS_BLOB_KEY = "roster:dynamic-managers";

export const ACCOUNTS = Object.freeze([
  // Admin — Inner Turn Desk (full /progress/* access including /progress/on-file.html)
  {
    email: "desk@innerturn.com.au",
    name: "Kwan J Ajak",
    company: "Inner Turn Desk",
    role: "admin",
    home: "/progress/on-file.html",
    routes: ["*"],
    dashboards: [
      { path: "/progress/on-file.html", title: "Managers & Cleaners on File (Internal Directory)", note: "Desk-only directory" },
      { path: "/progress/kttc-jan-2027.html", title: "Keys to The Castle — Manager Dashboard", note: "1–2 Jan 2027 · 6 properties" },
      { path: "/progress/kttc-fri-1jan-ricky.html", title: "Fri 1 Jan Cleaner Job Sheet — Ricky", note: "Eco Quick Clean · 3 turns" },
      { path: "/progress/kttc-sat-2jan-corey.html", title: "Sat 2 Jan Cleaner Job Sheet — Corey & Anna", note: "Sparkling Cleaning · 3 turns" }
    ]
  },
  {
    email: "kwan.ajak87@gmail.com",
    name: "Kwan J Ajak",
    company: "Inner Turn Desk",
    role: "admin",
    home: "/progress/on-file.html",
    routes: ["*"],
    dashboards: [
      { path: "/progress/on-file.html", title: "Managers & Cleaners on File (Internal Directory)", note: "Desk-only directory" },
      { path: "/progress/kttc-jan-2027.html", title: "Keys to The Castle — Manager Dashboard", note: "1–2 Jan 2027 · 6 properties" },
      { path: "/progress/kttc-fri-1jan-ricky.html", title: "Fri 1 Jan Cleaner Job Sheet — Ricky", note: "Eco Quick Clean · 3 turns" },
      { path: "/progress/kttc-sat-2jan-corey.html", title: "Sat 2 Jan Cleaner Job Sheet — Corey & Anna", note: "Sparkling Cleaning · 3 turns" }
    ]
  },

  // Confirmed Managers on file
  {
    email: "ryan@whelan.tc",
    name: "Ryan Whelan",
    company: "Keys to The Castle",
    role: "manager",
    home: "/progress/kttc-jan-2027.html",
    routes: ["/progress/kttc-jan-2027.html"],
    dashboards: [
      { path: "/progress/kttc-jan-2027.html", title: "Keys to The Castle — 1–2 Jan Changeover Progress", note: "6 confirmed properties · Fri 1 Jan & Sat 2 Jan 2027" }
    ]
  },

  // Confirmed Cleaners on file
  {
    email: "info@ecoquickclean.com.au",
    name: "Ricky",
    company: "Eco Quick Clean",
    role: "cleaner",
    home: "/progress/kttc-fri-1jan-ricky.html",
    routes: ["/progress/kttc-fri-1jan-ricky.html"],
    dashboards: [
      { path: "/progress/kttc-fri-1jan-ricky.html", title: "Fri 1 Jan 2027 — Cleaner Job Sheet", note: "3 confirmed turns · Collingwood, Carlton, South Yarra" }
    ]
  },
  {
    email: "hello@sparklingcleaningservices.com.au",
    name: "Corey Le & Anna",
    company: "Sparkling Cleaning Services",
    role: "cleaner",
    home: "/progress/kttc-sat-2jan-corey.html",
    routes: ["/progress/kttc-sat-2jan-corey.html"],
    dashboards: [
      { path: "/progress/kttc-sat-2jan-corey.html", title: "Sat 2 Jan 2027 — Cleaner Job Sheet", note: "3 confirmed turns · Southbank, South Yarra" }
    ]
  },
  {
    email: "dean@kleenprofessionalservices.com",
    name: "Dean Whitten",
    company: "Kleen Professional Services",
    role: "cleaner",
    home: "/progress/portal.html",
    routes: [],
    dashboards: []
  },
  {
    email: "paidaustralia@prestinecleaningservices.com.au",
    name: "Saye Brooks",
    company: "Prestine Cleaning Services",
    role: "cleaner",
    home: "/progress/portal.html",
    routes: [],
    dashboards: []
  },
  {
    email: "admin@ontimebeyondclean.com.au",
    name: "John Kalu",
    company: "OnTime Beyond Clean",
    role: "cleaner",
    home: "/progress/portal.html",
    routes: [],
    dashboards: []
  },
  {
    email: "dreamcleanwarrnambool@outlook.com",
    name: "Jordan Collins",
    company: "Dream Clean",
    role: "cleaner",
    home: "/progress/portal.html",
    routes: [],
    dashboards: []
  }
]);

const ACCOUNT_MAP = new Map(ACCOUNTS.map((a) => [a.email.toLowerCase(), a]));

export const STATIC_ADMIN_EMAILS = new Set(
  ACCOUNTS.filter((a) => a.role === "admin").map((a) => a.email.toLowerCase())
);

export const STATIC_CLEANER_EMAILS = new Set(
  ACCOUNTS.filter((a) => a.role === "cleaner").map((a) => a.email.toLowerCase())
);

export const STATIC_CLEANER_ROUTES = new Set(
  ACCOUNTS.filter((a) => a.role === "cleaner").flatMap((a) => a.routes || [])
);

const DISALLOWED_MANAGER_PATHS = new Set([
  "/progress/on-file.html",
  "/progress/login.html",
  "/progress/reset.html"
]);

const SAFE_DASHBOARD_PATH_RE = /^\/progress\/[a-z0-9][a-z0-9-]*\.html$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(raw) {
  return String(raw || "").trim().toLowerCase().slice(0, 200);
}

export function isValidEmail(raw) {
  const email = normalizeEmail(raw);
  return email.length >= 5 && email.length <= 200 && EMAIL_RE.test(email);
}

export function isStaticAdminEmail(rawEmail) {
  return STATIC_ADMIN_EMAILS.has(normalizeEmail(rawEmail));
}

export function isStaticCleanerEmail(rawEmail) {
  return STATIC_CLEANER_EMAILS.has(normalizeEmail(rawEmail));
}

export function validateManagerDashboardPath(rawPath) {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed || trimmed === "/progress/portal.html" || trimmed === "/progress/portal") {
    return { ok: true, path: "" };
  }
  if (trimmed.length > 120 || !SAFE_DASHBOARD_PATH_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Dashboard path must match /progress/<lowercase-slug>.html (letters, numbers, hyphens only), or leave blank for Portal home."
    };
  }
  if (DISALLOWED_MANAGER_PATHS.has(trimmed)) {
    return {
      ok: false,
      error: "That path is reserved for desk or authentication pages and cannot be assigned to a manager."
    };
  }
  if (STATIC_CLEANER_ROUTES.has(trimmed)) {
    return {
      ok: false,
      error: "That path belongs to an existing cleaner job sheet and cannot be assigned to a manager."
    };
  }
  return { ok: true, path: trimmed };
}

function cleanText(raw, maxLen) {
  return String(raw || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function sanitizeDynamicManagerRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const email = normalizeEmail(raw.email);
  if (!isValidEmail(email)) return null;
  if (isStaticAdminEmail(email) || isStaticCleanerEmail(email)) return null;

  const name = cleanText(raw.name, 120);
  const company = cleanText(raw.company, 140);
  const confirmationRef = cleanText(raw.confirmationRef, 300);
  if (!name || !company || !confirmationRef) return null;

  const pathCheck = validateManagerDashboardPath(raw.dashboardPath);
  const dashboardPath = pathCheck.ok ? pathCheck.path : "";

  return {
    email,
    name,
    company,
    phone: cleanText(raw.phone, 40),
    suburbs: cleanText(raw.suburbs, 240),
    lotSummary: cleanText(raw.lotSummary, 300),
    confirmationRef,
    dashboardPath,
    role: "manager",
    addedAt: cleanText(raw.addedAt, 40),
    addedBy: normalizeEmail(raw.addedBy),
    updatedAt: cleanText(raw.updatedAt, 40),
    updatedBy: normalizeEmail(raw.updatedBy),
    setupEmailSentAt: cleanText(raw.setupEmailSentAt, 40)
  };
}

export function listDynamicManagers(rawBlobData) {
  const arr = Array.isArray(rawBlobData)
    ? rawBlobData
    : Array.isArray(rawBlobData?.managers)
      ? rawBlobData.managers
      : [];
  const seen = new Map();
  for (const item of arr) {
    const clean = sanitizeDynamicManagerRecord(item);
    if (clean) seen.set(clean.email, clean);
  }
  return Array.from(seen.values());
}

export function buildDynamicManagerAccount(rawRecord) {
  const rec = sanitizeDynamicManagerRecord(rawRecord);
  if (!rec) return null;

  const hasDedicated = Boolean(rec.dashboardPath);
  const home = hasDedicated ? rec.dashboardPath : "/progress/portal.html";
  const routes = hasDedicated ? [rec.dashboardPath] : [];
  const dashboards = hasDedicated
    ? [
        {
          path: rec.dashboardPath,
          title: `${rec.company} — Manager Dashboard`,
          note: rec.lotSummary || rec.confirmationRef || "Confirmed manager dashboard"
        }
      ]
    : [];

  return {
    email: rec.email,
    name: rec.name,
    company: rec.company,
    role: "manager",
    home,
    routes,
    dashboards,
    source: "dynamic",
    phone: rec.phone,
    suburbs: rec.suburbs,
    lotSummary: rec.lotSummary,
    confirmationRef: rec.confirmationRef,
    dashboardPath: rec.dashboardPath,
    addedAt: rec.addedAt,
    addedBy: rec.addedBy,
    updatedAt: rec.updatedAt,
    updatedBy: rec.updatedBy,
    setupEmailSentAt: rec.setupEmailSentAt
  };
}

export function mergeDynamicManagers(dynamicRecords) {
  const merged = new Map(ACCOUNT_MAP);
  const list = listDynamicManagers(dynamicRecords);
  for (const rec of list) {
    // Never allow overriding static admin or static cleaner accounts
    if (STATIC_ADMIN_EMAILS.has(rec.email) || STATIC_CLEANER_EMAILS.has(rec.email)) {
      continue;
    }
    const dynAccount = buildDynamicManagerAccount(rec);
    if (!dynAccount) continue;

    const existing = merged.get(rec.email);
    if (existing && existing.role === "manager") {
      // Preserve any static routes alongside new dynamic dashboard path
      const routeSet = new Set([...(existing.routes || []), ...(dynAccount.routes || [])]);
      const dashboardsByPath = new Map();
      for (const d of existing.dashboards || []) dashboardsByPath.set(d.path, d);
      for (const d of dynAccount.dashboards || []) {
        if (!dashboardsByPath.has(d.path)) dashboardsByPath.set(d.path, d);
      }
      const dashboards = Array.from(dashboardsByPath.values());
      const routes = Array.from(routeSet);
      merged.set(rec.email, {
        ...existing,
        ...dynAccount,
        role: "manager",
        home: dynAccount.dashboardPath || existing.home || "/progress/portal.html",
        routes,
        dashboards
      });
    } else if (!existing) {
      merged.set(rec.email, dynAccount);
    }
  }
  return merged;
}

export function getAccount(rawEmail, dynamicRecords = null) {
  const email = normalizeEmail(rawEmail);
  if (!email) return null;
  if (STATIC_ADMIN_EMAILS.has(email) || STATIC_CLEANER_EMAILS.has(email)) {
    return ACCOUNT_MAP.get(email) || null;
  }
  if (dynamicRecords) {
    const merged = mergeDynamicManagers(dynamicRecords);
    return merged.get(email) || null;
  }
  return ACCOUNT_MAP.get(email) || null;
}

export function normalizeProgressPath(rawPath) {
  let p = String(rawPath || "").trim();
  if (!p.startsWith("/progress/")) return "";
  // Strip query/hash if passed accidentally
  const cut = p.search(/[?#]/);
  if (cut !== -1) p = p.slice(0, cut);
  // Prevent path traversal or double slashes
  if (p.includes("..") || p.includes("//") || p.includes("\\")) return "";
  return p;
}

export function canAccessPath(account, rawPath) {
  if (!account) return false;
  const p = normalizeProgressPath(rawPath);
  if (!p) return false;
  // Portal home is accessible to every authenticated on-file user
  if (p === "/progress/portal.html" || p === "/progress/portal") return true;
  if (account.role === "admin" && account.routes.includes("*")) return true;
  // Dynamically added managers can NEVER access on-file.html or admin paths
  if (p === "/progress/on-file.html") return false;
  return Array.isArray(account.routes) && account.routes.includes(p);
}

export function safeRedirectFor(account, requestedNext) {
  if (!account) return "/progress/login.html";
  const next = normalizeProgressPath(requestedNext);
  if (next && next !== "/progress/login.html" && next !== "/progress/reset.html" && canAccessPath(account, next)) {
    return next;
  }
  return account.home || "/progress/portal.html";
}
