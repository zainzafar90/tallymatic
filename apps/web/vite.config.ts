import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      treeshake: {
        moduleSideEffects(id) {
          return (
            !id.includes('/packages/shared/src/') &&
            !id.includes('/node_modules/zod/') &&
            !id.includes('/.pnpm/zod@')
          );
        },
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) {
            return undefined;
          }

          if (id.includes('/@headlessui/') || id.includes('/lucide-react/') || id.includes('/sonner/')) {
            return 'vendor-ui';
          }

          if (id.includes('/@tanstack/react-query')) {
            return 'vendor-query';
          }

          if (id.includes('/i18next') || id.includes('/react-i18next')) {
            return 'vendor-i18n';
          }

          if (id.includes('/react-dom/') || id.includes('/scheduler/') || id.includes('/node_modules/react/')) {
            return 'vendor-react';
          }

          return undefined;
        },
      },
    },
  },
  server: {
    port: 4000,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4001',
        changeOrigin: true,
      },
      '/docs': {
        target: 'http://127.0.0.1:4001',
        changeOrigin: true,
      },
    },
  },
});
