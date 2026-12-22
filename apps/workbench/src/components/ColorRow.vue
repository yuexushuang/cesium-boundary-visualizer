<script setup lang="ts">
/**
 * 紧凑拾色行（DESIGN.md color-row）：
 * 单行：标签 + 当前颜色块（含 hex 文本回显，满足色值文本呈现的可读性要求）。
 * 点击颜色块直接打开颜色编辑器：原生取色器（系统调色板）+ hex 输入 + Alpha 滑条；
 * 不再提供预设色点（2026-12-14 用户改版：色点太占版面，只显示当前颜色即可）。
 * 全部颜色沿用 8 位 #RRGGBBAA：换色时保留当前 Alpha，Alpha 调整时保留当前色相。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { state } from '../state/workbench-store';

const props = defineProps<{
  label: string;
  modelValue: string;
}>();

const emit = defineEmits<{ (event: 'update', value: string): void }>();

const hex6 = computed(() => props.modelValue.slice(0, 7).toUpperCase());
const alphaHex = computed(() =>
  props.modelValue.length === 9 ? props.modelValue.slice(7).toUpperCase() : 'FF',
);
const alphaPercent = computed(() => Math.round((parseInt(alphaHex.value, 16) / 255) * 100));

function combine(color: string, alpha: string): string {
  return `${color.toUpperCase()}${alpha.toUpperCase()}`;
}

function applyColor(color: string): void {
  emit('update', combine(color, alphaHex.value));
}

function applyAlphaPercent(percent: number): void {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  const alpha =
    clamped >= 100
      ? 'FF'
      : Math.round((clamped / 100) * 255)
          .toString(16)
          .padStart(2, '0')
          .toUpperCase();
  emit('update', combine(hex6.value, alpha));
}

function onAlphaInput(event: Event): void {
  applyAlphaPercent(Number((event.target as HTMLInputElement).value));
}

// ---- 颜色编辑器 Popover（Teleport 到 body，避免被检查器滚动容器裁切）----
const open = ref(false);
const triggerRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLElement | null>(null);
const popoverStyle = ref<Record<string, string>>({});
const hexInput = ref(hex6.value);
watch(hex6, (next) => {
  hexInput.value = next;
});

function onNativeColor(event: Event): void {
  applyColor((event.target as HTMLInputElement).value);
}

function commitHex(): void {
  const normalized = hexInput.value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(normalized)) {
    applyColor(`#${normalized.toUpperCase()}`);
  } else {
    hexInput.value = hex6.value;
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target as Node | null;
  if (!target) return;
  if (popoverRef.value?.contains(target) || triggerRef.value?.contains(target)) return;
  closePopover();
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closePopover();
}

function openPopover(): void {
  const rect = triggerRef.value?.getBoundingClientRect();
  if (!rect) return;
  const width = 224;
  const height = 208;
  let left = rect.left + rect.width - width;
  left = Math.min(Math.max(8, left), window.innerWidth - width - 8);
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
  popoverStyle.value = { left: `${left}px`, top: `${top}px` };
  open.value = true;
  window.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('keydown', onDocumentKeydown);
  window.addEventListener('resize', closePopover);
  window.addEventListener('scroll', closePopover, true);
}

function closePopover(): void {
  if (!open.value) return;
  open.value = false;
  window.removeEventListener('pointerdown', onDocumentPointerDown, true);
  document.removeEventListener('keydown', onDocumentKeydown);
  window.removeEventListener('resize', closePopover);
  window.removeEventListener('scroll', closePopover, true);
}

function togglePopover(): void {
  if (open.value) closePopover();
  else openPopover();
}

onBeforeUnmount(closePopover);

/**
 * 模态层（导入面板 / 导出 Dialog）打开时收起 Popover（EXPERIENCE.md 模态叠放上限：
 * Dialog 打开时 Popover 全部收起）。键盘路径不会触发 pointerdown，故不能只靠外部点击收起。
 */
watch(
  () => state.importOpen || state.exportOpen,
  (modalOpen) => {
    if (modalOpen) closePopover();
  },
);
</script>

<template>
  <div class="flex h-8 items-center justify-between gap-2">
    <span class="truncate text-xs font-medium text-zinc-600 dark:text-zinc-300">{{ label }}</span>
    <button
      ref="triggerRef"
      type="button"
      class="flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-black/10 bg-white/70 px-1.5 transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:border-white/10 dark:bg-zinc-900/60 dark:hover:bg-zinc-900"
      :title="`${label}：${hex6}${alphaHex === 'FF' ? '' : ` ${alphaPercent}%`}（点击编辑）`"
      :aria-label="`${label} 颜色，点击编辑`"
      aria-haspopup="dialog"
      :aria-expanded="open"
      @click="togglePopover"
    >
      <span
        class="h-4 w-4 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20"
        :style="{ backgroundColor: modelValue }"
        aria-hidden="true"
      ></span>
      <span class="text-[11px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
        {{ hex6 }}<span v-if="alphaHex !== 'FF'"> {{ alphaPercent }}%</span>
      </span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="popoverRef"
        class="glass-panel fixed z-40 w-56 rounded-xl p-3"
        role="dialog"
        aria-label="颜色编辑器"
        :style="popoverStyle"
      >
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-zinc-700 dark:text-zinc-200">颜色</span>
          <button
            type="button"
            class="rounded-md px-1.5 text-xs text-zinc-500 hover:bg-black/5 dark:text-zinc-400 dark:hover:bg-white/10"
            @click="closePopover"
          >
            完成
          </button>
        </div>
        <div class="mt-2 flex items-center gap-2">
          <input
            type="color"
            class="h-8 w-10 shrink-0 cursor-pointer rounded-lg border border-black/10 bg-transparent p-0.5 dark:border-white/10"
            :value="hex6"
            aria-label="取色器"
            @input="onNativeColor"
          />
          <input
            v-model="hexInput"
            type="text"
            class="h-8 min-w-0 flex-1 rounded-lg border border-black/10 bg-white/70 px-2 font-mono text-[13px] uppercase tabular-nums text-zinc-700 outline-none focus-visible:ring-2 focus-visible:ring-primary dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-200"
            aria-label="十六进制颜色"
            @keydown.enter.prevent="commitHex"
            @blur="commitHex"
          />
        </div>
        <div class="mt-3">
          <div class="flex items-baseline justify-between">
            <span class="text-xs font-medium text-zinc-600 dark:text-zinc-300">透明度</span>
            <span class="text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400">{{ alphaPercent }}%</span>
          </div>
          <input
            type="range"
            class="cbv-range mt-1 w-full"
            min="0"
            max="100"
            step="1"
            :value="alphaPercent"
            aria-label="颜色透明度"
            @input="onAlphaInput"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>
