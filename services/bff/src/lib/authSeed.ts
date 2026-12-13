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

async function upsertNamedUser(
  pgPool: Pool,
  u: {
    id: string;
    name: string;
    username: string;
    passwordHash: string;
    email: string;
    phone: string;
    address: string;
    role: 'ADMIN' | 'RESIDENT' | 'GUARD' | 'TECHNICIAN';
    specialty?: 'PLUMBING' | 'ELECTRICAL' | 'GENERAL' | null;
    unitId?: string | null;
    profile?: 'WORKING_PROFESSIONAL' | 'NON_WORKING_DAYTIME' | 'HYBRID_WFH';
    hasDaytime?: boolean;
    forcePasswordReset?: boolean;
  },
): Promise<void> {
  const existing = await pgPool.query<{ id: string }>(
    `SELECT id FROM users
     WHERE LOWER(username) = LOWER($1) OR id = $2
     ORDER BY (LOWER(username) = LOWER($1)) DESC
     LIMIT 1`,
    [u.username, u.id],
  );

  if (existing.rows.length > 0) {
    const existingId = existing.rows[0]!.id;
    await pgPool.query(
      `UPDATE users
       SET name = $1,
           username = COALESCE(username, $2),
           password_hash = ${u.forcePasswordReset ? '$3' : 'COALESCE(password_hash, $3)'},
           address = COALESCE(address, $4),
           unit_id = COALESCE($5, unit_id),
           specialty = COALESCE($6, specialty),
           is_active = COALESCE(is_active, TRUE)
       WHERE id = $7`,
      [
        u.name,
        u.username,
        u.passwordHash,
        u.address,
        u.unitId ?? null,
        u.specialty ?? null,
        existingId,
      ],
    );
    return;
  }

  await pgPool.query(
    `INSERT INTO users (
       id, name, username, password_hash, email, phone, address, role, specialty, unit_id,
       household_work_profile, has_daytime_household_member, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, TRUE)
     ON CONFLICT DO NOTHING`,
    [
      u.id,
      u.name,
      u.username,
      u.passwordHash,
      u.email,
      u.phone,
      u.address,
      u.role,
      u.specialty ?? null,
      u.unitId ?? null,
      u.profile ?? 'WORKING_PROFESSIONAL',
      u.hasDaytime ?? false,
    ],
  );
}

export async function ensureAuthSchemaAndSeed(pgPool: Pool): Promise<void> {
  await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(60) UNIQUE`);
  await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT`);
  await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT`);
  await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`);

  if (process.env.NODE_ENV === 'production') {
    return;
  }

  // Ensure named units + remaining units up to 25 exist across Towers A-D
  const namedUnits = [
    { id: '11111111-1111-4111-8111-111111111101', unitNumber: 'A-402', tower: 'Tower A', floor: 4, rent: 24000, maint: 3500 },
    { id: '11111111-1111-4111-8111-111111111102', unitNumber: 'B-205', tower: 'Tower B', floor: 2, rent: 21000, maint: 3200 },
    { id: '11111111-1111-4111-8111-111111111201', unitNumber: 'A-401', tower: 'Tower A', floor: 4, rent: 24500, maint: 3500 },
    { id: '11111111-1111-4111-8111-111111111202', unitNumber: 'B-201', tower: 'Tower B', floor: 2, rent: 21500, maint: 3200 },
    { id: '11111111-1111-4111-8111-111111111203', unitNumber: 'B-202', tower: 'Tower B', floor: 2, rent: 21500, maint: 3200 },
  ];

  for (const u of namedUnits) {
    await pgPool.query(
      `INSERT INTO units (id, complex_name, unit_number, tower, floor, monthly_rent, monthly_maintenance)
       VALUES ($1, 'PropPulse Crestwood Residency', $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [u.id, u.unitNumber, u.tower, u.floor, u.rent, u.maint],
    );
  }

  const towers = ['Tower A', 'Tower B', 'Tower C', 'Tower D'];
  for (let i = 6; i <= 25; i++) {
    const id = deterministicUuid('11111111-1111-4111-8111-', i);
    const tower = towers[(i - 1) % towers.length]!;
    const floor = ((i - 1) % 5) + 1;
    const unitNumber = `${tower.slice(-1)}-${floor}${String(i).padStart(2, '0')}`;
    await pgPool.query(
      `INSERT INTO units (id, complex_name, unit_number, tower, floor, monthly_rent, monthly_maintenance)
       VALUES ($1, 'PropPulse Crestwood Residency', $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [id, unitNumber, tower, floor, 20000 + (i % 5) * 1500, 3000 + (i % 3) * 250],
    );
  }

  const allUnitsRes = await pgPool.query<{ id: string; unit_number: string }>(
    `SELECT id, unit_number FROM units ORDER BY unit_number ASC`,
  );
  const unitIdByNumber = new Map(allUnitsRes.rows.map((r) => [r.unit_number, r.id]));
  const unitIds = allUnitsRes.rows.map((r) => r.id);

  const defaultUserHash = hashPassword('PropPulse@123');
  const adminHash = hashPassword('admin123');

  // 1 Admin: Meera Thomas (username 'admin', password 'admin123')
  await upsertNamedUser(pgPool, {
    id: '22222222-2222-4222-8222-222222222206',
    name: 'Meera Thomas',
    username: 'admin',
    passwordHash: adminHash,
    email: 'meera.thomas@proppulse.in',
    phone: '+91-9845010001',
    address: 'Management Office, Tower A Ground Floor, Crestwood Residency, Bengaluru 560066',
    role: 'ADMIN',
  });

  // Authentic Named Owners / Residents (+ user1)
  const namedResidents = [
    {
      id: '22222222-2222-4222-8222-222222222201',
      name: 'Arjun Nair',
      username: 'resident1',
      email: 'arjun.nair@crestwood.in',
      phone: '+91-9845020001',
      unitNumber: 'A-402',
      address: 'Flat A-402, Tower A, Crestwood Residency, Whitefield, Bengaluru 560066',
      profile: 'WORKING_PROFESSIONAL',
      hasDaytime: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      name: 'Priya Menon',
      username: 'resident2',
      email: 'priya.menon@crestwood.in',
      phone: '+91-9845020002',
      unitNumber: 'A-401',
      address: 'Flat A-401, Tower A, Crestwood Residency, Whitefield, Bengaluru 560066',
      profile: 'NON_WORKING_DAYTIME',
      hasDaytime: true,
    },
    {
      id: '22222222-2222-4222-8222-222222221003',
      name: 'Karthik Iyer',
      username: 'resident3',
      email: 'karthik.iyer@crestwood.in',
      phone: '+91-9845020003',
      unitNumber: 'B-201',
      address: 'Flat B-201, Tower B, Crestwood Residency, Whitefield, Bengaluru 560066',
      profile: 'HYBRID_WFH',
      hasDaytime: true,
    },
    {
      id: '22222222-2222-4222-8222-222222221004',
      name: 'Sneha Pillai',
      username: 'resident4',
      email: 'sneha.pillai@crestwood.in',
      phone: '+91-9845020004',
      unitNumber: 'B-202',
      address: 'Flat B-202, Tower B, Crestwood Residency, Whitefield, Bengaluru 560066',
      profile: 'WORKING_PROFESSIONAL',
      hasDaytime: false,
    },
    {
      id: '22222222-2222-4222-8222-222222221005',
      name: 'Diya Nair',
      username: 'user1',
      email: 'diya.nair@crestwood.in',
      phone: '+91-9845020005',
      unitNumber: 'B-205',
      address: 'Flat B-205, Tower B, Crestwood Residency, Whitefield, Bengaluru 560066',
      profile: 'HYBRID_WFH',
      hasDaytime: true,
      forcePasswordReset: true,
    },
  ] as const;

  for (const r of namedResidents) {
    const unitId = unitIdByNumber.get(r.unitNumber) ?? unitIds[0]!;
    await upsertNamedUser(pgPool, {
      id: r.id,
      name: r.name,
      username: r.username,
      passwordHash: defaultUserHash,
      email: r.email,
      phone: r.phone,
      address: r.address,
      role: 'RESIDENT',
      unitId,
      profile: r.profile,
      hasDaytime: r.hasDaytime,
      forcePasswordReset: 'forcePasswordReset' in r ? r.forcePasswordReset : false,
    });
  }

  // Remaining Residents (6..100)
  const workProfiles = ['WORKING_PROFESSIONAL', 'NON_WORKING_DAYTIME', 'HYBRID_WFH'] as const;
  for (let i = 6; i <= 100; i++) {
    const id = deterministicUuid('22222222-2222-4222-8222-', 1000 + i);
    const username = `resident${i}`;
    const email = `resident${i}@crestwood.in`;
    const phone = `+91-98766${String(i).padStart(5, '0')}`;
    const unitId = unitIds[(i - 1) % unitIds.length]!;
    const address = `Crestwood Residency, Whitefield, Bengaluru 560066`;
    const profile = workProfiles[i % workProfiles.length]!;
    const hasDaytime = profile !== 'WORKING_PROFESSIONAL';

    await pgPool.query(
      `INSERT INTO users (
         id, name, username, password_hash, email, phone, address, role, unit_id,
         household_work_profile, has_daytime_household_member, is_active
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'RESIDENT', $8, $9, $10, TRUE)
       ON CONFLICT DO NOTHING`,
      [id, syntheticName(i), username, defaultUserHash, email, phone, address, unitId, profile, hasDaytime],
    );
  }

  // Security Guards (preserving ...2205 for existing FK references)
  const namedGuards = [
    {
      id: '22222222-2222-4222-8222-222222222205',
      name: 'Vikram Singh',
      username: 'guard1',
      email: 'vikram.singh@crestwood.in',
      phone: '+91-9845030001',
      address: 'Main Gate Security Cabin, Crestwood Residency, Whitefield, Bengaluru 560066',
    },
    {
      id: '22222222-2222-4222-8222-222222222002',
      name: 'Rajesh Nair',
      username: 'guard2',
      email: 'rajesh.nair@crestwood.in',
      phone: '+91-9845030002',
      address: 'North Gate Security Cabin, Crestwood Residency, Whitefield, Bengaluru 560066',
    },
  ];
  for (const g of namedGuards) {
    await upsertNamedUser(pgPool, {
      id: g.id,
      name: g.name,
      username: g.username,
      passwordHash: defaultUserHash,
      email: g.email,
      phone: g.phone,
      address: g.address,
      role: 'GUARD',
    });
  }

  for (let i = 3; i <= 10; i++) {
    const id = deterministicUuid('22222222-2222-4222-8222-', 2000 + i);
    const username = `guard${i}`;
    const email = `guard${i}@crestwood.in`;
    const phone = `+91-98767${String(i).padStart(5, '0')}`;
    const address = `Security Quarters Block ${i}, Crestwood Residency, Bengaluru 560066`;
    await pgPool.query(
      `INSERT INTO users (id, name, username, password_hash, email, phone, address, role, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'GUARD', TRUE)
       ON CONFLICT DO NOTHING`,
      [id, syntheticName(100 + i), username, defaultUserHash, email, phone, address],
    );
  }

  // Technicians (preserving ...2203 and ...2204 for existing FK references)
  const namedTechs = [
    {
      id: '22222222-2222-4222-8222-222222222203',
      name: 'Karthik Pillai',
      username: 'tech1',
      email: 'karthik.pillai@crestwood.in',
      phone: '+91-9845040001',
      address: 'Maintenance Bay 1, Crestwood Residency, Whitefield, Bengaluru 560066',
      specialty: 'PLUMBING',
    },
    {
      id: '22222222-2222-4222-8222-222222222204',
      name: 'Rohan Varma',
      username: 'tech2',
      email: 'rohan.varma@crestwood.in',
      phone: '+91-9845040002',
      address: 'Maintenance Bay 2, Crestwood Residency, Whitefield, Bengaluru 560066',
      specialty: 'ELECTRICAL',
    },
  ] as const;

  for (const t of namedTechs) {
    await upsertNamedUser(pgPool, {
      id: t.id,
      name: t.name,
      username: t.username,
      passwordHash: defaultUserHash,
      email: t.email,
      phone: t.phone,
      address: t.address,
      role: 'TECHNICIAN',
      specialty: t.specialty,
    });
  }

  const specialties = ['PLUMBING', 'ELECTRICAL', 'GENERAL'] as const;
  for (let i = 3; i <= 10; i++) {
    const id = deterministicUuid('22222222-2222-4222-8222-', 3000 + i);
    const username = `tech${i}`;
    const email = `tech${i}@crestwood.in`;
    const phone = `+91-98768${String(i).padStart(5, '0')}`;
    const address = `Maintenance Bay ${i}, Crestwood Residency, Bengaluru 560066`;
    const specialty = specialties[(i - 1) % specialties.length]!;
    await pgPool.query(
      `INSERT INTO users (id, name, username, password_hash, email, phone, address, role, specialty, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'TECHNICIAN', $8, TRUE)
       ON CONFLICT DO NOTHING`,
      [id, syntheticName(200 + i), username, defaultUserHash, email, phone, address, specialty],
    );
  }
}
