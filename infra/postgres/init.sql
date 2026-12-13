-- ==============================================================================
-- PropPulse PostgreSQL Schema & Seed Data (16 Tables)
-- ICTAK RCG Hackathon — Project #16
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Units (PropPulse Crestwood Residency)
CREATE TABLE IF NOT EXISTS units (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complex_name        VARCHAR(120) NOT NULL DEFAULT 'PropPulse Crestwood Residency',
  unit_number         VARCHAR(20) NOT NULL UNIQUE,
  tower               VARCHAR(20) NOT NULL,
  floor               INTEGER NOT NULL,
  monthly_rent        NUMERIC(10,2) NOT NULL,
  monthly_maintenance NUMERIC(10,2) NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users
CREATE TABLE IF NOT EXISTS users (
  id                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                         VARCHAR(120) NOT NULL,
  username                     VARCHAR(60) UNIQUE,
  password_hash                TEXT,
  email                        VARCHAR(160) NOT NULL UNIQUE,
  phone                        VARCHAR(30) NOT NULL,
  role                         VARCHAR(20) NOT NULL CHECK (role IN ('RESIDENT', 'GUARD', 'TECHNICIAN', 'ADMIN')),
  specialty                    VARCHAR(20) NULL CHECK (specialty IN ('PLUMBING', 'ELECTRICAL', 'GENERAL') OR specialty IS NULL),
  unit_id                      UUID NULL REFERENCES units(id) ON DELETE SET NULL,
  household_work_profile       VARCHAR(30) NOT NULL DEFAULT 'WORKING_PROFESSIONAL' CHECK (household_work_profile IN ('WORKING_PROFESSIONAL', 'NON_WORKING_DAYTIME', 'HYBRID_WFH')),
  has_daytime_household_member BOOLEAN NOT NULL DEFAULT FALSE,
  work_hours_start             TIME NOT NULL DEFAULT '09:00',
  work_hours_end               TIME NOT NULL DEFAULT '18:00',
  address                      TEXT NULL,
  on_vacation                  BOOLEAN NOT NULL DEFAULT FALSE,
  vacation_note                VARCHAR(200) NULL,
  is_active                    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Leases
CREATE TABLE IF NOT EXISTS leases (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id     UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  resident_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  status      VARCHAR(20) NOT NULL CHECK (status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Mutual Availability Slots
CREATE TABLE IF NOT EXISTS availability_slots (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             VARCHAR(20) NOT NULL CHECK (role IN ('RESIDENT', 'TECHNICIAN')),
  slot_date        DATE NOT NULL,
  start_time       TIME NOT NULL,
  end_time         TIME NOT NULL,
  is_booked        BOOLEAN NOT NULL DEFAULT FALSE,
  booked_ticket_id UUID NULL,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_slot_time_order CHECK (end_time > start_time)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_availability_user_slot
  ON availability_slots (user_id, slot_date, start_time, end_time);

CREATE INDEX IF NOT EXISTS idx_availability_lookup
  ON availability_slots (role, slot_date, is_booked);

-- 5. Work Orders
CREATE TABLE IF NOT EXISTS work_orders (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id                 UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  resident_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  technician_id           UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  preferred_technician_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  category                VARCHAR(20) NOT NULL CHECK (category IN ('PLUMBING', 'ELECTRICAL', 'GENERAL')),
  severity                VARCHAR(20) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT_OUTAGE')),
  is_urgent_outage        BOOLEAN NOT NULL DEFAULT FALSE,
  title                   VARCHAR(200) NOT NULL,
  description             TEXT NOT NULL,
  ai_summary              TEXT NULL,
  status                  VARCHAR(20) NOT NULL CHECK (status IN ('OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED')),
  scheduled_date          DATE NULL,
  scheduled_time_slot     VARCHAR(40) NULL,
  photo_doc_id            VARCHAR(64) NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_orders_unit_status ON work_orders (unit_id, status);
CREATE INDEX IF NOT EXISTS idx_work_orders_tech_status ON work_orders (technician_id, status);
CREATE INDEX IF NOT EXISTS idx_work_orders_resident_status ON work_orders (resident_id, status);
CREATE INDEX IF NOT EXISTS idx_work_orders_open_priority ON work_orders (status, is_urgent_outage DESC, created_at ASC) WHERE status = 'OPEN';

-- 6. Post-Repair Ticket Feedback
CREATE TABLE IF NOT EXISTS ticket_feedback (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id        UUID NOT NULL UNIQUE REFERENCES work_orders(id) ON DELETE CASCADE,
  resident_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  technician_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating               INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment              TEXT NULL,
  is_community_visible BOOLEAN NOT NULL DEFAULT TRUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_feedback_tech_visible
  ON ticket_feedback (technician_id, is_community_visible, created_at DESC);

-- 7. Rent Invoices
CREATE TABLE IF NOT EXISTS rent_invoices (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id            UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  resident_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  billing_month      VARCHAR(7) NOT NULL,
  rent_amount           NUMERIC(10,2) NOT NULL,
  maintenance_amount    NUMERIC(10,2) NOT NULL,
  utility_amount        NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  water_amount          NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  electricity_amount    NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  repair_amount         NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  tax_amount            NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  total_amount          NUMERIC(10,2) NOT NULL,
  is_vacation_adjusted  BOOLEAN NOT NULL DEFAULT FALSE,
  admin_adjustment_note TEXT NULL,
  status                VARCHAR(20) NOT NULL CHECK (status IN ('UNPAID', 'PAID')),
  due_date           DATE NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_invoice_unit_month UNIQUE (unit_id, billing_month)
);

CREATE INDEX IF NOT EXISTS idx_rent_invoices_unit_month
  ON rent_invoices (unit_id, billing_month DESC);

-- 8. Rent Payments (with Idempotency Key)
CREATE TABLE IF NOT EXISTS rent_payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id      UUID NOT NULL REFERENCES rent_invoices(id) ON DELETE CASCADE,
  resident_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  amount_paid     NUMERIC(10,2) NOT NULL,
  payment_method  VARCHAR(40) NOT NULL,
  receipt_number  VARCHAR(64) NOT NULL UNIQUE,
  paid_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rent_payments_invoice
  ON rent_payments (invoice_id);

-- 9. Expense Entries (Monthly & Yearly Intake/Outake & Unnecessary Spend Tracker)
CREATE TABLE IF NOT EXISTS expense_entries (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resident_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  unit_id                UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  entry_type             VARCHAR(10) NOT NULL DEFAULT 'OUTAKE' CHECK (entry_type IN ('INTAKE', 'OUTAKE')),
  category               VARCHAR(20) NOT NULL CHECK (category IN ('RENT', 'MAINTENANCE', 'UTILITY', 'REPAIR', 'REFUND', 'DEPOSIT', 'OTHER')),
  amount                 NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  expense_date           DATE NOT NULL,
  year                   INTEGER NOT NULL,
  month                  INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  reference_id           VARCHAR(120) NULL,
  notes                  TEXT NULL,
  is_flagged_unnecessary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expense_resident_year ON expense_entries (resident_id, year, month);
CREATE INDEX IF NOT EXISTS idx_expense_unit_year_month ON expense_entries (unit_id, year, month);

-- 10. Transactional Outbox Events (CDC)
CREATE TABLE IF NOT EXISTS outbox_events (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type VARCHAR(64) NOT NULL,
  aggregate_id   VARCHAR(64) NOT NULL,
  event_type     VARCHAR(80) NOT NULL,
  payload        JSONB NOT NULL,
  published      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_unpublished ON outbox_events (published, created_at);

-- 11. Auditable AI Agent Benchmark Register (ai-agent-evaluation-benchmarking)
CREATE TYPE benchmark_suite_domain_enum AS ENUM (
  'PropPulse-PhotoTriage',
  'PropPulse-ResidentCopilot',
  'PropPulse-E2E-Agentic',
  'SWE-bench Verified',
  'WebArena',
  'AgentBench',
  'HumanEval-Rust',
  'Web3AuditBench'
);

CREATE TYPE regression_verdict_enum AS ENUM (
  'Improved with evidence',
  'No demonstrated change',
  'Regressed with evidence',
  'Inconclusive'
);

CREATE TABLE IF NOT EXISTS ai_benchmark_runs (
  benchmark_run_id            SERIAL PRIMARY KEY,
  baseline_run_id             INTEGER NULL REFERENCES ai_benchmark_runs(benchmark_run_id),
  evaluated_agent_model       VARCHAR(64) NOT NULL,
  benchmark_suite_domain      benchmark_suite_domain_enum NOT NULL,
  suite_revision              VARCHAR(64) NOT NULL,
  tasks_evaluated_count       INTEGER NOT NULL CHECK (tasks_evaluated_count >= 0),
  tasks_passed_count          INTEGER NOT NULL CHECK (tasks_passed_count >= 0),
  tasks_failed_count          INTEGER NOT NULL CHECK (tasks_failed_count >= 0),
  tasks_skipped_count         INTEGER NOT NULL DEFAULT 0 CHECK (tasks_skipped_count >= 0),
  pass_rate_percentage        NUMERIC(5,2) NULL CHECK (pass_rate_percentage BETWEEN 0.00 AND 100.00),
  tool_calls_total            INTEGER NOT NULL DEFAULT 0 CHECK (tool_calls_total >= 0),
  tool_calls_invalid          INTEGER NOT NULL DEFAULT 0 CHECK (tool_calls_invalid >= 0),
  tool_hallucination_rate_pct NUMERIC(5,2) NULL CHECK (tool_hallucination_rate_pct BETWEEN 0.00 AND 100.00),
  urgent_outage_recall        NUMERIC(5,4) NULL CHECK (urgent_outage_recall BETWEEN 0.0000 AND 1.0000),
  position_consistency_rate   NUMERIC(5,4) NULL CHECK (position_consistency_rate BETWEEN 0.0000 AND 1.0000),
  average_tokens_per_task     INTEGER NOT NULL CHECK (average_tokens_per_task >= 0),
  total_run_cost_usd          NUMERIC(10,4) NOT NULL CHECK (total_run_cost_usd >= 0.0000),
  cost_per_solved_task_usd    NUMERIC(8,4) NULL CHECK (cost_per_solved_task_usd >= 0.0000),
  security_audit_score        NUMERIC(5,2) NULL CHECK (security_audit_score BETWEEN 0.00 AND 100.00),
  regression_verdict          regression_verdict_enum NOT NULL DEFAULT 'Inconclusive',
  evaluation_lead             VARCHAR(64) NOT NULL,
  audit_reference             VARCHAR(255) NOT NULL,
  target_architecture         VARCHAR(255) NOT NULL,
  benchmark_execution_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_task_outcome_sum
    CHECK (tasks_passed_count + tasks_failed_count + tasks_skipped_count = tasks_evaluated_count),
  CONSTRAINT chk_tool_calls_valid
    CHECK (tool_calls_invalid <= tool_calls_total),
  CONSTRAINT chk_zero_solve_cost_policy
    CHECK (tasks_passed_count > 0 OR cost_per_solved_task_usd IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_ai_benchmark_domain_date
  ON ai_benchmark_runs (benchmark_suite_domain, benchmark_execution_date DESC);

-- 12. Smart Package Groups (Consolidates multiple parcels per resident/unit into one bay + QR)
CREATE TABLE IF NOT EXISTS package_groups (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id       UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  resident_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bin_code      VARCHAR(32) NOT NULL,
  pickup_jti    UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  status        VARCHAR(20) NOT NULL DEFAULT 'OPEN_COLLECTION' CHECK (status IN ('OPEN_COLLECTION', 'COLLECTED')),
  package_count INTEGER NOT NULL DEFAULT 0 CHECK (package_count >= 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  collected_at  TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_open_package_group_per_unit
  ON package_groups (unit_id)
  WHERE status = 'OPEN_COLLECTION';

-- 13. Package Items (Individual parcels grouped under package_groups)
CREATE TABLE IF NOT EXISTS package_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id              UUID NOT NULL REFERENCES package_groups(id) ON DELETE CASCADE,
  carrier               VARCHAR(60) NOT NULL,
  tracking_code         VARCHAR(80) NOT NULL,
  received_by_guard_id  UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  notes                 TEXT NULL,
  received_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_package_items_group_received
  ON package_items (group_id, received_at DESC);

-- 14. Guest & Courier Visits (Gate Pass + Walk-In Tracking)
CREATE TABLE IF NOT EXISTS guest_visits (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  jti             UUID NULL UNIQUE,
  unit_id         UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  resident_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guard_id        UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  visitor_name    VARCHAR(120) NOT NULL,
  visitor_type    VARCHAR(20) NOT NULL CHECK (visitor_type IN ('GUEST', 'COURIER')),
  phone           VARCHAR(30) NULL,
  vehicle_details VARCHAR(120) NULL,
  entry_time      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  exit_time       TIMESTAMPTZ NULL,
  expires_at      TIMESTAMPTZ NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'INSIDE' CHECK (status IN ('INSIDE', 'EXITED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guest_visits_unit_status ON guest_visits (unit_id, status);
CREATE INDEX IF NOT EXISTS idx_guest_visits_status_entry ON guest_visits (status, entry_time DESC);

-- 15. Community Notices
CREATE TABLE IF NOT EXISTS community_notices (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      VARCHAR(200) NOT NULL,
  body       TEXT NOT NULL,
  category   VARCHAR(20) NOT NULL DEFAULT 'GENERAL' CHECK (category IN ('GENERAL', 'MAINTENANCE', 'SECURITY', 'URGENT')),
  is_pinned  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_notices_pinned_created
  ON community_notices (is_pinned DESC, created_at DESC);

-- 16. Notifications (Email & SMS Dispatch Log)
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel    VARCHAR(16) NOT NULL CHECK (channel IN ('EMAIL', 'SMS')),
  recipient  VARCHAR(160) NOT NULL,
  subject    VARCHAR(200) NOT NULL,
  message    TEXT NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  status     VARCHAR(20) NOT NULL DEFAULT 'SENT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications (user_id, created_at DESC);

-- ==============================================================================
-- SEED DATA (Deterministic UUIDs for Reliable Local Demo & Integration Tests)
-- ==============================================================================

INSERT INTO units (id, complex_name, unit_number, tower, floor, monthly_rent, monthly_maintenance) VALUES
  ('11111111-1111-4111-8111-111111111101', 'PropPulse Crestwood Residency', 'A-402', 'Tower A', 4, 24000.00, 3500.00),
  ('11111111-1111-4111-8111-111111111102', 'PropPulse Crestwood Residency', 'B-205', 'Tower B', 2, 21000.00, 3200.00)
ON CONFLICT (unit_number) DO NOTHING;

INSERT INTO users (id, name, email, phone, role, specialty, unit_id, household_work_profile, has_daytime_household_member, work_hours_start, work_hours_end) VALUES
  ('22222222-2222-4222-8222-222222222201', 'Aarav Menon', 'aarav.menon@proppulse.local', '+91-9876500001', 'RESIDENT', NULL, '11111111-1111-4111-8111-111111111101', 'WORKING_PROFESSIONAL', FALSE, '09:00', '18:00'),
  ('22222222-2222-4222-8222-222222222202', 'Diya Nair', 'diya.nair@proppulse.local', '+91-9876500002', 'RESIDENT', NULL, '11111111-1111-4111-8111-111111111102', 'NON_WORKING_DAYTIME', TRUE, '09:00', '18:00'),
  ('22222222-2222-4222-8222-222222222203', 'Karthik Pillai', 'karthik.plumb@proppulse.local', '+91-9876500003', 'TECHNICIAN', 'PLUMBING', NULL, 'WORKING_PROFESSIONAL', FALSE, '08:00', '20:00'),
  ('22222222-2222-4222-8222-222222222204', 'Rohan Varma', 'rohan.elec@proppulse.local', '+91-9876500004', 'TECHNICIAN', 'ELECTRICAL', NULL, 'WORKING_PROFESSIONAL', FALSE, '08:00', '20:00'),
  ('22222222-2222-4222-8222-222222222205', 'Suresh Kumar', 'suresh.guard@proppulse.local', '+91-9876500005', 'GUARD', NULL, NULL, 'WORKING_PROFESSIONAL', FALSE, '08:00', '20:00'),
  ('22222222-2222-4222-8222-222222222206', 'Meera Thomas', 'meera.admin@proppulse.local', '+91-9876500006', 'ADMIN', NULL, NULL, 'WORKING_PROFESSIONAL', FALSE, '09:00', '18:00')
ON CONFLICT (email) DO NOTHING;

-- Seed Completed Work Orders & Community Technician Ratings
INSERT INTO work_orders (id, unit_id, resident_id, technician_id, preferred_technician_id, category, severity, is_urgent_outage, title, description, ai_summary, status, scheduled_date, scheduled_time_slot) VALUES
  ('55555555-5555-4555-8555-555555555501', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '22222222-2222-4222-8222-222222222203', '22222222-2222-4222-8222-222222222203', 'PLUMBING', 'MEDIUM', FALSE, 'Kitchen sink P-trap drip', 'Slow drip under kitchen sink cabinet.', 'Medium plumbing leak under sink; seal replacement needed.', 'COMPLETED', CURRENT_DATE - 7, '18:30-19:30'),
  ('55555555-5555-4555-8555-555555555502', '11111111-1111-4111-8111-111111111102', '22222222-2222-4222-8222-222222222202', '22222222-2222-4222-8222-222222222204', NULL, 'ELECTRICAL', 'HIGH', FALSE, 'Bedroom MCB tripping', 'Breaker trips whenever AC starts.', 'High electrical load/MCB fault; inspect breaker.', 'COMPLETED', CURRENT_DATE - 4, '11:00-12:00')
ON CONFLICT (id) DO NOTHING;

INSERT INTO ticket_feedback (id, work_order_id, resident_id, technician_id, rating, comment, is_community_visible) VALUES
  ('66666666-6666-4666-8666-666666666601', '55555555-5555-4555-8555-555555555501', '22222222-2222-4222-8222-222222222201', '22222222-2222-4222-8222-222222222203', 5, 'Arrived on time in the evening slot and fixed the sink seal cleanly.', TRUE),
  ('66666666-6666-4666-8666-666666666602', '55555555-5555-4555-8555-555555555502', '22222222-2222-4222-8222-222222222202', '22222222-2222-4222-8222-222222222204', 5, 'Diagnosed the faulty MCB quickly during daytime visit.', TRUE)
ON CONFLICT (work_order_id) DO NOTHING;

INSERT INTO leases (id, unit_id, resident_id, start_date, end_date, status) VALUES
  ('33333333-3333-4333-8333-333333333301', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2025-01-01', '2027-12-31', 'ACTIVE'),
  ('33333333-3333-4333-8333-333333333302', '11111111-1111-4111-8111-111111111102', '22222222-2222-4222-8222-222222222202', '2025-06-01', '2027-05-31', 'ACTIVE')
ON CONFLICT (id) DO NOTHING;

-- Pre-populated Mutual Availability Slots (overlapping windows for Today & Tomorrow)
INSERT INTO availability_slots (user_id, role, slot_date, start_time, end_time, is_booked) VALUES
  -- Resident Aarav Menon
  ('22222222-2222-4222-8222-222222222201', 'RESIDENT', CURRENT_DATE, '14:00', '16:00', FALSE),
  ('22222222-2222-4222-8222-222222222201', 'RESIDENT', CURRENT_DATE + 1, '10:00', '12:00', FALSE),
  -- Plumber Karthik Pillai (overlaps 14:00-16:00 today & 10:00-12:00 tomorrow)
  ('22222222-2222-4222-8222-222222222203', 'TECHNICIAN', CURRENT_DATE, '14:00', '16:00', FALSE),
  ('22222222-2222-4222-8222-222222222203', 'TECHNICIAN', CURRENT_DATE + 1, '10:00', '12:00', FALSE),
  -- Electrician Rohan Varma (overlaps 14:00-16:00 today & 10:00-12:00 tomorrow)
  ('22222222-2222-4222-8222-222222222204', 'TECHNICIAN', CURRENT_DATE, '14:00', '16:00', FALSE),
  ('22222222-2222-4222-8222-222222222204', 'TECHNICIAN', CURRENT_DATE + 1, '10:00', '12:00', FALSE)
ON CONFLICT (user_id, slot_date, start_time, end_time) DO NOTHING;

-- 6+ Months of Historical Invoices across 2025-2026 for Unit A-402 (Aarav Menon)
INSERT INTO rent_invoices (id, unit_id, resident_id, billing_month, rent_amount, maintenance_amount, utility_amount, repair_amount, tax_amount, total_amount, status, due_date) VALUES
  ('44444444-4444-4444-8444-444444444401', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2025-11', 24000.00, 3500.00, 1450.00, 0.00, 630.00, 29580.00, 'PAID', '2025-11-05'),
  ('44444444-4444-4444-8444-444444444402', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2025-12', 24000.00, 3500.00, 1620.00, 450.00, 711.00, 30281.00, 'PAID', '2025-12-05'),
  ('44444444-4444-4444-8444-444444444403', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2026-08', 24000.00, 3500.00, 1780.00, 0.00, 630.00, 29910.00, 'PAID', '2026-08-05'),
  ('44444444-4444-4444-8444-444444444404', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2026-09', 24000.00, 3500.00, 1690.00, 0.00, 630.00, 29820.00, 'PAID', '2026-09-05'),
  ('44444444-4444-4444-8444-444444444405', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2026-10', 24000.00, 3500.00, 1850.00, 600.00, 738.00, 30688.00, 'PAID', '2026-10-05'),
  ('44444444-4444-4444-8444-444444444406', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2026-11', 24000.00, 3500.00, 1720.00, 0.00, 630.00, 29850.00, 'PAID', '2026-11-05'),
  ('44444444-4444-4444-8444-444444444407', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', '2026-12', 24000.00, 3500.00, 2150.00, 850.00, 783.00, 31283.00, 'UNPAID', '2026-12-15')
ON CONFLICT (unit_id, billing_month) DO NOTHING;

UPDATE rent_invoices
SET
  water_amount = ROUND(utility_amount * 0.35, 2),
  electricity_amount = utility_amount - ROUND(utility_amount * 0.35, 2)
WHERE water_amount = 0 AND electricity_amount = 0 AND utility_amount > 0;

-- Seed Paid Receipts for Historical Months
INSERT INTO rent_payments (invoice_id, resident_id, idempotency_key, amount_paid, payment_method, receipt_number, paid_at) VALUES
  ('44444444-4444-4444-8444-444444444401', '22222222-2222-4222-8222-222222222201', 'seed-pay-2025-11', 29580.00, 'UPI_SIMULATED', 'RCPT-202511-A402', '2025-11-04 10:15:00+05:30'),
  ('44444444-4444-4444-8444-444444444402', '22222222-2222-4222-8222-222222222201', 'seed-pay-2025-12', 30281.00, 'UPI_SIMULATED', 'RCPT-202512-A402', '2025-12-04 11:20:00+05:30'),
  ('44444444-4444-4444-8444-444444444403', '22222222-2222-4222-8222-222222222201', 'seed-pay-2026-08', 29910.00, 'UPI_SIMULATED', 'RCPT-202608-A402', '2026-08-03 09:45:00+05:30'),
  ('44444444-4444-4444-8444-444444444404', '22222222-2222-4222-8222-222222222201', 'seed-pay-2026-09', 29820.00, 'UPI_SIMULATED', 'RCPT-202609-A402', '2026-09-04 14:10:00+05:30'),
  ('44444444-4444-4444-8444-444444444405', '22222222-2222-4222-8222-222222222201', 'seed-pay-2026-10', 30688.00, 'UPI_SIMULATED', 'RCPT-202610-A402', '2026-10-03 16:30:00+05:30'),
  ('44444444-4444-4444-8444-444444444406', '22222222-2222-4222-8222-222222222201', 'seed-pay-2026-11', 29850.00, 'UPI_SIMULATED', 'RCPT-202611-A402', '2026-11-04 12:05:00+05:30')
ON CONFLICT (idempotency_key) DO NOTHING;

-- Seed Monthly & Yearly Expense Ledger Entries (2025 & 2026)
INSERT INTO expense_entries (resident_id, unit_id, category, amount, expense_date, year, month, reference_id, notes) VALUES
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'RENT', 24000.00, '2025-11-04', 2025, 11, 'RCPT-202511-A402', 'Monthly rent Nov 2025'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'MAINTENANCE', 3500.00, '2025-11-04', 2025, 11, 'RCPT-202511-A402', 'Society maintenance Nov 2025'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'UTILITY', 1450.00, '2025-11-04', 2025, 11, 'RCPT-202511-A402', 'Water & DG backup Nov 2025'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'RENT', 24000.00, '2025-12-04', 2025, 12, 'RCPT-202512-A402', 'Monthly rent Dec 2025'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'REPAIR', 450.00, '2025-12-04', 2025, 12, 'RCPT-202512-A402', 'Sink valve replacement'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'RENT', 24000.00, '2026-08-03', 2026, 8, 'RCPT-202608-A402', 'Monthly rent Aug 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'MAINTENANCE', 3500.00, '2026-08-03', 2026, 8, 'RCPT-202608-A402', 'Society maintenance Aug 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'UTILITY', 1780.00, '2026-08-03', 2026, 8, 'RCPT-202608-A402', 'Water & DG backup Aug 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'RENT', 24000.00, '2026-09-04', 2026, 9, 'RCPT-202609-A402', 'Monthly rent Sep 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'MAINTENANCE', 3500.00, '2026-09-04', 2026, 9, 'RCPT-202609-A402', 'Society maintenance Sep 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'UTILITY', 1690.00, '2026-09-04', 2026, 9, 'RCPT-202609-A402', 'Water & DG backup Sep 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'RENT', 24000.00, '2026-10-03', 2026, 10, 'RCPT-202610-A402', 'Monthly rent Oct 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'MAINTENANCE', 3500.00, '2026-10-03', 2026, 10, 'RCPT-202610-A402', 'Society maintenance Oct 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'UTILITY', 1850.00, '2026-10-03', 2026, 10, 'RCPT-202610-A402', 'Water & DG backup Oct 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'REPAIR', 600.00, '2026-10-03', 2026, 10, 'RCPT-202610-A402', 'MCB switch replacement'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'RENT', 24000.00, '2026-11-04', 2026, 11, 'RCPT-202611-A402', 'Monthly rent Nov 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'MAINTENANCE', 3500.00, '2026-11-04', 2026, 11, 'RCPT-202611-A402', 'Society maintenance Nov 2026'),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'UTILITY', 1720.00, '2026-11-04', 2026, 11, 'RCPT-202611-A402', 'Water & DG backup Nov 2026');

-- Seed Sample Intake Credits & Potentially Unnecessary Outake Entries (Dec 2026) for AI Analysis
INSERT INTO expense_entries (id, resident_id, unit_id, entry_type, category, amount, expense_date, year, month, reference_id, notes, is_flagged_unnecessary) VALUES
  ('77777777-7777-4777-8777-777777777701', '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'INTAKE', 'REFUND', 1200.00, '2026-12-02', 2026, 12, 'CR-202612-01', 'Common area solar credit adjustment', FALSE),
  ('77777777-7777-4777-8777-777777777702', '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'OUTAKE', 'OTHER', 950.00, '2026-12-06', 2026, 12, 'SUB-DUP-01', 'Duplicate clubhouse gym add-on fee', TRUE),
  ('77777777-7777-4777-8777-777777777703', '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'OUTAKE', 'OTHER', 950.00, '2026-12-07', 2026, 12, 'SUB-DUP-02', 'Duplicate clubhouse gym add-on fee', TRUE)
ON CONFLICT (id) DO NOTHING;

-- Seed Grouped Bulk Packages in Bay A-402
INSERT INTO package_groups (id, unit_id, resident_id, bin_code, pickup_jti, status, package_count) VALUES
  ('88888888-8888-4888-8888-888888888801', '11111111-1111-4111-8111-111111111101', '22222222-2222-4222-8222-222222222201', 'BAY-A402', '99999999-9999-4999-8999-999999999901', 'OPEN_COLLECTION', 2)
ON CONFLICT (id) DO NOTHING;

INSERT INTO package_items (id, group_id, carrier, tracking_code, received_by_guard_id, notes) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', '88888888-8888-4888-8888-888888888801', 'Amazon', 'AMZ-8841209', '22222222-2222-4222-8222-222222222205', 'Medium electronics box'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', '88888888-8888-4888-8888-888888888801', 'BlueDart', 'BD-5519034', '22222222-2222-4222-8222-222222222205', 'Document envelope')
ON CONFLICT (id) DO NOTHING;
