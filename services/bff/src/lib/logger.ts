import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'bff' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-internal-secret"]',
      '*.email',
      '*.phone',
      '*.password',
      '*.token',
      '*.secret',
    ],
    censor: '[REDACTED]',
  },
});
