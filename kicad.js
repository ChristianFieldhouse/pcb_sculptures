// kicad.js — JLCPCB-style cost estimator & KiCad 7/8/9 (.kicad_pcb) generator
// Generates self-mating triangular LED PCBs with WS2812B-5050, 100nF 0603 cap,
// palindromic 5-pad edge solder pads (GND · DIN · 5V · DOUT · GND), copper traces, and Edge.Cuts.

// ---------- Cheap Chinese Fab (JLCPCB-style) Cost Estimator ----------
// Assumes: 2-layer 1.6mm FR4, HASL, no castellations (hand-blobbed edge pads), self-assembled.
export function estimateBuildCost(templates, counts, heightMm, meshBounds) {
  const scale = heightMm / (meshBounds.size[1] || 1);
  const totalFaces = counts.reduce((a, b) => a + b, 0);

  let pcbFabCost = 0;
  const perTemplate = [];

  for (let i = 0; i < templates.length; i++) {
    const t = templates[i];
    const qty = counts[i] || 0;
    if (!t || qty === 0) {
      perTemplate.push({ qty: 0, areaMm2: 0, perPanel: 0, panelsOrdered: 0, fabUsd: 0 });
      continue;
    }

    const areaMm2 = t.area * scale * scale;
    // Identical triangles pair into parallelograms -> ~62% usable area on a 100x100mm panel (with 2mm mousebites/v-cut)
    const perPanel = Math.max(1, Math.floor((10000 * 0.62) / Math.max(25, areaMm2)));
    const panelsNeeded = Math.ceil(qty / perPanel);
    // JLCPCB standard 100x100mm 2-layer pricing: $2 for 5 pcs, $5 for 10, $8 for 15, ~$0.55/panel beyond
    let panelsOrdered = 5;
    let fabUsd = 2.0;
    if (panelsNeeded > 5 && panelsNeeded <= 10) { panelsOrdered = 10; fabUsd = 5.0; }
    else if (panelsNeeded > 10 && panelsNeeded <= 15) { panelsOrdered = 15; fabUsd = 8.0; }
    else if (panelsNeeded > 15) {
      panelsOrdered = Math.ceil(panelsNeeded / 5) * 5;
      fabUsd = 2.0 + (panelsOrdered - 5) * 0.55;
    }

    pcbFabCost += fabUsd;
    perTemplate.push({ qty, areaMm2, perPanel, panelsOrdered, fabUsd });
  }

  // Components (LCSC / AliExpress self-assembly):
  // 1 LED per triangle/square, 5 LEDs per pentagon/hexagon (matching spatial density!)
  let totalLeds = 0;
  for (let i = 0; i < templates.length; i++) {
    const t = templates[i];
    const qty = counts[i] || 0;
    if (!t || qty === 0) continue;
    const ledsPerFace = (t.pts2d && t.pts2d.length >= 5) ? 5 : 1;
    totalLeds += qty * ledsPerFace;
  }
  const ledsAndCaps = totalLeds * 0.045;
  const mcuCost = 2.50;
  // Cheap economy shipping (JLCPCB Global Standard Direct Line ~$6 + ~$1 per extra unique design)
  const activeDesigns = perTemplate.filter(p => p.qty > 0).length;
  const shipping = activeDesigns > 0 ? 6.0 + Math.max(0, activeDesigns - 1) * 1.2 : 0;

  return {
    pcbFabCost,
    ledsAndCaps,
    mcuCost,
    shipping,
    totalUsd: pcbFabCost + ledsAndCaps + mcuCost + shipping,
    perTemplate
  };
}

// ---------- KiCad (.kicad_pcb) Generator ----------
function uid(seed) {
  // Deterministic pseudo-UUID for clean KiCad S-expressions
  let h = (seed * 2654435761) >>> 0;
  const hex = (n) => {
    let s = '';
    for (let i = 0; i < n; i++) {
      h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
      s += ((h >>> 0) & 15).toString(16);
    }
    return s;
  };
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

// ---------- Exact 2-Layer Zero-Crossing PCB Router ----------
// Uses concentric rings + 2mm layer-hop bridges so ALL 4 nets (GND, +5V, DIN, DOUT)
// route cleanly on 2 layers (F.Cu + B.Cu) with ZERO same-layer crossings on any triangle!
// Coordinate system: board centered at (0, 0), Y-up (KiCad export flips Y and offsets to (100,100)).
export function computeBoardRouting(pts) {
  // Works for ANY convex m-gon (Triangle, Square, Pentagon, Hexagon)!
  const M = pts.length;
  const p = pts.map(v => [v[0], v[1]]);
  let area2 = 0;
  for (let i = 0; i < M; i++) {
    const a = p[i], b = p[(i + 1) % M];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  if (area2 < 0) p.reverse();

  const segments = []; // { x1, y1, x2, y2, layer: 'F.Cu'|'B.Cu', net: 1|2|3|4, width }
  const vias = [];     // { x, y, net }
  const edgePads = []; // { x, y, ang, w, h, net, name, label, lx, ly }

  // Compute exact perpendicular distance from centroid (0,0) to each edge (inradius)
  const edgeNormals = [];
  let inradius = Infinity;
  for (let e = 0; e < M; e++) {
    const a = p[e], b = p[(e + 1) % M];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const len = Math.hypot(ex, ey) || 1;
    let nx = -ey / len, ny = ex / len;
    const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
    if (-mx * nx - my * ny < 0) { nx = -nx; ny = -ny; }
    const dist = Math.abs(nx * (-a[0]) + ny * (-a[1]));
    if (dist < inradius) inradius = dist;
    edgeNormals.push({ a, nx, ny, c0: nx * a[0] + ny * a[1] });
  }

  // LED layout: 1 centered LED for triangles/squares; 5 symmetric radially-oriented LEDs for pentagons/hexagons!
  // Align LED[0..4] directly with edges 0..4 so 2-circuit split pentagons (Circuit A: edges 0-2, Circuit B: edges 3-4) are rotation-invariant!
  const leds = []; // { x, y, ang, p5V, pDOUT, pGND, pDIN }
  const isSplitPentagon = (M === 5 && inradius > 11);
  if (M >= 5 && inradius > 11) {
    const rLed = Math.min(inradius * 0.61, inradius - 12.4);
    const rUse = Math.max(5.8, rLed);
    const baseAng = Math.atan2(-edgeNormals[0].ny, -edgeNormals[0].nx);
    for (let i = 0; i < 5; i++) {
      const a = baseAng + (i * 2 * Math.PI) / 5;
      const lx = rUse * Math.cos(a), ly = rUse * Math.sin(a);
      // With rot = a - Math.PI/2: local +Y points radially outward, local -X points CCW, local +X points CW:
      // p5V(-2.45,+1.6) = outer-CCW, pDIN(+2.45,+1.6) = outer-CW, pDOUT(-2.45,-1.6) = inner-CCW, pGND(+2.45,-1.6) = inner-CW
      const rot = a - Math.PI / 2;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const toBoard = (px, py) => [lx + px * cr - py * sr, ly + px * sr + py * cr];
      leds.push({
        x: lx, y: ly, ang: rot,
        p5V:   toBoard(-2.45,  1.6),
        pDOUT: toBoard(-2.45, -1.6),
        pGND:  toBoard( 2.45, -1.6),
        pDIN:  toBoard( 2.45,  1.6)
      });
    }
  } else {
    leds.push({
      x: 0, y: 0, ang: 0,
      p5V:   [-2.45,  1.6],
      pDOUT: [-2.45, -1.6],
      pGND:  [ 2.45, -1.6],
      pDIN:  [ 2.45,  1.6]
    });
  }
  const firstLed = leds[0];
  const lastLed  = leds[leds.length - 1];
  const pin5V   = firstLed.p5V;
  const pinDOUT = lastLed.pDOUT;
  const pinGND  = firstLed.pGND;
  const pinDIN  = firstLed.pDIN;
  const capY    = leds.length > 1 ? 0 : -4.2;

  // Exact parallel-offset polygon at constant perpendicular distance `d` inward from ALL M edges!
  function insetPolygon(d) {
    const out = [];
    for (let i = 0; i < M; i++) {
      const l1 = edgeNormals[(i + M - 1) % M];
      const l2 = edgeNormals[i];
      const c1 = l1.c0 + d, c2 = l2.c0 + d;
      const det = l1.nx * l2.ny - l1.ny * l2.nx;
      if (Math.abs(det) < 1e-6) out.push([p[i][0] * 0.5, p[i][1] * 0.5]);
      else out.push([(c1 * l2.ny - l1.ny * c2) / det, (l1.nx * c2 - c1 * l2.nx) / det]);
    }
    return out;
  }

  const avail = Math.max(0.5, inradius - 2.75);
  const step  = Math.min(1.50, avail / 4.0);
  const dGND  = 2.75;
  const d5V   = dGND + step;
  const dDin  = d5V  + step;
  const dDout = dDin + step;

  const ringGND  = insetPolygon(dGND);
  const ring5V   = insetPolygon(d5V);
  const ringDin  = insetPolygon(dDin);
  const ringDout = insetPolygon(dDout);

  function pointOnRing(ringPts, e, t) {
    const a = ringPts[e], b = ringPts[(e + 1) % M];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  // Build self-mating anti-symmetric Tongue & Groove outline along all M edges!
  const outlinePoly = [];
  for (let e = 0; e < M; e++) {
    const a = p[e], b = p[(e + 1) % M];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const eLen = Math.hypot(ex, ey) || 1;
    const nx = edgeNormals[e].nx, ny = edgeNormals[e].ny; // inward unit normal

    outlinePoly.push([a[0], a[1]]);

    // Only add tongue & groove if edge is long enough (>= 18 mm) to fit cleanly outside pads & corners
    if (eLen >= 18) {
      const tabW = Math.min(3.4, eLen * 0.085);
      const grvW = tabW + 0.35; // +0.35 mm slip-fit clearance for CNC router bit & dihedral angle
      const tabD = Math.min(1.25, eLen * 0.032);
      const grvD = tabD + 0.15;
      const dtTab = (tabW * 0.5) / eLen;
      const dtGrv = (grvW * 0.5) / eLen;
      const bev   = Math.min(0.30, tabW * 0.12) / eLen; // slight chamfer on tongue tip for easy alignment

      const ptAt = (t, inwardMm) => [
        a[0] + ex * t + nx * inwardMm,
        a[1] + ey * t + ny * inwardMm
      ];

      // Tongue protruding OUTWARD (-tabD along inward normal) centered at t = 0.17
      const tT = 0.17;
      outlinePoly.push(
        ptAt(tT - dtTab, 0),
        ptAt(tT - dtTab + bev, -tabD),
        ptAt(tT + dtTab - bev, -tabD),
        ptAt(tT + dtTab, 0)
      );

      // Groove recessed INWARD (+grvD along inward normal) centered at t = 0.83 (= 1 - 0.17)
      const tG = 0.83;
      outlinePoly.push(
        ptAt(tG - dtGrv, 0),
        ptAt(tG - dtGrv, grvD),
        ptAt(tG + dtGrv, grvD),
        ptAt(tG + dtGrv, 0)
      );
    }
  }

  // Build all 15 edge pads (5 per edge: GND, DIN, +5V, DOUT, GND) centered cleanly between tongue (0.17) & groove (0.83)
  const padDefs = [
    { t: 0.29, net: 1, name: 'GND',  label: 'G' },
    { t: 0.39, net: 3, name: 'DIN',  label: 'I' },
    { t: 0.50, net: 2, name: '+5V',  label: '+' },
    { t: 0.61, net: 4, name: 'DOUT', label: 'O' },
    { t: 0.71, net: 1, name: 'GND',  label: 'G' }
  ];

  const dinPads = [], doutPads = [], v5Pads = [], gndPads = [];

  for (let e = 0; e < M; e++) {
    const a = p[e], b = p[(e + 1) % M];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const eLen = Math.hypot(ex, ey) || 1;
    const tx = ex / eLen, ty = ey / eLen;
    let nx = -ty, ny = tx;
    const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
    if (-mx * nx - my * ny < 0) { nx = -nx; ny = -ny; }

    const ang = Math.atan2(ey, ex);
    const padW = Math.max(1.1, Math.min(2.0, eLen * 0.08));
    const padH = 1.6;
    const inset = 1.05;

    for (const pd of padDefs) {
      const px = a[0] + ex * pd.t + nx * inset;
      const py = a[1] + ey * pd.t + ny * inset;
      let pNet = pd.net;
      let pName = pd.name;
      if (isSplitPentagon && e >= 3) {
        if (pd.net === 3) { pNet = 7; pName = 'DIN_B'; }
        else if (pd.net === 4) { pNet = 8; pName = 'DOUT_B'; }
      }
      const padObj = {
        x: px, y: py, ang, w: padW, h: padH,
        net: pNet, name: pName, label: pd.label,
        lx: px + nx * 1.55, ly: py + ny * 1.55,
        edge: e, t: pd.t
      };
      edgePads.push(padObj);
      vias.push({ x: px, y: py, net: pNet });
      if (pd.net === 3) dinPads.push(padObj);
      else if (pd.net === 4) doutPads.push(padObj);
      else if (pd.net === 2) v5Pads.push(padObj);
      else gndPads.push(padObj);
    }
  }

  // Helper: nearest point on a ring edge's candidate t values
  function closestOnRing(ringPts, fromPt, ts) {
    let best = null, bestD = Infinity, bestE = 0, bestT = 0;
    for (let e = 0; e < M; e++) {
      for (const t of ts) {
        const pt = pointOnRing(ringPts, e, t);
        const d = Math.hypot(pt[0] - fromPt[0], pt[1] - fromPt[1]);
        if (d < bestD) { bestD = d; best = pt; bestE = e; bestT = t; }
      }
    }
    return { pt: best, e: bestE, t: bestT };
  }

  // --- 1. LED + C1 local decoupling & internal daisy-chain (for 5-LED pentagons!) ---
  const v5Feeds = []; // array of { startPt, targetEdge (optional) }
  if (leds.length === 1) {
    // Route +5V cleanly around the OUTSIDE left of pDOUT (-2.45, -1.6) to C1 (-0.8, capY)
    segments.push({ x1: pin5V[0], y1: pin5V[1], x2: -4.4, y2: pin5V[1], layer: 'F.Cu', net: 2, width: 0.4 });
    segments.push({ x1: -4.4, y1: pin5V[1], x2: -4.4, y2: capY, layer: 'F.Cu', net: 2, width: 0.4 });
    segments.push({ x1: -4.4, y1: capY, x2: -0.8, y2: capY, layer: 'F.Cu', net: 2, width: 0.4 });
    segments.push({ x1: pinGND[0], y1: pinGND[1], x2: pinGND[0], y2: capY, layer: 'F.Cu', net: 1, width: 0.4 });
    segments.push({ x1: pinGND[0], y1: capY, x2: 0.8, y2: capY, layer: 'F.Cu', net: 1, width: 0.4 });
    v5Feeds.push({ startPt: pin5V, edge: -1 });
  } else {
    // 100% planar 2-layer radial 5-LED ring (ZERO same-layer crossings!):
    // On Pentagons (isSplitPentagon): TWO independent serial circuits on the same board!
    //   - Circuit A (edges 0,1,2): D1 -> D2 -> D3 (3 LEDs)
    //   - Circuit B (edges 3,4):   D4 -> D5       (2 LEDs)
    //   - Shared +5V & GND across all 5 edges so power flows everywhere seamlessly!
    const rLedActual = Math.hypot(leds[0].x, leds[0].y);
    const r5VBus = rLedActual + 3.8;
    const baseAng = Math.atan2(-edgeNormals[0].ny, -edgeNormals[0].nx);
    const unwrapFromBase = (ang) => {
      let d = ang - baseAng;
      while (d < -0.5) d += 2 * Math.PI;
      while (d >= 2 * Math.PI - 0.5) d -= 2 * Math.PI;
      return baseAng + d;
    };
    const p5Angles = leds.map(L => unwrapFromBase(Math.atan2(L.p5V[1], L.p5V[0])));
    const v5StubPts = p5Angles.map(a => [r5VBus * Math.cos(a), r5VBus * Math.sin(a)]);

    // Only put a via on C1 GND pad (+0.8, 0); keep C1 +5V pad (-0.8, 0) purely on F.Cu!
    vias.push({ x: 0.8, y: capY, net: 1 });

    for (let i = 0; i < leds.length; i++) {
      const cur = leds[i], nxt = leds[(i + 1) % leds.length];
      // Serial data hops on F.Cu: skip i=2 on split pentagon (separates Circuit A [D1-D3] from Circuit B [D4-D5]!)
      if (i < leds.length - 1 && !(isSplitPentagon && i === 2)) {
        const hopNet = (isSplitPentagon && i === 3) ? 9 : (5 + i);
        segments.push({ x1: cur.pDOUT[0], y1: cur.pDOUT[1], x2: nxt.pDIN[0], y2: nxt.pDIN[1], layer: 'F.Cu', net: hopNet, width: 0.25 });
      }
      // GND on B.Cu: inner star from center C1 via (+0.8, 0) to each LED's inner pGND via
      vias.push({ x: cur.pGND[0], y: cur.pGND[1], net: 1 });
      segments.push({ x1: 0.8, y1: capY, x2: cur.pGND[0], y2: cur.pGND[1], layer: 'B.Cu', net: 1, width: 0.35 });
      // +5V on F.Cu: radial stub from cur.p5V straight outward to r5VBus
      segments.push({ x1: cur.p5V[0], y1: cur.p5V[1], x2: v5StubPts[i][0], y2: v5StubPts[i][1], layer: 'F.Cu', net: 2, width: 0.35 });
      // Connect +5V outer arc CCW from LED[i] to LED[i+1] with 3 sub-segments (leave gap at i=2 on split pentagon so DIN_B exits cleanly!)
      if (i < leds.length - 1 && !(isSplitPentagon && i === 2)) {
        const a0 = p5Angles[i], a1 = p5Angles[i + 1];
        const steps = 3;
        for (let s = 0; s < steps; s++) {
          const t0 = a0 + ((a1 - a0) * s) / steps;
          const t1 = a0 + ((a1 - a0) * (s + 1)) / steps;
          segments.push({
            x1: r5VBus * Math.cos(t0), y1: r5VBus * Math.sin(t0),
            x2: r5VBus * Math.cos(t1), y2: r5VBus * Math.sin(t1),
            layer: 'F.Cu', net: 2, width: 0.35
          });
        }
      }
    }
    // Feed C1 (-0.8, 0) to LED[4]'s outer +5V stub cleanly on F.Cu through the open D5..D1 corridor!
    const corrAng = baseAng - Math.PI * 0.20; // halfway between LED[4] (-72 deg) and LED[0] (0 deg)
    const corrPt = [r5VBus * Math.cos(corrAng), r5VBus * Math.sin(corrAng)];
    segments.push({ x1: -0.8, y1: capY, x2: corrPt[0], y2: corrPt[1], layer: 'F.Cu', net: 2, width: 0.35 });
    segments.push({ x1: corrPt[0], y1: corrPt[1], x2: v5StubPts[4][0], y2: v5StubPts[4][1], layer: 'F.Cu', net: 2, width: 0.35 });

    // Feed +5V outer arc(s) to ring5V (2 feeds on split pentagon so both D1-D3 and D4-D5 connect cleanly to the closed ring5V!)
    v5Feeds.push({ startPt: v5StubPts[1], edge: isSplitPentagon ? 1 : -1 });
    if (isSplitPentagon) {
      v5Feeds.push({ startPt: v5StubPts[4], edge: 4 });
    }
  }

  let dinFeedInfo = null;
  let doutFeedInfo = null;
  // --- 2. F.Cu INNER RING: DIN (Net 3, plus Net 7 DIN_B on split pentagons) + M radial stubs ---
  if (isSplitPentagon) {
    // Circuit A (edges 0, 1, 2) trimmed cleanly away from the two split corners (v0 and v3)
    const emitArc = (ringPts, edges, layer, net, width) => {
      for (let k = 0; k < edges.length; k++) {
        const e = edges[k];
        const p0 = k === 0 ? pointOnRing(ringPts, e, 0.25) : ringPts[e];
        const p1 = k === edges.length - 1 ? pointOnRing(ringPts, e, 0.75) : ringPts[(e + 1) % M];
        segments.push({ x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], layer, net, width });
      }
    };
    emitArc(ringDin, [0, 1, 2], 'F.Cu', 3, 0.28);
    emitArc(ringDin, [3, 4],    'F.Cu', 7, 0.28);
    for (let e = 0; e < M; e++) {
      const pDin = pointOnRing(ringDin, e, 0.39);
      segments.push({ x1: pDin[0], y1: pDin[1], x2: dinPads[e].x, y2: dinPads[e].y, layer: 'F.Cu', net: e < 3 ? 3 : 7, width: 0.28 });
    }
    const dinA = pointOnRing(ringDin, 0, 0.39);
    segments.push({ x1: leds[0].pDIN[0], y1: leds[0].pDIN[1], x2: dinA[0], y2: dinA[1], layer: 'F.Cu', net: 3, width: 0.28 });
    const dinB = pointOnRing(ringDin, 3, 0.39);
    segments.push({ x1: leds[3].pDIN[0], y1: leds[3].pDIN[1], x2: dinB[0], y2: dinB[1], layer: 'F.Cu', net: 7, width: 0.28 });

    // --- 3. B.Cu INNER RING: DOUT_A (Net 4, edges 0..2) & DOUT_B (Net 8, edges 3..4) ---
    vias.push({ x: leds[2].pDOUT[0], y: leds[2].pDOUT[1], net: 4 });
    vias.push({ x: leds[4].pDOUT[0], y: leds[4].pDOUT[1], net: 8 });
    emitArc(ringDout, [0, 1, 2], 'B.Cu', 4, 0.28);
    emitArc(ringDout, [3, 4],    'B.Cu', 8, 0.28);
    for (let e = 0; e < M; e++) {
      const pDout = pointOnRing(ringDout, e, 0.61);
      segments.push({ x1: pDout[0], y1: pDout[1], x2: doutPads[e].x, y2: doutPads[e].y, layer: 'B.Cu', net: e < 3 ? 4 : 8, width: 0.28 });
    }
    const doutA = pointOnRing(ringDout, 2, 0.61);
    segments.push({ x1: leds[2].pDOUT[0], y1: leds[2].pDOUT[1], x2: doutA[0], y2: doutA[1], layer: 'B.Cu', net: 4, width: 0.28 });
    const doutB = pointOnRing(ringDout, 4, 0.61);
    segments.push({ x1: leds[4].pDOUT[0], y1: leds[4].pDOUT[1], x2: doutB[0], y2: doutB[1], layer: 'B.Cu', net: 8, width: 0.28 });
  } else {
    for (let e = 0; e < M; e++) {
      const a = ringDin[e], b = ringDin[(e + 1) % M];
      segments.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], layer: 'F.Cu', net: 3, width: 0.28 });
      const pDin = pointOnRing(ringDin, e, 0.39);
      segments.push({ x1: pDin[0], y1: pDin[1], x2: dinPads[e].x, y2: dinPads[e].y, layer: 'F.Cu', net: 3, width: 0.28 });
    }
    const dinFeed = closestOnRing(ringDin, pinDIN, [0.20, 0.39, 0.55, 0.78]);
    dinFeedInfo = { e: dinFeed.e, t: dinFeed.t };
    segments.push({ x1: pinDIN[0], y1: pinDIN[1], x2: dinFeed.pt[0], y2: dinFeed.pt[1], layer: 'F.Cu', net: 3, width: 0.28 });

    // --- 3. B.Cu INNER RING: DOUT (Net 4) at rDout + M radial stubs out to DOUT edge pads ---
    vias.push({ x: pinDOUT[0], y: pinDOUT[1], net: 4 });
    for (let e = 0; e < M; e++) {
      const a = ringDout[e], b = ringDout[(e + 1) % M];
      segments.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], layer: 'B.Cu', net: 4, width: 0.28 });
      const pDout = pointOnRing(ringDout, e, 0.61);
      segments.push({ x1: pDout[0], y1: pDout[1], x2: doutPads[e].x, y2: doutPads[e].y, layer: 'B.Cu', net: 4, width: 0.28 });
    }
    const doutFeed = closestOnRing(ringDout, pinDOUT, [0.20, 0.39, 0.61, 0.80]);
    doutFeedInfo = { e: doutFeed.e, t: doutFeed.t };
    segments.push({ x1: pinDOUT[0], y1: pinDOUT[1], x2: doutFeed.pt[0], y2: doutFeed.pt[1], layer: 'B.Cu', net: 4, width: 0.28 });
  }

  // --- 4. F.Cu OUTER RING: +5V (Net 2) at r5V with M tiny B.Cu underpasses at t=0.39 (DIN stubs) ---
  for (let e = 0; e < M; e++) {
    const a = ring5V[e], b = ring5V[(e + 1) % M];
    const rLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const hopDt = Math.min(0.095, 1.8 / rLen);
    const tL = Math.max(0.05, 0.39 - hopDt);
    const tR = Math.min(0.475, 0.39 + hopDt);

    const pL = pointOnRing(ring5V, e, tL);
    const pR = pointOnRing(ring5V, e, tR);
    const pMid = pointOnRing(ring5V, e, 0.50);

    segments.push({ x1: a[0], y1: a[1], x2: pL[0], y2: pL[1], layer: 'F.Cu', net: 2, width: 0.45 });
    vias.push({ x: pL[0], y: pL[1], net: 2 });
    vias.push({ x: pR[0], y: pR[1], net: 2 });
    segments.push({ x1: pL[0], y1: pL[1], x2: pR[0], y2: pR[1], layer: 'B.Cu', net: 2, width: 0.45 });
    segments.push({ x1: pR[0], y1: pR[1], x2: b[0], y2: b[1], layer: 'F.Cu', net: 2, width: 0.45 });
    segments.push({ x1: pMid[0], y1: pMid[1], x2: v5Pads[e].x, y2: v5Pads[e].y, layer: 'F.Cu', net: 2, width: 0.45 });
  }
  for (const vf of v5Feeds) {
    const v5Target = vf.edge >= 0
      ? { e: vf.edge, pt: pointOnRing(ring5V, vf.edge, 0.50) }
      : closestOnRing(ring5V, vf.startPt, [0.50]);
    const v5AtDout = pointOnRing(ringDout, v5Target.e, 0.50);
    const v5AtDin  = pointOnRing(ringDin,  v5Target.e, 0.50);
    const v5HopA = [(v5AtDout[0] + v5AtDin[0]) * 0.5, (v5AtDout[1] + v5AtDin[1]) * 0.5];
    const v5HopB = [(v5AtDin[0]  + v5Target.pt[0]) * 0.5, (v5AtDin[1] + v5Target.pt[1]) * 0.5];
    vias.push({ x: v5HopA[0], y: v5HopA[1], net: 2 });
    vias.push({ x: v5HopB[0], y: v5HopB[1], net: 2 });
    segments.push({ x1: vf.startPt[0], y1: vf.startPt[1], x2: v5HopA[0], y2: v5HopA[1], layer: 'F.Cu', net: 2, width: 0.45 });
    segments.push({ x1: v5HopA[0], y1: v5HopA[1], x2: v5HopB[0], y2: v5HopB[1], layer: 'B.Cu', net: 2, width: 0.45 });
    segments.push({ x1: v5HopB[0], y1: v5HopB[1], x2: v5Target.pt[0], y2: v5Target.pt[1], layer: 'F.Cu', net: 2, width: 0.45 });
  }

  // --- 5. B.Cu OUTERMOST RING: GND (Net 1) at rGND with M tiny F.Cu overpasses at t=0.61 (DOUT stubs) ---
  for (let e = 0; e < M; e++) {
    const a = ringGND[e], b = ringGND[(e + 1) % M];
    const rLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const hopDt = Math.min(0.095, 1.8 / rLen);
    const tL = Math.max(0.525, 0.61 - hopDt);
    const tR = Math.min(0.695, 0.61 + hopDt);

    const pL = pointOnRing(ringGND, e, tL);
    const pR = pointOnRing(ringGND, e, tR);
    const pG1 = pointOnRing(ringGND, e, 0.29);
    const pG2 = pointOnRing(ringGND, e, 0.71);

    segments.push({ x1: a[0], y1: a[1], x2: pL[0], y2: pL[1], layer: 'B.Cu', net: 1, width: 0.5 });
    vias.push({ x: pL[0], y: pL[1], net: 1 });
    vias.push({ x: pR[0], y: pR[1], net: 1 });
    segments.push({ x1: pL[0], y1: pL[1], x2: pR[0], y2: pR[1], layer: 'F.Cu', net: 1, width: 0.5 });
    segments.push({ x1: pR[0], y1: pR[1], x2: b[0], y2: b[1], layer: 'B.Cu', net: 1, width: 0.5 });
    segments.push({ x1: pG1[0], y1: pG1[1], x2: gndPads[e * 2].x, y2: gndPads[e * 2].y, layer: 'B.Cu', net: 1, width: 0.5 });
    segments.push({ x1: pG2[0], y1: pG2[1], x2: gndPads[e * 2 + 1].x, y2: gndPads[e * 2 + 1].y, layer: 'B.Cu', net: 1, width: 0.5 });
  }
  // Feed GND to GND outermost ring (rGND, B.Cu):
  if (leds.length > 1) {
    // On 5-LED boards, exit on B.Cu from LED[1].pGND via (edge 1, t=0.29) to gHopA just inside ringDout,
    // hop to F.Cu ONLY for the short bridge over ringDout (B.Cu) to gHopB (between ringDout & ringDin), then B.Cu to ringGND!
    const gndSrc = leds[1].pGND;
    const gndTarget = isSplitPentagon
      ? { e: 1, t: 0.29, pt: pointOnRing(ringGND, 1, 0.29) }
      : closestOnRing(ringGND, gndSrc, [0.29, 0.71]);
    const gAtDout = pointOnRing(ringDout, gndTarget.e, gndTarget.t);
    const gAtDin  = pointOnRing(ringDin,  gndTarget.e, gndTarget.t);
    const gHopB   = [(gAtDout[0] + gAtDin[0]) * 0.5, (gAtDout[1] + gAtDin[1]) * 0.5];
    // gHopA sits symmetrically inward from gAtDout by the same half-step (strictly outside r5VBus!)
    const gHopA   = [gAtDout[0] - (gHopB[0] - gAtDout[0]), gAtDout[1] - (gHopB[1] - gAtDout[1])];
    vias.push({ x: gHopA[0], y: gHopA[1], net: 1 });
    vias.push({ x: gHopB[0], y: gHopB[1], net: 1 });
    segments.push({ x1: gndSrc[0], y1: gndSrc[1], x2: gHopA[0], y2: gHopA[1], layer: 'B.Cu', net: 1, width: 0.5 });
    segments.push({ x1: gHopA[0], y1: gHopA[1], x2: gHopB[0], y2: gHopB[1], layer: 'F.Cu', net: 1, width: 0.5 });
    segments.push({ x1: gHopB[0], y1: gHopB[1], x2: gndTarget.pt[0], y2: gndTarget.pt[1], layer: 'B.Cu', net: 1, width: 0.5 });
  } else {
    const gndSrc = [0.8, capY];
    const gndTarget = closestOnRing(ringGND, gndSrc, [0.29, 0.71]);
    const gAtDout = pointOnRing(ringDout, gndTarget.e, gndTarget.t);
    const gAtDin  = pointOnRing(ringDin,  gndTarget.e, gndTarget.t);
    const gHopB   = [(gAtDout[0] + gAtDin[0]) * 0.5, (gAtDout[1] + gAtDin[1]) * 0.5];
    vias.push({ x: gHopB[0], y: gHopB[1], net: 1 });
    segments.push({ x1: gndSrc[0], y1: gndSrc[1], x2: gHopB[0], y2: gHopB[1], layer: 'F.Cu', net: 1, width: 0.5 });
    segments.push({ x1: gHopB[0], y1: gHopB[1], x2: gndTarget.pt[0], y2: gndTarget.pt[1], layer: 'B.Cu', net: 1, width: 0.5 });
  }

  return {
    outline: p, outlinePoly, segments, vias, edgePads, leds, capY, isSplitPentagon,
    dataRings: { ringDin, ringDout, dinFeed: dinFeedInfo, doutFeed: doutFeedInfo, dinPads, doutPads }
  };
}

export function generateKiCadPCB(template, idx, heightMm, meshBounds, gapMm = 1.5, shapeName = 'sculpture') {
  const scale = heightMm / (meshBounds.size[1] || 1);
  const cx = 100.0;
  const cy = 100.0;

  // Scale template vertices to mm (Y-up for router)
  const rawPts = template.pts2d.map(p => [p[0] * scale, p[1] * scale]);
  const insetPts = rawPts.map(p => {
    const len = Math.hypot(p[0], p[1]) || 1;
    const shrink = Math.max(0.35, (len - gapMm * 0.5) / len);
    return [p[0] * shrink, p[1] * shrink];
  });

  const route = computeBoardRouting(insetPts);
  // Convert Y-up board coords (x, y) -> KiCad Y-down coords (cx + x, cy - y)
  const kx = (x) => cx + x;
  const ky = (y) => cy - y;

  let sCounter = (idx + 1) * 1000;
  const nextUid = () => uid(++sCounter);
  const f = (n) => n.toFixed(4);

  const lines = [];
  lines.push(`(kicad_pcb (version 20221018) (generator "pcb_sculpture_studio")`);
  lines.push(`  (general (thickness 1.6))`);
  lines.push(`  (paper "A4")`);
  lines.push(`  (layers`);
  lines.push(`    (0 "F.Cu" signal)`);
  lines.push(`    (31 "B.Cu" signal)`);
  lines.push(`    (34 "B.Paste" user)`);
  lines.push(`    (35 "F.Paste" user)`);
  lines.push(`    (36 "B.SilkS" user "B.Silkscreen")`);
  lines.push(`    (37 "F.SilkS" user "F.Silkscreen")`);
  lines.push(`    (38 "B.Mask" user)`);
  lines.push(`    (39 "F.Mask" user)`);
  lines.push(`    (44 "Edge.Cuts" user)`);
  lines.push(`    (48 "B.Fab" user)`);
  lines.push(`    (49 "F.Fab" user)`);
  lines.push(`  )`);
  lines.push(`  (setup`);
  lines.push(`    (pad_to_mask_clearance 0.05)`);
  lines.push(`    (pcbplotparams (layerselection 0x00010fc_ffffffff) (plot_on_all_layers_selection 0x0000000_00000000) (disableapertmacros false) (usegerberextensions true) (usegerberattributes true) (usegerberadvancedattributes true) (creategerberjobfile true) (outputformat 1) (mirror false))`);
  lines.push(`  )`);
  lines.push(`  (net 0 "")`);
  lines.push(`  (net 1 "GND")`);
  lines.push(`  (net 2 "+5V")`);
  lines.push(`  (net 3 "${route.isSplitPentagon ? 'DIN_A' : 'DIN'}")`);
  lines.push(`  (net 4 "${route.isSplitPentagon ? 'DOUT_A' : 'DOUT'}")`);
  if (route.isSplitPentagon) {
    lines.push(`  (net 5 "D1_D2")`);
    lines.push(`  (net 6 "D2_D3")`);
    lines.push(`  (net 7 "DIN_B")`);
    lines.push(`  (net 8 "DOUT_B")`);
    lines.push(`  (net 9 "D4_D5")`);
  } else {
    for (let i = 0; i < route.leds.length - 1; i++) {
      lines.push(`  (net ${5 + i} "D${i + 1}_D${i + 2}")`);
    }
  }
  lines.push(``);

  // 1. Edge.Cuts closed polygon outline (with self-mating Tongue & Groove joints!)
  const poly = route.outlinePoly;
  for (let e = 0; e < poly.length; e++) {
    const a = poly[e], b = poly[(e + 1) % poly.length];
    lines.push(`  (gr_line (start ${f(kx(a[0]))} ${f(ky(a[1]))}) (end ${f(kx(b[0]))} ${f(ky(b[1]))}) (stroke (width 0.15) (type solid)) (layer "Edge.Cuts") (tstamp "${nextUid()}"))`);
  }

  // Board title silkscreen on back
  const edgesMm = template.edges.map(e => (e * scale).toFixed(1)).join('/');
  lines.push(`  (gr_text "${shapeName.toUpperCase()} PCB#${idx + 1}" (at ${f(cx)} ${f(cy - 5.2)}) (layer "B.SilkS") (tstamp "${nextUid()}") (effects (font (size 1.1 1.1) (thickness 0.18)) (justify mirror)))`);
  lines.push(`  (gr_text "${edgesMm}mm" (at ${f(cx)} ${f(cy + 5.6)}) (layer "B.SilkS") (tstamp "${nextUid()}") (effects (font (size 0.9 0.9) (thickness 0.15)) (justify mirror)))`);

  // 2. WS2812B-5050 Footprints (1 centered for triangles/squares, 5 symmetric daisy-chained for pentagons!)
  route.leds.forEach((led, li) => {
    let netDin, netDout;
    if (route.isSplitPentagon) {
      netDin  = li === 0 ? `3 "DIN_A"` : li === 1 ? `5 "D1_D2"` : li === 2 ? `6 "D2_D3"` : li === 3 ? `7 "DIN_B"` : `9 "D4_D5"`;
      netDout = li === 0 ? `5 "D1_D2"` : li === 1 ? `6 "D2_D3"` : li === 2 ? `4 "DOUT_A"` : li === 3 ? `9 "D4_D5"` : `8 "DOUT_B"`;
    } else {
      netDin  = li === 0 ? `3 "DIN"` : `${4 + li} "D${li}_D${li + 1}"`;
      netDout = li === route.leds.length - 1 ? `4 "DOUT"` : `${5 + li} "D${li + 1}_D${li + 2}"`;
    }
    const ledDeg  = (led.ang * 180) / Math.PI;
    const atAng   = Math.abs(ledDeg) > 1e-4 ? ` ${f(ledDeg)}` : '';
    lines.push(`  (footprint "LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm" (layer "F.Cu") (tstamp "${nextUid()}")`);
    lines.push(`    (at ${f(kx(led.x))} ${f(ky(led.y))}${atAng})`);
    lines.push(`    (fp_text reference "D${li + 1}" (at 0 -3.8) (layer "F.SilkS") (tstamp "${nextUid()}") (effects (font (size 0.9 0.9) (thickness 0.15))))`);
    lines.push(`    (fp_text value "WS2812B" (at 0 3.8) (layer "F.Fab") (tstamp "${nextUid()}") (effects (font (size 0.8 0.8) (thickness 0.12))))`);
    lines.push(`    (fp_line (start -1.4 -2.6) (end 1.4 -2.6) (stroke (width 0.15) (type solid)) (layer "F.SilkS") (tstamp "${nextUid()}"))`);
    lines.push(`    (fp_line (start -1.4 2.6) (end 1.4 2.6) (stroke (width 0.15) (type solid)) (layer "F.SilkS") (tstamp "${nextUid()}"))`);
    lines.push(`    (fp_circle (center -2.85 -2.65) (end -2.60 -2.65) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS") (tstamp "${nextUid()}"))`);
    lines.push(`    (fp_line (start 1.95 2.95) (end 2.65 2.45) (stroke (width 0.18) (type solid)) (layer "F.SilkS") (tstamp "${nextUid()}"))`);
    lines.push(`    (pad "1" smd rect (at -2.45 -1.6${atAng}) (size 1.5 1.1) (layers "F.Cu" "F.Paste" "F.Mask") (net 2 "+5V") (tstamp "${nextUid()}"))`);
    lines.push(`    (pad "2" smd rect (at -2.45 1.6${atAng}) (size 1.5 1.1) (layers "F.Cu" "F.Paste" "F.Mask") (net ${netDout}) (tstamp "${nextUid()}"))`);
    lines.push(`    (pad "3" smd rect (at 2.45 1.6${atAng}) (size 1.5 1.1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "GND") (tstamp "${nextUid()}"))`);
    lines.push(`    (pad "4" smd rect (at 2.45 -1.6${atAng}) (size 1.5 1.1) (layers "F.Cu" "F.Paste" "F.Mask") (net ${netDin}) (tstamp "${nextUid()}"))`);
    lines.push(`    (model "\${KICAD8_3DMODEL_DIR}/LED_SMD.3dshapes/LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm.wrl" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))`);
    lines.push(`  )`);
  });

  // 3. 100nF 0603 Decoupling Capacitor
  lines.push(`  (footprint "Capacitor_SMD:C_0603_1608Metric" (layer "F.Cu") (tstamp "${nextUid()}")`);
  lines.push(`    (at ${f(kx(0))} ${f(ky(route.capY))})`);
  lines.push(`    (fp_text reference "C1" (at 0 1.4) (layer "F.SilkS") (tstamp "${nextUid()}") (effects (font (size 0.7 0.7) (thickness 0.12))))`);
  lines.push(`    (fp_text value "100nF" (at 0 -1.3) (layer "F.Fab") (tstamp "${nextUid()}") (effects (font (size 0.7 0.7) (thickness 0.12))))`);
  lines.push(`    (fp_line (start -0.3 -0.75) (end 0.3 -0.75) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (tstamp "${nextUid()}"))`);
  lines.push(`    (fp_line (start -0.3 0.75) (end 0.3 0.75) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (tstamp "${nextUid()}"))`);
  lines.push(`    (pad "1" smd roundrect (at -0.8 0) (size 0.9 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 2 "+5V") (tstamp "${nextUid()}"))`);
  lines.push(`    (pad "2" smd roundrect (at 0.8 0) (size 0.9 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 1 "GND") (tstamp "${nextUid()}"))`);
  lines.push(`    (model "\${KICAD8_3DMODEL_DIR}/Capacitor_SMD.3dshapes/C_0603_1608Metric.wrl" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))`);
  lines.push(`  )`);

  // 4. Self-mating edge pads (F.Cu + B.Cu) & silkscreen labels
  for (const ep of route.edgePads) {
    const angDeg = (ep.ang * 180) / Math.PI;
    lines.push(`  (footprint "EdgePad:SolderBlob" (layer "F.Cu") (tstamp "${nextUid()}")`);
    lines.push(`    (at ${f(kx(ep.x))} ${f(ky(ep.y))} ${f(angDeg)})`);
    lines.push(`    (pad "1" smd rect (at 0 0 ${f(angDeg)}) (size ${f(ep.w)} ${f(ep.h)}) (layers "F.Cu" "F.Mask") (net ${ep.net} "${ep.name}") (tstamp "${nextUid()}"))`);
    lines.push(`    (pad "1" smd rect (at 0 0 ${f(angDeg)}) (size ${f(ep.w)} ${f(ep.h)}) (layers "B.Cu" "B.Mask") (net ${ep.net} "${ep.name}") (tstamp "${nextUid()}"))`);
    lines.push(`  )`);
    const silkLbl = (route.isSplitPentagon && (ep.label === 'I' || ep.label === 'O'))
      ? `${ep.label}${ep.edge < 3 ? 'A' : 'B'}`
      : ep.label;
    lines.push(`  (gr_text "${silkLbl}" (at ${f(kx(ep.lx))} ${f(ky(ep.ly))}) (layer "F.SilkS") (tstamp "${nextUid()}") (effects (font (size 0.75 0.75) (thickness 0.14))))`);
  }

  // 5. All routed 2-layer copper segments
  for (const seg of route.segments) {
    lines.push(`  (segment (start ${f(kx(seg.x1))} ${f(ky(seg.y1))}) (end ${f(kx(seg.x2))} ${f(ky(seg.y2))}) (width ${seg.width}) (layer "${seg.layer}") (net ${seg.net}) (tstamp "${nextUid()}"))`);
  }

  // 6. All through-vias
  for (const v of route.vias) {
    lines.push(`  (via (at ${f(kx(v.x))} ${f(ky(v.y))}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net ${v.net}) (tstamp "${nextUid()}"))`);
  }

  lines.push(`)`);
  return lines.join('\n') + '\n';
}
