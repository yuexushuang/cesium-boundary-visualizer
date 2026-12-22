<script setup lang="ts">
/**
 * 左侧属性检查器（DESIGN.md inspector-panel）：
 * 品牌头（标题 + 收起/展开）→ 区划名 + adcode 徽章 → 内联错误条 → 效果预设行 →
 * 七个纵向静态分区（区域设置 / 顶部 / 伪墙体 / 底部 / 边界扫光 / 区域内部扫光 / 其他）→ 状态条。
 * 分区标题为浅色底带（2026-12-14 用户改版：分区不再折叠，标题常驻）。
 * 参数型分区不再显示 几何 / 材质 / 轮廓 分组标签（2026-12-14 用户改版）；
 * 「其他」收拢低频配置（影像与遮罩 / 合规附图）；遮挡裁剪固定开启、不提供控件。
 *
 * 收起 = 面板在高度方向收起：标题栏（品牌头）常驻、面板宽度不变，主体收起后再点展开。
 * 面板本身始终与品牌头同宽，不再有独立的顶部品牌胶囊。
 *
 * 参数字段与默认值来自库导出的 EffectConfig / DEFAULT_EFFECT_CONFIG；
 * 标签、单位、范围、步长由本应用的 effect-metadata 提供：分区只决定分组归属，
 * 控件种类由默认值类型推导，UI 不自造字段名。
 */
import { computed } from 'vue';
import { AlertCircle, ChevronDown, Hexagon, PanelLeftClose, PanelLeftOpen, RefreshCw } from 'lucide-vue-next';
import { DEFAULT_EFFECT_CONFIG, type EffectConfig } from 'cesium-boundary-25d';
import { EFFECT_PARAM_METADATA } from '../effect-metadata';
import BoundarySourceSelect from './BoundarySourceSelect.vue';
import CascadeSelectors from './CascadeSelectors.vue';
import ColorRow from './ColorRow.vue';
import PlaybackRow from './PlaybackRow.vue';
import SegmentedControl from './SegmentedControl.vue';
import SliderRow from './SliderRow.vue';
import StatusStrip from './StatusStrip.vue';
import SwitchRow from './SwitchRow.vue';
import { PRESETS, getPreset, type PresetId } from '../state/presets';
import {
  IMPORT_ADCODE_PLACEHOLDER,
  applyPreset,
  layerVisible,
  retryLastError,
  setLayerVisible,
  state,
  submitFieldPatch,
  toggleInspector,
} from '../state/workbench-store';

/** 头部区划名：切回 DataV 后区划被置空，显示占位文案而不是空白 */
const displayName = computed(() => state.name || '未选择区划');
/** 头部徽章：自定义 GeoJSON 未带 6 位 adcode 时显示「自定义」，不把占位键当真实区划码展示 */
const badgeText = computed(() => (state.adcode === IMPORT_ADCODE_PLACEHOLDER ? '自定义' : state.adcode));
/** 徽章提示：标明当前边界来源；占位键同样视为自定义来源 */
const badgeTitle = computed(() =>
  state.sourceKind === 'geojson' || state.adcode === IMPORT_ADCODE_PLACEHOLDER
    ? '来源：自定义 GeoJSON 导入'
    : '来源：DataV 行政区划',
);

type ParamField = keyof EffectConfig;
type ControlKind = 'number' | 'color' | 'boolean' | 'enum';

interface ParamGroup {
  /** 分组小标题（可省略：参数型分区不再显示 几何 / 材质 / 轮廓 等分组标签） */
  title?: string;
  /** 由 metadata 驱动的字段行（顺序即视觉顺序） */
  fields?: ParamField[];
  /** 非 schema 字段的自定义分组（边界数据 / 区划级联 / 合规占位 / 扫光播放） */
  custom?: 'source' | 'cascade' | 'compliance' | 'playback' | 'playbackInner';
  /** 仅 DataV 数据源生效时显示（自定义 GeoJSON 生效时整组隐藏，2026-12-14 用户改版） */
  datavOnly?: boolean;
}

interface SectionDef {
  id: string;
  title: string;
  groups: ParamGroup[];
  /**
   * 分区头右侧开关（2026-12-14 用户改版）：
   * - 'sweep'：绑定 schema 的 sweepEnabled（边界扫光启停）；
   * - 'innerSweep'：绑定 schema 的 innerSweepEnabled（区域内部扫光启停，v1.1）；
   * - 'top' / 'wall' / 'bottom'：调用 BoundaryRenderer.setLayerVisible 隐藏对应图层（视图状态）。
   * 关闭后该分区内的配置项整体不可交互（inert + 半透明）。
   */
  toggle?: 'sweep' | 'innerSweep' | 'top' | 'wall' | 'bottom';
}

/**
 * 七个分区与分组归属（DESIGN.md inspector-panel）：
 * 参数型分区（顶部 / 伪墙体 / 底部 / 边界扫光 / 区域内部扫光）不显示分组标签，
 * 只有「区域设置」「其他」保留分组小标题（边界数据 / 区划 / 影像与遮罩 / 合规附图）。
 */
const SECTIONS: SectionDef[] = [
  {
    id: 'region',
    title: '区域设置',
    groups: [
      { title: '边界数据', custom: 'source' },
      { title: '区划', custom: 'cascade', datavOnly: true },
    ],
  },
  {
    id: 'top',
    title: '顶部',
    toggle: 'top',
    groups: [
      {
        fields: ['liftHeightMeters', 'bufferMeters', 'topColor', 'topOutlineColor', 'topOutlineWidthPixels'],
      },
    ],
  },
  {
    id: 'wall',
    title: '伪墙体',
    toggle: 'wall',
    groups: [{ fields: ['wallThicknessDegrees', 'wallColor'] }],
  },
  {
    id: 'bottom',
    title: '底部',
    toggle: 'bottom',
    groups: [
      // 南向偏移（底面偏移关系）归入底部（2026-12-14 用户改版）；
      // 2026-12-15 用户改版：底面外露边线升格为配置项——外边线颜色 / 外边线宽度
      { fields: ['southOffsetDegrees', 'bottomColor', 'bottomOutlineColor', 'bottomOutlineWidthPixels'] },
    ],
  },
  {
    // 2026-12-14 用户改版：「动态扫光」更名「边界扫光」；开关在分区头，绑定 sweepEnabled
    id: 'sweep',
    title: '边界扫光',
    toggle: 'sweep',
    groups: [{ custom: 'playback' }, { fields: ['sweepColor'] }],
  },
  {
    // 2026-12-14 新增（v1.1）：区域内部扫光——与边界扫光同构的独立参数域
    id: 'innerSweep',
    title: '区域内部扫光',
    toggle: 'innerSweep',
    // 2026-12-15 用户改版：内部扫光新增边线宽度设置（innerSweepLineWidth）
    groups: [{ custom: 'playbackInner' }, { fields: ['innerSweepColor', 'innerSweepLineWidth'] }],
  },
  {
    // 低频配置统一收到最后：影像与遮罩 / 合规附图（2026-12-14 用户改版）
    id: 'other',
    title: '其他',
    groups: [
      // 遮挡裁剪（clipOcclusion）固定开启，不提供控件（2026-12-14 用户改版：关掉整个效果就不对）
      { title: '影像与遮罩', fields: ['enableImageryClip', 'showInnerMask', 'innerMaskColor', 'showOuterMask', 'outerMaskColor'] },
      // 2026-12-15 用户改版：合规附图（九段线 / 南海附图）本版暂不实现，先隐藏该分组
    ],
  },
];

/** 分区当前是否启用（边界 / 内部扫光读对应 schema 开关，图层分区读显隐状态） */
function sectionEnabled(section: SectionDef): boolean {
  if (section.toggle === 'sweep') return state.config.sweepEnabled;
  if (section.toggle === 'innerSweep') return state.config.innerSweepEnabled;
  if (section.toggle) return layerVisible[section.toggle];
  return true;
}

/** 分区头开关：扫光分区提交对应 schema 开关；顶部 / 伪墙体 / 底部切换对应图层显隐 */
function onSectionToggle(section: SectionDef, event: Event): void {
  const on = (event.target as HTMLInputElement).checked;
  if (section.toggle === 'sweep') {
    submitFieldPatch('sweepEnabled', on);
    return;
  }
  if (section.toggle === 'innerSweep') {
    submitFieldPatch('innerSweepEnabled', on);
    return;
  }
  if (section.toggle) setLayerVisible(section.toggle, on);
}

/** 控件种类由默认值类型 + 元数据枚举推导（AD-8：UI 不自造字段类型） */
function kindOf(field: ParamField): ControlKind {
  const value = DEFAULT_EFFECT_CONFIG[field];
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return EFFECT_PARAM_METADATA[field].enum ? 'enum' : 'number';
  return 'color';
}

function metaOf(field: ParamField) {
  return EFFECT_PARAM_METADATA[field];
}

function numberValue(field: ParamField): number {
  return state.config[field] as number;
}

function stringValue(field: ParamField): string {
  return state.config[field] as string;
}

function booleanValue(field: ParamField): boolean {
  return state.config[field] as boolean;
}

function patchField(field: ParamField, value: number | string | boolean): void {
  submitFieldPatch(field, value);
}

function onPresetChange(event: Event): void {
  applyPreset((event.target as HTMLSelectElement).value as PresetId);
}
</script>

<template>
  <aside
    class="glass-panel hud-el absolute left-4 top-4 z-10 flex max-h-[calc(100vh-32px)] w-80 flex-col rounded-2xl"
    aria-label="效果配置检查器"
  >
    <!-- 品牌头：与右胶囊同高（h-12），标题占满面板宽度，右侧为收起 / 展开 -->
    <div
      class="flex h-12 shrink-0 items-center gap-2 px-4"
      :class="state.inspectorCollapsed ? '' : 'border-b border-black/5 dark:border-white/10'"
    >
      <div class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10">
        <Hexagon class="h-4 w-4 text-primary" :stroke-width="1.75" aria-hidden="true" />
      </div>
      <span class="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">
        Cesium 边界效果工作台
      </span>
      <button
        type="button"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-400 dark:hover:bg-white/10"
        :title="state.inspectorCollapsed ? '展开检查器' : '收起检查器'"
        :aria-label="state.inspectorCollapsed ? '展开检查器' : '收起检查器'"
        :aria-expanded="!state.inspectorCollapsed"
        @click="toggleInspector"
      >
        <!-- 收起 / 展开图标旋转 90°：面板在高度方向开合，图标语义随之改为「顶部开合」 -->
        <PanelLeftOpen
          v-if="state.inspectorCollapsed"
          class="rotate-90"
          :size="16"
          :stroke-width="1.75"
          aria-hidden="true"
        />
        <PanelLeftClose v-else class="rotate-90" :size="16" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </div>

    <!-- 主体：高度方向展开 / 收起；收起后标题栏常驻、面板宽度不变 -->
    <div
      class="cbv-collapse grid min-h-0 flex-1"
      :class="state.inspectorCollapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'"
      :inert="state.inspectorCollapsed"
      :aria-hidden="state.inspectorCollapsed"
    >
      <div class="flex min-h-0 flex-col overflow-hidden">
        <!-- 区划名 + adcode 徽章 -->
        <div class="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
          <span class="truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">{{ displayName }}</span>
          <span
            v-if="state.adcode"
            class="shrink-0 rounded-md bg-black/5 px-1.5 py-0.5 text-xs tabular-nums text-zinc-500 dark:bg-white/10 dark:text-zinc-400"
            :title="badgeTitle"
          >
            {{ badgeText }}
          </span>
        </div>

        <!-- 内联错误条：中文原因 + CBV 错误码原文（不弹 Dialog） -->
        <div
          v-if="state.error"
          class="mx-3 mb-2 flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-600 dark:text-red-400"
          role="alert"
          :title="state.error.detail"
        >
          <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" :stroke-width="1.75" aria-hidden="true" />
          <span class="flex-1">
            {{ state.error.message }}（{{ state.error.code }}）
          </span>
          <button
            v-if="state.error.retry"
            type="button"
            class="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            @click="retryLastError"
          >
            <RefreshCw class="h-3 w-3" :stroke-width="1.75" aria-hidden="true" />
            重试
          </button>
        </div>

        <!-- 效果预设行（头部下方独立一行，不占顶部胶囊） -->
        <div class="flex shrink-0 items-center gap-2 px-4 pb-3">
          <span class="shrink-0 text-xs font-medium text-zinc-600 dark:text-zinc-300">效果预设</span>
          <div
            class="relative flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-black/10 bg-white/70 pl-2 pr-1 hover:bg-white/90 dark:border-white/10 dark:bg-zinc-900/60 dark:hover:bg-zinc-900"
          >
            <span
              class="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/10"
              :style="{ background: getPreset(state.presetId).dot }"
              aria-hidden="true"
            ></span>
            <select
              class="h-full min-w-0 flex-1 appearance-none bg-transparent text-xs font-medium text-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-200"
              :value="state.presetId"
              aria-label="效果预设"
              @change="onPresetChange"
            >
              <option v-for="preset in PRESETS" :key="preset.id" :value="preset.id">{{ preset.name }}</option>
            </select>
            <ChevronDown class="pointer-events-none h-3 w-3 shrink-0 text-zinc-400" :stroke-width="1.75" aria-hidden="true" />
          </div>
        </div>

        <!-- 纵向分区列表（静态分区：底带标题常驻，不再折叠，2026-12-14 用户改版） -->
        <div class="cbv-scroll flex-1 divide-y divide-black/5 overflow-y-auto px-4 pb-3 dark:divide-white/10">
          <section v-for="section in SECTIONS" :key="section.id" class="py-3">
            <div
              class="flex h-9 items-center justify-between gap-2 rounded-lg bg-black/[0.04] px-2.5 dark:bg-white/[0.06]"
            >
              <span
                class="min-w-0 truncate text-xs font-semibold tracking-wide"
                :class="
                  section.toggle && !sectionEnabled(section)
                    ? 'text-zinc-400 dark:text-zinc-500'
                    : 'text-zinc-700 dark:text-zinc-100'
                "
              >
                {{ section.title }}
              </span>
              <!-- 分区总开关（顶部 / 伪墙体 / 底部 / 边界扫光 / 区域内部扫光）：关闭后整组参数不可交互 -->
              <input
                v-if="section.toggle"
                type="checkbox"
                role="switch"
                class="cbv-switch shrink-0"
                :checked="sectionEnabled(section)"
                :aria-checked="sectionEnabled(section)"
                :aria-label="`${section.title}开关`"
                @change="onSectionToggle(section, $event)"
              />
            </div>
            <div
              class="space-y-4 pt-3 transition-opacity"
              :class="sectionEnabled(section) ? '' : 'pointer-events-none opacity-50'"
              :inert="!sectionEnabled(section)"
            >
              <div
                v-for="(group, groupIndex) in section.groups"
                v-show="!group.datavOnly || state.sourceKind === 'datav'"
                :key="groupIndex"
              >
                <!-- 分组标题：小号弱化字 + 右侧延伸细线，与参数行明确区分 -->
                <div v-if="group.title" class="mb-2 flex items-center gap-2">
                  <span class="text-[11px] font-semibold tracking-wider text-zinc-400 dark:text-zinc-500">
                    {{ group.title }}
                  </span>
                  <span class="h-px flex-1 bg-black/5 dark:bg-white/10" aria-hidden="true"></span>
                </div>

                <div class="space-y-3">
                  <!-- 边界数据来源（DataV 行政区划 / 自定义 GeoJSON；切换即整体换源） -->
                  <BoundarySourceSelect v-if="group.custom === 'source'" />

                  <!-- 区划级联 -->
                  <CascadeSelectors v-else-if="group.custom === 'cascade'" />

                  <!-- 合规附图（E05 范围，本故事只留禁用占位） -->
                  <SwitchRow
                    v-else-if="group.custom === 'compliance'"
                    label="九段线 / 南海附图"
                    :model-value="true"
                    disabled
                    hint="E05"
                  />

                  <!-- 边界扫光播放：播放 / 暂停 + 速度倍率输入（2026-12-15 放开为用户输入，全部经 updateParams 提交） -->
                  <PlaybackRow
                    v-else-if="group.custom === 'playback'"
                    :playing="state.config.sweepPlaying"
                    :speed="numberValue('sweepSpeedMultiplier')"
                    :min="metaOf('sweepSpeedMultiplier').min"
                    :max="metaOf('sweepSpeedMultiplier').max"
                    :step="metaOf('sweepSpeedMultiplier').step"
                    label="边界扫光速度"
                    @toggle="submitFieldPatch('sweepPlaying', !state.config.sweepPlaying)"
                    @speed="(value) => submitFieldPatch('sweepSpeedMultiplier', value)"
                  />

                  <!-- 区域内部扫光播放（2026-12-14 新增）：同一套控件，独立参数域 -->
                  <PlaybackRow
                    v-else-if="group.custom === 'playbackInner'"
                    :playing="state.config.innerSweepPlaying"
                    :speed="numberValue('innerSweepSpeedMultiplier')"
                    :min="metaOf('innerSweepSpeedMultiplier').min"
                    :max="metaOf('innerSweepSpeedMultiplier').max"
                    :step="metaOf('innerSweepSpeedMultiplier').step"
                    label="内部扫光速度"
                    @toggle="submitFieldPatch('innerSweepPlaying', !state.config.innerSweepPlaying)"
                    @speed="(value) => submitFieldPatch('innerSweepSpeedMultiplier', value)"
                  />

                  <!-- schema 字段行：种类由默认值类型推导 -->
                  <template v-if="group.fields">
                    <template v-for="field in group.fields" :key="field">
                      <SliderRow
                        v-if="kindOf(field) === 'number'"
                        :label="metaOf(field).label"
                        :unit="metaOf(field).unit"
                        :min="metaOf(field).min"
                        :max="metaOf(field).max"
                        :step="metaOf(field).step"
                        :model-value="numberValue(field)"
                        @update="(value) => patchField(field, value)"
                      />
                      <ColorRow
                        v-else-if="kindOf(field) === 'color'"
                        :label="metaOf(field).label"
                        :model-value="stringValue(field)"
                        @update="(value) => patchField(field, value)"
                      />
                      <SwitchRow
                        v-else-if="kindOf(field) === 'boolean'"
                        :label="metaOf(field).label"
                        :model-value="booleanValue(field)"
                        @update="(value) => patchField(field, value)"
                      />
                      <SegmentedControl
                        v-else
                        :options="metaOf(field).enum ?? []"
                        :model-value="numberValue(field)"
                        :format="(value) => `${value}${metaOf(field).unit ?? ''}`"
                        :aria-label="metaOf(field).label"
                        @update="(value) => patchField(field, value)"
                      />
                    </template>
                  </template>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- 状态条：区划 · 未简化顶点数 · 渲染耗时（数据侧空态文案作为可选 hint） -->
        <StatusStrip
          :name="displayName"
          :vertex-count="state.vertexCount"
          :render-ms="state.renderMs"
          :loading="state.loadingRegion"
          :slow-rendering="state.slowRendering"
          :has-boundary="state.boundary !== null"
          :hint="state.statusHint"
        />
      </div>
    </div>
  </aside>
</template>
