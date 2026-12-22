<script setup lang="ts">
/**
 * 检查器底部状态条（DESIGN.md status-strip / EXPERIENCE.md 重渲染反馈）：
 * 区划 · 未简化顶点数 · 本轮渲染耗时，全部 tabular-nums。
 * > 300ms 的渲染在状态条先显示「渲染中…」，完成后回显本轮耗时。
 * 可选 hint：数据侧空态文案（如「未检出有效面要素」），与当前保留的区划并列显示。
 */
import { computed } from 'vue';
import { formatRenderSeconds, formatVertexCount } from '../lib/metrics';

const props = defineProps<{
  name: string;
  vertexCount: number;
  renderMs: number;
  loading: boolean;
  slowRendering: boolean;
  hasBoundary: boolean;
  /** 数据侧空态文案（EXPERIENCE.md State Patterns；空串 = 不显示） */
  hint?: string;
}>();

const seconds = computed(() => formatRenderSeconds(props.renderMs));
const vertices = computed(() => formatVertexCount(props.vertexCount));
</script>

<template>
  <div
    class="flex shrink-0 items-center gap-2 border-t border-black/5 px-4 py-2.5 text-xs tabular-nums text-zinc-600 dark:border-white/10 dark:text-zinc-400"
    role="status"
    aria-live="polite"
  >
    <template v-if="hint">
      <span class="shrink-0 text-red-600 dark:text-red-400">{{ hint }}</span>
      <span>·</span>
    </template>
    <template v-if="loading">
      <span>加载中…</span>
    </template>
    <template v-else-if="slowRendering">
      <span class="text-primary">渲染中…</span>
      <span>·</span>
      <span>{{ name }}</span>
    </template>
    <template v-else-if="hasBoundary">
      <span class="truncate">{{ name }}</span>
      <span>·</span>
      <span class="whitespace-nowrap">{{ vertices }} 顶点</span>
      <span>·</span>
      <span class="whitespace-nowrap">渲染 {{ seconds }}</span>
    </template>
    <template v-else>
      <span class="truncate">{{ name }}</span>
      <span>·</span>
      <span>—</span>
    </template>
  </div>
</template>
