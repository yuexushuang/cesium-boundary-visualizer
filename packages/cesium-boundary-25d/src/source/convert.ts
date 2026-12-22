/**
 * GeoJSON → NormalizedBoundary 唯一转换器（E02-REQ-02/07/08/09；AD-14 / AD-19）。
 *
 * 只做三件事（INV-1）：取 properties 的 adcode / name、逐点复制 [lon, lat]、按 shoelace 符号
 * 整体反转环顶点顺序（外环须 CCW、洞须 CW）。不 simplify、不去重、不补闭合点、不四舍五入。
 * 执行顺序固定为「复制 → 坐标转换 → 环序归一」（AD-19），使交付环序在最终坐标上成立；
 * 转换开时只改坐标数值，点数与顺序一律不变（INV-1）。
 *
 * 本文件不进公开导出面（AD-14）：source 层的两个实现共用同一转换器，
 * 公开即出现第二数据入口。
 */
import { CbvError, type BoundaryRing, type NormalizedBoundary, type NormalizedBoundaryPolygon } from '../config';
import { gcj02ToWgs84 } from './gcj02';

export interface ConvertGeoJsonOptions {
  /** 权威键：写进 NormalizedBoundary.adcode，也是形状错误消息的定位键 */
  adcode: string;
  /** true 时逐点做 GCJ-02→WGS-84 转换，再做环序归一（顺序固定，见文件头） */
  gcj02: boolean;
}

/** 环最少顶点数（GeoJSON 闭合环：首末点相等，故 ≥4） */
const RING_MIN_POSITIONS = 4;
const LON_LIMIT = 180;
const LAT_LIMIT = 90;

type JsonRecord = Record<string, unknown>;

/** 形状非法一律 CBV-420（与 E01 同码同义，AD-16）；消息英文 + adcode + 定位信息 */
function fail(adcode: string, detail: string): never {
  throw new CbvError('CBV-420', `Invalid boundary data for adcode '${adcode}': ${detail}.`);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 错误消息里的类型描述（字符串给字面值，其余给类型名；不泄露实现细节，只给根因定位） */
function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'string') return value;
  return typeof value;
}

/**
 * feature 选择（contract.yaml §3 featureSelection；REQ-08 第 9 例）：
 * - properties.adcode 字符串等于请求 adcode → 取首个匹配；
 * - 无匹配且 features.length === 1 → 取该唯一 feature；
 * - 其余 → CBV-420（features 非空但无任何可用 feature）。
 */
function selectFeature(features: unknown[], adcode: string): JsonRecord {
  for (const candidate of features) {
    if (!isRecord(candidate)) continue;
    const properties = candidate.properties;
    if (isRecord(properties) && properties.adcode !== undefined && String(properties.adcode) === adcode) {
      return candidate;
    }
  }
  if (features.length === 1) {
    const only = features[0];
    if (isRecord(only)) return only;
  }
  fail(
    adcode,
    `${features.length} feature(s) present but none is usable: no feature matches adcode '${adcode}' and the collection does not contain exactly one feature`,
  );
}

/** geo 根或 Feature → 几何对象与 properties（几何为 null / 类型非法在此拦下） */
function resolveFeatureGeometry(
  feature: JsonRecord,
  adcode: string,
): { geometry: JsonRecord; properties: JsonRecord | null } {
  const geometry = feature.geometry;
  if (!isRecord(geometry)) {
    fail(adcode, `feature geometry is ${describeType(geometry)}, expected a Polygon or MultiPolygon object`);
  }
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
    fail(adcode, `geometry type '${describeType(geometry.type)}' is not Polygon or MultiPolygon`);
  }
  const properties = isRecord(feature.properties) ? feature.properties : null;
  return { geometry, properties };
}

/** 根分派：FeatureCollection / Feature / Polygon / MultiPolygon 四种合法根（REQ-08 第 1–2 例） */
function resolveRoot(
  input: unknown,
  adcode: string,
): { geometry: JsonRecord; properties: JsonRecord | null } {
  if (!isRecord(input)) fail(adcode, `root must be a GeoJSON object, got ${describeType(input)}`);
  const root = input;
  if (root.type === 'FeatureCollection') {
    const features = root.features;
    if (!Array.isArray(features)) fail(adcode, 'FeatureCollection.features is not an array');
    if (features.length === 0) fail(adcode, 'FeatureCollection contains no features');
    return resolveFeatureGeometry(selectFeature(features, adcode), adcode);
  }
  if (root.type === 'Feature') return resolveFeatureGeometry(root, adcode);
  if (root.type === 'Polygon' || root.type === 'MultiPolygon') return { geometry: root, properties: null };
  fail(
    adcode,
    `root type '${describeType(root.type)}' is not one of FeatureCollection, Feature, Polygon, MultiPolygon`,
  );
}

/**
 * 读取并全量校验一个环：数组 → 顶点数 ≥4 → 每点为有限数 [lon, lat] → 坐标值域 → 首末点全等；
 * 复制完成后按开关逐点做 GCJ-02→WGS-84 转换（顺序：复制 → 转换 → 环序归一）。
 * 逐点复制（不引用源数组、不四舍五入、不改点数与顺序）。
 */
function readRing(
  raw: unknown,
  adcode: string,
  polygonIndex: number,
  ringIndex: number,
  kind: 'exterior' | 'hole',
  gcj02: boolean,
): [number, number][] {
  const label = `polygon ${polygonIndex}, ring ${ringIndex} (${kind})`;
  if (!Array.isArray(raw)) fail(adcode, `${label}: ring is not an array of positions`);
  if (raw.length < RING_MIN_POSITIONS) {
    fail(adcode, `${label}: ring has ${raw.length} positions, minimum is ${RING_MIN_POSITIONS}`);
  }
  const positions: [number, number][] = [];
  for (let index = 0; index < raw.length; index++) {
    const position = raw[index];
    if (!Array.isArray(position) || position.length < 2) {
      fail(adcode, `${label}: position ${index} is not a [lon, lat] pair`);
    }
    const lon = position[0];
    const lat = position[1];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      fail(adcode, `${label}: position ${index} is not a finite [lon, lat] pair`);
    }
    if (Math.abs(lon) > LON_LIMIT || Math.abs(lat) > LAT_LIMIT) {
      fail(adcode, `${label}: position ${index} is out of range (lon ${lon}, lat ${lat})`);
    }
    positions.push([lon, lat]);
  }
  const first = positions[0];
  const last = positions[positions.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    fail(adcode, `${label}: ring is not closed (first and last positions differ)`);
  }
  // 坐标转换在复制之后、环序归一之前：只改数值，点数与顺序不变（INV-1 / AD-19）
  if (gcj02) {
    for (let index = 0; index < positions.length; index++) {
      const [lon, lat] = positions[index];
      positions[index] = gcj02ToWgs84(lon, lat, {
        adcode,
        label: `${label}, position ${index}`,
        firstPosition: first,
      });
    }
  }
  return positions;
}

/** shoelace 有符号面积（lon/lat 平面数学方向：>0 为 CCW，即 RFC 7946 外环方向） */
function signedArea(positions: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let index = 0; index < positions.length; index++) {
    const current = positions[index];
    const next = positions[(index + 1) % positions.length];
    sum += current[0] * next[1] - next[0] * current[1];
  }
  return sum / 2;
}

/**
 * 环序归一：外环须 > 0（CCW）、洞须 < 0（CW），不符则整体反转顺序。
 * 仅反转数组顺序，坐标数值与点数一律不变（INV-1 / AD-19）。
 */
function normalizeWinding(
  positions: [number, number][],
  isExterior: boolean,
): BoundaryRing {
  const area = signedArea(positions);
  const needsReverse = isExterior ? area < 0 : area > 0;
  if (!needsReverse) return { positions };
  return { positions: [...positions].reverse() };
}

/**
 * 唯一转换器：全量形状校验（CBV-420）→ 逐点复制 →（可选）GCJ-02 转换（CBV-302）→ 环序归一。
 * @throws CbvError CBV-420（形状非法） / CBV-302（坐标在 GCJ-02 适用域外或反算不收敛）
 */
export function convertGeoJson(input: unknown, options: ConvertGeoJsonOptions): NormalizedBoundary {
  const adcode = String(options.adcode);

  const { geometry, properties } = resolveRoot(input, adcode);
  const coordinates = geometry.coordinates;
  if (!Array.isArray(coordinates)) fail(adcode, 'geometry.coordinates is not an array');

  // Polygon：coordinates 即环组；MultiPolygon：coordinates 是「多边形（环组）数组」
  const polygonGroups: unknown[] = geometry.type === 'Polygon' ? [coordinates] : coordinates;
  if (polygonGroups.length === 0) fail(adcode, 'geometry contains no polygons');

  const polygons: NormalizedBoundaryPolygon[] = [];
  for (let polygonIndex = 0; polygonIndex < polygonGroups.length; polygonIndex++) {
    const rings = polygonGroups[polygonIndex];
    if (!Array.isArray(rings)) fail(adcode, `polygon ${polygonIndex}: ring group is not an array`);
    if (rings.length === 0) fail(adcode, `polygon ${polygonIndex}: missing exterior ring`);

    const exteriorPositions = readRing(rings[0], adcode, polygonIndex, 0, 'exterior', options.gcj02);
    const exterior = normalizeWinding(exteriorPositions, true);

    // holes 恒为数组（无洞 → []），绝不 undefined：消 E01 复盘 A1 的裸 TypeError 触发面
    const holes: BoundaryRing[] = [];
    for (let ringIndex = 1; ringIndex < rings.length; ringIndex++) {
      const holePositions = readRing(rings[ringIndex], adcode, polygonIndex, ringIndex, 'hole', options.gcj02);
      holes.push(normalizeWinding(holePositions, false));
    }

    polygons.push({ exterior, holes });
  }

  // name 缺失则省略该可选字段，不编造（adcode 用调用参数，不用 properties.adcode 覆盖）
  const name = properties && typeof properties.name === 'string' && properties.name.length > 0
    ? properties.name
    : undefined;
  return { adcode, ...(name === undefined ? {} : { name }), polygons };
}
