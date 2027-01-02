import { isBuiltin } from 'node:module';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Rendering starts a real browser; the stdio test starts a real server.
    testTimeout: 30_000,
    // One worker per CPU thread ran a 16-thread, 14 GB laptop out of memory.
    maxWorkers: 3,
    // The key page's tests use node:sqlite, which Node 22.12 has behind a flag.
    // Draftsman itself doesn't use it.
    execArgv: isBuiltin('node:sqlite') ? [] : ['--experimental-sqlite'],
  },
});
