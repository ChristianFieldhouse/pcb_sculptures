// build.js — Interactive Step-by-Step Soldering Guide for the Polyhedron Whale
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getJohnsonShapeById } from './johnson.js?v=johnson13';
import { computeBounds, faceNormal, vSub, vAdd, vScale, vNorm, vDot, vCross } from './geometry.js?v=johnson3';
import { alignRegularPolygon } from './optimizer.js?v=johnson3';
import { solveSerialDataPath } from './routing.js?v=johnson20';
import { computeBoardRouting } from './kicad.js?v=johnson20';

const HEIGHT_MM = 150;
const GAP_MM = 1.5;
const THICK_MM = 1.2;

// ---------- 1. Build Exact Polyhedron Whale & Serial Routing ----------
const whale = getJohnsonShapeById('j_whale').build(1);
const { mesh, templates, faceTemplate } = whale;
const { vertices, faces } = mesh;
const bounds = computeBounds(vertices);
const scaleMmToWorld = (bounds.size[1] || 1) / HEIGHT_MM;
const worldToMm = 1 / scaleMmToWorld;
const insetWorld = GAP_MM * 0.5 * scaleMmToWorld;
const yFloorOffset = -1.05 - bounds.min[1];

const routing = solveSerialDataPath(mesh);

// Build rigid 3D polygons, centers, normals, and face adjacency
const rigidPolys = faces.map((f, fi) => {
  const fVerts = f.map(vi => vertices[vi]);
  const k = faceTemplate[fi];
  return (k >= 0 && templates[k]) ? alignRegularPolygon(templates[k], fVerts).target3d : fVerts;
});

const faceCenters = rigidPolys.map(rv => {
  let x = 0, y = 0, z = 0;
  for (const v of rv) { x += v[0]; y += v[1]; z += v[2]; }
  return [x / rv.length, y / rv.length, z / rv.length];
});

const faceNorms = rigidPolys.map(rv => vNorm(vCross(vSub(rv[1], rv[0]), vSub(rv[2], rv[0]))));

// Edge adjacency map: "u_v" (u<v) -> [{ fi, ei }]
const edgeMap = new Map();
const faceNbrs = Array.from({ length: faces.length }, (_, fi) => new Array(faces[fi].length).fill(-1));
for (let fi = 0; fi < faces.length; fi++) {
  const f = faces[fi];
  for (let ei = 0; ei < f.length; ei++) {
    const a = f[ei], b = f[(ei + 1) % f.length];
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!edgeMap.has(key)) edgeMap.set(key, []);
    edgeMap.get(key).push({ fi, ei });
  }
}
for (const list of edgeMap.values()) {
  if (list.length === 2) {
    faceNbrs[list[0].fi][list[0].ei] = list[1].fi;
    faceNbrs[list[1].fi][list[1].ei] = list[0].fi;
  }
}

// Per-face PCB local frame & exact 2-layer board routing (rotated by pentagonRotations!)
const faceBoards = faces.map((f, fi) => {
  const rVerts = rigidPolys[fi];
  const center = faceCenters[fi];
  const n = faceNorms[fi];
  const tri = rVerts.map(v => {
    const d = vSub(v, center);
    const len = Math.hypot(d[0], d[1], d[2]) || 1e-6;
    return vAdd(center, vScale(d, Math.max(0.25, (len - insetWorld) / len)));
  });
  const rot = (routing.splitPentagons && f.length === 5 && routing.pentagonRotations?.[fi] != null)
    ? routing.pentagonRotations[fi]
    : 0;
  const rotTri = rot > 0 ? [...tri.slice(rot), ...tri.slice(0, rot)] : tri;
  const uAxis = vNorm(vSub(rotTri[1], rotTri[0]));
  const vAxis = vCross(n, uAxis);
  // Exact Gerber local frame: +gU runs along the bottom horizontal edge (rotTri[M-1] -> rotTri[0])
  const gU = vNorm(vSub(rotTri[0], rotTri[rotTri.length - 1]));
  const gV = vCross(n, gU);
  const toWorld = (xmm, ymm, zmm, extraN = 0) => {
    const x = xmm * scaleMmToWorld, y = ymm * scaleMmToWorld, z = (zmm + extraN) * scaleMmToWorld;
    return [
      center[0] + uAxis[0] * x + vAxis[0] * y + n[0] * z,
      center[1] + uAxis[1] * x + vAxis[1] * y + n[1] * z,
      center[2] + uAxis[2] * x + vAxis[2] * y + n[2] * z
    ];
  };
  const pts2dMm = rotTri.map(v => {
    const d = vSub(v, center);
    return [vDot(d, uAxis) * worldToMm, vDot(d, vAxis) * worldToMm];
  });
  const route = computeBoardRouting(pts2dMm);
  return { fi, sides: f.length, templateIdx: faceTemplate[fi], rot, uAxis, vAxis, gU, gV, n, center, toWorld, route };
});

// Map serial data hops onto undirected face pairs "minF_maxF"
const dataHopsByPair = new Map(); // "a_b" -> [{ from, to, fromCirc, toCirc, stepIdx }]
const ch0 = routing.chains[0] || [];
const cCh0 = routing.circuitChains?.[0] || [];
for (let i = 0; i < ch0.length - 1; i++) {
  const from = ch0[i], to = ch0[i + 1];
  const key = from < to ? `${from}_${to}` : `${to}_${from}`;
  if (!dataHopsByPair.has(key)) dataHopsByPair.set(key, []);
  dataHopsByPair.get(key).push({
    from, to,
    fromCirc: cCh0[i] || 'A',
    toCirc: cCh0[i + 1] || 'A',
    stepIdx: i
  });
}

// ---------- 2. Classify All 49 Vertices into Your 5 Printed Jigs ----------
const meshFaceNorms = faces.map(f => faceNormal(vertices, f));
const vertexJig = new Array(vertices.length).fill(null);
const vertexNorm = new Array(vertices.length).fill(null);

const JIG_STYLES = {
  '3-5-3-5': { hex: 0xc084fc, css: '#c084fc' },
  '3x4-5 L': { hex: 0x34d399, css: '#34d399' },
  '3x4-5 R': { hex: 0xfb7185, css: '#fb7185' },
  '3x3':     { hex: 0xfbbf24, css: '#fbbf24' },
  '3x4':     { hex: 0x38bdf8, css: '#38bdf8' }
};

for (let vi = 0; vi < vertices.length; vi++) {
  const inc = [];
  faces.forEach((f, fi) => { if (f.includes(vi)) inc.push(fi); });
  if (inc.length < 3) continue;
  let vn = [0, 0, 0];
  for (const fi of inc) vn = vAdd(vn, meshFaceNorms[fi]);
  vertexNorm[vi] = vNorm(vn);

  const outMap = new Map(), prevMap = new Map();
  for (const fi of inc) {
    const f = faces[fi];
    const idx = f.indexOf(vi);
    outMap.set(f[(idx + 1) % f.length], fi);
    prevMap.set(fi, f[(idx - 1 + f.length) % f.length]);
  }
  const ordered = [inc[0]];
  while (ordered.length < inc.length) {
    const nxtF = outMap.get(prevMap.get(ordered[ordered.length - 1]));
    if (nxtF === undefined || ordered.includes(nxtF)) break;
    ordered.push(nxtF);
  }
  const sides = ordered.map(fi => faces[fi].length);
  const dihedrals = [];
  for (let i = 0; i < ordered.length; i++) {
    const fA = ordered[i], fB = ordered[(i + 1) % ordered.length];
    const nA = meshFaceNorms[fA], nB = meshFaceNorms[fB];
    const dot = Math.max(-1, Math.min(1, vDot(nA, nB)));
    const cB = faceCenters[fB];
    const convex = vDot(vSub(cB, vertices[vi]), nA) < 0;
    const extAng = Math.acos(dot) * 180 / Math.PI;
    dihedrals.push(convex ? (180 - extAng) : (180 + extAng));
  }
  if (dihedrals.some(d => d > 179)) continue;

  const angleStr = dihedrals.map(d => `${d.toFixed(1)}°`).join(' · ');
  const sCount = sides.length;
  const nPent = sides.filter(s => s === 5).length;
  if (sCount === 4 && nPent === 2) {
    vertexJig[vi] = { id: '3-5-3-5', file: 'jig_3-5-3-5.stl', desc: 'Tri–Pent–Tri–Pent (all 142.6°)', angles: angleStr, ...JIG_STYLES['3-5-3-5'] };
  } else if (sCount === 3 && nPent === 0) {
    vertexJig[vi] = { id: '3x3', file: 'jig_3-3-3.stl', desc: 'Tri³ tetrahedron tip (all 70.5°)', angles: angleStr, ...JIG_STYLES['3x3'] };
  } else if (sCount === 4 && nPent === 0) {
    vertexJig[vi] = { id: '3x4', file: 'jig_3-3-3-3.stl', desc: 'Tri⁴ fin/tail ridge (141°/70.5°)', angles: angleStr, ...JIG_STYLES['3x4'] };
  } else if (sCount === 5 && nPent === 1) {
    const pIdx = sides.indexOf(5);
    const dNext = dihedrals[pIdx];
    const isL = Math.abs(dNext - 158.68) < 3.0;
    const id = isL ? '3x4-5 L' : '3x4-5 R';
    vertexJig[vi] = isL
      ? { id, file: 'jig_3-3-3-3-5_L.stl', desc: 'Tri⁴–Pent Left-handed', angles: angleStr, ...JIG_STYLES[id] }
      : { id, file: 'jig_3-3-3-3-5_R.stl', desc: 'Tri⁴–Pent Right-handed', angles: angleStr, ...JIG_STYLES[id] };
  }
}

// ---------- 3. Dynamic Open-Bowl Assembly Sequence (supports clicking any ghost slot!) ----------
function pickNextSuggestedFace(builtSet) {
  const nF = faces.length;
  const isRemainingConnected = (excludeFi) => {
    let first = -1, totalRem = 0;
    for (let i = 0; i < nF; i++) {
      if (!builtSet.has(i) && i !== excludeFi) {
        if (first < 0) first = i;
        totalRem++;
      }
    }
    if (totalRem <= 1) return true;
    const vis = new Uint8Array(nF);
    const q = [first];
    vis[first] = 1;
    let seen = 1;
    while (q.length) {
      const u = q.pop();
      for (const nb of faceNbrs[u]) {
        if (nb >= 0 && !builtSet.has(nb) && nb !== excludeFi && !vis[nb]) {
          vis[nb] = 1;
          seen++;
          q.push(nb);
        }
      }
    }
    return seen === totalRem;
  };

  let bestFi = -1, bestScore = -Infinity;
  for (let fi = 0; fi < nF; fi++) {
    if (builtSet.has(fi)) continue;
    let sharedBuilt = 0;
    for (const nb of faceNbrs[fi]) if (nb >= 0 && builtSet.has(nb)) sharedBuilt++;
    if (builtSet.size > 0 && sharedBuilt === 0) continue;

    const keepsOpenBowl = isRemainingConnected(fi);
    const yScore = -faceCenters[fi][1] * 2.4;
    const lockBonus = sharedBuilt >= 2 ? 0.55 + sharedBuilt * 0.15 : 0;
    const bowlBonus = keepsOpenBowl ? 100.0 : 0.0;
    const score = bowlBonus + yScore + lockBonus;
    if (score > bestScore) { bestScore = score; bestFi = fi; }
  }
  if (bestFi < 0) {
    for (let fi = 0; fi < nF; fi++) if (!builtSet.has(fi)) return fi;
  }
  return bestFi;
}

function buildDefaultOrder(prefix = []) {
  const order = [];
  const used = new Set();
  for (const fi of prefix) {
    if (fi >= 0 && fi < faces.length && !used.has(fi)) {
      order.push(fi);
      used.add(fi);
    }
  }
  if (order.length === 0) {
    const startFace = ch0.length ? ch0[0] : 0;
    order.push(startFace);
    used.add(startFace);
  }
  while (order.length < faces.length) {
    const nxt = pickNextSuggestedFace(used);
    if (nxt < 0) break;
    order.push(nxt);
    used.add(nxt);
  }
  return order;
}

function loadSavedOrder() {
  try {
    const raw = localStorage.getItem('whale_build_order');
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return buildDefaultOrder(arr);
    }
  } catch {}
  return buildDefaultOrder();
}

let buildOrder = loadSavedOrder();
let stepOfFace = new Int32Array(faces.length).fill(-1);
function syncStepMap() {
  stepOfFace.fill(-1);
  buildOrder.forEach((fi, idx) => { stepOfFace[fi] = idx + 1; });
}
syncStepMap();

// Helper: find board-local edge index (0..m-1, accounting for pentagon rotation!) between fi and nb
function boardEdgeBetween(fi, nb) {
  const f = faces[fi], fn = faces[nb], m = f.length;
  for (let ei = 0; ei < m; ei++) {
    if (fn.includes(f[ei]) && fn.includes(f[(ei + 1) % m])) {
      return (ei - faceBoards[fi].rot + m) % m;
    }
  }
  return -1;
}

// ---------- 4. App State ----------
const savedStep = parseInt(localStorage.getItem('whale_build_step') || '1', 10);
const state = {
  step: Math.max(1, Math.min(buildOrder.length, isNaN(savedStep) ? 1 : savedStep)),
  insideView: false,
  explodeNew: false,
  showGhost: true,
  showData: true,
  showJigs: true
};

// Interactive ghost & vertex jig-disk picking state
let ghostPickMeshes = [];
let jigPickMeshes = [];
let hoveredGhostFi = -1;
let hoveredJigVi = -1;
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const jigTooltipEl = document.getElementById('jigTooltip');

const jigSpriteTexCache = new Map();
function getJigSpriteTexture(label, colorCss) {
  if (jigSpriteTexCache.has(label)) return jigSpriteTexCache.get(label);
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 96;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0f172aee';
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = 8;
  const r = 24;
  ctx.beginPath();
  ctx.roundRect(8, 8, 240, 80, r);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = colorCss;
  ctx.font = 'bold 42px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 50);
  const tex = new THREE.CanvasTexture(cv);
  tex.needsUpdate = true;
  jigSpriteTexCache.set(label, tex);
  return tex;
}

const BACK_SILK_SIZE_MM = 24;
const backSilkTexCache = new Map();
function getBackSilkTexture(pcbIdx, edgeLenMm) {
  const key = `${pcbIdx}_${edgeLenMm.toFixed(1)}`;
  if (backSilkTexCache.has(key)) return backSilkTexCache.get(key);
  const size = 512;
  const pxPerMm = size / BACK_SILK_SIZE_MM;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Match gerber.js B_SilkS.gbo: "J_WHALE PCB#N" at y = +5.2mm, edge length at y = -5.6mm
  ctx.font = `700 ${Math.round(1.55 * pxPerMm)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(`J_WHALE PCB#${pcbIdx + 1}`, size * 0.5, size * 0.5 - 5.2 * pxPerMm);
  ctx.font = `600 ${Math.round(1.25 * pxPerMm)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(`${edgeLenMm.toFixed(1)}MM`, size * 0.5, size * 0.5 + 5.6 * pxPerMm);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  backSilkTexCache.set(key, tex);
  return tex;
}

// ---------- 5. Three.js Scene Setup ----------
const viewport = document.getElementById('viewport');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, viewport.clientWidth / viewport.clientHeight, 0.02, 100);
camera.position.set(2.2, 1.0, 2.6);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewport.clientWidth, viewport.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
viewport.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 0.35;
controls.maxDistance = 7.0;

scene.add(new THREE.AmbientLight(0xffffff, 0.78));
scene.add(new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.55));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
fillLight.position.set(-4, 2, -2);
scene.add(fillLight);
const backLight = new THREE.DirectionalLight(0xfbbf24, 0.45);
backLight.position.set(0, -3, -4);
scene.add(backLight);

const grid = new THREE.GridHelper(5, 20, 0x263449, 0x162032);
grid.position.y = -1.08;
scene.add(grid);

const rootGroup = new THREE.Group();
rootGroup.position.y = yFloorOffset;
scene.add(rootGroup);

// Smooth camera animation targets
let camGoalPos = null;
let camGoalTarget = null;
let camAnimating = false;
controls.addEventListener('start', () => { camAnimating = false; });

function clearGroup(g) {
  while (g.children.length > 0) {
    const obj = g.children.pop();
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else obj.material.dispose();
    }
  }
}

// ---------- 6. Render 3D Assembly Scene for Current Step ----------
function focusCameraOnActive() {
  const activeFi = buildOrder[state.step - 1];
  const activeFb = faceBoards[activeFi];
  const c = activeFb.center;
  const n = activeFb.n;
  const target = new THREE.Vector3(c[0], c[1] + yFloorOffset, c[2]);
  const dir = state.insideView ? -1 : 1;
  const dist = state.insideView ? 1.45 : 1.75;
  camGoalTarget = target;
  camGoalPos = new THREE.Vector3(
    target.x + n[0] * dist * dir,
    target.y + n[1] * dist * dir + 0.15,
    target.z + n[2] * dist * dir
  );
  camAnimating = true;
}

function makeBridgeMatrix(a, b, widthMm, thickMm) {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = new THREE.Vector3().subVectors(vb, va);
  const len = dir.length();
  if (len < 1e-5) return null;
  const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
  const sc = new THREE.Vector3(len, widthMm * scaleMmToWorld, thickMm * scaleMmToWorld);
  return new THREE.Matrix4().compose(mid, q, sc);
}

function rebuild3D() {
  clearGroup(rootGroup);
  ghostPickMeshes = [];
  jigPickMeshes = [];
  hoveredGhostFi = -1;
  hoveredJigVi = -1;
  if (jigTooltipEl) jigTooltipEl.style.display = 'none';

  const builtSet = new Set();
  for (let i = 0; i < state.step - 1; i++) builtSet.add(buildOrder[i]);
  const activeFi = buildOrder[state.step - 1];
  const builtOrActive = new Set(builtSet);
  builtOrActive.add(activeFi);

  const positions = [], normals = [], colors = [];
  const edgeLines = [];
  const activeEdgeLines = [];
  const ghostLines = [];

  const ledBodyMats = [], ledDomeMats = [], ledPadMats = [], capMats = [], edgePadMats = [], traceMats = [], traceCols = [];
  const backSilkByTpl = new Map(); // key -> { pcbIdx, edgeLenMm, mats: Matrix4[] }
  const netColMap = {
    1: new THREE.Color(0x94a3b8), 2: new THREE.Color(0xf87171),
    3: new THREE.Color(0x34d399), 4: new THREE.Color(0xfbbf24),
    5: new THREE.Color(0x34d399), 6: new THREE.Color(0x34d399),
    7: new THREE.Color(0x22d3ee), 8: new THREE.Color(0xf97316),
    9: new THREE.Color(0x22d3ee)
  };

  const basis = new THREE.Matrix4(), rotZ = new THREE.Matrix4(), scaleM = new THREE.Matrix4();
  const uVec = new THREE.Vector3(), vVec = new THREE.Vector3(), nVec = new THREE.Vector3();

  for (let fi = 0; fi < faces.length; fi++) {
    const fb = faceBoards[fi];
    const isBuilt = builtSet.has(fi);
    const isActive = fi === activeFi;

    if (!isBuilt && !isActive) {
      if (state.showGhost) {
        const rv = rigidPolys[fi];
        for (let k = 0; k < rv.length; k++) {
          const a = rv[k], b = rv[(k + 1) % rv.length];
          ghostLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        }
        // Clickable translucent ghost polygon (adjacent slots glow slightly brighter!)
        const isAdj = faceNbrs[fi].some(nb => nb >= 0 && builtOrActive.has(nb));
        const gPos = [];
        for (let k = 1; k < rv.length - 1; k++) {
          gPos.push(...rv[0], ...rv[k], ...rv[k + 1]);
        }
        const gGeo = new THREE.BufferGeometry();
        gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
        gGeo.computeVertexNormals();
        const gMat = new THREE.MeshBasicMaterial({
          color: isAdj ? 0x38bdf8 : 0x1e293b,
          transparent: true,
          opacity: isAdj ? 0.14 : 0.04,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const gMesh = new THREE.Mesh(gGeo, gMat);
        gMesh.userData = { fi, isAdj, baseColor: isAdj ? 0x38bdf8 : 0x1e293b, baseOpacity: isAdj ? 0.14 : 0.04 };
        rootGroup.add(gMesh);
        ghostPickMeshes.push(gMesh);
      }
      continue;
    }

    const popMm = (isActive && state.explodeNew) ? 14.0 : 0.0;
    const toW = (x, y, z) => fb.toWorld(x, y, z, popMm);
    const poly = fb.route.outlinePoly;
    const n = fb.n;

    // Blue JLCPCB soldermask! Active piece gets a brighter highlight tint
    const frontCol = new THREE.Color(isActive ? 0x1d4ed8 : 0x0f2d5c);
    const backCol  = new THREE.Color(isActive ? 0x1e40af : 0x0a2146);
    const wallCol  = new THREE.Color(isActive ? 0xfbbf24 : 0x7c826b);

    const contour = poly.map(pt => new THREE.Vector2(pt[0], pt[1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [i0, i1, i2] of tris) {
      const f0 = toW(poly[i0][0], poly[i0][1], 0);
      const f1 = toW(poly[i1][0], poly[i1][1], 0);
      const f2 = toW(poly[i2][0], poly[i2][1], 0);
      for (const pt of [f0, f1, f2]) {
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(n[0], n[1], n[2]);
        colors.push(frontCol.r, frontCol.g, frontCol.b);
      }
      const b0 = toW(poly[i0][0], poly[i0][1], -THICK_MM);
      const b1 = toW(poly[i1][0], poly[i1][1], -THICK_MM);
      const b2 = toW(poly[i2][0], poly[i2][1], -THICK_MM);
      for (const pt of [b0, b2, b1]) {
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(-n[0], -n[1], -n[2]);
        colors.push(backCol.r, backCol.g, backCol.b);
      }
    }
    for (let k = 0; k < poly.length; k++) {
      const pA = poly[k], pB = poly[(k + 1) % poly.length];
      const a0 = toW(pA[0], pA[1], 0), a1 = toW(pB[0], pB[1], 0);
      const b0 = toW(pA[0], pA[1], -THICK_MM), b1 = toW(pB[0], pB[1], -THICK_MM);
      const wn = vNorm(vCross(vSub(a1, a0), vSub(b0, a0)));
      for (const pt of [a0, b0, a1, a1, b0, b1]) {
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(wn[0], wn[1], wn[2]);
        colors.push(wallCol.r, wallCol.g, wallCol.b);
      }
      (isActive ? activeEdgeLines : edgeLines).push(a0[0], a0[1], a0[2], a1[0], a1[1], a1[2]);
    }

    // Components & traces on built + active PCBs
    uVec.set(fb.uAxis[0], fb.uAxis[1], fb.uAxis[2]);
    vVec.set(fb.vAxis[0], fb.vAxis[1], fb.vAxis[2]);
    nVec.set(n[0], n[1], n[2]);
    basis.makeBasis(uVec, vVec, nVec);

    const makeM = (xmm, ymm, zmm, sx, sy, sz, ang = 0) => {
      const wp = toW(xmm, ymm, zmm);
      const m = new THREE.Matrix4().copy(basis);
      if (ang !== 0) { rotZ.makeRotationZ(ang); m.multiply(rotZ); }
      scaleM.makeScale(sx * scaleMmToWorld, sy * scaleMmToWorld, sz * scaleMmToWorld);
      m.multiply(scaleM);
      m.setPosition(wp[0], wp[1], wp[2]);
      return m;
    };

    for (const led of fb.route.leds) {
      const la = led.ang || 0;
      ledBodyMats.push(makeM(led.x, led.y, 0.85, 5.0, 5.0, 1.5, la));
      ledDomeMats.push(makeM(led.x, led.y, 1.63, 3.2, 3.2, 0.25, la));
      for (const [px, py] of [led.p5V, led.pDOUT, led.pGND, led.pDIN]) {
        ledPadMats.push(makeM(px, py, 0.08, 1.5, 1.1, 0.14, la));
      }
    }
    capMats.push(makeM(0, fb.route.capY, 0.48, 1.1, 0.85, 0.76));
    for (const ep of fb.route.edgePads) {
      edgePadMats.push(makeM(ep.x, ep.y, 0.08, ep.w, ep.h, 0.14, ep.ang));
      // Also show bottom edge pads for Inside View!
      edgePadMats.push(makeM(ep.x, ep.y, -THICK_MM - 0.08, ep.w, ep.h, 0.14, ep.ang));
    }
    for (const seg of fb.route.segments) {
      if (seg.layer !== 'F.Cu') continue;
      const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
      const tLen = Math.hypot(dx, dy);
      if (tLen < 0.05) continue;
      traceMats.push(makeM((seg.x1 + seg.x2) * 0.5, (seg.y1 + seg.y2) * 0.5, 0.06, tLen, seg.width, 0.09, Math.atan2(dy, dx)));
      traceCols.push(netColMap[seg.net] || netColMap[3]);
    }

    // Back-side silkscreen ("J_WHALE PCB#1" / "PCB#2" + edge length) matching physical B_SilkS.gbo
    const tplIdx = fb.templateIdx >= 0 ? fb.templateIdx : 0;
    const edgeLenMm = (templates[tplIdx]?.edges?.[0] || 0) * worldToMm;
    const silkKey = `${tplIdx}_${edgeLenMm.toFixed(1)}`;
    if (!backSilkByTpl.has(silkKey)) {
      backSilkByTpl.set(silkKey, { pcbIdx: tplIdx, edgeLenMm, mats: [] });
    }
    const bsPos = toW(0, 0, -THICK_MM - 0.06);
    const bsBasis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(-fb.gU[0], -fb.gU[1], -fb.gU[2]),
      new THREE.Vector3(fb.gV[0], fb.gV[1], fb.gV[2]),
      new THREE.Vector3(-n[0], -n[1], -n[2])
    );
    const bsScale = BACK_SILK_SIZE_MM * scaleMmToWorld;
    bsBasis.multiply(new THREE.Matrix4().makeScale(bsScale, bsScale, 1));
    bsBasis.setPosition(bsPos[0], bsPos[1], bsPos[2]);
    backSilkByTpl.get(silkKey).mats.push(bsBasis);
  }

  // Board mesh
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  rootGroup.add(new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12, side: THREE.DoubleSide })));

  const addInst = (geo, mat, mats, cols = null) => {
    if (!mats.length) return;
    const inst = new THREE.InstancedMesh(geo, mat, mats.length);
    for (let i = 0; i < mats.length; i++) {
      inst.setMatrixAt(i, mats[i]);
      if (cols) inst.setColorAt(i, cols[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (cols && inst.instanceColor) inst.instanceColor.needsUpdate = true;
    rootGroup.add(inst);
  };
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(0.5, 0.44, 1, 12);
  cyl.rotateX(Math.PI / 2);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 }), ledBodyMats);
  addInst(cyl, new THREE.MeshBasicMaterial({ color: 0x38bdf8 }), ledDomeMats);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.85, roughness: 0.22 }), ledPadMats);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0xb47b48, roughness: 0.45 }), capMats);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.82, roughness: 0.24 }), edgePadMats);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.3 }), traceMats, traceCols);

  const silkPlane = new THREE.PlaneGeometry(1, 1);
  for (const { pcbIdx, edgeLenMm, mats } of backSilkByTpl.values()) {
    const tex = getBackSilkTexture(pcbIdx, edgeLenMm);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide
    });
    addInst(silkPlane, mat, mats);
  }

  const addLines = (arr, colorHex, opacity = 1) => {
    if (arr.length < 6) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    rootGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colorHex, transparent: opacity < 1, opacity })));
  };
  addLines(edgeLines, 0x0b1120, 0.75);
  addLines(activeEdgeLines, 0xfbbf24, 1.0);
  addLines(ghostLines, 0x38bdf8, 0.16);

  // Render soldered GND (both t=0.29 & t=0.71, silver), +5V (t=0.50, red), and DATA bridges across ALL built & active seams!
  const activeFb = faceBoards[activeFi];
  const popMm = state.explodeNew ? 14.0 : 0.0;
  const gndBridgeMats = [];
  const v5BridgeMats = [];
  const dataBridgeMats = [];
  const seamGuideLines = [];

  const pushBridgeBar = (arr, a, b, wMm = 1.25, tMm = 0.45) => {
    const m = makeBridgeMatrix(a, b, wMm, tMm);
    if (m) arr.push(m);
  };

  // Every undirected seam where both sides are in builtOrActive
  for (let fi = 0; fi < faces.length; fi++) {
    if (!builtOrActive.has(fi)) continue;
    const fbA = faceBoards[fi];
    const mA = faces[fi].length;
    for (let meshEi = 0; meshEi < mA; meshEi++) {
      const nb = faceNbrs[fi][meshEi];
      if (nb < fi || !builtOrActive.has(nb)) continue;
      const fbB = faceBoards[nb];
      const eA = (meshEi - fbA.rot + mA) % mA;
      const eB = boardEdgeBetween(nb, fi);
      const popA = fi === activeFi ? popMm : 0;
      const popB = nb === activeFi ? popMm : 0;
      const isActiveSeam = (fi === activeFi || nb === activeFi);

      // Pair symmetric edge pads across opposite-running CCW edges: t on A mates with (1 - t) on B!
      // GND at t=0.29 <-> 0.71, +5V at t=0.50 <-> 0.50, GND at t=0.71 <-> 0.29
      const padMatches = [
        { tA: 0.29, tB: 0.71, target: gndBridgeMats },
        { tA: 0.50, tB: 0.50, target: v5BridgeMats },
        { tA: 0.71, tB: 0.29, target: gndBridgeMats }
      ];
      for (const pm of padMatches) {
        const pA = fbA.route.edgePads.find(p => p.edge === eA && Math.abs(p.t - pm.tA) < 0.02);
        const pB = fbB.route.edgePads.find(p => p.edge === eB && Math.abs(p.t - pm.tB) < 0.02);
        if (!pA || !pB) continue;
        // Show solder bridge on BOTH inside (-THICK_MM) and outside (+0) surfaces!
        for (const zSide of [0.22, -THICK_MM - 0.22]) {
          const wA = fbA.toWorld(pA.x, pA.y, zSide, popA);
          const wB = fbB.toWorld(pB.x, pB.y, zSide, popB);
          pushBridgeBar(pm.target, wA, wB, isActiveSeam ? 1.35 : 1.05, isActiveSeam ? 0.50 : 0.38);
        }
      }

      // Pop-out alignment guides on active seams
      if (isActiveSeam && state.explodeNew) {
        const actFb = fi === activeFi ? fbA : fbB;
        const actE  = fi === activeFi ? eA : eB;
        const mAct  = actFb.route.outline.length;
        const v0 = actFb.route.outline[actE], v1 = actFb.route.outline[(actE + 1) % mAct];
        const a0 = actFb.toWorld(v0[0], v0[1], 0, popMm), b0 = actFb.toWorld(v0[0], v0[1], 0, 0);
        const a1 = actFb.toWorld(v1[0], v1[1], 0, popMm), b1 = actFb.toWorld(v1[0], v1[1], 0, 0);
        seamGuideLines.push(a0[0], a0[1], a0[2], b0[0], b0[1], b0[2], a1[0], a1[1], a1[2], b1[0], b1[1], b1[2]);
      }

      // Serial DATA bridge if this seam carries a hop!
      const pairKey = `${fi}_${nb}`;
      const hops = dataHopsByPair.get(pairKey) || [];
      for (const hop of hops) {
        const fromFb = faceBoards[hop.from], toFb = faceBoards[hop.to];
        const fromPop = hop.from === activeFi ? popMm : 0;
        const toPop   = hop.to   === activeFi ? popMm : 0;
        const eFrom = boardEdgeBetween(hop.from, hop.to);
        const eTo   = boardEdgeBetween(hop.to, hop.from);
        const pDout = fromFb.route.dataRings.doutPads[eFrom];
        const pDin  = toFb.route.dataRings.dinPads[eTo];
        if (pDout && pDin && (isActiveSeam || state.showData)) {
          for (const zSide of [0.28, -THICK_MM - 0.28]) {
            const wA = fromFb.toWorld(pDout.x, pDout.y, zSide, fromPop);
            const wB = toFb.toWorld(pDin.x, pDin.y, zSide, toPop);
            pushBridgeBar(dataBridgeMats, wA, wB, isActiveSeam ? 1.50 : 1.15, isActiveSeam ? 0.55 : 0.42);
          }
        }
      }
    }
  }

  addInst(box, new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.78, roughness: 0.26 }), gndBridgeMats);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0xf87171, metalness: 0.35, roughness: 0.32 }), v5BridgeMats);
  addInst(box, new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x10b981, emissiveIntensity: 0.45, roughness: 0.25 }), dataBridgeMats);
  addLines(seamGuideLines, 0xfbbf24, 0.45);

  // Vertex Jig Disks + Floating Labels on active piece corners!
  if (state.showJigs) {
    const activeVertSet = new Set(faces[activeFi]);
    const builtVertSet = new Set();
    for (const bf of builtOrActive) {
      for (const vi of faces[bf]) builtVertSet.add(vi);
    }
    const upY = new THREE.Vector3(0, 1, 0);
    const diskGeoSmall = new THREE.CylinderGeometry(0.036, 0.036, 0.012, 20);
    const diskGeoLarge = new THREE.CylinderGeometry(0.048, 0.048, 0.016, 20);

    for (let vi = 0; vi < vertices.length; vi++) {
      const jig = vertexJig[vi];
      const vn = vertexNorm[vi];
      if (!jig || !vn) continue;
      const isOnActive = activeVertSet.has(vi);
      const isOnBuilt = builtVertSet.has(vi);
      if (!isOnBuilt && !state.showGhost) continue;

      const vPos = vertices[vi];
      const lift = isOnActive ? 0.032 : 0.022;
      const px = vPos[0] + vn[0] * lift;
      const py = vPos[1] + vn[1] * lift;
      const pz = vPos[2] + vn[2] * lift;

      const mat = new THREE.MeshStandardMaterial({
        color: jig.hex,
        emissive: jig.hex,
        emissiveIntensity: isOnActive ? 0.55 : (isOnBuilt ? 0.25 : 0.1),
        roughness: 0.3,
        transparent: !isOnBuilt,
        opacity: isOnBuilt ? 0.95 : 0.45
      });
      const disk = new THREE.Mesh(isOnActive ? diskGeoLarge : diskGeoSmall, mat);
      disk.position.set(px, py, pz);
      disk.quaternion.setFromUnitVectors(upY, new THREE.Vector3(vn[0], vn[1], vn[2]).normalize());
      disk.userData = { vi, jig, baseEmissive: mat.emissiveIntensity, baseScale: 1 };
      rootGroup.add(disk);
      jigPickMeshes.push(disk);

      // Show always-readable floating pill label on every corner of the active piece!
      if (isOnActive) {
        const spMat = new THREE.SpriteMaterial({
          map: getJigSpriteTexture(jig.id, jig.css),
          transparent: true,
          depthTest: false
        });
        const sp = new THREE.Sprite(spMat);
        sp.position.set(vPos[0] + vn[0] * 0.12, vPos[1] + vn[1] * 0.12, vPos[2] + vn[2] * 0.12);
        sp.scale.set(0.24, 0.09, 1);
        sp.renderOrder = 20;
        rootGroup.add(sp);
      }
    }
  }
}

// ---------- 7. Render 2D Top-Down Orientation SVG for Active Piece ----------
function renderPieceSvg(activeFi, matingEdgesInfo) {
  const svg = document.getElementById('pieceSvg');
  const fb = faceBoards[activeFi];
  const route = fb.route;
  const W = 290, H = 210;

  let maxR = 1;
  for (const p of route.outlinePoly) maxR = Math.max(maxR, Math.hypot(p[0], p[1]));
  const sc = (Math.min(W, H) * 0.36) / maxR;
  const sx = x => (W * 0.5 + x * sc).toFixed(1);
  const sy = y => (H * 0.5 - y * sc).toFixed(1);

  const parts = [];
  // Blue PCB silhouette
  const polyStr = route.outlinePoly.map(p => `${sx(p[0])},${sy(p[1])}`).join(' ');
  parts.push(`<polygon points="${polyStr}" fill="#0f2d5c" stroke="#38bdf8" stroke-width="1.6" stroke-linejoin="round"/>`);

  // Highlight edges by circuit (on Pentagons) and mating edges!
  const M = route.outline.length;
  const matingByEdge = new Map(matingEdgesInfo.map(m => [m.boardEdge, m]));

  for (let e = 0; e < M; e++) {
    const a = route.outline[e], b = route.outline[(e + 1) % M];
    const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const elen = Math.hypot(ex, ey) || 1;
    // Outward normal
    let nx = ey / elen, ny = -ex / elen;
    if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; }

    const mate = matingByEdge.get(e);
    if (route.isSplitPentagon) {
      const isB = e >= 3;
      const col = isB ? '#22d3ee' : '#34d399';
      parts.push(`<line x1="${sx(a[0])}" y1="${sy(a[1])}" x2="${sx(b[0])}" y2="${sy(b[1])}" stroke="${col}" stroke-width="${mate ? 4.2 : 2.2}" opacity="${mate ? 1 : 0.7}"/>`);
      const lx = mx + nx * 7.2, ly = my + ny * 7.2;
      const tag = isB ? 'B (IB/OB)' : 'A (IA/OA)';
      parts.push(`<text x="${sx(lx)}" y="${sy(ly)}" fill="${col}" font-size="9" font-weight="700" text-anchor="middle" dominant-baseline="middle">${tag}</text>`);
    } else if (mate) {
      parts.push(`<line x1="${sx(a[0])}" y1="${sy(a[1])}" x2="${sx(b[0])}" y2="${sy(b[1])}" stroke="#fbbf24" stroke-width="4"/>`);
    }

    if (mate) {
      const bx = mx + nx * (route.isSplitPentagon ? 15.0 : 9.0);
      const by = my + ny * (route.isSplitPentagon ? 15.0 : 9.0);
      const lbl = mate.hasData ? `⚡ #${mate.nbStep} DATA` : `MATES #${mate.nbStep}`;
      const bg = mate.hasData ? '#059669' : '#d97706';
      parts.push(`<rect x="${(W * 0.5 + bx * sc - 34).toFixed(1)}" y="${(H * 0.5 - by * sc - 8).toFixed(1)}" width="68" height="16" rx="4" fill="${bg}"/>`);
      parts.push(`<text x="${sx(bx)}" y="${sy(by)}" fill="#ffffff" font-size="8.5" font-weight="700" text-anchor="middle" dominant-baseline="middle">${lbl}</text>`);
    }
  }

  // F.Cu traces
  const netStroke = { 1: '#94a3b8', 2: '#f87171', 3: '#34d399', 4: '#fbbf24', 5: '#34d399', 6: '#34d399', 7: '#22d3ee', 8: '#f97316', 9: '#22d3ee' };
  for (const seg of route.segments) {
    if (seg.layer !== 'F.Cu') continue;
    parts.push(`<line x1="${sx(seg.x1)}" y1="${sy(seg.y1)}" x2="${sx(seg.x2)}" y2="${sy(seg.y2)}" stroke="${netStroke[seg.net] || '#34d399'}" stroke-width="1.2" opacity="0.85"/>`);
  }

  // Edge pads
  const padCol = { 1: '#94a3b8', 2: '#f87171', 3: '#34d399', 4: '#fbbf24', 7: '#22d3ee', 8: '#f97316' };
  for (const ep of route.edgePads) {
    parts.push(`<circle cx="${sx(ep.x)}" cy="${sy(ep.y)}" r="2.2" fill="${padCol[ep.net] || '#fbbf24'}"/>`);
  }

  // LEDs + numbers (D1..D5)
  route.leds.forEach((led, li) => {
    const cx = W * 0.5 + led.x * sc, cy = H * 0.5 - led.y * sc;
    const deg = -(led.ang || 0) * 180 / Math.PI;
    const sz = 5.0 * sc;
    const fill = route.isSplitPentagon ? (li < 3 ? '#10b981' : '#06b6d4') : '#f1f5f9';
    parts.push(`<g transform="translate(${cx.toFixed(1)},${cy.toFixed(1)}) rotate(${deg.toFixed(1)})">`);
    parts.push(`<rect x="${(-sz/2).toFixed(1)}" y="${(-sz/2).toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" rx="1.5" fill="#f1f5f9" stroke="${fill}" stroke-width="1.4"/>`);
    parts.push(`<circle cx="0" cy="0" r="${(sz*0.28).toFixed(1)}" fill="${fill}"/>`);
    parts.push(`</g>`);
    parts.push(`<text x="${cx.toFixed(1)}" y="${(cy + 0.5).toFixed(1)}" fill="#0f172a" font-size="7.5" font-weight="800" text-anchor="middle" dominant-baseline="middle">D${li+1}</text>`);
  });

  // C1 cap marker
  parts.push(`<rect x="${(W*0.5 - 3).toFixed(1)}" y="${(H*0.5 - route.capY*sc - 2).toFixed(1)}" width="6" height="4" rx="1" fill="#b47b48" stroke="#e2e8f0" stroke-width="0.6"/>`);

  svg.innerHTML = parts.join('');
}

// ---------- 8. Update Sidebar UI for Current Step ----------
function updateStepUI() {
  localStorage.setItem('whale_build_step', String(state.step));
  const activeFi = buildOrder[state.step - 1];
  const fb = faceBoards[activeFi];
  const isPent = fb.sides === 5;
  const builtSet = new Set();
  for (let i = 0; i < state.step - 1; i++) builtSet.add(buildOrder[i]);

  // Step header & slider
  document.getElementById('stepCounter').textContent = `Step ${state.step} / ${buildOrder.length}`;
  const typeBadge = document.getElementById('pieceTypeBadge');
  typeBadge.textContent = isPent ? 'Pentagon (5 LEDs)' : 'Triangle (1 LED)';
  typeBadge.className = 'step-badge' + (isPent ? ' piece-badge-pent' : '');
  document.getElementById('pieceTitle').textContent =
    state.step === 1 ? 'Start: Base Piece (Data Input!)' :
    state.step === buildOrder.length ? 'Final Cap Piece (Solder from Outside)' :
    `Add ${isPent ? 'Pentagon' : 'Triangle'} #${state.step}`;

  document.getElementById('stepSlider').value = state.step;
  document.getElementById('prevBtn').disabled = state.step <= 1;
  document.getElementById('nextBtn').disabled = state.step >= buildOrder.length;

  // Running BOM stats
  let triCount = 0, pentCount = 0, dataBridges = 0;
  for (let i = 0; i < state.step; i++) {
    if (faces[buildOrder[i]].length === 5) pentCount++;
    else triCount++;
  }
  const builtIncl = new Set(buildOrder.slice(0, state.step));
  for (let i = 0; i < ch0.length - 1; i++) {
    if (builtIncl.has(ch0[i]) && builtIncl.has(ch0[i + 1])) dataBridges++;
  }
  document.getElementById('statTri').textContent = `${triCount} / 61`;
  document.getElementById('statPent').textContent = `${pentCount} / 11`;
  document.getElementById('statData').textContent = `${dataBridges} / ${ch0.length - 1}`;

  // Collect mating seams with already-built pieces
  const matingEdges = [];
  const m = faces[activeFi].length;
  for (let meshEi = 0; meshEi < m; meshEi++) {
    const nb = faceNbrs[activeFi][meshEi];
    if (nb < 0 || !builtSet.has(nb)) continue;
    const bEdge = (meshEi - fb.rot + m) % m;
    const pairKey = activeFi < nb ? `${activeFi}_${nb}` : `${nb}_${activeFi}`;
    const hops = dataHopsByPair.get(pairKey) || [];
    const matchingHops = hops.filter(h => {
      // On split pentagons, make sure we match the circuit on this edge
      if (!fb.route.isSplitPentagon) return true;
      const edgeCirc = bEdge < 3 ? 'A' : 'B';
      const myCirc = h.from === activeFi ? h.fromCirc : h.toCirc;
      return edgeCirc === myCirc;
    });
    matingEdges.push({
      boardEdge: bEdge,
      nbFi: nb,
      nbStep: stepOfFace[nb],
      nbType: faces[nb].length === 5 ? 'Pentagon' : 'Triangle',
      circuit: fb.route.isSplitPentagon ? (bEdge < 3 ? 'A' : 'B') : null,
      hasData: matchingHops.length > 0,
      hops: matchingHops
    });
  }

  // Orientation callout
  const orientBox = document.getElementById('orientCallout');
  if (!isPent) {
    orientBox.className = 'orient-box orient-sym';
    orientBox.innerHTML = `<b>✓ 3-Way Symmetrical Triangle</b><br>Any of the 3 rotations works electrically &amp; mechanically. Just align the Tongue &amp; Groove with the highlighted edge(s) below.`;
  } else {
    orientBox.className = 'orient-box orient-pent';
    const mateDesc = matingEdges.map(me =>
      `<b>Edge ${me.boardEdge + 1} (${me.circuit === 'A' ? 'Circuit A: IA/OA' : 'Circuit B: IB/OB'})</b> → Piece #${me.nbStep}`
    ).join('<br>');
    orientBox.innerHTML = `<b>⚠ Pentagon Orientation Matters!</b><br>Match the silkscreen <b>IA/OA</b> (3-LED Circuit A, green) and <b>IB/OB</b> (2-LED Circuit B, cyan) to the diagram:<br>${mateDesc || 'Orient Circuit A/B as shown below.'}`;
  }

  renderPieceSvg(activeFi, matingEdges);

  // Seam soldering checklist
  const seamEl = document.getElementById('seamList');
  if (state.step === 1) {
    seamEl.innerHTML = `
      <div class="seam-item has-data">
        <div><span class="pill pill-data">DATA IN START</span><span class="pill pill-pwr">+5V / GND IN</span></div>
        <div>This is the <b>base PCB</b> where your MCU data wire connects to any <b>DIN (I)</b> pad, and your 5V PSU connects to <b>+5V / GND</b>.</div>
      </div>`;
  } else {
    seamEl.innerHTML = matingEdges.map(me => {
      if (me.hasData) {
        const h = me.hops[0];
        const dirText = h.from === activeFi
          ? `New Piece <b>DOUT (O)</b> → Piece #${me.nbStep} <b>DIN (I)</b>`
          : `Piece #${me.nbStep} <b>DOUT (O)</b> → New Piece <b>DIN (I)</b>`;
        const isB = me.circuit === 'B' || (h.from === activeFi ? h.fromCirc === 'B' : h.toCirc === 'B');
        return `
          <div class="seam-item ${isB ? 'has-data-b' : 'has-data'}">
            <div>
              <span class="pill pill-pwr">SOLDER GND + 5V</span>
              <span class="pill ${isB ? 'pill-data-b' : 'pill-data'}">⚡ SOLDER DATA BRIDGE${me.circuit ? ' (' + me.circuit + ')' : ''}</span>
            </div>
            <div>Mates with <b>#${me.nbStep} (${me.nbType})</b>: ${dirText}</div>
          </div>`;
      }
      return `
        <div class="seam-item">
          <div>
            <span class="pill pill-pwr">SOLDER GND + 5V</span>
            <span class="pill pill-nodata">🚫 DO NOT BRIDGE DATA</span>
          </div>
          <div>Mates with <b>#${me.nbStep} (${me.nbType})</b> — power/GND pads only (leave I &amp; O unbridged).</div>
        </div>`;
    }).join('');
  }

  // Recommended 3D-printed jigs for shared corners!
  const jigEl = document.getElementById('jigBox');
  const sharedJigs = new Map();
  const activeVerts = faces[activeFi];
  for (const vi of activeVerts) {
    // Check if any already-built face also shares this vertex
    let hasBuiltAtV = false;
    for (const bf of builtSet) {
      if (faces[bf].includes(vi)) { hasBuiltAtV = true; break; }
    }
    if (hasBuiltAtV && vertexJig[vi]) {
      sharedJigs.set(vertexJig[vi].id, vertexJig[vi]);
    }
  }
  if (state.step === 1) {
    jigEl.innerHTML = `No jig needed yet — just place Base Piece #1 LED-side down on your mat.`;
  } else if (sharedJigs.size === 0) {
    jigEl.innerHTML = `Custom transition corner — align using the Tongue &amp; Groove edges and tack from the inside.`;
  } else {
    jigEl.innerHTML = [...sharedJigs.values()].map(j =>
      `<div style="margin-bottom:4px;"><span class="pill pill-jig">${j.id}</span> ${j.desc}</div>`
    ).join('');
  }

  rebuild3D();
}

// ---------- 9. Controls, Click-to-Select Ghost Slot, & Keyboard Shortcuts ----------
function setStep(s) {
  state.step = Math.max(1, Math.min(buildOrder.length, s));
  updateStepUI();
}

function selectGhostFaceAsNext(fi) {
  // Keep everything built up to current step (0 .. state.step - 1), then insert clicked face fi next!
  const prefix = buildOrder.slice(0, state.step);
  if (prefix.includes(fi)) return;
  prefix.push(fi);
  buildOrder = buildDefaultOrder(prefix);
  syncStepMap();
  localStorage.setItem('whale_build_order', JSON.stringify(buildOrder));
  setStep(prefix.length);
}

// Raycast hover + click on empty ghost slots (ignores orbit drags >= 5px!)
let downX = 0, downY = 0;
function updatePointerNDC(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}
function pickGhostMesh(e) {
  if (!state.showGhost || !ghostPickMeshes.length) return null;
  updatePointerNDC(e);
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(ghostPickMeshes, false);
  return hits.length ? hits[0].object : null;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  downX = e.clientX; downY = e.clientY;
});
renderer.domElement.addEventListener('pointermove', (e) => {
  // 1. Check vertex jig disks first for hover tooltip!
  let jigHit = null;
  if (state.showJigs && jigPickMeshes.length) {
    updatePointerNDC(e);
    raycaster.setFromCamera(pointerNDC, camera);
    const jHits = raycaster.intersectObjects(jigPickMeshes, false);
    if (jHits.length) jigHit = jHits[0].object;
  }
  const nextJigVi = jigHit ? jigHit.userData.vi : -1;
  if (nextJigVi !== hoveredJigVi) {
    for (const d of jigPickMeshes) {
      if (d.userData.vi === hoveredJigVi) {
        d.material.emissiveIntensity = d.userData.baseEmissive;
        d.scale.setScalar(1);
      }
      if (d.userData.vi === nextJigVi) {
        d.material.emissiveIntensity = 1.0;
        d.scale.setScalar(1.35);
      }
    }
    hoveredJigVi = nextJigVi;
  }
  if (jigHit) {
    const j = jigHit.userData.jig;
    jigTooltipEl.style.display = 'block';
    jigTooltipEl.style.borderColor = j.css;
    jigTooltipEl.style.left = `${Math.min(window.innerWidth - 255, e.clientX + 14)}px`;
    jigTooltipEl.style.top = `${Math.min(window.innerHeight - 95, e.clientY + 14)}px`;
    jigTooltipEl.innerHTML = `
      <div class="tt-title" style="color:${j.css}">Jig: ${j.id}</div>
      <div class="tt-sub">${j.desc}</div>
      <div class="tt-sub" style="color:#94a3b8;font-size:10.5px;">Dihedrals: ${j.angles}</div>
      <div class="tt-file">${j.file}</div>`;
    renderer.domElement.style.cursor = 'help';
    // Clear ghost hover if any
    if (hoveredGhostFi >= 0) {
      for (const m of ghostPickMeshes) {
        if (m.userData.fi === hoveredGhostFi) {
          m.material.color.setHex(m.userData.baseColor);
          m.material.opacity = m.userData.baseOpacity;
        }
      }
      hoveredGhostFi = -1;
    }
    return;
  } else {
    jigTooltipEl.style.display = 'none';
  }

  // 2. Otherwise check clickable ghost slots
  const hit = pickGhostMesh(e);
  const nextFi = hit ? hit.userData.fi : -1;
  if (nextFi !== hoveredGhostFi) {
    for (const m of ghostPickMeshes) {
      if (m.userData.fi === hoveredGhostFi) {
        m.material.color.setHex(m.userData.baseColor);
        m.material.opacity = m.userData.baseOpacity;
      }
      if (m.userData.fi === nextFi) {
        m.material.color.setHex(0xfbbf24);
        m.material.opacity = 0.38;
      }
    }
    hoveredGhostFi = nextFi;
    renderer.domElement.style.cursor = nextFi >= 0 ? 'pointer' : 'grab';
  }
});
renderer.domElement.addEventListener('pointerleave', () => {
  jigTooltipEl.style.display = 'none';
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return; // orbit drag
  const hit = pickGhostMesh(e);
  if (hit) selectGhostFaceAsNext(hit.userData.fi);
});

document.getElementById('prevBtn').addEventListener('click', () => setStep(state.step - 1));
document.getElementById('nextBtn').addEventListener('click', () => setStep(state.step + 1));
document.getElementById('stepSlider').addEventListener('input', e => setStep(parseInt(e.target.value, 10)));

const bindToggle = (id, key, onChange) => {
  const btn = document.getElementById(id);
  btn.addEventListener('click', () => {
    state[key] = !state[key];
    btn.classList.toggle('active', state[key]);
    if (onChange) onChange();
    else rebuild3D();
  });
};
document.getElementById('btnFocus').addEventListener('click', () => focusCameraOnActive());
bindToggle('btnInside', 'insideView', () => focusCameraOnActive());
bindToggle('btnExplode', 'explodeNew');
bindToggle('btnGhost', 'showGhost');
bindToggle('btnData', 'showData');
bindToggle('btnJigs', 'showJigs');
document.getElementById('btnResetStep').addEventListener('click', () => {
  localStorage.removeItem('whale_build_order');
  buildOrder = buildDefaultOrder();
  syncStepMap();
  setStep(1);
});

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowRight' || e.key === 'd') setStep(state.step + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'a') setStep(state.step - 1);
  else if (e.key === ' ') {
    e.preventDefault();
    document.getElementById('btnExplode').click();
  } else if (e.key.toLowerCase() === 'i') {
    document.getElementById('btnInside').click();
  } else if (e.key.toLowerCase() === 'f') {
    focusCameraOnActive();
  }
});

window.addEventListener('resize', () => {
  camera.aspect = viewport.clientWidth / viewport.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(viewport.clientWidth, viewport.clientHeight);
});

function animate() {
  requestAnimationFrame(animate);
  if (camAnimating && camGoalPos && camGoalTarget) {
    camera.position.lerp(camGoalPos, 0.12);
    controls.target.lerp(camGoalTarget, 0.12);
    if (camera.position.distanceTo(camGoalPos) < 0.01) camAnimating = false;
  }
  controls.update();
  renderer.render(scene, camera);
}

updateStepUI();
animate();
