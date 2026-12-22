<script setup lang="ts">
/**
 * 顶部右胶囊（DESIGN.md hud-capsule）：视图重置 → 明暗切换 → 全屏预览 → 导出配置 → 返回主页。
 * 「导出配置」是全站唯一的主按钮（button-primary 胶囊形）：打开导出 Dialog（E04），
 * 导出本身纯读取当前配置，不跳页、不改配置（EXPERIENCE.md 导出 Dialog）。
 * 「返回主页」是右端独立的图标链接，走普通页面跳转回到站点入口页。
 */
import { Code2, House, Maximize, Moon, RotateCcw, Sun } from 'lucide-vue-next';
import { HOME_URL } from '../lib/site-links';
import { openExportDialog, resetView, setImmersive, state, toggleTheme } from '../state/workbench-store';
</script>

<template>
  <div class="glass-panel hud-el absolute right-4 top-4 z-10 flex h-12 items-center gap-1 rounded-full px-2">
    <button
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-300 dark:hover:bg-white/10"
      title="视图重置"
      aria-label="视图重置"
      @click="resetView"
    >
      <RotateCcw :size="16" :stroke-width="1.75" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-300 dark:hover:bg-white/10"
      :title="state.theme === 'dark' ? '切换浅色主题与底图' : '切换深色主题与底图'"
      :aria-label="state.theme === 'dark' ? '切换浅色主题与底图' : '切换深色主题与底图'"
      @click="toggleTheme"
    >
      <Sun v-if="state.theme !== 'dark'" :size="16" :stroke-width="1.75" aria-hidden="true" />
      <Moon v-else :size="16" :stroke-width="1.75" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-300 dark:hover:bg-white/10"
      title="全屏预览 (F)"
      aria-label="全屏预览"
      @click="setImmersive(true)"
    >
      <Maximize :size="16" :stroke-width="1.75" aria-hidden="true" />
    </button>
    <span class="mx-1 h-5 w-px bg-black/5 dark:bg-white/10" aria-hidden="true"></span>
    <button
      type="button"
      class="flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-medium text-primary-foreground shadow-[0_4px_14px_rgba(37,99,235,0.30)] transition-colors hover:bg-primary/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      title="导出配置"
      aria-label="导出配置"
      @click="openExportDialog"
    >
      <Code2 :size="16" :stroke-width="1.75" aria-hidden="true" />
      导出配置
    </button>
    <span class="mx-1 h-5 w-px bg-black/5 dark:bg-white/10" aria-hidden="true"></span>
    <a
      :href="HOME_URL"
      class="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-300 dark:hover:bg-white/10"
      title="返回主页"
      aria-label="返回主页"
    >
      <House :size="16" :stroke-width="1.75" aria-hidden="true" />
    </a>
  </div>
</template>
