import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cpSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// `npm run build:preview` builds the browser preview published at stashbox.com/app-preview/.
const preview = process.env.STASHBOX_PREVIEW === '1';

export default defineConfig({
  plugins: [
    react(),
    {
      // The 3D Room's wall covers ship inside the app, so they show at once and offline.
      // (The browser preview loads them from stashbox.com/app-data/room-art/ instead.)
      name: 'bundle-room-art',
      apply: 'build',
      writeBundle(options: { dir?: string }) {
        const from = fileURLToPath(new URL('../app-data/room-art/', import.meta.url));
        if (!preview && options.dir && existsSync(from)) cpSync(from, `${options.dir}/room-art`, { recursive: true });
      }
    },
    {
      name: 'preview-noindex',
      transformIndexHtml: (html: string) =>
        preview ? html.replace('<head>', '<head>\n    <meta name="robots" content="noindex, nofollow" />') : html
    }
  ],
  base: './',
  build: { outDir: 'dist', target: 'es2022' },
  test: { environment: 'node' }
} as any);
