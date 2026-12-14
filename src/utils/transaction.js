import mongoose from 'mongoose';

/**
 * Runs fn(session) in a transaction. withTransaction retries the whole callback on
 * transient errors (e.g. write conflicts on the counter when many saves run at once),
 * so fn must build everything it writes inside itself and have no outside side effects.
 */
export async function inTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    );
    return result;
  } finally {
    await session.endSession();
  }
}
