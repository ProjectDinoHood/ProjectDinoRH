import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import path from 'node:path';

const apiProxy = {
  '/api': {
    target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000',
    changeOrigin: true,
    secure: true,
    rewrite: (path: string) => path.replace(/^\/api/, '')
  }
};

export default defineConfig({
  plugins: [react()],
  css: {
    postcss: './postcss.config.js'
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    },
    dedupe: [
      'react',
      'react-dom',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      '@tanstack/react-query',
      '@tanstack/query-core'
    ]
  },
  server: { proxy: apiProxy },
  preview: {
    proxy: apiProxy,
    allowedHosts: [
      '127.0.0.1',
      'localhost',
      'healthcheck.railway.app',
      'projectdino.org',
      'www.projectdino.org',
      ...(process.env.RAILWAY_PUBLIC_DOMAIN === undefined
        ? []
        : [process.env.RAILWAY_PUBLIC_DOMAIN])
    ]
  }
});
