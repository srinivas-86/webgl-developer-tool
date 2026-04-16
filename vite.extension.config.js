import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';

// Builds the Chrome MV3 extension into dist/extension/.
// Produces: injected.js (page-world hook), content.js, background.js, manifest.json.
// Uses ES module format — Chrome MV3 supports ES modules in service workers
// and content scripts when declared with "type": "module" in manifest.json.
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
        format: 'es',
      },
    },
    cssCodeSplit: false,
  },
  plugins: [
    {
      name: 'copy-extension-assets',
      closeBundle() {
        const outDir = resolve(__dirname, 'dist/extension');
        mkdirSync(outDir, { recursive: true });
        copyFileSync(
          resolve(__dirname, 'src/extension/manifest.json'),
          resolve(outDir, 'manifest.json')
        );
        // Copy icons
        const iconDir = resolve(__dirname, 'src/extension/icons');
        const outIcons = resolve(outDir, 'icons');
        mkdirSync(outIcons, { recursive: true });
        try {
          for (const f of readdirSync(iconDir)) {
            copyFileSync(resolve(iconDir, f), resolve(outIcons, f));
          }
        } catch { /* icons may not exist yet */ }
      },
    },
  ],
});
