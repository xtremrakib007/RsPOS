// rateLimit.js — lightweight per-instance burst protection for callable functions.
// Memory-local means no Firestore reads/writes and no billing hotspot.
"use strict";
const buckets = new Map();
const WINDOW_MS = 60 * 1000;
const DEFAULT_LIMIT = 30;
function enforceRateLimit(uid, key, limit = DEFAULT_LIMIT) {
  const now = Date.now();
  const bucketKey = key + ":" + uid;
  const current = buckets.get(bucketKey);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    buckets.set(bucketKey, { startedAt: now, count: 1 });
    return;
  }
  current.count += 1;
  if (current.count > limit) {
    throw Object.assign(new Error("Too many requests. Please try again shortly."), { code: "resource-exhausted" });
  }
}
module.exports = { enforceRateLimit };
