import { defineConfig } from 'vite';
export default defineConfig({ base: './',
  server: { host: '127.0.0.1', port: 5218, strictPort: true, watch: { ignored: ['**/shots/**', '**/logs/**', '**/guides/**', '**/out/**'] } },
  preview: { host: '127.0.0.1', port: 5219, strictPort: true }, build: { chunkSizeWarningLimit: 3000 } });
