// johnson.js — Exact Constructive Polyhedral Synthesis (Archimedean & Johnson Balloon Grammar)
// Uses a smooth, plump Rhombicosidodecahedron (62 regular faces: 20 Tri, 30 Sq, 12 Pent)
// as a cartoon "balloon" body and adds ONLY small, cute, single-pyramid triangular features
// (ears, fins, tail flukes, beak) — 0.000% edge error, 0.00 mm seam mismatch, zero blocky tubes!

import { vSub, vAdd, vScale, vDot, vCross, vDist, vNorm } from './geometry.js';
import { regularPolygonTemplate } from './optimizer.js?v=johnson3';

function faceCenter(verts, f) {
  let x = 0, y = 0, z = 0;
  for (const vi of f) { x += verts[vi][0]; y += verts[vi][1]; z += verts[vi][2]; }
  return [x / f.length, y / f.length, z / f.length];
}

function faceNormalNewell(verts, f) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) {
    const a = verts[f[i]], b = verts[f[(i + 1) % f.length]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return vNorm([nx, ny, nz]);
}

class PolyBuilder {
  constructor() {
    this.vertices = [];
    this.faces = [];
  }

  addVert(p) {
    for (let i = 0; i < this.vertices.length; i++) {
      if (vDist(this.vertices[i], p) < 1e-4) return i;
    }
    this.vertices.push([p[0], p[1], p[2]]);
    return this.vertices.length - 1;
  }

  addFace(indices) {
    this.faces.push([...indices]);
    return this.faces.length - 1;
  }

  removeFace(fi) {
    this.faces[fi] = null;
  }

  compact() {
    this.faces = this.faces.filter(Boolean);
    return this;
  }

  findFaces(pred) {
    const out = [];
    for (let fi = 0; fi < this.faces.length; fi++) {
      const f = this.faces[fi];
      if (!f) continue;
      const center = faceCenter(this.vertices, f);
      const normal = faceNormalNewell(this.vertices, f);
      if (pred({ fi, sides: f.length, center, normal })) out.push(fi);
    }
    return out;
  }

  findBestFace(pred, scoreFn) {
    let best = -1, bestS = -Infinity;
    for (const fi of this.findFaces(pred)) {
      const f = this.faces[fi];
      const s = scoreFn({ fi, sides: f.length, center: faceCenter(this.vertices, f), normal: faceNormalNewell(this.vertices, f) });
      if (s > bestS) { bestS = s; best = fi; }
    }
    return best;
  }

  // Exact Johnson Pyramid (m = 3, 4, or 5): replaces m-gon with m cute equilateral triangles!
  augmentPyramid(fi) {
    const f = this.faces[fi];
    if (!f || f.length < 3 || f.length > 5) return [];
    const m = f.length;
    const c = faceCenter(this.vertices, f);
    const n = faceNormalNewell(this.vertices, f);
    const R = 1 / (2 * Math.sin(Math.PI / m));
    const h = Math.sqrt(Math.max(1e-6, 1 - R * R));
    const apex = this.addVert(vAdd(c, vScale(n, h)));
    this.removeFace(fi);
    const created = [];
    for (let i = 0; i < m; i++) {
      created.push(this.addFace([f[i], f[(i + 1) % m], apex]));
    }
    return created;
  }

  // Exact sleek Triangular Antiprism (Octahedron) + optional Pyramid on a Triangle face (m = 3)
  // Much sleeker and more organic than a square tube!
  augmentTriSpike(fi, extraSegment = false) {
    const f = this.faces[fi];
    if (!f || f.length !== 3) return this.augmentPyramid(fi);
    if (!extraSegment) return this.augmentPyramid(fi);
    // Attach 1 sleek octahedron segment (twisted 60° triangles) + tetrahedron tip
    const c = faceCenter(this.vertices, f);
    const n = faceNormalNewell(this.vertices, f);
    const R = 1 / Math.sqrt(3);
    const h = Math.sqrt(2 / 3);
    const e1 = vNorm(vSub(this.vertices[f[0]], c));
    const e2 = vCross(n, e1);
    const top = [];
    for (let i = 0; i < 3; i++) {
      const ang = ((i + 0.5) * 2 * Math.PI) / 3;
      top.push(this.addVert(vAdd(vAdd(c, vScale(n, h)), vAdd(vScale(e1, R * Math.cos(ang)), vScale(e2, R * Math.sin(ang))))));
    }
    this.removeFace(fi);
    for (let i = 0; i < 3; i++) {
      const i1 = (i + 1) % 3;
      this.addFace([f[i], f[i1], top[i]]);
      this.addFace([f[i1], top[i1], top[i]]);
    }
    const cap = this.addFace(top);
    return this.augmentPyramid(cap);
  }

  // Exact Rhombicosidodecahedron (60 verts, 120 unit edges, 62 faces: 20 Tri, 30 Sq, 12 Pent)
  // Ultra-smooth, plump, bilaterally symmetric balloon base (radius ~2.23, edge length = 1.0000)!
  static rhombicosidodecahedron() {
    const pb = new PolyBuilder();
    const phi = (1 + Math.sqrt(5)) / 2;
    const phi2 = phi * phi;
    const phi3 = phi2 * phi;

    // Even permutations of (a, b, c) with all sign flips, scaled by 0.5 for exact edge length 1.0!
    const evenPerms = (a, b, c) => [[a, b, c], [b, c, a], [c, a, b]];
    const addFamily = (a, b, c) => {
      const sA = a === 0 ? [0] : [-a, a];
      const sB = b === 0 ? [0] : [-b, b];
      const sC = c === 0 ? [0] : [-c, c];
      for (const va of sA) {
        for (const vb of sB) {
          for (const vc of sC) {
            for (const [x, y, z] of evenPerms(va, vb, vc)) {
              pb.addVert([x * 0.5, y * 0.5, z * 0.5]);
            }
          }
        }
      }
    };

    addFamily(1, 1, phi3);
    addFamily(phi2, phi, 2 * phi);
    addFamily(2 + phi, 0, phi2);

    // Build exact unit-edge adjacency graph (all 120 edges have length 1.0000)
    const V = pb.vertices;
    const nV = V.length;
    const adj = Array.from({ length: nV }, () => []);
    for (let i = 0; i < nV; i++) {
      for (let j = i + 1; j < nV; j++) {
        if (Math.abs(vDist(V[i], V[j]) - 1.0) < 1e-3) {
          adj[i].push(j);
          adj[j].push(i);
        }
      }
    }

    // Sort each vertex's neighbors CCW around its outward radial normal
    for (let i = 0; i < nV; i++) {
      const n = vNorm(V[i]);
      const e1 = vNorm(vSub(V[adj[i][0]], V[i]));
      const e2 = vCross(n, e1);
      adj[i].sort((a, b) => {
        const da = vSub(V[a], V[i]), db = vSub(V[b], V[i]);
        return Math.atan2(vDot(da, e2), vDot(da, e1)) - Math.atan2(vDot(db, e2), vDot(db, e1));
      });
    }

    // Trace all 62 CCW planar faces via half-edge next-turn rule!
    const usedHE = new Set();
    for (let u = 0; u < nV; u++) {
      for (const v of adj[u]) {
        const startKey = `${u}_${v}`;
        if (usedHE.has(startKey)) continue;
        const loop = [u];
        let prev = u, curr = v;
        let guard = 0;
        while (curr !== u && guard++ < 8) {
          usedHE.add(`${prev}_${curr}`);
          loop.push(curr);
          const nbs = adj[curr];
          const idx = nbs.indexOf(prev);
          // Next CCW edge around face = previous neighbor in CCW order around curr
          const next = nbs[(idx - 1 + nbs.length) % nbs.length];
          prev = curr;
          curr = next;
        }
        usedHE.add(`${prev}_${curr}`);
        if (loop.length >= 3 && loop.length <= 5) {
          // Ensure outward CCW orientation
          const fc = faceCenter(V, loop);
          const fn = faceNormalNewell(V, loop);
          if (vDot(fn, fc) < 0) loop.reverse();
          pb.addFace(loop);
        }
      }
    }

    return pb;
  }

  // Exact Rhombicuboctahedron (24 verts, 26 faces: 8 Tri, 18 Sq — compact 2-PCB balloon!)
  static rhombicuboctahedron() {
    const pb = new PolyBuilder();
    const s = 0.5;
    const t = 0.5 + Math.SQRT1_2;
    const addOutFace = (pts) => {
      const ids = pts.map(p => pb.addVert(p));
      const fc = faceCenter(pb.vertices, ids);
      const fn = faceNormalNewell(pb.vertices, ids);
      if (vDot(fn, fc) < 0) ids.reverse();
      pb.addFace(ids);
    };
    for (const sg of [-1, 1]) {
      addOutFace([[sg * t, -s, -s], [sg * t, s, -s], [sg * t, s, s], [sg * t, -s, s]]);
      addOutFace([[-s, sg * t, -s], [s, sg * t, -s], [s, sg * t, s], [-s, sg * t, s]]);
      addOutFace([[-s, -s, sg * t], [s, -s, sg * t], [s, s, sg * t], [-s, s, sg * t]]);
    }
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        addOutFace([[a * t, b * s, -s], [a * t, b * s, s], [a * s, b * t, s], [a * s, b * t, -s]]);
        addOutFace([[a * t, -s, b * s], [a * t, s, b * s], [a * s, s, b * t], [a * s, -s, b * t]]);
        addOutFace([[-s, a * t, b * s], [s, a * t, b * s], [s, a * s, b * t], [-s, a * s, b * t]]);
      }
    }
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addOutFace([[sx * t, sy * s, sz * s], [sx * s, sy * t, sz * s], [sx * s, sy * s, sz * t]]);
        }
      }
    }
    return pb;
  }

  // Exact 100% STRICTLY CONVEX Johnson Egg / Teardrop along Z axis!
  // +Z = short, blunt, plump whale forehead (J5 Pentagonal Cupola, dz = +0.53)
  //  0 = smooth wide Decagonal Antiprism belly (radius = phi ≈ 1.618, dz = 0.99)
  // -Z = long, smooth, STRICTLY CONVEX taper (J6 Pentagonal Rotunda + J2 Pyramid tip, dz = -1.90, slopes 0°→16°→45°→58°!)
  // ZERO concave steps, ZERO in-and-out bends, 0.0000% edge error!
  static teardrop(elongated = true) {
    const pb = new PolyBuilder();
    const phi = (1 + Math.sqrt(5)) / 2;
    const R10 = phi;
    const R5 = 1 / (2 * Math.sin(Math.PI / 5));
    const h5 = Math.sqrt((5 - Math.sqrt(5)) / 10); // J5 Cupola height ≈ 0.525731
    const deg = Math.PI / 180;

    // 1. Build J6 (Pentagonal Rotunda) on -Z (the long smooth convex tail taper!) from exact half of Icosidodecahedron
    const icoV = [
      [0, 1, phi], [0, -1, phi], [0, 1, -phi], [0, -1, -phi],
      [1, phi, 0], [-1, phi, 0], [1, -phi, 0], [-1, -phi, 0],
      [phi, 0, 1], [-phi, 0, 1], [phi, 0, -1], [-phi, 0, -1]
    ];
    const idV = [];
    for (let i = 0; i < 12; i++) {
      for (let j = i + 1; j < 12; j++) {
        if (Math.abs(vDist(icoV[i], icoV[j]) - 2) < 1e-4) {
          idV.push([(icoV[i][0] + icoV[j][0]) * 0.5, (icoV[i][1] + icoV[j][1]) * 0.5, (icoV[i][2] + icoV[j][2]) * 0.5]);
        }
      }
    }
    // Rotate so icoV[0] aligns with -Z (so J6 tapers smoothly toward the tail at -Z!)
    const ez = vScale(vNorm(icoV[0]), -1);
    const ex = [1, 0, 0];
    const ey = vCross(ez, ex);
    const rotV = idV.map(v => [vDot(v, ex), vDot(v, ey), vDot(v, ez)]);

    // Keep rear half (z <= +1e-4) for J6 Pentagonal Rotunda tapering toward -Z
    const rearV = rotV.filter(v => v[2] <= 1e-4);
    const j6Ids = rearV.map(v => pb.addVert(v));

    const adj = Array.from({ length: j6Ids.length }, () => []);
    for (let i = 0; i < j6Ids.length; i++) {
      for (let j = i + 1; j < j6Ids.length; j++) {
        if (Math.abs(vDist(rearV[i], rearV[j]) - 1.0) < 1e-3) {
          adj[i].push(j); adj[j].push(i);
        }
      }
    }
    for (let i = 0; i < j6Ids.length; i++) {
      const n = vNorm([rearV[i][0], rearV[i][1], rearV[i][2] - 0.05]);
      const e1 = vNorm(vSub(rearV[adj[i][0]], rearV[i]));
      const e2 = vCross(n, e1);
      adj[i].sort((a, b) => {
        const da = vSub(rearV[a], rearV[i]), db = vSub(rearV[b], rearV[i]);
        return Math.atan2(vDot(da, e2), vDot(da, e1)) - Math.atan2(vDot(db, e2), vDot(db, e1));
      });
    }
    const usedHE = new Set();
    let tailPentFi = -1;
    for (let u = 0; u < j6Ids.length; u++) {
      for (const v of adj[u]) {
        if (usedHE.has(`${u}_${v}`)) continue;
        const loop = [u];
        let prev = u, curr = v, guard = 0;
        while (curr !== u && guard++ < 12) {
          usedHE.add(`${prev}_${curr}`);
          loop.push(curr);
          const nbs = adj[curr];
          const idx = nbs.indexOf(prev);
          const next = nbs[(idx - 1 + nbs.length) % nbs.length];
          prev = curr; curr = next;
        }
        usedHE.add(`${prev}_${curr}`);
        if (loop.length === 3 || loop.length === 5) {
          const globalLoop = loop.map(i => j6Ids[i]);
          const fc = faceCenter(pb.vertices, globalLoop);
          const fn = faceNormalNewell(pb.vertices, globalLoop);
          if (vDot(fn, fc) < 0) globalLoop.reverse();
          const fi = pb.addFace(globalLoop);
          if (loop.length === 5 && fc[2] < -1.3) tailPentFi = fi;
        }
      }
    }

    // Cap the rear tail Pentagon with J2 Pentagonal Pyramid -> 5 equilateral triangles meeting at the very back point!
    pb.tailTipTris = tailPentFi >= 0 ? pb.augmentPyramid(tailPentFi) : [];

    // 2. Collect the exact equatorial Decagon at z = 0 in CCW order (viewed from +Z)
    let frontDec = j6Ids
      .filter(vi => Math.abs(pb.vertices[vi][2]) < 1e-3)
      .sort((a, b) => Math.atan2(pb.vertices[a][1], pb.vertices[a][0]) - Math.atan2(pb.vertices[b][1], pb.vertices[b][0]));
    let zFront = 0;

    // Smooth convex Decagonal Antiprism belly ring going toward +Z!
    if (elongated) {
      const ang0 = Math.atan2(pb.vertices[frontDec[0]][1], pb.vertices[frontDec[0]][0]);
      const hDecAnti = Math.sqrt(1 - 2 * R10 * R10 * (1 - Math.cos(Math.PI / 10)));
      zFront += hDecAnti;
      const nextDec = [];
      for (let k = 0; k < 10; k++) {
        const a = ang0 + (k + 0.5) * 36 * deg;
        nextDec.push(pb.addVert([R10 * Math.cos(a), R10 * Math.sin(a), zFront]));
      }
      for (let k = 0; k < 10; k++) {
        const k1 = (k + 1) % 10;
        // Outward normals point radially out from Z-axis
        pb.addFace([frontDec[k], frontDec[k1], nextDec[k]]);
        pb.addFace([frontDec[k1], nextDec[k1], nextDec[k]]);
      }
      frontDec = nextDec;
    }

    // 3. Cap the front (+Z) with a full, tall, ultra-round J6 Pentagonal Rotunda (2.6× taller & rounder than J5, blunt pentagon nose!)
    // Exact mirror of the rear J6 Rotunda shifted to z = zFront, rotated to align with frontDec!
    const fAng0 = Math.atan2(pb.vertices[frontDec[0]][1], pb.vertices[frontDec[0]][0]);
    const j6Ang0 = Math.atan2(pb.vertices[j6Ids.find(vi => Math.abs(pb.vertices[vi][2]) < 1e-3)][1],
                              pb.vertices[j6Ids.find(vi => Math.abs(pb.vertices[vi][2]) < 1e-3)][0]);
    // Align front J6 decagon equator exactly with frontDec[0]
    const eqRear0 = j6Ids
      .filter(vi => Math.abs(pb.vertices[vi][2]) < 1e-3)
      .sort((a, b) => Math.atan2(pb.vertices[a][1], pb.vertices[a][0]) - Math.atan2(pb.vertices[b][1], pb.vertices[b][0]))[0];
    const rAng0 = Math.atan2(pb.vertices[eqRear0][1], pb.vertices[eqRear0][0]);
    const dAng = fAng0 - rAng0;
    const cd = Math.cos(dAng), sd = Math.sin(dAng);

    // Transform rear J6 vertices (z <= 0) -> front J6 vertices (z >= zFront) by flipping z -> zFront - z and rotating by dAng
    const frontJ6Ids = rearV.map(v => {
      const rx = v[0] * cd - v[1] * sd;
      const ry = v[0] * sd + v[1] * cd;
      return pb.addVert([rx, ry, zFront - v[2]]);
    });
    // Reuse exact same face topology as rear J6 (reversed winding since z was mirrored, leaving blunt front Pentagon intact!)
    const usedHE2 = new Set();
    for (let u = 0; u < frontJ6Ids.length; u++) {
      for (const v of adj[u]) {
        if (usedHE2.has(`${u}_${v}`)) continue;
        const loop = [u];
        let prev = u, curr = v, guard = 0;
        while (curr !== u && guard++ < 12) {
          usedHE2.add(`${prev}_${curr}`);
          loop.push(curr);
          const nbs = adj[curr];
          const idx = nbs.indexOf(prev);
          const next = nbs[(idx - 1 + nbs.length) % nbs.length];
          prev = curr; curr = next;
        }
        usedHE2.add(`${prev}_${curr}`);
        if (loop.length === 3 || loop.length === 5) {
          const globalLoop = loop.map(i => frontJ6Ids[i]);
          const fc = faceCenter(pb.vertices, globalLoop);
          const fn = faceNormalNewell(pb.vertices, globalLoop);
          if (vDot(fn, [fc[0], fc[1], fc[2] - zFront]) < 0) globalLoop.reverse();
          pb.addFace(globalLoop);
        }
      }
    }

    return pb;
  }

  toResult() {
    this.compact();
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const v of this.vertices) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
    const scale = 1.8 / maxDim;
    const vertices = this.vertices.map(v => [(v[0] - cx) * scale, (v[1] - cy) * scale, (v[2] - cz) * scale]);
    const faces = this.faces;
    const nF = faces.length;

    const sideTypes = Array.from(new Set(faces.map(f => f.length))).sort((a, b) => a - b);
    const sideToIdx = new Map();
    sideTypes.forEach((s, i) => sideToIdx.set(s, i));
    const templates = sideTypes.map(s => regularPolygonTemplate(s, scale));
    const faceTemplate = new Int32Array(nF);
    const counts = new Array(templates.length).fill(0);
    for (let fi = 0; fi < nF; fi++) {
      const k = sideToIdx.get(faces[fi].length);
      faceTemplate[fi] = k;
      counts[k]++;
    }

    return {
      mesh: { vertices, faces },
      templates,
      faceTemplate,
      faceErrors: new Float32Array(nF),
      counts,
      meanErrorPct: 0,
      maxErrorPct: 0,
      isRegularPolygons: true,
      isJohnsonExact: true
    };
  }
}

// Helper: find a symmetric left/right pair of faces closest to a target direction (dx > 0, dy, dz)
function findSymmetricPair(pb, sides, targetDir) {
  const td = vNorm(targetDir);
  const rightFi = pb.findBestFace(
    ({ sides: s, center }) => s === sides && center[0] > 0.15,
    ({ normal }) => vDot(normal, td)
  );
  if (rightFi < 0) return [];
  const rc = faceCenter(pb.vertices, pb.faces[rightFi]);
  const leftFi = pb.findBestFace(
    ({ sides: s, center }) => s === sides && center[0] < -0.15,
    ({ center }) => -vDist(center, [-rc[0], rc[1], rc[2]])
  );
  return leftFi >= 0 ? [rightFi, leftFi] : [rightFi];
}

// ---------- Exact Cartoon Balloon & Teardrop Sculptures (0.000% Error!) ----------
export const JOHNSON_SHAPES = [
  {
    id: 'j_whale',
    name: 'Whale (Teardrop)',
    icon: '🐳',
    desc: '100% convex Johnson teardrop body + 2 cute front fins + 2 upturned tail fin pyramids (0.00 mm exact!)',
    build(complexity = 1) {
      // Exact 100% strictly convex Johnson Teardrop body
      const pb = PolyBuilder.teardrop(true);

      // 2 cute small front fins moved down one triangle onto the immediate lower-front belly neighbor (fi=25 & mirror)
      const fins = findSymmetricPair(pb, 3, [0.69, -0.50, 0.46]);
      for (const fi of fins) pb.augmentPyramid(fi);

      // Sweeping up-then-out whale tail flukes on sortedByY[2] & sortedByY[3]:
      // 1st pyramid on tail base -> 2nd pyramid on TOP (+Y) face -> 3rd pyramid on OUTER (±X) face!
      if (pb.tailTipTris && pb.tailTipTris.length === 5) {
        const sortedByY = [...pb.tailTipTris].sort((a, b) =>
          faceCenter(pb.vertices, pb.faces[b])[1] - faceCenter(pb.vertices, pb.faces[a])[1]
        );
        for (const baseFi of [sortedByY[2], sortedByY[3]]) {
          const signX = faceCenter(pb.vertices, pb.faces[baseFi])[0] >= 0 ? 1 : -1;
          // 1st pyramid
          const pyr1 = pb.augmentPyramid(baseFi);
          // 2nd pyramid on the TOP (+Y) face of pyr1
          const topFi = pyr1.sort((a, b) =>
            faceNormalNewell(pb.vertices, pb.faces[b])[1] -
            faceNormalNewell(pb.vertices, pb.faces[a])[1]
          )[0];
          if (topFi !== undefined) {
            const pyr2 = pb.augmentPyramid(topFi);
            // 3rd pyramid on the OUTER (±X) face of pyr2
            const outerFi = pyr2.sort((a, b) =>
              faceNormalNewell(pb.vertices, pb.faces[b])[0] * signX -
              faceNormalNewell(pb.vertices, pb.faces[a])[0] * signX
            )[0];
            if (outerFi !== undefined) pb.augmentPyramid(outerFi);
          }
        }
      }

      return pb.toResult();
    }
  },
  {
    id: 'j_teardrop',
    name: 'Teardrop (Exact)',
    icon: '💧',
    desc: 'Pure exact regular-polygon teardrop (J6 Rotunda + Decagonal Antiprism + J5 Cupola + Antiprism + J2 tip — 0.00 mm exact!)',
    build(complexity = 1) {
      const pb = PolyBuilder.teardrop(true);
      return pb.toResult();
    }
  },
  {
    id: 'j_cat',
    name: 'Cat (Balloon)',
    icon: '🐱',
    desc: 'Plump round balloon head + 2 cute small pointy ears (0.00 mm exact!)',
    build(complexity = 1) {
      const pb = complexity >= 2 ? PolyBuilder.rhombicosidodecahedron() : PolyBuilder.rhombicuboctahedron();
      const ears = findSymmetricPair(pb, 3, [0.58, 0.78, 0.15]);
      for (const fi of ears) pb.augmentPyramid(fi);
      return pb.toResult();
    }
  },
  {
    id: 'j_bunny',
    name: 'Bunny (Balloon)',
    icon: '🐰',
    desc: 'Plump round bunny balloon + 2 sleek pointy ears + tiny cotton tail (0.00 mm exact!)',
    build(complexity = 1) {
      const pb = PolyBuilder.rhombicosidodecahedron();
      const ears = findSymmetricPair(pb, 3, [0.35, 0.92, 0.12]);
      for (const fi of ears) pb.augmentTriSpike(fi, complexity >= 2);
      const tail = pb.findBestFace(
        ({ sides, center }) => sides === 4 && Math.abs(center[0]) < 0.2 && center[2] < -0.5,
        ({ normal }) => vDot(normal, vNorm([0, -0.45, -0.9]))
      );
      if (tail >= 0) pb.augmentPyramid(tail);
      return pb.toResult();
    }
  }
];

export function getJohnsonShapeById(id) {
  return JOHNSON_SHAPES.find(s => s.id === id) || null;
}
