import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base 设为相对路径：构建产物 dist/ 可放到任意静态目录，HashRouter 不依赖服务端回退
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    open: false,
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom', 'zustand'],
          antd: ['antd', '@ant-design/icons', 'dayjs'],
          echarts: ['echarts'],
          dexie: ['dexie'],
        },
      },
    },
  },
});
