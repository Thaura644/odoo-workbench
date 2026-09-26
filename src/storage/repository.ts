import { sanitizeForStorage } from '@/security/redaction';

export type StorageBucket = 'local' | 'session';

export class WorkbenchRepository {
  static async read<T>(bucket: StorageBucket, key: string, fallback: T): Promise<T> {
    const store = bucket === 'local' ? chrome.storage.local : chrome.storage.session;
    const result = await store.get(key);
    return (result[key] as T | undefined) ?? fallback;
  }

  static async write<T>(bucket: StorageBucket, key: string, value: T): Promise<void> {
    const store = bucket === 'local' ? chrome.storage.local : chrome.storage.session;
    // chrome.storage silently ignores undefined values, which would leave the
    // old value in place (e.g. a demo recording that never stops). Remove instead.
    if (value === undefined || value === null) {
      await store.remove(key);
      return;
    }
    await store.set({ [key]: sanitizeForStorage(value) });
  }

  static async remove(bucket: StorageBucket, key: string): Promise<void> {
    const store = bucket === 'local' ? chrome.storage.local : chrome.storage.session;
    await store.remove(key);
  }

  static async list<T>(bucket: StorageBucket, prefix: string): Promise<Record<string, T>> {
    const store = bucket === 'local' ? chrome.storage.local : chrome.storage.session;
    const items = await store.get(null);
    return Object.fromEntries(
      Object.entries(items).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, value as T])
    );
  }
}
