<script setup lang="ts">
/**
 * 小型单选分段器（DESIGN.md segmented-control）：用于扫光速度倍率等枚举。
 * 轨道 rounded-full，激活段白光 thumb，160ms ease-out 过渡。
 */
const props = defineProps<{
  options: readonly number[];
  modelValue: number;
  /** 段文案（默认原样输出数字） */
  format?: (value: number) => string;
  ariaLabel?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{ (event: 'update', value: number): void }>();

function labelOf(value: number): string {
  return props.format ? props.format(value) : String(value);
}
</script>

<template>
  <div
    class="inline-flex h-8 items-center gap-1 rounded-full bg-black/5 p-1 dark:bg-white/[0.08]"
    role="radiogroup"
    :aria-label="ariaLabel"
  >
    <button
      v-for="option in options"
      :key="option"
      type="button"
      role="radio"
      :aria-checked="option === modelValue"
      :disabled="disabled"
      class="h-6 rounded-full px-2.5 text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 disabled:opacity-50"
      :class="
        option === modelValue
          ? 'bg-white text-zinc-800 shadow-[0_1px_3px_rgba(0,0,0,0.12)] dark:bg-zinc-800 dark:text-zinc-100'
          : 'text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200'
      "
      @click="emit('update', option)"
    >
      {{ labelOf(option) }}
    </button>
  </div>
</template>
