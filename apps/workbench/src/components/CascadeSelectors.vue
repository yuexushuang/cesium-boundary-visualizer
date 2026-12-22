<script setup lang="ts">
/**
 * 省 / 市 / 区三级级联（EXPERIENCE.md 区划级联选择器）。
 * 每级选中即加载边界、重渲染并飞往；子级列表加载期间显示 Spinner 并禁用。
 * 节点只经 BoundarySource.loadNodes 取得（AD-14），组件不直连数据源。
 * 仅 DataV 数据源生效时显示：自定义 GeoJSON 生效时由 InspectorPanel 隐藏整组（两源不混用）。
 */
import { computed } from 'vue';
import { ChevronDown, Loader2 } from 'lucide-vue-next';
import type { BoundaryLevel } from 'cesium-boundary-25d';
import { CASCADE_EMPTY_TEXT, selectCascadeSlot, state } from '../state/workbench-store';

const LEVEL_LABELS: Readonly<Record<BoundaryLevel, string>> = {
  country: '国家级',
  province: '省级',
  city: '市级',
  district: '区县级',
};
const DEFAULT_LABELS = ['省级', '市级', '区县级'] as const;

/** 插槽标签取实际返回节点的层级（直辖市缺市级时第二槽即区县级） */
function levelLabel(index: number): string {
  const nodes = state.slots[index]?.nodes ?? [];
  return nodes.length > 0 ? LEVEL_LABELS[nodes[0].level] : (DEFAULT_LABELS[index] ?? '下一级');
}

function placeholder(index: number): string {
  const slot = state.slots[index];
  if (!slot) return '—';
  if (slot.loading) return '加载中…';
  if (slot.failed) return '加载失败';
  if (slot.nodes.length === 0) return '—';
  return `选择${levelLabel(index)}`;
}

function slotTitle(index: number): string {
  return `${levelLabel(index)}（选中即加载并重渲染）`;
}

/** 空态文案：DataV 不可达且无缓存时置空并给出行动建议（EXPERIENCE.md 离线态） */
const emptyText = computed(() => {
  if (state.cascadeError) return state.cascadeError;
  const first = state.slots[0];
  if (first && !first.loading && first.nodes.length === 0) return CASCADE_EMPTY_TEXT;
  return '';
});

function onChange(index: number, event: Event): void {
  const adcode = (event.target as HTMLSelectElement).value;
  if (!adcode) return;
  void selectCascadeSlot(index, adcode);
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex items-center gap-2">
      <label
        v-for="(slot, index) in state.slots"
        :key="index"
        class="relative min-w-0 flex-1"
        :title="slotTitle(index)"
      >
        <span class="sr-only">{{ levelLabel(index) }}</span>
        <select
          class="h-8 w-full appearance-none rounded-lg border border-black/10 bg-white/70 pl-2 pr-7 text-xs font-medium text-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-200"
          :value="slot.selected"
          :disabled="slot.loading || slot.nodes.length === 0"
          :aria-label="levelLabel(index)"
          :title="slotTitle(index)"
          @change="onChange(index, $event)"
        >
          <option value="">{{ placeholder(index) }}</option>
          <option v-for="node in slot.nodes" :key="node.adcode" :value="node.adcode">
            {{ node.name }}
          </option>
        </select>
        <Loader2
          v-if="slot.loading"
          class="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-primary"
          :stroke-width="1.75"
          aria-hidden="true"
        />
        <ChevronDown
          v-else
          class="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-400"
          :stroke-width="1.75"
          aria-hidden="true"
        />
      </label>
    </div>
    <p v-if="emptyText" class="text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">
      {{ emptyText }}
    </p>
  </div>
</template>
