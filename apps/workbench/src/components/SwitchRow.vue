<script setup lang="ts">
/**
 * 开关行（DESIGN.md switch-row）：标签在左、原生 checkbox 改造的 Switch 在右。
 * checked 色为主色，命中高度 h-8。
 */
defineProps<{
  label: string;
  modelValue: boolean;
  disabled?: boolean;
  /** 右侧附注（如 E05 范围说明） */
  hint?: string;
}>();

const emit = defineEmits<{ (event: 'update', value: boolean): void }>();

function onChange(event: Event): void {
  emit('update', (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <div class="flex h-8 items-center justify-between gap-3">
    <span class="flex min-w-0 items-center gap-1.5">
      <span class="truncate text-xs font-medium text-zinc-600 dark:text-zinc-300">{{ label }}</span>
      <span v-if="hint" class="shrink-0 rounded bg-black/5 px-1 text-[10px] text-zinc-500 dark:bg-white/10 dark:text-zinc-400">
        {{ hint }}
      </span>
    </span>
    <input
      type="checkbox"
      class="cbv-switch"
      role="switch"
      :checked="modelValue"
      :disabled="disabled"
      :aria-label="label"
      :aria-checked="modelValue"
      @change="onChange"
    />
  </div>
</template>
