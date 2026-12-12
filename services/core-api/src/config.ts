import dotenv from 'dotenv';
import { resolve } from 'node:path';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });
dotenv.config();

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.CORE_API_PORT ?? 4001),
  internalServiceSecret:
    process.env.INTERNAL_SERVICE_SECRET ?? 'proppulse-local-dev-internal-secret-32chars',
  qrSigningSecret:
    process.env.QR_SIGNING_SECRET ?? 'proppulse-local-dev-qr-hmac-secret-32chars',
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://proppulse_app:proppulse_local_dev_pw@localhost:5432/proppulse',
  mongoUri:
    process.env.MONGO_URI ??
    'mongodb://proppulse_mongo:proppulse_mongo_local_pw@localhost:27017/proppulse?authSource=admin',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  aiMode: process.env.AI_MODE ?? 'auto',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiModel: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
  aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 8000),
};

const DEV_INTERNAL_SECRET = 'proppulse-local-dev-internal-secret-32chars';
const DEV_QR_SECRET = 'proppulse-local-dev-qr-hmac-secret-32chars';

if (
  config.nodeEnv === 'production' &&
  (config.internalServiceSecret === DEV_INTERNAL_SECRET || config.qrSigningSecret === DEV_QR_SECRET)
) {
  throw new Error('FATAL: Production requires non-default INTERNAL_SERVICE_SECRET and QR_SIGNING_SECRET');
}
