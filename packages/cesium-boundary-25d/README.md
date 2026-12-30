# cesium-boundary-25d

在 CesiumJS 场景中渲染**行政区划伪 2.5D 边界**：抬升顶面（支持洞与飞地）、单层阶梯墙体、底面与顶轮廓，并可选叠加影像裁剪、边界扫光、内部扫光与内外遮罩。

![效果预览](https://raw.githubusercontent.com/yuexushuang/cesium-boundary-visualizer/main/screenshots/workbench.png)

> 完整文档、可运行示例与配置工作台见[主仓库](https://github.com/yuexushuang/cesium-boundary-visualizer)。

## 安装

```bash
pnpm add cesium-boundary-25d cesium
# 或 npm install cesium-boundary-25d cesium
```

`cesium` 是 peer 依赖，支持 `^1.147.0 || ^1.148.0`。

## 快速开始

1. 页面里加载 Cesium 的 `Widgets/widgets.min.css`，并把 `window.CESIUM_BASE_URL` 指到 Cesium 的 `Build/Cesium/`（Workers / Assets / ThirdParty 从这里取）。
2. 放一个 `#cesiumContainer` 容器。
3. 写下面几行代码：

```ts
import { Cartesian3, Viewer } from 'cesium';
import { BoundaryRenderer, DataVSource } from 'cesium-boundary-25d';

const viewer = new Viewer('cesiumContainer');

const renderer = new BoundaryRenderer(viewer.scene);
const boundary = await new DataVSource().load('320000'); // 江苏省
renderer.create(boundary);                                 // 缺省配置即可出效果

// 可选：把相机定位到江苏（正俯视）
viewer.camera.setView({
  destination: Cartesian3.fromDegrees(119.1695, 32.9405, 1200000),
  orientation: { heading: 0, pitch: (-90 * Math.PI) / 180, roll: 0 },
});
```

`renderer.create(boundary, config)` 的第二个参数可选：传入工作台导出的配置 JSON 即可复现调好的效果；不传则使用默认配置。

```ts
import config from './320000.boundary.json';
renderer.create(boundary, config); // EffectConfig 完整或部分字段均可
```

## 数据源

两种数据源都实现 `BoundarySource`，通过 `load(adcode)` 返回规范化边界。

```ts
import { DataVSource, GeoJsonSource } from 'cesium-boundary-25d';

// 1) DataV 行政区划（默认数据源）
const datav = new DataVSource({ gcj02: false });
const jiangsu = await datav.load('320000');

// 2) 自己的 GeoJSON
const source = GeoJsonSource.fromGeoJson(myGeoJson, { adcode: '320500' });
const custom = await source.load('320500');
// 数据为 GCJ-02 时：{ adcode: '320500', gcj02: true }
```

- `loadNodes(adcode)` 可取下级区划列表，用于省/市/区县逐级选择。
- `DataVSource` 支持 `baseUrl`（自建代理）、`timeoutMs`、`fetchImpl`。

## 运行时 API

| API | 说明 |
| --- | --- |
| `new BoundaryRenderer(scene)` | 传入 `viewer.scene` 创建渲染器 |
| `create(boundary, config?)` | 首次渲染；已渲染状态下再次调用会销毁并重建（用于切换区划） |
| `updateParams(patch)` | 增量更新效果参数，如 `{ liftHeightMeters: 4200 }` |
| `setLayerVisible('top' \| 'wall' \| 'bottom', visible)` | 显示/隐藏某一组图元，不重建几何 |
| `destroy()` | 释放全部图元与挂接的影像层（幂等） |

```ts
renderer.updateParams({ liftHeightMeters: 4200, sweepSpeedMultiplier: 2 });
renderer.setLayerVisible('wall', false);
renderer.destroy();
```

配置与校验相关导出：`DEFAULT_EFFECT_CONFIG`、`validateEffectConfig`。数据或配置非法时抛出 `CbvError`（`code` 形如 `CBV-404`）。

## 不用构建工具：`<script>` 直接引入

先引入 Cesium 全局脚本（挂载 `window.Cesium`），再引入库的 IIFE 产物：

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/cesium@1.148.1/Build/Cesium/Widgets/widgets.min.css" />
<script>
  window.CESIUM_BASE_URL = 'https://cdn.jsdelivr.net/npm/cesium@1.148.1/Build/Cesium/';
</script>
<script src="https://cdn.jsdelivr.net/npm/cesium@1.148.1/Build/Cesium/Cesium.js"></script>
<script src="https://cdn.jsdelivr.net/npm/cesium-boundary-25d/dist/cesium-boundary-25d.iife.js"></script>
<script>
  const viewer = new Cesium.Viewer('cesiumContainer');
  const renderer = new CesiumBoundary25d.BoundaryRenderer(viewer.scene);
  new CesiumBoundary25d.DataVSource().load('320000').then((boundary) => {
    renderer.create(boundary);
  });
</script>
```

加载顺序必须是 **Cesium → cesium-boundary-25d.iife.js → 业务代码**。库的全部导出挂在全局变量 `CesiumBoundary25d` 上。Cesium 的 Workers / Assets 仍从 `CESIUM_BASE_URL` 加载。

## 常见问题

### 1. 报错：Vertex texture fetch support is required...

**现象**：在 Cesium 1.67 等旧版本中，加载边界时控制台抛出 `Uncaught RuntimeError: Vertex texture fetch support is required to render primitives with per-instance attributes...`。

**原因**：页面中存在 **双份 Cesium 实例**。常见于“混合引入”场景：项目通过 `<script>` 标签引入了全局 Cesium，但在打包（Webpack/Vite）时又将 `cesium-boundary-25d` 依赖的 `cesium` 模块打包了一份。库内部读到的全局变量 `ContextLimits` 来自未初始化的副本（值为 0），导致自检失败。

**解决方法**：确保项目中只保留一份 Cesium 实例。
- **方案 A**：库也改用 IIFE 版通过 `<script>` 引入（见上文），不参与 npm 打包。
- **方案 B（推荐）**：在宿主项目的打包配置中将 `cesium` 设为外部依赖（External），禁止重复打包。
  - **Webpack**: 在 `webpack.config.js` 中添加 `externals: { cesium: 'Cesium' }`。
  - **Vite**: 在 `vite.config.js` 的 `build.rollupOptions.external` 中加入 `'cesium'`，
## 文档

- [API 参考](https://github.com/yuexushuang/cesium-boundary-visualizer/blob/main/docs/API.md)
- [安装与使用指南](https://github.com/yuexushuang/cesium-boundary-visualizer/blob/main/docs/使用指南.md)
- [最小接入示例](https://github.com/yuexushuang/cesium-boundary-visualizer/tree/main/examples/minimal-integration)
- [单文件示例](https://github.com/yuexushuang/cesium-boundary-visualizer/blob/main/examples/minimal-integration-html/index.html)
- [配置工作台](https://github.com/yuexushuang/cesium-boundary-visualizer/tree/main/apps/workbench)

## License

[MIT](https://github.com/yuexushuang/cesium-boundary-visualizer/blob/main/LICENSE)
