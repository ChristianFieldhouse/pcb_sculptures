// geometry.js — Vector math, mesh bounds, and OBJ / SVG exporters

// ---------- Vector helpers ----------
export function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function vCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}
export function vLen(a) { return Math.hypot(a[0], a[1], a[2]); }
export function vDist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
export function vNorm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function faceNormal(vertices, f) {
  const a = vertices[f[0]], b = vertices[f[1]], c = vertices[f[2]];
  return vNorm(vCross(vSub(b, a), vSub(c, a)));
}

export function computeBounds(vertices) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of vertices) {
    if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5]
  };
}

export function normalizeMesh(mesh) {
  const b = computeBounds(mesh.vertices);
  const maxDim = Math.max(b.size[0], b.size[1], b.size[2]) || 1;
  const scale = 1.8 / maxDim;
  const vertices = mesh.vertices.map(v => [
    (v[0] - b.center[0]) * scale,
    (v[1] - b.center[1]) * scale,
    (v[2] - b.center[2]) * scale
  ]);
  return { vertices, faces: mesh.faces.map(f => [...f]) };
}

export function exportOBJ(mesh, heightMm = 150) {
  const b = computeBounds(mesh.vertices);
  const scale = heightMm / (b.size[1] || 1);
  let out = `# LED PCB Sculpture (Height: ${heightMm} mm)\n`;
  for (const v of mesh.vertices) {
    out += `v ${(v[0] * scale).toFixed(4)} ${(v[1] * scale).toFixed(4)} ${(v[2] * scale).toFixed(4)}\n`;
  }
  for (const f of mesh.faces) {
    out += `f ${f.map(vi => vi + 1).join(' ')}\n`;
  }
  return out;
}

export function exportTemplatesSVG(templates, counts, heightMm, meshBounds, gapMm = 1.0) {
  const scale = heightMm / (meshBounds.size[1] || 1);
  const pad = 12;
  let xCursor = pad;
  let maxH = 0;
  const items = [];

  for (let i = 0; i < templates.length; i++) {
    const t = templates[i];
    if (!t || counts[i] === 0) continue;
    const pts = t.pts2d.map(p => [p[0] * scale, p[1] * scale]);
    const insetPts = pts.map(p => {
      const len = Math.hypot(p[0], p[1]) || 1;
      const shrink = Math.max(0.2, (len - gapMm * 0.5) / len);
      return [p[0] * shrink, p[1] * shrink];
    });

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of insetPts) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    }
    const w = maxX - minX, h = maxY - minY;
    if (h > maxH) maxH = h;
    items.push({ idx: i, pts: insetPts, minX, minY, w, h, x: xCursor, count: counts[i], edgesMm: t.edges.map(e => e * scale), anglesDeg: t.angles });
    xCursor += w + pad;
  }

  const totalW = Math.max(100, xCursor);
  const totalH = Math.max(60, maxH + pad * 2 + 16);

  let svg = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  svg += `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW.toFixed(2)}mm" height="${totalH.toFixed(2)}mm" viewBox="0 0 ${totalW.toFixed(2)} ${totalH.toFixed(2)}">\n`;
  svg += `  <!-- KiCad Edge.Cuts ready: 1 user unit = 1 mm -->\n`;

  for (const it of items) {
    const ox = it.x - it.minX;
    const oy = pad - it.minY;
    const poly = it.pts.map(p => `${(p[0] + ox).toFixed(3)},${(p[1] + oy).toFixed(3)}`).join(' ');
    svg += `  <g id="PCB_${it.idx + 1}">\n`;
    svg += `    <polygon points="${poly}" fill="none" stroke="#000000" stroke-width="0.25"/>\n`;
    svg += `    <text x="${(it.x + it.w * 0.5).toFixed(2)}" y="${(pad + it.h + 8).toFixed(2)}" font-family="monospace" font-size="3.5" text-anchor="middle">PCB #${it.idx + 1} (x${it.count}) — ${it.edgesMm.map(e => e.toFixed(1)).join(' / ')} mm</text>\n`;
    svg += `  </g>\n`;
  }
  svg += `</svg>\n`;
  return svg;
}
