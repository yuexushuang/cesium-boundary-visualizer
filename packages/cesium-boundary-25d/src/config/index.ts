/**
 * config 模块汇出（AD-8 单一来源）。
 * E03 工作台编辑、E04 导出/加载、E05 附图扩展全部经此消费，不另立副本。
 */
export { CbvError } from './cbv-error';
export {
  DEFAULT_EFFECT_CONFIG,
  EFFECT_FIELD_REBUILD,
} from './registry';
export type { EffectConfig, EffectConfigPatch, RebuildTier } from './registry';
export { validateEffectConfig } from './validate-effect-config';
export type { BoundaryRing, NormalizedBoundary, NormalizedBoundaryPolygon } from './normalized-boundary';
