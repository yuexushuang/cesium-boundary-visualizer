# cesium-boundary-25d

在 CesiumJS 场景里绘制**行政区划伪 2.5D 边界**：抬升顶面（支持洞与飞地）、单层阶梯墙体、底面、顶轮廓，并可选叠加影像裁剪、边界扫光、内部扫光与内外遮罩。

![效果预览](screenshots/workbench.png)

## 在线体验（GitHub Pages）

- 站点入口：<https://yuexushuang.github.io/cesium-boundary-visualizer/>
- 配置工作台：<https://yuexushuang.github.io/cesium-boundary-visualizer/workbench/>
- 库文档：<https://yuexushuang.github.io/cesium-boundary-visualizer/docs/>
- 最小接入示例（ESM）：<https://yuexushuang.github.io/cesium-boundary-visualizer/examples/minimal-integration/>
- 单文件接入示例（IIFE）：<https://yuexushuang.github.io/cesium-boundary-visualizer/examples/minimal-integration-html/>

## 特性

- 输入 GeoJSON / DataV 区划边界，输出与工作台一致的 2.5D 效果
- 顶面、墙体、底面可分别显示/隐藏；支持含洞的 MultiPolygon（如飞地）
- 区域影像裁剪、边界扫光、内部扫光、内部/外部遮罩均可开关与调参
- 所有效果参数集中在 `EffectConfig`，可运行时局部更新
- 数据源与渲染器解耦：内置 DataV 与自定义 GeoJSON 两种实现，支持 GCJ-02 → WGS-84 转换
- 运行时仅依赖宿主提供的 `cesium`（`@turf/*` 已打入构建产物，无需额外安装）

## 安装

```bash
pnpm add cesium-boundary-25d cesium
# 或 npm install cesium-boundary-25d cesium
```

`cesium` 是 peer 依赖，支持 `^1.147.0 || ^1.148.0`。

在本仓库内从源码构建：

```bash
pnpm install
pnpm --filter cesium-boundary-25d build
```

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

可运行的单文件示例见 [examples/minimal-integration-html/index.html](examples/minimal-integration-html/index.html)：默认加载 DataV 江苏省，自定义 GeoJSON 示例已注释在脚本中，按提示取消注释即可切换。打开前先执行 `pnpm --filter cesium-boundary-25d build`，并在仓库根目录用任意静态服务器访问该页面。

## 本地开发

```bash
pnpm install

pnpm dev            # 构建库并启动最小接入示例 → http://localhost:5175
pnpm dev:workbench  # 构建库并启动配置工作台 → http://localhost:5174
pnpm build          # 构建库、工作台和可构建示例
```

库的构建产物位于 `packages/cesium-boundary-25d/dist/`：

| 文件 | 用途 |
| --- | --- |
| `cesium-boundary-25d.js` | ES module，`import ... from 'cesium-boundary-25d'` |
| `cesium-boundary-25d.iife.js` | IIFE，`<script>` 引入，全局变量 `CesiumBoundary25d` |
| `index.d.ts` | TypeScript 类型声明 |

## 部署（GitHub Pages）

推送到 `main`（或手动触发 `Deploy GitHub Pages` 工作流）后，[deploy-pages.yml](.github/workflows/deploy-pages.yml) 会构建库、工作台和 ESM 示例，并组装静态站点：

| 站点路径 | 来源 |
| --- | --- |
| `/` | `site/index.html` 在线入口页 |
| `/workbench/` | `apps/workbench/dist/` 配置工作台 |
| `/docs/` | `docs/` 下的 Docsify 文档 |
| `/examples/minimal-integration/` | `examples/minimal-integration/dist/` ESM 示例 |
| `/examples/minimal-integration-html/` | 单文件示例及 `packages/cesium-boundary-25d/dist/cesium-boundary-25d.iife.js` |

工作台和 ESM 示例的 Vite 配置使用相对 `base: './'`，因此产物可部署在 GitHub Pages 项目页的子路径下；文档和单文件示例按原目录结构复制。首次启用时，需要在仓库 `Settings → Pages` 将 `Source` 设为 `GitHub Actions`。

## 文档

- API 参考：[docs/API.md](docs/API.md)（顶部带可点击目录树）
- 安装与使用指南：[docs/使用指南.md](docs/使用指南.md)
- 浏览器版文档站点：[docs/index.html](docs/index.html)（Docsify，无构建步骤）

在仓库根目录执行任意静态服务器即可查看浏览器版文档：

```bash
python -m http.server 8080 -d docs
# 打开 http://localhost:8080
```

不使用静态服务器时，也可以用 GitHub / GitLab 的 Markdown 页面或 VS Code 的 Markdown 预览（`Ctrl+Shift+V`）阅读。

## 仓库结构

```text
packages/cesium-boundary-25d/          库本体（渲染器、配置、数据源）
apps/workbench/                       可视化配置工作台，导出效果 JSON
examples/minimal-integration/         最小接入示例（Vite + ESM）
examples/minimal-integration-html/    单文件示例（<script> 直接引入，含 DataV / 自定义 GeoJSON 两种数据源）
examples/api-type-consumer/           独立 TypeScript 类型消费示例
docs/使用指南.md                      安装与使用指南（两种接入方式 + 常用方法）
docs/API.md                           API 参考（类型、方法、配置字段与错误码）
docs/index.html                       浏览器版文档站点入口（Docsify）
docs/_sidebar.md                      文档站点侧边栏
screenshots/workbench.png             README 效果预览图
```
