// firestoreCache.js — lightweight client-side read/write control for RsPOS.
//
// Goals:
// 1. Never repeat identical one-shot Firestore list reads while a short TTL is
//    valid.
// 2. Deduplicate concurrent identical reads.
// 3. Share identical realtime listeners between components.
// 4. Invalidate affected cached lists after successful writes.
// 5. Keep Firestore as the source of truth; this is a cost/performance layer,
//    not a replacement database.
//
// Firestore already has persistent IndexedDB caching in firebase.js. This
// module adds an application-level cache so navigation/dashboard components
// don't repeatedly issue the same server query during the TTL.

const DEFAULT_TTL_MS = 20_000;
const MAX_ENTRIES = 200;

const listCache = new Map();
const inflight = new Map();
const watches = new Map();

function now() { return Date.now(); }

function evictOldest() {
  while (listCache.size > MAX_ENTRIES) {
    const first = listCache.keys().next().value;
    if (first === undefined) break;
    listCache.delete(first);
  }
}

export function cacheKey(companyId, path, constraintKey = "") {
  return `${companyId}::${path}::${constraintKey}`;
}

export function getCached(key) {
  const entry = listCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now()) {
    listCache.delete(key);
    return null;
  }
  return entry.data;
}

export function setCached(key, data, ttlMs = DEFAULT_TTL_MS) {
  listCache.delete(key);
  listCache.set(key, { data, expiresAt: now() + ttlMs });
  evictOldest();
  return data;
}

export function invalidatePath(companyId, path) {
  const prefix = `${companyId}::${path}::`;
  for (const key of listCache.keys()) {
    if (key.startsWith(prefix)) listCache.delete(key);
  }
}

export function invalidateAll(companyId) {
  const prefix = `${companyId}::`;
  for (const key of listCache.keys()) {
    if (key.startsWith(prefix)) listCache.delete(key);
  }
}

export function cachedList(key, loader, ttlMs = DEFAULT_TTL_MS) {
  const cached = getCached(key);
  if (cached !== null) return Promise.resolve(cached);

  const existing = inflight.get(key);
  if (existing) return existing;

  const promise = Promise.resolve()
    .then(loader)
    .then((data) => {
      setCached(key, data, ttlMs);
      return data;
    })
    .finally(() => inflight.delete(key));

  inflight.set(key, promise);
  return promise;
}

export function shareWatch(key, subscribe, onData, onError) {
  let entry = watches.get(key);
  if (!entry) {
    entry = { callbacks: new Set(), errorCallbacks: new Set(), unsubscribe: null };
    // Register callbacks before subscribing because an emulator/test double
    // may deliver an initial snapshot synchronously.
    entry.callbacks.add(onData);
    if (onError) entry.errorCallbacks.add(onError);
    watches.set(key, entry);
    entry.unsubscribe = subscribe(
      (data) => {
        // Realtime data is also the freshest application-level cache value.
        setCached(key, data, DEFAULT_TTL_MS);
        for (const cb of entry.callbacks) cb(data);
      },
      (error) => {
        for (const cb of entry.errorCallbacks) cb(error);
      }
    );
  } else {
    entry.callbacks.add(onData);
    if (onError) entry.errorCallbacks.add(onError);
  }

  return () => {
    entry.callbacks.delete(onData);
    if (onError) entry.errorCallbacks.delete(onError);
    if (!entry.callbacks.size && !entry.errorCallbacks.size) {
      entry.unsubscribe?.();
      watches.delete(key);
    }
  };
}

export function clearCacheForTests() {
  listCache.clear();
  inflight.clear();
  for (const entry of watches.values()) entry.unsubscribe?.();
  watches.clear();
}
