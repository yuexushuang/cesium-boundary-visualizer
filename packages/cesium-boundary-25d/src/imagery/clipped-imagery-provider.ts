/**
 * 区域内影像裁剪 provider（E01-REQ-09 挂接能力实现本体；故事 1.3）。
 *
 * 语义照原型 cesium_2_5d.html 的 createClippedSatelliteProvider（L483–577）移植，
 * 并按已知偏差 2 移除原型对裁剪源的顶点抽稀：裁剪源 = 调用方传入的原始顶点 Feature
 * （渲染器以 normalizedBoundaryToFeature 一次转换喂入，与主管线同源，INV-1 顶点保真）。
 *
 * 机制：UrlTemplateImageryProvider（ArcGIS World_Imagery，maximumLevel 18）实例重写
 * requestImage（公开接口面上的实例方法重写，不触碰 Cesium 私有 API）：
 * 1. @turf/bbox 快速剔除——瓦片包围盒与边界包围盒不相交 → 1×1 空瓦片（区域外保持宿主底图）；
 * 2. @turf/bboxClip 将多边形裁剪到当前瓦片范围（异常兜底用原始环），避免大坐标导致 Canvas 错乱；
 * 3. 2D canvas evenodd 环填充（带洞边界：洞内不呈现影像），裁出瓦片内的影像区域；
 * 4. Cesium 内部经 createImageBitmap(..., { imageOrientation: 'flipY' }) 解码瓦片
 *    （ImageBitmap 已垂直翻转），绘制到 2D canvas 前翻回正向；mercY 钳制 Web Mercator 纬度极限。
 *
 * 本模块仅库内消费（contract.yaml moduleSurface 钉死公开导出面），不经 src/index.ts 导出。
 */
import bbox from '@turf/bbox';
import bboxClip from '@turf/bbox-clip';
import * as Cesium from '../cesium';
import type { BoundaryFeature, GeoPolygon } from '../geometry';

/**
 * 卫星影像源（ArcGIS World_Imagery，maximumLevel 18）：渲染器内部常量，与原型一致，不入 schema。
 *
 * 主机用 `server.arcgisonline.com`：它与原型的 `services.arcgisonline.com` 指向同一个 ArcGIS
 * MapServer 服务（同路径、同瓦片，仅域名别名不同），但 `services.*` 在部分网络环境（含本机）
 * 请求超时、`server.*` 可达；换常量而不加配置项，避免把宿主网络问题塞进效果配置 schema
 * （与工作台底图 2026-12-07 的同款处理一致）。
 */
const IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const IMAGERY_MAXIMUM_LEVEL = 18;

/** Web Mercator 纬度极限（弧度，±85.0511287798066°） */
const WEB_MERCATOR_MAX_LAT_RAD = 1.4844222297453322;

/**
 * requestImage 的返回类型（含 undefined）。
 * 经 ReturnType 从当前安装的 Cesium 类型推导：Cesium 1.67 的类型包没有 ImageryTypes 别名，
 * 新版 Cesium 则是 Promise<ImageryTypes> | undefined，两者都能对齐。
 */
type RequestImageResult = ReturnType<Cesium.UrlTemplateImageryProvider['requestImage']>;

/**
 * requestImage 第 4 个参数（Request）的类型。
 * Cesium 1.67 的类型包没有导出 Cesium.Request，这里从方法签名直接推导，兼顾新旧版本。
 */
type RequestImageRequest = Parameters<Cesium.UrlTemplateImageryProvider['requestImage']>[3];

/** 1×1 空瓦片画布（区域外瓦片复用同一实例；延迟创建，避免模块 import 时的 DOM 副作用） */
let emptyTileCanvas: HTMLCanvasElement | null = null;
function getEmptyTileCanvas(): HTMLCanvasElement {
  if (emptyTileCanvas === null) {
    emptyTileCanvas = document.createElement('canvas');
    emptyTileCanvas.width = 1;
    emptyTileCanvas.height = 1;
  }
  return emptyTileCanvas;
}

/** Web Mercator Y（纬度弧度 → mercY；钳制 ±85.05° 避免极点奇点，原型 L478–481） */
function mercY(latRad: number): number {
  const clamped = Math.max(-WEB_MERCATOR_MAX_LAT_RAD, Math.min(WEB_MERCATOR_MAX_LAT_RAD, latRad));
  return Math.log(Math.tan(Math.PI / 4 + clamped / 2));
}

/** @turf 函数入参类型（经 Parameters 推导取用，不直接依赖 @turf/helpers 类型面） */
type TurfGeoJson = Parameters<typeof bbox>[0];
type TurfClipFeature = Parameters<typeof bboxClip>[0];
const asTurf = (feature: BoundaryFeature): TurfClipFeature => feature as unknown as TurfClipFeature;

/** bboxClip 裁剪结果的几何（Polygon 裁出多片 → MultiPolygon；零面积退化 → 线串） */
type ClippedGeometry =
  | { type: 'Polygon'; coordinates: GeoPolygon }
  | { type: 'MultiPolygon'; coordinates: GeoPolygon[] }
  | { type: 'LineString' | 'MultiLineString' };

/**
 * 将裁剪源裁剪到瓦片包围盒，返回瓦片内多边形环组列表（外环 + 洞环整组保留，
 * 由 evenodd 填充控制洞语义）；无有效面交叠返回 null。
 * bboxClip 异常兜底：退回原始环整组绘制（原型同策略——宁可多绘不漏绘）。
 */
function clipToTileBbox(
  clipSource: BoundaryFeature,
  tileBbox: [number, number, number, number],
): GeoPolygon[] | null {
  try {
    const clipped = bboxClip(asTurf(clipSource), tileBbox) as unknown as { geometry: ClippedGeometry | null };
    const geometry = clipped.geometry;
    if (!geometry) return null;
    if (geometry.type === 'Polygon') {
      return geometry.coordinates.length > 0 && geometry.coordinates[0].length >= 4
        ? [geometry.coordinates]
        : null;
    }
    if (geometry.type === 'MultiPolygon') {
      const valid = geometry.coordinates.filter((polygon) => polygon && polygon[0] && polygon[0].length >= 4);
      return valid.length > 0 ? valid : null;
    }
    // 零面积退化结果（线串）：该瓦片视为无影像区域
    return null;
  } catch {
    // 异常兜底：原始环整组绘制（evenodd 保证带洞语义不乱）
    const geometry = clipSource.geometry;
    if (!geometry) return null;
    return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  }
}

/**
 * 创建按边界裁剪的卫星影像 provider（库内消费；裁剪源为原始顶点 Feature，不做任何顶点抽稀）。
 * @param feature 裁剪源 Feature（渲染器从 normalizedBoundaryToFeature 同源喂入，INV-1）
 */
export function createClippedImageryProvider(feature: BoundaryFeature): Cesium.UrlTemplateImageryProvider {
  const provider = new Cesium.UrlTemplateImageryProvider({
    url: IMAGERY_URL,
    maximumLevel: IMAGERY_MAXIMUM_LEVEL,
  });

  const clipSource = feature;
  const [minLon, minLat, maxLon, maxLat] = bbox(clipSource as unknown as TurfGeoJson);
  const originalRequestImage = provider.requestImage.bind(provider);

  provider.requestImage = (
    x: number,
    y: number,
    level: number,
    request?: RequestImageRequest,
  ): RequestImageResult => {
    const rect = provider.tilingScheme.tileXYToRectangle(x, y, level);
    const wDeg = Cesium.Math.toDegrees(rect.west);
    const sDeg = Cesium.Math.toDegrees(rect.south);
    const eDeg = Cesium.Math.toDegrees(rect.east);
    const nDeg = Cesium.Math.toDegrees(rect.north);

    // 1. 包围盒快速剔除：瓦片与边界不相交 → 1×1 空瓦片（区域外保持宿主底图不受影响）
    if (eDeg < minLon || wDeg > maxLon || nDeg < minLat || sDeg > maxLat) {
      return Promise.resolve(getEmptyTileCanvas());
    }

    // 2. bboxClip 逐瓦片裁剪（异常兜底用原始环）；无有效面交叠 → 空瓦片
    const tilePolys = clipToTileBbox(clipSource, [wDeg, sDeg, eDeg, nDeg]);
    if (!tilePolys) {
      return Promise.resolve(getEmptyTileCanvas());
    }

    // 瓦片请求交回宿主 provider（请求失败由 Cesium 默认重试机制处理，不在此吞错）
    const promise = originalRequestImage(x, y, level, request);
    if (!promise) return undefined;

    return promise.then((img) => {
      if (!img) return getEmptyTileCanvas();
      const w = img.width || 256;
      const h = img.height || 256;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return getEmptyTileCanvas();
      ctx.clearRect(0, 0, w, h);

      const lonSpan = rect.east - rect.west;
      const yNorth = mercY(rect.north);
      const ySouth = mercY(rect.south);
      const ySpan = yNorth - ySouth;

      // 全部环同一路径 evenodd：外环内呈现影像、洞内不呈现、邻接多边形互不干扰
      ctx.save();
      ctx.beginPath();
      for (const tilePoly of tilePolys) {
        for (const ring of tilePoly) {
          for (let i = 0; i < ring.length; i++) {
            const px = ((Cesium.Math.toRadians(ring[i][0]) - rect.west) / lonSpan) * w;
            const py = ((yNorth - mercY(Cesium.Math.toRadians(ring[i][1]))) / ySpan) * h;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
        }
      }
      ctx.clip('evenodd');
      // Cesium 经 createImageBitmap(..., { imageOrientation: 'flipY' }) 解码瓦片（ImageBitmap
      // 已垂直翻转），绘制到 2D canvas 前需翻回正向，否则每个瓦片上下颠倒导致错乱
      if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
        ctx.translate(0, h);
        ctx.scale(1, -1);
      }
      ctx.drawImage(img, 0, 0, w, h);
      ctx.restore();
      return canvas;
    });
  };

  return provider;
}
