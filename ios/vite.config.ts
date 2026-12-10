import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    lib: {
      entry: fileURLToPath(new URL('./Reader/reader.ts', import.meta.url)),
      name: 'USBReader',
      formats: ['iife'],
      fileName: () => 'reader.js',
    },
  },
});
