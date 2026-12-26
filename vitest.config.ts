import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', include: ['shared/tests/**/*.test.ts'] } },
      // Only what works without a browser. The pages are tested in real ones: tests/e2e
      { test: { name: 'frontend', include: ['frontend/tests/**/*.test.ts'] } },
      {
        test: {
          name: 'backend',
          include: ['backend/tests/**/*.test.ts'],
          // Starts MongoDB in Docker, once for all files.
          globalSetup: ['backend/tests/support/mongo.ts'],
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
})
