import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = `http://127.0.0.1:${process.env.ORCA_PORT ?? 4317}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.ORCA_WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { '/api': { target: api, ws: true, changeOrigin: false } },
  },
});
