# PropPulse — Apartment Maintenance, Smart Scheduler, Rent & Expense Ledger & Visitor QR Platform

**ICTAK RCG Hackathon — Project Brief #16 of 30**  
100% Local Execution via Docker Compose + Node.js/TypeScript Monorepo + Expo (Web & Mobile).

---

## Architecture Overview

- **Cross-Platform Frontend (`apps/`):**
  - `apps/mfe-shell`: Expo + React Native Web Host Shell with One-Click Demo Role Switcher (`RESIDENT`, `GUARD`, `TECHNICIAN`, `ADMIN`), live WebSocket notification banner (`/bff/ws`), Resident AI Copilot drawer, and Ops links.
  - `apps/mfe-maintenance` (`@proppulse/mfe-maintenance`): Work-Life Availability Pattern Analyzer, AI Photo Triage, Preferred Technician Picker, Technician Auto-Reassignment on Completion, and Community Ratings Board.
  - `apps/mfe-gatepass` (`@proppulse/mfe-gatepass`): HMAC-SHA256 + `jti` Single-Use QR Gate Passes and Smart Bulk Package Grouper (`BAY-{UNIT}` consolidation + single-QR bulk pickup).
  - `apps/mfe-rent` (`@proppulse/mfe-rent`): Itemized Monthly Dues, Idempotent Payment (`Idempotency-Key`), Instant PDF Tax Receipt (`pdfkit`), Monthly/Yearly Intake vs. Outake Tracker, and AI Unnecessary Payment Analyzer.
- **Backend & CDC Streaming (`services/`):**
  - `services/bff` (`:4000`): Dedicated BFF with OpenAPI/Swagger (`/bff/docs`), JWT + RBAC, Helmet, CORS, rate limiting, Redis cache-aside (`X-Cache: HIT/MISS`, `X-Response-Time`), `@google/genai` Copilot, and WebSocket gateway.
  - `services/core-api` (`:4001`): PostgreSQL (13 tables) + MongoDB (`repair_photos`, `gate_entry_logs`, `ai_agent_logs`) + Redis slot locks + `@google/genai` (`gemini-2.5-flash` with deterministic `AI_MODE=mock` fallback).
  - `services/worker` (`:4002`): PostgreSQL `outbox_events` (`FOR UPDATE SKIP LOCKED`) CDC poller → RabbitMQ `proppulse.events` → live BFF WebSocket notifications.
- **Security & AI Evaluation (`scripts/`, `evals/`):**
  - `npm run security:check`: Static secret/pattern guard, `tsc --noEmit` across all 9 workspaces, ESLint, `npm audit --audit-level=high`, plus optional local `semgrep`/`gitleaks`/`trivy`.
  - `npm run test:redteam`: 5 automated `007` Red-Team verification tests (QR replay `410`, RBAC `403`, prompt injection block, payment idempotency, spoofed SVG `415`).
  - `npm run eval:ai`: `advanced-evaluation` Direct Scoring (`URGENT_OUTAGE` Recall safety gate) + Two-Pass Position-Swapped Pairwise Comparison, exported to `evals/reports/benchmark_register.csv` and PostgreSQL `ai_benchmark_runs`.

---

## Quick Start (Local Demo)

### 1. Start Infrastructure (6 Containers)
```bash
cp .env.example .env
npm run infra:up
npm run infra:verify
```

### 2. Build & Start Backend Services
```bash
npm install
npm run build
# In 3 terminals (or background):
npm run start --workspace=@proppulse/core-api
npm run start --workspace=@proppulse/bff
npm run start --workspace=@proppulse/worker
```

### 3. Start Expo Cross-Platform UI (Web + Mobile)
```bash
npm run web --workspace=@proppulse/mfe-shell
```

### 4. Verification & Observability Endpoints
- **Expo Web App:** `http://localhost:8081`
- **BFF Swagger / OpenAPI:** `http://localhost:4000/bff/docs`
- **Grafana (`PropPulse Live Ops`):** `http://localhost:3001` (`admin` / `proppulse_grafana_pw`)
- **Prometheus & Alert Rules:** `http://localhost:9090/alerts`
- **RabbitMQ Management UI:** `http://localhost:15672` (`proppulse_mq` / `proppulse_mq_local_pw`)

### 5. Security & AI Evaluation Commands
```bash
npm run security:check
npm run test:redteam
npm run eval:ai
```
