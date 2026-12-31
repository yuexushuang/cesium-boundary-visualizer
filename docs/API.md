# cesium-boundary-25d API 参考

本文件列出 `cesium-boundary-25d` 的全部公开导出：

```ts
import {
  BoundaryRenderer, DataVSource, GeoJsonSource, CbvError, validateEffectConfig, DEFAULT_EFFECT_CONFIG,
  // ... 以及下述类型
} from 'cesium-boundary-25d';
```

`<script>` 直接引入时，库的全部导出挂在全局变量 `CesiumBoundary25d` 上。

## 目录

- [渲染器](#渲染器)
  - [BoundaryRenderer](#boundaryrenderer)
    - [构造](#构造)
      - [`new BoundaryRenderer(scene)`](#new-boundaryrendererscene)
    - [方法](#方法)
      - [`create(boundary, config?)`](#createboundary-config)
      - [`updateParams(patch)`](#updateparamspatch)
      - [`setLayerVisible(layer, visible)`](#setlayervisiblelayer-visible)
      - [`destroy()`](#destroy)
- [数据源](#数据源)
  - [DataVSource](#datavsource)
    - [构造](#构造-1)
      - [`new DataVSource(options?)`](#new-datavsourceoptions)
    - [方法](#方法-1)
      - [`load(adcode, options?)`](#loadadcode-options)
      - [`loadNodes(parentAdcode, options?)`](#loadnodesparentadcode-options)
  - [GeoJsonSource](#geojsonsource)
    - [构造](#构造-2)
      - [`new GeoJsonSource(options)`](#new-geojsonsourceoptions)
      - [`GeoJsonSource.fromGeoJson(geo, options?)`](#geojsonsourcefromgeojsongeo-options)
    - [方法](#方法-2)
      - [`load(adcode, options?)`](#loadadcode-options-1)
      - [`loadNodes(parentAdcode, options?)`](#loadnodesparentadcode-options-1)
- [类型参考](#类型参考)
  - [边界数据](#边界数据)
    - [NormalizedBoundary](#normalizedboundary)
    - [NormalizedBoundaryPolygon](#normalizedboundarypolygon)
    - [BoundaryRing](#boundaryring)
  - [数据源与节点](#数据源与节点)
    - [BoundarySource](#boundarysource)
    - [BoundarySourceOptions](#boundarysourceoptions)
    - [DataVSourceOptions](#datavsourceoptions)
    - [GeoJsonSourceOptions](#geojsonsourceoptions)
    - [BoundaryNode](#boundarynode)
    - [BoundaryLevel](#boundarylevel)
    - [LoadOptions](#loadoptions)
  - [图层](#图层)
    - [BoundaryLayerId](#boundarylayerid)
  - [效果配置](#效果配置)
    - [EffectConfig](#effectconfig)
    - [EffectConfigPatch](#effectconfigpatch)
    - [DEFAULT_EFFECT_CONFIG](#default_effect_config)
    - [字段表](#字段表)
    - [`validateEffectConfig(raw)`](#validateeffectconfigraw)
- [错误处理](#错误处理)
  - [错误码](#错误码)
- [导出清单](#导出清单)

---

## 渲染器

### BoundaryRenderer

将规范化边界渲染到 CesiumJS 场景中的渲染器。每个实例绑定一个 `Cesium.Scene`。

```ts
import type * as Cesium from 'cesium';
import { BoundaryRenderer, type NormalizedBoundary, type EffectConfigPatch } from 'cesium-boundary-25d';

const renderer = new BoundaryRenderer(viewer.scene);
```

#### 构造

##### `new BoundaryRenderer(scene)`

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `scene` | `Cesium.Scene` | 渲染所在的 Cesium 场景，通常为 `viewer.scene` |

实例创建后处于 `idle` 状态，调用 `create` 后进入 `rendered`，`destroy` 后进入 `destroyed`。

#### 方法

##### `create(boundary, config?)`

渲染一份边界，或切换到一个新边界。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `boundary` | `NormalizedBoundary` | 规范化边界，通常由数据源 `load()` 返回 |
| `config` | `EffectConfigPatch`（可选） | 效果配置补丁；缺省字段使用 `DEFAULT_EFFECT_CONFIG` |

- 已渲染状态下再次调用会先安全销毁旧图元与影像层，再重建（用于切换区划）。
- `destroyed` 状态下调用抛出 `CBV-410`。
- 边界形状非法抛出 `CBV-420`；配置非法抛出 `CBV-400` ~ `CBV-406`。
- 校验失败时不会产生半渲染状态。

```ts
const boundary = await new DataVSource().load('320000');
renderer.create(boundary);
// 或：renderer.create(boundary, { liftHeightMeters: 3000 });
```

##### `updateParams(patch)`

增量更新效果参数，避免整份配置重建。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `patch` | `EffectConfigPatch` | 只传需要修改的字段 |

- 只接受已注册的效果字段，未知字段抛出 `CBV-404`；类型 / 范围非法抛出 `CBV-405` / `CBV-406`。
- 按实际变更字段的最高重建级别（几何 / 材质 / 影像）执行；同值字段视为无操作。
- 校验或应用失败时整份 patch 原子回滚，保留上一有效状态。
- 未调用 `create` 或实例已销毁时抛出 `CBV-410`。

```ts
renderer.updateParams({ liftHeightMeters: 4200, sweepSpeedMultiplier: 2 });
```

##### `setLayerVisible(layer, visible)`

显示或隐藏一组图元，不重算几何、不修改配置。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `layer` | `BoundaryLayerId` | `'top'`（顶面）/ `'wall'`（墙体）/ `'bottom'`（底面） |
| `visible` | `boolean` | `true` 显示，`false` 隐藏 |

- 隐显状态保存在实例上，之后的 `create` / `updateParams` 重建会保持当前显隐。
- `idle` 状态下也可调用，状态会应用到首次 `create`。
- `destroyed` 状态下调用抛出 `CBV-410`。

```ts
renderer.setLayerVisible('wall', false);
```

##### `destroy()`

移除全部图元、挂接的影像层以及扫光监听。幂等：重复调用不抛错、状态不变。销毁后实例不可复用，需要重新 `new BoundaryRenderer(scene)`。

```ts
renderer.destroy();
```

---

## 数据源

数据源统一实现 `BoundarySource` 接口（定义见 [类型参考 · BoundarySource](#boundarysource)），通过 `load(adcode)` 取得 `NormalizedBoundary`，通过 `loadNodes(adcode)` 取得下级区划节点。

### DataVSource

默认数据源，从 DataV 行政区划接口按 `adcode` 取数，支持省 / 市 / 区县逐级加载。默认端点：

```text
https://geo.datav.aliyun.com/areas_v3/bound/
```

```ts
import { DataVSource } from 'cesium-boundary-25d';

const source = new DataVSource();
const boundary = await source.load('320000'); // 江苏省
const cities = await source.loadNodes('320000');
```

每个 `DataVSource` 实例会在实例内缓存成功获取的载荷与规范化结果，重复加载同一 adcode 不会重复发起网络请求；不同实例之间不共享缓存。

#### 构造

##### `new DataVSource(options?)`

`options` 为 `DataVSourceOptions`：

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `baseUrl` | `string` | DataV 默认端点 | 自定义端点前缀，可指向代理或缓存服务 |
| `gcj02` | `boolean` | `false` | 源坐标是否为 GCJ-02；`true` 时交付前转换为 WGS-84 |
| `timeoutMs` | `number` | `10000` | 单次 HTTP 超时（毫秒）；`0` 表示不限时 |
| `fetchImpl` | `typeof fetch` | 全局 `fetch` | 注入自定义 `fetch`（代理或测试替身） |

#### 方法

`load(adcode, options?)` 与 `loadNodes(parentAdcode, options?)` 的第二个参数为 `LoadOptions`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `signal` | `AbortSignal` | 取消本次等待；取消时抛出 `AbortError`（DOMException），不映射 `CbvError` |

##### `load(adcode, options?)`

按 adcode 加载并返回规范化边界；同一实例内重复加载会命中缓存。

可能抛出：`CBV-201`（传输失败）、`CBV-202`（无数据 / adcode 非法）、`CBV-301`（解析失败）、`CBV-302`（GCJ-02 转换失败）、`CBV-420`（边界形状非法）。

##### `loadNodes(parentAdcode, options?)`

加载直接下级区划节点列表；没有下级时返回 `[]`。

可能抛出：`CBV-201`、`CBV-202`、`CBV-301`。

### GeoJsonSource

使用宿主自带的 GeoJSON，不发起网络请求。与 `DataVSource` 共用同一转换器，形状校验、环序归一、GCJ-02 转换与顶点保真规则一致。

```ts
import { GeoJsonSource } from 'cesium-boundary-25d';

const source = GeoJsonSource.fromGeoJson(myGeoJson, {
  adcode: '320500',
  gcj02: false,
});
const boundary = await source.load('320500');
```

#### 构造

##### `new GeoJsonSource(options)`

`options` 为 `GeoJsonSourceOptions`：

| 选项 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `Readonly<Record<string, unknown>>` | 是 | `adcode → 原始 GeoJSON` 映射 |
| `nodes` | `readonly BoundaryNode[]` | 否 | 节点表，供 `loadNodes` 按 `parentAdcode` 过滤；缺省时 `loadNodes` 抛出 `CBV-203` |
| `gcj02` | `boolean` | 否 | 默认 `false`；源数据为 GCJ-02 时设为 `true` |

`timeoutMs` 与 `fetchImpl` 虽在继承的选项类型中，但对内存中的 GeoJSON 数据源无作用。

##### `GeoJsonSource.fromGeoJson(geo, options?)`

单份 GeoJSON 的便捷构造。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `geo` | `unknown` | GeoJSON：`FeatureCollection` / `Feature` / `Polygon` / `MultiPolygon` |
| `options.adcode` | `string` | 登记键；缺省时取 `properties.adcode`，两者都没有则抛出 `CBV-202` |
| `options.gcj02` | `boolean` | 默认 `false` |

#### 方法

两个方法均支持 `LoadOptions.signal` 取消等待。

##### `load(adcode, options?)`

`adcode` 必须与登记键一致，否则抛出 `CBV-202`；形状非法抛出 `CBV-420`；GCJ-02 转换失败抛出 `CBV-302`。

##### `loadNodes(parentAdcode, options?)`

未登记节点表时抛出 `CBV-203`；`parentAdcode` 非 6 位数字时抛出 `CBV-202`。

---

## 类型参考

### 边界数据

#### NormalizedBoundary

`BoundaryRenderer.create` 的输入，由数据源 `load` 产出。

```ts
interface NormalizedBoundary {
  adcode?: string;
  name?: string;
  polygons: NormalizedBoundaryPolygon[];
}
```

#### NormalizedBoundaryPolygon

单个面：`exterior` 为外环，`holes` 为洞数组（无洞时为 `[]`）。

```ts
interface NormalizedBoundaryPolygon {
  exterior: BoundaryRing;
  holes: BoundaryRing[];
}
```

#### BoundaryRing

单个环：`positions` 至少 4 个点，首尾闭合。坐标为 WGS-84 `[经度, 纬度]`，单位：度；外环 CCW、洞 CW。

```ts
interface BoundaryRing {
  positions: [number, number][];
}
```

### 数据源与节点

#### BoundarySource

所有数据源的公共接口；内置实现为 `DataVSource` 与 `GeoJsonSource`。

```ts
interface BoundarySource {
  readonly id: string;
  readonly gcj02: boolean;
  load(adcode: string, options?: LoadOptions): Promise<NormalizedBoundary>;
  loadNodes(parentAdcode: string, options?: LoadOptions): Promise<BoundaryNode[]>;
}
```

| 成员 | 说明 |
| --- | --- |
| `id` | 数据源标识，内置为 `'datav'` / `'geojson'` |
| `gcj02` | 构造时的坐标转换开关 |
| `load(adcode, options?)` | 加载并规范化该区划边界；失败抛出 `CbvError` |
| `loadNodes(parentAdcode, options?)` | 加载直接下级节点列表；没有下级时返回 `[]`，失败抛出 `CbvError` |

#### BoundarySourceOptions

数据源公共选项。

```ts
interface BoundarySourceOptions {
  gcj02?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}
```

#### DataVSourceOptions

`DataVSource` 的构造选项，在 `BoundarySourceOptions` 基础上增加：

```ts
interface DataVSourceOptions extends BoundarySourceOptions {
  baseUrl?: string;
}
```

#### GeoJsonSourceOptions

`GeoJsonSource` 的构造选项，在 `BoundarySourceOptions` 基础上增加：

```ts
interface GeoJsonSourceOptions extends BoundarySourceOptions {
  entries: Readonly<Record<string, unknown>>;
  nodes?: readonly BoundaryNode[];
}
```

#### BoundaryNode

```ts
interface BoundaryNode {
  adcode: string;
  name: string;
  level: BoundaryLevel;
  parentAdcode: string;
  childrenNum: number;
}
```

`adcode` 始终为 6 位字符串；`childrenNum === 0` 表示叶节点。

#### BoundaryLevel

```ts
type BoundaryLevel = 'country' | 'province' | 'city' | 'district';
```

#### LoadOptions

```ts
interface LoadOptions {
  signal?: AbortSignal;
}
```

### 图层

#### BoundaryLayerId

```ts
type BoundaryLayerId = 'top' | 'wall' | 'bottom';
```

| 值 | 含义 |
| --- | --- |
| `'top'` | 顶面（含缓冲面与内边线） |
| `'wall'` | 伪墙体 |
| `'bottom'` | 底面与外边线 |

### 效果配置

配置由字段注册表驱动，共 26 个效果字段。

#### EffectConfig

```ts
interface EffectConfig {
  // ... 26 个效果字段
}
```

#### EffectConfigPatch

```ts
type EffectConfigPatch = Partial<EffectConfig>;
```

用于 `create` 与 `updateParams` 的配置补丁。

#### DEFAULT_EFFECT_CONFIG

默认效果配置（`Readonly<EffectConfig>`），各字段默认值见下表。

#### 字段表

`默认值` 取自 `DEFAULT_EFFECT_CONFIG`；颜色格式为 `#RRGGBB` 或 `#RRGGBBAA`。

| 字段 | 类型 | 默认值 | 取值范围 | 说明 |
| --- | --- | --- | --- | --- |
| `bufferMeters` | `number` | `2000` | `0` ~ `10000`，步长 `100` | 缓冲宽度（米） |
| `liftHeightMeters` | `number` | `0` | `0` ~ `20000`，步长 `200` | 抬升高度（米） |
| `wallThicknessDegrees` | `number` | `0.03` | `0` ~ `0.15`，步长 `0.005` | 墙体厚度（度） |
| `southOffsetDegrees` | `number` | `0.06` | `0` ~ `0.25`，步长 `0.005` | 南向偏移（度） |
| `topColor` | `string` | `#5CA9F2FF` | 颜色格式 | 顶面 / 缓冲颜色 |
| `topOutlineColor` | `string` | `#DBFAFFE6` | 颜色格式 | 内边线颜色 |
| `topOutlineWidthPixels` | `number` | `2` | `0` ~ `10`，步长 `0.5` | 内边线宽度（像素） |
| `wallColor` | `string` | `#2E6BD8FF` | 颜色格式 | 墙体颜色 |
| `bottomColor` | `string` | `#123C8CF2` | 颜色格式 | 底面颜色 |
| `bottomOutlineColor` | `string` | `#5CA9F2A6` | 颜色格式 | 外边线颜色 |
| `bottomOutlineWidthPixels` | `number` | `1.8` | `0` ~ `10`，步长 `0.1` | 外边线宽度（像素） |
| `enableImageryClip` | `boolean` | `true` | `true` / `false` | 是否启用区域影像裁剪 |
| `clipOcclusion` | `boolean` | `true` | `true` / `false` | 是否启用遮挡裁剪 |
| `showInnerMask` | `boolean` | `false` | `true` / `false` | 是否显示内部遮罩 |
| `innerMaskColor` | `string` | `#081D3347` | 颜色格式 | 内部遮罩颜色 |
| `showOuterMask` | `boolean` | `false` | `true` / `false` | 是否显示外部遮罩 |
| `outerMaskColor` | `string` | `#081D3399` | 颜色格式 | 外部遮罩颜色 |
| `sweepEnabled` | `boolean` | `true` | `true` / `false` | 是否启用边界扫光 |
| `sweepColor` | `string` | `#DBFAFFE6` | 颜色格式 | 边界扫光颜色 |
| `sweepSpeedMultiplier` | `number` | `1` | `0.1` ~ `20`，步长 `0.1` | 边界扫光速度倍率（×） |
| `sweepPlaying` | `boolean` | `true` | `true` / `false` | 边界扫光播放状态 |
| `innerSweepEnabled` | `boolean` | `false` | `true` / `false` | 是否启用区域内部扫光 |
| `innerSweepColor` | `string` | `#DBFAFFE6` | 颜色格式 | 内部扫光颜色 |
| `innerSweepLineWidth` | `number` | `1` | `0.25` ~ `5`，步长 `0.25` | 内部扫光边线宽度倍率（×） |
| `innerSweepSpeedMultiplier` | `number` | `1` | `0.1` ~ `20`，步长 `0.1` | 内部扫光速度倍率（×） |
| `innerSweepPlaying` | `boolean` | `true` | `true` / `false` | 内部扫光播放状态 |
| `clampToGround` | `boolean` | `false` | `true` / `false` | 是否贴地表达（适用于有地形场景） |

#### `validateEffectConfig(raw)`

校验并补全配置，失败抛出 `CbvError`：

- 入参必须是对象（数组 / `null` 抛出 `CBV-400`）。
- 未知字段 → `CBV-404`。
- 字段类型错误 → `CBV-405`；数值越界或颜色格式非法 → `CBV-406`。
- 缺省效果字段自动补 `DEFAULT_EFFECT_CONFIG`；返回新对象，不修改入参。

---

## 错误处理

库内错误统一为 `CbvError`：

```ts
import { CbvError } from 'cesium-boundary-25d';

try {
  await source.load('320000');
} catch (err) {
  if (err instanceof CbvError) {
    console.error(err.code, err.message);
  }
}
```

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `name` | `string` | 固定为 `'CbvError'` |
| `code` | `string` | `CBV-xxx` 错误码 |
| `message` | `string` | 英文错误说明 |

### 错误码

| 错误码 | 含义 | 常见触发场景 |
| --- | --- | --- |
| `CBV-201` | 传输失败 | 断网、代理拦截、请求超时、HTTP 错误 |
| `CBV-202` | 无数据 | adcode 非法 / 不存在、`GeoJsonSource` 未登记该 adcode、`fromGeoJson` 缺少 adcode |
| `CBV-203` | 节点能力不可用 | `GeoJsonSource` 未提供 `nodes` 表时调用 `loadNodes` |
| `CBV-301` | 解析失败 | 响应体不是可解析的 JSON，或根结构不符合预期 |
| `CBV-302` | GCJ-02 转换失败 | 坐标在 GCJ-02 适用域外，或反算不收敛 |
| `CBV-400` | 配置不是对象 | `validateEffectConfig` 入参为 `null`、数组或非对象 |
| `CBV-404` | 未知配置字段 | 配置中出现注册表之外的键（含拼写错误） |
| `CBV-405` | 配置字段类型错误 | 数字字段传字符串、颜色字段传数字、布尔字段传其他类型等 |
| `CBV-406` | 配置字段取值非法 | 数值越界、颜色不符合 `#RRGGBB` / `#RRGGBBAA` |
| `CBV-410` | 生命周期错误 | 在 `destroyed` 实例上调用 `create` / `updateParams` / `setLayerVisible`，或未 `create` 就调用 `updateParams` |
| `CBV-420` | 边界形状非法 | `polygons` 为空、环结构非法、`holes` 缺失或格式错误 |

> 通过 `LoadOptions.signal` 取消请求时抛出的是 DOMException（`name === 'AbortError'`），不是 `CbvError`。

---

## 导出清单

| 分类 | 导出 |
| --- | --- |
| 渲染器 | `BoundaryRenderer` |
| 数据源 | `DataVSource`、`GeoJsonSource` |
| 类型 | `NormalizedBoundary`、`NormalizedBoundaryPolygon`、`BoundaryRing`、`BoundarySource`、`BoundarySourceOptions`、`DataVSourceOptions`、`GeoJsonSourceOptions`、`BoundaryNode`、`BoundaryLevel`、`LoadOptions`、`BoundaryLayerId`、`EffectConfig`、`EffectConfigPatch` |
| 配置 | `DEFAULT_EFFECT_CONFIG`、`validateEffectConfig` |
| 错误 | `CbvError` |
