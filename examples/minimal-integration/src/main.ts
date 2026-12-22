import { Cartesian3, Viewer } from 'cesium';
import { BoundaryRenderer, DataVSource, type EffectConfig } from 'cesium-boundary-25d';
import config from './320000.boundary.json';

const viewer = new Viewer('cesiumContainer');
const renderer = new BoundaryRenderer(viewer.scene);
const boundary = await new DataVSource().load('320000'); // 规范化边界，顶点保真
renderer.create(boundary, config as EffectConfig); // 导出的配置即当前效果
viewer.camera.setView({ destination: Cartesian3.fromDegrees(119.1695, 32.9405, 1200000), orientation: { heading: 0, pitch: (-90 * Math.PI) / 180, roll: 0 } }); // 江苏包围盒中心，正俯视（宿主已有相机可删）
