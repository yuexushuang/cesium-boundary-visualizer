/**
 * 效果预设（DESIGN.md「效果色板」+ Do's：预设一键整套应用色 + 几何）。
 *
 * 每套都是完整 EffectConfig（由 DEFAULT_EFFECT_CONFIG 补齐），颜色统一 8 位 #RRGGBBAA，
 * 6 位主体 + FF alpha 显式写出，避免「透明度随上次预设漂移」。
 * 预设本身只是配置值：真正的渲染仍由 WorkbenchStore 提交给 BoundaryRenderer（AD-4/AD-8）。
 */
import { DEFAULT_EFFECT_CONFIG, type EffectConfig } from 'cesium-boundary-25d';

export type PresetId = 'gov' | 'cyber' | 'mono';

export interface EffectPreset {
  id: PresetId;
  name: string;
  /** 预设选择器右侧的渐变小圆点（三色提示） */
  dot: string;
  config: EffectConfig;
}

/** 以默认配置为底，覆盖预设字段（保证结构完整、字段名只来自 schema） */
function withDefaults(patch: Partial<EffectConfig>): EffectConfig {
  return { ...DEFAULT_EFFECT_CONFIG, ...patch };
}

export const PRESETS: readonly EffectPreset[] = [
  {
    id: 'gov',
    name: '政务蓝',
    dot: 'linear-gradient(135deg, #5CA9F2, #2E6BD8, #123C8C)',
    config: withDefaults({
      topColor: '#5CA9F2FF',
      wallColor: '#2E6BD8FF',
      bottomColor: '#123C8CFF',
      topOutlineColor: '#DBFAFFE6',
      sweepColor: '#DBFAFFE6',
      bufferMeters: 2000,
      // 2026-12-15 用户改版：默认预设贴地显示（抬升高度默认 0）
      liftHeightMeters: 0,
      wallThicknessDegrees: 0.03,
      southOffsetDegrees: 0.06,
      topOutlineWidthPixels: 2,
      clipOcclusion: true,
      showInnerMask: false,
      enableImageryClip: true,
      sweepEnabled: true,
      sweepSpeedMultiplier: 1,
      sweepPlaying: true,
    }),
  },
  {
    id: 'cyber',
    name: '赛博流光',
    dot: 'linear-gradient(135deg, #6FF7FF, #8B5CF6, #312E81)',
    config: withDefaults({
      topColor: '#6FF7FFFF',
      wallColor: '#8B5CF6FF',
      bottomColor: '#312E81FF',
      topOutlineColor: '#A5F3FCFF',
      sweepColor: '#22D3EEFF',
      bufferMeters: 2600,
      // 2026-12-15 用户改版：所有预设的抬升高度默认 0（贴地显示）
      liftHeightMeters: 0,
      wallThicknessDegrees: 0.045,
      southOffsetDegrees: 0.08,
      topOutlineWidthPixels: 3,
      clipOcclusion: true,
      showInnerMask: true,
      enableImageryClip: true,
      sweepEnabled: true,
      sweepSpeedMultiplier: 2,
      sweepPlaying: true,
    }),
  },
  {
    id: 'mono',
    name: '极简白模',
    dot: 'linear-gradient(135deg, #FFFFFF, #CBD5E1, #64748B)',
    config: withDefaults({
      topColor: '#FFFFFFFF',
      wallColor: '#CBD5E1FF',
      bottomColor: '#64748BFF',
      topOutlineColor: '#FFFFFFE6',
      sweepColor: '#E2E8F0FF',
      bufferMeters: 1600,
      liftHeightMeters: 0,
      wallThicknessDegrees: 0.025,
      southOffsetDegrees: 0.05,
      topOutlineWidthPixels: 1.5,
      clipOcclusion: true,
      showInnerMask: false,
      enableImageryClip: true,
      sweepEnabled: false,
      sweepSpeedMultiplier: 1,
      sweepPlaying: true,
    }),
  },
] as const;

/** 按 id 取预设（id 由 UI 从 PRESETS 生成，正常不会缺失） */
export function getPreset(id: PresetId): EffectPreset {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[0];
}

/** 预设 → 提交给 updateParams 的补丁：整体替换 */
export function presetPatch(preset: EffectPreset): Partial<EffectConfig> {
  return { ...preset.config };
}
