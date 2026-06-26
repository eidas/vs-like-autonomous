import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@game/sim-core': resolve(__dirname, '../sim-core/src/index.ts'),
      '@game/content': resolve(__dirname, '../content/src/index.ts'),
    },
  },
  build: {
    target: 'es2022',
  },
});
