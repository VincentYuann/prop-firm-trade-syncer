import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3847',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:3847',
        ws: true,
        configure: (proxy) => {
          const isBenignAbort = (err: NodeJS.ErrnoException) =>
            err?.code === 'ECONNABORTED' || err?.code === 'ECONNRESET';
          let lastRefusedLogAt = 0;
          const logProxyError = (label: string, err: Error) => {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (isBenignAbort(err as NodeJS.ErrnoException)) return;
            if (code === 'ECONNREFUSED') {
              const now = Date.now();
              if (now - lastRefusedLogAt >= 15_000) {
                lastRefusedLogAt = now;
                console.warn(`${label} Backend 127.0.0.1:3847 is not reachable (start ui:server / npm start).`);
              }
              return;
            }
            console.error(label, err);
          };
          proxy.on('error', (err) => logProxyError('[vite ws proxy]', err));
          proxy.on('proxyReqWs', (_proxyReq, _req, socket) => {
            socket.on('error', (err) => logProxyError('[vite ws socket]', err));
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
});
