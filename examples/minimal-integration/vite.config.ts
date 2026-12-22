import { defineConfig } from 'vite';

// 最小接入示例的 dev server：固定 5175，与集成演示（5173）/ 工作台（5174）区分，便于并行目视验收
export default defineConfig({
  server: {
    port: 5175,
    strictPort: true,
  },
});
