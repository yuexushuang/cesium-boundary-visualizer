import type { EffectConfig } from 'cesium-boundary-25d';

export interface EffectParamMetadata {
  label: string;
  unit?: 'm' | '°' | 'px' | '×';
  min?: number;
  max?: number;
  step?: number;
  enum?: number[];
}

/** 工作台控件元数据（标签 / 单位 / 范围 / 步长；默认值来自库的 DEFAULT_EFFECT_CONFIG） */
export const EFFECT_PARAM_METADATA: Readonly<Record<keyof EffectConfig, EffectParamMetadata>> = {
  bufferMeters: { label: '缓冲宽度', unit: 'm', min: 0, max: 10000, step: 100 },
  liftHeightMeters: { label: '抬升高度', unit: 'm', min: 0, max: 20000, step: 200 },
  wallThicknessDegrees: { label: '墙体厚度', unit: '°', min: 0, max: 0.15, step: 0.005 },
  southOffsetDegrees: { label: '南向偏移', unit: '°', min: 0, max: 0.25, step: 0.005 },
  topColor: { label: '缓冲颜色' },
  topOutlineColor: { label: '内边线颜色' },
  topOutlineWidthPixels: { label: '内边线宽度', unit: 'px', min: 0, max: 10, step: 0.5 },
  wallColor: { label: '墙体颜色' },
  bottomColor: { label: '底面颜色' },
  bottomOutlineColor: { label: '外边线颜色' },
  bottomOutlineWidthPixels: { label: '外边线宽度', unit: 'px', min: 0, max: 10, step: 0.1 },
  enableImageryClip: { label: '影像裁剪' },
  clipOcclusion: { label: '遮挡裁剪' },
  showInnerMask: { label: '内部遮罩' },
  innerMaskColor: { label: '内部遮罩颜色' },
  showOuterMask: { label: '外部遮罩' },
  outerMaskColor: { label: '外部遮罩颜色' },
  sweepEnabled: { label: '边界扫光' },
  sweepColor: { label: '边界扫光颜色' },
  sweepSpeedMultiplier: { label: '边界扫光速度', unit: '×', min: 0.1, max: 20, step: 0.1 },
  sweepPlaying: { label: '边界扫光播放态' },
  innerSweepEnabled: { label: '区域内部扫光' },
  innerSweepColor: { label: '内部扫光颜色' },
  innerSweepLineWidth: { label: '内部扫光边线宽度', unit: '×', min: 0.25, max: 5, step: 0.25 },
  innerSweepSpeedMultiplier: { label: '内部扫光速度', unit: '×', min: 0.1, max: 20, step: 0.1 },
  innerSweepPlaying: { label: '内部扫光播放态' },
};
