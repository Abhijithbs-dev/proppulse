import dotenv from 'dotenv';
import { resolve } from 'node:path';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });
dotenv.config();

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  enableDemoMode: (process.env.ENABLE_DEMO_MODE ?? 'false') === 'true',
  port: Number(process.env.BFF_PORT ?? 4000),
  coreApiUrl: process.env.CORE_API_URL ?? 'http://127.0.0.1:4001',
  internalServiceSecret:
    process.env.INTERNAL_SERVICE_SECRET ?? 'proppulse-local-dev-internal-secret-32chars',
  jwtSecret: process.env.JWT_SECRET ?? 'proppulse-local-dev-jwt-secret-min-32-chars',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '2h',
  corsAllowedOrigins: (
    process.env.CORS_ALLOWED_ORIGINS ??
    'http://localhost:8081,http://localhost:19006,http://localhost:3000'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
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
const DEV_JWT_SECRET = 'proppulse-local-dev-jwt-secret-min-32-chars';

if (
  config.nodeEnv === 'production' &&
  (config.internalServiceSecret === DEV_INTERNAL_SECRET || config.jwtSecret === DEV_JWT_SECRET)
) {
  throw new Error('FATAL: Production requires non-default INTERNAL_SERVICE_SECRET and JWT_SECRET');
}
