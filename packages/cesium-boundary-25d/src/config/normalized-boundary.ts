/**
 * 规范化边界数据契约（E01-REQ-16）。
 * E02 BoundarySource 的对齐目标；BoundaryRenderer#create 的入参形状。
 * INV-1 顶点保真：positions 必须原样来自边界数据，任何实现都不得执行顶点简化。
 */
export interface BoundaryRing {
  /** WGS84 [lon, lat]（度），RFC 7946 环序（外环 CCW、洞 CW） */
  positions: [number, number][];
}

export interface NormalizedBoundaryPolygon {
  exterior: BoundaryRing;
  holes: BoundaryRing[];
}

export interface NormalizedBoundary {
  adcode?: string;
  name?: string;
  polygons: NormalizedBoundaryPolygon[];
}
