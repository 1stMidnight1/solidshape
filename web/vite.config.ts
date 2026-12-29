import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4040',
      '/ws': { target: 'ws://127.0.0.1:4040', ws: true },
      '^/d/[^/]+/(api/|ws)': { target: 'http://127.0.0.1:4040', ws: true },
    },
  },
  build: {
    // Another folder leaves the page alone that a running host shows.
    outDir: process.env.SOLIDSHAPE_DIST || 'dist',
    emptyOutDir: true,
  },
});
