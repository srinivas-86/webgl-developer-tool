import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync } from 'node:fs';

// Builds the Chrome MV3 extension into dist/extension/.
// Produces: injected.js (page-world hook), content.js, background.js, manifest.json.
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist/extension'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        injected: resolve(__dirname, 'src/extension/injected.js'),
        content: resolve(__dirname, 'src/extension/content.js'),
        background: resolve(__dirname, 'src/extension/background.js'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name].js',
        assetFileNames: (asset) => {
          if (asset.name && asset.name.endsWith('.css')) return 'gli.css';
          return 'assets/[name][extname]';
        },
        format: 'iife',
        inlineDynamicImports: false,
      },
      // Each entry must be standalone (iife) so Chrome can inject it.
      preserveEntrySignatures: 'strict',
    },
    cssCodeSplit: false,
  },
  plugins: [
    {
      name: 'copy-manifest',
      closeBundle() {
        const outDir = resolve(__dirname, 'dist/extension');
        mkdirSync(outDir, { recursive: true });
        copyFileSync(
          resolve(__dirname, 'src/extension/manifest.json'),
          resolve(outDir, 'manifest.json')
        );
      },
    },
  ],
});
