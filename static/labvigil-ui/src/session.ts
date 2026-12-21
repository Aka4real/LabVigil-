const STORAGE_KEY = 'lv-session-token';

let inMemoryToken: string | null = null;

function getStorage(): Storage | null {
  try {
    const g = globalThis as { localStorage?: Storage };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getSessionToken(): string | null {
  if (inMemoryToken) return inMemoryToken;
  try {
    const saved = getStorage()?.getItem(STORAGE_KEY);
    if (saved && saved.trim()) {
      inMemoryToken = saved.trim();
      return inMemoryToken;
    }
  } catch {
    // Restricted iframe environments fall back to in-memory token
  }
  return null;
}

export function setSessionToken(token: string | null): void {
  inMemoryToken = token && token.trim() ? token.trim() : null;
  try {
    const storage = getStorage();
    if (!storage) return;
    if (inMemoryToken) {
      storage.setItem(STORAGE_KEY, inMemoryToken);
    } else {
      storage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted iframes
  }
}

export function withSessionToken(
  payload?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const token = getSessionToken();
  if (!token) return payload;
  return { ...(payload ?? {}), sessionToken: token };
}
