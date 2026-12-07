import { createHash } from 'node:crypto';

const MAX_ENTRIES = 256;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const MAX_SINGLE_BYTES = 2 * 1024 * 1024;

interface CacheEntry {
  bytes: Buffer;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<Buffer>>();
let totalBytes = 0;

function evictOldest(): void {
  const firstKey = cache.keys().next().value;

  if (!firstKey) {
    return;
  }

  const entry = cache.get(firstKey);

  if (entry) {
    totalBytes -= entry.bytes.byteLength;
    cache.delete(firstKey);
  }
}

function putCachedPdf(key: string, bytes: Buffer): void {
  if (bytes.byteLength > MAX_SINGLE_BYTES) {
    return;
  }

  const existing = cache.get(key);

  if (existing) {
    totalBytes -= existing.bytes.byteLength;
    cache.delete(key);
  }

  while (cache.size >= MAX_ENTRIES || (totalBytes + bytes.byteLength > MAX_TOTAL_BYTES && cache.size > 0)) {
    evictOldest();
  }

  cache.set(key, { bytes });
  totalBytes += bytes.byteLength;
}

export async function getOrRenderCachedPdf(key: string, render: () => Promise<Buffer>): Promise<Buffer> {
  const hit = cache.get(key);

  if (hit) {
    /* Refresh LRU recency */
    cache.delete(key);
    cache.set(key, hit);

    return hit.bytes;
  }

  const pending = inflight.get(key);

  if (pending) {
    return pending;
  }

  const promise = render()
    .then((bytes) => {
      putCachedPdf(key, bytes);

      return bytes;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);

  return promise;
}

export function hashPdfCacheKey(scope: string, orgId: string, payload: unknown): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('base64url');

  return `${scope}:${orgId}:${digest}`;
}
