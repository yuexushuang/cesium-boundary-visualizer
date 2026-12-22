/**
 * 工作台指向正式站点（GitHub Pages 项目页）的固定入口。
 *
 * 这里刻意使用绝对地址而非相对路径：
 * - `pnpm dev:workbench` 下工作台独占 5174 端口根路径，没有同级的 `/docs/` 与门户页，
 *   `../docs/#/使用指南`、`../` 在本地开发时会指向不存在的地址（或被 SPA 回退吞掉）；
 * - Docsify 使用 hash 路由，`#/使用指南` 不会发给服务器，直接写中文即可（浏览器会自动编码），
 *   从工作台跳转与直接打开文档页行为一致。
 */
const SITE_ORIGIN = 'https://yuexushuang.github.io/cesium-boundary-visualizer';

/** 站点主页（右上角工具条的「返回主页」图标按钮入口） */
export const HOME_URL = `${SITE_ORIGIN}/`;

/** 在线使用指南（Docsify 文档站，默认落在「使用指南」页） */
export const GUIDE_URL = `${SITE_ORIGIN}/docs/#/使用指南`;
