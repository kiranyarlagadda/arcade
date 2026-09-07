import { defineConfig } from 'vitest/config';

// The relay is a Node service, so it gets its own config rather than
// inheriting the arcade demo's browser-flavoured one.
export default defineConfig({
  test: {
    root: '.',
    environment: 'node',
    include: ['test/**/*.test.js'],
    testTimeout: 10000,
    hookTimeout: 10000,
  },
});
