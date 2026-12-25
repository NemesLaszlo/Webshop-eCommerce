import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'contracts', include: ['packages/contracts/tests/**/*.test.ts'] } },
      {
        test: {
          name: 'api',
          include: ['apps/api/tests/**/*.test.ts'],
          // Starts MongoDB in Docker, once for all files.
          globalSetup: ['apps/api/tests/support/mongo.ts'],
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
})
