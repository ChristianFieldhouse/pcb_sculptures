// optimizer.js — Regular Polygon Templates & 3D Rigid Procrustes Alignment
import { vSub, vCross, vDist, vNorm } from './geometry.js';

// Regular m-gon template (Equilateral 3-gon, Square 4-gon, Pentagon 5-gon, Hexagon 6-gon)
// All polygons share ONE universal edge length L so every board mates cleanly with every other board.
export function regularPolygonTemplate(sides, L) {
  L = Math.max(1e-4, L);
  const R = L / (2 * Math.sin(Math.PI / sides));
  const pts2d = [];
  for (let i = 0; i < sides; i++) {
    const a = (i * 2 * Math.PI) / sides - Math.PI / 2 + Math.PI / sides;
    pts2d.push([R * Math.cos(a), R * Math.sin(a)]);
  }
  const intAngle = ((sides - 2) * 180) / sides;
  const area = (sides * L * L) / (4 * Math.tan(Math.PI / sides));
  const names = { 3: 'Triangle', 4: 'Square', 5: 'Pentagon', 6: 'Hexagon' };
  return {
    sides,
    name: names[sides] || `${sides}-gon`,
    edges: new Array(sides).fill(L),
    pts2d,
    angles: new Array(sides).fill(intAngle),
    area
  };
}

// Closed-form 3D rigid Procrustes alignment of a regular m-gon template onto an m-vertex 3D face
export function alignRegularPolygon(template, faceVerts3d) {
  const m = faceVerts3d.length;
  let cx = 0, cy = 0, cz = 0;
  for (const v of faceVerts3d) { cx += v[0]; cy += v[1]; cz += v[2]; }
  cx /= m; cy /= m; cz /= m;

  // Newell normal
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < m; i++) {
    const a = faceVerts3d[i], b = faceVerts3d[(i + 1) % m];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const n = vNorm([nx, ny, nz]);
  const e1 = vNorm(vSub(faceVerts3d[1], faceVerts3d[0]));
  const e2 = vCross(n, e1);

  const p = faceVerts3d.map(v => {
    const rx = v[0] - cx, ry = v[1] - cy, rz = v[2] - cz;
    return [rx * e1[0] + ry * e1[1] + rz * e1[2], rx * e2[0] + ry * e2[1] + rz * e2[2]];
  });

  const q = template.pts2d;
  let cosS = 0, sinS = 0;
  for (let i = 0; i < m; i++) {
    cosS += q[i][0] * p[i][0] + q[i][1] * p[i][1];
    sinS += q[i][0] * p[i][1] - q[i][1] * p[i][0];
  }
  const len = Math.hypot(cosS, sinS) || 1;
  const ct = cosS / len, st = sinS / len;

  const target3d = new Array(m);
  let maxRelErr = 0;
  const L = template.edges[0] || 1e-6;
  for (let i = 0; i < m; i++) {
    const rx = q[i][0] * ct - q[i][1] * st;
    const ry = q[i][0] * st + q[i][1] * ct;
    target3d[i] = [
      cx + rx * e1[0] + ry * e2[0],
      cy + rx * e1[1] + ry * e2[1],
      cz + rx * e1[2] + ry * e2[2]
    ];
    const actualEdge = vDist(faceVerts3d[i], faceVerts3d[(i + 1) % m]);
    const re = Math.abs(actualEdge - L) / L;
    if (re > maxRelErr) maxRelErr = re;
    const vErr = vDist(faceVerts3d[i], target3d[i]) / L;
    if (vErr > maxRelErr) maxRelErr = vErr;
  }
  return { target3d, maxRelErr };
}
