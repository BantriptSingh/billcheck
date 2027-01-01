import { auth } from './firebase';

export async function getFreshIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first.');
  }
  return user.getIdToken();
}

export class ApiHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    idempotencyKey?: string;
  } = {}
): Promise<T> {
  const token = await getFreshIdToken();
  const method = options.method || 'GET';

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(path, { method, headers, body });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new ApiHttpError(
          'The server returned an unexpected response. Please try again.',
          res.status
        );
      }
    }
  }

  if (!res.ok) {
    const errMsg = typeof data.error === 'string' && data.error.trim()
      ? data.error
      : 'The server could not finish this request. Please try again.';
    throw new ApiHttpError(errMsg, res.status);
  }

  return data as T;
}

export async function fetchAuthorizedFileObjectUrl(path: string): Promise<{ url: string; contentType: string }> {
  const token = await getFreshIdToken();
  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = 'Could not open the invoice file.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // keep plain fallback
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  return { url, contentType: blob.type || res.headers.get('Content-Type') || '' };
}
