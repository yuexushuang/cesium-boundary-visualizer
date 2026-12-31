/**
 * 效果配置字段注册表正本（AD-8 单一来源）。
 *
 * 本模块是唯一实现正本：
 * - TS 类型 EffectConfig 由注册表经映射类型派生（互锁，注册表与类型不可能漂移）；
 * - 默认值 DEFAULT_EFFECT_CONFIG 与运行时校验 validate-effect-config.ts
 *   由同一份注册表驱动生成（AD-13：零新增校验依赖）。
 *
 * 全部 26 个效果字段均为行为字段：影像挂接（enableImageryClip）自故事 1.3、边界扫光
 * （sweep*：材质 fabric uniform + preUpdate 相位推进）自故事 1.4 起由渲染器真实消费；
 * 区域内部扫光（innerSweep*）在边界内部面叠加同类扫光材质；
 * 内部遮罩颜色（innerMaskColor）控制内部遮罩面的颜色与透明度；
 * 外部遮罩（showOuterMask / outerMaskColor）在顶部 / 伪墙体 / 底部几何并集的外轮廓之外叠加遮罩；
 * 扫光速度为用户可输入的数值（0.1–20×）；区域内部扫光含边线宽度设置（innerSweepLineWidth）；
 * 底面外露边线为配置项（bottomOutlineColor / bottomOutlineWidthPixels）；
 * schema / 元数据 / 校验 / 契约导出自本注册表单一来源不变。
 */

/** 颜色格式（contract colorFormat）：#RRGGBB 或 #RRGGBBAA，6 位视为不透明 */
export const CSS_COLOR_PATTERN_SOURCE = '^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$';
export const CSS_COLOR_PATTERN = new RegExp(CSS_COLOR_PATTERN_SOURCE);

/** 参数物理单位（用于校验错误信息，内部类型） */
type ParamUnit = 'm' | '°' | 'px' | '×';

/**
 * 字段变更触发的重渲染分级（contract.yaml fields.rebuild 定稿标注；OKR-3 的实现杠杆）。
 * - geometry：全量重建派生几何与图元（turf 管线重算）
 * - material：仅更新材质 uniform / 顶轮廓（零 turf 调用）
 * - imagery：影像层挂接 / 移除（1.2 仅合法承载，可见行为归 1.3）
 */
export type RebuildTier = 'geometry' | 'material' | 'imagery';

/** 注册表字段定义（内部使用） */
export type EffectFieldDef =
  | {
      readonly type: 'number';
      readonly default: number;
      readonly min: number;
      readonly max: number;
      readonly step: number;
      readonly unit: ParamUnit;
      readonly label: string;
      /** 变更触发的重建级别（contract.yaml fields.rebuild） */
      readonly rebuild: RebuildTier;
    }
  | {
      readonly type: 'color';
      readonly default: string;
      readonly label: string;
      /** 变更触发的重建级别（contract.yaml fields.rebuild） */
      readonly rebuild: RebuildTier;
    }
  | {
      readonly type: 'boolean';
      readonly default: boolean;
      readonly label: string;
      /** 变更触发的重建级别（contract.yaml fields.rebuild） */
      readonly rebuild: RebuildTier;
    }
  | {
      readonly type: 'enum';
      readonly default: number;
      readonly enum: readonly number[];
      readonly unit: ParamUnit;
      readonly label: string;
      /** 变更触发的重建级别（contract.yaml fields.rebuild） */
      readonly rebuild: RebuildTier;
    };

/**
 * 26 字段注册表。
 * 默认值 / 范围 / 步长 / 单位 / 标签 / 枚举 / 重建级别与 contract.yaml 定稿基线逐字段一致。
 */
export const EFFECT_FIELD_REGISTRY = {
  bufferMeters: { type: 'number', default: 2000, min: 0, max: 10000, step: 100, unit: 'm', label: '缓冲宽度', rebuild: 'geometry' },
  liftHeightMeters: { type: 'number', default: 0, min: 0, max: 20000, step: 200, unit: 'm', label: '抬升高度', rebuild: 'geometry' },
  wallThicknessDegrees: { type: 'number', default: 0.03, min: 0, max: 0.15, step: 0.005, unit: '°', label: '墙体厚度', rebuild: 'geometry' },
  southOffsetDegrees: { type: 'number', default: 0.06, min: 0, max: 0.25, step: 0.005, unit: '°', label: '南向偏移', rebuild: 'geometry' },
  topColor: { type: 'color', default: '#5CA9F2FF', label: '缓冲颜色', rebuild: 'material' },
  topOutlineColor: { type: 'color', default: '#DBFAFFE6', label: '内边线颜色', rebuild: 'material' },
  topOutlineWidthPixels: { type: 'number', default: 2.0, min: 0, max: 10, step: 0.5, unit: 'px', label: '内边线宽度', rebuild: 'material' },
  wallColor: { type: 'color', default: '#2E6BD8FF', label: '墙体颜色', rebuild: 'material' },
  bottomColor: { type: 'color', default: '#123C8CF2', label: '底面颜色', rebuild: 'material' },
  // 底面外露边线配置项：外边线颜色 / 宽度
  bottomOutlineColor: { type: 'color', default: '#5CA9F2A6', label: '外边线颜色', rebuild: 'material' },
  bottomOutlineWidthPixels: { type: 'number', default: 1.8, min: 0, max: 10, step: 0.1, unit: 'px', label: '外边线宽度', rebuild: 'material' },
  enableImageryClip: { type: 'boolean', default: true, label: '影像裁剪', rebuild: 'imagery' },
  clipOcclusion: { type: 'boolean', default: true, label: '遮挡裁剪', rebuild: 'geometry' },
  showInnerMask: { type: 'boolean', default: false, label: '内部遮罩', rebuild: 'material' },
  innerMaskColor: { type: 'color', default: '#081D3347', label: '内部遮罩颜色', rebuild: 'material' },
  showOuterMask: { type: 'boolean', default: false, label: '外部遮罩', rebuild: 'geometry' },
  outerMaskColor: { type: 'color', default: '#081D3399', label: '外部遮罩颜色', rebuild: 'material' },
  sweepEnabled: { type: 'boolean', default: true, label: '边界扫光', rebuild: 'material' },
  sweepColor: { type: 'color', default: '#DBFAFFE6', label: '边界扫光颜色', rebuild: 'material' },
  // 扫光速度为可输入数值（0.1–20×）
  sweepSpeedMultiplier: { type: 'number', default: 1, min: 0.1, max: 20, step: 0.1, unit: '×', label: '边界扫光速度', rebuild: 'material' },
  sweepPlaying: { type: 'boolean', default: true, label: '边界扫光播放态', rebuild: 'material' },
  // 区域内部扫光：与边界扫光同构的独立参数域
  innerSweepEnabled: { type: 'boolean', default: false, label: '区域内部扫光', rebuild: 'material' },
  innerSweepColor: { type: 'color', default: '#DBFAFFE6', label: '内部扫光颜色', rebuild: 'material' },
  // 内部扫光边线（细亮线）宽度倍率，1 = 原宽度，越界由校验拒绝
  innerSweepLineWidth: { type: 'number', default: 1, min: 0.25, max: 5, step: 0.25, unit: '×', label: '内部扫光边线宽度', rebuild: 'material' },
  innerSweepSpeedMultiplier: { type: 'number', default: 1, min: 0.1, max: 20, step: 0.1, unit: '×', label: '内部扫光速度', rebuild: 'material' },
  innerSweepPlaying: { type: 'boolean', default: true, label: '内部扫光播放态', rebuild: 'material' },
  clampToGround: { type: 'boolean', default: false, label: '贴地表达', rebuild: 'geometry' },
} as const satisfies Record<string, EffectFieldDef>;

/** 由字段定义映射出配置值类型（EffectConfig 与注册表互锁的机制本体） */
type ConfigValueOf<Def extends EffectFieldDef> =
  Def extends { type: 'number' } ? number
  : Def extends { type: 'color' } ? string
  : Def extends { type: 'boolean' } ? boolean
  : Def extends { type: 'enum' } ? Def['enum'][number]
  : never;

/** 效果配置对外类型：字段与注册表一一同构，注册表增删字段时类型随之编译期变化 */
export type EffectConfig = {
  [K in keyof typeof EFFECT_FIELD_REGISTRY]: ConfigValueOf<(typeof EFFECT_FIELD_REGISTRY)[K]>;
};

/** 配置补丁：create / updateParams 的局部配置入参 */
export type EffectConfigPatch = Partial<EffectConfig>;

/** 默认效果配置（政务蓝默认观感，OQ-E01-2 定稿）；由注册表默认值生成，防两处漂移 */
export const DEFAULT_EFFECT_CONFIG: EffectConfig = buildDefaultEffectConfig();

function buildDefaultEffectConfig(): EffectConfig {
  const config: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(EFFECT_FIELD_REGISTRY)) {
    config[name] = def.default;
  }
  return Object.freeze(config) as EffectConfig;
}

/**
 * 字段 → 重建级别映射（E01-REQ-06/07 分级路由的单一来源）。
 * 由注册表 rebuild 标注派生；渲染器 updateParams 按实际变更字段的最高级别路由，不另立 if-链。
 */
export const EFFECT_FIELD_REBUILD: Readonly<Record<keyof EffectConfig, RebuildTier>> = buildEffectFieldRebuild();

function buildEffectFieldRebuild(): Readonly<Record<keyof EffectConfig, RebuildTier>> {
  const map: Record<string, RebuildTier> = {};
  for (const [name, def] of Object.entries(EFFECT_FIELD_REGISTRY) as Array<[string, EffectFieldDef]>) {
    map[name] = def.rebuild;
  }
  // 注册表键与 keyof EffectConfig 一一对应（映射类型互锁），断言只做收窄。
  return map as Readonly<Record<keyof EffectConfig, RebuildTier>>;
}

