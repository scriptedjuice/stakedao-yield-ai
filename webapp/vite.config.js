import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/app/',
  build: { outDir: fileURLToPath(new URL('../src/web/public', import.meta.url)), emptyOutDir: true },
});
