import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Bundles the standalone <script> embed into dist/embed/gli.js + gli.css.
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist/embed'),
    emptyOutDir: true,
    lib: {
      entry: resolve(__dirname, 'src/embed.js'),
      name: 'gli',
      formats: ['iife'],
      fileName: () => 'gli.js',
    },
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        assetFileNames: (asset) =>
          asset.name && asset.name.endsWith('.css') ? 'gli.css' : asset.name,
      },
    },
  },
});
