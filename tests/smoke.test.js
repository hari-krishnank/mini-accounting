import { describe, it, expect } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { useTestDb } from './helpers/setup.js';
import { createApp } from '../src/app.js';
import { httpLogSerializers } from '../src/utils/logger.js';

useTestDb();
const app = createApp();

describe('P0 smoke', () => {
  it('GET /api/v1/health returns ok with a connected database', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: 'connected' });
  });

  it('unknown routes return the standard error shape', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: expect.any(String), fields: {} },
    });
  });

  it('the test database is a replica set, so transactions commit and roll back', async () => {
    const col = mongoose.connection.db.collection('txn_check');
    await col.insertOne({ _id: 'seed' }); // collections must exist before writing in a transaction

    const session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await col.insertOne({ _id: 'committed' }, { session });
    });

    await expect(
      session.withTransaction(async () => {
        await col.insertOne({ _id: 'rolled-back' }, { session });
        throw new Error('force abort');
      }),
    ).rejects.toThrow('force abort');
    await session.endSession();

    const ids = (await col.find().toArray()).map((d) => d._id).sort();
    expect(ids).toEqual(['committed', 'seed']);
  });

  it('request logs never include headers (tokens and cookies)', () => {
    const logged = httpLogSerializers.req({
      method: 'GET',
      url: '/api/v1/me',
      headers: { authorization: 'Bearer secret-token', cookie: 'rt=secret-refresh' },
    });
    expect(logged).toEqual({ method: 'GET', url: '/api/v1/me' });
    expect(JSON.stringify(logged)).not.toMatch(/secret/);
  });
});
