# 更新日志

本项目的所有显著更改都将记录在此文件中。

本文件的格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)，
并且本项目遵循 [语义化版本 (Semantic Versioning)](https://semver.org/lang/zh-CN/spec/v2.0.0.html)。

## [1.0.3] - 2026-12-31

### 新增
- **贴地配置**：在效果配置中新增 `clampToGround` 字段（默认 `false`）。当场景中加载有地形时，开启该项可使绘制的边界效果（包含顶面、伪墙体、底面及其轮廓线）都紧贴地面表达。

### 修复
- **贴地图元报错**：修复了开启贴地模式时，因 `GroundPolylinePrimitive` 错误使用普通 `PolylineGeometry` 导致 `width` 属性为 `undefined` 的渲染报错问题；现已正确使用 `GroundPolylineGeometry` 进行构建。

## [1.0.2] - 2026-12-30

### 修复
- **兼容性**：新增 `src/cesium.ts` 运行时命名空间，优先复用宿主全局的 `Cesium`（回退到打包导入），避免宿主打包器内联第二份 Cesium 实例时，其 `ContextLimits` 未初始化（值为 0）而抛出 `Vertex texture fetch support is required` 的错误。

## [1.0.1] - 2026-12-29

### 新增
- 在 `examples/minimal-integration-html/index_cesium_1.67.html` 中创建了针对 CesiumJS 1.67 的最小集成示例。

### 变更
- 扩展了 `cesium-boundary-25d` 的 `peerDependencies`，以支持 CesiumJS `>= 1.67.0`。

### 修复
- **兼容性**：添加了 `colorFromCssColorString` 工具函数，用于处理 Cesium 1.67 原生 `fromCssColorString` 不支持的 8 位十六进制颜色（#RRGGBBAA）。
- **类型定义**：优化了 `clipped-imagery-provider.ts` 中的类型定义，确保同时兼容旧版和现代版 Cesium 的 `requestImage` 方法签名。
- **渲染方案**：更新了 `boundary-renderer.ts` 中的 `vertexFormat` 赋值，使用 `Cesium.VertexFormat.ALL` 以获得更好的旧版本 Cesium 向后兼容性。
