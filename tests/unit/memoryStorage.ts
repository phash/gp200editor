/**
 * In-memory Web Storage for unit tests. Under Node 25+ the jsdom environment
 * does not expose a working `window.localStorage` (Node's own experimental
 * global shadows it), so tests install this explicitly.
 */
export class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.data.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
}

/** Replace window.localStorage and window.sessionStorage with fresh in-memory stores. */
export function installMemoryStorage(): void {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(window, name, { value: new MemoryStorage(), configurable: true, writable: true });
  }
}
