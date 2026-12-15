import '@testing-library/jest-dom/vitest';

// Node >= 22 ships an experimental global `localStorage` (backed by a file,
// undefined unless --localstorage-file is passed) which can shadow the jsdom
// implementation in tests. Provide a simple in-memory Storage when the
// ambient one is missing/unusable so tests are deterministic everywhere.
const store = new Map<string, string>();
const memoryStorage = {
  get length(): number {
    return store.size;
  },
  clear(): void {
    store.clear();
  },
  getItem(key: string): string | null {
    return store.get(key) ?? null;
  },
  key(index: number): string | null {
    return [...store.keys()][index] ?? null;
  },
  removeItem(key: string): void {
    store.delete(key);
  },
  setItem(key: string, value: string): void {
    store.set(key, String(value));
  },
};

let ambientStorage: Storage | undefined;
try {
  ambientStorage = globalThis.localStorage;
} catch {
  ambientStorage = undefined;
}

if (!ambientStorage || typeof ambientStorage.getItem !== 'function') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
}
