/**
 * 状态条与取景用的纯函数（不依赖 Cesium / DOM）。
 *
 * INV-1：顶点数一律按输入边界的未简化原始坐标点计数，
 * 不做任何去重、抽稀或简化，也不存在可配置的简化开关。
 */
import type { NormalizedBoundary } from 'cesium-boundary-25d';

export interface BoundaryBbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** 边界包围盒（经纬度，含洞环；空边界返回零盒避免相机公式出现 Infinity） */
export function boundaryBbox(boundary: NormalizedBoundary): BoundaryBbox {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const polygon of boundary.polygons) {
    for (const ring of [polygon.exterior, ...polygon.holes]) {
      for (const [lon, lat] of ring.positions) {
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
  }
  if (!Number.isFinite(west)) return { west: 0, south: 0, east: 0, north: 0 };
  return { west, south, east, north };
}

/** 输入边界顶点数（外环 + 洞环全部坐标点，未简化） */
export function countBoundaryVertices(boundary: NormalizedBoundary): number {
  let count = 0;
  for (const polygon of boundary.polygons) {
    count += polygon.exterior.positions.length;
    for (const hole of polygon.holes) count += hole.positions.length;
  }
  return count;
}

/** 顶点数千分位回显（EXPERIENCE.md：数字一律 tabular-nums + 千分位） */
export function formatVertexCount(count: number): string {
  return count.toLocaleString('zh-CN');
}

/** 渲染耗时回显：状态条统一「渲染 X.Xs」（EXPERIENCE.md 文案） */
export function formatRenderSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** 计时回显（Toast / 调试用，毫秒精度） */
export function formatMs(ms: number): string {
  return ms >= 100 ? `${Math.round(ms)}ms` : `${ms.toFixed(1)}ms`;
}
