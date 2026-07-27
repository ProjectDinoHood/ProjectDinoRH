import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: { reporter: ['text', 'json-summary'] },
    environment: 'jsdom',
    include: [
      'apps/**/*.test.ts',
      'apps/**/*.test.tsx',
      'packages/**/*.test.ts',
      'scripts/**/*.test.ts'
    ],
    setupFiles: ['apps/web/src/test-setup.ts']
  }
});
