# PropPulse — Residential Operations, Smart Maintenance, Zero-Trust Gate Pass & Financial Ledger

**PropPulse** is a full-stack residential & facility operations platform built with a Node.js/TypeScript monorepo, Expo (React Native Web + Mobile), PostgreSQL, MongoDB, Redis, RabbitMQ, Prometheus/Grafana, and Gemini-powered AI workflows.

---

## 1. Dedicated Role Portals & Core Features

PropPulse routes each authenticated user into a dedicated, least-privilege workspace:

| Portal | Tabs & Capabilities |
| :--- | :--- |
| **Resident Portal** (`RESIDENT`) | **Repairs** (AI photo triage, auto-assigned technician & slot, community ratings), **Gate Pass & Packages** (1-hour single-use guest passes, courier passes, grouped `BAY-{UNIT}` pickup QR — no QR scanner exposed), **Rent & AI Audit** (Vacation Mode toggle, itemized Water/Electricity/Rent/Maint/Repair/Tax invoices with Vacation Adjusted badges, idempotent payments, PDF tax receipts, inflow/outflow ledger), **AI Copilot** (JWT-bound natural-language actions with scannable QR & masked Pass IDs), **Community Forum**, **Alerts** (Email & SMS notification log). |
| **Security Guard Portal** (`GUARD`) | **Gate Checkpoint** (camera/image/token QR scanner, walk-in guest check-in with phone & vehicle details, live entry/exit register with `Mark Exit`), **Package Bay** (parcel intake & bulk pickup verification), **Community Forum**. |
| **Technician Portal** (`TECHNICIAN`) | **My Assigned Jobs** (prominently displays **Resident Name**, **Apartment/Unit Number**, **Tower**, and **Floor** + optional Completion Note & `Start Work` / `Mark Completed`), **Shift Availability**, **Community Forum**. |
| **Admin Portal** (`ADMIN`) | **People & Access** (add/edit Residents, Guards, Technicians; view Email, Phone & Address; `scrypt`-encrypted passwords never exposed; Revoke/Restore access), **World Schedule** (global & per-user shift hours and slot assignment), **Bills & Utilities** (auto-generate monthly bills & modify Water/Electricity/Maintenance/Tax with Vacation Adjustment), **Community Forum** (post, pin, delete notices), **Repairs & Gate Overview**, **Ops** (Swagger, Grafana, Prometheus, alert drill). |

---

## 2. Technical Architecture

- **Frontend (`apps/`):**
  - `apps/mfe-shell`: Expo + React Native Web host shell (`App.tsx`), `CopilotPanel.tsx`, `AdminUsersPanel.tsx`, `AdminBillingPanel.tsx`, `CommunityForumPanel.tsx`, `NotificationsPanel.tsx`, `Pale3DBackdrop.tsx` (Three.js WebGL backdrop), and `RadixIcon.tsx`.
  - `apps/mfe-maintenance`: Maintenance & Smart Scheduler MFE (`index.tsx`, `TouchControls.tsx`, `api.ts`).
  - `apps/mfe-gatepass`: Gate Pass & Smart Package Bay MFE (`index.tsx`, `QrCodeView.tsx`, `QrScanner.tsx`, `api.ts`).
  - `apps/mfe-rent`: Rent Billing, PDF Receipts & AI Spend Audit MFE (`index.tsx`, `api.ts`).
- **Shared Contracts (`packages/shared`):**
  - Zod schemas, TypeScript domain types, HMAC-SHA256 QR token signing/verification, `scrypt` password hashing, prompt-injection detection, EXIF stripping, and design tokens (`theme.ts`).
- **Backend & Event Streaming (`services/`):**
  - `services/bff` (`:4000`): API gateway with OpenAPI/Swagger (`/bff/docs`), JWT auth + RBAC, Helmet, CORS, rate limiting, Redis cache-aside (`X-Cache: HIT/MISS`), Resident AI Copilot, and WebSocket server (`/bff/ws`).
  - `services/core-api` (`:4001`): Core domain REST API backed by PostgreSQL, MongoDB, Redis (`GETDEL` single-use QR locks & scheduler locks), and `@google/genai` (with `AI_MODE=mock` deterministic fallback).
  - `services/worker` (`:4002`): PostgreSQL `outbox_events` (`FOR UPDATE SKIP LOCKED`) CDC poller → RabbitMQ `proppulse.events` → BFF WebSocket push.
- **Database & Storage (`infra/postgres/init.sql`):**
  - **PostgreSQL (16 tables):** `units`, `users` (`address`, `is_active`, `on_vacation`, `vacation_note`, `scrypt` `password_hash`), `leases`, `availability_slots`, `work_orders`, `ticket_feedback`, `rent_invoices` (`water_amount`, `electricity_amount`, `is_vacation_adjusted`, `admin_adjustment_note`), `rent_payments`, `expense_entries`, `outbox_events`, `ai_benchmark_runs`, `package_groups`, `package_items`, `guest_visits`, `community_notices`, `notifications`.
  - **MongoDB:** `repair_photos`, `gate_entry_logs`, `ai_agent_logs`.
  - **Redis:** Single-use QR `jti` keys (`EX 3600` for 1-hour guest passes + atomic `GETDEL`), response cache, and scheduling locks.

---

## 3. BFF API Reference (`http://localhost:4000`)

| Area | Method & Path | Access | Description |
| :--- | :--- | :--- | :--- |
| **Auth** | `POST /bff/auth/login` | Public | Username/password login (`403` if revoked by Admin). |
| **Maintenance** | `GET /bff/tickets` | Resident, Tech, Admin | List tickets with `resident_name`, `unit_number`, `tower`, `floor`. |
| | `POST /bff/tickets` | Resident, Admin | Create ticket + AI photo triage + automatic backend technician assignment. |
| | `PATCH /bff/tickets/:id/status` | Tech, Admin | Update ticket to `IN_PROGRESS` or `COMPLETED` (notifies resident). |
| | `POST /bff/tickets/:id/feedback` | Resident | Submit 1–5 star rating & community feedback. |
| | `GET /bff/technicians/community-ratings` | All | View community-rated technicians. |
| **Availability** | `GET /bff/availability/recommendations` | Resident | Work-life pattern smart slot recommendations. |
| | `PUT /bff/profile/work-life` | Resident | Save household work profile & daytime hours. |
| | `PUT /bff/availability/my-slots` | Resident, Tech | Save visit/shift availability slots & auto-match open tickets. |
| **Gate & Visits** | `POST /bff/gate-passes` | Resident, Admin | Generate signed QR pass (`GUEST` capped at **60 min / 1 hr**, optional phone & vehicle). |
| | `POST /bff/gate-passes/verify` | Guard, Admin | Atomic single-use QR scan (`GETDEL`), records `guest_visits` entry & notifies resident (`410` on replay). |
| | `POST /bff/gate-passes/walk-in` | Guard, Admin | Log walk-in guest with name, phone, vehicle & unit; notifies resident. |
| | `POST /bff/gate-passes/visits/:id/exit` | Guard, Admin | Record guest `exit_time` (`EXITED`) & notify resident. |
| | `GET /bff/gate-passes/logs` | Guard, Admin | Structured entry/exit register + MongoDB audit trail. |
| **Packages** | `POST /bff/packages/intake` | Guard, Admin | Log incoming parcel into `BAY-{UNIT}` consolidated bin. |
| | `GET /bff/packages/my-group` | Resident, Guard, Admin | View waiting parcels & consolidated pickup QR. |
| | `POST /bff/packages/collect` | Guard, Admin | Complete one-scan bulk parcel collection. |
| **Rent & AI** | `GET /bff/invoices` | Resident, Admin | List monthly rent, maintenance, water, electricity, utility & repair invoices. |
| | `POST /bff/admin/invoices/generate` | Admin | Auto-generate monthly bills for all active units (waives water/electricity when `on_vacation` is true). |
| | `PATCH /bff/admin/invoices/:id` | Admin | Modify unpaid bill Water, Electricity, Maintenance, Rent, Repair, Tax & Vacation Adjustment; notifies resident. |
| | `GET / PUT /bff/profile/vacation` | Resident, Admin | View or toggle resident Vacation Mode & travel note. |
| | `POST /bff/invoices/:id/pay` | Resident | Idempotent invoice payment (`Idempotency-Key`). |
| | `GET /bff/invoices/:id/receipt.pdf` | Resident, Admin | Download PDF tax receipt (`pdfkit`). |
| | `GET /bff/expenses/summary` | Resident, Admin | Monthly & yearly inflow/outflow summary. |
| | `GET /bff/expenses/ai-analysis` | Resident, Admin | AI unnecessary spend & spike analyzer. |
| **Copilot** | `POST /bff/copilot/query` | All | Zero-trust JWT-bound natural-language actions (`createGatePass`, `createRepairTicket`, `setAvailabilitySlot`, `getTechnicianRatings`, `getGateLogs`, etc.). |
| **Forum & Alerts** | `GET /bff/notices` | All | List pinned & recent community notices. |
| | `POST /bff/notices` / `DELETE /bff/notices/:id` | Admin | Publish or delete community notices. |
| | `GET /bff/notifications` | All | Fetch caller's `EMAIL` & `SMS` status notification log. |
| **Admin** | `GET /bff/admin/users` | Admin | List users with Email, Phone, Address & Status (never `password_hash`). |
| | `POST /bff/admin/users` | Admin | Register Resident, Guard, Technician, or Admin with encrypted password. |
| | `PATCH /bff/admin/users/:id` | Admin | Update user profile/unit/specialty or revoke/restore access (`isActive`). |
| | `PUT /bff/admin/schedule` | Admin | Update global or user work hours & assign shift slots. |

---

## 4. Quick Start (Local Setup)

### 1. Start Backing Infrastructure (6 Docker Containers)
```bash
cp .env.example .env
npm run infra:up
npm run infra:verify
```

### 2. Install Dependencies & Build Workspaces
```bash
npm install
npm run build
```

### 3. Start Backend Services (`core-api`, `bff`, `worker`)
```bash
npm run dev:backend
```

### 4. Start Expo Web & Mobile UI
```bash
npm run web --workspace=@proppulse/mfe-shell
```

### 5. Local Endpoints
- **Expo Web App:** `http://localhost:8081`
- **BFF Swagger / OpenAPI:** `http://localhost:4000/bff/docs`
- **Grafana (`PropPulse Live Ops`):** `http://localhost:3001` (`admin` / `proppulse_grafana_pw`)
- **Prometheus & Alert Rules:** `http://localhost:9090/alerts`
- **RabbitMQ Management UI:** `http://localhost:15672` (`proppulse_mq` / `proppulse_mq_local_pw`)

---

## 5. Seeded Verified Accounts (Sign In on `http://localhost:8081`)

| Role | Name | Unit / Specialty | Username | Password |
| :--- | :--- | :--- | :--- | :--- |
| **Owner / Resident** | Arjun Nair | Unit `A-402` | `resident1` | `PropPulse@123` |
| **Owner / Resident** | Priya Menon | Unit `A-401` | `resident2` | `PropPulse@123` |
| **Owner / Resident** | Karthik Iyer | Unit `B-201` | `resident3` | `PropPulse@123` |
| **Owner / Resident** | Sneha Pillai | Unit `B-202` | `resident4` | `PropPulse@123` |
| **Owner / Resident** | Diya Nair | Unit `B-205` | `user1` | `PropPulse@123` |
| **Security Guard** | Vikram Singh | Main Gate | `guard1` | `PropPulse@123` |
| **Security Guard** | Rajesh Nair | Gate Shift B | `guard2` | `PropPulse@123` |
| **Technician** | Karthik Pillai | `PLUMBING` | `tech1` | `PropPulse@123` |
| **Technician** | Rohan Varma | `ELECTRICAL` | `tech2` | `PropPulse@123` |
| **Admin** | Meera Thomas | Complex Admin | `admin` | `admin123` |

*(Additional seeded accounts `resident6`–`resident100`, `guard3`–`guard10`, and `tech3`–`tech10` also use `PropPulse@123`.)*

---

## 6. Verification, Testing, Security & AI Evaluation Commands

```bash
npm run check          # Runs build + typecheck + lint across all workspaces
npm test               # Runs unit tests in packages/shared (QR, magic bytes, sanitizer, scrypt)
npm run security:check # Static secret/pattern guard, typecheck, lint, npm audit
npm run test:redteam   # 5 automated 007 Red-Team verification tests
npm run eval:ai        # Held-out Photo Triage & Resident Copilot AI evaluations
```
