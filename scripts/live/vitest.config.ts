import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['scripts/live/**/*.test.ts'], environment: 'node' } });
