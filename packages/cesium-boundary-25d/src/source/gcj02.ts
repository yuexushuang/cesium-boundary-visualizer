/**
 * GCJ-02 ↔ WGS-84 坐标换算（E02-REQ-10/11；AD-7 / AD-18）。
 *
 * 正算（WGS-84 → GCJ-02）是公开标准公式（Krasovsky 椭球 + transformLat/transformLon）；
 * 反算没有解析解，用不动点迭代逼近：`p₀ = gcj`，`pₙ₊₁ = pₙ − (forward(pₙ) − gcj)`，
 * 残差 < 1e-6°（≈0.1m）即收敛，最多 10 次（contract.yaml §7 gcj02.convergence）。
 *
 * 适用域（经度 73–136、纬度 3–54）由调用方在转换前判定：GCJ-02 是「中国区偏移」，
 * 域外坐标强行套公式会静默毁掉数值，故域外与不收敛一律以 CBV-302 拒绝，绝不静默外推。
 *
 * 本文件不进公开导出面（AD-14）：转换只经两个 BoundarySource 实现间接暴露，
 * 公开即出现第二条数据入口。零新增依赖（不引 gcoord）。
 */
import { CbvError } from '../config';

/** GCJ-02 适用域（contract.yaml §7 gcj02.applicabilityDomain） */
export const GCJ02_DOMAIN = {
  lonMin: 73,
  lonMax: 136,
  latMin: 3,
  latMax: 54,
} as const;

/** 反算迭代上限（contract.yaml §7 gcj02.convergence.maxIterations） */
export const GCJ02_MAX_ITERATIONS = 10;

/** 反算残差容限（度）；1e-6° ≈ 0.1m，远小于边界数据可辨位移 */
export const GCJ02_TOLERANCE_DEGREES = 1e-6;

/** Krasovsky 1940 椭球长半轴（GCJ-02 正算公式的公开标准参数） */
const KRASOVSKY_A = 6378245.0;
/** 椭球第一偏心率平方（同上） */
const KRASOVSKY_EE = 0.00669342162296594323;
const PI = Math.PI;

/** 转换失败时的定位上下文（消息需含 adcode 与首点坐标，contract.yaml §8 messageContract） */
export interface Gcj02ConversionContext {
  /** 权威键：消息里的区划定位 */
  adcode: string;
  /** 该点的位置描述，如 'polygon 0, ring 0 (exterior), position 3' */
  label: string;
  /**
   * 该环首点。域外 / 不收敛时回显它，用于区分「整份数据在域外」与「单点越界」。
   * 形状校验已先于转换执行，故此处坐标必为有限数。
   */
  firstPosition: readonly [number, number];
}

/** 坐标是否落在 GCJ-02 适用域内（闭区间） */
export function isWithinGcj02Domain(lon: number, lat: number): boolean {
  return (
    lon >= GCJ02_DOMAIN.lonMin &&
    lon <= GCJ02_DOMAIN.lonMax &&
    lat >= GCJ02_DOMAIN.latMin &&
    lat <= GCJ02_DOMAIN.latMax
  );
}

/** 纬度偏移量（公开标准公式，输入为相对 (105°E, 35°N) 的差值） */
function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

/** 经度偏移量（公开标准公式，输入为相对 (105°E, 35°N) 的差值） */
function transformLon(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

/** WGS-84 点相对 GCJ-02 的偏移量（度）：dLon / dLat 均为「加在 WGS 上即得 GCJ」 */
function gcj02Offset(lon: number, lat: number): [number, number] {
  let dLat = transformLat(lon - 105.0, lat - 35.0);
  let dLon = transformLon(lon - 105.0, lat - 35.0);

  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - KRASOVSKY_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);

  dLat = (dLat * 180.0) / (((KRASOVSKY_A * (1 - KRASOVSKY_EE)) / (magic * sqrtMagic)) * PI);
  dLon = (dLon * 180.0) / ((KRASOVSKY_A / sqrtMagic) * Math.cos(radLat) * PI);
  return [dLon, dLat];
}

/** 正算：WGS-84 → GCJ-02（反算的迭代核；不判定适用域，由调用方保证输入在域内） */
export function wgs84ToGcj02(lon: number, lat: number): [number, number] {
  const [dLon, dLat] = gcj02Offset(lon, lat);
  return [lon + dLon, lat + dLat];
}

/** 坐标转成消息里的可读形式（保留输入数值的原始字符串，不做四舍五入） */
function formatPosition(position: readonly [number, number]): string {
  return `(${position[0]}, ${position[1]})`;
}

/**
 * 反算：GCJ-02 → WGS-84（不动点迭代）。
 *
 * @throws CbvError CBV-302 —— 坐标在适用域外，或 10 次迭代后残差仍 > 1e-6°（不收敛）。
 */
export function gcj02ToWgs84(
  lon: number,
  lat: number,
  context: Gcj02ConversionContext,
): [number, number] {
  // 域外拒绝而非外推：静默套公式会毁掉坐标，且无从在交付侧发现
  if (!isWithinGcj02Domain(lon, lat)) {
    throw new CbvError(
      'CBV-302',
      `GCJ-02 coordinate conversion failed for adcode '${context.adcode}': ${context.label} ` +
        `(${lon}, ${lat}) is outside the applicability domain ` +
        `(lon ${GCJ02_DOMAIN.lonMin}-${GCJ02_DOMAIN.lonMax}, lat ${GCJ02_DOMAIN.latMin}-${GCJ02_DOMAIN.latMax}); ` +
        `first position of this ring is ${formatPosition(context.firstPosition)}.`,
    );
  }

  let wgsLon = lon;
  let wgsLat = lat;
  for (let iteration = 1; iteration <= GCJ02_MAX_ITERATIONS; iteration++) {
    const [forwardLon, forwardLat] = wgs84ToGcj02(wgsLon, wgsLat);
    const residualLon = forwardLon - lon;
    const residualLat = forwardLat - lat;
    // 目标值即输入（GCJ）；残差 = 正算回推与目标的差
    wgsLon -= residualLon;
    wgsLat -= residualLat;
    if (Math.max(Math.abs(residualLon), Math.abs(residualLat)) < GCJ02_TOLERANCE_DEGREES) {
      return [wgsLon, wgsLat];
    }
  }

  throw new CbvError(
    'CBV-302',
    `GCJ-02 coordinate conversion failed for adcode '${context.adcode}': ${context.label} (${lon}, ${lat}) ` +
      `did not converge within ${GCJ02_MAX_ITERATIONS} iterations ` +
      `(tolerance ${GCJ02_TOLERANCE_DEGREES} degrees); ` +
      `first position of this ring is ${formatPosition(context.firstPosition)}.`,
  );
}
