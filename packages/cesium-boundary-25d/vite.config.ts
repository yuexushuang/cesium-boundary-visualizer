import { defineConfig } from 'vite';

// 库构建（REQ-04 / AD-3）：cesium 以 peer 依赖外置，@turf/* 为直接依赖随库打入产物。
// 同时产出两种单文件：
// - cesium-boundary-25d.js       ES module，供 `import ... from 'cesium-boundary-25d'`
// - cesium-boundary-25d.iife.js  IIFE，供 <script> 直接引入，暴露全局变量 CesiumBoundary25d
// 两者都只依赖宿主页面准备好的全局 Cesium（CESIUM_BASE_URL 等由宿主配置）。
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'CesiumBoundary25d',
    },
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      external: ['cesium'],
      output: [
        {
          format: 'es',
          entryFileNames: 'cesium-boundary-25d.js',
          chunkFileNames: '[name].js',
          assetFileNames: '[name][extname]',
        },
        {
          format: 'iife',
          name: 'CesiumBoundary25d',
          entryFileNames: 'cesium-boundary-25d.iife.js',
          // 外置的 cesium 在浏览器 IIFE 场景下映射到全局 Cesium
          globals: { cesium: 'Cesium' },
          assetFileNames: '[name][extname]',
        },
      ],
    },
  },
});
