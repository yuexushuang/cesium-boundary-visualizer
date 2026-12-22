/**
 * 边界数据唯一入口契约（E02-REQ-01；AD-5 / AD-14 / AD-16 / AD-18）。
 *
 * 字段级正本：_bmad-output/.../epic-data-source/arch-epic-data-source/contract.yaml §1–2。
 * 本文件只放接口与公共类型 + 国家根常量，不含任何实现；实现见 datav-source.ts（2.1）。
 * 转换器（convert.ts）与 GCJ-02 反算（gcj02.ts，2.3）不进公开导出面（AD-14：防第二数据入口）。
 */
import type { NormalizedBoundary } from '../config';

/** 区划级别：DataV properties.level 的实测取值 + 国家根 */
export type BoundaryLevel = 'country' | 'province' | 'city' | 'district';

/** 区划节点（E02-REQ-05：adcode、名称、级别、父子关系） */
export interface BoundaryNode {
  /** 6 位数字串；国家根为 '100000'。永远字符串，禁止经 Number() 归一 */
  adcode: string;
  name: string;
  level: BoundaryLevel;
  /** 父区划 adcode（子节点实测恒有值；国家根不进任何列表） */
  parentAdcode: string;
  /** 下级区划数；0 = 叶节点（DataV properties.childrenNum） */
  childrenNum: number;
}

/** 单次调用选项：取消语义见 AD-16（取消不是故障，不映射 CBV 码） */
export interface LoadOptions {
  signal?: AbortSignal;
}

/** 数据源公共选项（构造期定型，会话内不可变） */
export interface BoundarySourceOptions {
  /** 源坐标是否为 GCJ-02；true 时交付前转换为 WGS-84。默认 false（AD-7 / AD-18） */
  gcj02?: boolean;
  /** 单次 HTTP 超时（毫秒），默认 10000；0 = 不限 */
  timeoutMs?: number;
  /** 注入 fetch（宿主代理 / 验收替身），默认全局 fetch */
  fetchImpl?: typeof fetch;
}

/** 边界数据唯一入口（E02-REQ-01；AD-14） */
export interface BoundarySource {
  readonly id: string;
  readonly gcj02: boolean;
  /** 取该 adcode 的规范化边界；失败 throws CbvError（CBV-201/202/301/302/420） */
  load(adcode: string, options?: LoadOptions): Promise<NormalizedBoundary>;
  /** 取该 adcode 的全部下级区划节点；失败 throws CbvError（CBV-201/202/203/301） */
  loadNodes(parentAdcode: string, options?: LoadOptions): Promise<BoundaryNode[]>;
}

