import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Default dev config: project root so both src/ and samples/ are accessible.
export default defineConfig({
  root: resolve(__dirname),
  publicDir: resolve(__dirname, 'public'),
  server: {
    port: 5173,
    open: '/samples/webgl1-basic/',
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist/samples'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        'webgl1-basic': resolve(__dirname, 'samples/webgl1-basic/index.html'),
        'webgl2-basic': resolve(__dirname, 'samples/webgl2-basic/index.html'),
      },
    },
  },
});
