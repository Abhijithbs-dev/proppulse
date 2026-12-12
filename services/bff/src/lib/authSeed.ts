import type { Pool } from 'pg';
import { hashPassword } from '@proppulse/shared';

const FIRST_NAMES = [
  'Aarav', 'Diya', 'Vikram', 'Sneha', 'Karthik', 'Rohan', 'Arjun', 'Priya', 'Neha', 'Aditya',
  'Kavya', 'Siddharth', 'Anjali', 'Rahul', 'Pooja', 'Nikhil', 'Ishaan', 'Meera', 'Varun', 'Tanvi',
];
const LAST_NAMES = [
  'Menon', 'Nair', 'Rao', 'Kulkarni', 'Pillai', 'Varma', 'Das', 'Sharma', 'Iyer', 'Patel',
  'Reddy', 'Joshi', 'Kapoor', 'Malhotra', 'Bhat', 'Shetty', 'Verma', 'Gupta', 'Sen', 'Bose',
];

function syntheticName(index: number): string {
  const f = FIRST_NAMES[index % FIRST_NAMES.length]!;
  const l = LAST_NAMES[Math.floor(index / FIRST_NAMES.length) % LAST_NAMES.length]!;
  return `${f} ${l}`;
}

function deterministicUuid(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(12, '0')}`;
}

export async function ensureAuthSchemaAndSeed(pgPool: Pool): Promise<void> {
  await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(60) UNIQUE`);
  await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT`);

  if (process.env.NODE_ENV === 'production') {
    return;
  }

  // Ensure 25 units exist across Towers A-D (preserving initial A-402 & B-205 IDs)
  const unitIds: string[] = [
    '11111111-1111-4111-8111-111111111101',
    '11111111-1111-4111-8111-111111111102',
  ];
  const towers = ['Tower A', 'Tower B', 'Tower C', 'Tower D'];
  for (let i = 3; i <= 25; i++) {
    const id = deterministicUuid('11111111-1111-4111-8111-', i);
    const tower = towers[(i - 1) % towers.length]!;
    const floor = ((i - 1) % 5) + 1;
    const unitNumber = `${tower.slice(-1)}-${floor}${String(i).padStart(2, '0')}`;
    await pgPool.query(
      `INSERT INTO units (id, complex_name, unit_number, tower, floor, monthly_rent, monthly_maintenance)
       VALUES ($1, 'PropPulse Crestwood Residency', $2, $3, $4, $5, $6)
       ON CONFLICT (unit_number) DO NOTHING`,
      [id, unitNumber, tower, floor, 20000 + (i % 5) * 1500, 3000 + (i % 3) * 250],
    );
    unitIds.push(id);
  }

  const defaultUserHash = hashPassword('PropPulse@123');
  const adminHash = hashPassword('admin123');

  // 1 Admin: username 'admin', password 'admin123' (only set if missing so custom passwords persist)
  await pgPool.query(
    `INSERT INTO users (id, name, username, password_hash, email, phone, role)
     VALUES ('22222222-2222-4222-8222-222222222206', 'System Admin', 'admin', $1, 'admin@proppulse.local', '+91-9876500000', 'ADMIN')
     ON CONFLICT (id) DO UPDATE SET
       username = COALESCE(users.username, 'admin'),
       password_hash = COALESCE(users.password_hash, EXCLUDED.password_hash)`,
    [adminHash],
  );

  // 100 Residents (preserving ...2201 and ...2202 IDs for existing FK references)
  const workProfiles = ['WORKING_PROFESSIONAL', 'NON_WORKING_DAYTIME', 'HYBRID_WFH'] as const;
  for (let i = 1; i <= 100; i++) {
    const id =
      i === 1
        ? '22222222-2222-4222-8222-222222222201'
        : i === 2
          ? '22222222-2222-4222-8222-222222222202'
          : deterministicUuid('22222222-2222-4222-8222-', 1000 + i);
    const username = `resident${i}`;
    const email = `resident${i}@proppulse.local`;
    const phone = `+91-98766${String(i).padStart(5, '0')}`;
    const unitId = unitIds[(i - 1) % unitIds.length]!;
    const profile = workProfiles[i % workProfiles.length]!;
    const hasDaytime = profile !== 'WORKING_PROFESSIONAL';

    await pgPool.query(
      `INSERT INTO users (
         id, name, username, password_hash, email, phone, role, unit_id,
         household_work_profile, has_daytime_household_member
       ) VALUES ($1, $2, $3, $4, $5, $6, 'RESIDENT', $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         username = COALESCE(users.username, EXCLUDED.username),
         password_hash = COALESCE(users.password_hash, EXCLUDED.password_hash)`,
      [id, syntheticName(i), username, defaultUserHash, email, phone, unitId, profile, hasDaytime],
    );
  }

  // 10 Guards (preserving ...2205 for existing FK references)
  for (let i = 1; i <= 10; i++) {
    const id =
      i === 1
        ? '22222222-2222-4222-8222-222222222205'
        : deterministicUuid('22222222-2222-4222-8222-', 2000 + i);
    const username = `guard${i}`;
    const email = `guard${i}@proppulse.local`;
    const phone = `+91-98767${String(i).padStart(5, '0')}`;
    await pgPool.query(
      `INSERT INTO users (id, name, username, password_hash, email, phone, role)
       VALUES ($1, $2, $3, $4, $5, $6, 'GUARD')
       ON CONFLICT (id) DO UPDATE SET
         username = EXCLUDED.username,
         password_hash = COALESCE(users.password_hash, EXCLUDED.password_hash)`,
      [id, syntheticName(100 + i), username, defaultUserHash, email, phone],
    );
  }

  // 10 Technicians (preserving ...2203 and ...2204 for existing FK references)
  const specialties = ['PLUMBING', 'ELECTRICAL', 'GENERAL'] as const;
  for (let i = 1; i <= 10; i++) {
    const id =
      i === 1
        ? '22222222-2222-4222-8222-222222222203'
        : i === 2
          ? '22222222-2222-4222-8222-222222222204'
          : deterministicUuid('22222222-2222-4222-8222-', 3000 + i);
    const username = `tech${i}`;
    const email = `tech${i}@proppulse.local`;
    const phone = `+91-98768${String(i).padStart(5, '0')}`;
    const specialty = specialties[(i - 1) % specialties.length]!;
    await pgPool.query(
      `INSERT INTO users (id, name, username, password_hash, email, phone, role, specialty)
       VALUES ($1, $2, $3, $4, $5, $6, 'TECHNICIAN', $7)
       ON CONFLICT (id) DO UPDATE SET
         username = EXCLUDED.username,
         password_hash = COALESCE(users.password_hash, EXCLUDED.password_hash)`,
      [id, syntheticName(200 + i), username, defaultUserHash, email, phone, specialty],
    );
  }
}
