<script setup lang="ts">
/**
 * Toast 栈（DESIGN.md toast）：顶部居中、玻璃卡片、最多 3 条；
 * 成功 3s / 错误 5s 自动消失（计时在 store，组件只负责呈现与手动关闭）。
 * 层级 Z-60（DESIGN.md：Dialog Z-50 / Toast Z-60）——导入面板的遮罩不得压暗或拦截 Toast。
 */
import { AlertCircle, Check } from 'lucide-vue-next';
import { dismissToast, state } from '../state/workbench-store';
</script>

<template>
  <div class="hud-el pointer-events-none fixed left-1/2 top-[76px] z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
    <TransitionGroup name="cbv-toast">
      <div
        v-for="toast in state.toasts"
        :key="toast.id"
        class="glass-panel pointer-events-auto flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-medium text-zinc-700 dark:text-zinc-200"
        role="status"
      >
        <Check v-if="toast.kind === 'success'" class="h-4 w-4 shrink-0 text-emerald-500" :stroke-width="1.75" aria-hidden="true" />
        <AlertCircle v-else class="h-4 w-4 shrink-0 text-red-500" :stroke-width="1.75" aria-hidden="true" />
        <span class="whitespace-nowrap">{{ toast.message }}</span>
        <button
          type="button"
          class="ml-1 rounded px-1 text-zinc-400 hover:bg-black/5 hover:text-zinc-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:hover:bg-white/10"
          aria-label="关闭提示"
          @click="dismissToast(toast.id)"
        >
          ×
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
