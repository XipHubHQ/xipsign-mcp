import { defineConfig } from 'vitest/config';

/**
 * The repository's specs, which its test workflow runs on each pull request and each push to main.
 * Each test file loads in an environment stripped of credentials (`test/no-credentials.ts`).
 */
export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    setupFiles: ['./test/no-credentials.ts'],
  },
});
