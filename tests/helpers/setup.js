import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { beforeAll, afterAll, beforeEach } from 'vitest';

/**
 * Gives each test file its own in-memory MongoDB replica set (so transactions
 * work), and an empty database before every test.
 *
 * Usage, at the top of a test file:
 *   import { useTestDb } from './helpers/setup.js';
 *   useTestDb();
 */
export function useTestDb({ resetBeforeEach = true } = {}) {
  let replSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri('mini_accounting_test'));
  });

  if (resetBeforeEach) {
    beforeEach(async () => {
      await mongoose.connection.db.dropDatabase();
      // Indexes are dropped with the database; rebuild them for every registered model.
      await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    });
  }

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet?.stop();
  });
}
