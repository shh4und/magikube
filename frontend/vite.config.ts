import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
  },
  server: {
    host: true,
    // Em desenvolvimento, a API Go roda em :8080 (DEV_MODE=true).
    proxy: { '/api': 'http://localhost:8080' },
  },
});
