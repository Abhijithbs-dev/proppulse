#!/usr/bin/env node
import net from 'node:net';

const checks = [
  { name: 'PostgreSQL', host: '127.0.0.1', port: 5432 },
  { name: 'MongoDB', host: '127.0.0.1', port: 27017 },
  { name: 'Redis', host: '127.0.0.1', port: 6379 },
  { name: 'RabbitMQ AMQP', host: '127.0.0.1', port: 5672 },
  { name: 'RabbitMQ UI', host: '127.0.0.1', port: 15672 },
  { name: 'Prometheus', host: '127.0.0.1', port: 9090 },
  { name: 'Grafana', host: '127.0.0.1', port: 3001 },
];

function checkPort({ name, host, port }) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 2500 });
    socket.on('connect', () => {
      socket.destroy();
      resolve({ name, port, ok: true });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ name, port, ok: false, reason: 'timeout' });
    });
    socket.on('error', (err) => {
      resolve({ name, port, ok: false, reason: err.code || err.message });
    });
  });
}

const results = await Promise.all(checks.map(checkPort));
let failed = 0;
for (const r of results) {
  if (r.ok) {
    console.log(`PASS  ${r.name} (:${r.port})`);
  } else {
    failed += 1;
    console.error(`FAIL  ${r.name} (:${r.port}) - ${r.reason}`);
  }
}

process.exit(failed > 0 ? 1 : 0);
