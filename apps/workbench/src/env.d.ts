/// <reference types="vite/client" />

/** Vue 单文件组件在 tsc 侧的模块声明（构建由 @vitejs/plugin-vue 负责） */
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}
