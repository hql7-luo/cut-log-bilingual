// Use a per-account key. If persistent storage is unavailable, keep the draft available in this tab.
const memory = new Map<string, string>();

export function readLocalDraft<T>(key: string): T | null {
  try {
    const raw = memory.get(key) ?? localStorage.getItem(key);
    return raw == null ? null : JSON.parse(raw) as T;
  } catch { return null; }
}

export function writeLocalDraft(key: string, draft: unknown) {
  const raw = JSON.stringify(draft);
  try {
    localStorage.setItem(key, raw);
    memory.delete(key);
    return true;
  } catch {
    memory.set(key, raw);
    return false;
  }
}

export function clearLocalDraft(key: string) {
  memory.delete(key);
  try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}
