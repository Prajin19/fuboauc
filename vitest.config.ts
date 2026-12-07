import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 20000,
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
