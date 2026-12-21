import { defineConfig } from 'vitest/config';

/**
 * Standalone Vitest config for the web workspace.
 *
 * Intentionally does NOT reuse `vite.config.ts`: the Tailwind v4 / Vite 7
 * plugins there are incompatible with the Vite bundled in Vitest 3.2.x and are
 * unnecessary for pure TypeScript module tests.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts', 'src/**/*.test.ts'],
    restoreMocks: true,
    clearMocks: true,
  },
  resolve: {
    // Resolve the workspace `@drama-mesh/shared` export straight to TS source
    // so tests do not depend on a prior `dist` build.
    conditions: ['development'],
  },
});
