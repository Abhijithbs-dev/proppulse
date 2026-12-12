import client from 'prom-client';

export const metricsRegistry = new client.Registry();
client.collectDefaultMetrics({ register: metricsRegistry });

export const httpRequestsTotal = new client.Counter({
  name: 'proppulse_http_requests_total',
  help: 'Total HTTP requests processed by core-api',
  labelNames: ['route', 'method', 'status'],
  registers: [metricsRegistry],
});

export const httpRequestDurationSeconds = new client.Histogram({
  name: 'proppulse_http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['route', 'method', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [metricsRegistry],
});

export const urgentOutageTicketsTotal = new client.Counter({
  name: 'proppulse_urgent_outage_tickets_total',
  help: 'Total urgent water or power outage tickets detected by AI triage',
  labelNames: ['category'],
  registers: [metricsRegistry],
});

export const securityBlockedTotal = new client.Counter({
  name: 'proppulse_security_blocked_total',
  help: 'Total security blocks triggered (rbac, qr_replay, injection, upload)',
  labelNames: ['reason'],
  registers: [metricsRegistry],
});
