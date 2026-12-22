/**
 * DataV 行政区划数据源（默认实现；AD-14 / AD-15 / AD-17 / AD-18）。
 *
 * 取数顺序（contract.yaml §3 loadOrder；对 E02-REQ-04 字面方向的实测修正）：
 * 1. `{adcode}.json` —— 高精度自身边界，主路径；
 * 2. 单文件 404 / 非 2xx / 超时 / 不可解析 → 降级 `{adcode}_full.json`，只取 `properties.adcode === adcode`
 *    的自身 feature（_full 内的子 feature 是低精度几何，不得作交付几何）；
 * 3. 两次都不可用 → CBV-202，消息含两个 URL 与各自原因。
 *
 * `loadNodes(parentAdcode)` 只请求 `{parentAdcode}_full.json`：200 → 映射为 `BoundaryNode[]`
 * （过滤非区划 feature），404 → 探一次 `{parentAdcode}.json` 以区分「叶节点」（200 → `[]`）
 * 与「区划不存在」（404 → CBV-202）。节点不单独缓存，由已缓存的 `_full` 载荷即时派生（AD-17）。
 */
import { CbvError, type NormalizedBoundary } from '../config';
import { SourceCache } from './cache';
import {
  type BoundaryLevel,
  type BoundaryNode,
  type BoundarySource,
  type BoundarySourceOptions,
  type LoadOptions,
} from './boundary-source';
import { convertGeoJson } from './convert';

/** DataV 端点前缀（contract.yaml §3 datav.baseUrl；宿主可指向自建代理 / 缓存） */
const DATAV_DEFAULT_BASE_URL = 'https://geo.datav.aliyun.com/areas_v3/bound/';
/** 单次 HTTP 超时默认值（毫秒） */
const DATAV_DEFAULT_TIMEOUT_MS = 10000;
/** 区划 adcode 契约格式（contract.yaml §1 adcode.format；也是节点过滤的判据） */
const ADCODE_PATTERN = /^\d{6}$/;
/** BoundaryLevel 联合的实测取值（用于 properties.level 的合法值判定） */
const BOUNDARY_LEVELS: readonly BoundaryLevel[] = ['country', 'province', 'city', 'district'];
/** DataV 全国根 adcode（用于节点级别判定，不可与区划硬编码混用） */
const COUNTRY_ADCODE = '100000';

export interface DataVSourceOptions extends BoundarySourceOptions {
  /** 端点前缀，默认 'https://geo.datav.aliyun.com/areas_v3/bound/'；宿主可指向自建代理 / 缓存 */
  baseUrl?: string;
}

/** 请求失败的分类（只用于拼 CBV-202 消息与后续码位映射，不外泄） */
type PayloadFailureKind = 'not-found' | 'timeout' | 'network' | 'http' | 'parse';

/** 传输 / 解析失败的内部错误（不映射 CBV 码，由调用方按语境决定 202 / 201 / 301） */
class PayloadFetchError extends Error {
  readonly kind: PayloadFailureKind;

  constructor(kind: PayloadFailureKind, message: string) {
    super(message);
    this.name = 'PayloadFetchError';
    this.kind = kind;
  }
}

type FetchOutcome =
  | { ok: true; url: string; payload: unknown }
  | { ok: false; url: string; kind: PayloadFailureKind; reason: string };

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

/** 取消只解除该调用方的等待：返回的 DOMException 不映射 CBV 码（AD-16） */
function createAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

/**
 * 把共享在途 Promise 与调用方 signal 赛跑：signal 触发只让本调用方以 AbortError 拒绝，
 * 共享请求继续完成并写入缓存（其他调用方不受影响）。
 */
function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/**
 * 在 `_full` 载荷里找该 adcode 的自身 feature（降级路径的唯一交付来源）。
 * `_full` 实测不含自身 feature，故找不到时按「_full 不可用」处理（CBV-202）。
 */
function findSelfFeature(payload: unknown, adcode: string): JsonRecord | null {
  if (!isRecord(payload)) return null;
  if (payload.type === 'Feature') {
    const properties = payload.properties;
    if (isRecord(properties) && properties.adcode !== undefined && String(properties.adcode) === adcode) {
      return payload;
    }
    return null;
  }
  if (payload.type === 'FeatureCollection' && Array.isArray(payload.features)) {
    for (const feature of payload.features) {
      if (!isRecord(feature)) continue;
      const properties = feature.properties;
      if (isRecord(properties) && properties.adcode !== undefined && String(properties.adcode) === adcode) {
        return feature;
      }
    }
  }
  return null;
}

/**
 * 两侧都不可用时的码位选择（contract §8：CBV-201 传输失败 / CBV-301 解析失败 / CBV-202 无数据）：
 * 两侧皆 404 → CBV-202；任一侧为 timeout/network/http → CBV-201；任一侧为 parse → CBV-301。
 * 传输类失败优先于解析类失败（同一次调用里先断的是链路，报链路更有助于用户「重试」）。
 */
function unavailableCode(kinds: readonly PayloadFailureKind[]): 'CBV-201' | 'CBV-202' | 'CBV-301' {
  const transportKinds: readonly PayloadFailureKind[] = ['timeout', 'network', 'http'];
  if (kinds.every((kind) => kind === 'not-found')) return 'CBV-202';
  if (kinds.some((kind) => transportKinds.includes(kind))) return 'CBV-201';
  return 'CBV-301';
}

// ---------------------------------------------------------------------------
// 节点映射（contract.yaml §2 types.BoundaryNode / §5 mapping 的节点部分）
// 两条路径（_full 200 直取、_full 404 后探单文件）共用同一口径，故收敛为纯函数。
// ---------------------------------------------------------------------------

/** adcode 尾码推导级别（properties.level 越界或缺省时的兜底；contract.yaml §2 fallback） */
function deriveLevelFromAdcode(adcode: string): BoundaryLevel {
  if (adcode === COUNTRY_ADCODE) return 'country';
  if (adcode.endsWith('0000')) return 'province';
  if (adcode.endsWith('00')) return 'city';
  return 'district';
}

/** 节点级别：properties.level 合法则用，否则按 adcode 尾码推导 */
function readNodeLevel(properties: JsonRecord | null, adcode: string): BoundaryLevel {
  const level = properties?.level;
  if (typeof level === 'string' && (BOUNDARY_LEVELS as readonly string[]).includes(level)) {
    return level as BoundaryLevel;
  }
  return deriveLevelFromAdcode(adcode);
}

/** 节点名称：properties.name 缺失（或空白）时以 adcode 兜底，不编造 */
function readNodeName(properties: JsonRecord | null, adcode: string): string {
  const name = properties?.name;
  if (typeof name === 'string' && name.trim().length > 0) return name;
  return adcode;
}

/** 父区划：properties.parent.adcode 缺失时用调用参数（节点必填字段，不落 undefined） */
function readNodeParentAdcode(properties: JsonRecord | null, fallback: string): string {
  const parent = properties?.parent;
  if (isRecord(parent)) {
    const raw = parent.adcode;
    if (raw !== undefined && raw !== null && String(raw).length > 0) return String(raw);
  }
  return fallback;
}

/** 下级数：缺失或非有限数 → 0（0 即叶节点；负数按 0 收口，遵守 min: 0） */
function readNodeChildrenNum(properties: JsonRecord | null): number {
  const raw = properties?.childrenNum;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}


export class DataVSource implements BoundarySource {
  readonly id = 'datav' as const;
  readonly gcj02: boolean;

  private readonly _baseUrl: string;
  private readonly _timeoutMs: number;
  private readonly _fetchImpl: typeof fetch;
  private readonly _cache = new SourceCache();

  constructor(options: DataVSourceOptions = {}) {
    this.gcj02 = options.gcj02 === true;
    const baseUrl = typeof options.baseUrl === 'string' && options.baseUrl.length > 0
      ? options.baseUrl
      : DATAV_DEFAULT_BASE_URL;
    this._baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const timeout = options.timeoutMs ?? DATAV_DEFAULT_TIMEOUT_MS;
    // 0（或非法值）显式表示不限时
    this._timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : 0;
    this._fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  /**
   * 取该 adcode 的规范化边界（E02-REQ-02；gcj02=true 时 E02-REQ-11）。
   * @throws CbvError CBV-202（非法 adcode / 单文件与 _full 兜底均无数据）/ CBV-201（传输失败）/
   *   CBV-301（解析失败）/ CBV-420（形状非法）/ CBV-302（gcj02 转换域外或不收敛）
   */
  async load(adcode: string, options: LoadOptions = {}): Promise<NormalizedBoundary> {
    const adcodeKey = String(adcode);
    // 契约格式 ^\d{6}$：非法入参不得拼进 URL，也不发任何请求（含 '../../x' 这类路径注入形态）
    if (!ADCODE_PATTERN.test(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': adcode must match ^\\d{6}$.`,
      );
    }
    // 已取消的调用不再发起请求（只拒绝本调用方，不入缓存）
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();

    const cached = this._cache.getBoundary(adcodeKey, this.gcj02);
    if (cached !== undefined) return cached;

    const selfUrl = this._endpoint(adcodeKey);
    const fullUrl = this._endpoint(`${adcodeKey}_full`);

    // ---- 1. 单文件优先（高精度几何；单次加载单请求）----
    const self = await this._fetchPayload(selfUrl, options.signal);
    if (self.ok) {
      // 形状问题（CBV-420）是数据本身的结论，不再用 _full 掩盖
      return this._remember(adcodeKey, this._convert(self.payload, adcodeKey));
    }

    // ---- 2. 降级 _full：只取自身 feature（子 feature 为低精度几何，不作交付）----
    const full = await this._fetchPayload(fullUrl, options.signal);
    if (!full.ok) {
      throw new CbvError(
        unavailableCode([self.kind, full.kind]),
        `No boundary data for adcode '${adcodeKey}': ${selfUrl} is unavailable (${self.reason}); ` +
          `${fullUrl} is unavailable (${full.reason}).`,
      );
    }
    const selfFeature = findSelfFeature(full.payload, adcodeKey);
    if (selfFeature === null) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': ${selfUrl} is unavailable (${self.reason}); ` +
          `${fullUrl} is reachable but contains no feature for adcode '${adcodeKey}'.`,
      );
    }
    return this._remember(adcodeKey, this._convert(selfFeature, adcodeKey));
  }

  /**
   * 取该区划的全部下级节点（E02-REQ-05；AD-15 节点分支）。
   *
   * 判别顺序（合同 §3 loadNodesOrder，404 不是故障但也不能把无效 adcode 说成「无下级」）：
   * 1. `{parentAdcode}_full.json` 200 → 映射节点（过滤非区划 feature 与自身 feature）；
   * 2. 该请求 404 → 探 `{parentAdcode}.json`：200 判为叶节点返回 `[]`，404 判为不存在抛 CBV-202；
   * 3. 传输失败 → CBV-201、解析失败 → CBV-301。
   *
   * 节点不单独缓存：由已缓存的 `_full` 载荷按调用即时派生，同一父节点二次展开零网络（AD-17）。
   * 节点不含坐标，故 `gcj02` 开关与本方法无关。
   *
   * @throws CbvError CBV-202（adcode 不存在 / 入参非 6 位） / CBV-201（传输失败） / CBV-301（解析失败）
   */
  async loadNodes(parentAdcode: string, options: LoadOptions = {}): Promise<BoundaryNode[]> {
    const adcodeKey = String(parentAdcode);
    // 契约格式 ^\d{6}$：非法入参不得拼进 URL（含 '../../x' 这类路径注入形态），也不发任何请求
    if (!ADCODE_PATTERN.test(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No district nodes for adcode '${adcodeKey}': adcode must match ^\\d{6}$.`,
      );
    }
    // 已取消的调用不再发起请求（取消不是故障：只拒绝本调用方，不映射 CBV 码）
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();

    // ---- 1. 下级列表只来自 _full（含全部子 feature；不含自身）----
    const childrenUrl = this._endpoint(`${adcodeKey}_full`);
    const children = await this._fetchPayload(childrenUrl, options.signal);
    if (children.ok) return this._deriveNodes(children.payload, adcodeKey, childrenUrl);
    // 非 404 的 _full 失败是链路/解析问题，直接按族抛码（不降级探单文件：单文件不含下级列表）
    if (children.kind !== 'not-found') {
      throw new CbvError(
        unavailableCode([children.kind]),
        `Cannot load district nodes for adcode '${adcodeKey}': ${childrenUrl} is unavailable (${children.reason}).`,
      );
    }

    // ---- 2. _full 404：探单文件区分「叶节点」与「区划不存在」（AD-15；不伪装成空列表）----
    const selfUrl = this._endpoint(adcodeKey);
    const self = await this._fetchPayload(selfUrl, options.signal);
    if (self.ok) return [];
    throw new CbvError(
      unavailableCode([children.kind, self.kind]),
      `No district nodes for adcode '${adcodeKey}': ${childrenUrl} is unavailable (${children.reason}); ` +
        `${selfUrl} is unavailable (${self.reason}).`,
    );
  }

  /**
   * `_full` 载荷 → 节点列表：保持源顺序，不排序、不去重；
   * 剔除 adcode 非 6 位（如 `100000_JD` 九段线附图）与自身 feature。
   */
  private _deriveNodes(payload: unknown, parentAdcode: string, url: string): BoundaryNode[] {
    if (!isRecord(payload) || payload.type !== 'FeatureCollection' || !Array.isArray(payload.features)) {
      // 根不是 FeatureCollection 属解析失败族（CBV-301）：不静默返回空列表掩盖坏响应
      throw new CbvError(
        'CBV-301',
        `Cannot parse district nodes for adcode '${parentAdcode}': ${url} is not a GeoJSON FeatureCollection.`,
      );
    }
    const nodes: BoundaryNode[] = [];
    for (const feature of payload.features) {
      if (!isRecord(feature)) continue;
      const properties = isRecord(feature.properties) ? feature.properties : null;
      const rawAdcode = properties?.adcode;
      const adcode = rawAdcode === undefined || rawAdcode === null ? '' : String(rawAdcode);
      if (!ADCODE_PATTERN.test(adcode)) continue;
      if (adcode === parentAdcode) continue;
      nodes.push({
        adcode,
        name: readNodeName(properties, adcode),
        level: readNodeLevel(properties, adcode),
        parentAdcode: readNodeParentAdcode(properties, parentAdcode),
        childrenNum: readNodeChildrenNum(properties),
      });
    }
    return nodes;
  }

  /** URL 模板：{baseUrl}{name}.json（唯一 URL 拼接点，无区域分支 → REQ-06） */
  private _endpoint(name: string): string {
    return `${this._baseUrl}${name}.json`;
  }

  /** 成功转换后写 boundary 缓存并返回（失败路径不写，失败不入缓存） */
  private _remember(adcode: string, boundary: NormalizedBoundary): NormalizedBoundary {
    this._cache.putBoundary(adcode, this.gcj02, boundary);
    return boundary;
  }

  /** 唯一转换器入口：形状全量校验 + 可选坐标转换 + 环序归一 */
  private _convert(input: unknown, adcode: string): NormalizedBoundary {
    return convertGeoJson(input, {
      adcode,
      gcj02: this.gcj02,
    });
  }

  /**
   * 取原始载荷：payload 缓存 → 在途去重 → 网络（超时 → 404 → 非 2xx → 解析）。
   * 失败以 FetchOutcome 返回（不在此抛 CBV 码），由调用方按失败种类决定降级或 CBV-201/202/301。
   */
  private async _fetchPayload(url: string, signal?: AbortSignal): Promise<FetchOutcome> {
    const cached = this._cache.getPayload(url);
    if (cached !== undefined) return { ok: true, url, payload: cached };

    const request = this._cache.inflightDedupe(url, () => this._loadFromNetwork(url));

    try {
      const payload = await raceWithAbort(request, signal);
      return { ok: true, url, payload };
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (error instanceof PayloadFetchError) {
        return { ok: false, url, kind: error.kind, reason: error.message };
      }
      throw error;
    }
  }

  /** 网络取数 + 载荷缓存写入（仅成功；失败不入缓存） */
  private async _loadFromNetwork(url: string): Promise<unknown> {
    const payload = await this._requestJson(url);
    this._cache.putPayload(url, payload);
    return payload;
  }

  /** 单次 HTTP：timeoutMs / 404 / 非 2xx / JSON 解析失败 分别归因 */
  private async _requestJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timeoutMs = this._timeoutMs;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = timeoutMs > 0
      ? new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new PayloadFetchError('timeout', `request timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        })
      : null;

    try {
      const request = this._fetchImpl(url, { signal: controller.signal });
      // 超时赛跑的落败请求仍可能稍后拒绝，先挂空处理避免 unhandled rejection
      request.catch(() => undefined);
      const response = timeoutPromise === null ? await request : await Promise.race([request, timeoutPromise]);

      if (response.status === 404) throw new PayloadFetchError('not-found', 'HTTP 404');
      if (!response.ok) throw new PayloadFetchError('http', `HTTP ${response.status}`);

      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw this._transportFailure(error, controller);
      }
      if (controller.signal.aborted) {
        throw new PayloadFetchError('timeout', `request timed out after ${timeoutMs}ms`);
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new PayloadFetchError('parse', 'response body is not valid JSON');
      }
    } catch (error) {
      if (error instanceof PayloadFetchError) throw error;
      throw this._transportFailure(error, controller);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  /** fetch 拒绝的分类：超时（controller 已 abort）优先，其余归网络错误 */
  private _transportFailure(error: unknown, controller: AbortController): PayloadFetchError {
    if (controller.signal.aborted) {
      return new PayloadFetchError('timeout', `request timed out after ${this._timeoutMs}ms`);
    }
    if (isAbortError(error)) {
      return new PayloadFetchError('network', 'request was aborted by the transport');
    }
    return new PayloadFetchError('network', `network error: ${errorMessage(error)}`);
  }
}
