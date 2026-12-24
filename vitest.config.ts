import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 20000,
    // Setup hooks register users, draw pools and start auctions: 4-5 s on a quiet machine, and
    // past vitest's 10 s default when every test file runs at once (then they time out and
    // skip their file's tests).
    hookTimeout: 60000,
    setupFiles: [
      './tests/setup/test-db-guard.ts',
      './tests/setup/test-auth-env.ts',
      './tests/setup/test-server-env.ts',
      './tests/setup/db-file-lock.ts',
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
