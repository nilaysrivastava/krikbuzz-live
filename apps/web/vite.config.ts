import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:3000';

/**
 * Puts the styles inside the page. They are about 8 kB. Fetched as a file, they had to share a new
 * connection with the fonts and scripts, which kept the screen blank for another second.
 */
function stylesInPage(): Plugin {
  return {
    name: 'styles-in-page',
    transformIndexHtml: {
      order: 'post',
      handler: (html, { bundle = {} }) => {
        let page = html;
        for (const [name, file] of Object.entries(bundle)) {
          if (file.type !== 'asset' || !name.endsWith('.css')) continue;
          const link = page
            .match(/<link rel="stylesheet"[^>]*>/g)
            ?.find((tag) => tag.includes(name));
          if (!link) throw new Error(`The page does not link to ${name}`);
          page = page.replace(link, () => `<style>${file.source}</style>`);
          delete bundle[name];
        }
        return page;
      },
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), tailwindcss(), stylesInPage()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // In production the server hands out these files itself. In development it runs beside Vite.
  server: {
    proxy: {
      '/api': { target: api, changeOrigin: true },
      '/ws': { target: api, ws: true, changeOrigin: true },
    },
  },
  // Small files stay files. Embedded ones would need a looser security policy.
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        // Libraries change far less often than our code, so fans keep them between releases.
        codeSplitting: { groups: [{ name: 'libraries', test: /node_modules/ }] },
      },
    },
  },
});
