/**
 * cesium-boundary-25d 契约类型独立消费样例（E01-REQ-16/19 验收载体）。
 *
 * 不建运行时页面：本样例只做 TS 严格模式编译验收——契约类型（config schema 单一来源，
 * AD-8）与公开 API（contract.yaml moduleSurface）的全部引用须通过 `tsc --noEmit`。
 * 依赖写法仿 minimal-integration：`cesium-boundary-25d: workspace:*` 链接库构建产物（dist 类型）。
 */
import type * as Cesium from 'cesium';
import {
  BoundaryRenderer,
  CbvError,
  DEFAULT_EFFECT_CONFIG,
  validateEffectConfig,
  type BoundaryRing,
  type EffectConfig,
  type EffectConfigPatch,
  type NormalizedBoundary,
  type NormalizedBoundaryPolygon,
} from 'cesium-boundary-25d';

// ---- REQ-16：规范化边界契约（手写最小边界；环序 RFC 7946：外环 CCW、洞 CW）----
const exterior: BoundaryRing = { positions: [[116.0, 39.9], [116.6, 39.9], [116.6, 40.4], [116.0, 40.4]] };
const hole: BoundaryRing = { positions: [[116.2, 40.0], [116.3, 40.15], [116.4, 40.0]] };
const polygon: NormalizedBoundaryPolygon = { exterior, holes: [hole] };
const boundary: NormalizedBoundary = { adcode: '110000', name: '示例市', polygons: [polygon] };

// ---- REQ-12：配置类型 / 补丁类型（数值字段范围由运行时校验约束）----
const config: EffectConfig = { ...DEFAULT_EFFECT_CONFIG };
const patch: EffectConfigPatch = {
  topColor: '#5CA9F2FF',
  sweepColor: '#DBFAFFE6',
  sweepSpeedMultiplier: 1,
  sweepPlaying: false,
};
// 扫光速度为数值输入（0.1–20×），3× 为合法值（范围由运行时校验约束）；
// 区域内部扫光新增边线宽度设置（innerSweepLineWidth，0.25–5×）
const fastSpeedPatch: EffectConfigPatch = { sweepSpeedMultiplier: 3 };
const innerLineWidthPatch: EffectConfigPatch = { innerSweepLineWidth: 1.5 };

// ---- REQ-15：校验入口（失败 throws CbvError：英文 message + CBV-xxx）----
function loadConfigOrThrow(raw: unknown): EffectConfig {
  return validateEffectConfig(raw);
}
function describeCbv(err: unknown): string {
  return err instanceof CbvError ? `${err.code}: ${err.message}` : 'not a CbvError';
}

// ---- REQ-05：渲染器公开三操作（AD-4；扫光播放/暂停经 updateParams 提交，AD-12）----
declare const scene: Cesium.Scene;
const renderer = new BoundaryRenderer(scene);
renderer.create(boundary, patch);
renderer.updateParams({ sweepEnabled: true, sweepPlaying: true, sweepSpeedMultiplier: 2 });
renderer.destroy();

// 汇总导出：严格模式 noUnusedLocals 下全部声明均被消费
export const consumerSummary = {
  boundaryName: boundary.name,
  defaultTopColor: config.topColor,
  patchFields: Object.keys(patch),
  load: loadConfigOrThrow,
  describeCbv,
};

// 合法的新增设置项样例
export const acceptedPatchExamples: unknown[] = [fastSpeedPatch, innerLineWidthPatch];
