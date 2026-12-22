/**
 * 自定义 GeoJSON 数据源（E02-REQ-07；AD-14 / AD-18）。
 *
 * 与 DataV 实现共用唯一转换器 `convertGeoJson`：同一接口、同等规范化——形状全量校验（CBV-420）、
 * 可选 GCJ-02→WGS-84 转换（CBV-302）、环序归一、INV-1 顶点保真全部一致，产出可直接交
 * `BoundaryRenderer#create`。
 *
 * 节点表（`nodes`）是可选登记：登记后 `loadNodes` 按父 adcode 从表中取源顺序子节点；
 * 未登记时以 CBV-203 拒绝——「这条源不支持节点」与「该区划真的没有下级」必须可区分，
 * 不返回假空列表（contract.yaml §2 GeoJsonSourceOptions / §8 CBV-203）。
 *
 * 本实现不读写缓存：GeoJSON 由宿主内存直接提供，没有网络代价。
 */
import { CbvError, type NormalizedBoundary } from '../config';
import {
  type BoundaryNode,
  type BoundarySource,
  type BoundarySourceOptions,
  type LoadOptions,
} from './boundary-source';
import { convertGeoJson } from './convert';

/** 区划 adcode 契约格式（contract.yaml §1 adcode.format；与 DataV 实现同口径） */
const ADCODE_PATTERN = /^\d{6}$/;

export interface GeoJsonSourceOptions extends BoundarySourceOptions {
  /** adcode → 原始 GeoJSON（FeatureCollection / Feature / Polygon / MultiPolygon 几何） */
  entries: Readonly<Record<string, unknown>>;
  /** 节点表（供 loadNodes）；缺省时 loadNodes 以 CBV-203 拒绝，不返回假空列表 */
  nodes?: readonly BoundaryNode[];
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 取消只解除该调用方的等待（无网络等待，故入口检查即可）；不映射 CBV 码（AD-16） */
function createAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

/** 从 GeoJSON 的 properties.adcode 读 adcode（FeatureCollection 取首个 feature；裸几何没有 properties） */
function readGeoPropertiesAdcode(geo: unknown): string | null {
  if (!isRecord(geo)) return null;
  let feature: JsonRecord | null = null;
  if (geo.type === 'FeatureCollection') {
    const features = geo.features;
    if (Array.isArray(features) && features.length > 0 && isRecord(features[0])) feature = features[0];
  } else if (geo.type === 'Feature') {
    feature = geo;
  }
  if (feature === null) return null;
  const properties = feature.properties;
  if (!isRecord(properties)) return null;
  const raw = properties.adcode;
  if (raw === undefined || raw === null) return null;
  const adcode = String(raw);
  return adcode.length > 0 ? adcode : null;
}

/** 单份 GeoJSON 的入口键：显式 adcode > properties.adcode；两者都没有则拒绝——绝不编造区划码 */
function resolveEntryAdcode(geo: unknown, explicitAdcode: string | undefined): string {
  if (explicitAdcode !== undefined && explicitAdcode.trim().length > 0) return String(explicitAdcode);
  const derived = readGeoPropertiesAdcode(geo);
  if (derived === null) {
    throw new CbvError(
      'CBV-202',
      'GeoJsonSource.fromGeoJson needs an adcode: pass options.adcode or provide properties.adcode.',
    );
  }
  return derived;
}

export class GeoJsonSource implements BoundarySource {
  readonly id = 'geojson' as const;
  readonly gcj02: boolean;

  private readonly _entries: ReadonlyMap<string, unknown>;
  private readonly _nodes: readonly BoundaryNode[] | undefined;

  constructor(options: GeoJsonSourceOptions) {
    this.gcj02 = options.gcj02 === true;
    this._entries = new Map(Object.entries(options.entries ?? {}));
    this._nodes = options.nodes;
  }

  /**
   * 单份 GeoJSON 的便捷构造：adcode 取 options.adcode，缺省取 properties.adcode；
   * 两者都没有时以 CBV-202 拒绝（不编造区划码，也不用占位键冒充真实区划）。
   */
  static fromGeoJson(
    geo: unknown,
    options: { adcode?: string } & BoundarySourceOptions = {},
  ): GeoJsonSource {
    return new GeoJsonSource({
      entries: { [resolveEntryAdcode(geo, options.adcode)]: geo },
      gcj02: options.gcj02,
      timeoutMs: options.timeoutMs,
      // fetchImpl 是 HTTP 取数注入点，GeoJSON 已在内存中提供，此字段对本实现无作用（按契约保留）
      fetchImpl: options.fetchImpl,
    });
  }

  /**
   * 取该 adcode 的规范化边界（E02-REQ-07：与 DataV 同一形状）。
   * @throws CbvError CBV-202（adcode 非 6 位或未登记）/ CBV-420（形状非法）/ CBV-302（坐标转换失败）
   */
  async load(adcode: string, options: LoadOptions = {}): Promise<NormalizedBoundary> {
    const adcodeKey = String(adcode);
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();
    if (!ADCODE_PATTERN.test(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': adcode must match ^\\d{6}$.`,
      );
    }
    if (!this._entries.has(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': GeoJsonSource has no entry registered for this adcode ` +
          `(registered: ${[...this._entries.keys()].join(', ') || 'none'}).`,
      );
    }
    // 形状校验 → 逐点复制 →（可选）坐标转换 → 环序归一：与 DataV 实现同一转换器
    return convertGeoJson(this._entries.get(adcodeKey), {
      adcode: adcodeKey,
      gcj02: this.gcj02,
    });
  }

  /**
   * 取该区划的下级节点（E02-REQ-07）：节点表按 `parentAdcode` 过滤，保持登记顺序。
   * 未登记节点表时以 CBV-203 拒绝（不是「没有下级」，也不返回假空列表）。
   */
  async loadNodes(parentAdcode: string, options: LoadOptions = {}): Promise<BoundaryNode[]> {
    const parentKey = String(parentAdcode);
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();
    if (this._nodes === undefined) {
      throw new CbvError(
        'CBV-203',
        `GeoJsonSource does not support district nodes: no nodes table was registered, ` +
          `so loadNodes('${parentKey}') is unavailable.`,
      );
    }
    // 已登记节点表也不接受非契约 adcode：与 DataV 实现同口径（CBV-202，不伪装成「无下级」）
    if (!ADCODE_PATTERN.test(parentKey)) {
      throw new CbvError(
        'CBV-202',
        `No district nodes for adcode '${parentKey}': adcode must match ^\\d{6}$.`,
      );
    }
    // 浅拷贝返回：节点表归实例所有，调用方改动返回值不得污染源表
    return this._nodes
      .filter((node) => node.parentAdcode === parentKey)
      .map((node) => ({ ...node }));
  }
}
