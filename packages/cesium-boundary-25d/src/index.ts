/**
 * cesium-boundary-25d 公开导出面。
 *
 * 渲染操作仅 BoundaryRenderer 的 create / destroy / updateParams 三操作（REQ-05）；
 * 其余导出为 config 表面（AD-8 单一来源）、边界契约类型（REQ-16）与
 * source 数据入口（E02-REQ-01；AD-14 唯一入口面）。
 * geometry 为内部纯函数管线，source 的转换器 / GCJ-02 反算为内部实现，均不经此入口导出。
 */
export { BoundaryRenderer } from './render/boundary-renderer';
export type { BoundaryLayerId } from './render/boundary-renderer';
export { CbvError } from './config/cbv-error';
export { DEFAULT_EFFECT_CONFIG } from './config';
export type { EffectConfig, EffectConfigPatch } from './config';
export { validateEffectConfig } from './config';
export type { BoundaryRing, NormalizedBoundary, NormalizedBoundaryPolygon } from './config';
export * from './source';
