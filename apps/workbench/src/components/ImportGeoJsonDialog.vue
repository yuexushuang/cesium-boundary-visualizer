<script setup lang="ts">
/**
 * 自定义 GeoJSON 导入面板（E03-REQ-12/13/14；EXPERIENCE.md 边界数据选择器 / F4）。
 *
 * 内容：原生文件选择（.geojson / .json）+ GCJ-02 → WGS-84 开关（默认关）+ 内联错误行 + 导入 / 取消。
 * 面板只收集输入并调用 store 的导入动作——解析（CBV-301）、面要素前置判定（CBV-420）、
 * GeoJsonSource 建源（gcj02 构造期权）、渲染与失败回退全部在 store 内完成；
 * 失败只在面板内联 + Toast 提示，画布保留导入前的区划与配置。
 *
 * 视觉沿用 DESIGN.md 模态层：遮罩 bg-black/40 + backdrop-blur-sm、玻璃三件套、
 * rounded-2xl + Dialog 级阴影、入场淡入 + scale 0.98→1（200ms ease-out，reduced-motion 时瞬时）；
 * 层级 Z-50（Toast 为 Z-60，错误提示绘制在面板之上，不被遮罩压暗）。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { AlertCircle, Loader2, X } from 'lucide-vue-next';
import SwitchRow from './SwitchRow.vue';
import {
  IMPORT_ACCEPT,
  closeImportDialog,
  importGeoJsonFile,
  setImportGcj02,
  state,
} from '../state/workbench-store';

/** 面板内待导入文件（本地态：Select 只回显真正生效的来源，失败文件不冒充当前数据源） */
const pendingFile = ref<File | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);

const pendingName = computed(() => pendingFile.value?.name ?? '');
const canSubmit = computed(() => pendingFile.value !== null && !state.importBusy);

function onFileChange(event: Event): void {
  pendingFile.value = (event.target as HTMLInputElement).files?.[0] ?? null;
}

async function submit(): Promise<void> {
  const file = pendingFile.value;
  if (!file || state.importBusy) return;
  await importGeoJsonFile(file);
  // 失败时保留待选文件便于换文件重试；成功时 store 已关闭面板
}

function cancel(): void {
  closeImportDialog();
}

/** Esc 关闭 + Tab 焦点圈定（EXPERIENCE.md Interaction Primitives：Dialog 打开时焦点圈定） */
function onKeydown(event: KeyboardEvent): void {
  if (!state.importOpen) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    // 本监听器在 document 捕获阶段先把 importOpen 置 false，冒泡到 window 时 App 的
    // `if (state.importOpen) return` 守卫会失效，沉浸态下会同时退出沉浸——此处就地截断
    event.stopPropagation();
    cancel();
    return;
  }
  if (event.key !== 'Tab') return;
  const panel = panelRef.value;
  if (!panel) return;
  const focusables = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'input, button, select, a[href], textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hasAttribute('disabled') && element.offsetParent !== null);
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  // 两个方向都以「焦点不在面板内」兜底：焦点落到 body / 遮罩背后时也拉回面板
  if (!event.shiftKey && (active === last || !active || !panel.contains(active))) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && (active === first || !active || !panel.contains(active))) {
    event.preventDefault();
    last.focus();
  }
}

watch(
  () => state.importOpen,
  (open) => {
    if (open) {
      pendingFile.value = null;
      document.addEventListener('keydown', onKeydown, true);
      void nextTick(() => fileInputRef.value?.focus());
      return;
    }
    document.removeEventListener('keydown', onKeydown, true);
  },
  { immediate: true },
);

onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown, true));
</script>

<template>
  <Teleport to="body">
    <!-- 入场/退场：淡入 + scale（DESIGN.md Dialog 微动效；reduced-motion 时瞬时，见 main.css） -->
    <Transition name="cbv-dialog">
      <div v-if="state.importOpen" class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <!-- 遮罩（DESIGN.md：Dialog 遮罩 bg-black/40 backdrop-blur-sm） -->
        <div class="absolute inset-0 bg-black/40 backdrop-blur-sm" aria-hidden="true" @click="cancel"></div>

        <div
          ref="panelRef"
          class="cbv-dialog-panel glass-panel relative w-[420px] max-w-full rounded-2xl p-4 shadow-[0_24px_48px_-12px_rgba(0,0,0,0.25)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbv-import-title"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h2 id="cbv-import-title" class="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                导入自定义 GeoJSON
              </h2>
              <p class="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                支持 .geojson / .json；一个文件一个边界对象（标注点 / 线等非面要素忽略）；
                区划名取文件名，顶点按文件原样回显（不简化）。
              </p>
            </div>
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-400 dark:hover:bg-white/10"
              title="关闭"
              aria-label="关闭导入面板"
              @click="cancel"
            >
              <X :size="16" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </div>

          <!-- 文件选择：原生 input（file: 变体按 DESIGN 令牌修饰），可用键盘聚焦/选择 -->
          <div class="mt-3">
            <label for="cbv-import-file" class="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              GeoJSON 文件
            </label>
            <input
              id="cbv-import-file"
              ref="fileInputRef"
              type="file"
              :accept="IMPORT_ACCEPT"
              :disabled="state.importBusy"
              class="mt-1 block w-full cursor-pointer rounded-lg border border-black/10 bg-white/70 text-xs font-medium text-zinc-700 outline-none file:mr-2 file:h-8 file:cursor-pointer file:rounded-lg file:border-0 file:bg-black/5 file:px-3 file:text-xs file:font-medium file:text-zinc-700 hover:file:bg-black/10 focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-200 dark:file:bg-white/10 dark:file:text-zinc-200 dark:hover:file:bg-white/15"
              @change="onFileChange"
            />
            <p
              v-if="pendingName"
              class="mt-1 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400"
              :title="pendingName"
            >
              已选：{{ pendingName }}
            </p>
          </div>

          <!-- GCJ-02 → WGS-84 开关：默认关；构造期权，改动只影响下一次导入（需重新导入才生效） -->
          <div class="mt-3 rounded-lg bg-black/[0.03] px-2.5 py-2 dark:bg-white/5">
            <SwitchRow
              label="GCJ-02 → WGS-84 坐标转换"
              :model-value="state.importGcj02"
              :disabled="state.importBusy"
              @update="setImportGcj02"
            />
            <p class="mt-1 text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">
              <!-- 源坐标为 GCJ-02 时开启；转换后按 WGS-84 交付渲染，每次导入按当前开关新建数据源实例。 -->
            </p>
          </div>

          <!-- 内联错误行：中文原因 + CBV 错误码原文（不弹第二层 Dialog，码位原文字面保留） -->
          <div
            v-if="state.importError"
            class="mt-3 flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-600 dark:text-red-400"
            role="alert"
            :title="state.importError.detail"
          >
            <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">{{ state.importError.message }}（{{ state.importError.code }}）</span>
          </div>

          <div class="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              class="flex h-8 items-center rounded-lg px-3 text-xs font-medium text-zinc-700 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-200 dark:hover:bg-white/10"
              @click="cancel"
            >
              取消
            </button>
            <button
              type="button"
              class="flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[0_4px_14px_rgba(37,99,235,0.30)] transition-colors hover:bg-primary/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!canSubmit"
              @click="submit"
            >
              <Loader2
                v-if="state.importBusy"
                class="h-4 w-4 animate-spin"
                :stroke-width="1.75"
                aria-hidden="true"
              />
              {{ state.importBusy ? '导入中…' : '导入' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
