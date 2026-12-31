import * as Cesium from '../cesium';
import {
  CbvError,
  DEFAULT_EFFECT_CONFIG,
  EFFECT_FIELD_REBUILD,
  validateEffectConfig,
  type EffectConfig,
  type EffectConfigPatch,
  type NormalizedBoundary,
  type RebuildTier,
} from '../config';
import * as geo from '../geometry';
import { createClippedImageryProvider } from '../imagery/clipped-imagery-provider';
import { createOutlineMaterial, createInnerSweepMaterial, createSolidBoundaryColorMaterial } from './materials';

// ---------------------------------------------------------------------------
// 渲染内部常量（contract.yaml rendererInternalConstants 钉死；不入 schema，两处实现不得各自升格）
// ---------------------------------------------------------------------------

/**
 * 兼容 CesiumJS 1.67 及以下版本的颜色解析工具。
 * CesiumJS 1.67 不支持 8 位 16 进制颜色（#RRGGBBAA，如 '#5CA9F2FF'），此处进行手动解析。
 */
function colorFromCssColorString(colorString: string): Cesium.Color {
  if (colorString.startsWith('#')) {
    if (colorString.length === 9) {
      // #RRGGBBAA
      const r = parseInt(colorString.substring(1, 3), 16) / 255;
      const g = parseInt(colorString.substring(3, 5), 16) / 255;
      const b = parseInt(colorString.substring(5, 7), 16) / 255;
      const a = parseInt(colorString.substring(7, 9), 16) / 255;
      return new Cesium.Color(r, g, b, a);
    } else if (colorString.length === 5) {
      // #RGBA
      const r = parseInt(colorString.charAt(1) + colorString.charAt(1), 16) / 255;
      const g = parseInt(colorString.charAt(2) + colorString.charAt(2), 16) / 255;
      const b = parseInt(colorString.charAt(3) + colorString.charAt(3), 16) / 255;
      const a = parseInt(colorString.charAt(4) + colorString.charAt(4), 16) / 255;
      return new Cesium.Color(r, g, b, a);
    }
  }
  return Cesium.Color.fromCssColorString(colorString);
}

/** 经纬偏移比（原型 lonShift = latShift * 0.22） */
const LON_LAT_SHIFT_RATIO = 0.22;
/** 顶面高度补偿（+20m） */
const TOP_HEIGHT_COMPENSATION_M = 20;
/**
 * 伪墙体单层坐标偏移比例（2026-12-16 用户要求：不用多层错位，改用坐标偏移的单层面）：
 * 墙体外边界 = 顶面外边界按「墙体厚度 × 该比例」向南偏移，保证墙带与顶部外轮廓保持贴合。
 */
const WALL_LAYER_RATIO = 0.5;
/** 底面高度（2m） */
const BOTTOM_FACE_HEIGHT_M = 2;
/** 底面外露边线高度（4m）；颜色 / 宽度自 2026-12-15 起由配置字段 bottomOutlineColor / bottomOutlineWidthPixels 控制 */
const BOTTOM_EDGE_HEIGHT_M = 4;
/** 内部遮罩面高度（6m；颜色 / 透明度由 schema 字段 innerMaskColor 控制，默认 #081D3347 ≈ 原 #081d33 α0.28） */
const INNER_MASK_HEIGHT_M = 6;
/** 顶部轮廓亮线高于顶面 4m */
const TOP_OUTLINE_HEIGHT_OFFSET_M = 4;
/** 扫光基准周期（1×=4s；contract.yaml rendererInternalConstants.sweepBasePeriodSeconds。
 *  速度倍率即周期除数（1×=4s、0.5×=8s、2×=2s）；不入 schema，AD-10 防漂移清单） */
const SWEEP_BASE_PERIOD_SECONDS = 4;
/** 区域内部扫光面高度（2m，贴地叠在边界内部面上，不遮挡影像层；2026-12-14 / v1.1） */
const INNER_SWEEP_HEIGHT_M = 2;
/** 外部遮罩面高度（2m，与底面同高、位于其外轮廓之外，避免与抬升层交叠；2026-12-15） */
const OUTER_MASK_HEIGHT_M = 2;
/** 外部遮罩矩形相对三形状并集包围盒的外扩度数（覆盖相机常规视野；避免全球环跨日期变更线导致的几何退化） */
const OUTER_MASK_PADDING_DEGREES = 20;

/**
 * rebuild 级别高低序（updateParams 取实际变更字段的最高级别路由）：
 * geometry > material > imagery（E01-REQ-06 分级响应的唯一比较依据，级别查 EFFECT_FIELD_REBUILD）。
 */
const REBUILD_TIER_ORDER: Readonly<Record<RebuildTier, number>> = {
  imagery: 0,
  material: 1,
  geometry: 2,
};

/** 渲染器状态机（AD-4：图元生命周期唯一持有方）：未创建 / 已渲染 / 已销毁 */
type RendererState = 'idle' | 'rendered' | 'destroyed';

/**
 * 取要素各多边形的外环（忽略洞），供外部遮罩「以顶部 / 伪墙体 / 底部几何并集为边界」挖洞：
 * 并集的外轮廓 = 各形状外环填充后的并集，因此先填洞再逐个从世界矩形中减去。
 */
function featureOuterRingsOnly(feature: geo.BoundaryFeature): geo.BoundaryFeature | null {
  const polygons = geo.featurePolygons(feature);
  const filled = polygons.map((polygon) => [polygon[0]]);
  if (filled.length === 0) return null;
  return {
    type: 'Feature',
    properties: { ...feature.properties },
    geometry:
      filled.length === 1
        ? { type: 'Polygon', coordinates: filled[0] }
        : { type: 'MultiPolygon', coordinates: filled },
  };
}

/** 可独立显隐的渲染层（2026-12-14：工作台「顶部 / 伪墙体 / 底部」分区开关） */
export type BoundaryLayerId = 'top' | 'wall' | 'bottom';

/**
 * 跨图元共享的 8 个材质实例（AD-1 公开路径构造；材质级 updateParams 直接改 uniform）。
 * uniform 名：SolidBoundaryColor → u_color；内置 Color 材质 → color（均为公开 API 赋值）。
 */
interface SharedMaterials {
  /** 上层带洞顶面（SolidBoundaryColor，承载边界扫光） */
  top: Cesium.Material;
  /** 伪墙体（面对象模拟：顶面带洞环坐标南移后的单层墙带，SolidBoundaryColor） */
  wall: Cesium.Material;
  /** 底面填充（Color 材质） */
  bottom: Cesium.Material;
  /** 顶轮廓亮线（Color 材质） */
  topOutline: Cesium.Material;
  /** 底面外露边线（Color 材质；颜色 / 宽度由 bottomOutlineColor / bottomOutlineWidthPixels 控制） */
  bottomEdge: Cesium.Material;
  /** 区域内部扫光面（InnerSweep：基色全透明，只画移动亮带；2026-12-14 / v1.1） */
  innerSweep: Cesium.Material;
  /** 内部遮罩面（Color 材质：颜色 / 透明度随 innerMaskColor 与 showInnerMask 变化；2026-12-15 / v1.1） */
  innerMask: Cesium.Material;
  /** 外部遮罩面（Color 材质：颜色 / 透明度随 outerMaskColor 变化；2026-12-15 / v1.1） */
  outerMask: Cesium.Material;
}

/** 渲染层图元联合类型（支持贴地与非贴地） */
type AnyPrimitive = Cesium.Primitive | Cesium.GroundPrimitive | Cesium.GroundPolylinePrimitive;

/**
 * 伪 2.5D 边界渲染器（REQ-05：对外渲染操作仅 create / destroy / updateParams 三操作；
 * 另有视图层操作 setLayerVisible：只切图元 show，不重建几何、不改配置，2026-12-14 新增）。
 *
 * - create：缺省字段补 DEFAULT_EFFECT_CONFIG；已渲染态调用 = 隐式销毁重建（换区划唯一合法路径）；
 *   已销毁态调用 → CBV-410（实例不可复用，须新建）；边界形状守卫 → CBV-420。
 * - updateParams：合并 → 校验 → 按实际变更字段的最高 rebuild 级别路由（REQ-06/07）：
 *   geometry 全量销毁重建（沿用 1.1 路径，重建后影像层幂等同步零动作）；material 仅对
 *   8 个共享材质 uniform 赋新值（topOutlineWidthPixels 烧进 PolylineGeometry，额外仅重建
 *   顶轮廓层，零 turf；纯材质 patch 不触碰影像层，与 enableImageryClip 混合的 patch 原子同步影像层）；imagery 按 enableImageryClip 挂接 / 摘除裁剪影像层
 *   （REQ-09/10，故事 1.3 落地）；sweep* 为材质级真实行为（REQ-11，故事 1.4 落地）：
 *   sweepColor / gate 经 syncSweepState 回写顶面材质，相位由 preUpdate 监听推进
 *   （挂 / 摘随 sweepEnabled、暂停零 uniform 写入；播放 / 暂停经 updateParams 提交，AD-12）。
 *   全字段未变更的 patch 为幂等无操作；校验失败整 patch 拒绝（配置与图元保持上一有效状态）；
 *   应用失败同样整 patch 拒绝——`_config` 只在应用成功后提交，失败时按旧配置回滚场景后再上抛。
 * - destroy：幂等；移除本渲染器创建的全部图元与挂接的裁剪影像层（REQ-17）。
 *
 * 分层渲染算法移植自原型 cesium_2_5d.html 的 renderBoundary（L590–694）：
 * 底面南向偏移 + 遮挡差集、内遮罩、带洞顶面（含坐标偏移的单层伪墙体面）、顶轮廓亮线。
 */
export class BoundaryRenderer {
  private readonly _scene: Cesium.Scene;
  /** 本渲染器创建的全部图元（destroy / 重建时逐一移除，宿主无需感知） */
  private readonly _primitives: AnyPrimitive[] = [];
  private _state: RendererState = 'idle';
  private _boundary: NormalizedBoundary | null = null;
  private _config: EffectConfig | null = null;
  /** 跨图元共享材质实例缓存（renderAll 上提；材质级 updateParams 直接改 uniform） */
  private _materials: SharedMaterials | null = null;
  /** 原始面 Feature 缓存（顶轮廓定点重建复用，零 turf） */
  private _baseFeature: geo.BoundaryFeature | null = null;
  /** 顶轮廓 Polyline 图元引用（topOutlineWidthPixels 材质级仅重建该层） */
  private _topOutlinePrimitives: AnyPrimitive[] = [];
  /** 底面外露边线 Polyline 图元引用（bottomOutlineWidthPixels 材质级仅重建该层） */
  private _bottomOutlinePrimitives: AnyPrimitive[] = [];
  /** 底面外露边线对应的裁剪后底面几何缓存（材质级重建边线宽度时复用，零 turf） */
  private _bottomOutlineFeature: geo.BoundaryFeature | null = null;
  /**
   * 图层显隐状态（2026-12-14：顶部 / 伪墙体 / 底部）：setLayerVisible 写入；
   * create / updateParams 重建图元时按此回填，重建不影响显隐。
   */
  private readonly _layerVisible: Record<BoundaryLayerId, boolean> = {
    top: true,
    wall: true,
    bottom: true,
  };
  /** 各图层图元引用（显隐切换直接改 Primitive.show，零重建） */
  private readonly _layerPrimitives: Record<BoundaryLayerId, AnyPrimitive[]> = {
    top: [],
    wall: [],
    bottom: [],
  };
  /**
   * 挂接的裁剪影像层（REQ-09/10/17，故事 1.3）：enableImageryClip 开启时挂接、
   * 关闭 / 销毁 / 换区划重建时移除并置空；仅经 create / updateParams / destroy 三驱动点变更。
   */
  private _imageryLayer: Cesium.ImageryLayer | null = null;
  /**
   * 边界扫光相位（实例态 [0,1)，与材质实例解耦）：几何级重建整体换新材质后由
   * syncSweepState 回写当前相位，扫光连续不重置（REQ-07 重建后存活）。
   */
  private _sweepPhase = 0;
  /** 区域内部扫光相位（同边界扫光；独立速率，2026-12-14 / v1.1） */
  private _innerSweepPhase = 0;
  /** preUpdate 相位推进监听是否已挂接（随任一扫光启用挂 / 摘；标志位防重复注册） */
  private _sweepListenerAttached = false;
  /** 相位推进墙钟基准：挂接 / 摘除后首帧 dt=0（暂停不累计，恢复无相位跳变） */
  private _sweepLastWallClockMs: number | null = null;

  constructor(scene: Cesium.Scene) {
    this._scene = scene;
  }

  /**
   * 一次调用渲染 / 换区划重渲染。
   * @param boundary 规范化边界（形状守卫失败抛 CBV-420）
   * @param config  可选效果配置补丁；缺省字段补 DEFAULT_EFFECT_CONFIG
   */
  create(boundary: NormalizedBoundary, config?: EffectConfigPatch): void {
    if (this._state === 'destroyed') {
      throw new CbvError(
        'CBV-410',
        'Cannot call create on a destroyed BoundaryRenderer. Construct a new instance instead.',
      );
    }
    // 先完成全部校验，再改动任何状态 / 图元（原子性）
    geo.validateNormalizedBoundaryShape(boundary); // CBV-420 最小形状守卫
    const patch = (config ?? {}) as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...DEFAULT_EFFECT_CONFIG, ...patch };
    const nextConfig = validateEffectConfig(merged); // CBV-4xx

    // 已渲染态 = 隐式销毁重建（旧区划的裁剪影像层一并移除：换区划后裁剪源已变）
    this.clearPrimitives();
    this.removeImageryLayer();
    this._boundary = boundary;
    this._config = nextConfig;
    this.renderAll(boundary, nextConfig);
    this.syncImageryLayer(nextConfig); // 按最终 config 挂接（REQ-09；降级宿主静默跳过）
    this.syncSweepListener(nextConfig.sweepEnabled || nextConfig.innerSweepEnabled); // 扫光监听初挂 / 幂等维持
    this._state = 'rendered';
  }

  /**
   * 更新效果参数：合并 → 校验 → 按实际变更字段的最高 rebuild 级别应用（REQ-06/07）。
   * 校验失败时整个 patch 拒绝（CbvError），配置与图元保持上一有效状态（原子性不动）；
   * 应用失败同样整 patch 拒绝：`_config` 只在各级应用全部成功后才提交，失败时按旧配置回滚
   * 场景（几何级清残留图元后重画一次），再用同值 patch 重试不会被幂等判据吞掉；
   * 全字段未变更的 patch 为幂等无操作；级别查 EFFECT_FIELD_REBUILD，不另立 if-链：
   * - geometry（6 字段）：全量销毁重建（沿用 1.1 路径，turf 管线重算），
   *   重建后追加影像层幂等同步（层态与 config 一致时零动作，避免瓦片重载）；
   *   sweep 字段同 patch 实际变更时按最终值挂 / 摘扫光监听（幂等，未变更零动作）
   * - material（16 字段）：仅对 8 个共享材质 uniform 赋新 Cesium.Color，纯材质 patch
   *   不触碰影像层；enableImageryClip 同 patch 变更时原子同步影像层（REQ-10 不因混合延迟）
   *   （topOutlineWidthPixels 烧进 PolylineGeometry，额外仅重建顶轮廓层，零 turf）；
   *   扫光八字段实际变更时回写两套扫光 uniform 并按任一扫光开关挂 / 摘监听（REQ-11/07）
   * - imagery（enableImageryClip）：按 nextConfig 挂接 / 摘除裁剪影像层（REQ-09/10）
   */
  updateParams(patch: EffectConfigPatch): void {
    if (this._state !== 'rendered') {
      throw new CbvError(
        'CBV-410',
        `Cannot update params in state '${this._state}': updateParams requires a boundary created by create() and an instance that has not been destroyed.`,
      );
    }
    // 上一次有效配置：变更判定基线，也是应用失败时的回滚目标
    const previousConfig = this._config!;
    const merged: Record<string, unknown> = { ...previousConfig, ...(patch ?? {}) };
    const nextConfig = validateEffectConfig(merged); // 失败 → 整 patch 原子拒绝（状态与图元未动）

    // ---- 收集实际变更字段，取最高 rebuild 级别（geometry > material > imagery）----
    const patchRecord = (patch ?? {}) as Record<string, unknown>;
    let highestTier: RebuildTier | null = null;
    let topOutlineWidthChanged = false;
    let bottomOutlineWidthChanged = false;
    let imageryClipChanged = false;
    let sweepChanged = false;
    for (const name of Object.keys(patchRecord)) {
      // 等值字段不算变更（幂等）；未知字段已被校验以 CBV-404 拒绝，此处键必为注册字段。
      // 基线恒为「已生效」的 previousConfig：应用失败后配置不前进，同值重试仍会被判为变更
      if (patchRecord[name] === previousConfig[name as keyof EffectConfig]) continue;
      const tier = EFFECT_FIELD_REBUILD[name as keyof EffectConfig];
      if (highestTier === null || REBUILD_TIER_ORDER[tier] > REBUILD_TIER_ORDER[highestTier]) {
        highestTier = tier;
      }
      if (name === 'topOutlineWidthPixels') topOutlineWidthChanged = true;
      if (name === 'bottomOutlineWidthPixels') bottomOutlineWidthChanged = true;
      if (name === 'enableImageryClip') imageryClipChanged = true;
      // 扫光九字段任一实际变更（边界扫光 + 区域内部扫光；按实际变更字段动作，未变更零额外动作）
      if (
        name === 'sweepEnabled' ||
        name === 'sweepColor' ||
        name === 'sweepSpeedMultiplier' ||
        name === 'sweepPlaying' ||
        name === 'innerSweepEnabled' ||
        name === 'innerSweepColor' ||
        name === 'innerSweepLineWidth' ||
        name === 'innerSweepSpeedMultiplier' ||
        name === 'innerSweepPlaying'
      ) {
        sweepChanged = true;
      }
    }

    // 应用：任一级抛错即回滚场景到 previousConfig 并原样上抛；成功后才提交 _config
    try {
      this.applyTier(
        highestTier,
        nextConfig,
        topOutlineWidthChanged,
        bottomOutlineWidthChanged,
        imageryClipChanged,
        sweepChanged,
      );
    } catch (error) {
      this.rollbackTier(highestTier, previousConfig);
      throw error;
    }
    this._config = nextConfig;
  }

  /**
   * 按最高级别应用一次 patch（原子提交的一半：只改场景，不提交 `_config`）。
   * @param tier 本次 patch 实际变更字段的最高级别；null = 全字段等值（幂等无操作）
   */
  private applyTier(
    tier: RebuildTier | null,
    nextConfig: EffectConfig,
    topOutlineWidthChanged: boolean,
    bottomOutlineWidthChanged: boolean,
    imageryClipChanged: boolean,
    sweepChanged: boolean,
  ): void {
    if (tier === null) return; // 全字段等值：幂等无操作
    if (tier === 'imagery') {
      // 影像级：按 nextConfig 挂接 / 摘除裁剪影像层（REQ-09/10；幂等，重复开关无副作用）
      this.syncImageryLayer(nextConfig);
      return;
    }
    if (tier === 'material') {
      this.applyMaterialTier(nextConfig, topOutlineWidthChanged, bottomOutlineWidthChanged, sweepChanged);
      // 混合 patch 原子性（REQ-09/10）：enableImageryClip 与材质字段同 patch 变更时，
      // 影像层动作不因材质级路由延迟——整 patch 一次生效；纯材质 patch 不进此调用。
      if (imageryClipChanged) this.syncImageryLayer(nextConfig);
      return;
    }
    // geometry：全量销毁重建（状态机保证 _boundary 非空）
    this.clearPrimitives();
    // renderAll 内含 syncSweepState：新材质带上当前相位继续扫（REQ-07 扫光重建后存活）
    this.renderAll(this._boundary!, nextConfig);
    // 重建后影像层幂等同步：层态与 config 一致时零动作（保持挂接、边缘与边界对齐、无重复层）
    this.syncImageryLayer(nextConfig);
    // 混合 patch 中任一扫光开关实际变更时按最终值挂 / 摘监听（幂等；未变更零动作，不重挂）
    if (sweepChanged) this.syncSweepListener(nextConfig.sweepEnabled || nextConfig.innerSweepEnabled);
  }

  /**
   * 应用失败回滚（`_config` 先提交后应用缺陷的另一半）：把场景退回上一次有效配置。
   * - geometry：图元已被清空或处于半成品，先清残留再按旧配置整层重画一次；重画若再失败则
   *   保持空场景（宁可空着报错，也不留「报成功但画面没了」），原错误由调用方原样上抛。
   * - material / imagery：按旧配置幂等重写材质 uniform / 重同步影像层。
   * 回滚自身的异常一律吞掉——不得掩盖原始错误，也不得让失败看起来像成功。
   */
  private rollbackTier(tier: RebuildTier | null, previousConfig: EffectConfig): void {
    try {
      if (tier === 'geometry') {
        this.clearPrimitives();
        this.renderAll(this._boundary!, previousConfig);
        this.syncImageryLayer(previousConfig);
        this.syncSweepListener(previousConfig.sweepEnabled || previousConfig.innerSweepEnabled);
      } else if (tier === 'material') {
        // rebuildTopOutline + sweepChanged 均置真：把材质级可能已写了一半的 uniform / 顶轮廓 / 扫光监听整体复原
        this.applyMaterialTier(previousConfig, true, true, true);
        this.syncImageryLayer(previousConfig);
      } else if (tier === 'imagery') {
        this.syncImageryLayer(previousConfig);
      }
    } catch {
      // 回滚失败：场景停在当前（可能为空）状态，原始错误继续上抛
    }
  }

  /**
   * 材质级应用（REQ-06 轻更新）：对 8 个共享材质 uniform 赋新 Cesium.Color
   * （SolidBoundaryColor → u_color、Color 材质 → color，均公开 API；不做逐字段分支，
   * 等值赋新成本可忽略）；topOutlineWidthPixels 变更时仅重建顶轮廓 Polyline 层；
   * 扫光八字段实际变更时回写两套扫光 uniform 并按任一扫光开关挂 / 摘监听
   * （REQ-11/07；1.3 混合 patch 教训：按实际变更字段动作，未变更零额外动作）。
   */
  private applyMaterialTier(
    config: EffectConfig,
    rebuildTopOutline: boolean,
    rebuildBottomOutline: boolean,
    sweepChanged: boolean,
  ): void {
    if (!this._materials || !this._baseFeature) {
      // 防御：材质缓存缺失时退回全量重建（正常状态机不会走到；保持渲染正确性优先）
      this.clearPrimitives();
      this.renderAll(this._boundary!, config);
      if (sweepChanged) this.syncSweepListener(config.sweepEnabled || config.innerSweepEnabled);
      return;
    }
    const topColor = colorFromCssColorString(config.topColor);
    this._materials.top.uniforms.u_color = topColor;
    this._materials.wall.uniforms.u_color = colorFromCssColorString(config.wallColor);
    this._materials.bottom.uniforms.color = colorFromCssColorString(config.bottomColor);
    this._materials.topOutline.uniforms.color = colorFromCssColorString(config.topOutlineColor);
    // 底面外露边线颜色：独立配置项（2026-12-15 由 topColor.withAlpha(0.65) 内部规则升格）
    this._materials.bottomEdge.uniforms.color = colorFromCssColorString(config.bottomOutlineColor);
    // 内部遮罩面：显隐 + 颜色（innerMaskColor / showInnerMask 均为材质级）
    this._materials.innerMask.uniforms.color = this.innerMaskFaceColor(config);
    // 外部遮罩面：颜色（outerMaskColor 材质级；几何是否生成由 showOuterMask 几何级决定）
    this._materials.outerMask.uniforms.color = colorFromCssColorString(config.outerMaskColor);

    if (rebuildTopOutline) {
      // 宽度烧进 PolylineGeometry：仅移除并重建顶轮廓层（缓存外环、无 turf，毫秒级）；
      // 其余图元一律不动。
      this.removePrimitives(this._topOutlinePrimitives);
      const topZ = config.liftHeightMeters + TOP_HEIGHT_COMPENSATION_M;
      this._topOutlinePrimitives = this.addFeatureOutlines(
        this._baseFeature,
        topZ + TOP_OUTLINE_HEIGHT_OFFSET_M,
        this._materials.topOutline,
        config.topOutlineWidthPixels,
        'top',
        config.clampToGround,
      );
    }

    if (rebuildBottomOutline) {
      // 底面外露边线宽度同理烧进 PolylineGeometry：用缓存的裁剪后底面几何定点重建该层
      this.removePrimitives(this._bottomOutlinePrimitives);
      this._bottomOutlinePrimitives = this._bottomOutlineFeature
        ? this.addFeatureOutlines(
            this._bottomOutlineFeature,
            BOTTOM_EDGE_HEIGHT_M,
            this._materials.bottomEdge,
            config.bottomOutlineWidthPixels,
            'bottom',
            config.clampToGround,
          )
        : [];
    }

    // ---- 扫光（材质级，REQ-11/07）：颜色 / gate 回写 + 监听挂 / 摘随任一扫光开关实际变更 ----
    // 相位存实例：材质级 patch 不重置相位（暂停只是监听内零写入，恢复从当前相位续扫）
    if (sweepChanged) {
      this.syncSweepState(config);
      this.syncSweepListener(config.sweepEnabled || config.innerSweepEnabled);
    }
  }

  /**
   * 外部遮罩几何（2026-12-15）：在并集包围盒外扩后的矩形内，依次减去顶部 / 伪墙体 / 底部几何的外轮廓填充，
   * 结果 = 三形状并集的外部区域（内部区域不遮）；缺失的形状自动忽略。
   * 不使用全球环（±180°）以免 Cesium 多边形三角化退化（All attribute lists must have the same number of attributes）。
   */
  private buildOuterMaskFeature(shapes: Array<geo.BoundaryFeature | null>): geo.BoundaryFeature | null {
    const valid = shapes.filter((shape): shape is geo.BoundaryFeature => !!shape && !!shape.geometry);
    if (valid.length === 0) return null;
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const shape of valid) {
      for (const polygon of geo.featurePolygons(shape)) {
        for (const ring of polygon) {
          for (const position of ring) {
            const [lon, lat] = position as [number, number];
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
            if (lon < minLon) minLon = lon;
            if (lon > maxLon) maxLon = lon;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
          }
        }
      }
    }
    if (!Number.isFinite(minLon)) return null;
    const lonPad = Math.max(OUTER_MASK_PADDING_DEGREES, (maxLon - minLon) * 2);
    const latPad = Math.max(OUTER_MASK_PADDING_DEGREES, (maxLat - minLat) * 2);
    const west = Math.max(-180, minLon - lonPad);
    const east = Math.min(180, maxLon + lonPad);
    const south = Math.max(-85, minLat - latPad);
    const north = Math.min(85, maxLat + latPad);
    let mask: geo.BoundaryFeature | null = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
      },
    };
    for (const shape of valid) {
      const filled = featureOuterRingsOnly(shape);
      if (!filled) continue;
      mask = geo.differenceFeature(mask, filled);
      if (!mask) return null;
    }
    return mask;
  }

  /**
   * 内部遮罩面生效色（2026-12-15）：showInnerMask 关 → 全透明（面常驻但不可见）；
   * 开 → innerMaskColor 解析值（AA 位承载透明度，默认 #081D3347 ≈ 原 #081d33 α0.28）。
   */
  private innerMaskFaceColor(config: EffectConfig): Cesium.Color {
    return config.showInnerMask
      ? colorFromCssColorString(config.innerMaskColor)
      : colorFromCssColorString('#00000000');
  }

  /**
   * preUpdate 相位推进（REQ-11/07；挂接随任一扫光启用、推进分别随各自 playing——AD-12）：
   * 边界扫光写顶面 u_sweepPhase，区域内部扫光写内部面 u_sweepPhase（各自速率、互不影响）；
   * 暂停的分支零 uniform 写入（零重渲 churn）；相位与速率读实例态，重建换新材质不需重挂。
   * 基准周期 4s，multiplier 即周期除数。
   */
  private advanceSweepPhase(): void {
    const nowMs = performance.now();
    // 挂接 / 恢复首帧 dt=0；暂停期间墙钟持续走但不推进相位（恢复无跳变）
    const dtSeconds =
      this._sweepLastWallClockMs === null ? 0 : Math.max(0, (nowMs - this._sweepLastWallClockMs) / 1000);
    this._sweepLastWallClockMs = nowMs;
    const config = this._config;
    if (config === null || this._materials === null) return;
    if (config.sweepPlaying) {
      this._sweepPhase =
        (this._sweepPhase + (dtSeconds * config.sweepSpeedMultiplier) / SWEEP_BASE_PERIOD_SECONDS) % 1;
      this._materials.top.uniforms.u_sweepPhase = this._sweepPhase;
    }
    if (config.innerSweepPlaying) {
      this._innerSweepPhase =
        (this._innerSweepPhase + (dtSeconds * config.innerSweepSpeedMultiplier) / SWEEP_BASE_PERIOD_SECONDS) % 1;
      this._materials.innerSweep.uniforms.u_sweepPhase = this._innerSweepPhase;
    }
  }

  /**
   * 材质（重）建后回写两套扫光 uniform（REQ-07 扫光重建后存活的兑现：相位存实例，
   * 几何级重建整体换新材质后由此回写当前相位，扫光连续不重置）。
   * 边界扫光 → 顶面材质；区域内部扫光 → 内部面材质；墙 / 底面 / 轮廓材质不承接扫光。
   */
  private syncSweepState(config: EffectConfig): void {
    if (this._materials === null) return;
    const boundaryUniforms = this._materials.top.uniforms;
    boundaryUniforms.u_sweepColor = colorFromCssColorString(config.sweepColor);
    boundaryUniforms.u_sweepPhase = this._sweepPhase;
    boundaryUniforms.u_sweepEnabled = config.sweepEnabled ? 1 : 0;

    const innerUniforms = this._materials.innerSweep.uniforms;
    innerUniforms.u_sweepColor = colorFromCssColorString(config.innerSweepColor);
    innerUniforms.u_sweepPhase = this._innerSweepPhase;
    innerUniforms.u_sweepEnabled = config.innerSweepEnabled ? 1 : 0;
    // 内部扫光边线（细亮线）宽度倍率（2026-12-15）：材质级即时生效，无需重建
    innerUniforms.u_sweepLineScale = config.innerSweepLineWidth;
  }

  /**
   * 扫光监听挂 / 摘（REQ-11 停用行「无相位更新注册」的兑现）：注册随任一扫光启用
   * 门控——至少一个启用则挂、全关则摘（幂等：attached 标志防重复注册，destroy 摘除）；
   * playing 仅门推进、不控注册。挂 / 摘时重置墙钟基准（首帧 dt=0，恢复无跳变）。
   */
  private syncSweepListener(enabled: boolean): void {
    if (enabled && !this._sweepListenerAttached) {
      this._scene.preUpdate.addEventListener(this.advanceSweepPhase, this);
      this._sweepListenerAttached = true;
      this._sweepLastWallClockMs = null;
    } else if (!enabled && this._sweepListenerAttached) {
      this._scene.preUpdate.removeEventListener(this.advanceSweepPhase, this);
      this._sweepListenerAttached = false;
      this._sweepLastWallClockMs = null;
    }
  }

  /**
   * 视图层显隐（2026-12-14 用户改版）：顶部 / 伪墙体 / 底部三组图元的 `show` 开关。
   *
   * 纯视图操作——不重算几何、不改配置、不触碰影像层：只改该组图元的 `Primitive.show`。
   * 显隐状态保存在实例上，之后的 create / updateParams 重建会按当前状态回填；
   * destroyed 态调用抛 CBV-410（实例不可复用），idle 态调用只记状态（首帧即按状态渲染）。
   */
  setLayerVisible(layer: BoundaryLayerId, visible: boolean): void {
    if (this._state === 'destroyed') {
      throw new CbvError(
        'CBV-410',
        'Cannot set layer visibility on a destroyed BoundaryRenderer. Construct a new instance instead.',
      );
    }
    this._layerVisible[layer] = visible;
    for (const primitive of this._layerPrimitives[layer]) primitive.show = visible;
  }

  /** 销毁：移除全部图元与挂接的裁剪影像层、摘除扫光监听；幂等，重复调用无异常、状态不变（REQ-17） */
  destroy(): void {
    this.syncSweepListener(false); // 摘除扫光相位监听（幂等；未挂接零动作，无每帧回调残留）
    this.removeImageryLayer();
    this.clearPrimitives();
    this._boundary = null;
    this._config = null;
    this._materials = null;
    this._baseFeature = null;
    this._state = 'destroyed';
  }

  /**
   * 影像级同步（REQ-09/10）：按 config.enableImageryClip 幂等挂接 / 摘除裁剪影像层。
   * 层态与 config 一致时零动作（几何级全量重建后复用同一调用，避免瓦片重载）；
   * 挂接走 scene.imageryLayers（公开属性，委托 globe.imageryLayers；globe 缺失的降级
   * 宿主该属性为 undefined → 静默跳过，不抛错、不阻断图元渲染）。
   */
  private syncImageryLayer(config: EffectConfig): void {
    if (!config.enableImageryClip) {
      this.removeImageryLayer();
      return;
    }
    if (this._imageryLayer !== null) return; // 层态一致：幂等零动作（无瓦片重载）
    const imageryLayers = this._scene.imageryLayers;
    if (!imageryLayers) return; // 降级宿主（无 globe）：跳过挂接
    if (!this._baseFeature) return; // 防御：裁剪源缺失时静默跳过（正常状态机不会走到）
    // 裁剪源与主管线同源（renderAll 的 normalizedBoundaryToFeature 缓存，INV-1 免维护）；
    // addImageryProvider 无 index 即置顶，与原型同位
    const provider = createClippedImageryProvider(this._baseFeature);
    this._imageryLayer = imageryLayers.addImageryProvider(provider);
  }

  /** 移除已挂接的裁剪影像层（幂等；未挂接时零动作） */
  private removeImageryLayer(): void {
    if (this._imageryLayer === null) return;
    const imageryLayers = this._scene.imageryLayers;
    if (imageryLayers) imageryLayers.remove(this._imageryLayer, true);
    this._imageryLayer = null;
  }

  /** 移除本渲染器创建的全部图元（幂等） */
  private clearPrimitives(): void {
    while (this._primitives.length > 0) {
      const primitive = this._primitives.pop()!;
      this._scene.primitives.remove(primitive as any);
    }
    this._topOutlinePrimitives = [];
    this._bottomOutlinePrimitives = [];
    this._bottomOutlineFeature = null;
    this._layerPrimitives.top = [];
    this._layerPrimitives.wall = [];
    this._layerPrimitives.bottom = [];
  }

  /** 从场景与内部登记中移除一组图元（仅轮廓定点重建用，其余图元不动；同步清理图层引用） */
  private removePrimitives(primitives: AnyPrimitive[]): void {
    for (const primitive of primitives) {
      this._scene.primitives.remove(primitive as any);
      const index = this._primitives.indexOf(primitive);
      if (index >= 0) this._primitives.splice(index, 1);
      for (const layer of ['top', 'wall', 'bottom'] as const) {
        const layerIndex = this._layerPrimitives[layer].indexOf(primitive);
        if (layerIndex >= 0) this._layerPrimitives[layer].splice(layerIndex, 1);
      }
    }
  }

  /** 底面遮挡差集回退链（原型 L613–625 同链路）：先 buffer 外廓，失败回退原始面，再失败保留未裁剪面 */
  private differenceWithFallback(
    subject: geo.BoundaryFeature,
    occluder: geo.BoundaryFeature,
    baseFeature: geo.BoundaryFeature,
  ): geo.BoundaryFeature | null {
    try {
      return geo.differenceFeature(subject, occluder); // 差集为空 → null（不渲染底面）
    } catch {
      try {
        return geo.differenceFeature(subject, baseFeature) ?? subject;
      } catch {
        return subject;
      }
    }
  }

  /**
   * 分层渲染（原型 renderBoundary 移植；enableImageryClip 不在此处理——影像级挂接 / 摘除
   * 由 syncImageryLayer 于 create / updateParams 驱动点执行；两套扫光 uniform 由紧随的
   * syncSweepState 回写当前配置与实例相位，监听挂 / 摘由驱动点负责）。
   * 8 个跨图元共享材质上提为实例状态缓存（材质级 updateParams 直接改 uniform）。
   */
  private renderAll(boundary: NormalizedBoundary, config: EffectConfig): void {
    const baseFeature = geo.normalizedBoundaryToFeature(boundary);
    this._baseFeature = baseFeature;

    const topColor = colorFromCssColorString(config.topColor);
    const topZ = config.liftHeightMeters + TOP_HEIGHT_COMPENSATION_M;
    // 底面外露边线缓存复位（本次渲染会重新登记；无底面时保持为空）
    this._bottomOutlinePrimitives = [];
    this._bottomOutlineFeature = null;
    // 外部遮罩用：记录本次渲染的顶部 / 伪墙体 / 底部几何（并集外轮廓即遮罩的洞）
    let topShape: geo.BoundaryFeature | null = null;
    let wallShape: geo.BoundaryFeature | null = null;
    let bottomShape: geo.BoundaryFeature | null = null;

    // ---- 0. 跨图元共享材质实例上提缓存（AD-1 公开构造；材质级轻更新直接改 uniform）----
    //    顶 / 墙共用 SolidBoundaryColor fabric；边界扫光三 uniform 由紧随的 syncSweepState
    //    统一回写（首个渲染帧前必已就位），墙保持创建默认 gate=0 → 位精确基色（观感零漂移）。
    this._materials = {
      top: createSolidBoundaryColorMaterial(topColor),
      wall: createSolidBoundaryColorMaterial(colorFromCssColorString(config.wallColor)),
      bottom: createOutlineMaterial(colorFromCssColorString(config.bottomColor)),
      topOutline: createOutlineMaterial(colorFromCssColorString(config.topOutlineColor)),
      // 底面外露边线色：独立配置项 bottomOutlineColor（默认沿用原 topColor 65% 透明度的观感）
      bottomEdge: createOutlineMaterial(colorFromCssColorString(config.bottomOutlineColor)),
      // 区域内部扫光（InnerSweep）：基色全透明，只画移动亮带；相位存实例，重建不重置
      innerSweep: createInnerSweepMaterial(
        colorFromCssColorString(config.innerSweepColor),
        {
          sweepColor: colorFromCssColorString(config.innerSweepColor),
          sweepPhase: this._innerSweepPhase,
          sweepEnabled: config.innerSweepEnabled ? 1 : 0,
        },
        config.innerSweepLineWidth,
      ),
      // 内部遮罩面：showInnerMask 关时全透明（面常驻但不可见），开时取 innerMaskColor
      innerMask: createOutlineMaterial(this.innerMaskFaceColor(config)),
      // 外部遮罩面：颜色由 outerMaskColor 控制；遮罩几何仅在 showOuterMask 开时生成
      outerMask: createOutlineMaterial(colorFromCssColorString(config.outerMaskColor)),
    };
    // 材质（重）建后回写顶面扫光状态：相位存实例，重建不重置（REQ-07 扫光重建后存活）
    this.syncSweepState(config);

    // ---- 1. 外扩缓冲：带洞顶面与遮挡体的共用输入（失败不阻断其余层）----
    let bufferedOuter: geo.BoundaryFeature | null = null;
    if (config.bufferMeters > 0) {
      try {
        bufferedOuter = geo.bufferFeature(baseFeature, config.bufferMeters);
      } catch (err) {
        console.warn('[cesium-boundary-25d] buffer computation failed:', err);
      }
    }

    // ---- 2. 底面南向偏移 + 遮挡差集 + 底边线（原型 L598–635）----
    if (config.southOffsetDegrees > 0) {
      const lonShift = config.southOffsetDegrees * LON_LAT_SHIFT_RATIO;
      const shiftedFeature = geo.shiftFeature(baseFeature, lonShift, -config.southOffsetDegrees);
      let bottomFeature: geo.BoundaryFeature | null = shiftedFeature;
      if (config.clipOcclusion) {
        // 上层遮挡范围 = 原始面内部 + 上层缓冲外廓
        const occluder = bufferedOuter ?? baseFeature;
        bottomFeature = this.differenceWithFallback(shiftedFeature, occluder, baseFeature);
      }
      if (bottomFeature) {
        bottomShape = bottomFeature;
        // 底面纯色：alpha 取自 bottomColor 的 AA 位（默认 #123C8CF2 = α0.95）
        this.addFeaturePolys(bottomFeature, BOTTOM_FACE_HEIGHT_M, this._materials.bottom, false, 'bottom', config.clampToGround);
        // 仅绘制裁剪后外露底面的边线，避免被上层遮挡的内部边线透出；
        // 颜色 / 宽度由 bottomOutlineColor / bottomOutlineWidthPixels 配置（2026-12-15 升格）
        this._bottomOutlineFeature = bottomFeature;
        this._bottomOutlinePrimitives = this.addFeatureOutlines(
          bottomFeature,
          BOTTOM_EDGE_HEIGHT_M,
          this._materials.bottomEdge,
          config.bottomOutlineWidthPixels,
          'bottom',
          config.clampToGround,
        );
      }
    }

    // ---- 3. 内部遮罩（面常驻；显隐与颜色由材质 uniform 控制，2026-12-15 改版：颜色可调）----
    this.addFeaturePolys(baseFeature, INNER_MASK_HEIGHT_M, this._materials.innerMask, true, undefined, config.clampToGround);

    // ---- 3.5 区域内部扫光面（2026-12-14 / v1.1 innerSweep*）：贴地透明扫光带 ----
    //    基色全透明（alpha = gate），关闭时 gate=0 → 完全不可见；与边界扫光同一套亮带几何。
    this.addFeaturePolys(baseFeature, INNER_SWEEP_HEIGHT_M, this._materials.innerSweep, true, undefined, config.clampToGround);

    // ---- 4. 上层带洞顶面 + 伪墙体（2026-12-16 用户改版：伪墙体用面对象模拟，不是立体几何）----
    if (config.bufferMeters > 0 && bufferedOuter) {
      try {
        const diffRing = geo.differenceFeature(bufferedOuter, baseFeature);
        if (diffRing && diffRing.geometry) {
          topShape = diffRing;
          // 伪墙体 = 单层坐标偏移面（2026-12-16 用户要求）：把缓冲区整体按墙体厚度向南偏移，
          // 与原缓冲区求差再扣除区域内部，得到「缓冲区外边界向南延伸出来」的单层墙带；
          // 墙带与顶面同高（共用 liftHeightMeters 撑起的 topZ），抬升高度为 0 时整体贴地。
          if (config.wallThicknessDegrees > 0) {
            const wallLatShift = config.wallThicknessDegrees * WALL_LAYER_RATIO;
            const wallLonShift = wallLatShift * LON_LAT_SHIFT_RATIO;
            const shiftedBuffer = geo.shiftFeature(bufferedOuter, wallLonShift, -wallLatShift);
            // 缓冲区已包含区域内部，减去缓冲区即同时扣除缓冲区和区域内部
            const wallFeature = geo.differenceFeature(shiftedBuffer, bufferedOuter);
            if (wallFeature && wallFeature.geometry) {
              // 外部遮罩用完整偏移缓冲区（实心面）参与并集：墙带是空心墙环，
              // 其外环填充会把缓冲区内部也并进遮罩洞，产生伪洞 / 斜线伪边
              wallShape = shiftedBuffer;
              this.addFeaturePolys(wallFeature, topZ, this._materials.wall, false, 'wall', config.clampToGround);
            }
          }

          // 上层顶部带洞面
          this.addFeaturePolys(diffRing, topZ, this._materials.top, false, 'top', config.clampToGround);
        }
      } catch (err) {
        console.warn('[cesium-boundary-25d] top-face buffer/difference failed:', err);
      }
    }

    // ---- 4.5 外部遮罩（2026-12-15 用户要求：以顶部 / 伪墙体 / 底部几何并集为边界）----
    //    遮罩面 = 世界矩形 − 三形状外轮廓填充并集；开启时才计算（geometry 级重建，关闭零开销）。
    if (config.showOuterMask) {
      try {
        const mask = this.buildOuterMaskFeature([topShape, wallShape, bottomShape]);
        if (mask) this.addFeaturePolys(mask, OUTER_MASK_HEIGHT_M, this._materials.outerMask, true, undefined, config.clampToGround);
      } catch (err) {
        console.warn('[cesium-boundary-25d] outer mask computation failed:', err);
      }
    }

    // ---- 5. 顶部内轮廓亮线（配置字段 topOutlineColor / topOutlineWidthPixels；缓冲为 0 时仍显示边界）----
    //    登记图元引用：topOutlineWidthPixels 材质级更新仅重建该层。
    this._topOutlinePrimitives = this.addFeatureOutlines(
      baseFeature,
      topZ + TOP_OUTLINE_HEIGHT_OFFSET_M,
      this._materials.topOutline,
      config.topOutlineWidthPixels,
      'top',
      config.clampToGround,
    );
  }

  /** 环 → Cartesian3[]（高度统一；原型 ringToCartesians L381–387） */
  private ringToCartesians(ringCoords: number[][], height: number): Cesium.Cartesian3[] {
    const flat: number[] = [];
    for (const coordinate of ringCoords) {
      flat.push(coordinate[0], coordinate[1], height);
    }
    return Cesium.Cartesian3.fromDegreesArrayHeights(flat);
  }

  /** 单多边形带洞平面图元（原型 createFlatPolygonPrimitive L389–408） */
  private createFlatPolygonPrimitive(
    outerCoords: number[][],
    holeCoordArrays: number[][][],
    height: number,
    material: Cesium.Material,
    translucent: boolean,
    clampToGround?: boolean,
  ): AnyPrimitive | null {
    if (!outerCoords || outerCoords.length < 4) return null;
    const holes = (holeCoordArrays ?? [])
      .filter((hole) => hole && hole.length >= 4)
      .map((hole) => new Cesium.PolygonHierarchy(this.ringToCartesians(hole, height)));
    const geometry = new Cesium.PolygonGeometry({
      polygonHierarchy: new Cesium.PolygonHierarchy(this.ringToCartesians(outerCoords, height), holes),
      height: clampToGround ? undefined : height,
      vertexFormat: Cesium.VertexFormat.ALL,
    });

    if (clampToGround) {
      return new Cesium.GroundPrimitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry }),
        appearance: new Cesium.MaterialAppearance({ material, translucent, closed: false }),
        asynchronous: false,
      });
    }

    return new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({ geometry }),
      appearance: new Cesium.MaterialAppearance({ material, translucent, closed: false }),
      asynchronous: false,
    });
  }

  /** 登记图层图元：按当前显隐状态设置 show，并记入该层引用表（重建后显隐不丢） */
  private registerLayerPrimitive(layer: BoundaryLayerId, primitive: AnyPrimitive): void {
    primitive.show = this._layerVisible[layer];
    this._layerPrimitives[layer].push(primitive);
  }

  /** 逐多边形添加平面图元（原型 addGeoJsonPolys L410–425；顶点保真传入） */
  private addFeaturePolys(
    feature: geo.BoundaryFeature,
    height: number,
    material: Cesium.Material,
    translucent: boolean,
    layer?: BoundaryLayerId,
    clampToGround?: boolean,
  ): void {
    if (!feature || !feature.geometry) return;
    for (const polyCoords of geo.featurePolygons(feature)) {
      if (!polyCoords || !polyCoords[0]) continue;
      const primitive = this.createFlatPolygonPrimitive(
        polyCoords[0],
        polyCoords.slice(1),
        height,
        material,
        translucent,
        clampToGround,
      );
      if (primitive) {
        this._scene.primitives.add(primitive);
        this._primitives.push(primitive);
        if (layer) this.registerLayerPrimitive(layer, primitive);
      }
    }
  }

  /**
   * 逐多边形外环添加轮廓线（原型 addFeatureOutlines L438–458）。
   * 材质由调用方传入（共享材质实例缓存）；返回本次创建的图元列表，
   * 顶轮廓层据此登记引用（topOutlineWidthPixels 材质级仅重建该层）。
   */
  private addFeatureOutlines(
    feature: geo.BoundaryFeature,
    height: number,
    material: Cesium.Material,
    width: number,
    layer?: BoundaryLayerId,
    clampToGround?: boolean,
  ): AnyPrimitive[] {
    const created: AnyPrimitive[] = [];
    if (!feature || !feature.geometry) return created;
    for (const polyCoords of geo.featurePolygons(feature)) {
      if (!polyCoords || !polyCoords[0] || polyCoords[0].length < 2) continue;

      let primitive: AnyPrimitive;
      if (clampToGround) {
        primitive = new Cesium.GroundPolylinePrimitive({
          geometryInstances: new Cesium.GeometryInstance({
            geometry: new Cesium.GroundPolylineGeometry({
              positions: this.ringToCartesians(polyCoords[0], height),
              width,
            }),
          }),
          appearance: new Cesium.PolylineMaterialAppearance({ material }),
          asynchronous: false,
        });
      } else {
        primitive = new Cesium.Primitive({
          geometryInstances: new Cesium.GeometryInstance({
            geometry: new Cesium.PolylineGeometry({
              positions: this.ringToCartesians(polyCoords[0], height),
              width,
            }),
          }),
          appearance: new Cesium.PolylineMaterialAppearance({ material }),
          asynchronous: false,
        });
      }

      this._scene.primitives.add(primitive as any);
      this._primitives.push(primitive);
      if (layer) this.registerLayerPrimitive(layer, primitive);
      created.push(primitive);
    }
    return created;
  }
}
