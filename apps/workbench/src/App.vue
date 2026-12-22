<script setup lang="ts">
/**
 * 工作台入口：全屏 Cesium 画布 + 悬浮 HUD（顶部胶囊 / 左缘检查器 / Toast / 沉浸预览）。
 * 无路由、无页面跳转（EXPERIENCE.md Information Architecture）。
 * 品牌标题与收起/展开都在左缘检查器内部（面板只在高度方向收起），顶部只保留右胶囊。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { Minimize } from 'lucide-vue-next';
import ExportConfigDialog from './components/ExportConfigDialog.vue';
import ImportGeoJsonDialog from './components/ImportGeoJsonDialog.vue';
import InspectorPanel from './components/InspectorPanel.vue';
import ToastStack from './components/ToastStack.vue';
import TopRightCapsule from './components/TopRightCapsule.vue';
import {
  setImmersive,
  startWorkbench,
  state,
  stopWorkbench,
  syncImmersiveWithFullscreen,
} from './state/workbench-store';

const sceneHost = ref<HTMLElement | null>(null);

/** 输入类焦点不劫持 F 键（EXPERIENCE.md Interaction Primitives） */
function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable;
}

function onKeydown(event: KeyboardEvent): void {
  // 模态层（导入面板 / 导出 Dialog）打开时，快捷键不越过模态层：Esc 归模态关闭，F 不切换沉浸
  if (state.importOpen || state.exportOpen) return;
  if (event.key === 'Escape' && state.immersive) {
    setImmersive(false);
    return;
  }
  if (
    (event.key === 'f' || event.key === 'F') &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !isEditableTarget(event.target)
  ) {
    event.preventDefault();
    setImmersive(!state.immersive);
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  document.addEventListener('fullscreenchange', syncImmersiveWithFullscreen);
  if (sceneHost.value) await startWorkbench(sceneHost.value);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('fullscreenchange', syncImmersiveWithFullscreen);
  stopWorkbench();
});
</script>

<template>
  <!-- 模态打开时主界面 inert：遮罩后的 HUD 与画布不可聚焦、不被读屏遍历（Dialog 经 Teleport 挂在 body，不受影响） -->
  <div
    class="relative h-full w-full overflow-hidden"
    :class="{ 'hud-hidden': state.immersive }"
    :inert="state.importOpen || state.exportOpen"
  >
    <!-- Z-0：Cesium 3D 视口（唯一画布） -->
    <div ref="sceneHost" class="absolute inset-0"></div>

    <!-- Z-10：顶部右胶囊（视图 / 主题 / 全屏 / 导出） -->
    <TopRightCapsule />

    <!-- Z-50：自定义 GeoJSON 导入面板（Teleport 到 body） -->
    <ImportGeoJsonDialog />

    <!-- Z-50：导出配置 Dialog（Teleport 到 body；纯读取当前配置） -->
    <ExportConfigDialog />

    <!-- Z-10：左缘检查器（常驻；收起为面板高度收起，标题栏仍可点击展开） -->
    <InspectorPanel />

    <!-- Z-50：Toast -->
    <ToastStack />

    <!-- 沉浸预览退出胶囊（HUD 已隐藏时仍可见，右上角悬停浮现） -->
    <button
      v-if="state.immersive"
      type="button"
      class="glass-panel fixed right-4 top-4 z-30 flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-zinc-600 opacity-30 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-300"
      title="退出预览 (Esc)"
      @click="setImmersive(false)"
    >
      <Minimize :size="16" :stroke-width="1.75" aria-hidden="true" />
      退出预览
    </button>
  </div>
</template>
