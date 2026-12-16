// whale_jig_clips.scad — Removable Friction-Fit Outer-Edge Alignment Clips for whale_jigs_v2
// Slides horizontally onto the 24mm-wide rounded outer tips of the v2 jig arms (sits flat on desk z=0).
// Registers the straight center section (y in [-8, +8]mm) of each PCB's outer edge — 100% clear of
// tongues/grooves and LEDs — and pops straight off whenever an outer edge is already soldered.

$fn = 48;
CLIP_NAME = "tri_arm_clip"; // "tri_arm_clip", "pent_arm_clip_3x4_5", "pent_arm_clip_3_5", "plate_set"

// Exact outer tip dimensions of whale_jigs_v2 arms (both Tri & Pent pads are 24.0mm wide)
ARM_W = 24.0;
FIT_CLR = 0.18;       // sliding clearance per side (tensioned by friction ribs)
WALL = 2.8;           // outer sleeve wall thickness
GRIP_LEN = 12.0;      // how far the U-collar slides onto the arm tip

// Friction-fit U-collar opening toward -X (arm outer face rests at x = 0, arm extends into -X)
module arm_u_collar(hCollar=14.0, cornerR=4.5) {
  halfIn = ARM_W / 2 + FIT_CLR;
  halfOut = halfIn + WALL;
  difference() {
    // Outer rounded U-body from x = -GRIP_LEN to x = WALL
    linear_extrude(height = hCollar, convexity = 6) {
      hull() {
        translate([-GRIP_LEN, -halfOut]) square([GRIP_LEN, halfOut * 2]);
        translate([WALL - cornerR, -(halfOut - cornerR)]) circle(r = cornerR);
        translate([WALL - cornerR,  (halfOut - cornerR)]) circle(r = cornerR);
      }
    }
    // Inner cutout matching the rounded arm tip (x <= 0) + flared 45° mouth lead-in at x = -GRIP_LEN
    translate([0, 0, -0.5])
      linear_extrude(height = hCollar + 1.0, convexity = 6) {
        hull() {
          translate([-GRIP_LEN - 2, -halfIn]) square([GRIP_LEN + 2 - cornerR, halfIn * 2]);
          translate([-cornerR, -(halfIn - cornerR)]) circle(r = cornerR);
          translate([-cornerR,  (halfIn - cornerR)]) circle(r = cornerR);
        }
        // Smooth 45° entry flare at mouth
        polygon([
          [-GRIP_LEN + 1.4, -halfIn],
          [-GRIP_LEN - 1.0, -(halfIn + 2.4)],
          [-GRIP_LEN - 1.0,  (halfIn + 2.4)],
          [-GRIP_LEN + 1.4,  halfIn]
        ]);
      }
  }
  // Tactile vertical friction-fit ribs embedded in inner cheeks (~0.25mm proud -> snug slide fit on 24.0mm arm)
  for (s = [-1, 1]) {
    translate([-GRIP_LEN * 0.52, s * (halfIn + 0.12), 0])
      cylinder(r = 0.42, h = hCollar, $fn = 16);
  }
}

// Clean 45° lead-in chamfer on the inner (-X) top edge of a fence at (x=fenceX, z=fenceH)
module inner_top_chamfer(fenceX, fenceH, fenceW, ch=1.5) {
  translate([fenceX - 0.05, -fenceW/2 - 1, fenceH - ch])
    linear_extrude(height = ch + 0.2)
      square([0.01, 0.01]); // no-op guard
  translate([fenceX, -fenceW/2 - 1, fenceH])
    rotate([-90, 0, 0])
      linear_extrude(height = fenceW + 2)
        polygon([[-0.5, -0.5], [ch + 0.2, -0.5], [-0.5, ch + 0.2]]);
}

// 1. Universal Triangle Arm Clip (fits ALL Triangle arms on 3x4-5 L, 3x4-5 R, and 3-5-3-5!)
// Triangle far edge overhangs the arm tip by 1.22mm horizontally; fence sits at x = +1.35mm.
module tri_arm_clip() {
  fenceX = 1.35;      // PCB outer edge registration face
  fenceW = 16.0;      // straight center section (clears tongue/groove at +-15.3mm)
  fenceT = 3.2;       // sturdy fence thickness
  fenceH = 24.0;      // spans z = 15..24mm (covers all Tri arm heights on 3x4-5 L/R & 3-5-3-5)
  collarH = 10.5;     // stays >=2.4mm below the lowest sloped Triangle PCB (z=12.9mm at -12mm)

  union() {
    arm_u_collar(hCollar = collarH, cornerR = 4.5);
    difference() {
      union() {
        translate([0, -fenceW/2, 0])
          cube([fenceX + fenceT, fenceW, collarH]);
        translate([fenceX, -fenceW/2, 0])
          cube([fenceT, fenceW, fenceH]);
      }
      // Clean 45° inner lead-in bevel at top of registration face
      translate([fenceX, -fenceW/2 - 1, fenceH])
        rotate([-90, 0, 0])
          linear_extrude(height = fenceW + 2)
            polygon([[-0.5, -0.5], [1.6, -0.5], [-0.5, 1.6]]);
    }
  }
}

// 2. Pentagon Arm Clip (slides onto 24mm Pentagon arm tip, reaches out to far edge at x_bis = 70.72mm)
// Clears far LED (x_bis = 58.3mm) completely with a low 8.5mm-tall outrigger bridge!
module pent_arm_clip(reachX = 17.65, edgeZ = 35.6, cornerR = 5.5) {
  fenceW = 16.0;
  fenceT = 3.6;
  collarH = 16.0;
  bridgeH = 8.5;      // low outrigger bridge (clears far LED by >20mm!)
  fenceH = edgeZ + 4.8;

  union() {
    arm_u_collar(hCollar = collarH, cornerR = cornerR);
    // Low stiff outrigger beam along the desk (z = 0..bridgeH)
    translate([0, -fenceW/2, 0])
      cube([reachX + fenceT, fenceW, bridgeH]);
    // Vertical registration tower at the far edge (x = reachX .. reachX + fenceT)
    difference() {
      union() {
        translate([reachX, -fenceW/2, 0])
          cube([fenceT, fenceW, fenceH]);
        // 45° self-supporting under-edge shelf right under the Pentagon's far edge (z = edgeZ - 0.15)
        hull() {
          translate([reachX - 2.6, -fenceW/2, edgeZ - 2.6])
            cube([2.7, fenceW, 2.5]);
          translate([reachX - 0.1, -fenceW/2, edgeZ - 6.5])
            cube([0.2, fenceW, 6.4]);
        }
      }
      // Clean 45° inner lead-in bevel at top of registration face
      translate([reachX, -fenceW/2 - 1, fenceH])
        rotate([-90, 0, 0])
          linear_extrude(height = fenceW + 2)
            polygon([[-0.5, -0.5], [1.6, -0.5], [-0.5, 1.6]]);
    }
  }
}

// Build-plate set for 1 full 3x4-5 jig (4x Triangle clips + 1x Pentagon clip)
module plate_set_3x4_5() {
  for (i = [0:3]) {
    translate([-48 + i * 32, 24, 0]) tri_arm_clip();
  }
  translate([0, -24, 0]) pent_arm_clip(reachX = 17.65, edgeZ = 35.6, cornerR = 5.5);
}

if (CLIP_NAME == "tri_arm_clip") {
  tri_arm_clip();
}
if (CLIP_NAME == "pent_arm_clip_3x4_5") {
  pent_arm_clip(reachX = 17.65, edgeZ = 35.6, cornerR = 5.5);
}
if (CLIP_NAME == "pent_arm_clip_3_5") {
  pent_arm_clip(reachX = 16.48, edgeZ = 43.7, cornerR = 5.5);
}
if (CLIP_NAME == "plate_set") {
  plate_set_3x4_5();
}
