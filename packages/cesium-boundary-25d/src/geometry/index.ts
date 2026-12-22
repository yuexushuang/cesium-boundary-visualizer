/**
 * 纯函数几何管线（arch-spine 范式：库 = 无状态几何计算 + 有状态渲染器）。
 * 输入 NormalizedBoundary，产出 GeoJSON Feature 与派生几何；
 * 全程不执行任何顶点简化（INV-1 边界顶点保真：派生几何逐点保留输入顶点）。
 */
import buffer from '@turf/buffer';
import difference from '@turf/difference';
import { CbvError } from '../config';
import type { NormalizedBoundary } from '../config';

/** 库内最小 GeoJSON 形状（不为类型引入额外依赖） */
export type GeoRing = number[][];
export type GeoPolygon = GeoRing[];

export interface BoundaryFeature {
  type: 'Feature';
  properties: { name?: string; adcode?: string };
  geometry:
    | { type: 'Polygon'; coordinates: GeoPolygon }
    | { type: 'MultiPolygon'; coordinates: GeoPolygon[] }
    | null;
}

/** @turf 函数期望的多边形 Feature 入参（跨类型边界处显式收窄） */
type TurfPolygonFeature = Parameters<typeof buffer>[0];
const asTurf = (feature: BoundaryFeature): TurfPolygonFeature => feature as unknown as TurfPolygonFeature;
/** 校验单环：环对象、positions ≥ 4 点、每点为有限数对 */
function assertValidRing(ring: unknown, where: string): void {
  if (ring === null || typeof ring !== 'object') {
    throw new CbvError('CBV-420', `Boundary data shape is invalid: ${where} must be a ring object with a positions array.`);
  }
  const positions = (ring as { positions?: unknown }).positions;
  if (!Array.isArray(positions) || positions.length < 4) {
    throw new CbvError('CBV-420', `Boundary data shape is invalid: ${where} must carry at least 4 positions.`);
  }
  positions.forEach((position: unknown, index: number) => {
    if (
      !Array.isArray(position) ||
      position.length !== 2 ||
      typeof position[0] !== 'number' ||
      typeof position[1] !== 'number' ||
      !Number.isFinite(position[0]) ||
      !Number.isFinite(position[1])
    ) {
      throw new CbvError(
        'CBV-420',
        `Boundary data shape is invalid: ${where}.positions[${index}] must be a [lon, lat] pair of finite numbers.`,
      );
    }
  });
}

/**
 * create 入口的最小形状守卫（CBV-420）：
 * polygons 非空、每环 ≥ 4 点、坐标为有限数对、`holes` 必须为数组（完整转换器归 E02）。
 *
 * `holes` 的合法取值只有一种：环数组（无洞即空数组）。缺省不视为无洞——E02 的转换器恒给数组，
 * 隐式补空数组会让「漏字段」静默通过，且守卫与 normalizedBoundaryToFeature 对同一份数据
 * 给出相反结论（守卫放行、转换器抛裸 TypeError）。故本守卫直接拒绝，消息点名 polygons[i].holes。
 */
export function validateNormalizedBoundaryShape(boundary: NormalizedBoundary): void {
  if (boundary === null || typeof boundary !== 'object' || !Array.isArray((boundary as { polygons?: unknown }).polygons)) {
    throw new CbvError('CBV-420', 'Boundary data shape is invalid: polygons must be a non-empty array of polygon objects.');
  }
  const polygons = (boundary as unknown as { polygons: unknown[] }).polygons;
  if (polygons.length === 0) {
    throw new CbvError('CBV-420', 'Boundary data shape is invalid: polygons must be a non-empty array of polygon objects.');
  }
  polygons.forEach((polygon: unknown, polygonIndex: number) => {
    if (polygon === null || typeof polygon !== 'object') {
      throw new CbvError('CBV-420', `Boundary data shape is invalid: polygons[${polygonIndex}] must be an object.`);
    }
    assertValidRing((polygon as { exterior?: unknown }).exterior, `polygons[${polygonIndex}].exterior`);
    // holes 必填（无洞写空数组）：缺省 / null / 非数组一律 CBV-420，不做隐式补空数组
    const holes = (polygon as { holes?: unknown }).holes;
    if (!Array.isArray(holes)) {
      throw new CbvError(
        'CBV-420',
        `Boundary data shape is invalid: polygons[${polygonIndex}].holes must be an array of rings (use an empty array when the polygon has no hole; an omitted holes field is not accepted).`,
      );
    }
    holes.forEach((hole: unknown, holeIndex: number) => {
      assertValidRing(hole, `polygons[${polygonIndex}].holes[${holeIndex}]`);
    });
  });
}

/** 复制单环（不改调用方数据；顶点原样传递） */
function copyRing(ring: { positions: [number, number][] }): GeoRing {
  return ring.positions.map(([lon, lat]) => [lon, lat]);
}

/**
 * NormalizedBoundary → GeoJSON Feature。
 * 单多边形无洞输出 Polygon，否则输出 MultiPolygon（与原型两类输入路径对齐）；
 * 顶点数与输入逐点一致（INV-1：无顶点简化）。
 */
export function normalizedBoundaryToFeature(boundary: NormalizedBoundary): BoundaryFeature {
  const polygons: GeoPolygon[] = boundary.polygons.map((polygon) => {
    const rings: GeoPolygon = [copyRing(polygon.exterior)];
    for (const hole of polygon.holes) rings.push(copyRing(hole));
    return rings;
  });
  const properties = { name: boundary.name, adcode: boundary.adcode };
  if (polygons.length === 1 && polygons[0].length === 1) {
    return { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: polygons[0] } };
  }
  return { type: 'Feature', properties, geometry: { type: 'MultiPolygon', coordinates: polygons } };
}

/**
 * @turf/buffer 外扩（AD-6 硬依赖）。
 * 宽度 ≤ 0 返回 null（与原型分支一致）；缓冲结果含圆弧新顶点属派生几何，不影响输入顶点保真。
 */
export function bufferFeature(feature: BoundaryFeature, bufferMeters: number): BoundaryFeature | null {
  if (bufferMeters <= 0) return null;
  const buffered = buffer(asTurf(feature), bufferMeters, { units: 'meters' });
  return (buffered ?? null) as unknown as BoundaryFeature | null;
}

/**
 * @turf/difference 差集（带洞顶面环 / 遮挡裁剪共用）；剩余面积为空时返回 null。
 * turf 7 API 变更：difference 接收单个 FeatureCollection，后续要素依次从首个裁剪
 * （原型使用的 turf 6 为双参数形态，此处按 turf 7.5.1 运行时语义包装）。
 */
export function differenceFeature(subject: BoundaryFeature, clipper: BoundaryFeature): BoundaryFeature | null {
  type TurfPolygonCollection = Parameters<typeof difference>[0];
  const collection = {
    type: 'FeatureCollection',
    features: [subject, clipper],
  } as unknown as TurfPolygonCollection;
  const result = difference(collection);
  return (result ?? null) as unknown as BoundaryFeature | null;
}

/** 经纬度平移（原型 shiftFeature 的纯函数版：深拷贝 + 平移，不改输入，含洞环同步平移） */
export function shiftFeature(
  feature: BoundaryFeature,
  lonShiftDegrees: number,
  latShiftDegrees: number,
): BoundaryFeature {
  const shiftRing = (ring: GeoRing): GeoRing =>
    ring.map(([lon, lat]) => [lon + lonShiftDegrees, lat + latShiftDegrees]);
  const shiftPolygon = (polygon: GeoPolygon): GeoPolygon => polygon.map(shiftRing);
  if (feature.geometry?.type === 'Polygon') {
    // Polygon 的 coordinates 本身就是环组（外环 + 洞环），整体平移
    return { ...feature, geometry: { type: 'Polygon', coordinates: shiftPolygon(feature.geometry.coordinates) } };
  }
  if (feature.geometry?.type === 'MultiPolygon') {
    return { ...feature, geometry: { type: 'MultiPolygon', coordinates: feature.geometry.coordinates.map(shiftPolygon) } };
  }
  return { ...feature };
}

/** 顶点计数（原型口径：所有环坐标点数总和，含洞）——供顶点保真对比使用 */
export function countFeatureVertices(feature: BoundaryFeature): number {
  let count = 0;
  for (const polygon of featurePolygons(feature)) {
    for (const ring of polygon) count += ring.length;
  }
  return count;
}

/** 展开为多边形列表：Polygon 与 MultiPolygon 统一迭代 */
export function featurePolygons(feature: BoundaryFeature): GeoPolygon[] {
  if (!feature.geometry) return [];
  return feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
}
