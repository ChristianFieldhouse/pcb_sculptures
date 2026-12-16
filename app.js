// app.js — Interactive 3D Regular-Polygon PCB Sculpture Studio
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { JOHNSON_SHAPES, getJohnsonShapeById } from './johnson.js?v=johnson13';
import {
  computeBounds, exportOBJ, exportTemplatesSVG,
  faceNormal, vSub, vScale, vAdd, vNorm, vDot, vCross
} from './geometry.js?v=johnson3';
import { alignRegularPolygon } from './optimizer.js?v=johnson3';
import { solveSerialDataPath, verifySerialDataRoute } from './routing.js?v=johnson20';
import { estimateBuildCost, generateKiCadPCB, computeBoardRouting } from './kicad.js?v=johnson20';
import { generateGerberZip, generatePanelGerberZip, computeTrianglePanelLayout } from './gerber.js?v=johnson20';

const PCB_COLORS = [
  { hex: '#38bdf8', three: 0x38bdf8, name: 'PCB #1' },
  { hex: '#f59e0b', three: 0xf59e0b, name: 'PCB #2' },
  { hex: '#c084fc', three: 0xc084fc, name: 'PCB #3' },
  { hex: '#34d399', three: 0x34d399, name: 'PCB #4' },
  { hex: '#fb7185', three: 0xfb7185, name: 'PCB #5' },
  { hex: '#facc15', three: 0xfacc15, name: 'PCB #6' }
];

// ---------- App State ----------
const state = {
  shapeId: 'j_whale',
  result: null,
  routing: null,
  gapMm: 1.5,
  heightMm: 150,
  showDataPath: true,
  autoSpin: false,
  viewMode: 'pcb' // 'pcb' | 'fullpcb' | 'led'
};

// Runtime refs for animated LED chase & traveling data pulse
let animLedInst = null;
let animLedOrder = []; // maps face index -> serial index [0..N-1]
let animPulseMesh = null;
let animPathPts = [];
let animTime = 0;

// ---------- Three.js Setup ----------
const viewport = document.getElementById('viewport');
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(40, viewport.clientWidth / viewport.clientHeight, 0.05, 100);
camera.position.set(2.3, 1.3, 2.8);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewport.clientWidth, viewport.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
viewport.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 1.0;
controls.maxDistance = 8.0;

// Lighting
scene.add(new THREE.AmbientLight(0xffffff, 0.72));
scene.add(new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.55));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
fillLight.position.set(-4, 2, -2);
scene.add(fillLight);
const rimLight = new THREE.DirectionalLight(0xfbbf24, 0.50);
rimLight.position.set(0, -3, -4);
scene.add(rimLight);

// Floor Grid
const grid = new THREE.GridHelper(5, 20, 0x263449, 0x162032);
grid.position.y = -1.08;
scene.add(grid);

// Sculpture group
const sculptureGroup = new THREE.Group();
scene.add(sculptureGroup);

function clearGroup(group) {
  while (group.children.length > 0) {
    const obj = group.children.pop();
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else obj.material.dispose();
    }
  }
}

function errorToColor(errPct) {
  // 0% -> emerald green, 5% -> amber, >= 14% -> coral red
  const t = Math.max(0, Math.min(1, errPct / 14));
  const c = new THREE.Color();
  c.setHSL((1 - t) * 0.36, 0.85, 0.52);
  return c;
}

// ---------- Build 3D Sculpture Scene ----------
function rebuild3D() {
  clearGroup(sculptureGroup);
  animLedInst = null;
  animLedOrder = [];
  animPulseMesh = null;
  animPathPts = [];
  if (!state.result) return;

  const { mesh, templates, faceTemplate, faceErrors } = state.result;
  const { vertices, faces } = mesh;
  const bounds = computeBounds(vertices);
  const scaleMmToWorld = (bounds.size[1] || 1) / state.heightMm;
  const insetWorld = state.gapMm * 0.5 * scaleMmToWorld;

  // Map each face to its EXACT, 100% RIGID physical PCB template position (works for triangles & regular m-gons!)
  const rigidTris = new Array(faces.length);
  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const fVerts = f.map(vi => vertices[vi]);
    const k = faceTemplate[fi];
    if (k >= 0 && templates[k]) {
      rigidTris[fi] = alignRegularPolygon(templates[k], fVerts).target3d;
    } else {
      rigidTris[fi] = fVerts;
    }
  }

  // Map each face to its serial order index for rainbow LED chase
  const serialOrder = new Int32Array(faces.length).fill(-1);
  if (state.routing) {
    let idx = 0;
    for (const ch of state.routing.chains) {
      for (const fi of ch) {
        if (serialOrder[fi] < 0) serialOrder[fi] = idx++;
      }
    }
  }

  // Build exploded (per-face) inset triangle geometry for crisp PCB look
  const positions = [];
  const normals = [];
  const colors = [];
  const linePositions = [];
  const ledMatrices = [];
  const ledColors = [];
  const faceNorms = new Array(faces.length);
  const faceCenters = new Array(faces.length);

  const tmpColor = new THREE.Color();

  // Precompute safe local PCB extrusion thickness in Full PCB mode so opposite boards
  // inside thin ears / tail flukes never punch through each other!
  const faceThickW = new Float32Array(faces.length);
  const nominalThickW = 1.6 * scaleMmToWorld;
  if (state.viewMode === 'fullpcb') {
    const tmpCenters = faces.map(f => {
      let cx = 0, cy = 0, cz = 0;
      for (const vi of f) { cx += vertices[vi][0]; cy += vertices[vi][1]; cz += vertices[vi][2]; }
      return [cx / f.length, cy / f.length, cz / f.length];
    });
    const tmpNorms = faces.map(f => faceNormal(vertices, f));
    for (let i = 0; i < faces.length; i++) {
      let minOpp = Infinity;
      const ci = tmpCenters[i], ni = tmpNorms[i];
      for (let j = 0; j < faces.length; j++) {
        if (i === j) continue;
        if (vDot(ni, tmpNorms[j]) > -0.25) continue; // only opposite-facing walls
        const d = vSub(tmpCenters[j], ci);
        const along = -(d[0] * ni[0] + d[1] * ni[1] + d[2] * ni[2]); // distance inward along -ni
        if (along <= 0) continue;
        const dist2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
        const lat2 = dist2 - along * along;
        if (lat2 < 0.16 && along < minOpp) minOpp = along;
      }
      faceThickW[i] = Math.max(0.002, Math.min(nominalThickW, minOpp * 0.35));
    }
  }

  for (let fi = 0; fi < faces.length; fi++) {
    const rVerts = rigidTris[fi];
    const m = rVerts.length;
    let cx = 0, cy = 0, cz = 0;
    for (const v of rVerts) { cx += v[0]; cy += v[1]; cz += v[2]; }
    cx /= m; cy /= m; cz /= m;
    const center = [cx, cy, cz];
    const n = vNorm(vCross(vSub(rVerts[1], rVerts[0]), vSub(rVerts[2], rVerts[0])));
    faceNorms[fi] = n;
    faceCenters[fi] = center;

    // Inset each rigid PCB vertex toward centroid by gapMm/2 (matches exported Edge.Cuts!)
    const poly3d = rVerts.map(v => {
      const d = vSub(v, center);
      const len = Math.hypot(d[0], d[1], d[2]) || 1e-6;
      const shrink = Math.max(0.25, (len - insetWorld) / len);
      return vAdd(center, vScale(d, shrink));
    });

    const k = faceTemplate[fi];
    if (state.viewMode === 'led') {
      tmpColor.setHex(0x0f1a24);
    } else if (state.viewMode === 'fullpcb') {
      tmpColor.setHex(0x0c2b20);
    } else if (state.viewMode === 'error') {
      tmpColor.copy(errorToColor(faceErrors[fi] || 0));
    } else {
      if (k >= 0 && k < PCB_COLORS.length) tmpColor.setHex(PCB_COLORS[k].three);
      else tmpColor.setHex(0x64748b);
    }

    // In Full PCB mode, we build the extruded Tongue & Groove FR4 boards in the Full PCB pass below!
    if (state.viewMode !== 'fullpcb') {
      // Fan-triangulate convex m-gon (works for 3, 4, 5, 6-gons!)
      for (let i = 1; i < m - 1; i++) {
        for (const pt of [poly3d[0], poly3d[i], poly3d[i + 1]]) {
          positions.push(pt[0], pt[1], pt[2]);
          normals.push(n[0], n[1], n[2]);
          colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        }
      }

      // Perimeter outline for PCB edges
      for (let i = 0; i < m; i++) {
        const a = poly3d[i], b = poly3d[(i + 1) % m];
        linePositions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      }
    }

    // Addressable LED(s) in LED Glow mode: 1 centered for triangles/squares, 5 symmetric for pentagons/hexagons!
    if (state.viewMode === 'led') {
      const frac = faces.length > 1 ? (serialOrder[fi] / (faces.length - 1)) : 0;
      const c = new THREE.Color().setHSL(0.45 + frac * 0.55, 0.95, 0.62);
      if (m >= 5) {
        for (let li = 0; li < m; li++) {
          const lp = vAdd(center, vScale(vSub(poly3d[li], center), 0.44));
          const pos = vAdd(lp, vScale(n, 0.018));
          ledMatrices.push(new THREE.Matrix4().makeTranslation(pos[0], pos[1], pos[2]));
          ledColors.push(c);
          animLedOrder.push(serialOrder[fi]);
        }
      } else {
        const pos = vAdd(center, vScale(n, 0.018));
        ledMatrices.push(new THREE.Matrix4().makeTranslation(pos[0], pos[1], pos[2]));
        ledColors.push(c);
        animLedOrder.push(serialOrder[fi]);
      }
    }
  }

  // Main PCB faces mesh
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: (state.viewMode === 'led' || state.viewMode === 'fullpcb') ? 0.55 : 0.38,
    metalness: (state.viewMode === 'led' || state.viewMode === 'fullpcb') ? 0.18 : 0.08,
    side: THREE.DoubleSide
  });
  const pcbMesh = new THREE.Mesh(geom, mat);
  sculptureGroup.add(pcbMesh);

  // Precompute per-face local PCB frame & exact 2-layer board routing (rotated by pentagonRotations!)
  // Shared by both Full PCB 3D rendering AND exact PCB-trace 3D data-train visualization.
  const worldToMm = 1 / scaleMmToWorld;
  const needBoardData = (state.viewMode === 'fullpcb') || (state.showDataPath && state.routing && state.routing.chains.length > 0);
  const faceBoardData = needBoardData ? new Array(faces.length) : null;

  if (needBoardData) {
    for (let fi = 0; fi < faces.length; fi++) {
      const rVerts = rigidTris[fi];
      const center = faceCenters[fi];
      const n = faceNorms[fi];

      const tri = rVerts.map(v => {
        const d = vSub(v, center);
        const len = Math.hypot(d[0], d[1], d[2]) || 1e-6;
        const shrink = Math.max(0.25, (len - insetWorld) / len);
        return vAdd(center, vScale(d, shrink));
      });

      // Align split-pentagon PCB orientation to the exact rotation chosen by the serial router!
      const rot = (state.routing?.splitPentagons && faces[fi].length === 5 && state.routing.pentagonRotations?.[fi] != null)
        ? state.routing.pentagonRotations[fi]
        : 0;
      const rotTri = rot > 0 ? [...tri.slice(rot), ...tri.slice(0, rot)] : tri;

      const uAxis = vNorm(vSub(rotTri[1], rotTri[0]));
      const vAxis = vCross(n, uAxis);

      const toWorld = (xmm, ymm, zmm) => {
        const x = xmm * scaleMmToWorld, y = ymm * scaleMmToWorld, z = zmm * scaleMmToWorld;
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

      faceBoardData[fi] = { rot, uAxis, vAxis, n, center, toWorld, route };
    }
  }

  // Compute exact per-LED serial order (0..totalLeds-1) along the serial chain for smooth rainbow wave
  const ledSerialOrderMap = new Map(); // `${fi}_${li}` -> serial LED index
  if (needBoardData && state.routing && state.routing.chains.length > 0) {
    let ledIdx = 0;
    for (let ci = 0; ci < state.routing.chains.length; ci++) {
      const ch = state.routing.chains[ci];
      const cCh = state.routing.circuitChains?.[ci];
      for (let s = 0; s < ch.length; s++) {
        const fi = ch[s];
        const route = faceBoardData[fi].route;
        const circ = cCh ? cCh[s] : 'A';
        const indices = route.isSplitPentagon
          ? (circ === 'B' ? [3, 4] : [0, 1, 2])
          : route.leds.map((_, idx) => idx);
        for (const li of indices) {
          const key = `${fi}_${li}`;
          if (!ledSerialOrderMap.has(key)) ledSerialOrderMap.set(key, ledIdx++);
        }
      }
    }
  }
  const totalSerialLeds = Math.max(1, ledSerialOrderMap.size);

  // Full PCB mode: populate EVERY face with its real WS2812B LED, solder pads, 0603 Cap, gold edge pads, vias & routed F.Cu traces!
  if (state.viewMode === 'fullpcb') {
    const ledBodyMats = [];
    const ledDomeMats = [];
    const ledDomeCols = [];
    const ledPadMats = [];
    const capMats = [];
    const padMats = [];
    const viaMats = [];
    const traceMats = [];
    const traceCols = [];

    const netColMap = {
      1: new THREE.Color(0x94a3b8), // GND
      2: new THREE.Color(0xf87171), // +5V
      3: new THREE.Color(0x34d399), // DIN (Circuit A)
      4: new THREE.Color(0xfbbf24), // DOUT (Circuit A)
      5: new THREE.Color(0x34d399), // D1->D2
      6: new THREE.Color(0x34d399), // D2->D3
      7: new THREE.Color(0x22d3ee), // DIN_B (Circuit B)
      8: new THREE.Color(0xf97316), // DOUT_B (Circuit B)
      9: new THREE.Color(0x22d3ee)  // D4->D5
    };

    const basis = new THREE.Matrix4();
    const rotZ = new THREE.Matrix4();
    const scaleM = new THREE.Matrix4();
    const uVec = new THREE.Vector3();
    const vVec = new THREE.Vector3();
    const nVec = new THREE.Vector3();

    for (let fi = 0; fi < faces.length; fi++) {
      const { uAxis, vAxis, n, toWorld, route } = faceBoardData[fi];
      uVec.set(uAxis[0], uAxis[1], uAxis[2]);
      vVec.set(vAxis[0], vAxis[1], vAxis[2]);
      nVec.set(n[0], n[1], n[2]);
      basis.makeBasis(uVec, vVec, nVec);

      const makeInstanceMat = (xmm, ymm, zmm, sxmm, symm, szmm, angRad = 0) => {
        const wp = toWorld(xmm, ymm, zmm);
        const m = new THREE.Matrix4().copy(basis);
        if (angRad !== 0) { rotZ.makeRotationZ(angRad); m.multiply(rotZ); }
        scaleM.makeScale(sxmm * scaleMmToWorld, symm * scaleMmToWorld, szmm * scaleMmToWorld);
        m.multiply(scaleM);
        m.setPosition(wp[0], wp[1], wp[2]);
        return m;
      };

      // Extrude actual Tongue & Groove FR4 slab for this face into the shared BufferGeometry!
      const poly = route.outlinePoly;
      const thickMm = faceThickW[fi] * worldToMm;

      const frontCol = new THREE.Color(0x0c2b20);
      const backCol  = new THREE.Color(0x081f17);
      const wallCol  = new THREE.Color(0x6b705c);

      // Triangulate the notched polygon (handles concave groove cutouts cleanly via Earcut!)
      const contourVec2 = poly.map(pt => new THREE.Vector2(pt[0], pt[1]));
      const triIndices = THREE.ShapeUtils.triangulateShape(contourVec2, []);
      for (const [i0, i1, i2] of triIndices) {
        const f0 = toWorld(poly[i0][0], poly[i0][1], 0);
        const f1 = toWorld(poly[i1][0], poly[i1][1], 0);
        const f2 = toWorld(poly[i2][0], poly[i2][1], 0);
        for (const pt of [f0, f1, f2]) {
          positions.push(pt[0], pt[1], pt[2]);
          normals.push(n[0], n[1], n[2]);
          colors.push(frontCol.r, frontCol.g, frontCol.b);
        }
        const b0 = toWorld(poly[i0][0], poly[i0][1], -thickMm);
        const b1 = toWorld(poly[i1][0], poly[i1][1], -thickMm);
        const b2 = toWorld(poly[i2][0], poly[i2][1], -thickMm);
        for (const pt of [b0, b2, b1]) {
          positions.push(pt[0], pt[1], pt[2]);
          normals.push(-n[0], -n[1], -n[2]);
          colors.push(backCol.r, backCol.g, backCol.b);
        }
      }
      // Side walls + subtle perimeter outline around every tongue & groove!
      for (let k = 0; k < poly.length; k++) {
        const pA = poly[k], pB = poly[(k + 1) % poly.length];
        const a0 = toWorld(pA[0], pA[1], 0);
        const a1 = toWorld(pB[0], pB[1], 0);
        const b0 = toWorld(pA[0], pA[1], -thickMm);
        const b1 = toWorld(pB[0], pB[1], -thickMm);
        const wn = vNorm(vCross(vSub(a1, a0), vSub(b0, a0)));
        for (const pt of [a0, b0, a1, a1, b0, b1]) {
          positions.push(pt[0], pt[1], pt[2]);
          normals.push(wn[0], wn[1], wn[2]);
          colors.push(wallCol.r, wallCol.g, wallCol.b);
        }
        linePositions.push(a0[0], a0[1], a0[2], a1[0], a1[1], a1[2]);
      }

      // 1. WS2812B-5050 white body + glowing optical dome + 4 metallic SMD solder pads!
      route.leds.forEach((led, li) => {
        const la = led.ang || 0;
        const ord = ledSerialOrderMap.has(`${fi}_${li}`) ? ledSerialOrderMap.get(`${fi}_${li}`) : Math.max(0, serialOrder[fi]);
        const frac = totalSerialLeds > 1 ? (ord / (totalSerialLeds - 1)) : 0;
        const domeCol = new THREE.Color().setHSL(0.45 + frac * 0.55, 0.95, 0.60);
        ledBodyMats.push(makeInstanceMat(led.x, led.y, 0.85, 5.0, 5.0, 1.5, la));
        ledDomeMats.push(makeInstanceMat(led.x, led.y, 1.63, 3.2, 3.2, 0.25, la));
        ledDomeCols.push(domeCol);
        animLedOrder.push(ord);

        // 4 exposed SMD solder pads (1.5 x 1.1 mm) extending outside the 5x5mm LED body
        for (const [px, py] of [led.p5V, led.pDOUT, led.pGND, led.pDIN]) {
          ledPadMats.push(makeInstanceMat(px, py, 0.08, 1.5, 1.1, 0.14, la));
        }
      });

      // 2. 100nF 0603 decoupling cap + its 2 SMD solder pads
      capMats.push(makeInstanceMat(0, route.capY, 0.48, 1.1, 0.85, 0.76));
      ledPadMats.push(makeInstanceMat(-0.8, route.capY, 0.08, 0.9, 0.95, 0.14, 0));
      ledPadMats.push(makeInstanceMat( 0.8, route.capY, 0.08, 0.9, 0.95, 0.14, 0));

      // 3. All HASL gold edge solder pads on front face
      for (const ep of route.edgePads) {
        padMats.push(makeInstanceMat(ep.x, ep.y, 0.08, ep.w, ep.h, 0.14, ep.ang));
      }

      // 4. Through-vias (0.6mm gold annular rings)
      for (const v of route.vias) {
        viaMats.push(makeInstanceMat(v.x, v.y, 0.07, 0.60, 0.60, 0.14, 0));
      }

      // 5. All F.Cu routed copper traces
      for (const seg of route.segments) {
        if (seg.layer !== 'F.Cu') continue;
        const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
        const tLen = Math.hypot(dx, dy);
        if (tLen < 0.05) continue;
        traceMats.push(makeInstanceMat(
          (seg.x1 + seg.x2) * 0.5, (seg.y1 + seg.y2) * 0.5, 0.06,
          tLen, seg.width, 0.09, Math.atan2(dy, dx)
        ));
        traceCols.push(netColMap[seg.net] || netColMap[3]);
      }
    }

    const addInst = (geo, material, mats, cols = null) => {
      if (!mats.length) return null;
      const inst = new THREE.InstancedMesh(geo, material, mats.length);
      for (let i = 0; i < mats.length; i++) {
        inst.setMatrixAt(i, mats[i]);
        if (cols) inst.setColorAt(i, cols[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (cols && inst.instanceColor) inst.instanceColor.needsUpdate = true;
      sculptureGroup.add(inst);
      return inst;
    };

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const unitCyl = new THREE.CylinderGeometry(0.5, 0.44, 1, 14);
    unitCyl.rotateX(Math.PI / 2);
    const viaCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
    viaCyl.rotateX(Math.PI / 2);

    addInst(unitBox, new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 }), ledBodyMats);
    animLedInst = addInst(unitCyl, new THREE.MeshBasicMaterial({ color: 0xffffff }), ledDomeMats, ledDomeCols);
    addInst(unitBox, new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.85, roughness: 0.22 }), ledPadMats);
    addInst(unitBox, new THREE.MeshStandardMaterial({ color: 0xb47b48, roughness: 0.45, metalness: 0.2 }), capMats);
    addInst(unitBox, new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.82, roughness: 0.24 }), padMats);
    addInst(viaCyl,  new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.82, roughness: 0.26 }), viaMats);
    addInst(unitBox, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.3 }), traceMats, traceCols);
  }

  // Rebuild pcbMesh geometry now that Full PCB pass has populated positions/normals/colors
  if (state.viewMode === 'fullpcb') {
    pcbMesh.geometry.dispose();
    const fullGeom = new THREE.BufferGeometry();
    fullGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    fullGeom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    fullGeom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    pcbMesh.geometry = fullGeom;
  }

  // PCB Edge outline
  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: state.viewMode === 'led' ? 0x334155 : 0x0b1120,
    transparent: true,
    opacity: state.viewMode === 'led' ? 0.7 : 0.65
  });
  sculptureGroup.add(new THREE.LineSegments(lineGeom, lineMat));

  // Glowing 1-LED-per-face InstancedMesh
  if (state.viewMode === 'led' && ledMatrices.length > 0) {
    const ledGeo = new THREE.SphereGeometry(0.032, 12, 12);
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const inst = new THREE.InstancedMesh(ledGeo, ledMat, ledMatrices.length);
    for (let i = 0; i < ledMatrices.length; i++) {
      inst.setMatrixAt(i, ledMatrices[i]);
      inst.setColorAt(i, ledColors[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    sculptureGroup.add(inst);
    animLedInst = inst;
  }

  // Physical 3D PCB-Traced Serial Data Train: follows the EXACT copper traces on every board!
  // Circuit A: DIN (emerald) -> LEDs -> DOUT (amber) -> Solder Bridge (white)
  // Circuit B (split pentagons): DIN_B (cyan) -> D4->D5 -> DOUT_B (orange) -> Solder Bridge (white)
  if (state.showDataPath && state.routing && state.routing.chains.length > 0 && faceBoardData) {
    const verify = verifySerialDataRoute(mesh, state.routing, state.heightMm, state.gapMm);
    state.routeVerify = verify;

    const zTraceMm = state.viewMode === 'fullpcb' ? 0.36 : (0.018 * worldToMm);
    const zLedMm   = state.viewMode === 'fullpcb' ? 1.82 : (0.022 * worldToMm);

    const dinALinePos = [];
    const doutALinePos = [];
    const dinBLinePos = [];
    const doutBLinePos = [];
    const bridgeLinePos = [];
    const doutAPadMats = [];
    const dinAPadMats = [];
    const doutBPadMats = [];
    const dinBPadMats = [];

    const polyLen = (pts) => {
      let s = 0;
      for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      return s;
    };

    const walkRingPath = (ringPts, eStart, tStart, eEnd, tEnd, allowedEdges) => {
      const M = ringPts.length;
      const ptOn = (e, t) => {
        const a = ringPts[e], b = ringPts[(e + 1) % M];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      };
      const pStart = ptOn(eStart, tStart);
      const pEnd   = ptOn(eEnd, tEnd);
      if (eStart === eEnd) {
        return Math.abs(tStart - tEnd) < 1e-4 ? [pStart] : [pStart, pEnd];
      }
      if (allowedEdges) {
        const i0 = allowedEdges.indexOf(eStart);
        const i1 = allowedEdges.indexOf(eEnd);
        if (i0 < 0 || i1 < 0) return [pStart, pEnd];
        const pts = [pStart];
        if (i0 < i1) {
          for (let k = i0 + 1; k <= i1; k++) pts.push(ringPts[allowedEdges[k]]);
        } else {
          for (let k = i0; k > i1; k--) pts.push(ringPts[allowedEdges[k]]);
        }
        pts.push(pEnd);
        return pts;
      }
      // Closed ring: compare CCW vs CW and pick shorter copper path
      const ccw = [pStart];
      for (let e = eStart; e !== eEnd; e = (e + 1) % M) ccw.push(ringPts[(e + 1) % M]);
      ccw.push(pEnd);
      const cw = [pStart];
      for (let e = eStart; e !== eEnd; e = (e - 1 + M) % M) cw.push(ringPts[e]);
      cw.push(pEnd);
      return polyLen(ccw) <= polyLen(cw) ? ccw : cw;
    };

    const findBoardEdgeTo = (fi, nb) => {
      const f = faces[fi], fn = faces[nb];
      const m = f.length;
      for (let ei = 0; ei < m; ei++) {
        const a = f[ei], b = f[(ei + 1) % m];
        if (fn.includes(a) && fn.includes(b)) {
          return (ei - faceBoardData[fi].rot + m) % m;
        }
      }
      return -1;
    };

    const pushPolyline3D = (arr, pts3d) => {
      for (let i = 1; i < pts3d.length; i++) {
        const a = pts3d[i - 1], b = pts3d[i];
        arr.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      }
    };

    const appendAnimPts = (pts3d) => {
      for (const p of pts3d) {
        if (animPathPts.length === 0) {
          animPathPts.push(p);
        } else {
          const last = animPathPts[animPathPts.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) > 1e-4) {
            animPathPts.push(p);
          }
        }
      }
    };

    for (let ci = 0; ci < state.routing.chains.length; ci++) {
      const ch = state.routing.chains[ci];
      const cCh = state.routing.circuitChains?.[ci];
      if (!ch.length) continue;

      let prevDoutWorld = null;
      let startMarkerPos = null;
      let endMarkerPos = null;

      for (let s = 0; s < ch.length; s++) {
        const fi = ch[s];
        const fb = faceBoardData[fi];
        const { route, toWorld } = fb;
        const { ringDin, ringDout, dinPads, doutPads } = route.dataRings;

        const inEdge  = s > 0 ? findBoardEdgeTo(fi, ch[s - 1]) : -1;
        const outEdge = s < ch.length - 1 ? findBoardEdgeTo(fi, ch[s + 1]) : -1;

        let isB = false;
        if (route.isSplitPentagon) {
          if (cCh && cCh[s]) isB = (cCh[s] === 'B');
          else if (inEdge >= 0) isB = (inEdge >= 3);
          else if (outEdge >= 0) isB = (outEdge >= 3);
        }

        const ledIndices = route.isSplitPentagon
          ? (isB ? [3, 4] : [0, 1, 2])
          : route.leds.map((_, idx) => idx);
        const allowedEdges = route.isSplitPentagon
          ? (isB ? [3, 4] : [0, 1, 2])
          : null;
        const dinFeed = route.isSplitPentagon
          ? (isB ? { e: 3, t: 0.39 } : { e: 0, t: 0.39 })
          : route.dataRings.dinFeed;
        const doutFeed = route.isSplitPentagon
          ? (isB ? { e: 4, t: 0.61 } : { e: 2, t: 0.61 })
          : route.dataRings.doutFeed;

        const firstLed = route.leds[ledIndices[0]];
        const lastLed  = route.leds[ledIndices[ledIndices.length - 1]];
        const targetDinArr  = isB ? dinBLinePos : dinALinePos;
        const targetDoutArr = isB ? doutBLinePos : doutALinePos;

        // 1. Incoming DIN copper trace: edge DIN pad -> ringDin -> firstLed.pDIN -> firstLed dome
        if (inEdge >= 0 && dinPads[inEdge]) {
          const pad = dinPads[inEdge];
          const pDinWorld = toWorld(pad.x, pad.y, zTraceMm);
          (isB ? dinBPadMats : dinAPadMats).push(new THREE.Matrix4().makeTranslation(pDinWorld[0], pDinWorld[1], pDinWorld[2]));

          // White solder bridge across seam from previous board's DOUT pad -> this board's DIN pad
          if (prevDoutWorld) {
            bridgeLinePos.push(prevDoutWorld[0], prevDoutWorld[1], prevDoutWorld[2], pDinWorld[0], pDinWorld[1], pDinWorld[2]);
            if (ci === 0) appendAnimPts([prevDoutWorld, pDinWorld]);
          }

          const ring2d = walkRingPath(ringDin, inEdge, 0.39, dinFeed.e, dinFeed.t, allowedEdges);
          const din3d = [
            pDinWorld,
            ...ring2d.map(pt => toWorld(pt[0], pt[1], zTraceMm)),
            toWorld(firstLed.pDIN[0], firstLed.pDIN[1], zTraceMm),
            toWorld(firstLed.x, firstLed.y, zLedMm)
          ];
          pushPolyline3D(targetDinArr, din3d);
          if (ci === 0) appendAnimPts(din3d);
        } else {
          startMarkerPos = toWorld(firstLed.x, firstLed.y, zLedMm + 0.4);
          if (ci === 0) appendAnimPts([toWorld(firstLed.x, firstLed.y, zLedMm)]);
        }

        // 2. Inter-LED serial hops on this circuit (e.g., D1 -> D2 -> D3 or D4 -> D5 on split pentagons)
        for (let k = 0; k < ledIndices.length - 1; k++) {
          const cur = route.leds[ledIndices[k]];
          const nxt = route.leds[ledIndices[k + 1]];
          const hop3d = [
            toWorld(cur.x, cur.y, zLedMm),
            toWorld(cur.pDOUT[0], cur.pDOUT[1], zTraceMm),
            toWorld(nxt.pDIN[0], nxt.pDIN[1], zTraceMm),
            toWorld(nxt.x, nxt.y, zLedMm)
          ];
          pushPolyline3D(targetDinArr, hop3d);
          if (ci === 0) appendAnimPts(hop3d);
        }

        // 3. Outgoing DOUT copper trace: lastLed dome -> lastLed.pDOUT -> ringDout -> edge DOUT pad
        if (outEdge >= 0 && doutPads[outEdge]) {
          const pad = doutPads[outEdge];
          const pDoutWorld = toWorld(pad.x, pad.y, zTraceMm);
          (isB ? doutBPadMats : doutAPadMats).push(new THREE.Matrix4().makeTranslation(pDoutWorld[0], pDoutWorld[1], pDoutWorld[2]));

          const ring2d = walkRingPath(ringDout, doutFeed.e, doutFeed.t, outEdge, 0.61, allowedEdges);
          const dout3d = [
            toWorld(lastLed.x, lastLed.y, zLedMm),
            toWorld(lastLed.pDOUT[0], lastLed.pDOUT[1], zTraceMm),
            ...ring2d.map(pt => toWorld(pt[0], pt[1], zTraceMm)),
            pDoutWorld
          ];
          pushPolyline3D(targetDoutArr, dout3d);
          if (ci === 0) appendAnimPts(dout3d);
          prevDoutWorld = pDoutWorld;
        } else {
          endMarkerPos = toWorld(lastLed.x, lastLed.y, zLedMm + 0.4);
          prevDoutWorld = null;
        }
      }

      // Start (green) and End (magenta) markers right on first/last LED of each chain
      if (startMarkerPos) {
        const sDot = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 12), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
        sDot.position.set(startMarkerPos[0], startMarkerPos[1], startMarkerPos[2]);
        sculptureGroup.add(sDot);
      }
      if (endMarkerPos && ch.length > 1) {
        const eDot = new THREE.Mesh(new THREE.SphereGeometry(0.030, 12, 12), new THREE.MeshBasicMaterial({ color: 0xf43f5e }));
        eDot.position.set(endMarkerPos[0], endMarkerPos[1], endMarkerPos[2]);
        sculptureGroup.add(eDot);
      }
    }

    const addLineSegs = (arr, colorHex) => {
      if (arr.length < 6) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      sculptureGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colorHex })));
    };
    addLineSegs(dinALinePos, 0x34d399);   // emerald DIN (Circuit A)
    addLineSegs(doutALinePos, 0xfbbf24);  // amber DOUT (Circuit A)
    addLineSegs(dinBLinePos, 0x22d3ee);   // cyan DIN_B (Circuit B)
    addLineSegs(doutBLinePos, 0xf97316);  // orange DOUT_B (Circuit B)
    addLineSegs(bridgeLinePos, 0xffffff); // crisp white solder-bridge jumper

    // Physical DOUT and DIN pad dots right at the mating edges
    const padDotGeo = new THREE.SphereGeometry(0.011, 8, 8);
    const addPadDots = (mats, colorHex) => {
      if (!mats.length) return;
      const inst = new THREE.InstancedMesh(padDotGeo, new THREE.MeshBasicMaterial({ color: colorHex }), mats.length);
      mats.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      sculptureGroup.add(inst);
    };
    addPadDots(doutAPadMats, 0xfbbf24);
    addPadDots(dinAPadMats, 0x34d399);
    addPadDots(doutBPadMats, 0xf97316);
    addPadDots(dinBPadMats, 0x22d3ee);

    // Traveling data pulse sphere along primary chain
    if (animPathPts.length > 2) {
      animPulseMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.026, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      sculptureGroup.add(animPulseMesh);
    }
  }

  // Align bottom of sculpture with floor grid
  const yOffset = -1.05 - bounds.min[1];
  sculptureGroup.position.y = yOffset;
}

// ---------- Right Panel: PCB Template Cards & BOM ----------
function updateRightPanel() {
  const { mesh, templates, counts, meanErrorPct, maxErrorPct } = state.result;
  const bounds = computeBounds(mesh.vertices);
  const scaleMm = state.heightMm / (bounds.size[1] || 1);

  document.getElementById('bomTotal').textContent = `${mesh.faces.length} total`;
  document.getElementById('statMeanErr').textContent = `${meanErrorPct.toFixed(1)}%`;
  const maxEdgeMm = templates.length ? Math.max(...templates.flatMap(t => t.edges)) * scaleMm : 0;
  const maxGapMm = (maxErrorPct / 100) * maxEdgeMm;
  const maxErrEl = document.getElementById('statMaxErr');
  maxErrEl.textContent = `${maxErrorPct.toFixed(1)}% (${maxGapMm.toFixed(1)}mm)`;
  maxErrEl.style.color = maxGapMm <= 1.8 ? '#34d399' : (maxGapMm <= 3.5 ? '#fbbf24' : '#f87171');
  document.getElementById('statUnique').textContent = `${templates.length}`;
  const chainsEl = document.getElementById('statChains');
  const verifyEl = document.getElementById('routeVerifyText');
  if (state.routing) {
    if (state.routing.isHamiltonian) {
      chainsEl.textContent = '1 (100% ✓)';
      chainsEl.style.color = '#34d399';
    } else {
      chainsEl.textContent = `${state.routing.chains.length} chains`;
      chainsEl.style.color = '#fbbf24';
    }
    const v = verifySerialDataRoute(mesh, state.routing, state.heightMm, state.gapMm);
    state.routeVerify = v;
    verifyEl.innerHTML = v.polarityErrors === 0
      ? `<span style="color:#34d399"><b>✓ ${v.verifiedHops}/${v.totalHops} DOUT↔DIN hops verified</b></span> (0.00 mm pad offset · avg bridge ${v.avgBridgeMm.toFixed(1)} mm)`
      : `<span style="color:#f87171"><b>✗ ${v.polarityErrors} polarity mismatches</b></span> (${v.verifiedHops}/${v.totalHops} ok)`;
  }

  const list = document.getElementById('templateList');
  list.innerHTML = '';

  const costTotalEl = document.getElementById('costTotal');
  const costBreakdownEl = document.getElementById('costBreakdown');

  if (templates.length === 0) {
    costTotalEl.textContent = 'N/A';
    costBreakdownEl.textContent = 'No templates available.';
    return;
  }

  const cost = estimateBuildCost(templates, counts, state.heightMm, bounds);
  costTotalEl.textContent = `~$${cost.totalUsd.toFixed(0)}`;
  costBreakdownEl.textContent =
    `PCBs $${cost.pcbFabCost.toFixed(0)} · LEDs+Caps $${cost.ledsAndCaps.toFixed(2)} · MCU $${cost.mcuCost.toFixed(2)} · Ship ~$${cost.shipping.toFixed(0)}`;

  // Find max radius across all templates so cards are drawn at true relative scale
  let maxExtent = 1e-4;
  for (const t of templates) {
    for (const p of t.pts2d) {
      maxExtent = Math.max(maxExtent, Math.abs(p[0]), Math.abs(p[1]));
    }
  }

  templates.forEach((t, idx) => {
    const col = PCB_COLORS[idx] || { hex: '#94a3b8', name: `PCB #${idx + 1}` };
    const qty = counts[idx] || 0;
    const edgesMm = t.edges.map(e => e * scaleMm);
    const angles = t.angles;

    // Build scaled SVG preview using real Tongue & Groove outline + 5-pad layout
    const W = 180, H = 96;
    const drawScale = (Math.min(W, H) * 0.38) / (maxExtent * scaleMm);
    const insetPtsMm = t.pts2d.map(p => {
      const x = p[0] * scaleMm, y = p[1] * scaleMm;
      const len = Math.hypot(x, y) || 1;
      const sh = Math.max(0.35, (len - state.gapMm * 0.5) / len);
      return [x * sh, y * sh];
    });
    const cardRoute = computeBoardRouting(insetPtsMm);
    const polyStr = cardRoute.outlinePoly
      .map(p => `${(W * 0.5 + p[0] * drawScale).toFixed(1)},${(H * 0.5 - p[1] * drawScale).toFixed(1)}`)
      .join(' ');

    const padColByNet = { 1: '#64748b', 2: '#f87171', 3: '#34d399', 4: '#fbbf24' };
    const padsSvg = cardRoute.edgePads
      .map(ep => `<circle cx="${(W * 0.5 + ep.x * drawScale).toFixed(1)}" cy="${(H * 0.5 - ep.y * drawScale).toFixed(1)}" r="1.9" fill="${padColByNet[ep.net]}"/>`)
      .join('');
    const centerLed = cardRoute.leds
      .map(led => `<rect x="${(W * 0.5 + led.x * drawScale - 3.5).toFixed(1)}" y="${(H * 0.5 - led.y * drawScale - 3.5).toFixed(1)}" width="7" height="7" rx="1.4" fill="${col.hex}" opacity="0.92" stroke="#0f172a" stroke-width="1"/>`)
      .join('');

    const pInfo = cost.perTemplate[idx];
    const panelNote = pInfo && pInfo.qty > 0
      ? `~${pInfo.perPanel}/panel (100×100mm) · ${pInfo.panelsOrdered} panels ($${pInfo.fabUsd.toFixed(0)})`
      : '';

    const titleText = t.name ? `${col.name} (${t.name})` : col.name;
    const sidesText = t.name
      ? `${t.sides} × ${(t.edges[0] * scaleMm).toFixed(1)} mm`
      : `${edgesMm.map(e => e.toFixed(1)).join(' / ')} mm`;
    const anglesText = t.name
      ? `${angles[0].toFixed(0)}° regular`
      : `${angles.map(a => a.toFixed(0) + '°').join(' / ')}`;

    const panelInfo = computeTrianglePanelLayout(t, state.heightMm, bounds, state.gapMm);
    const panelBtnHtml = panelInfo && panelInfo.count >= 2
      ? `<button class="mini-btn" data-panel-idx="${idx}" title="Download ${panelInfo.count}-up tab-routed panel Gerber .ZIP (${panelInfo.w.toFixed(0)}×${panelInfo.h.toFixed(0)}mm ≤ 100×100mm, keeps Tongue & Groove!)">${panelInfo.count}×Panel</button>`
      : '';

    const card = document.createElement('div');
    card.className = 'template-card';
    card.innerHTML = `
      <div class="template-header">
        <div class="template-title">
          <span class="color-swatch" style="background:${col.hex}"></span>
          <span>${titleText}</span>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button class="mini-btn" data-inspect-idx="${idx}" title="Open interactive 3D PCB close-up">3D</button>
          <button class="mini-btn" data-gerber-idx="${idx}" title="Download single-board Gerber .ZIP (JLCPCB / PCBWay)">ZIP</button>
          ${panelBtnHtml}
          <span class="template-qty">× ${qty}</span>
        </div>
      </div>
      <div class="template-svg-wrap" data-inspect-idx="${idx}" title="Click to inspect 3D PCB model">
        <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
          <polygon points="${polyStr}" fill="${col.hex}18" stroke="${col.hex}" stroke-width="1.8" stroke-linejoin="round" />
          ${padsSvg}
          ${centerLed}
        </svg>
      </div>
      <div class="template-meta">
        <div>Sides: <b>${sidesText}</b></div>
        <div>Angles: ${anglesText}</div>
        <div style="color:#6ee7b7">${panelNote}</div>
      </div>
    `;
    card.querySelectorAll('[data-inspect-idx]').forEach(el => {
      el.addEventListener('click', () => openPcbModal(idx));
    });
    card.querySelector('[data-gerber-idx]').addEventListener('click', () => {
      window._downloadSingleGerber(idx);
    });
    const panelBtn = card.querySelector('[data-panel-idx]');
    if (panelBtn) {
      panelBtn.addEventListener('click', () => window._downloadPanelGerber(idx));
    }
    list.appendChild(card);
  });
}

// ---------- Pipeline Execution ----------
function rebuildSculpture() {
  const t0 = performance.now();
  const jShape = getJohnsonShapeById(state.shapeId);
  if (!jShape) return;
  state.result = jShape.build(1);
  state.routing = solveSerialDataPath(state.result.mesh);
  const dt = Math.round(performance.now() - t0);
  const routeNote = state.routing.isHamiltonian ? '1 serial chain' : `${state.routing.chains.length} chains`;
  document.getElementById('statusText').textContent =
    `${jShape.name} · ${state.result.mesh.faces.length} exact PCBs · ${routeNote} · ${dt} ms`;
  rebuild3D();
  updateRightPanel();
}

// ---------- UI Wiring ----------
function initUI() {
  // Exact Johnson Solids grid
  const johnsonGrid = document.getElementById('johnsonGrid');
  const clearAllActive = () => {
    johnsonGrid.querySelectorAll('.shape-btn').forEach(b => b.classList.remove('active'));
  };

  for (const js of JOHNSON_SHAPES) {
    const btn = document.createElement('button');
    btn.className = 'shape-btn' + (js.id === state.shapeId ? ' active' : '');
    btn.dataset.id = js.id;
    btn.title = js.desc;
    btn.innerHTML = `<span class="icon">${js.icon}</span><span>${js.name}</span>`;
    btn.addEventListener('click', () => {
      state.shapeId = js.id;
      clearAllActive();
      btn.classList.add('active');
      rebuildSculpture();
    });
    johnsonGrid.appendChild(btn);
  }

  // Seam gap slider
  document.getElementById('gapSlider').addEventListener('input', (e) => {
    state.gapMm = parseFloat(e.target.value);
    document.getElementById('gapVal').textContent = `${state.gapMm.toFixed(1)} mm`;
    rebuild3D();
  });

  // Sculpture height
  document.getElementById('heightInput').addEventListener('change', (e) => {
    state.heightMm = Math.max(40, Math.min(600, parseFloat(e.target.value) || 150));
    rebuild3D();
    updateRightPanel();
  });

  // Checkboxes
  document.getElementById('dataPathCheck').addEventListener('change', (e) => {
    state.showDataPath = e.target.checked;
    rebuild3D();
  });
  document.getElementById('spinCheck').addEventListener('change', (e) => {
    state.autoSpin = e.target.checked;
  });

  // View mode
  document.getElementById('viewSelector').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view]');
    if (!btn) return;
    state.viewMode = btn.dataset.view;
    document.querySelectorAll('#viewSelector button').forEach(b => b.classList.toggle('active', b === btn));
    rebuild3D();
  });

  // Exports
  function triggerDownload(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  window._downloadSingleGerber = function (idx) {
    if (!state.result || !state.result.templates[idx]) return;
    const bounds = computeBounds(state.result.mesh.vertices);
    const name = state.shapeId;
    const zipBytes = generateGerberZip(state.result.templates[idx], idx, state.heightMm, bounds, state.gapMm, name);
    triggerDownload(zipBytes, `${name}_PCB${idx + 1}_${state.heightMm}mm_gerbers.zip`, 'application/zip');
  };

  window._downloadPanelGerber = function (idx) {
    if (!state.result || !state.result.templates[idx]) return;
    const bounds = computeBounds(state.result.mesh.vertices);
    const name = state.shapeId;
    const panel = computeTrianglePanelLayout(state.result.templates[idx], state.heightMm, bounds, state.gapMm);
    const tag = panel ? `${panel.count}up_panel` : 'panel';
    const zipBytes = generatePanelGerberZip(state.result.templates[idx], idx, state.heightMm, bounds, state.gapMm, name);
    triggerDownload(zipBytes, `${name}_PCB${idx + 1}_${state.heightMm}mm_${tag}_gerbers.zip`, 'application/zip');
  };

  document.getElementById('exportGerberBtn').addEventListener('click', () => {
    if (!state.result || !state.result.templates.length) {
      return alert('Switch to 1, 2, or 3 unique PCBs first to export Gerbers!');
    }
    state.result.templates.forEach((t, idx) => {
      if (state.result.counts[idx] > 0) {
        setTimeout(() => window._downloadSingleGerber(idx), idx * 200);
      }
    });
  });

  window._downloadSingleKiCad = function (idx) {
    if (!state.result || !state.result.templates[idx]) return;
    const bounds = computeBounds(state.result.mesh.vertices);
    const name = state.shapeId;
    const kicadText = generateKiCadPCB(state.result.templates[idx], idx, state.heightMm, bounds, state.gapMm, name);
    triggerDownload(kicadText, `${name}_PCB${idx + 1}_${state.heightMm}mm.kicad_pcb`, 'text/plain');
  };

  document.getElementById('exportKicadBtn').addEventListener('click', () => {
    if (!state.result || !state.result.templates.length) {
      return alert('Switch to 1, 2, or 3 unique PCBs first to export KiCad files!');
    }
    const bounds = computeBounds(state.result.mesh.vertices);
    const name = state.shapeId;
    state.result.templates.forEach((t, idx) => {
      if (state.result.counts[idx] > 0) {
        setTimeout(() => {
          const kicadText = generateKiCadPCB(t, idx, state.heightMm, bounds, state.gapMm, name);
          triggerDownload(kicadText, `${name}_PCB${idx + 1}_${state.heightMm}mm.kicad_pcb`, 'text/plain');
        }, idx * 180);
      }
    });
  });

  document.getElementById('exportSvgBtn').addEventListener('click', () => {
    if (!state.result || !state.result.templates.length) {
      return alert('Switch to 1, 2, or 3 unique PCBs first to export templates!');
    }
    const bounds = computeBounds(state.result.mesh.vertices);
    const svg = exportTemplatesSVG(state.result.templates, state.result.counts, state.heightMm, bounds, state.gapMm);
    const name = state.shapeId;
    triggerDownload(svg, `${name}_${state.result.templates.length}pcbs_${state.heightMm}mm.svg`, 'image/svg+xml');
  });

  document.getElementById('exportObjBtn').addEventListener('click', () => {
    if (!state.result) return;
    const obj = exportOBJ(state.result.mesh, state.heightMm);
    const name = state.shapeId;
    triggerDownload(obj, `${name}_${state.result.templates.length}pcbs_${state.heightMm}mm.obj`, 'text/plain');
  });
}

// ---------- Resize & Animation Loop ----------
window.addEventListener('resize', () => {
  camera.aspect = viewport.clientWidth / viewport.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(viewport.clientWidth, viewport.clientHeight);
});

const animTmpColor = new THREE.Color();
function animate() {
  requestAnimationFrame(animate);
  animTime += 0.016;
  if (state.autoSpin) sculptureGroup.rotation.y += 0.0045;

  // Animate traveling data pulse along the serial path
  if (animPulseMesh && animPathPts.length > 2) {
    const speed = Math.max(18, animPathPts.length * 0.045); // ~22s full lap along traced copper path
    const posF = (animTime * speed) % (animPathPts.length - 1);
    const i0 = Math.floor(posF);
    const frac = posF - i0;
    const p0 = animPathPts[i0], p1 = animPathPts[i0 + 1];
    animPulseMesh.position.set(
      p0[0] + (p1[0] - p0[0]) * frac,
      p0[1] + (p1[1] - p0[1]) * frac,
      p0[2] + (p1[2] - p0[2]) * frac
    );
  }

  // Animate flowing rainbow wave along the serial LED order in LED Glow mode
  if (animLedInst && animLedOrder.length > 0) {
    const n = animLedOrder.length;
    for (let i = 0; i < n; i++) {
      const hue = ((animLedOrder[i] / Math.max(1, n)) - animTime * 0.22 + 10) % 1;
      animTmpColor.setHSL(hue, 0.95, 0.58);
      animLedInst.setColorAt(i, animTmpColor);
    }
    if (animLedInst.instanceColor) animLedInst.instanceColor.needsUpdate = true;
  }

  controls.update();
  renderer.render(scene, camera);

  if (modalOpen && modalRenderer && modalScene && modalCamera) {
    if (modalPcbGroup) modalPcbGroup.rotation.z += 0.002;
    modalControls.update();
    modalRenderer.render(modalScene, modalCamera);
  }
}

// ---------- 3D PCB Close-Up Inspector Modal ----------
let modalOpen = false;
let modalIdx = 0;
let modalRenderer = null;
let modalScene = null;
let modalCamera = null;
let modalControls = null;
let modalPcbGroup = null;

function ensureModalThree() {
  if (modalRenderer) return;
  const wrap = document.getElementById('pcbModalViewport');
  modalScene = new THREE.Scene();
  modalCamera = new THREE.PerspectiveCamera(36, wrap.clientWidth / wrap.clientHeight, 0.2, 400);
  modalRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  modalRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  modalRenderer.setSize(wrap.clientWidth, wrap.clientHeight);
  modalRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  modalRenderer.toneMappingExposure = 1.15;
  wrap.appendChild(modalRenderer.domElement);

  modalControls = new OrbitControls(modalCamera, modalRenderer.domElement);
  modalControls.enableDamping = true;
  modalControls.dampingFactor = 0.07;

  modalScene.add(new THREE.AmbientLight(0xffffff, 0.7));
  const k1 = new THREE.DirectionalLight(0xffffff, 1.4);
  k1.position.set(25, 35, 45);
  modalScene.add(k1);
  const k2 = new THREE.DirectionalLight(0x93c5fd, 0.7);
  k2.position.set(-30, -25, -35);
  modalScene.add(k2);
}

function build3DPcbBoard(template, idx) {
  if (modalPcbGroup) {
    clearGroup(modalPcbGroup);
    modalScene.remove(modalPcbGroup);
  }
  modalPcbGroup = new THREE.Group();

  const bounds = computeBounds(state.result.mesh.vertices);
  const scale = state.heightMm / (bounds.size[1] || 1);
  const pts = template.pts2d.map(p => {
    const x = p[0] * scale, y = p[1] * scale;
    const len = Math.hypot(x, y) || 1;
    const shrink = Math.max(0.35, (len - state.gapMm * 0.5) / len);
    return [x * shrink, y * shrink];
  });

  // 1. Extruded 1.6mm FR4 board with self-mating Tongue & Groove outline!
  const route = computeBoardRouting(pts);
  const poly = route.outlinePoly;
  const shape = new THREE.Shape();
  shape.moveTo(poly[0][0], poly[0][1]);
  for (let k = 1; k < poly.length; k++) shape.lineTo(poly[k][0], poly[k][1]);
  shape.closePath();

  const thickness = 1.6;
  const boardGeo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.08,
    bevelSegments: 2
  });
  boardGeo.translate(0, 0, -thickness * 0.5);
  const boardMat = new THREE.MeshStandardMaterial({
    color: 0x0d281f, // matte dark-emerald PCB soldermask
    roughness: 0.42,
    metalness: 0.12
  });
  modalPcbGroup.add(new THREE.Mesh(boardGeo, boardMat));

  // 2. WS2812B-5050 LED package(s) (1 centered for triangles/squares, 5 symmetric for pentagons!)
  const zTop = thickness * 0.5 + 0.08;
  const zBot = -thickness * 0.5 - 0.08;
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.85, roughness: 0.22 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.82, roughness: 0.25 });
  const ledBodyMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 });
  const ledWellMat = new THREE.MeshBasicMaterial({ color: PCB_COLORS[idx]?.three || 0x38bdf8 });

  for (const led of route.leds) {
    const la = led.ang || 0;
    const ledBody = new THREE.Mesh(new THREE.BoxGeometry(5.0, 5.0, 1.5), ledBodyMat);
    ledBody.position.set(led.x, led.y, zTop + 0.75);
    ledBody.rotation.z = la;
    modalPcbGroup.add(ledBody);

    const ledWell = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.5, 0.25, 24), ledWellMat);
    ledWell.rotation.x = Math.PI / 2;
    ledWell.position.set(led.x, led.y, zTop + 1.42);
    modalPcbGroup.add(ledWell);

    for (const [lx, ly] of [led.p5V, led.pDOUT, led.pGND, led.pDIN]) {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.1, 0.12), metalMat);
      pad.position.set(lx, ly, zTop + 0.06);
      pad.rotation.z = la;
      modalPcbGroup.add(pad);
    }
  }

  // 3. 100nF 0603 Decoupling Cap
  const capY = route.capY;
  const capBody = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 0.85, 0.75),
    new THREE.MeshStandardMaterial({ color: 0xb47b48, roughness: 0.45 })
  );
  capBody.position.set(0, capY, zTop + 0.38);
  modalPcbGroup.add(capBody);
  for (const sx of [-0.75, 0.75]) {
    const capEnd = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.9, 0.8), metalMat);
    capEnd.position.set(sx, capY, zTop + 0.4);
    modalPcbGroup.add(capEnd);
  }

  // 4. Exact 2-layer zero-crossing PCB routing from kicad.js (F.Cu + B.Cu concentric rings + vias!)
  const netColors = {
    1: 0x94a3b8, 2: 0xf87171,
    3: 0x34d399, 4: 0xfbbf24, 5: 0x34d399, 6: 0x34d399,
    7: 0x22d3ee, 8: 0xf97316, 9: 0x22d3ee
  };
  const viaGeo = new THREE.CylinderGeometry(0.32, 0.32, thickness + 0.24, 10);
  viaGeo.rotateX(Math.PI / 2);

  // Edge solder pads (top & bottom HASL gold)
  for (const ep of route.edgePads) {
    for (const pz of [zTop + 0.05, zBot - 0.05]) {
      const pMesh = new THREE.Mesh(new THREE.BoxGeometry(ep.w, ep.h, 0.10), goldMat);
      pMesh.position.set(ep.x, ep.y, pz);
      pMesh.rotation.z = ep.ang;
      modalPcbGroup.add(pMesh);
    }
  }

  // Through-vias
  for (const v of route.vias) {
    const via = new THREE.Mesh(viaGeo, goldMat);
    via.position.set(v.x, v.y, 0);
    modalPcbGroup.add(via);
  }

  // Routed 2-layer copper traces (F.Cu on top, B.Cu on bottom)
  for (const seg of route.segments) {
    const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
    const tLen = Math.hypot(dx, dy);
    if (tLen < 1e-4) continue;
    const zTrace = seg.layer === 'F.Cu' ? (zTop + 0.04) : (zBot - 0.04);
    const tMesh = new THREE.Mesh(
      new THREE.BoxGeometry(tLen, seg.width, 0.06),
      new THREE.MeshStandardMaterial({ color: netColors[seg.net] || netColors[3], roughness: 0.38, metalness: 0.35 })
    );
    tMesh.position.set((seg.x1 + seg.x2) * 0.5, (seg.y1 + seg.y2) * 0.5, zTrace);
    tMesh.rotation.z = Math.atan2(dy, dx);
    modalPcbGroup.add(tMesh);
  }

  // Tilt board nicely toward camera
  modalPcbGroup.rotation.x = -0.55;
  modalScene.add(modalPcbGroup);

  // Frame camera to board size
  const maxR = Math.max(...pts.map(p => Math.hypot(p[0], p[1])), 15);
  modalCamera.position.set(0, -maxR * 0.4, maxR * 2.5);
  modalControls.target.set(0, 0, 0);
  modalControls.update();
}

function openPcbModal(idx) {
  if (!state.result || !state.result.templates[idx]) return;
  modalIdx = idx;
  modalOpen = true;
  const modal = document.getElementById('pcbModal');
  modal.classList.remove('hidden');

  const bounds = computeBounds(state.result.mesh.vertices);
  const scale = state.heightMm / (bounds.size[1] || 1);
  const t = state.result.templates[idx];
  const edgesMm = t.edges.map(e => (e * scale).toFixed(1)).join(' / ');
  const shapeLabel = getJohnsonShapeById(state.shapeId)?.name || state.shapeId;
  document.getElementById('pcbModalTitle').textContent =
    `${shapeLabel} — PCB #${idx + 1} (${edgesMm} mm · ×${state.result.counts[idx]})`;

  ensureModalThree();
  const wrap = document.getElementById('pcbModalViewport');
  modalCamera.aspect = wrap.clientWidth / wrap.clientHeight;
  modalCamera.updateProjectionMatrix();
  modalRenderer.setSize(wrap.clientWidth, wrap.clientHeight);
  build3DPcbBoard(t, idx);
}

document.getElementById('closeModalBtn').addEventListener('click', () => {
  modalOpen = false;
  document.getElementById('pcbModal').classList.add('hidden');
});
document.getElementById('pcbModal').addEventListener('click', (e) => {
  if (e.target.id === 'pcbModal') {
    modalOpen = false;
    document.getElementById('pcbModal').classList.add('hidden');
  }
});
document.getElementById('modalDownloadGerber').addEventListener('click', () => {
  window._downloadSingleGerber(modalIdx);
});
document.getElementById('modalDownloadKicad').addEventListener('click', () => {
  window._downloadSingleKiCad(modalIdx);
});

initUI();
rebuildSculpture();
animate();
