/**
 * 运行时 Cesium 命名空间（兼容旧版双实例问题）。
 *
 * 宿主若通过 <script> 引入 Cesium（挂载 window.Cesium），又用打包器引入本库，
 * 打包器会额外内联一份 cesium 模块。旧版 Cesium（如 1.67）的 ContextLimits 是
 * 模块级单例，副本从未创建过 WebGL Context，值恒为 0，渲染 Primitive 时会抛出
 * "Vertex texture fetch support is required"。
 *
 * 因此这里的值统一取自"优先宿主全局、无全局才回退打包导入"的命名空间，
 * 保证图元 / 材质与真正创建 viewer/scene 的那份 Cesium 同源；
 * 类型则单独用别名再导出，使 `Cesium.Xxx` 仍可作类型使用。
 */
import type * as CesiumTypes from 'cesium';
import * as CesiumReal from 'cesium';

// 运行时命名空间：宿主全局的 Cesium 才是真正创建 scene 的那一份
const Cesium = (globalThis as unknown as { Cesium?: typeof CesiumReal }).Cesium ?? CesiumReal;

// 类型：纯类型别名，与下面的值分属不同命名空间，可同名共存（编译期擦除）
export type Color = CesiumTypes.Color;
export type Material = CesiumTypes.Material;
export type Cartesian3 = CesiumTypes.Cartesian3;
export type PolygonHierarchy = CesiumTypes.PolygonHierarchy;
export type PolygonGeometry = CesiumTypes.PolygonGeometry;
export type VertexFormat = CesiumTypes.VertexFormat;
export type Primitive = CesiumTypes.Primitive;
export type GeometryInstance = CesiumTypes.GeometryInstance;
export type MaterialAppearance = CesiumTypes.MaterialAppearance;
export type PolylineGeometry = CesiumTypes.PolylineGeometry;
export type PolylineMaterialAppearance = CesiumTypes.PolylineMaterialAppearance;
export type UrlTemplateImageryProvider = CesiumTypes.UrlTemplateImageryProvider;
export type ImageryLayer = CesiumTypes.ImageryLayer;
export type Scene = CesiumTypes.Scene;
export type GroundPrimitive = CesiumTypes.GroundPrimitive;
export type GroundPolylinePrimitive = CesiumTypes.GroundPolylinePrimitive;
export type GroundPolylineGeometry = CesiumTypes.GroundPolylineGeometry;

// 值：全部取自上面解析出的命名空间，确保图元 / 材质与 scene 同源
// （新增 Cesium 值用法时需在此登记）
export const Color = Cesium.Color;
export const Material = Cesium.Material;
export const Cartesian3 = Cesium.Cartesian3;
export const PolygonHierarchy = Cesium.PolygonHierarchy;
export const PolygonGeometry = Cesium.PolygonGeometry;
export const VertexFormat = Cesium.VertexFormat;
export const Primitive = Cesium.Primitive;
export const GroundPrimitive = Cesium.GroundPrimitive;
export const GroundPolylinePrimitive = Cesium.GroundPolylinePrimitive;
export const GroundPolylineGeometry = Cesium.GroundPolylineGeometry;
export const GeometryInstance = Cesium.GeometryInstance;
export const MaterialAppearance = Cesium.MaterialAppearance;
export const PolylineGeometry = Cesium.PolylineGeometry;
export const PolylineMaterialAppearance = Cesium.PolylineMaterialAppearance;
export const UrlTemplateImageryProvider = Cesium.UrlTemplateImageryProvider;
export const Math = Cesium.Math;
