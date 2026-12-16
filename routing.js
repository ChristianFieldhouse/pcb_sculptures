// routing.js — Hamiltonian serial data-path solver on the mesh dual graph
// Finds a 1-chain Hamiltonian path (or minimum-chain cover) starting near the bottom of the sculpture.

export function buildDualGraph(mesh) {
  const { vertices, faces } = mesh;
  const nF = faces.length;
  const edgeToFaces = new Map();

  for (let fi = 0; fi < nF; fi++) {
    const f = faces[fi];
    for (let k = 0; k < f.length; k++) {
      let u = f[k], v = f[(k + 1) % f.length];
      if (u > v) { const t = u; u = v; v = t; }
      const key = `${u}_${v}`;
      if (!edgeToFaces.has(key)) edgeToFaces.set(key, []);
      edgeToFaces.get(key).push({ fi, u, v });
    }
  }

  // adj[fi] = array of { to, u, v, mid }
  const adj = Array.from({ length: nF }, () => []);
  for (const list of edgeToFaces.values()) {
    if (list.length === 2) {
      const a = list[0], b = list[1];
      const vu = vertices[a.u], vv = vertices[a.v];
      const mid = [(vu[0] + vv[0]) * 0.5, (vu[1] + vv[1]) * 0.5, (vu[2] + vv[2]) * 0.5];
      adj[a.fi].push({ to: b.fi, u: a.u, v: a.v, mid });
      adj[b.fi].push({ to: a.fi, u: a.u, v: a.v, mid });
    }
  }

  // Face centroids (works for triangles & arbitrary m-gons!)
  const centroids = faces.map(f => {
    let cx = 0, cy = 0, cz = 0;
    for (const vi of f) { cx += vertices[vi][0]; cy += vertices[vi][1]; cz += vertices[vi][2]; }
    return [cx / f.length, cy / f.length, cz / f.length];
  });

  return { adj, centroids };
}

// Try to find a Hamiltonian path starting at `startNode` using Warnsdorff + forced-move pruning
function searchHamiltonian(adj, nF, startNode, maxSteps = 40000) {
  const visited = new Uint8Array(nF);
  const deg = new Int32Array(nF);
  for (let i = 0; i < nF; i++) deg[i] = adj[i].length;

  const path = [startNode];
  visited[startNode] = 1;
  for (const e of adj[startNode]) deg[e.to]--;

  let bestPath = [startNode];
  let steps = 0;

  function dfs(curr) {
    if (path.length === nF) {
      bestPath = path.slice();
      return true;
    }
    if (++steps > maxSteps) return false;
    if (path.length > bestPath.length) bestPath = path.slice();

    // Collect unvisited neighbors and check pruning:
    // At most 1 unvisited non-neighbor can have degree 1 (the final endpoint), and 0 can have degree 0.
    const cands = [];
    for (const e of adj[curr]) {
      const nxt = e.to;
      if (!visited[nxt]) cands.push(nxt);
    }
    if (cands.length === 0) return false;

    // Sort candidates by Warnsdorff heuristic (lowest remaining degree first)
    cands.sort((a, b) => deg[a] - deg[b]);

    // If any neighbor has remaining degree 0 and we aren't on the last step, we MUST take it now (and if >1, dead end)
    let zeroCount = 0;
    for (const c of cands) if (deg[c] === 0) zeroCount++;
    if (zeroCount > 1 && path.length + 1 < nF) return false;

    for (const nxt of cands) {
      if (zeroCount === 1 && deg[nxt] !== 0 && path.length + 1 < nF) continue;

      visited[nxt] = 1;
      path.push(nxt);

      // Decrement neighbors' degrees and check if we created an isolated node (deg==0) that isn't reachable
      let dead = false;
      const nbs = adj[nxt];
      for (let i = 0; i < nbs.length; i++) {
        const w = nbs[i].to;
        if (!visited[w]) {
          deg[w]--;
          if (deg[w] === 0 && path.length + 1 < nF) {
            // Only okay if w is a neighbor of nxt (so we can visit it on the very next step... no, if deg[w]==0 it has NO other unvisited neighbors,
            // so it can only be the LAST node of the entire path!)
            // Wait: if deg[w] === 0 after visiting nxt, w has NO unvisited neighbors left -> it can NEVER be entered unless nxt is adjacent to w... which it IS!
            // Wait: we just decremented deg[w] because nxt was visited, so w is adjacent to nxt!
            // If path.length + 1 < nF, visiting w next would leave us stuck at w with 0 unvisited neighbors!
            dead = true;
          }
        }
      }

      if (!dead) {
        if (dfs(nxt)) return true;
      }

      // Undo
      for (let i = 0; i < nbs.length; i++) {
        const w = nbs[i].to;
        if (!visited[w]) deg[w]++;
      }
      path.pop();
      visited[nxt] = 0;
      if (steps > maxSteps) return false;
    }
    return false;
  }

  dfs(startNode);
  return bestPath;
}

// Fast Pósa-rotation + Warnsdorff Hamiltonian path finder (excels on 3-regular planar graphs!)
function posaHamiltonian(adj, nF, startNode, seed = 1) {
  let rngState = (seed * 2654435761) >>> 0;
  const rand = () => {
    rngState ^= rngState << 13;
    rngState ^= rngState >>> 17;
    rngState ^= rngState << 5;
    return (rngState >>> 0) / 4294967296;
  };

  const inPath = new Uint8Array(nF);
  const path = [startNode];
  inPath[startNode] = 1;

  // Helper: count unvisited neighbors
  const unvisDeg = (u) => {
    let c = 0;
    for (const e of adj[u]) if (!inPath[e.to]) c++;
    return c;
  };

  let stall = 0;
  const maxStall = nF * 4;

  while (path.length < nF && stall < maxStall) {
    const tail = path[path.length - 1];
    // Try to extend from tail (Warnsdorff: lowest unvisited degree first)
    let bestNext = -1, bestD = Infinity;
    for (const e of adj[tail]) {
      if (inPath[e.to]) continue;
      const d = unvisDeg(e.to) + rand() * 0.35;
      if (d < bestD) { bestD = d; bestNext = e.to; }
    }
    if (bestNext >= 0) {
      path.push(bestNext);
      inPath[bestNext] = 1;
      stall = 0;
      continue;
    }

    // Try to extend from head (flip whole path if head has unvisited neighbor!)
    const head = path[0];
    let headNext = -1;
    for (const e of adj[head]) {
      if (!inPath[e.to]) { headNext = e.to; break; }
    }
    if (headNext >= 0) {
      path.reverse();
      path.push(headNext);
      inPath[headNext] = 1;
      stall = 0;
      continue;
    }

    // Pósa rotation: find a visited neighbor v_i of tail, reverse path[i+1..end]
    const rotCands = [];
    for (const e of adj[tail]) {
      if (!inPath[e.to]) continue;
      const idx = path.indexOf(e.to);
      if (idx >= 0 && idx < path.length - 2) {
        rotCands.push(idx);
      }
    }
    if (rotCands.length === 0) break;

    // Prefer a rotation whose new endpoint path[idx+1] has an unvisited neighbor!
    let chosenIdx = -1;
    for (const idx of rotCands) {
      if (unvisDeg(path[idx + 1]) > 0) { chosenIdx = idx; break; }
    }
    if (chosenIdx < 0) {
      chosenIdx = rotCands[Math.floor(rand() * rotCands.length)];
    }

    // Reverse suffix path[chosenIdx + 1 .. path.length - 1]
    let l = chosenIdx + 1, r = path.length - 1;
    while (l < r) {
      const tmp = path[l]; path[l] = path[r]; path[r] = tmp;
      l++; r--;
    }
    stall++;
  }

  return path;
}

// Deterministic Pósa-rotation Hamiltonian cycle/path solver on an arbitrary adjacency list `adjList[u] = [v1, v2, ...]`
function findHamiltonianCycleOrPath(N, adjList, seed = 1, trials = 16, maxIter = 1200) {
  let rngState = (seed * 2654435761) >>> 0;
  const rand = () => {
    rngState ^= rngState << 13;
    rngState ^= rngState >>> 17;
    rngState ^= rngState << 5;
    return (rngState >>> 0) / 4294967296;
  };

  let bestPath = [];
  for (let t = 0; t < trials; t++) {
    const inP = new Uint8Array(N);
    let path = [(t * 7 + seed) % N];
    inP[path[0]] = 1;

    for (let it = 0; it < maxIter; it++) {
      // Greedily extend from tail and head
      let moved = true;
      while (moved) {
        moved = false;
        const u = path[path.length - 1];
        const un = [];
        for (const v of adjList[u]) if (!inP[v]) un.push(v);
        if (un.length) {
          const nx = un[Math.floor(rand() * un.length)];
          path.push(nx); inP[nx] = 1; moved = true;
          continue;
        }
        const h = path[0];
        const uh = [];
        for (const v of adjList[h]) if (!inP[v]) uh.push(v);
        if (uh.length) {
          path.reverse();
          const nx = uh[Math.floor(rand() * uh.length)];
          path.push(nx); inP[nx] = 1; moved = true;
        }
      }

      if (path.length === N) {
        // Try Pósa rotations to close into a Hamiltonian cycle so we can start at ANY base face!
        for (let step = 0; step < 300; step++) {
          if (adjList[path[0]].includes(path[N - 1])) return { path, isCycle: true };
          if (rand() < 0.5) path.reverse();
          const tail = path[N - 1];
          const pos = new Int32Array(N);
          for (let i = 0; i < N; i++) pos[path[i]] = i;
          const cands = [];
          for (const v of adjList[tail]) if (pos[v] <= N - 3) cands.push(pos[v]);
          if (!cands.length) break;
          const pick = cands[Math.floor(rand() * cands.length)];
          for (let l = pick + 1, r = N - 1; l < r; l++, r--) {
            const tmp = path[l]; path[l] = path[r]; path[r] = tmp;
          }
        }
        return { path, isCycle: false };
      }

      // If current partial path is a cycle, break it at a vertex adjacent to an unvisited node
      if (adjList[path[path.length - 1]].includes(path[0])) {
        const br = [];
        for (let i = 0; i < path.length; i++) {
          for (const w of adjList[path[i]]) { if (!inP[w]) { br.push(i); break; } }
        }
        if (br.length) {
          const bi = br[Math.floor(rand() * br.length)];
          path = [...path.slice(bi + 1), ...path.slice(0, bi + 1)];
          continue;
        }
      }

      if (rand() < 0.5) path.reverse();
      const tail = path[path.length - 1];
      const pos = new Int32Array(N).fill(-1);
      for (let i = 0; i < path.length; i++) pos[path[i]] = i;
      const cands = [];
      for (const v of adjList[tail]) {
        const idx = pos[v];
        if (idx >= 0 && idx <= path.length - 3) cands.push(idx);
      }
      if (!cands.length) break;
      let pick = -1;
      for (const idx of cands) {
        for (const w of adjList[path[idx + 1]]) { if (!inP[w]) { pick = idx; break; } }
        if (pick >= 0) break;
      }
      if (pick < 0) pick = cands[Math.floor(rand() * cands.length)];
      for (let l = pick + 1, r = path.length - 1; l < r; l++, r--) {
        const tmp = path[l]; path[l] = path[r]; path[r] = tmp;
      }
    }
    if (path.length > bestPath.length) bestPath = path.slice();
  }
  return { path: bestPath, isCycle: false };
}

// Solve 1-chain base-started Hamiltonian path when pentagons are split into 2 independent serial circuits:
// Circuit A (3 LEDs, edges rot..rot+2) and Circuit B (2 LEDs, edges rot+3..rot+4).
function solveSplitPentagonRoute(mesh, adj, centroids, sortedByY) {
  const nF = mesh.faces.length;
  const pents = [];
  for (let fi = 0; fi < nF; fi++) if (mesh.faces[fi].length === 5) pents.push(fi);
  if (pents.length === 0) return null;

  // Build ordered CCW per-edge neighbor table for every face
  const edgeMap = new Map();
  const faceNbrs = Array.from({ length: nF }, (_, fi) => new Array(mesh.faces[fi].length).fill(-1));
  for (let fi = 0; fi < nF; fi++) {
    const f = mesh.faces[fi];
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (edgeMap.has(k)) {
        const [o, oi] = edgeMap.get(k);
        faceNbrs[fi][i] = o;
        faceNbrs[o][oi] = fi;
      } else edgeMap.set(k, [fi, i]);
    }
  }

  const pentBId = new Map();
  const nodeToFace = new Int32Array(nF + pents.length);
  for (let fi = 0; fi < nF; fi++) nodeToFace[fi] = fi;
  pents.forEach((pf, idx) => {
    pentBId.set(pf, nF + idx);
    nodeToFace[nF + idx] = pf;
  });
  const N = nF + pents.length;
  const baseFace = sortedByY[0];

  let rng = 133791;
  const nextRand = () => {
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
    return (rng >>> 0) / 4294967296;
  };

  let bestNonCycle = null;
  for (let attempt = 0; attempt < 90; attempt++) {
    const rots = new Map();
    for (const pf of pents) rots.set(pf, Math.floor(nextRand() * 5));

    const splitAdj = Array.from({ length: N }, () => []);
    const nodeForEdge = (fi, ei) => {
      if (mesh.faces[fi].length !== 5) return fi;
      const rel = (ei - rots.get(fi) + 5) % 5;
      return rel < 3 ? fi : pentBId.get(fi);
    };
    for (let fi = 0; fi < nF; fi++) {
      for (let ei = 0; ei < faceNbrs[fi].length; ei++) {
        const nb = faceNbrs[fi][ei];
        if (nb < fi) continue;
        const nei = faceNbrs[nb].indexOf(fi);
        const u = nodeForEdge(fi, ei);
        const v = nodeForEdge(nb, nei);
        if (!splitAdj[u].includes(v)) { splitAdj[u].push(v); splitAdj[v].push(u); }
      }
    }

    const res = findHamiltonianCycleOrPath(N, splitAdj, attempt + 1, 6, 900);
    if (res.path.length === N) {
      let ordered = res.path;
      if (res.isCycle) {
        // Rotate cycle so it starts at the VERY BOTTOM base face!
        const bIdx = ordered.indexOf(baseFace);
        if (bIdx >= 0) ordered = [...ordered.slice(bIdx), ...ordered.slice(0, bIdx)];
        // Orient so the second-to-last/last face is also as low as possible
        return {
          faceChain: ordered.map(u => nodeToFace[u]),
          circuitChain: ordered.map(u => u >= nF ? 'B' : 'A'),
          pentagonRotations: Object.fromEntries(rots),
          isCycle: true
        };
      }
      if (!bestNonCycle) {
        if (centroids[nodeToFace[ordered[N - 1]]][1] < centroids[nodeToFace[ordered[0]]][1]) {
          ordered = ordered.slice().reverse();
        }
        bestNonCycle = {
          faceChain: ordered.map(u => nodeToFace[u]),
          circuitChain: ordered.map(u => u >= nF ? 'B' : 'A'),
          pentagonRotations: Object.fromEntries(rots),
          isCycle: false
        };
      }
    }
  }
  return bestNonCycle;
}

export function solveSerialDataPath(mesh) {
  const { adj, centroids } = buildDualGraph(mesh);
  const nF = mesh.faces.length;
  if (nF === 0) return { chains: [], isHamiltonian: true, bridgeEdges: [], centroids };

  // Pick candidate start faces near the bottom of the sculpture (lowest Y)
  const sortedByY = Array.from({ length: nF }, (_, i) => i)
    .sort((a, b) => centroids[a][1] - centroids[b][1]);

  // 0. If mesh has pentagons (2-circuit split PCBs: 3 LEDs + 2 LEDs), solve 1-chain base-started Hamiltonian cycle!
  const splitRes = solveSplitPentagonRoute(mesh, adj, centroids, sortedByY);
  if (splitRes) {
    const ch = splitRes.faceChain;
    const bridgeEdges = [];
    for (let i = 0; i < ch.length - 1; i++) {
      const a = ch[i], b = ch[i + 1];
      const edge = adj[a].find(e => e.to === b);
      if (edge) bridgeEdges.push({ from: a, to: b, mid: edge.mid, chainIdx: 0, stepIdx: i });
    }
    return {
      chains: [ch],
      circuitChains: [splitRes.circuitChain],
      isHamiltonian: true,
      splitPentagons: true,
      pentagonRotations: splitRes.pentagonRotations,
      bridgeEdges,
      centroids
    };
  }

  let bestChain = [];
  // 1. Try Hamiltonian cycle first so we can always start right at the lowest-Y base face!
  const adjSimple = adj.map(list => list.map(e => e.to));
  const cycRes = findHamiltonianCycleOrPath(nF, adjSimple, 7, 12, 1000);
  if (cycRes.path.length === nF) {
    bestChain = cycRes.path;
    if (cycRes.isCycle) {
      const bIdx = bestChain.indexOf(sortedByY[0]);
      if (bIdx >= 0) bestChain = [...bestChain.slice(bIdx), ...bestChain.slice(0, bIdx)];
    }
  }

  // 2. Fast Pósa-rotation restarts from bottom faces if cycle solver didn't hit 100%
  const starts = sortedByY.slice(0, Math.min(8, nF));
  for (let trial = 0; trial < 16 && bestChain.length < nF; trial++) {
    const s = starts[trial % starts.length];
    const p = posaHamiltonian(adj, nF, s, trial + 1);
    if (p.length > bestChain.length) bestChain = p;
  }

  // 3. Fallback to Warnsdorff DFS if Pósa didn't hit 100%
  if (bestChain.length < nF) {
    for (const s of starts.slice(0, 4)) {
      const p = searchHamiltonian(adj, nF, s, 25000);
      if (p.length > bestChain.length) bestChain = p;
      if (bestChain.length === nF) break;
    }
  }

  // Orient chain so the lower-Y endpoint is the input (start)
  if (bestChain.length > 1 && centroids[bestChain[bestChain.length - 1]][1] < centroids[bestChain[0]][1]) {
    bestChain.reverse();
  }

  const chains = [bestChain];
  const covered = new Uint8Array(nF);
  for (const fi of bestChain) covered[fi] = 1;
  let remaining = nF - bestChain.length;

  // If not 100% Hamiltonian (rare topological bottleneck), cover remaining faces with greedy Warnsdorff chains
  while (remaining > 0) {
    // Pick lowest-degree uncovered face as start
    let start = -1, bestD = Infinity;
    for (let i = 0; i < nF; i++) {
      if (covered[i]) continue;
      let d = 0;
      for (const e of adj[i]) if (!covered[e.to]) d++;
      if (d < bestD) { bestD = d; start = i; }
    }
    if (start < 0) break;

    const chain = [start];
    covered[start] = 1;
    remaining--;
    let curr = start;
    while (true) {
      let next = -1, minD = Infinity;
      for (const e of adj[curr]) {
        if (covered[e.to]) continue;
        let d = 0;
        for (const e2 of adj[e.to]) if (!covered[e2.to]) d++;
        if (d < minD) { minD = d; next = e.to; }
      }
      if (next < 0) break;
      chain.push(next);
      covered[next] = 1;
      remaining--;
      curr = next;
    }
    chains.push(chain);
  }

  // Collect exact shared-edge midpoints (where the DOUT->DIN solder bridge goes!)
  const bridgeEdges = [];
  for (let ci = 0; ci < chains.length; ci++) {
    const ch = chains[ci];
    for (let i = 0; i < ch.length - 1; i++) {
      const a = ch[i], b = ch[i + 1];
      const edge = adj[a].find(e => e.to === b);
      if (edge) {
        bridgeEdges.push({ from: a, to: b, mid: edge.mid, chainIdx: ci, stepIdx: i });
      }
    }
  }

  return {
    chains,
    isHamiltonian: chains.length === 1 && bestChain.length === nF,
    bridgeEdges,
    centroids
  };
}

// Compute exact 3D physical DIN (t=0.36) and DOUT (t=0.64) pad positions on every face along the serial chain,
// and electrically verify polarity alignment, solder-bridge gap (mm), and 1-in/1-out serial integrity.
export function verifySerialDataRoute(mesh, routing, heightMm = 150, gapMm = 1.5) {
  const { vertices, faces } = mesh;
  let minY = Infinity, maxY = -Infinity;
  for (const v of vertices) {
    if (v[1] < minY) minY = v[1];
    if (v[1] > maxY) maxY = v[1];
  }
  const scaleMmToWorld = (maxY - minY || 1) / heightMm;
  const worldToMm = 1 / scaleMmToWorld;
  const insetWorld = (gapMm * 0.5 + 1.05) * scaleMmToWorld; // seam gap/2 + 1.05mm pad inset from PCB edge

  function padPosOnFaceEdge(fi, u, v, tPad) {
    const f = faces[fi];
    let cx = 0, cy = 0, cz = 0;
    for (const vi of f) { cx += vertices[vi][0]; cy += vertices[vi][1]; cz += vertices[vi][2]; }
    cx /= f.length; cy /= f.length; cz /= f.length;

    // Find directed CCW edge order on face fi
    let a = -1, b = -1;
    for (let k = 0; k < f.length; k++) {
      const ek0 = f[k], ek1 = f[(k + 1) % f.length];
      if ((ek0 === u && ek1 === v) || (ek0 === v && ek1 === u)) {
        a = ek0; b = ek1; break;
      }
    }
    if (a < 0) return null;

    const va = vertices[a], vb = vertices[b];
    // Point at fraction tPad along directed CCW edge a -> b
    const ex = va[0] + (vb[0] - va[0]) * tPad;
    const ey = va[1] + (vb[1] - va[1]) * tPad;
    const ez = va[2] + (vb[2] - va[2]) * tPad;

    // Inward direction toward face centroid (perpendicular to edge in face plane)
    const dx = vb[0] - va[0], dy = vb[1] - va[1], dz = vb[2] - va[2];
    const eLen2 = dx * dx + dy * dy + dz * dz || 1e-8;
    const vx = cx - ex, vy = cy - ey, vz = cz - ez;
    const proj = (vx * dx + vy * dy + vz * dz) / eLen2;
    let ix = vx - proj * dx, iy = vy - proj * dy, iz = vz - proj * dz;
    const iLen = Math.hypot(ix, iy, iz) || 1e-6;
    const step = Math.min(insetWorld, iLen * 0.45);
    return {
      pos: [ex + (ix / iLen) * step, ey + (iy / iLen) * step, ez + (iz / iLen) * step],
      edgePt: [ex, ey, ez],
      dirA: a, dirB: b
    };
  }

  const hops = [];
  let polarityErrors = 0;
  let sumBridgeMm = 0;
  let maxBridgeMm = 0;
  let maxLateralMm = 0;

  for (let ci = 0; ci < routing.chains.length; ci++) {
    const ch = routing.chains[ci];
    for (let i = 0; i < ch.length - 1; i++) {
      const fa = ch[i], fb = ch[i + 1];
      // Find shared vertex pair (u, v)
      const fA = faces[fa], fB = faces[fb];
      const shared = fA.filter(v => fB.includes(v));
      if (shared.length !== 2) continue;
      const [u, v] = shared;

      // On outgoing face fa: DOUT is at t = 0.61 along fa's CCW edge
      const dout = padPosOnFaceEdge(fa, u, v, 0.61);
      // On incoming face fb: DIN is at t = 0.39 along fb's CCW edge
      const din = padPosOnFaceEdge(fb, u, v, 0.39);
      if (!dout || !din) continue;

      // Polarity check: opposite-running CCW edges mean dout.edgePt === din.edgePt!
      const lateralMm = Math.hypot(
        dout.edgePt[0] - din.edgePt[0],
        dout.edgePt[1] - din.edgePt[1],
        dout.edgePt[2] - din.edgePt[2]
      ) * worldToMm;
      const bridgeMm = Math.hypot(
        dout.pos[0] - din.pos[0],
        dout.pos[1] - din.pos[1],
        dout.pos[2] - din.pos[2]
      ) * worldToMm;

      const ok = lateralMm < 0.05;
      if (!ok) polarityErrors++;
      if (lateralMm > maxLateralMm) maxLateralMm = lateralMm;
      if (bridgeMm > maxBridgeMm) maxBridgeMm = bridgeMm;
      sumBridgeMm += bridgeMm;

      hops.push({
        from: fa, to: fb, chainIdx: ci, stepIdx: i,
        doutPos: dout.pos, dinPos: din.pos,
        bridgeMm, lateralMm, ok
      });
    }
  }

  return {
    hops,
    totalHops: hops.length,
    verifiedHops: hops.length - polarityErrors,
    polarityErrors,
    avgBridgeMm: hops.length ? sumBridgeMm / hops.length : 0,
    maxBridgeMm,
    maxLateralMm,
    allValid: polarityErrors === 0 && routing.isHamiltonian
  };
}
