<script setup lang="ts">
/**
 * 扫光播放控制行（DESIGN.md sweep playback）：
 * 「播放 / 暂停」按钮 + 速度倍率可输入数值框（2026-12-15 用户改版：原 0.5× / 1× / 2× 三档分段
 * 放开为用户输入，可输入更快 / 更慢的倍率）。
 * 边界扫光与区域内部扫光共用本组件，字段、范围与状态由 InspectorPanel 传入（AD-8：不在组件里写字段名）。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Pause, Play } from 'lucide-vue-next';

const props = defineProps<{
  /** 当前是否播放中 */
  playing: boolean;
  /** 当前速度倍率 */
  speed: number;
  /** 倍率下限（来自 EFFECT_PARAM_METADATA 的 min） */
  min?: number;
  /** 倍率上限（来自 EFFECT_PARAM_METADATA 的 max） */
  max?: number;
  /** 倍率步长（来自 EFFECT_PARAM_METADATA 的 step） */
  step?: number;
  /** 无障碍标签（如「边界扫光速度」） */
  label: string;
}>();

const emit = defineEmits<{ (event: 'toggle'): void; (event: 'speed', value: number): void }>();

/** 小数位数由步长推导（0.1 → 1 位），与滑块行同一口径 */
const decimals = computed(() => {
  const text = String(props.step ?? 1);
  const dot = text.indexOf('.');
  return dot >= 0 ? text.length - dot - 1 : 0;
});

const display = computed(() => props.speed.toFixed(decimals.value));

function clamp(value: number): number {
  const min = props.min ?? -Infinity;
  const max = props.max ?? Infinity;
  return Math.min(Math.max(value, min), max);
}

function roundToStep(value: number): number {
  const step = props.step ?? 1;
  if (step <= 0) return value;
  return Number((Math.round(value / step) * step).toFixed(decimals.value));
}

/** 输入框文本：随外部值（预设 / 回弹）同步，输入过程中不被打断 */
const text = ref(display.value);
watch(display, (next) => {
  text.value = next;
});

const invalid = ref(false);
let invalidTimer: number | null = null;
function flashInvalid(): void {
  invalid.value = true;
  if (invalidTimer !== null) window.clearTimeout(invalidTimer);
  invalidTimer = window.setTimeout(() => {
    invalid.value = false;
    invalidTimer = null;
  }, 600);
}

/** 输入提交：非法 / 空值回弹，越界钳回 schema 范围并短暂红边 */
function commitText(): void {
  const trimmed = text.value.replace(/,/g, '').trim();
  if (trimmed === '') {
    text.value = display.value;
    flashInvalid();
    return;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    text.value = display.value;
    flashInvalid();
    return;
  }
  const next = roundToStep(clamp(parsed));
  if (next !== parsed) flashInvalid();
  text.value = next.toFixed(decimals.value);
  if (next !== props.speed) emit('speed', next);
}

/** 上下方向键按步长微调（省去反复键入） */
function nudge(direction: 1 | -1): void {
  const next = roundToStep(clamp(props.speed + direction * (props.step ?? 1)));
  text.value = next.toFixed(decimals.value);
  if (next !== props.speed) emit('speed', next);
}

onBeforeUnmount(() => {
  if (invalidTimer !== null) window.clearTimeout(invalidTimer);
});
</script>

<template>
  <div class="flex items-center gap-2">
    <button
      type="button"
      class="flex h-8 items-center gap-1.5 rounded-lg bg-black/5 px-3 text-xs font-medium text-zinc-700 hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:bg-white/10 dark:text-zinc-200 dark:hover:bg-white/15"
      :aria-pressed="playing"
      @click="emit('toggle')"
    >
      <Pause v-if="playing" :size="16" :stroke-width="1.75" aria-hidden="true" />
      <Play v-else :size="16" :stroke-width="1.75" aria-hidden="true" />
      {{ playing ? '暂停' : '播放' }}
    </button>
    <div
      class="relative flex h-8 w-20 shrink-0 items-center rounded-lg border border-black/10 bg-white/70 px-2 focus-within:ring-2 focus-within:ring-primary dark:border-white/10 dark:bg-zinc-900/60"
      :class="invalid ? 'cbv-invalid' : ''"
      :title="`${label}（${min ?? 0.1}–${max ?? 20}×，可键入或上下方向键微调）`"
    >
      <input
        v-model="text"
        type="text"
        inputmode="decimal"
        class="w-full min-w-0 bg-transparent text-xs font-medium tabular-nums text-zinc-700 outline-none dark:text-zinc-200"
        :aria-label="`${label}（${min ?? 0.1}–${max ?? 20}×，可输入）`"
        @keydown.enter.prevent="commitText"
        @keydown.up.prevent="nudge(1)"
        @keydown.down.prevent="nudge(-1)"
        @blur="commitText"
        @focus="($event.target as HTMLInputElement).select()"
      />
      <span class="ml-0.5 shrink-0 text-xs text-zinc-400">×</span>
    </div>
  </div>
</template>
