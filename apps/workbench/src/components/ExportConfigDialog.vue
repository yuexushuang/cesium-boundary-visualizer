<script setup lang="ts">
/**
 * 导出配置 Dialog（E04-REQ-01/02/03/04/05/06/07；EXPERIENCE.md「导出 Dialog」/ F1 步骤 7）。
 *
 * 打开即快照当前配置 JSON（`store.exportConfigJson()`）、接入代码（`store.exportIntegrationCode()`）
 * 与下载文件名（`store.exportFileName()`）：展示 / 复制均取当前 Tab 的快照，
 * 下载固定取配置 JSON（按钮文案已声明 .json）——「剪贴板内容 = 当前 Tab 看到的全文」。
 * 纯读取：不写配置、不调 renderer，导出期间画布与配置保持原样（AD-4）。
 *
 * 两个 Tab（E04-REQ-02，默认「配置 JSON」）：原生按钮 + `role="tablist"` / `role="tab"` /
 * `aria-selected` + roving tabindex，←→ / Home / End 键切换且焦点留在 Tab 行
 * （DESIGN.md 的 SegmentedControl 只接受 number，故不复用，视觉沿用其胶囊分段令牌类）。
 *
 * 视觉沿用 DESIGN.md 模态层与 export-dialog：640px 玻璃面板 + Dialog 级阴影、
 * 代码块永远深底（浅色主题不反转）、13px JetBrains Mono 行高 1.6、
 * `cbv-dialog-*` 入场 200ms + scale 0.98→1（reduced-motion 时瞬时，见 main.css）；
 * 层级 Z-50，遮罩点击 / X / Esc 均可关闭，关闭不改配置。
 *
 * 语法高亮由 `lib/highlight.ts` 的纯函数分段渲染（不引 shiki：DESIGN.md 仅为推荐）：
 * 「配置 JSON」走 json 规则，「接入代码」走 ts 规则（多关键字表与 `//` 行注释）。
 * REQ-05：JSON 恰为全部效果字段，键名与顺序即注册表顺序（state.config 原样序列化）。
 *
 * 底部「使用指南」入口（E04-REQ-08）：`docs/使用指南.md` 以 `?url` 作为资产引入，
 * dev 与 build 都拿到一个真实可打开的地址（仓库无 git remote，指 GitHub 会成死链）；
 * `target="_blank" rel="noopener"` 新标签打开，不改变 Dialog 与配置状态。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { AlertCircle, Check, Copy, Download, X } from 'lucide-vue-next';
import { highlightCode, type HighlightKind } from '../lib/highlight';
// 使用指南作为资产发布（?url）：dev 下是 /@fs 地址，build 后是 dist/assets 里的真实文件
import guideUrl from '../../../../docs/使用指南.md?url';
import {
  closeExportDialog,
  exportConfigJson,
  exportFileName,
  exportIntegrationCode,
  pushToast,
  state,
} from '../state/workbench-store';

/** 复制成功 Check 的停留时长（REQ-03：600ms 后复原 Copy） */
const COPY_FEEDBACK_MS = 600;

/** 导出 Dialog 的 Tab 标识（E04-REQ-02：默认选中「配置 JSON」） */
type ExportTab = 'json' | 'code';

/**
 * 深底代码块上的 token 配色：zinc-950（#09090B）之上均为高对比浅色；
 * 标点压暗成 zinc-500，降低结构噪音，让键与值成为视觉主体；
 * 关键字（fuchsia）与注释（zinc-500 斜体）只在 TS 出现，用于区分代码结构。
 */
const TOKEN_CLASS: Record<HighlightKind, string> = {
  key: 'text-sky-300',
  string: 'text-emerald-300',
  number: 'text-amber-300',
  literal: 'text-violet-300',
  keyword: 'text-fuchsia-300',
  comment: 'italic text-zinc-500',
  punctuation: 'text-zinc-500',
  plain: '',
};

const panelRef = ref<HTMLElement | null>(null);
const copyButtonRef = ref<HTMLButtonElement | null>(null);
/** Tab 按钮引用：roving tabindex 切换后把焦点留在 Tab 行 */
const jsonTabRef = ref<HTMLButtonElement | null>(null);
const codeTabRef = ref<HTMLButtonElement | null>(null);
/** 当前 Tab（默认「配置 JSON」） */
const activeTab = ref<ExportTab>('json');
/** 打开瞬间的 JSON 快照（展示 / 复制 / 下载同源，避免三者读到不同状态） */
const jsonText = ref('');
/** 打开瞬间的接入代码快照（按当前数据源与区划生成，≤10 行） */
const integrationText = ref('');
/** 下载文件名快照（`<adcode>.boundary.json` 或自定义数据取区划名） */
const fileName = ref('');
/** 复制成功态：图标 Copy → Check，600ms 后复原 */
const copied = ref(false);
/** 剪贴板两条路径都失败时，面板内提示手动全选（Toast 由 store 统一弹出） */
const manualCopyHint = ref(false);
let copyTimer: number | null = null;

/** 当前 Tab 的全文（展示 = 复制；下载另取 jsonText，按钮文案已声明 .json） */
const activeText = computed(() => (activeTab.value === 'json' ? jsonText.value : integrationText.value));
/** 语法高亮：按当前 Tab 选 JSON / TS 规则（同一扫描器，拼回原文相等） */
const tokens = computed(() => highlightCode(activeText.value, activeTab.value === 'json' ? 'json' : 'ts'));

function clearCopyTimer(): void {
  if (copyTimer !== null) {
    window.clearTimeout(copyTimer);
    copyTimer = null;
  }
}

/** 取 Tab 按钮元素（roving tabindex 的焦点目标） */
function tabElement(tab: ExportTab): HTMLButtonElement | null {
  return tab === 'json' ? jsonTabRef.value : codeTabRef.value;
}

/** 切换 Tab（同时熄掉上一份文本的复制反馈，避免 Check 与当前内容不匹配） */
function selectTab(tab: ExportTab): void {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
  copied.value = false;
  manualCopyHint.value = false;
  clearCopyTimer();
}

/** 点击切换：与键盘分支同样把焦点留在 Tab 行（WebKit 点击按钮默认不聚焦） */
function onTabClick(tab: ExportTab): void {
  selectTab(tab);
  void nextTick(() => tabElement(tab)?.focus());
}

/** Tab 行键盘：←→ 互切、Home / End 到首末，焦点始终留在 Tab 行 */
function onTabKeydown(event: KeyboardEvent): void {
  let next: ExportTab | null = null;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    next = activeTab.value === 'json' ? 'code' : 'json';
  } else if (event.key === 'Home') {
    next = 'json';
  } else if (event.key === 'End') {
    next = 'code';
  }
  if (next === null) return;
  event.preventDefault();
  selectTab(next);
  void nextTick(() => tabElement(next)?.focus());
}

/**
 * 复制文本：首选异步剪贴板 API（需安全上下文 + 用户手势），
 * 被拒 / 不可用时退回临时 textarea + `execCommand('copy')`。
 * @returns 是否复制成功（调用方据此决定 Check 反馈还是错误提示）
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限被拒 / 非安全上下文：不在此报错，交给 textarea 兜底
  }
  return legacyCopy(text);
}

/** 兜底复制：临时 textarea 选中后 execCommand；选区与焦点都还原，不打断键盘圈定 */
function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  // 移出视口但保持可选中（display:none / visibility:hidden 的元素无法被 select）
  area.style.position = 'fixed';
  area.style.top = '-9999px';
  area.style.left = '-9999px';
  const previousFocus = document.activeElement as HTMLElement | null;
  document.body.appendChild(area);
  let succeeded = false;
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    succeeded = document.execCommand('copy');
  } catch {
    succeeded = false;
  } finally {
    area.remove();
    previousFocus?.focus();
  }
  return succeeded;
}

async function copyCode(): Promise<void> {
  // REQ-03：复制当前 Tab 的全文（「接入代码」Tab 复制的是代码，不是 JSON）
  const succeeded = await copyText(activeText.value);
  if (!succeeded) {
    // 失败态只落在 Toast + 面板内提示，绝不改动配置；先熄掉上一次成功的 Check，避免图标与错误并存
    copied.value = false;
    clearCopyTimer();
    manualCopyHint.value = true;
    pushToast('error', '复制失败，请在代码块中手动全选复制');
    return;
  }
  manualCopyHint.value = false;
  // 成功回执（EXPERIENCE.md Voice and Microcopy：Toast「已复制到剪贴板」）
  pushToast('success', '已复制到剪贴板');
  copied.value = true;
  clearCopyTimer();
  copyTimer = window.setTimeout(() => {
    copied.value = false;
    copyTimer = null;
  }, COPY_FEEDBACK_MS);
}

/** 下载 `<adcode>.boundary.json`：blob 内容就是「配置 JSON」Tab 里展示的文本（E04-REQ-04） */
function downloadJson(): void {
  const blob = new Blob([jsonText.value], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName.value;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 立即 revoke 在部分浏览器会让下载读到空 blob：留到下一轮任务再释放
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function close(): void {
  closeExportDialog();
}

/** Esc 关闭 + Tab 焦点圈定（EXPERIENCE.md Interaction Primitives：Dialog 打开时焦点圈定） */
function onKeydown(event: KeyboardEvent): void {
  if (!state.exportOpen) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    // 捕获阶段就地关闭后，冒泡到 App 的 window 守卫会失效，沉浸态下会连带退出沉浸——就地截断
    event.stopPropagation();
    close();
    return;
  }
  if (event.key !== 'Tab') return;
  const panel = panelRef.value;
  if (!panel) return;
  const focusables = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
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
  () => state.exportOpen,
  (open) => {
    if (open) {
      // 每次打开重新快照：内容随当前区划与调参变化（REQ-06），关闭不改配置（再次打开内容一致）
      jsonText.value = exportConfigJson();
      integrationText.value = exportIntegrationCode();
      fileName.value = exportFileName();
      // 默认「配置 JSON」（E04-REQ-02）
      activeTab.value = 'json';
      copied.value = false;
      manualCopyHint.value = false;
      clearCopyTimer();
      document.addEventListener('keydown', onKeydown, true);
      void nextTick(() => copyButtonRef.value?.focus());
      return;
    }
    document.removeEventListener('keydown', onKeydown, true);
    clearCopyTimer();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown, true);
  clearCopyTimer();
});
</script>

<template>
  <Teleport to="body">
    <!-- 入场/退场：淡入 + scale（DESIGN.md Dialog 微动效；reduced-motion 时瞬时，见 main.css） -->
    <Transition name="cbv-dialog">
      <div v-if="state.exportOpen" class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <!-- 遮罩（DESIGN.md：Dialog 遮罩 bg-black/40 backdrop-blur-sm） -->
        <div class="absolute inset-0 bg-black/40 backdrop-blur-sm" aria-hidden="true" @click="close"></div>

        <div
          ref="panelRef"
          class="cbv-dialog-panel glass-panel relative w-[640px] max-w-full rounded-2xl p-4 shadow-[0_24px_48px_-12px_rgba(0,0,0,0.25)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbv-export-title"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h2 id="cbv-export-title" class="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                导出配置
              </h2>
            </div>
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-400 dark:hover:bg-white/10"
              title="关闭"
              aria-label="关闭导出面板"
              @click="close"
            >
              <X :size="16" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </div>

          <!-- Tab 行：胶囊分段（复用 DESIGN.md segmented-control 令牌类，激活段白底 thumb） -->
          <div
            class="mt-3 inline-flex h-10 items-center gap-1 rounded-full bg-black/5 p-1 dark:bg-white/[0.08]"
            role="tablist"
            aria-label="导出内容"
          >
            <button
              id="cbv-export-tab-json"
              ref="jsonTabRef"
              type="button"
              role="tab"
              aria-controls="cbv-export-codepanel"
              :aria-selected="activeTab === 'json'"
              :tabindex="activeTab === 'json' ? 0 : -1"
              class="h-8 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
              :class="
                activeTab === 'json'
                  ? 'bg-white text-zinc-800 shadow-[0_1px_3px_rgba(0,0,0,0.12)] dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200'
              "
              @click="onTabClick('json')"
              @keydown="onTabKeydown"
            >
              配置 JSON
            </button>
            <button
              id="cbv-export-tab-code"
              ref="codeTabRef"
              type="button"
              role="tab"
              aria-controls="cbv-export-codepanel"
              :aria-selected="activeTab === 'code'"
              :tabindex="activeTab === 'code' ? 0 : -1"
              class="h-8 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
              :class="
                activeTab === 'code'
                  ? 'bg-white text-zinc-800 shadow-[0_1px_3px_rgba(0,0,0,0.12)] dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200'
              "
              @click="onTabClick('code')"
              @keydown="onTabKeydown"
            >
              接入代码
            </button>
          </div>

          <!-- 代码块：永远深底（DESIGN.md export-dialog 明文：浅色主题不反转）；内容随当前 Tab 切换 -->
          <div
            id="cbv-export-codepanel"
            class="cbv-scroll mt-2 max-h-[420px] overflow-auto rounded-lg bg-zinc-950 p-4 text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            tabindex="0"
            role="tabpanel"
            :aria-labelledby="activeTab === 'json' ? 'cbv-export-tab-json' : 'cbv-export-tab-code'"
          >
            <pre class="font-mono text-[13px] leading-[1.6]"><code><span v-for="(token, index) in tokens" :key="index" :class="TOKEN_CLASS[token.kind]">{{ token.text }}</span></code></pre>
          </div>

          <!-- 复制被拒时的面板内回退提示（Toast 同时弹出错误） -->
          <div
            v-if="manualCopyHint"
            class="mt-2 flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-600 dark:text-red-400"
            role="alert"
          >
            <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">剪贴板不可用，请在代码块中手动全选（Ctrl/⌘ + A）复制</span>
          </div>

          <div class="mt-4 flex items-center justify-between gap-2">
            <p
              class="min-w-0 truncate text-xs tabular-nums text-zinc-600 dark:text-zinc-400"
              :title="`下载文件名：${fileName}`"
            >
              文件名 {{ fileName }}
            </p>
            <div class="flex shrink-0 items-center gap-2">
              <button
                ref="copyButtonRef"
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[0_4px_14px_rgba(37,99,235,0.30)] transition-colors hover:bg-primary/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                :title="activeTab === 'json' ? '复制配置 JSON' : '复制接入代码'"
                @click="copyCode"
              >
                <Check v-if="copied" :size="16" :stroke-width="1.75" aria-hidden="true" />
                <Copy v-else :size="16" :stroke-width="1.75" aria-hidden="true" />
                {{ activeTab === 'json' ? '复制JSON' : '复制代码' }}
              </button>
              <!-- 2026-12-15 用户改版：下载入口只在「配置 JSON」Tab 显示，接入代码 Tab 不显示 -->
              <button
                v-if="activeTab === 'json'"
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-zinc-700 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-200 dark:hover:bg-white/10"
                @click="downloadJson"
              >
                <Download :size="16" :stroke-width="1.75" aria-hidden="true" />
                下载 .json
              </button>
              <!-- E04-REQ-08：接入文档入口（DESIGN.md export-dialog 底部按钮行：text-primary text-xs） -->
              <a
                :href="guideUrl"
                target="_blank"
                rel="noopener"
                class="flex h-8 items-center rounded-lg px-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
                title="在新标签打开使用指南（docs/使用指南.md）"
              >
                使用指南
              </a>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
