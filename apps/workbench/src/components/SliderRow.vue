<script setup lang="ts">
/**
 * 精密滑块行（DESIGN.md slider-row）：
 * 上行标签；下行原生 range + 数值输入框（内嵌单位，当前值只由输入框回显）。
 * 数值框支持点击键入与横向拖拽 scrub；键入非法值钳回 schema 范围并短暂红边。
 * 范围 / 步长 / 单位全部由调用方从 EFFECT_PARAM_METADATA 传入（AD-8）。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{
  label: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  modelValue: number;
}>();

const emit = defineEmits<{ (event: 'update', value: number): void }>();

/** 小数位数由 schema 步长推导（0.005 → 3 位；0.5 → 1 位），保证回显与步长同精度 */
const decimals = computed(() => {
  const text = String(props.step ?? 1);
  const dot = text.indexOf('.');
  return dot >= 0 ? text.length - dot - 1 : 0;
});

const display = computed(() => props.modelValue.toFixed(decimals.value));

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

const text = ref(display.value);
watch(display, (next) => {
  text.value = next;
});

const inputEl = ref<HTMLInputElement | null>(null);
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

/** 滑块 / scrub 的实时提交（连续提交，无防抖——EXPERIENCE.md 滑块行） */
function emitValue(raw: number): void {
  emit('update', roundToStep(clamp(raw)));
}

function onSlide(event: Event): void {
  emitValue(Number((event.target as HTMLInputElement).value));
}

/** 键入提交：非法 / 空值回弹，越界钳回（EXPERIENCE.md 边界态） */
function commitText(): void {
  const trimmed = text.value.replace(/,/g, '').trim();
  // 空输入不是 0：Number('') === 0，必须先单独判空，否则会被误提交为合法值 0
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
  if (next !== props.modelValue) emit('update', next);
}

// ---- 数值框横向 scrub：按住左右拖动，位移按 schema 步长换值 ----
const scrubbing = ref(false);
let startX = 0;
let startValue = 0;
let moved = false;

function stopScrub(): void {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', stopScrub);
  if (scrubbing.value) {
    scrubbing.value = false;
    document.body.classList.remove('cbv-scrubbing');
    inputEl.value?.focus();
    inputEl.value?.select();
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!moved) {
    if (Math.abs(event.clientX - startX) < 3) return;
    moved = true;
    scrubbing.value = true;
    document.body.classList.add('cbv-scrubbing');
  }
  const steps = Math.round((event.clientX - startX) / 4);
  emitValue(startValue + steps * (props.step ?? 1));
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  startX = event.clientX;
  startValue = props.modelValue;
  moved = false;
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', stopScrub);
}

onBeforeUnmount(() => {
  stopScrub();
  if (invalidTimer !== null) window.clearTimeout(invalidTimer);
});
</script>

<template>
  <div>
    <div class="text-xs font-medium text-zinc-600 dark:text-zinc-300">{{ label }}</div>
    <div class="mt-2 flex items-center gap-2">
      <input
        type="range"
        class="cbv-range min-w-0 flex-1"
        :min="min"
        :max="max"
        :step="step"
        :value="modelValue"
        :aria-label="label"
        @input="onSlide"
      />
      <div
        class="relative flex h-8 w-20 shrink-0 cursor-ew-resize items-center rounded-lg border border-black/10 bg-white/70 px-2 focus-within:ring-2 focus-within:ring-primary dark:border-white/10 dark:bg-zinc-900/60"
        :class="invalid ? 'cbv-invalid' : ''"
        @pointerdown="onPointerDown"
      >
        <input
          ref="inputEl"
          v-model="text"
          type="text"
          inputmode="decimal"
          class="w-full min-w-0 bg-transparent text-xs font-medium tabular-nums text-zinc-700 outline-none dark:text-zinc-200"
          :aria-label="`${label}（可键入或横向拖动）`"
          @keydown.enter.prevent="commitText"
          @blur="commitText"
          @focus="($event.target as HTMLInputElement).select()"
        />
        <span v-if="unit" class="ml-0.5 shrink-0 text-xs text-zinc-400">{{ unit }}</span>
      </div>
    </div>
  </div>
</template>
