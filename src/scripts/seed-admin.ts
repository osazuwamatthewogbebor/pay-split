import 'dotenv/config';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../adapters/db/index.js';
import { createNeonPool } from '../adapters/db/pool.js';
import { users } from '../adapters/db/schema/index.js';
import { hashPassword } from '../config/crypto.js';
import { parseEnv } from '../config/env.js';

async function main() {
  const env = parseEnv();
  const email = (process.env['ADMIN_SEED_EMAIL'] ?? 'admin@paysplit.local').trim().toLowerCase();
  const password = process.env['ADMIN_SEED_PASSWORD'] ?? 'AdminPass123!';
  const firstName = process.env['ADMIN_SEED_FIRST_NAME'] ?? 'PaySplit';
  const lastName = process.env['ADMIN_SEED_LAST_NAME'] ?? 'Admin';

  const pool = createNeonPool(env.DATABASE_URL);
  const db = createDatabase(pool);

  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing) {
    console.log(`Admin already exists: ${email} (${existing.role})`);
    await pool.end();
    return;
  }

  const passwordHash = await hashPassword(password);
  const displayId = `ADM${String(crypto.randomInt(100_000, 999_999))}`;
  await db.insert(users).values({
    displayId,
    firstName,
    lastName,
    email,
    passwordHash,
    role: 'SUPER_ADMIN',
    emailVerifiedAt: new Date(),
    countryCode: 'NG',
    currency: 'NGN',
    phoneNumber: '+2348000000000',
    expectedSalaryDay: 1,
    timezone: 'Africa/Lagos',
  });

  console.log(`Seeded SUPER_ADMIN account: ${email}`);
  await pool.end();
}

void main();
