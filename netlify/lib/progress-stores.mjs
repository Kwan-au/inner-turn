// Shared Netlify Blobs accessors for /progress auth and data.
// Tests can inject in-memory stores without talking to Netlify.

import { getStore } from "@netlify/blobs";

const overrides = {
  auth: null,
  data: null,
  photos: null,
  issues: null,
  properties: null,
  legacy: null
};

export function setProgressStoreOverrides(next = {}) {
  overrides.auth = next.auth || null;
  overrides.data = next.data || null;
  overrides.photos = next.photos || null;
  overrides.issues = next.issues || null;
  overrides.properties = next.properties || null;
  overrides.legacy = next.legacy || null;
}

export function clearProgressStoreOverrides() {
  overrides.auth = null;
  overrides.data = null;
  overrides.photos = null;
  overrides.issues = null;
  overrides.properties = null;
  overrides.legacy = null;
}

export function authStore() {
  return overrides.auth || getStore("progress-auth", { consistency: "strong" });
}

export function dataStore() {
  return overrides.data || getStore("progress-data", { consistency: "strong" });
}

export function photoStore() {
  return overrides.photos || getStore("progress-photos", { consistency: "strong" });
}

export function issueStore() {
  return overrides.issues || getStore("progress-issues", { consistency: "strong" });
}

export function propertiesStore() {
  return overrides.properties || getStore("progress-properties", { consistency: "strong" });
}

export function legacyJobsStore() {
  return overrides.legacy || getStore("inner-turn-jobs", { consistency: "strong" });
}
