import { vi } from 'vitest';

/* No jsdom installed; stub browser storages */
export function memoryStorage(): Storage {
  const map = new Map<string, string>();

  return {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

export function stubBrowserStorage(): { local: Storage; session: Storage } {
  const local = memoryStorage();
  const session = memoryStorage();

  vi.stubGlobal('window', { localStorage: local, sessionStorage: session });

  return { local, session };
}
