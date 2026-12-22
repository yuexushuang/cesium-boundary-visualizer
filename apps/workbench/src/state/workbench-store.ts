/**
 * 工作台状态与配置流（架构脊柱：apps/workbench · 面板 → 配置 Store → 控制器 → renderer）。
 *
 * 铁律（AD-4 / AD-8 / INV-1）：
 * - 本模块是 BoundaryRenderer 的唯一写入方；组件只调用 submitPatch / applyPreset / 级联选择，
 *   永远不触碰 scene.primitives，也不自造参数字段名。
 * - 参数标签 / 单位 / 范围 / 步长 / 枚举一律来自 EFFECT_PARAM_METADATA 与 DEFAULT_EFFECT_CONFIG。
 * - 顶点数按未简化输入计数，界面不提供任何 simplify / 抽稀选项。
 * - 两条数据入口等价（DataV 行政区划 / 自定义 GeoJSON，E03-REQ-12）：都经可替换的 BoundarySource
 *   与唯一渲染路径 renderBoundary（AD-5 / AD-14）；两源不混用，切换即整体换源并重渲染。
 *
 * 配置流：控件 → submitPatch(patch) → 合并进 state.config（乐观回显）
 *        → requestAnimationFrame 合并同帧多次变更 → renderer.updateParams(patch) 计时写状态条
 *        → 失败则回滚到 lastEffective 并把 CbvError 转成中文原因（CBV-xxx）放进内联错误条。
 */
import { reactive } from 'vue';
import {
  BoundaryRenderer,
  CbvError,
  DEFAULT_EFFECT_CONFIG,
  DataVSource,
  GeoJsonSource,
  type BoundaryLevel,
  type BoundaryNode,
  type BoundarySource,
  type BoundaryLayerId,
  type EffectConfig,
  type EffectConfigPatch,
  type NormalizedBoundary,
} from 'cesium-boundary-25d';
import { boundaryBbox, countBoundaryVertices, type BoundaryBbox } from '../lib/metrics';
import { PRESETS, getPreset, presetPatch, type PresetId } from './presets';
import {
  applyBaseMap,
  destroyViewer,
  flyToBbox,
  getViewer,
  initViewer,
  resetCamera,
  type ThemeMode,
} from '../scene/viewer';

/**
 * 按区划级别取几何类默认值（2026-12-15 用户改版）：
 * 同样的缓冲 / 墙体 / 南向偏移在省级合适，切换到市级、区县级就会显得过厚过大；
 * 选择区划时按级别套用对应默认值，使默认切换效果保持协调。
 */
type LevelShapeDefaults = Pick<EffectConfig, 'bufferMeters' | 'wallThicknessDegrees' | 'southOffsetDegrees'>;
const LEVEL_SHAPE_DEFAULTS: Readonly<Record<BoundaryLevel, LevelShapeDefaults>> = {
  country: { bufferMeters: 4000, wallThicknessDegrees: 0.04, southOffsetDegrees: 0.08 },
  province: { bufferMeters: 2000, wallThicknessDegrees: 0.03, southOffsetDegrees: 0.06 },
  city: { bufferMeters: 1000, wallThicknessDegrees: 0.02, southOffsetDegrees: 0.04 },
  district: { bufferMeters: 300, wallThicknessDegrees: 0.01, southOffsetDegrees: 0.02 },
};

/** 默认区划：江苏省（EXPERIENCE.md：初始加载 = 江苏省 320000 + 政务蓝） */
export const DEFAULT_ADCODE = '320000';
export const DEFAULT_REGION_NAME = '江苏省';
/** 级联固定三级插槽（省 / 市 / 区县；缺级时后位禁用，见 D-EXPERIENCE 缺级自适应） */
export const CASCADE_SLOT_COUNT = 3;
/** 自定义 GeoJSON 的本地登记键：文件未提供 6 位 properties.adcode 时使用（不冒充真实区划码） */
export const IMPORT_ADCODE_PLACEHOLDER = '000000';
/** 导入文件接受的后缀（EXPERIENCE.md：接受 .geojson / .json） */
export const IMPORT_ACCEPT = '.geojson,.json';
/** 区划 adcode 契约格式（contract.yaml §1 adcode.format）：只有符合时才作真实区划码回显 */
const ADCODE_PATTERN = /^\d{6}$/;
/** DataV 全国根 adcode（区划级别判定与根节点列表加载） */
const COUNTRY_ADCODE = '100000';
/** Windows 保留设备名：作为文件名会落盘失败或被系统改名（自定义数据的导出文件名兜底） */
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** 状态条「渲染中…」提示门限（EXPERIENCE.md：单次重渲染 > 300ms） */
const SLOW_RENDER_HINT_MS = 300;
/** 预设 Toast 文案（EXPERIENCE.md Voice and Microcopy） */
const presetAppliedText = (name: string): string => `已应用预设『${name}』`;

/** 存储键（仅 UI 偏好，不持久化任何效果配置） */
const STORAGE_KEYS = {
  theme: 'cbv-workbench:theme',
  inspectorCollapsed: 'cbv-workbench:inspector-collapsed',
} as const;

export interface CascadeSlotState {
  /** 该级可选节点（源顺序） */
  nodes: BoundaryNode[];
  /** 当前选中 adcode（空串 = 未选） */
  selected: string;
  /** 下级节点加载中（Select 显示 Spinner 并禁用） */
  loading: boolean;
  /** 数据不可用（区别于「无下级」） */
  failed: boolean;
}

export interface WorkbenchError {
  /** 中文原因（EXPERIENCE.md：类库英文错误由工作台转译） */
  message: string;
  /** CBV-xxx 错误码原文 */
  code: string;
  /** 库英文原文（title 提示，可追溯） */
  detail: string;
  /** 数据类错误才提供重试 */
  retry?: () => void;
}

export type ToastKind = 'success' | 'error';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

/** 数据源种类：DataV 行政区划 / 自定义 GeoJSON（E03-REQ-12 的两条等价入口） */
export type BoundarySourceKind = 'datav' | 'geojson';

interface WorkbenchState {
  /** 当前效果配置（控件唯一数据源；渲染成功的上次值见 lastEffective） */
  config: EffectConfig;
  /** 上一有效配置（CbvError 回滚目标） */
  lastEffective: EffectConfig;
  /** 当前预设标识（用户微调不改变它，直到下一次预设切换） */
  presetId: PresetId;
  boundary: NormalizedBoundary | null;
  adcode: string;
  name: string;
  vertexCount: number;
  /** 本轮 create / updateParams 耗时（ms） */
  renderMs: number;
  /** 区划数据加载中 */
  loadingRegion: boolean;
  /** 重渲染进行中（同步区间） */
  rendering: boolean;
  /** 慢渲染提示（> 300ms） */
  slowRendering: boolean;
  /** 至少成功渲染过一次（未渲染前只积累配置，不调 updateParams） */
  renderedOnce: boolean;
  theme: ThemeMode;
  immersive: boolean;
  /** 是否真的进入过浏览器全屏（Esc 退出全屏时同步退出沉浸） */
  enteredFullscreen: boolean;
  inspectorCollapsed: boolean;
  error: WorkbenchError | null;
  /** 级联数据不可用的空态文案 */
  cascadeError: string | null;
  slots: CascadeSlotState[];
  /** 级联当前路径（面包屑语义，供读数） */
  path: BoundaryNode[];
  /** 当前生效的数据源种类（决定「边界数据」Select 回显与级联可用性；两源不混用） */
  sourceKind: BoundarySourceKind;
  /** 当前生效的自定义 GeoJSON 文件名（Select 回显原文；区划名取其去扩展名） */
  importFileName: string;
  /** 导入面板的 GCJ-02 → WGS-84 开关（构造期权，默认关；AD-7） */
  importGcj02: boolean;
  /** 导入面板是否打开 */
  importOpen: boolean;
  /** 导出 Dialog 是否打开（E04：纯读取当前配置，不写 state、不调 renderer） */
  exportOpen: boolean;
  /** 导入解析 / 加载进行中（面板与状态条显示加载态） */
  importBusy: boolean;
  /** 导入失败信息（只在面板内联 + Toast 显示，不写 state.error） */
  importError: WorkbenchError | null;
  /** 状态条附加文案（零面要素空态；下一次成功渲染 / 导入 / 关面板时清除） */
  statusHint: string;
  toasts: ToastItem[];
}

/** 空态文案（EXPERIENCE.md：离线 / DataV 不可达统一口径） */
export const CASCADE_EMPTY_TEXT = '区划数据不可用。请检查网络，或导入本地 GeoJSON';

function emptySlot(): CascadeSlotState {
  return { nodes: [], selected: '', loading: false, failed: false };
}

export const state = reactive<WorkbenchState>({
  config: { ...DEFAULT_EFFECT_CONFIG },
  lastEffective: { ...DEFAULT_EFFECT_CONFIG },
  presetId: 'gov',
  boundary: null,
  adcode: DEFAULT_ADCODE,
  name: DEFAULT_REGION_NAME,
  vertexCount: 0,
  renderMs: 0,
  loadingRegion: false,
  rendering: false,
  slowRendering: false,
  renderedOnce: false,
  theme: 'light',
  immersive: false,
  enteredFullscreen: false,
  inspectorCollapsed: false,
  error: null,
  cascadeError: null,
  slots: Array.from({ length: CASCADE_SLOT_COUNT }, emptySlot),
  path: [],
  sourceKind: 'datav',
  importFileName: '',
  importGcj02: false,
  importOpen: false,
  exportOpen: false,
  importBusy: false,
  importError: null,
  statusHint: '',
  toasts: [],
});

// ---------------------------------------------------------------------------
// 数据源（唯一数据入口 BoundarySource；DataV 默认实现与自定义 GeoJSON 可替换，AD-5 / AD-14）
// ---------------------------------------------------------------------------
/** DataV 默认实现实例（切回 DataV 时复用；载荷与边界缓存由库负责） */
const datavSource = new DataVSource({ timeoutMs: 15000 });
/** 当前生效的数据源：区划加载一律经它，组件永不直连数据源 */
let source: BoundarySource = datavSource;
let renderer: BoundaryRenderer | null = null;

/** 图层显隐（顶部 / 伪墙体 / 底部）：视图状态，不进入导出配置（2026-12-14 用户改版） */
export const layerVisible = reactive<Record<BoundaryLayerId, boolean>>({
  top: true,
  wall: true,
  bottom: true,
});
const LAYER_IDS: readonly BoundaryLayerId[] = ['top', 'wall', 'bottom'];

/** 图层显隐开关：状态立即生效；渲染器就绪时同步到对应图元（未渲染时只记状态，首帧按状态建图元） */
export function setLayerVisible(layer: BoundaryLayerId, visible: boolean): void {
  layerVisible[layer] = visible;
  renderer?.setLayerVisible(layer, visible);
}

/** 同名渲染器单例（本模块是唯一持有方） */
function ensureRenderer(): BoundaryRenderer | null {
  if (renderer) return renderer;
  const sceneViewer = getViewer();
  if (!sceneViewer) return null;
  renderer = new BoundaryRenderer(sceneViewer.scene);
  // 新建实例按当前显隐状态初始化（画布清空后重建 / 换区划都沿用面板开关）
  for (const layer of LAYER_IDS) renderer.setLayerVisible(layer, layerVisible[layer]);
  return renderer;
}

// ---------------------------------------------------------------------------
// 错误转译（库报错英文 + CBV-xxx → 中文原因 + 行动建议，原文保留在 detail）
// ---------------------------------------------------------------------------
const CBV_REASONS: Readonly<Record<string, string>> = {
  'CBV-201': '区划节点加载失败，请检查网络后重试',
  'CBV-202': '区划数据加载失败，请检查网络后重试',
  'CBV-203': '该数据源不提供下级区划',
  'CBV-301': 'GeoJSON 解析失败，请检查文件格式',
  'CBV-302': '坐标超出 GCJ-02 转换适用范围',
  'CBV-400': '效果配置格式非法',
  'CBV-404': '效果配置包含未知字段',
  'CBV-405': '效果配置字段类型非法',
  'CBV-406': '效果配置字段取值非法',
  'CBV-410': '渲染器状态不允许该操作',
  'CBV-420': '边界数据形状非法',
};

export function describeError(error: unknown): { message: string; code: string; detail: string } {
  if (error instanceof CbvError) {
    return {
      message: CBV_REASONS[error.code] ?? '操作被类库拒绝',
      code: error.code,
      detail: error.message,
    };
  }
  const detail = error instanceof Error ? error.message : String(error);
  return { message: '操作失败，请稍后重试', code: 'CBV-000', detail };
}

// ---------------------------------------------------------------------------
// 偏好持久化（localStorage 只记 UI 偏好：主题 / 检查器收起 / 分区折叠）
// ---------------------------------------------------------------------------
function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 隐私模式下 localStorage 可能不可用：偏好降级为会话内，不影响功能
  }
}

function restorePreferences(): void {
  const theme = readStorage(STORAGE_KEYS.theme);
  if (theme === 'dark' || theme === 'light') state.theme = theme;
  state.inspectorCollapsed = readStorage(STORAGE_KEYS.inspectorCollapsed) === '1';
}

// ---------------------------------------------------------------------------
// 主题（UI 主题 + 底图同刻切换，效果色不受影响）
// ---------------------------------------------------------------------------
export function setTheme(theme: ThemeMode): void {
  state.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  writeStorage(STORAGE_KEYS.theme, theme);
  applyBaseMap(theme);
}

export function toggleTheme(): void {
  setTheme(state.theme === 'dark' ? 'light' : 'dark');
}

// ---------------------------------------------------------------------------
// 检查器收起（持久化；2026-12-14 起分区为静态分区，不再单独折叠）
// ---------------------------------------------------------------------------
export function toggleInspector(): void {
  state.inspectorCollapsed = !state.inspectorCollapsed;
  writeStorage(STORAGE_KEYS.inspectorCollapsed, state.inspectorCollapsed ? '1' : '0');
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------
let toastSeq = 0;
export function pushToast(kind: ToastKind, message: string): void {
  const id = ++toastSeq;
  state.toasts.push({ id, kind, message });
  // 不自动叠堆超过 3 条（DESIGN.md toast）
  if (state.toasts.length > 3) state.toasts.splice(0, state.toasts.length - 3);
  window.setTimeout(() => dismissToast(id), kind === 'success' ? 3000 : 5000);
}

export function dismissToast(id: number): void {
  const index = state.toasts.findIndex((toast) => toast.id === id);
  if (index >= 0) state.toasts.splice(index, 1);
}

// ---------------------------------------------------------------------------
// 配置提交：rAF 合并 + 计时 + CbvError 回滚
// ---------------------------------------------------------------------------
let pendingPatch: EffectConfigPatch | null = null;
let flushHandle: number | null = null;
/** 渲染执行中（同步重建期间新的变更只入队，结束后按帧再提交） */
let renderInFlight = false;
/** 上一轮「调参」渲染耗时（ms）：>300ms 时下一轮先亮「渲染中…」（不混入换区划 create 的耗时） */
let lastParamRenderMs = 0;
/** 本次 flush 成功后要回执的预设名（预设 Toast 只在真正提交成功后弹出） */
let pendingPresetName: string | null = null;
/** 预设提交失败时要回退的预设标识 */
let presetBeforeApply: PresetId | null = null;

/** 控件统一入口：立即乐观回显，按帧合并提交（无防抖门限，实时是 OKR-3 的体验要求） */
export function submitPatch(patch: EffectConfigPatch): void {
  const entries = Object.entries(patch);
  if (entries.length === 0) return;
  Object.assign(state.config, patch);
  pendingPatch = { ...(pendingPatch ?? {}), ...patch };
  scheduleFlush();
}

function scheduleFlush(): void {
  if (flushHandle !== null || renderInFlight) return;
  flushHandle = window.requestAnimationFrame(flushPatch);
}

function flushPatch(): void {
  flushHandle = null;
  if (renderInFlight) return;
  const patch = pendingPatch;
  pendingPatch = null;
  if (!patch) return;

  // 尚无成功渲染：只积累配置（F2 失败路径：等数据就绪后应用）
  if (!renderer || !state.renderedOnce) {
    state.lastEffective = { ...state.config };
    if (pendingPresetName) {
      pushToast('success', presetAppliedText(pendingPresetName));
      pendingPresetName = null;
      presetBeforeApply = null;
    }
    return;
  }

  renderInFlight = true;
  state.rendering = true;
  // 上一轮调参渲染 > 300ms 时，本轮先亮「渲染中…」——几何重建同步阻塞主线程，
  // 故分两阶段：先让状态条绘制一帧，再在下一任务里执行同步重算。
  state.slowRendering = lastParamRenderMs > SLOW_RENDER_HINT_MS;

  window.setTimeout(() => {
    const activeRenderer = renderer;
    if (!activeRenderer || !state.renderedOnce) {
      renderInFlight = false;
      state.rendering = false;
      state.slowRendering = false;
      if (pendingPatch) scheduleFlush();
      return;
    }
    const startedAt = performance.now();
    try {
      activeRenderer.updateParams(patch);
      state.renderMs = performance.now() - startedAt;
      lastParamRenderMs = state.renderMs;
      // 只把本轮已渲染的 patch 并入有效配置：同帧后到的变更尚在队列里，不能提前算作有效
      Object.assign(state.lastEffective, patch);
      state.error = null;
      if (pendingPresetName) {
        pushToast('success', presetAppliedText(pendingPresetName));
        pendingPresetName = null;
        presetBeforeApply = null;
      }
    } catch (error) {
      // 整 patch 拒绝：UI 数值回弹到上一有效配置（原子拒绝的载体侧表现）
      for (const key of Object.keys(patch)) {
        const field = key as keyof EffectConfig;
        state.config[field] = state.lastEffective[field];
      }
      if (presetBeforeApply) {
        state.presetId = presetBeforeApply;
        presetBeforeApply = null;
      }
      const info = describeError(error);
      state.error = { message: info.message, code: info.code, detail: info.detail };
      if (pendingPresetName) {
        pushToast('error', `预设应用失败：${info.message}（${info.code}）`);
        pendingPresetName = null;
      }
    } finally {
      renderInFlight = false;
      state.rendering = false;
      state.slowRendering = false;
      if (pendingPatch) scheduleFlush();
    }
  }, 0);
}

/** 字段级提交（组件用；字段名只来自 EFFECT_PARAM_METADATA 的键） */
export function submitFieldPatch(field: keyof EffectConfig, value: number | string | boolean): void {
  submitPatch({ [field]: value } as EffectConfigPatch);
}

/** 预设一键换装：整体替换配置（不弹确认框），成功后 Toast 回执 */
export function applyPreset(id: PresetId): void {
  const preset = getPreset(id);
  const previousPresetId = state.presetId;
  state.presetId = id;
  state.config = { ...preset.config };
  state.error = null;
  pendingPresetName = preset.name;
  presetBeforeApply = previousPresetId;
  if (!state.renderedOnce) {
    state.lastEffective = { ...state.config };
    pushToast('success', presetAppliedText(preset.name));
    pendingPresetName = null;
    presetBeforeApply = null;
    return;
  }
  pendingPatch = { ...presetPatch(preset) };
  scheduleFlush();
}

// ---------------------------------------------------------------------------
// 区划加载 / 三级级联
// ---------------------------------------------------------------------------
let regionGeneration = 0;
let cascadeGeneration = 0;

export interface RenderBoundaryOptions {
  /** 显式区划名：导入路径用文件名（去扩展名）优先于文件内 properties.name（E03-REQ-12） */
  name?: string;
  /** 区划级别：渲染前套用该级别的缓冲 / 墙体 / 南向偏移默认值（自定义 GeoJSON 可按 adcode 推断） */
  level?: BoundaryLevel;
}

/** 选择区划时套用级别对应的几何默认值（只改三项几何参数，颜色 / 扫光 / 遮罩等保持当前设置） */
function applyLevelShapeDefaults(level: BoundaryLevel): void {
  Object.assign(state.config, LEVEL_SHAPE_DEFAULTS[level]);
}

/** 6 位 adcode → 区划级别（国标尾码：省 xx0000 / 市 xxxx00 / 区县 xxxxxx；占位键不推断） */
function levelFromAdcode(adcode: string | undefined): BoundaryLevel | undefined {
  if (!adcode || !ADCODE_PATTERN.test(adcode) || adcode === IMPORT_ADCODE_PLACEHOLDER) return undefined;
  if (adcode === COUNTRY_ADCODE) return 'country';
  if (adcode.endsWith('0000')) return 'province';
  if (adcode.endsWith('00')) return 'city';
  return 'district';
}

/**
 * 唯一渲染路径（DataV 与自定义 GeoJSON 共用）：
 * create → 计时 → 回写 adcode/name/vertexCount/renderMs/renderedOnce/lastEffective → 清错 → 飞往。
 * 失败时抛出且不改动 state.boundary（由调用方决定错误落点：内联错误条 / 导入面板）。
 */
function renderBoundary(
  boundary: NormalizedBoundary,
  fallbackName?: string,
  options: RenderBoundaryOptions = {},
): void {
  const activeRenderer = ensureRenderer();
  if (!activeRenderer) throw new Error('Cesium Viewer 尚未就绪');
  // 按区划级别套用缓冲 / 墙体 / 南向偏移默认值，再以最终配置创建
  if (options.level) applyLevelShapeDefaults(options.level);
  const startedAt = performance.now();
  activeRenderer.create(boundary, state.config);
  const renderMs = performance.now() - startedAt;

  state.boundary = boundary;
  state.adcode = boundary.adcode ?? state.adcode;
  state.name = options.name ?? boundary.name ?? fallbackName ?? state.adcode;
  state.vertexCount = countBoundaryVertices(boundary);
  state.renderMs = renderMs;
  state.renderedOnce = true;
  state.lastEffective = { ...state.config };
  state.error = null;
  state.cascadeError = null;
  state.statusHint = '';
  // 2026-12-15 用户改版：取景为正俯视，并按当前抬升 / 缓冲反算高度，保证整个区域完整显示
  flyToBbox(boundaryBbox(boundary), {
    liftHeightMeters: state.config.liftHeightMeters,
    bufferMeters: state.config.bufferMeters,
  });
}

/**
 * 加载并渲染一个 adcode（每级选中即 load + create + 相机飞往）。
 * @returns 是否成功渲染（失败保留上一有效场景）
 */
export async function loadRegion(adcode: string, fallbackName?: string, level?: BoundaryLevel): Promise<boolean> {
  const generation = ++regionGeneration;
  state.loadingRegion = true;
  try {
    const boundary = await source.load(adcode);
    if (generation !== regionGeneration) return false; // 已被更新的选择取代
    renderBoundary(boundary, fallbackName, { level: level ?? levelFromAdcode(boundary.adcode ?? adcode) });
    return true;
  } catch (error) {
    if (generation !== regionGeneration) return false;
    const info = describeError(error);
    state.error = {
      message: info.message,
      code: info.code,
      detail: info.detail,
      retry: () => {
        void loadRegion(adcode, fallbackName, level);
      },
    };
    return false;
  } finally {
    if (generation === regionGeneration) state.loadingRegion = false;
  }
}

/**
 * 清空当前区划选择与画布：回到「请选择区划」空态（切回 DataV 行政区划时使用）。
 *
 * 只清渲染结果与级联选择，不动效果配置 / 预设 / 主题；渲染器实例随画布一起销毁并置空，
 * 下一次渲染由 ensureRenderer 新建实例（destroyed 实例不可复用，AD-4）。
 * 代际 +1 使在途的区划 / 级联请求作废，await 返回后不得回填旧状态。
 */
export function clearRegionSelection(): void {
  regionGeneration += 1;
  cascadeGeneration += 1;
  // 丢弃尚未提交的调参帧：配置仍留在 state.config，等下一次渲染一并带上
  if (flushHandle !== null) {
    window.cancelAnimationFrame(flushHandle);
    flushHandle = null;
  }
  pendingPatch = null;

  if (renderer) {
    renderer.destroy();
    renderer = null;
  }
  state.boundary = null;
  state.adcode = '';
  state.name = '';
  state.vertexCount = 0;
  state.renderMs = 0;
  state.renderedOnce = false;
  state.loadingRegion = false;
  state.error = null;
  state.statusHint = '';
  state.slowRendering = false;
  state.path = [];
  // 级联三级一起置空：DataV 生效后由 bootstrapCascade 重新装载省级列表
  for (const slot of state.slots) {
    slot.nodes = [];
    slot.selected = '';
    slot.loading = false;
    slot.failed = false;
  }
  state.cascadeError = null;
}

// ---------------------------------------------------------------------------
// 自定义 GeoJSON 导入（E03-REQ-12/13/14；AD-14 唯一数据入口 / AD-7 默认关）
// ---------------------------------------------------------------------------
/** 导入序号：只用于「导入中」标志的归属判定（与区划代际分开，避免被级联取代后退不回） */
let importSeq = 0;
/** 导入会话号：关闭面板 / 新一次导入即失效，使在途导入不再换源、渲染或改状态 */
let importSession = 0;
/** 打开导入面板（Select 的「导入自定义 GeoJSON…」是命令项，不是数据源） */
export function openImportDialog(): void {
  state.importOpen = true;
  state.importError = null;
  // AD-7 / E02 约定：GCJ-02 开关默认关；每次打开面板回到默认态（构造期权，改开关需重新导入）
  state.importGcj02 = false;
}

/** 关闭导入面板（待选文件在组件内，随面板销毁，不进入数据源状态） */
export function closeImportDialog(): void {
  state.importOpen = false;
  state.importError = null;
  state.importGcj02 = false;
  state.statusHint = '';
  // 会话失效：取消即真的取消，在途导入不得再换源 / 渲染 / 强制关面板
  importSession += 1;
}

/** 面板内 GCJ-02 → WGS-84 开关：改动只影响下一次导入（gcj02 是构造期权，必须新建实例） */
export function setImportGcj02(enabled: boolean): void {
  state.importGcj02 = enabled;
}

/** 导入失败只落在面板内联 + Toast（不写 state.error：后者语义是「当前区划数据出问题」） */
function pushImportError(message: string, code: string, detail: string): void {
  state.importError = { message, code, detail };
  pushToast('error', `${message}（${code}）`);
}

/**
 * 导入一份自定义 GeoJSON 并渲染（E03-REQ-12/13/14）。
 *
 * 顺序：JSON.parse（CBV-301）→ 取唯一面要素（零面 → 未检出有效面要素；多个 → 一个文件只支持单个边界对象，
 * 均 CBV-420 且不调 source）→ GeoJsonSource.fromGeoJson（gcj02 构造期权）→ load（CBV-420 / CBV-302）
 * → renderBoundary。任一步失败：画布保留导入前的区划与配置，面板内联错误 + Toast；成功后才替换数据源。
 */
export async function importGeoJsonFile(file: File): Promise<void> {
  const generation = ++regionGeneration;
  const importId = ++importSeq;
  const session = ++importSession;
  // 开关是构造期权：入口快照。await 期间面板可能被关闭并把开关复位为关，
  // 晚读会静默丢掉用户勾选的 GCJ-02
  const gcj02 = state.importGcj02;
  const aborted = (): boolean => session !== importSession || generation !== regionGeneration;
  state.loadingRegion = true;
  state.importBusy = true;
  state.importError = null;
  state.statusHint = '';
  try {
    const text = await file.text();
    if (aborted()) return;

    const geo = parseImportJson(text);
    const pick = pickFaceFeature(geo);
    // 零面前置判定：不把「未检出面要素」伪装成库的注入路径错误，也不清空画布（EXPERIENCE 空态）
    if (pick.count === 0) {
      state.statusHint = '未检出有效面要素';
      pushImportError(
        '未检出有效面要素',
        'CBV-420',
        'The imported file contains no Polygon or MultiPolygon feature.',
      );
      return;
    }
    // 多面要素 = 多个边界对象：不做静默截断（否则渲染顶点数少于文件，违反 INV-1）
    if (pick.count > 1) {
      pushImportError(
        '一个文件只支持单个边界对象',
        'CBV-420',
        `The imported file contains ${pick.count} Polygon/MultiPolygon features; ` +
          'one boundary object per file is supported.',
      );
      return;
    }

    const entry = pick.entry;
    const adcode = resolveImportAdcode(entry);
    // gcj02 是构造选项（contract.yaml §7）：开关变了必须新建实例，绝不改已有实例
    const nextSource = GeoJsonSource.fromGeoJson(entry, {
      adcode,
      gcj02,
    });
    const boundary = await nextSource.load(adcode);
    if (aborted()) return;

    const fileName = file.name;
    // 渲染成功后才替换数据源与状态：失败不触碰导入前的区划、配置与数据源
    renderBoundary(boundary, fileName, {
      name: stripFileExtension(fileName),
      level: levelFromAdcode(boundary.adcode ?? adcode),
    });
    source = nextSource;
    state.sourceKind = 'geojson';
    state.importFileName = fileName;
    state.importError = null;
    state.importOpen = false;
  } catch (error) {
    if (aborted()) return;
    const info = describeError(error);
    pushImportError(info.message, info.code, info.detail);
  } finally {
    if (generation === regionGeneration) state.loadingRegion = false;
    if (importId === importSeq) state.importBusy = false;
  }
}

/**
 * 切回 DataV 行政区划（E03-REQ-12；2026-12 用户改版）：
 * 数据源立即换回 DataV，并把区划与画布一起置空（清空三级选择、回到「请选择区划」空态）——
 * 不再自动恢复 / 重渲染上次 DataV 区划，由用户在「区域设置 → 区划」里重新选择。
 * 省级列表随清空重建（DataV 载荷有缓存，命中时零网络）。
 */
export function switchToDataV(): void {
  if (state.sourceKind === 'datav') return;
  closeImportDialog(); // 关掉导入面板并作废在途导入（取消即真的取消）
  source = datavSource;
  state.sourceKind = 'datav';
  state.importFileName = '';
  clearRegionSelection();
  void bootstrapCascade();
}

/** 文件名去扩展名（E03-REQ-12：导入成功以文件名作区划名） */
function stripFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/** 读取文本 → GeoJSON 对象；不可解析即 CBV-301（库英文原因保留在 detail，码位原文字面保留） */
function parseImportJson(text: string): unknown {
  const body = text.replace(/^\uFEFF/, '');
  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CbvError('CBV-301', `GeoJSON parse failed: ${reason}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 面要素拾取结果：`entry` 仅在恰好一个面要素时非空（整份文件作为一个导入单元） */
interface FaceFeaturePick {
  /** 唯一面要素（Feature 或裸 Polygon / MultiPolygon 几何）；0 个或多个时为 null */
  entry: unknown;
  /** 面要素个数：0 = 未检出；>1 = 多个边界对象 */
  count: number;
}

/**
 * 从解析结果取出唯一的面要素（E03-REQ-12 / INV-1）：
 * - FeatureCollection：只看 Polygon / MultiPolygon feature，标注点 / 线等非面要素丢弃；
 * - Feature / 裸几何根：自身即面要素。
 * 恰好一个才可交付——多于一个是多个边界对象，不做静默截断（否则渲染顶点数少于文件）。
 */
function pickFaceFeature(geo: unknown): FaceFeaturePick {
  if (!isRecord(geo)) return { entry: null, count: 0 };
  const isFaceGeometry = (geometry: unknown): boolean =>
    isRecord(geometry) && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon');
  if (geo.type === 'FeatureCollection') {
    if (!Array.isArray(geo.features)) return { entry: null, count: 0 };
    const faces = geo.features.filter((feature) => isRecord(feature) && isFaceGeometry(feature.geometry));
    return { entry: faces.length === 1 ? faces[0] : null, count: faces.length };
  }
  if (geo.type === 'Feature') {
    return isFaceGeometry(geo.geometry) ? { entry: geo, count: 1 } : { entry: null, count: 0 };
  }
  if (geo.type === 'Polygon' || geo.type === 'MultiPolygon') return { entry: geo, count: 1 };
  return { entry: null, count: 0 };
}

/**
 * 导入键：优先面要素内 6 位 properties.adcode（徽章显示该码），否则用 '000000' 作本地登记键
 * （徽章显示「自定义」——不把占位键当真实区划码展示）。
 */
function resolveImportAdcode(entry: unknown): string {
  if (!isRecord(entry) || entry.type !== 'Feature') return IMPORT_ADCODE_PLACEHOLDER;
  const properties = entry.properties;
  if (!isRecord(properties)) return IMPORT_ADCODE_PLACEHOLDER;
  const raw = properties.adcode;
  if (raw === undefined || raw === null) return IMPORT_ADCODE_PLACEHOLDER;
  const adcode = String(raw);
  return ADCODE_PATTERN.test(adcode) ? adcode : IMPORT_ADCODE_PLACEHOLDER;
}

// ---------------------------------------------------------------------------
// 导出配置（E04-REQ-01/02/03/04/05/06/07；F1 步骤 7）
// 纯读取：导出函数只读 state，不改 config / lastEffective，也不调 renderer（AD-4）——
// 导出期间不存在渲染与状态漂移，画布与配置保持原样。
// 字段全额来自 state.config（DEFAULT_EFFECT_CONFIG + EFFECT_PARAM_METADATA 单一来源，AD-8）：
// 不裁剪、不改名、不额外塞 adcode / name（未知字段会以 CBV-404 拒绝）。
// ---------------------------------------------------------------------------
/** 打开导出 Dialog（只翻开关，不生成快照——快照由 Dialog 打开时取，保证展示/复制/下载同源） */
export function openExportDialog(): void {
  state.exportOpen = true;
}

/** 关闭导出 Dialog（关闭不改配置：再次打开内容一致） */
export function closeExportDialog(): void {
  state.exportOpen = false;
}

/** 当前配置 JSON 原文：展示、复制、下载三处共用同一份文本 */
export function exportConfigJson(): string {
  return JSON.stringify(state.config, null, 2);
}

/**
 * 下载文件名 `<adcode>.boundary.json`（E04-REQ-04/06）。
 * `state.adcode` 为 6 位真实区划码时直接用；自定义 GeoJSON 的占位键 `000000` 不冒充真实区划码，
 * 改用当前区划名（去空白与路径 / 文件名非法字符）。
 */
export function exportFileName(): string {
  if (ADCODE_PATTERN.test(state.adcode) && state.adcode !== IMPORT_ADCODE_PLACEHOLDER) {
    return `${state.adcode}.boundary.json`;
  }
  // 自定义数据用区划名：去空白 / 非法字符 / 控制字符，并避开 Windows 保留设备名（con、nul、com1 …）
  const safeName = state.name
    .replace(/[\s/\\:*?"<>|]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '');
  const usable = WINDOWS_RESERVED_NAME.test(safeName) ? '' : safeName;
  return `${usable || 'boundary'}.boundary.json`;
}

/**
 * 接入代码（E04-REQ-02/07）：按当前数据源与当前区划生成 ≤10 行 TypeScript 接入示例。
 *
 * 纯读取（与 exportConfigJson 同口径）：只读 state，不改配置、不调 renderer，导出期间无状态漂移。
 * - 只经 `cesium-boundary-25d` 公开面（BoundaryRenderer / DataVSource / GeoJsonSource / EffectConfig），
 *   不出现 `src/` 内部路径；渲染仍是一次 `create`（AD-4 三操作）。
 * - 第 3 行 `import config from './<文件名>'` 直连 4.1 的下载物：26 键内联必超 10 行，
 *   故不内联配置——「导出 → 接入」闭环就落在这一行。
 * - 两种骨架：DataV 直接 `load(adcode)`；自定义 GeoJSON 用 `GeoJsonSource.fromGeoJson(geo, { adcode })`，
 *   adcode 取导入登记键（占位键 000000 不冒充真实区划码），文件名规则复用 exportFileName()。
 * - 内容随当前区划与数据源变化（REQ-06 口径），行数恒定 ≤10（含空行）。
 */
export function exportIntegrationCode(): string {
  // 第 3 行文件名 = 「下载 .json」的产物（真实区划码用 `<adcode>.boundary.json`，自定义数据取区划名）
  const fileName = exportFileName();
  // 文件名规则允许单引号（Windows 合法字符）：在示例里转义，避免生成语法不合法的 import
  const importPath = fileName.replace(/'/g, "\\'");
  // 自定义数据这里是导入登记键（6 位 properties.adcode 或占位键 000000），与数据源 entries 的键一致
  // 切回 DataV 后区划可能已置空：示例用默认区划兜底（导出只读配置，不影响画布）
  const adcode = state.adcode || DEFAULT_ADCODE;
  if (state.sourceKind === 'geojson') {
    // gcj02 是构造期权、记在实例上（AD-18）：示例必须带出当前源的真实取值，
    // 否则用户导入时勾过的 GCJ-02→WGS-84 会在粘贴后丢掉，画布与示例效果不一致
    const gcj02 = source instanceof GeoJsonSource ? source.gcj02 : false;
    // 自定义 GeoJSON 骨架：数据在宿主内存里，`geo` 与 `adcode` 就地说明，不冒充真实区划码
    return [
      "import { Viewer } from 'cesium';",
      "import { BoundaryRenderer, GeoJsonSource, type EffectConfig } from 'cesium-boundary-25d';",
      `import config from './${importPath}';`,
      '',
      'const geo = {}; // ← 换成你的 GeoJSON（Feature / Polygon / MultiPolygon）',
      `const adcode = '${adcode}'; // 导入登记键（自定义数据未必是真实区划码）`,
      "const viewer = new Viewer('cesiumContainer');",
      `const boundary = await GeoJsonSource.fromGeoJson(geo, { adcode${gcj02 ? ', gcj02: true' : ''} }).load(adcode);`,
      'new BoundaryRenderer(viewer.scene).create(boundary, config as EffectConfig);',
    ].join('\n');
  }
  // DataV 行政区划骨架：adcode 即六位区划码，边界经 BoundarySource 默认实现取回
  return [
    "import { Viewer } from 'cesium';",
    "import { BoundaryRenderer, DataVSource, type EffectConfig } from 'cesium-boundary-25d';",
    `import config from './${importPath}';`,
    '',
    "const viewer = new Viewer('cesiumContainer');",
    'const renderer = new BoundaryRenderer(viewer.scene);',
    `const boundary = await new DataVSource().load('${adcode}'); // 规范化边界，顶点保真`,
    'renderer.create(boundary, config as EffectConfig); // 导出的配置即当前效果',
  ].join('\n');
}

/** 启动时装载全国根下级（省级列表） */
async function bootstrapCascade(): Promise<void> {
  // 两源不混用：级联节点只属于 DataV（自定义 GeoJSON 不提供同级节点）
  if (state.sourceKind !== 'datav') return;
  const generation = ++cascadeGeneration;
  const slot = state.slots[0];
  slot.loading = true;
  slot.failed = false;
  state.cascadeError = null;
  try {
    const provinces = await source.loadNodes(COUNTRY_ADCODE);
    // 与 loadChildren 同口径：导入抢先成功后不得再写 slots / cascadeError（否则出现无效的重试按钮）
    if (generation !== cascadeGeneration || state.sourceKind !== 'datav') return;
    fillSlot(0, provinces);
    state.cascadeError = provinces.length === 0 ? CASCADE_EMPTY_TEXT : null;
  } catch (error) {
    if (generation !== cascadeGeneration || state.sourceKind !== 'datav') return;
    slot.nodes = [];
    slot.selected = '';
    slot.failed = true;
    state.cascadeError = CASCADE_EMPTY_TEXT;
    const info = describeError(error);
    state.error = {
      message: info.message,
      code: info.code,
      detail: info.detail,
      retry: () => {
        void bootstrapCascade();
      },
    };
  } finally {
    if (generation === cascadeGeneration) slot.loading = false;
  }
}

function fillSlot(index: number, nodes: BoundaryNode[]): void {
  const slot = state.slots[index];
  if (!slot) return;
  slot.nodes = [...nodes];
  slot.selected = '';
  slot.loading = false;
  slot.failed = false;
}

function resetSlot(index: number): void {
  fillSlot(index, []);
}

/** 载入某节点的下级（缺级自适应：区县级不再请求） */
async function loadChildren(index: number, node: BoundaryNode, generation: number): Promise<void> {
  // 两源不混用：自定义 GeoJSON 生效期间不请求 DataV 节点（切回 DataV 才恢复）
  if (state.sourceKind !== 'datav') return;
  const nextIndex = index + 1;
  if (nextIndex >= state.slots.length) return;
  // 区县级已是末级：直接禁用，不制造一次注定空结果的往返
  if (node.level === 'district' && node.childrenNum <= 0) {
    resetSlot(nextIndex);
    return;
  }
  const slot = state.slots[nextIndex];
  slot.loading = true;
  slot.failed = false;
  slot.nodes = [];
  slot.selected = '';
  try {
    const children = await source.loadNodes(node.adcode);
    if (generation !== cascadeGeneration || state.sourceKind !== 'datav') return;
    fillSlot(nextIndex, children);
  } catch (error) {
    if (generation !== cascadeGeneration || state.sourceKind !== 'datav') return;
    slot.nodes = [];
    slot.selected = '';
    slot.failed = true;
    const info = describeError(error);
    state.error = {
      message: info.message,
      code: info.code,
      detail: info.detail,
      retry: () => {
        void loadChildren(index, node, ++cascadeGeneration);
      },
    };
  } finally {
    if (generation === cascadeGeneration) slot.loading = false;
  }
}

/** 级联选择（省 / 市 / 区县任一级）：渲染该区划并装载其下级 */
export async function selectCascadeSlot(slotIndex: number, adcode: string): Promise<void> {
  // 两源不混用：自定义 GeoJSON 生效时级联禁用（此处早退兜底，防 UI 之外的误调）
  if (state.sourceKind !== 'datav') return;
  const slot = state.slots[slotIndex];
  if (!slot || !adcode) return;
  const node = slot.nodes.find((item) => item.adcode === adcode);
  if (!node) return;
  const generation = ++cascadeGeneration;
  slot.selected = adcode;
  for (let index = slotIndex + 1; index < state.slots.length; index++) resetSlot(index);
  state.error = null;

  const rendered = await loadRegion(node.adcode, node.name, node.level);
  if (generation !== cascadeGeneration) return;
  if (!rendered) {
    // 失败回弹：选择器不显示一个并未渲染成功的区划
    slot.selected = '';
    return;
  }
  state.path = [...state.path.slice(0, slotIndex), node];
  void loadChildren(slotIndex, node, generation);
}

/** 检查器内联错误条重试（数据类错误） */
export function retryLastError(): void {
  state.error?.retry?.();
}

// ---------------------------------------------------------------------------
// 视图 / 沉浸预览
// ---------------------------------------------------------------------------
export function resetView(): void {
  const bbox: BoundaryBbox | null = state.boundary ? boundaryBbox(state.boundary) : null;
  resetCamera(bbox, {
    liftHeightMeters: state.config.liftHeightMeters,
    bufferMeters: state.config.bufferMeters,
  });
}

export function setImmersive(on: boolean): void {
  if (state.immersive === on) return;
  state.immersive = on;
  if (on) {
    state.enteredFullscreen = true;
    document.documentElement.requestFullscreen?.().catch(() => {
      // 浏览器拒绝全屏授权：仅隐藏 HUD（窗口内沉浸），不弹错误
      state.enteredFullscreen = false;
    });
  } else if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
    state.enteredFullscreen = false;
  }
}

/** 浏览器全屏被 Esc / 系统退出时，同步退出沉浸预览 */
export function syncImmersiveWithFullscreen(): void {
  if (!document.fullscreenElement && state.immersive && state.enteredFullscreen) {
    state.immersive = false;
    state.enteredFullscreen = false;
  }
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------
/** 启动工作台：偏好 → Viewer → 渲染器 → 级联 + 默认区划 */
export async function startWorkbench(container: HTMLElement): Promise<void> {
  restorePreferences();
  if (state.theme === 'dark') document.documentElement.classList.add('dark');
  initViewer(container, state.theme);
  ensureRenderer();

  // 仅开发态验收钩子（不进入生产构建）：读取场景图元 / 影像层与当前状态，便于人工核对 INV-1 与 OKR-3；
  // 导入相关动作一并暴露，供浏览器实测「导入 / 开关 / 非法文件 / 切回」四条路径
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__CBV_WORKBENCH__ = {
      state,
      getViewer,
      getRenderer: () => renderer,
      getSource: () => source,
      submitPatch,
      importGeoJsonFile,
      switchToDataV,
      clearRegionSelection,
      openImportDialog,
      closeImportDialog,
      setImportGcj02,
      openExportDialog,
      closeExportDialog,
      exportConfigJson,
      exportFileName,
      exportIntegrationCode,
    };
  }

  const cascadeReady = bootstrapCascade();
  const regionReady = loadRegion(DEFAULT_ADCODE, DEFAULT_REGION_NAME, 'province');
  await Promise.allSettled([cascadeReady, regionReady]);

  // 默认区划在省级列表中定位，并预取其市级列表（EXPERIENCE.md 首次加载态）
  const jiangsu = state.slots[0].nodes.find((node) => node.adcode === DEFAULT_ADCODE);
  if (jiangsu) {
    state.slots[0].selected = DEFAULT_ADCODE;
    state.path = [jiangsu];
    void loadChildren(0, jiangsu, ++cascadeGeneration);
  }
}

/** 停止工作台：取消待提交帧、销毁渲染器与 Viewer（图元生命周期归渲染器） */
export function stopWorkbench(): void {
  if (flushHandle !== null) {
    window.cancelAnimationFrame(flushHandle);
    flushHandle = null;
  }
  pendingPatch = null;
  renderInFlight = false;
  lastParamRenderMs = 0;
  renderer?.destroy();
  renderer = null;
  state.renderedOnce = false;
  // 数据源回到 DataV 基线：重新挂载（HMR / 重进页面）不沿用上一次会话的导入结果
  source = datavSource;
  state.sourceKind = 'datav';
  state.importFileName = '';
  state.importOpen = false;
  state.exportOpen = false;
  state.importBusy = false;
  state.importError = null;
  state.importGcj02 = false;
  state.statusHint = '';
  destroyViewer();
}

/** 预设列表（组件只读；不在此重复定义预设本体） */
export { PRESETS };
