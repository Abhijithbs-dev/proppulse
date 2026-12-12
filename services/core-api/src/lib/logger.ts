import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'core-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-internal-secret"]',
      '*.email',
      '*.phone',
      '*.password',
      '*.token',
      '*.qrToken',
      '*.secret',
    ],
    censor: '[REDACTED]',
  },
});
