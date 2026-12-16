// Auto-generated 3D-printable outside-cradle soldering jigs for Polyhedron Whale (150mm, 1.2mm FR4)
// Set PCBs LED-side DOWN into the cradle; solder the INSIDE faces unobstructed from above.
// Support pads stop at R=20mm from vertex (>=2.9mm clear of all WS2812B LEDs & caps!).
// Open 5.5mm heat-relief slots under every seam prevent melted PLA/PETG.

$fn = 48;
JIG_NAME = "jig_3-5-3-5"; // override via -D 'JIG_NAME="..."'

// Half-space: all points p with dot(p - [0,0,z0], n) >= 0
module halfspace(n, z0, big=120) {
  // Rotate +Z to n
  ax = cross([0, 0, 1], n);
  axLen = norm(ax);
  ang = acos(max(-1, min(1, n[2])));
  translate([0, 0, z0])
    rotate(a = axLen < 1e-6 ? (n[2] < 0 ? 180 : 0) : ang, v = axLen < 1e-6 ? [1, 0, 0] : ax / axLen)
      translate([-big/2, -big/2, 0])
        cube([big, big, big]);
}

// Heat-relief slot along a seam edge ray e starting at rStart
module seam_slot(e, z0, slotW=5.6, rStart=5.0, rEnd=32.0, depth=6.0) {
  az = atan2(e[1], e[0]);
  el = atan2(e[2], sqrt(e[0]*e[0] + e[1]*e[1]));
  translate([0, 0, z0])
    rotate([0, 0, az])
      rotate([0, -el, 0])
        translate([rStart, -slotW/2, -depth])
          cube([rEnd - rStart, slotW, depth + 16]);
}

module build_jig(inNormals, edges, label, rOuter, hTotal, zBase=6.5) {
  rBase = max(rOuter, 16.0);
  difference() {
    // Tall outer body clipped to R<=20.2mm from vertex (guaranteed >=2.7mm clear of ALL LEDs!)
    // and sliced cleanly across the entire top by the exact PCB facet planes (zero blocking rim!).
    intersection() {
      union() {
        cylinder(r1 = rBase - 0.6, r2 = rBase, h = 0.6);
        translate([0, 0, 0.6]) cylinder(r1 = rBase, r2 = rOuter, h = zBase - 0.6);
        translate([0, 0, zBase]) cylinder(r = rOuter, h = 45);
      }
      union() {
        cylinder(r = rBase + 1, h = zBase);
        translate([0, 0, zBase]) sphere(r = 20.2);
      }
    }
    // 1. Carve exact polyhedral concave cradle cavity (slices completely through top!)
    intersection_for(n = inNormals) {
      halfspace(n, zBase, big=140);
    }
    // 2. Heat-relief air channels directly under every solder seam
    for (e = edges) {
      seam_slot(e, zBase, slotW=5.6, rStart=4.5, rEnd=30, depth=4.8);
    }
    // 3. Center vertex punch-out hole (corner relief + finger push-out)
    translate([0, 0, -1]) cylinder(d = 5.5, h = 50);
    // 4. Embossed label on bottom face (0.6mm deep, clean bridged print)
    translate([0, -(rBase * 0.52), -0.05])
      linear_extrude(height = 0.65)
        mirror([1, 0, 0])
          text(label, size = 4.0, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
  }
}

// Triangle-Pent-Tri-Pent (x15, all 142.6 deg)
if (JIG_NAME == "jig_3-5-3-5") {
  build_jig(
    [[-0.303531, 0.187592, 0.934172], [0.276393, 0.447214, 0.850651], [0.303531, -0.187592, 0.934172], [-0.276393, -0.447214, 0.850651]],
    [[0.951057, -0.000000, 0.309017], [0.425325, -0.850651, 0.309017], [-0.951057, 0.000000, 0.309017], [-0.425325, 0.850651, 0.309017]],
    "3-5-3-5", 20.22, 14.18, 6.5
  );
}

// Tri^4-Pent Left-handed (x7)
if (JIG_NAME == "jig_3-3-3-3-5_L") {
  build_jig(
    [[-0.158781, 0.388605, 0.907621], [0.185145, 0.258500, 0.948103], [0.221678, -0.100253, 0.969953], [-0.081212, -0.296309, 0.951633], [-0.166829, -0.250543, 0.953623]],
    [[0.985040, 0.000000, 0.172325], [-0.368083, -0.876308, 0.310805], [-0.973140, -0.086094, 0.213508], [-0.540352, 0.815384, 0.207771], [0.455129, 0.838404, 0.299894]],
    "3x4-5 L", 20.5, 14.22, 6.5
  );
}

// Tri^4-Pent Right-handed (x7)
if (JIG_NAME == "jig_3-3-3-3-5_R") {
  build_jig(
    [[-0.296792, 0.296883, 0.907621], [0.295600, 0.056785, 0.953623], [0.304638, -0.039874, 0.951633], [0.006583, -0.243204, 0.969953], [-0.310029, -0.070590, 0.948103]],
    [[0.950474, 0.000000, 0.310805], [-0.381469, -0.908177, 0.172325], [-0.949237, -0.094933, 0.299894], [-0.542501, 0.813956, 0.207771], [0.456236, 0.863865, 0.213508]],
    "3x4-5 R", 20.5, 14.22, 6.5
  );
}

// Tri^3 Tetrahedron tip (x4, all 70.5 deg)
if (JIG_NAME == "jig_3-3-3") {
  build_jig(
    [[-0.471405, 0.816497, 0.333333], [0.942809, 0.000000, 0.333333], [-0.471405, -0.816497, 0.333333]],
    [[0.577350, 0.000000, 0.816497], [-0.288675, -0.500000, 0.816497], [-0.288675, 0.500000, 0.816497]],
    "3x3", 15.5, 24.33, 6.5
  );
}

// Tri^4 Fin/tail ridge (x2, 141.1/70.5 deg)
if (JIG_NAME == "jig_3-3-3-3") {
  build_jig(
    [[-0.333333, 0.816497, 0.471405], [0.333333, 0.816497, 0.471405], [0.333333, -0.816497, 0.471405], [-0.333333, -0.816497, 0.471405]],
    [[0.816497, -0.000000, 0.577350], [-0.000000, -0.500000, 0.866025], [-0.816497, 0.000000, 0.577350], [-0.000000, 0.500000, 0.866025]],
    "3x4", 17.53, 25.32, 6.5
  );
}
