import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // The first run downloads a MongoDB binary; replica sets take a few seconds to start.
    hookTimeout: 120_000,
    testTimeout: 30_000,
    env: { NODE_ENV: 'test' },
  },
});
