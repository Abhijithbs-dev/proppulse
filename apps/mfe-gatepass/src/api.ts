export interface GatePassMfeProps {
  bffBaseUrl: string;
  token: string;
  user: {
    sub: string;
    name: string;
    role: 'RESIDENT' | 'GUARD' | 'TECHNICIAN' | 'ADMIN';
    unitId: string | null;
  };
  onNotify?: (msg: string) => void;
}

export async function gatePassFetch<T>(
  bffBaseUrl: string,
  token: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${bffBaseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { error?: string; reason?: string };
  if (!res.ok) {
    throw new Error(data.error ?? data.reason ?? `Request failed (${res.status})`);
  }
  return data;
}
