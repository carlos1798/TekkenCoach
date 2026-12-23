import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    watch: { ignored: ['**/src-tauri/**', '**/dist-server/**'] },
    proxy: {
      '/api': 'http://127.0.0.1:4780',
      '/ws': {
        target: 'ws://127.0.0.1:4780',
        ws: true,
      },
    },
  },
});
