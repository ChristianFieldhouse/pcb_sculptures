// whale_jigs_v2.scad — Stable Extended-Cradle Soldering Jigs for Polyhedron Whale (150mm, 1.2mm FR4)
// Key improvements over v1:
//   1. Extended starfish support arms reach PAST each PCB's Center of Mass:
//        - Triangle (PCB#1): CoM @ 26.8mm -> arm supports to 38.5mm (+11.7mm margin!)
//        - Pentagon (PCB#2): CoM @ 39.4mm -> arm supports to 51.5mm (+12.1mm margin!)
//   2. Full-depth base feet directly under every arm prevent the jig itself from tipping
//      even when holding a single PCB before mating its neighbors.
//   3. Recessed 4.2mm component relief pockets clear ALL WS2812B LEDs & C1 caps
//      across every possible PCB rotation — zero contact with lenses or solder joints.
//   4. Open-air seam channels (6.5mm wide) along every edge keep plastic clear of heat.
//   5. Zero protruding outer rim: cleanly sliced by exact polyhedral facet planes so
//      already-soldered neighboring PCBs never collide.
//   6. 100% support-free 3D printing (vertical arms + 45° self-supporting pocket roofs).

$fn = 48;
JIG_NAME = "jig_3-5-3-5"; // override via -D 'JIG_NAME="..."'
SHOW_PREVIEW_PCBS = false; // set true to visualize PCBs, LEDs & CoM markers sitting in cradle

// Vector helpers
function vdot(a, b) = a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
function vcross(a, b) = [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
function vnorm(a) = a / norm(a);

// Half-space: all points p with dot(p - [0,0,z0], n) >= 0
module halfspace(n, z0, big=180) {
  ax = cross([0, 0, 1], n);
  axLen = norm(ax);
  ang = acos(max(-1, min(1, n[2])));
  translate([0, 0, z0])
    rotate(a = axLen < 1e-6 ? (n[2] < 0 ? 180 : 0) : ang, v = axLen < 1e-6 ? [1, 0, 0] : ax / axLen)
      translate([-big/2, -big/2, 0])
        cube([big, big, big]);
}

// Local frame on a facet: +X along bisector, +Y transverse, +Z along inward normal (into bowl)
module facet_frame(bis, trans, n, z0) {
  multmatrix([
    [bis[0], trans[0], n[0], 0],
    [bis[1], trans[1], n[1], 0],
    [bis[2], trans[2], n[2], z0],
    [0,      0,        0,    1]
  ]) children();
}

// Heat-relief slot along a seam edge ray e
module seam_slot(e, z0, slotW=6.5, rStart=4.5, rEnd=58.0, depth=7.0) {
  az = atan2(e[1], e[0]);
  el = atan2(e[2], sqrt(e[0]*e[0] + e[1]*e[1]));
  translate([0, 0, z0])
    rotate([0, 0, az])
      rotate([0, -el, 0])
        translate([rStart, -slotW/2, -depth])
          cube([rEnd - rStart, slotW, depth + 35]);
}

// Recessed pocket in facet_frame with 45° self-supporting roof at +X (prints support-free even on steep 70° walls!)
module component_pocket(x0, x1, halfW, depth=4.2) {
  hull() {
    translate([x0, -halfW, -depth]) cube([x1 - x0, halfW * 2, depth + 2.5]);
    // 45° roof ramp at +X end so steep facets need zero supports
    translate([x1, -halfW, 0]) cube([depth, halfW * 2, 2.5]);
  }
}

// Vertical 2D footprint of one support arm (extruded from z=0 upward, then sliced by facet planes)
module arm_footprint_2d(bis, isPent, rHub=15.0) {
  az = atan2(bis[1], bis[0]);
  hScale = sqrt(bis[0]*bis[0] + bis[1]*bis[1]); // horizontal projection per mm along bisector
  rotate([0, 0, az]) {
    if (isPent) {
      // Pentagon: narrow 12mm neck between front LEDs (x=15..31), wide 24mm landing pad past CoM (x=32..51.5)
      rNeck0 = max(rHub - 2, 12.0 * hScale);
      rNeck1 = 30.5 * hScale;
      rPad0  = 33.5 * hScale;
      rPad1  = 51.5 * hScale;
      hull() {
        circle(r = 7.0);
        translate([rNeck1, 0]) circle(r = 5.8);
      }
      hull() {
        translate([rNeck1, 0]) circle(r = 5.8);
        translate([rPad0, -6.5]) circle(r = 5.5);
        translate([rPad0,  6.5]) circle(r = 5.5);
        translate([rPad1 - 5.5, -6.5]) circle(r = 5.5);
        translate([rPad1 - 5.5,  6.5]) circle(r = 5.5);
      }
    } else {
      // Triangle: solid hub + wide landing pad reaching 38.5mm (CoM @ 26.8mm, +11.7mm past CoM)
      rMid = 20.0 * hScale;
      rEnd = 38.5 * hScale;
      // On very steep facets (e.g. 3x3 where hScale=0.333 -> rEnd=12.8mm), ensure sturdy outer wall
      if (rEnd < rHub + 3) {
        hull() {
          circle(r = rHub);
          translate([rEnd + 4.5, 0]) circle(r = 8.5);
        }
      } else {
        hull() {
          circle(r = 7.5);
          translate([rMid, -5.5]) circle(r = 5.0);
          translate([rMid,  5.5]) circle(r = 5.0);
          translate([rEnd - 4.5, -7.5]) circle(r = 4.5);
          translate([rEnd - 4.5,  7.5]) circle(r = 4.5);
        }
      }
    }
  }
}

// Compute the two incident edges for facet normal n
function facet_edges(n, edges) = [for (e = edges) if (abs(vdot(n, e)) < 0.01) e];

module build_jig_v2(inNormals, edges, label, zBase=6.5, rHub=16.0, maxZ=65.0) {
  // Precompute facet bisectors, transverse vectors, and polygon type (pentagon vs triangle)
  nFacets = len(inNormals);

  difference() {
    union() {
      // Central hub with 0.6mm bottom chamfer (elephant-foot relief)
      cylinder(r1 = rHub - 0.6, r2 = rHub, h = 0.6);
      translate([0, 0, 0.6]) cylinder(r = rHub, h = maxZ - 0.6);

      // Extended starfish support arms rising straight from z=0 (zero overhangs!)
      for (i = [0 : nFacets - 1]) {
        n = inNormals[i];
        fe = facet_edges(n, edges);
        angDeg = acos(max(-1, min(1, vdot(fe[0], fe[1]))));
        isPent = angDeg > 80;
        bis = vnorm(fe[0] + fe[1]);
        linear_extrude(height = maxZ, convexity = 10)
          arm_footprint_2d(bis, isPent, rHub);
      }
    }

    // 1. Carve exact polyhedral concave cradle cavity (slices completely through top — zero blocking rim!)
    intersection_for(n = inNormals) {
      halfspace(n, zBase, big=200);
    }

    // 2. Carve recessed component relief pockets on every facet (clears ALL LEDs & C1 caps in ALL rotations)
    for (i = [0 : nFacets - 1]) {
      n = inNormals[i];
      fe = facet_edges(n, edges);
      angDeg = acos(max(-1, min(1, vdot(fe[0], fe[1]))));
      isPent = angDeg > 80;
      bis = vnorm(fe[0] + fe[1]);
      trans = vnorm(vcross(n, bis));
      facet_frame(bis, trans, n, zBase) {
        if (isPent) {
          // C1 cap at (39.4, 0)
          component_pocket(36.0, 42.8, 3.6, depth=3.6);
          // Front LEDs at (24.1, +-11.1)
          translate([0, -11.1, 0]) component_pocket(19.0, 29.2, 5.1, depth=4.2);
          translate([0,  11.1, 0]) component_pocket(19.0, 29.2, 5.1, depth=4.2);
          // Rear LEDs at (45.3, +-18.0)
          translate([0, -18.0, 0]) component_pocket(40.2, 50.4, 5.1, depth=4.2);
          translate([0,  18.0, 0]) component_pocket(40.2, 50.4, 5.1, depth=4.2);
          // Far LED at (58.3, 0)
          component_pocket(53.2, 63.4, 5.1, depth=4.2);
        } else {
          // Triangle: central LED at (26.8, 0) + all 3 possible C1 cap spots (24.7, +-3.6) & (31.0, 0)
          component_pocket(19.8, 33.8, 6.2, depth=4.2);
        }
      }
    }

    // 3. Heat-relief air channels directly under every solder seam
    for (e = edges) {
      seam_slot(e, zBase, slotW=6.5, rStart=4.5, rEnd=58.0, depth=7.0);
    }

    // 4. Center vertex punch-out hole (corner relief + finger push-out)
    translate([0, 0, -1]) cylinder(d = 5.5, h = 70);

    // 5. Embossed label on bottom face (0.6mm deep)
    translate([0, -(rHub * 0.55), -0.05])
      linear_extrude(height = 0.65)
        mirror([1, 0, 0])
          text(str(label, " v2"), size = 3.6, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
  }

  // Optional visual check: translucent virtual PCBs + red CoM spheres + cyan LEDs
  if (SHOW_PREVIEW_PCBS) {
    for (i = [0 : nFacets - 1]) {
      n = inNormals[i];
      fe = facet_edges(n, edges);
      angDeg = acos(max(-1, min(1, vdot(fe[0], fe[1]))));
      isPent = angDeg > 80;
      bis = vnorm(fe[0] + fe[1]);
      trans = vnorm(vcross(n, bis));
      facet_frame(bis, trans, n, zBase) {
        if (isPent) {
          // Pentagon PCB outline (1.2mm thick, sitting on z=0..1.2)
          color([0.15, 0.38, 0.85, 0.35])
            linear_extrude(height = 1.2)
              polygon([[0.8, 0], [27.2, -37.5], [71.3, -23.2], [71.3, 23.2], [27.2, 37.5]]);
          // CoM marker (bright red sphere at x=39.4)
          color([1, 0.15, 0.15, 0.95]) translate([39.4, 0, 1.8]) sphere(r = 2.4);
          // 5 LEDs (hanging DOWN into z=-1.6..0)
          color([0.1, 0.9, 1.0, 0.9]) {
            for (lp = [[24.1,-11.1], [24.1,11.1], [45.3,-18.0], [45.3,18.0], [58.3,0]])
              translate([lp[0]-2.5, lp[1]-2.5, -1.6]) cube([5, 5, 1.6]);
          }
          // C1 cap
          color([0.9, 0.6, 0.2, 0.9]) translate([39.4-0.8, -0.45, -0.8]) cube([1.6, 0.9, 0.8]);
        } else {
          // Triangle PCB outline (1.2mm thick)
          color([0.15, 0.65, 0.55, 0.35])
            linear_extrude(height = 1.2)
              polygon([[0.8, 0], [40.1, -23.2], [40.1, 23.2]]);
          // CoM marker (bright red sphere at x=26.8)
          color([1, 0.15, 0.15, 0.95]) translate([26.8, 0, 1.8]) sphere(r = 2.4);
          // Center LED (hanging DOWN into z=-1.6..0)
          color([0.1, 0.9, 1.0, 0.9]) translate([26.8-2.5, -2.5, -1.6]) cube([5, 5, 1.6]);
        }
      }
    }
  }
}

// 1. Triangle-Pent-Tri-Pent (x15, all 142.6 deg)
if (JIG_NAME == "jig_3-5-3-5") {
  build_jig_v2(
    [[-0.303531, 0.187592, 0.934172], [0.276393, 0.447214, 0.850651], [0.303531, -0.187592, 0.934172], [-0.276393, -0.447214, 0.850651]],
    [[0.951057, -0.000000, 0.309017], [0.425325, -0.850651, 0.309017], [-0.951057, 0.000000, 0.309017], [-0.425325, 0.850651, 0.309017]],
    "3-5-3-5", 6.5, 16.0
  );
}

// 2. Tri^4-Pent Left-handed (x7)
if (JIG_NAME == "jig_3-3-3-3-5_L") {
  build_jig_v2(
    [[-0.158781, 0.388605, 0.907621], [0.185145, 0.258500, 0.948103], [0.221678, -0.100253, 0.969953], [-0.081212, -0.296309, 0.951633], [-0.166829, -0.250543, 0.953623]],
    [[0.985040, 0.000000, 0.172325], [-0.368083, -0.876308, 0.310805], [-0.973140, -0.086094, 0.213508], [-0.540352, 0.815384, 0.207771], [0.455129, 0.838404, 0.299894]],
    "3x4-5 L", 6.5, 16.0
  );
}

// 3. Tri^4-Pent Right-handed (x7)
if (JIG_NAME == "jig_3-3-3-3-5_R") {
  build_jig_v2(
    [[-0.296792, 0.296883, 0.907621], [0.295600, 0.056785, 0.953623], [0.304638, -0.039874, 0.951633], [0.006583, -0.243204, 0.969953], [-0.310029, -0.070590, 0.948103]],
    [[0.950474, 0.000000, 0.310805], [-0.381469, -0.908177, 0.172325], [-0.949237, -0.094933, 0.299894], [-0.542501, 0.813956, 0.207771], [0.456236, 0.863865, 0.213508]],
    "3x4-5 R", 6.5, 16.0
  );
}

// 4. Tri^3 Tetrahedron tip (x4, all 70.5 deg)
if (JIG_NAME == "jig_3-3-3") {
  build_jig_v2(
    [[-0.471405, 0.816497, 0.333333], [0.942809, 0.000000, 0.333333], [-0.471405, -0.816497, 0.333333]],
    [[0.577350, 0.000000, 0.816497], [-0.288675, -0.500000, 0.816497], [-0.288675, 0.500000, 0.816497]],
    "3x3", 6.5, 18.0, 42.5
  );
}

// 5. Tri^4 Fin/tail ridge (x2, 141.1/70.5 deg)
if (JIG_NAME == "jig_3-3-3-3") {
  build_jig_v2(
    [[-0.333333, 0.816497, 0.471405], [0.333333, 0.816497, 0.471405], [0.333333, -0.816497, 0.471405], [-0.333333, -0.816497, 0.471405]],
    [[0.816497, -0.000000, 0.577350], [-0.000000, -0.500000, 0.866025], [-0.816497, 0.000000, 0.577350], [-0.000000, 0.500000, 0.866025]],
    "3x4", 6.5, 17.5, 39.0
  );
}
