import { defineConfig } from 'vite';

const backend = process.env.MYWEB_URL || 'http://127.0.0.1:8433';

export default defineConfig({
  base: './',
  server: {
    port: 8490,
    strictPort: true,
    proxy: Object.fromEntries(['/f', '/w', '/rm', '/ls', '/cmd', '/_myweb'].map((path) => [path, { target: backend }])),
  },
  build: { chunkSizeWarningLimit: 1800 },
});
