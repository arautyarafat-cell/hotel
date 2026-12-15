// In-memory auth token storage (never stored in localStorage/sessionStorage)
let memoryToken: string | null = null;

const inFlightGets = new Map<string, Promise<unknown>>();

export function clearApiCache(): void {
  inFlightGets.clear();
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  clearApiCache();
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';

  if (isGet) {
    const existing = inFlightGets.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
  } else {
    clearApiCache();
  }

  const exec = (async (): Promise<T> => {
    const headers = new Headers(options.headers);
    if (memoryToken) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }
    if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(url, { credentials: 'same-origin', ...options, headers });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = { error: text };
      }
    }
    if (!res.ok) {
      const msg = (data.error as string) || `Erro ${res.status} na comunicação com o servidor.`;
      throw new Error(msg);
    }
    return data as T;
  })();

  if (isGet) {
    inFlightGets.set(url, exec);
    try {
      return await exec;
    } finally {
      inFlightGets.delete(url);
    }
  }

  return exec;
}
