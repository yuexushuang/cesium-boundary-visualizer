import * as Cesium from '../cesium';

/**
 * 扫光带 GLSL 片段（边界扫光 / 内部扫光共用；st 域渲染内部常量，AD-10 防漂移）：
 * 2026-12-15 用户改版——细亮线 + 线后方逐渐透明的拖尾（原为对称软边宽带）。
 * x = fract(st.x − phase)：x = 0 是亮线前沿；相位沿 +st.x 推进（画面左 → 右），
 * 因此亮线后方在 st.x 更小的一侧（x 接近 1），拖尾随 behind 增大逐渐变淡。
 * 2026-12-15 续改：细亮线宽度由 uniform u_sweepLineScale 缩放（内部扫光可调；
 * 边界扫光恒为 1，保持原宽度），基准半宽 / 软边常量本身不变。
 */
const SWEEP_BAND_GLSL = `
    // 亮线 / 拖尾所在位置（x = 0 为前沿细线，x → 1 为线后方）
    float x = fract(materialInput.st.x - u_sweepPhase);
    // 细亮线：距前沿的循环距离
    float distToHead = min(x, 1.0 - x);
    const float SWEEP_LINE_HALF = 0.004;
    const float SWEEP_LINE_SOFT = 0.006;
    // 线宽倍率（默认 1 = 原宽度；下限保护防 scale=0 时 smoothstep 退化）
    float lineScale = max(u_sweepLineScale, 0.0001);
    float lineHalf = SWEEP_LINE_HALF * lineScale;
    float lineSoft = SWEEP_LINE_SOFT * lineScale;
    float line = 1.0 - smoothstep(lineHalf, lineHalf + lineSoft, distToHead);
    // 拖尾：线后方（x 接近 1 一侧）由强到弱直至完全透明
    const float SWEEP_TAIL_LENGTH = 0.22;
    const float SWEEP_TAIL_STRENGTH = 0.55;
    float behind = 1.0 - x;
    float tail = behind < SWEEP_TAIL_LENGTH
      ? pow(1.0 - behind / SWEEP_TAIL_LENGTH, 2.0) * SWEEP_TAIL_STRENGTH
      : 0.0;
    float band = clamp(max(line, tail), 0.0, 1.0);
`;

/**
 * 原型验证过的纯色 GLSL（cesium_2_5d.html L312–321 移植）+ 边界扫光扩展（故事 1.4，AD-1 材质公开路径）。
 *
 * emission 系数 0.45 是 contract.yaml 的渲染内部常量（emissionFactor），不入 schema。
 * 扫光（E01-REQ-11）：st 域细线 + 拖尾单向巡回——materialInput.st.x − u_sweepPhase 经 fract 循环，
 * 亮线随相位沿 +x（画面左 → 右）单向巡回；门控 gate = u_sweepEnabled × u_sweepColor.a × band，
 * gate = 0 时 mix(基色, 扫光, 0.0) 位精确等于基色（墙材质与停用态顶面走该路径，既有观感零漂移）。
 * 亮线基准半宽 / 软边 / 拖尾为渲染内部常量，不入 schema（AD-10 防漂移清单；扫光颜色 AA 位承载透明度语义）；
 * 线宽倍率 uniform 对边界扫光恒为 1（宽度不可调），内部扫光取 innerSweepLineWidth。
 */
const SOLID_BOUNDARY_COLOR_SOURCE = `
  uniform vec4 u_color;
  uniform vec4 u_sweepColor;
  uniform float u_sweepPhase;
  uniform float u_sweepEnabled;
  uniform float u_sweepLineScale;
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    ${SWEEP_BAND_GLSL}
    // 门控强度：enabled × 扫光色 AA 透明度 × 亮线 / 拖尾强度；gate = 0 时位精确基色
    float gate = u_sweepEnabled * u_sweepColor.a * band;
    material.diffuse = mix(u_color.rgb, u_sweepColor.rgb, gate);
    material.emission = mix(u_color.rgb * 0.45, u_sweepColor.rgb, gate);
    material.alpha = u_color.a;
    return material;
  }
`;

/** 扫光 uniform 初值（顶面材质承接扫光；墙材质省略 → 默认 gate=0，位精确基色） */
export interface SweepUniformState {
  /** 扫光颜色（sweepColor 解析值；AA 位承载透明度语义） */
  sweepColor: Cesium.Color;
  /** 当前相位 [0,1)（渲染器实例态，与材质实例解耦） */
  sweepPhase: number;
  /** 门控：1 = 亮带生效；0 = 位精确基色（墙 / 停用态恒 0） */
  sweepEnabled: number;
}

/**
 * 纯色自发光材质（AD-1：一律经公开 `new Material({ fabric })` 构造，禁任何私有材质缓存注册路径）。
 * 每次渲染新建实例，并跨图元共享同一实例（与原型 Material.fromType 的共享方式等价）。
 * sweep 省略时三扫光 uniform 取默认（gate=0 → 位精确基色）：墙材质与停用态顶面走此路径；
 * 顶面由渲染器经 syncSweepState 回写三 uniform，并由 preUpdate 监听每帧推进 u_sweepPhase。
 */
export function createSolidBoundaryColorMaterial(color: Cesium.Color, sweep?: SweepUniformState): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: 'SolidBoundaryColor',
      uniforms: {
        u_color: color,
        u_sweepColor: sweep?.sweepColor ?? color,
        u_sweepPhase: sweep?.sweepPhase ?? 0,
        u_sweepEnabled: sweep?.sweepEnabled ?? 0,
        // 边界扫光线宽暂不可调：恒为基准宽度
        u_sweepLineScale: 1,
      },
      source: SOLID_BOUNDARY_COLOR_SOURCE,
    },
    translucent: false,
  });
}

/** 轮廓 / 纯色填充用的内置 Color 材质（公开 API `Material.fromType('Color')`；扫光不触及） */
export function createOutlineMaterial(color: Cesium.Color): Cesium.Material {
  return Cesium.Material.fromType('Color', { color });
}

/**
 * 区域内部扫光材质（2026-12-14 用户改版 / v1.1 innerSweep*）：
 * 只画移动亮线 / 拖尾、基色全透明（alpha = gate），叠加在边界内部的面之上，不遮挡底下影像 / 底图；
 * st 域扫光几何与边界扫光共用同一片段（细线 + 拖尾，同一套基准常量），由渲染器独立相位推进；
 * 亮线宽度经 u_sweepLineScale 取 innerSweepLineWidth（2026-12-15 新增设置项）。
 */
const INNER_SWEEP_SOURCE = `
  uniform vec4 u_sweepColor;
  uniform float u_sweepPhase;
  uniform float u_sweepEnabled;
  uniform float u_sweepLineScale;
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    ${SWEEP_BAND_GLSL}
    float gate = u_sweepEnabled * u_sweepColor.a * band;
    material.diffuse = u_sweepColor.rgb;
    material.emission = u_sweepColor.rgb;
    material.alpha = gate;
    return material;
  }
`;

export function createInnerSweepMaterial(
  color: Cesium.Color,
  sweep?: SweepUniformState,
  lineWidthScale = 1,
): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: 'InnerSweep',
      uniforms: {
        u_sweepColor: sweep?.sweepColor ?? color,
        u_sweepPhase: sweep?.sweepPhase ?? 0,
        u_sweepEnabled: sweep?.sweepEnabled ?? 0,
        u_sweepLineScale: lineWidthScale,
      },
      source: INNER_SWEEP_SOURCE,
    },
    translucent: true,
  });
}
