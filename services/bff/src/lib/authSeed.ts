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

  // Ensure performance indexes exist even on pre-initialized databases
  await Promise.all([
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_work_orders_resident_status ON work_orders (resident_id, status)`),
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_work_orders_open_priority ON work_orders (status, is_urgent_outage DESC, created_at ASC) WHERE status = 'OPEN'`),
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_ticket_feedback_tech_visible ON ticket_feedback (technician_id, is_community_visible, created_at DESC)`),
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_rent_invoices_unit_month ON rent_invoices (unit_id, billing_month DESC)`),
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_rent_payments_invoice ON rent_payments (invoice_id)`),
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_expense_unit_year_month ON expense_entries (unit_id, year, month)`),
    pgPool.query(`CREATE INDEX IF NOT EXISTS idx_package_items_group_received ON package_items (group_id, received_at DESC)`),
  ]);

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
  const extraUnits: Array<{
    id: string;
    unitNumber: string;
    tower: string;
    floor: number;
    rent: number;
    maint: number;
  }> = [];
  for (let i = 6; i <= 25; i++) {
    const tower = towers[(i - 1) % towers.length]!;
    const floor = ((i - 1) % 5) + 1;
    extraUnits.push({
      id: deterministicUuid('11111111-1111-4111-8111-', i),
      unitNumber: `${tower.slice(-1)}-${floor}${String(i).padStart(2, '0')}`,
      tower,
      floor,
      rent: 20000 + (i % 5) * 1500,
      maint: 3000 + (i % 3) * 250,
    });
  }
  await pgPool.query(
    `INSERT INTO units (id, complex_name, unit_number, tower, floor, monthly_rent, monthly_maintenance)
     SELECT id::uuid, 'PropPulse Crestwood Residency', un, tw, fl, r, m
     FROM unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::numeric[], $6::numeric[]) AS t(id, un, tw, fl, r, m)
     ON CONFLICT DO NOTHING`,
    [
      extraUnits.map((u) => u.id),
      extraUnits.map((u) => u.unitNumber),
      extraUnits.map((u) => u.tower),
      extraUnits.map((u) => u.floor),
      extraUnits.map((u) => u.rent),
      extraUnits.map((u) => u.maint),
    ],
  );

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

  // Remaining Residents (6..100) — batched single INSERT
  const workProfiles = ['WORKING_PROFESSIONAL', 'NON_WORKING_DAYTIME', 'HYBRID_WFH'] as const;
  const extraResidents = [];
  for (let i = 6; i <= 100; i++) {
    const profile = workProfiles[i % workProfiles.length]!;
    extraResidents.push({
      id: deterministicUuid('22222222-2222-4222-8222-', 1000 + i),
      name: syntheticName(i),
      username: `resident${i}`,
      email: `resident${i}@crestwood.in`,
      phone: `+91-98766${String(i).padStart(5, '0')}`,
      unitId: unitIds[(i - 1) % unitIds.length]!,
      address: 'Crestwood Residency, Whitefield, Bengaluru 560066',
      profile,
      hasDaytime: profile !== 'WORKING_PROFESSIONAL',
    });
  }
  await pgPool.query(
    `INSERT INTO users (
       id, name, username, password_hash, email, phone, address, role, unit_id,
       household_work_profile, has_daytime_household_member, is_active
     )
     SELECT id::uuid, nm, un, $1, em, ph, ad, 'RESIDENT', uid::uuid, wp, dt, TRUE
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::boolean[])
       AS t(id, nm, un, em, ph, ad, uid, wp, dt)
     ON CONFLICT DO NOTHING`,
    [
      defaultUserHash,
      extraResidents.map((r) => r.id),
      extraResidents.map((r) => r.name),
      extraResidents.map((r) => r.username),
      extraResidents.map((r) => r.email),
      extraResidents.map((r) => r.phone),
      extraResidents.map((r) => r.address),
      extraResidents.map((r) => r.unitId),
      extraResidents.map((r) => r.profile),
      extraResidents.map((r) => r.hasDaytime),
    ],
  );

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

  const extraGuards = [];
  for (let i = 3; i <= 10; i++) {
    extraGuards.push({
      id: deterministicUuid('22222222-2222-4222-8222-', 2000 + i),
      name: syntheticName(100 + i),
      username: `guard${i}`,
      email: `guard${i}@crestwood.in`,
      phone: `+91-98767${String(i).padStart(5, '0')}`,
      address: `Security Quarters Block ${i}, Crestwood Residency, Bengaluru 560066`,
    });
  }
  await pgPool.query(
    `INSERT INTO users (id, name, username, password_hash, email, phone, address, role, is_active)
     SELECT id::uuid, nm, un, $1, em, ph, ad, 'GUARD', TRUE
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[])
       AS t(id, nm, un, em, ph, ad)
     ON CONFLICT DO NOTHING`,
    [
      defaultUserHash,
      extraGuards.map((g) => g.id),
      extraGuards.map((g) => g.name),
      extraGuards.map((g) => g.username),
      extraGuards.map((g) => g.email),
      extraGuards.map((g) => g.phone),
      extraGuards.map((g) => g.address),
    ],
  );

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
  const extraTechs = [];
  for (let i = 3; i <= 10; i++) {
    extraTechs.push({
      id: deterministicUuid('22222222-2222-4222-8222-', 3000 + i),
      name: syntheticName(200 + i),
      username: `tech${i}`,
      email: `tech${i}@crestwood.in`,
      phone: `+91-98768${String(i).padStart(5, '0')}`,
      address: `Maintenance Bay ${i}, Crestwood Residency, Bengaluru 560066`,
      specialty: specialties[(i - 1) % specialties.length]!,
    });
  }
  await pgPool.query(
    `INSERT INTO users (id, name, username, password_hash, email, phone, address, role, specialty, is_active)
     SELECT id::uuid, nm, un, $1, em, ph, ad, 'TECHNICIAN', sp, TRUE
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
       AS t(id, nm, un, em, ph, ad, sp)
     ON CONFLICT DO NOTHING`,
    [
      defaultUserHash,
      extraTechs.map((t) => t.id),
      extraTechs.map((t) => t.name),
      extraTechs.map((t) => t.username),
      extraTechs.map((t) => t.email),
      extraTechs.map((t) => t.phone),
      extraTechs.map((t) => t.address),
      extraTechs.map((t) => t.specialty),
    ],
  );
}
