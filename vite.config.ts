import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      // Permite hosts remotos (ex: túnel cloudflared/ngrok) acessarem o servidor local
      allowedHosts: [
        'recognised-heroes-listen-sip.trycloudflare.com',
        'targets-charity-day-welcome.trycloudflare.com',
        'localhost',
        '127.0.0.1',
      ],
    },
  };
});
