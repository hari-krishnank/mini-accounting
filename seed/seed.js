// npm run seed: wipes the database in MONGO_URI and loads the demo data.
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { seedBase, DEMO_USERS } from './baseData.js';
import { seedSampleVouchers } from './sampleVouchers.js';

async function main() {
  if (!env.MONGO_URI) {
    console.error(
      'MONGO_URI is empty. Set it in server/.env (the in-memory database seeds itself on start).',
    );
    process.exit(1);
  }
  if (env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PROD !== 'true') {
    console.error('Refusing to wipe a production database. Set SEED_ALLOW_PROD=true to do it on purpose.');
    process.exit(1);
  }

  await connectDb();
  const dbName = mongoose.connection.name;
  console.log(`Wiping database "${dbName}" and loading demo data…`);

  await mongoose.connection.db.dropDatabase();
  // Recreate every index before inserting (unique indexes guard the data).
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));

  const seed = await seedBase();
  await seedSampleVouchers(seed);
  const { branches } = seed;

  console.log(`Done. Branches: ${Object.keys(branches).join(', ')}`);
  console.log('Logins:');
  for (const u of DEMO_USERS) {
    const roles = Object.entries(u.roles)
      .map(([b, r]) => `${r} in ${b}`)
      .join(', ');
    console.log(`  ${u.email.padEnd(22)} ${u.password.padEnd(12)} ${roles}`);
  }
  await disconnectDb();
}

main().catch(async (err) => {
  console.error('Seed failed:', err);
  await disconnectDb().catch(() => {});
  process.exit(1);
});
