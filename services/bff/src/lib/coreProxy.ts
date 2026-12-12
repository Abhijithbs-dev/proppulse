import type { Response } from 'express';
import { config } from '../config.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';

export async function forwardToCoreApi(
  req: AuthenticatedRequest,
  path: string,
  options?: { method?: string; body?: unknown; extraHeaders?: Record<string, string> },
): Promise<{ status: number; data: unknown; contentType: string; rawBuffer?: Buffer }> {
  const headers: Record<string, string> = {
    'x-internal-secret': config.internalServiceSecret,
    'x-correlation-id': String(req.headers['x-correlation-id'] ?? 'bff'),
    ...(options?.extraHeaders ?? {}),
  };

  if (req.user) {
    headers['x-user-id'] = req.user.sub;
    headers['x-user-role'] = req.user.role;
    headers['x-unit-id'] = req.user.unitId ?? '';
  }

  if (options?.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (typeof req.headers['idempotency-key'] === 'string') {
    headers['idempotency-key'] = req.headers['idempotency-key'];
  }

  const resp = await fetch(`${config.coreApiUrl}${path}`, {
    method: options?.method ?? req.method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = resp.headers.get('content-type') ?? 'application/json';
  if (contentType.includes('application/pdf')) {
    const rawBuffer = Buffer.from(await resp.arrayBuffer());
    return { status: resp.status, data: null, contentType, rawBuffer };
  }

  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, data, contentType };
}

export function sendForwardResult(
  res: Response,
  result: { status: number; data: unknown; contentType: string; rawBuffer?: Buffer },
): void {
  if (result.rawBuffer) {
    res.setHeader('Content-Type', result.contentType);
    res.status(result.status).send(result.rawBuffer);
    return;
  }
  res.status(result.status).json(result.data);
}
