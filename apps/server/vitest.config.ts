import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    passWithNoTests: true,
    // Real PNG rasterization, FFmpeg rendering and multi-seed project setup can take tens of seconds.
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
