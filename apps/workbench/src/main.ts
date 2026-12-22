import { createApp } from 'vue';
import App from './App.vue';
import './styles/main.css';

// 单页工作台：Vue 只承载 HUD，Cesium 画布由 scene/viewer 单例初始化
createApp(App).mount('#app');
