import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

let memoryServer = null;

/**
 * Connects to MongoDB.
 * - MONGO_URI set: connect to it (Atlas or a local replica set).
 * - MONGO_URI empty and not production: start an in-memory replica set, so
 *   transactions work with no setup. Its data is lost on restart.
 * Returns 'atlas' | 'uri' | 'memory'.
 */
export async function connectDb(uri = env.MONGO_URI) {
  mongoose.set('strictQuery', true);

  let mode = uri.startsWith('mongodb+srv://') ? 'atlas' : 'uri';

  if (!uri) {
    if (env.NODE_ENV === 'production') throw new Error('MONGO_URI is required in production');
    // Imported only here, so production installs without dev dependencies still work.
    const { MongoMemoryReplSet } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    uri = memoryServer.getUri('mini_accounting');
    mode = 'memory';
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });

  const { host, name } = mongoose.connection;
  if (mode === 'memory') {
    logger.warn(`Using in-memory MongoDB (data is lost on restart), db "${name}"`);
  } else {
    logger.info(`MongoDB connected: ${host}, db "${name}"`);
  }
  return mode;
}

export async function disconnectDb() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
