import { env } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';

async function main() {
  const mode = await connectDb();
  if (mode === 'memory') {
    // The in-memory database starts empty: load the demo data so you can log in.
    const { seedBase } = await import('../seed/baseData.js');
    const { seedSampleVouchers } = await import('../seed/sampleVouchers.js');
    await seedSampleVouchers(await seedBase());
    logger.warn('In-memory database seeded with demo data (log in as admin@demo.test / Admin@123)');
  }

  const server = createApp().listen(env.PORT, () => {
    logger.info(`API listening on http://localhost:${env.PORT}/api/v1`);
  });

  const shutdown = async (signal) => {
    logger.info(`${signal} received, shutting down`);
    server.close();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err }, 'Failed to start');
  process.exit(1);
});
