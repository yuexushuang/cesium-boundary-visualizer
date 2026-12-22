/**
 * source 层会话内缓存 + 在途去重（E02-REQ-03；AD-17）。
 *
 * 每个 DataVSource 实例持有自己的 SourceCache：
 * - payload：原始 GeoJSON 对象（_full 载荷同时服务节点派生），默认 64 条、插入序淘汰、无 TTL；
 * - boundary：已校验 / 已归一 / 已转换的 NormalizedBoundary，默认 64 条；
 * - inflight：在途 Promise（不计入容量），成功 / 失败即移除，允许下次重试；
 * - **失败不入缓存**；`loadNodes` 结果不单独缓存（由已缓存载荷即时派生）；
 * - 实例之间不共享缓存，避免不同 baseUrl / fetchImpl 的数据互相污染。
 */
import type { NormalizedBoundary } from '../config';

/** 缓存容量（contract.yaml §4 cache.keys.maxEntries） */
const CACHE_MAX_ENTRIES = 64;

/** 写入并做插入序淘汰（Map 的键序即插入序；只淘汰最旧的一条） */
function insertWithEviction<T>(cache: Map<string, T>, key: string, value: T): void {
  cache.set(key, value);
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done === true) return;
    cache.delete(oldest.value);
  }
}

/** boundary 缓存键：不同坐标基准不互串（AD-17 frame / AD-18） */
function boundaryKey(adcode: string, gcj02: boolean): string {
  return `${adcode}:${gcj02 ? 'gcj02' : 'wgs84'}`;
}

export class SourceCache {
  private readonly _payloads = new Map<string, unknown>();
  private readonly _boundaries = new Map<string, NormalizedBoundary>();
  private readonly _inflight = new Map<string, Promise<unknown>>();

  /** 原始载荷缓存读取（undefined = 未命中；payload 自身可为 null） */
  getPayload(url: string): unknown {
    return this._payloads.get(url);
  }

  /** 原始载荷缓存写入（仅成功响应；失败不入缓存） */
  putPayload(url: string, payload: unknown): void {
    insertWithEviction(this._payloads, url, payload);
  }

  /** 已转换边界缓存读取（未命中返回 undefined） */
  getBoundary(adcode: string, gcj02: boolean): NormalizedBoundary | undefined {
    return this._boundaries.get(boundaryKey(adcode, gcj02));
  }

  /** 已转换边界缓存写入（仅成功转换后；失败不入缓存） */
  putBoundary(adcode: string, gcj02: boolean, boundary: NormalizedBoundary): void {
    insertWithEviction(this._boundaries, boundaryKey(adcode, gcj02), boundary);
  }

  /**
   * 同一 URL 的在途请求去重：首个调用方发起，后续调用方复用同一 Promise；
   * 成功 / 失败都立即从在途表移除（失败后下次调用重新请求）。
   */
  inflightDedupe<T>(url: string, loader: () => Promise<T>): Promise<T> {
    const existing = this._inflight.get(url);
    if (existing !== undefined) return existing as Promise<T>;

    const created = loader();
    let tracked: Promise<T>;
    tracked = created.then(
      (value) => {
        if (this._inflight.get(url) === tracked) this._inflight.delete(url);
        return value;
      },
      (error: unknown) => {
        if (this._inflight.get(url) === tracked) this._inflight.delete(url);
        throw error;
      },
    );
    this._inflight.set(url, tracked);
    return tracked;
  }
}
