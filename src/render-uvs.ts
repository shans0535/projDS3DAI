import type { Vec3 } from "./model";

export type Vec2 = [number, number];

export const projectedUvs = (vertices: Vec3[], indices: number[]): Vec2[] => {
  const normals = vertices.map((): Vec3 => [0, 0, 0]);
  for (let index = 0; index < indices.length; index += 3) {
    const a = vertices[indices[index]];
    const b = vertices[indices[index + 1]];
    const c = vertices[indices[index + 2]];
    if (!a || !b || !c) continue;
    const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal: Vec3 = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0],
    ];
    for (const vertexIndex of indices.slice(index, index + 3)) {
      normals[vertexIndex][0] += normal[0];
      normals[vertexIndex][1] += normal[1];
      normals[vertexIndex][2] += normal[2];
    }
  }
  return vertices.map(([x, y, z], index) => {
    const [nx, ny, nz] = normals[index].map(Math.abs) as Vec3;
    if (ny >= nx && ny >= nz) return [x, z];
    if (nx >= nz) return [z, y];
    return [x, y];
  });
};
