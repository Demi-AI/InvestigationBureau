import { defineConfig } from 'vite';

// 前端建置設定：原始碼在 src/，建置輸出到 dist/。
// /api 與 /assets 在開發期代理到本機伺服器（server/server.ts，埠 4277）。
export default defineConfig({
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 4278,
    proxy: {
      '/api': 'http://127.0.0.1:4277',
      '/assets': 'http://127.0.0.1:4277',
    },
  },
});