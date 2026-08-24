import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3131',
      '/music': 'http://localhost:3131',
    },
  },
  build: {
    outDir: 'dist',
  },
});
