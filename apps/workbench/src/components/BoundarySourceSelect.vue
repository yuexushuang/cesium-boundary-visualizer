<script setup lang="ts">
/**
 * 边界数据来源选择（检查器「区域设置 → 边界数据」分组）。
 *
 * 选项 = DataV 行政区划 / 当前自定义 GeoJSON 文件名 / 导入自定义 GeoJSON…（E03-REQ-12）。
 * - 受控：value 恒等于当前生效的数据源（datav / geojson），不靠 DOM 自身记忆；
 * - 「导入自定义 GeoJSON…」不是数据源而是命令项，选中后立即开面板并把 DOM value 回写为当前数据源，
 *   否则受控绑定不重绘（再次选中同一项也会再开一次面板）；
 * - 选「DataV 行政区划」= 切回 DataV 并把区划置空（清空三级选择与画布，等用户在「区划」分组重新选择）。
 */
import { computed } from 'vue';
import { ChevronDown, Database } from 'lucide-vue-next';
import { openImportDialog, state, switchToDataV } from '../state/workbench-store';

/** 命令项取值（不是数据源，仅用于触发导入面板） */
const IMPORT_COMMAND = '__import__';

/** 受控 value：当前生效的数据源（geojson 时 Select 回显文件名） */
const sourceValue = computed(() => (state.sourceKind === 'geojson' ? 'geojson' : 'datav'));

/** 悬停提示：回显当前边界数据来源（自定义数据时带文件名） */
const sourceTitle = computed(() =>
  state.sourceKind === 'geojson' && state.importFileName
    ? `当前边界数据：${state.importFileName}`
    : '当前边界数据：DataV 行政区划',
);

function onSourceChange(event: Event): void {
  const select = event.target as HTMLSelectElement;
  const value = select.value;
  if (value === IMPORT_COMMAND) {
    openImportDialog();
    select.value = sourceValue.value; // 命令项不驻留：受控绑定才不会吞掉下一次选择
    return;
  }
  if (value === 'datav' && state.sourceKind === 'geojson') {
    // 切回 DataV：数据源立即生效，区划与画布一并置空（不自动恢复上次区划）
    switchToDataV();
    return;
  }
  // 已是当前来源（含重复选中文件名）：回写受控值，避免 DOM 与状态漂移
  select.value = sourceValue.value;
}
</script>

<template>
  <div class="relative flex h-8 items-center">
    <Database
      class="pointer-events-none absolute left-2 h-4 w-4 text-zinc-500 dark:text-zinc-400"
      :stroke-width="1.75"
      aria-hidden="true"
    />
    <select
      class="h-8 w-full appearance-none truncate rounded-lg border border-black/10 bg-white/70 pl-8 pr-7 text-xs font-medium text-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-primary dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-200"
      aria-label="边界数据来源"
      :title="sourceTitle"
      :value="sourceValue"
      @change="onSourceChange"
    >
      <option value="datav">DataV 行政区划</option>
      <option v-if="state.importFileName" value="geojson">{{ state.importFileName }}</option>
      <option :value="IMPORT_COMMAND">导入自定义 GeoJSON…</option>
    </select>
    <ChevronDown
      class="pointer-events-none absolute right-2 h-3 w-3 text-zinc-400"
      :stroke-width="1.75"
      aria-hidden="true"
    />
  </div>
</template>
