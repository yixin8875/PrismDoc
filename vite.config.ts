import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (!norm.includes('/node_modules/')) return undefined;
          if (norm.includes('/node_modules/katex/')) return 'vendor-katex';
          if (
            norm.includes('/node_modules/react-markdown/') ||
            norm.includes('/node_modules/remark-') ||
            norm.includes('/node_modules/rehype-') ||
            norm.includes('/node_modules/unified/') ||
            norm.includes('/node_modules/micromark') ||
            norm.includes('/node_modules/mdast-') ||
            norm.includes('/node_modules/hast-')
          ) {
            return 'vendor-markdown';
          }
          if (norm.includes('/node_modules/lucide-react/')) return 'vendor-icons';
          if (norm.includes('/node_modules/@tauri-apps/') || norm.includes('/node_modules/@tanstack/')) {
            return 'vendor-platform';
          }
          if (
            norm.includes('/node_modules/react/') ||
            norm.includes('/node_modules/react-dom/') ||
            norm.includes('/node_modules/zustand/')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 1428,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1429,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**', '**/python-sidecar/**', '**/.venv/**'],
    },
  },
});
