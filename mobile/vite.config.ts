import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run build:preview` builds the browser preview published at stashbox.com/app-preview/.
const preview = process.env.STASHBOX_PREVIEW === '1';

export default defineConfig({
  plugins: [
    react(),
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
