import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.json';

export default defineConfig({
  plugins: [
    react(),
    crx({ manifest })
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src')
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173
  },
  build: {
    // Store builds ship without sourcemaps; `npm run build:dev` keeps them.
    sourcemap: process.env.SOURCEMAP === 'true',
    target: 'es2022'
  },
  test: {
    globals: true,
    environment: 'jsdom'
  }
});
