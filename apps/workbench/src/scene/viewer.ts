/**
 * 场景入口：Viewer 单例的唯一持有方（架构脊柱：apps/workbench · scene entry）。
 *
 * 只做三件事：创建 / 销毁 Viewer、切换明暗底图、相机取景。
 * 图元生命周期归 BoundaryRenderer（AD-4），本模块永不触碰 scene.primitives。
 */
import * as Cesium from 'cesium';
import type { BoundaryBbox } from '../lib/metrics';

export type ThemeMode = 'light' | 'dark';

/** 底图（ArcGIS Canvas Gray 系列；与集成示例同源，按明暗切换）。
 *  瓦片主机用 server.arcgisonline.com：与库内裁剪影像同主机（services.* 在部分网络环境不可达，
 *  两者为同一 ArcGIS 瓦片服务的别名，地图内容不变）。 */
const BASE_MAP_URLS: Readonly<Record<ThemeMode, string>> = {
  light:
    'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  dark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
};
const BASE_MAP_MAX_LEVEL = 16;

/** 球体基色（底图瓦片未到时的兜底，与 UI 主题同刻切换） */
const GLOBE_BASE_COLORS: Readonly<Record<ThemeMode, string>> = {
  light: '#e8eef4',
  dark: '#0c1a24',
};

/**
 * 取景参数（2026-12-15 用户改版：选择区划 / 上传 GeoJSON 后改为 −90° 正俯视，并自动缩放使区域完整入镜）：
 * 由包围盒的经纬跨度、相机视场角与画布宽高比反算所需高度；FIT_MARGIN 让区域占视口约 85%，
 * 四周留少量余量，顶面抬升 / 缓冲外扩不会被裁切。
 */
const CAMERA_FIT_MARGIN = 0.85;
const CAMERA_MIN_HEIGHT = 5_000;
// 上限留足：横屏时垂直视场比 fov 小很多，全国尺度 / 超大 GeoJSON 也需要更高的相机
const CAMERA_MAX_HEIGHT = 30_000_000;
const CAMERA_MIN_SPAN_DEG = 0.02;
/** 每度对应的地面米数（用于俯视取景高度估算） */
const METERS_PER_DEGREE = 111_320;
/** 正俯视俯仰角：−90°（垂直向下） */
const TOP_DOWN_PITCH_RADIANS = -Math.PI / 2;
/** 中国全景兜底用的倾角（仅 HOME_VIEW 使用，区划取景一律正俯视） */
const CAMERA_HOME_PITCH_RADIANS = Math.PI * (-46 / 180);
const CAMERA_FLY_DURATION_SECONDS = 1.0;

/** 无区划时的中国全景（视图重置 / 首屏兜底） */
const HOME_VIEW = { lon: 104.2, lat: 20.5, height: 4_200_000 };

let viewer: Cesium.Viewer | null = null;
/** 当前底图图层（index 0；主题切换时整层替换，库挂接的裁剪影像层保持在基线之上） */
let baseLayer: Cesium.ImageryLayer | null = null;

/** 创建 Viewer 单例：关闭全部 widget，交由 HUD 承担全部操作入口 */
export function initViewer(container: HTMLElement, theme: ThemeMode): Cesium.Viewer {
  if (viewer && !viewer.isDestroyed()) return viewer;
  // 离线可用：不依赖 Ion 资产
  Cesium.Ion.defaultAccessToken = '';

  viewer = new Cesium.Viewer(container, {
    animation: false,
    baseLayerPicker: false,
    fullscreenButton: false,
    geocoder: false,
    homeButton: false,
    infoBox: false,
    navigationHelpButton: false,
    sceneModePicker: false,
    selectionIndicator: false,
    timeline: false,
    baseLayer: false,
  });

  viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString(GLOBE_BASE_COLORS[theme]);
  viewer.scene.globe.enableLighting = false;
  viewer.scene.globe.depthTestAgainstTerrain = false;
  viewer.scene.sun.show = false;
  viewer.scene.moon.show = false;
  viewer.scene.screenSpaceCameraController.minimumZoomDistance = 300;

  applyBaseMap(theme);
  return viewer;
}

/** 当前场景（未初始化时返回 null，调用方负责兜底） */
export function getViewer(): Cesium.Viewer | null {
  return viewer && !viewer.isDestroyed() ? viewer : null;
}

/** 明暗底图切换：替换 imageryLayers 第 0 层（浅色 Light Gray / 深色 Dark Gray） */
export function applyBaseMap(theme: ThemeMode): void {
  const sceneViewer = getViewer();
  if (!sceneViewer) return;
  const layers = sceneViewer.imageryLayers;
  if (baseLayer) {
    layers.remove(baseLayer, true);
    baseLayer = null;
  }
  baseLayer = layers.addImageryProvider(
    new Cesium.UrlTemplateImageryProvider({
      url: BASE_MAP_URLS[theme],
      maximumLevel: BASE_MAP_MAX_LEVEL,
    }),
    0,
  );
  sceneViewer.scene.globe.baseColor = Cesium.Color.fromCssColorString(GLOBE_BASE_COLORS[theme]);
}

export interface FlyToBboxOptions {
  /** 飞行动画时长（秒） */
  duration?: number;
  /** 顶面抬升高度（m）：相机需再抬高同样距离，才能按顶面而非地面取景 */
  liftHeightMeters?: number;
  /** 缓冲宽度（m）：缓冲外扩会让顶面大于原始边界，取景时一并计入 */
  bufferMeters?: number;
}

/** 按包围盒、视场角与画布宽高比计算正俯视取景高度（保证区域完整入镜） */
function topDownHeightForBbox(
  sceneViewer: Cesium.Viewer,
  bbox: BoundaryBbox,
  liftHeightMeters: number,
  bufferMeters: number,
): number {
  const centerLat = (bbox.south + bbox.north) * 0.5;
  const latSpan = Math.max(bbox.north - bbox.south, CAMERA_MIN_SPAN_DEG);
  const lonSpan = Math.max(bbox.east - bbox.west, CAMERA_MIN_SPAN_DEG);
  // 经纬跨度换算为地面米数：纬度按每度米数，经度随纬度收窄（cos φ）；再并入缓冲外扩的宽度
  const latMeters = latSpan * METERS_PER_DEGREE + bufferMeters * 2;
  const lonMeters = lonSpan * METERS_PER_DEGREE * Math.max(Math.cos((centerLat * Math.PI) / 180), 0.01) + bufferMeters * 2;
  const frustum = sceneViewer.camera.frustum;
  const fov = 'fov' in frustum ? frustum.fov : Math.PI / 3;
  const canvas = sceneViewer.canvas;
  const aspect = canvas.clientWidth > 0 && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 1;
  const tanHalfFov = Math.tan(fov / 2);
  // Cesium 的 PerspectiveFrustum.fov 语义：画布宽 > 高时是水平 FOV，否则才是垂直 FOV。
  // 之前按「总是垂直 FOV」计算，横屏下会用大出 aspect 倍的视场，导致取景过近把区域裁掉。
  const tanHalfVertical = aspect >= 1 ? tanHalfFov / aspect : tanHalfFov;
  const tanHalfHorizontal = tanHalfVertical * aspect;
  // 俯视时视口半高 = 相机到顶面距离 × tan(垂直视场/2)，半宽 = 半高 × aspect；取两者中更吃高度的方向
  const heightForLat = latMeters / (2 * tanHalfVertical);
  const heightForLon = lonMeters / (2 * tanHalfHorizontal);
  const distanceToTop = Math.max(heightForLat, heightForLon) / CAMERA_FIT_MARGIN;
  // 相机高度为椭球高度：顶面抬升后需叠加抬升量，才能保持相同的顶面取景距离
  const height = distanceToTop + Math.max(liftHeightMeters, 0);
  return Math.min(Math.max(height, CAMERA_MIN_HEIGHT + Math.max(liftHeightMeters, 0)), CAMERA_MAX_HEIGHT);
}

/**
 * 相机飞往区划取景（选择区划 / 导入 GeoJSON 成功后调用）：
 * 2026-12-15 用户改版——−90° 正俯视、对准包围盒中心，并按视口反算高度使区域完整显示。
 */
export function flyToBbox(bbox: BoundaryBbox, options: FlyToBboxOptions = {}): void {
  const sceneViewer = getViewer();
  if (!sceneViewer) return;
  const { duration = CAMERA_FLY_DURATION_SECONDS, liftHeightMeters = 0, bufferMeters = 0 } = options;
  const centerLon = (bbox.west + bbox.east) * 0.5;
  const centerLat = (bbox.south + bbox.north) * 0.5;
  const height = topDownHeightForBbox(sceneViewer, bbox, liftHeightMeters, bufferMeters);
  sceneViewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(centerLon, centerLat, height),
    orientation: { heading: 0, pitch: TOP_DOWN_PITCH_RADIANS, roll: 0 },
    duration,
  });
}

/** 相机回到中国全景（无区划 / 视图重置兜底） */
export function flyToHome(): void {
  const sceneViewer = getViewer();
  if (!sceneViewer) return;
  sceneViewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(HOME_VIEW.lon, HOME_VIEW.lat, HOME_VIEW.height),
    orientation: { heading: 0, pitch: CAMERA_HOME_PITCH_RADIANS, roll: 0 },
    duration: CAMERA_FLY_DURATION_SECONDS,
  });
}

/** 视图重置：有区划则复位到该区划正俯视取景，否则回到全景（不重置任何配置参数） */
export function resetCamera(bbox: BoundaryBbox | null, options: FlyToBboxOptions = {}): void {
  if (bbox) flyToBbox(bbox, options);
  else flyToHome();
}

/** 销毁 Viewer（应用卸载时调用；图元应先由渲染器 destroy） */
export function destroyViewer(): void {
  if (viewer && !viewer.isDestroyed()) viewer.destroy();
  viewer = null;
  baseLayer = null;
}
