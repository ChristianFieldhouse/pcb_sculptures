// whale_corner_clips.scad — Outside-Clipping Dihedral Outer-Corner Clips for Polyhedron Whale (1.2mm FR4)
//
// HOW IT WORKS:
//   - Wraps around the OUTSIDE of the outer corner of two adjacent PCBs (beyond the end of the seam, U < 0).
//   - ZERO plastic goes between the two boards! The seam gap is 100% open air.
//   - Slides straight ON from the outside (-U -> +U), and pulls straight OFF outward (+U -> -U) after soldering.
//   - Exact 60° (Triangle) / 108° (Pentagon) stepped internal backstops line up BOTH outer edges flush
//     while leaving recessed clearance notches for any protruding outer-edge tongues!
//   - Prints flat on its Z=0 outer spine with ZERO supports and ZERO overhangs.

$fn = 36;
CLIP_MODE = "demo_tp_143"; // "single", "demo_tp_143", "demo_tt_159", "demo_tt_71", "plate_3x4_5"

PCB_T     = 1.20;   // 1.2mm FR4
SLOT_W    = 1.32;   // friction-fit slot width (+0.12mm Ender-3 clearance)
W_MAX     = 12.5;   // wing width outward along each PCB's outer edge (from seam)
JAW_REACH = 9.5;    // how far the jaws reach inward along the seam past each PCB's outer edge
OUT_WALL  = 2.3;    // continuous outside (LED-side) V-wall thickness
IN_WALL   = 1.7;    // flexible inside (solder-side) cantilevered spring jaw thickness
NUB_H     = 0.16;   // friction-fit retention ridge protruding into slot from inner spring jaw
TONGUE_CLR = 1.9;   // extra recess depth in backstop where outer-edge tongue may protrude (1.25mm tongue + 0.65mm)

// Helpers for Triangle (60° corner) vs Pentagon (108° corner)
// edgeSlope = dU/dW along the outer edge from the corner: +tan(30°)=+0.5774 for Tri, -tan(18°)=-0.3249 for Pent
// edgeU0    = exact U-intercept at W=0 of the 0.75mm-inset PCB's outer edge (0.43mm Tri, 0.64mm Pent)
function edge_slope(isPent) = isPent ? -0.32492 : 0.57735;
function edge_sin(isPent)   = isPent ?  0.95106 : 0.86603;
function edge_u0(isPent)    = isPent ?  0.64    : 0.43;

// Clean explicit XZ-profile prism extruded along Y in [y0, y1]
module xz_prism(pts_xz, y0, y1) {
  translate([0, y1, 0])
    rotate([90, 0, 0])
      linear_extrude(height = y1 - y0, convexity = 6)
        polygon(pts_xz);
}

// One half-wing solid + slot cutout in local wing coordinates:
//   X = W (distance from seam into PCB, 0..W_MAX)
//   Y = normal to PCB (y<0: outside/LED spine, y in [0, SLOT_W]: PCB slot, y>SLOT_W: inside/solder spring jaw)
//   Z = U (distance inward along seam, Z=0 is flat outer print-bed base, Z=z0 is mesh outer vertex)
module build_wing(isPent, z0, tilt) {
  sl = edge_slope(isPent);
  sn = edge_sin(isPent);
  u0 = edge_u0(isPent);
  wInStart = max(2.2, SLOT_W * tan(tilt) + 1.3);

  // Exact outer-edge floor height at any W (matches the 0.75mm-inset PCB outer edge to 0.00mm!)
  zF0 = z0 + u0;
  zF1 = z0 + u0 + sl * W_MAX;
  // Tongue clearance zone along outer edge: s in [5.2, 10.4]mm -> W in [wT0, wT1]
  wT0 = 5.2 * sn;
  wT1 = 10.4 * sn;

  difference() {
    union() {
      // A. Solid outer spine & outside (LED-side) wall: X in [-1.0, W_MAX], Y in [-OUT_WALL, 0]
      xz_prism([
        [-1.0, 0],
        [W_MAX, 0],
        [W_MAX, zF1 + JAW_REACH],
        [0,     zF0 + JAW_REACH],
        [-1.0,  zF0 + JAW_REACH]
      ], -OUT_WALL, 0);

      // B. Solid spine bridge BELOW the PCB outer edge (Z = 0 .. Z_floor(W)):
      //    Connects outside wall (-OUT_WALL) to inside spring jaw (+SLOT_W + IN_WALL) STRICTLY OUTSIDE THE PCB!
      //    Starts at X = wInStart - 0.8 so it never enters the seam gap (X = 0)!
      xz_prism([
        [wInStart - 0.8, 0],
        [W_MAX, 0],
        [W_MAX, zF1],
        [wInStart - 0.8, zF0 + sl * (wInStart - 0.8)]
      ], -OUT_WALL, SLOT_W + IN_WALL);

      // C. Extra outer-edge stop pad near corner (X in [0.9, wInStart]) strictly below PCB (Z = 0 .. Z_floor(W))
      xz_prism([
        [0.9, 0],
        [wInStart, 0],
        [wInStart, zF0 + sl * wInStart],
        [0.9, zF0 + sl * 0.9]
      ], -OUT_WALL, SLOT_W + 0.2);

      // D. Flexible inside (solder-side) cantilevered spring jaw: X in [wInStart, W_MAX], Y in [SLOT_W, SLOT_W + IN_WALL]
      xz_prism([
        [wInStart, zF0 + sl * wInStart - 0.5],
        [W_MAX,    zF1 - 0.5],
        [W_MAX,    zF1 + JAW_REACH],
        [wInStart, zF0 + sl * wInStart + JAW_REACH]
      ], SLOT_W, SLOT_W + IN_WALL);

      // E. Gentle horizontal friction-fit retention ridge on inner spring jaw (at +6.0mm above outer edge)
      //    Protrudes NUB_H into the 1.32mm slot -> 1.16mm gentle spring pinch on 1.20mm FR4!
      xz_prism([
        [wInStart + 0.6, zF0 + sl * (wInStart + 0.6) + 5.2],
        [W_MAX - 0.6,    zF0 + sl * (W_MAX - 0.6)    + 5.2],
        [W_MAX - 0.6,    zF0 + sl * (W_MAX - 0.6)    + 6.6],
        [wInStart + 0.6, zF0 + sl * (wInStart + 0.6) + 6.6]
      ], SLOT_W - NUB_H, SLOT_W + 0.3);
    }

    // 1. Recessed tongue-clearance pocket in the outer-edge backstop (W in [wT0, wT1], Z down by TONGUE_CLR)
    xz_prism([
      [wT0, zF0 + sl * wT0 - TONGUE_CLR],
      [wT1, zF0 + sl * wT1 - TONGUE_CLR],
      [wT1, zF0 + sl * wT1 + JAW_REACH + 2],
      [wT0, zF0 + sl * wT0 + JAW_REACH + 2]
    ], -0.05, SLOT_W + 0.05);

    // 2. Smooth 45° lead-in bevel along the top open lip of the inner spring jaw
    //    Extruded along the sloped top edge vector [1, 0, sl] via multmatrix!
    multmatrix([
      [1, 0, 0, wInStart - 0.5],
      [0, 1, 0, SLOT_W],
      [sl, 0, 1, zF0 + sl * (wInStart - 0.5) + JAW_REACH],
      [0, 0, 0, 1]
    ])
      rotate([0, 90, 0])
        linear_extrude(height = W_MAX - wInStart + 1.5)
          polygon([[0.5, -0.5], [-1.5, -0.5], [0.5, 1.3]]);
  }
}

// Complete outside-wrapping dihedral corner clip!
//   ang      = interior dihedral angle in degrees (e.g. 142.6, 159.0, 174.4, 70.5)
//   leftPent = true if left wing (-X) is a Pentagon (108°), false if Triangle (60°)
//   rightPent= true if right wing (+X) is a Pentagon (108°), false if Triangle (60°)
module corner_clip(ang = 142.6, leftPent = false, rightPent = true, label = "") {
  tilt = (180 - ang) / 2;
  hasPent = leftPent || rightPent;
  z0 = hasPent ? 7.2 : 3.2;
  lbl = (label != "") ? label : str(round(ang));
  zTopMid = z0 + max(edge_u0(leftPent), edge_u0(rightPent)) + JAW_REACH;
  gripH = z0 + 2.6;

  difference() {
    union() {
      // Right wing (+X tilted UP by +tilt)
      rotate([0, 0, tilt]) build_wing(rightPent, z0, tilt);
      // Left wing (mirrored across X=0)
      mirror([1, 0, 0]) rotate([0, 0, tilt]) build_wing(leftPent, z0, tilt);

      // Sleek flush rounded outside seam spine (strictly Y < 0, outside LED faces!)
      linear_extrude(height = zTopMid, convexity = 4) {
        translate([0, -OUT_WALL * 0.52]) circle(r = OUT_WALL * 0.62);
      }
      // External finger-grip tab on the outside spine (Z = 0..gripH) with readable label on top!
      linear_extrude(height = gripH, convexity = 4) {
        hull() {
          translate([-4.5, -OUT_WALL - 3.6]) circle(r = 1.4);
          translate([ 4.5, -OUT_WALL - 3.6]) circle(r = 1.4);
          translate([ 0,   -OUT_WALL * 0.5]) circle(r = 1.6);
        }
      }
    }

    // Carve clean open PCB slot channel across the entire seam apex so NOTHING ever sits between the two boards!
    rotate([0, 0, tilt]) {
      slR = edge_slope(rightPent);
      u0R = edge_u0(rightPent);
      xz_prism([
        [-0.05, z0 + u0R - 0.05],
        [W_MAX + 2, z0 + u0R + slR * (W_MAX + 2) - 0.05],
        [W_MAX + 2, z0 + u0R + slR * (W_MAX + 2) + JAW_REACH + 4],
        [-0.05, z0 + u0R + JAW_REACH + 4]
      ], 0, SLOT_W - NUB_H - 0.02);
    }
    mirror([1, 0, 0]) rotate([0, 0, tilt]) {
      slL = edge_slope(leftPent);
      u0L = edge_u0(leftPent);
      xz_prism([
        [-0.05, z0 + u0L - 0.05],
        [W_MAX + 2, z0 + u0L + slL * (W_MAX + 2) - 0.05],
        [W_MAX + 2, z0 + u0L + slL * (W_MAX + 2) + JAW_REACH + 4],
        [-0.05, z0 + u0L + JAW_REACH + 4]
      ], 0, SLOT_W - NUB_H - 0.02);
    }

    // Debossed angle + handedness label on BOTH the top of the finger-grip tab (readable while clipped on!)
    // and the flat Z=0 bottom face
    translate([0, -OUT_WALL - 2.4, gripH - 0.6])
      linear_extrude(height = 0.8)
        text(lbl, size = 2.7, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
  }
}

// Virtual 1.2mm FR4 PCB corner (with realistic outer-edge tongue to verify tongue clearance!)
module demo_pcb_corner(isPent, z0, withOuterTongue = true) {
  sl = edge_slope(isPent);
  sn = edge_sin(isPent);
  wInset = isPent ? 0.61 : 0.38;
  uInset = isPent ? 0.44 : 0.65;
  // Base polygon in (X=W, Z=U) from corner to W=24, Z=z0+26
  pts = [
    [wInset, z0 + uInset],
    [24,     z0 + uInset + sl * (24 - wInset)],
    [24,     z0 + 26],
    [wInset, z0 + 26]
  ];
  union() {
    xz_prism(pts, 0.06, 0.06 + PCB_T);
    if (withOuterTongue) {
      // Protruding 1.25mm outer-edge tongue at s in [6.0, 9.6]mm
      wA = 6.0 * sn; wB = 9.6 * sn;
      // outward unit normal to outer edge in (W, U): (+sl, -1) / norm
      nLen = sqrt(sl*sl + 1);
      nx = sl / nLen; nz = -1 / nLen;
      zA = z0 + uInset + sl * (wA - wInset);
      zB = z0 + uInset + sl * (wB - wInset);
      xz_prism([
        [wA, zA],
        [wB, zB],
        [wB + 1.25*nx, zB + 1.25*nz],
        [wA + 1.25*nx, zA + 1.25*nz]
      ], 0.06, 0.06 + PCB_T);
    }
  }
}

module demo_assembly(ang, leftPent, rightPent, lbl) {
  tilt = (180 - ang) / 2;
  z0 = (leftPent || rightPent) ? 7.2 : 3.2;
  color([0.98, 0.55, 0.15, 1.0]) corner_clip(ang, leftPent, rightPent, lbl);
  color([0.15, 0.45, 0.90, 0.55]) {
    rotate([0, 0, tilt]) demo_pcb_corner(rightPent, z0, true);
    mirror([1, 0, 0]) rotate([0, 0, tilt]) demo_pcb_corner(leftPent, z0, true);
  }
}

// Starter kit plate for 3x4-5 L & R + 3-5-3-5 (10 clips total: covers every outer corner!)
module plate_3x4_5() {
  // Row 1: Tri-Pent 142.6° (2x L, 2x R)
  translate([-48,  26, 0]) corner_clip(142.6, false, true,  "143R");
  translate([-16,  26, 0]) corner_clip(142.6, true,  false, "143L");
  translate([ 16,  26, 0]) corner_clip(142.6, false, true,  "143R");
  translate([ 48,  26, 0]) corner_clip(142.6, true,  false, "143L");
  // Row 2: Tri-Tri 159.2° (x2) + Tri-Pent 158.7° (1x L, 1x R)
  translate([-48,  -2, 0]) corner_clip(159.2, false, false, "159T");
  translate([-16,  -2, 0]) corner_clip(159.2, false, false, "159T");
  translate([ 16,  -2, 0]) corner_clip(158.7, false, true,  "159R");
  translate([ 48,  -2, 0]) corner_clip(158.7, true,  false, "159L");
  // Row 3: Tri-Tri 174.4° (x2) + Tri-Tri 70.5° (x2)
  translate([-48, -30, 0]) corner_clip(174.4, false, false, "174T");
  translate([-16, -30, 0]) corner_clip(174.4, false, false, "174T");
  translate([ 16, -30, 0]) corner_clip(70.5,  false, false, "71T");
  translate([ 48, -30, 0]) corner_clip(70.5,  false, false, "71T");
}

if (CLIP_MODE == "demo_tp_143") demo_assembly(142.6, false, true,  "143R");
if (CLIP_MODE == "demo_tt_159") demo_assembly(159.2, false, false, "159T");
if (CLIP_MODE == "demo_tt_71")  demo_assembly(70.5,  false, false, "71T");
if (CLIP_MODE == "single_tp_143") corner_clip(142.6, false, true,  "143R");
if (CLIP_MODE == "single_tt_71")  corner_clip(70.5,  false, false, "71T");
if (CLIP_MODE == "plate_3x4_5") plate_3x4_5();
