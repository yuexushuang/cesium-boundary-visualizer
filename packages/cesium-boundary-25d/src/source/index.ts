/**
 * source 模块导出面（contract.yaml §9 moduleSurface；AD-14）。
 *
 * 导出：接口与公共类型、DataV 默认实现、自定义 GeoJSON 实现。
 * 转换器（convert.ts）与 GCJ-02 反算实现（gcj02.ts）**不导出**——公开即出现第二数据入口。
 */
export type {
  BoundaryLevel,
  BoundaryNode,
  BoundarySource,
  BoundarySourceOptions,
  LoadOptions,
} from './boundary-source';
export { DataVSource } from './datav-source';
export type { DataVSourceOptions } from './datav-source';
export { GeoJsonSource } from './geojson-source';
export type { GeoJsonSourceOptions } from './geojson-source';
