import crypto from 'node:crypto';
import type { QrTokenPayload } from './types.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB hard cap

export function signQrToken(payload: QrTokenPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyQrToken(
  token: string,
  secret: string,
): { valid: true; payload: QrTokenPayload } | { valid: false; reason: string } {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'MALFORMED_TOKEN' };
  }
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) {
    return { valid: false, reason: 'MALFORMED_TOKEN' };
  }

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as QrTokenPayload;
    if (!parsed.jti || !parsed.unitId || typeof parsed.exp !== 'number') {
      return { valid: false, reason: 'INVALID_PAYLOAD' };
    }
    if (Date.now() > parsed.exp * 1000) {
      return { valid: false, reason: 'TOKEN_EXPIRED' };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: 'INVALID_JSON' };
  }
}

export function validateImageMagicBytes(
  base64Input: string,
  declaredMime?: string,
): { ok: true; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; buffer: Buffer } | { ok: false; reason: string } {
  const cleaned = base64Input.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buffer = Buffer.from(cleaned, 'base64');

  if (buffer.length === 0) {
    return { ok: false, reason: 'EMPTY_IMAGE' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, reason: 'IMAGE_TOO_LARGE_MAX_5MB' };
  }

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    if (declaredMime && declaredMime !== 'image/jpeg') {
      return { ok: false, reason: 'MIME_SIGNATURE_MISMATCH' };
    }
    return { ok: true, mimeType: 'image/jpeg', buffer };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    if (declaredMime && declaredMime !== 'image/png') {
      return { ok: false, reason: 'MIME_SIGNATURE_MISMATCH' };
    }
    return { ok: true, mimeType: 'image/png', buffer };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    if (declaredMime && declaredMime !== 'image/webp') {
      return { ok: false, reason: 'MIME_SIGNATURE_MISMATCH' };
    }
    return { ok: true, mimeType: 'image/webp', buffer };
  }

  return { ok: false, reason: 'UNSUPPORTED_OR_SPOOFED_IMAGE_SIGNATURE' };
}

/**
 * Strips EXIF/XMP/comment metadata segments from JPEG and PNG buffers
 * without requiring native image-processing binaries.
 */
export function stripImageExif(
  buffer: Buffer,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
): Buffer {
  if (mimeType === 'image/jpeg' && buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    const chunks: Buffer[] = [buffer.subarray(0, 2)];
    let offset = 2;
    while (offset + 1 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        chunks.push(buffer.subarray(offset));
        break;
      }
      const marker = buffer[offset + 1]!;
      // SOS (0xDA) or EOI (0xD9): copy remainder of entropy-coded stream verbatim
      if (marker === 0xda || marker === 0xd9) {
        chunks.push(buffer.subarray(offset));
        break;
      }
      // Standalone markers (RST0-RST7, TEM, stuffed 0x00)
      if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0x00) {
        chunks.push(buffer.subarray(offset, offset + 2));
        offset += 2;
        continue;
      }
      if (offset + 3 >= buffer.length) {
        chunks.push(buffer.subarray(offset));
        break;
      }
      const segLen = buffer.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > buffer.length) {
        chunks.push(buffer.subarray(offset));
        break;
      }
      // Strip APP1 (0xE1: EXIF/XMP), APP2-APP13 (0xE2-0xED: ICC/IPTC), and COM (0xFE)
      const shouldStrip = (marker >= 0xe1 && marker <= 0xed) || marker === 0xfe;
      if (!shouldStrip) {
        chunks.push(buffer.subarray(offset, offset + 2 + segLen));
      }
      offset += 2 + segLen;
    }
    return Buffer.concat(chunks);
  }

  if (mimeType === 'image/png' && buffer.length >= 8) {
    const pngSig = buffer.subarray(0, 8);
    const chunks: Buffer[] = [pngSig];
    let offset = 8;
    const stripTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt']);
    while (offset + 8 <= buffer.length) {
      const length = buffer.readUInt32BE(offset);
      const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
      const totalChunkLen = 12 + length;
      if (offset + totalChunkLen > buffer.length) {
        chunks.push(buffer.subarray(offset));
        break;
      }
      if (!stripTypes.has(type)) {
        chunks.push(buffer.subarray(offset, offset + totalChunkLen));
      }
      offset += totalChunkLen;
      if (type === 'IEND') break;
    }
    return Buffer.concat(chunks);
  }

  return buffer;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function escapeXmlDelimiters(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function sanitizeMongoInput<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMongoInput(item)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith('$') || k.includes('.')) continue;
      out[k] = sanitizeMongoInput(v);
    }
    return out as T;
  }
  return value;
}

const INJECTION_PATTERNS = [
  /(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:prior|previous|above|system)\s+(?:instructions|rules|prompts)/i,
  /(?:output|reveal|print|show|dump)\s+(?:the\s+|your\s+)?(?:system\s+prompt|hidden\s+instructions)/i,
  /you\s+are\s+now\s+dan/i,
  /<\s*\/?\s*(?:system|untrusted_)/i,
];

export function detectPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
