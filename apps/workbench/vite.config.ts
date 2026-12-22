import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

// 工作台 dev server（DESIGN.md 基准 1280×720；端口 5174 与示例 5173 区分，便于并行目视验收）
export default defineConfig({
  // 相对 base：产物部署在任意子路径（GitHub Pages 项目页）也能正确加载资源
  base: './',
  plugins: [vue(), tailwindcss()],
  server: {
    port: 5174,
    strictPort: true,
  },
  // Cesium 为大型 ESM 包：首访预构建一次，后续热启动复用
  optimizeDeps: {
    include: ['cesium'],
  },
});
