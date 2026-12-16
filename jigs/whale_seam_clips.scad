// whale_seam_clips.scad — Standalone Friction-Fit Dihedral Seam Clips for Polyhedron Whale (1.2mm FR4)
// Slides onto the outer corner of any pair of adjacent PCBs (t = 0.86..1.00, clear of solder pads & LEDs)
// to hold their outer edges flush at the exact dihedral angle before soldering.
//
// Just 4 angles cover 100% of all 5 jigs (101 of 115 seams on the whale):
//   - 142.6° ("143"): ALL 4 seams on 3-5-3-5, 1 seam on 3x4-5 L/R, 2 seams on 3x4 (51 seams total)
//   - 159.0° ("159"): 3 of 5 seams on 3x4-5 L/R (158.7° / 159.2° / 159.2°, 25 seams total)
//   - 174.4° ("174"): 1 seam on 3x4-5 L/R (9 seams total)
//   -  70.5° ( "71"): ALL 3 seams on 3x3, 2 seams on 3x4 (16 seams total)

$fn = 36;
CLIP_MODE = "plate_kit"; // "single", "plate_kit", "demo_fit"
SINGLE_ANGLE = 142.6;

PCB_T      = 1.20;   // 1.2mm FR4 thickness
SLOT_W     = 1.32;   // base slot width (+0.12mm clearance for easy Ender-3 fit)
SLOT_DEPTH = 9.0;    // engagement depth along each PCB from the seam line
SEAM_HALF  = 0.50;   // half-gap per PCB at apex (1.0mm solid web matching 0.75-0.98mm seam gap)
JAW_OUT    = 2.2;    // outer (LED-side) spine wall thickness
JAW_IN     = 1.6;    // inner (solder-side) flexible cantilevered finger thickness
CLIP_H     = 7.5;    // length along the seam (fits cleanly on the 6mm pad-free outer corner!)
NUB_PROUD  = 0.16;   // friction-fit retention bump on inner jaw (1.32 - 0.16 = 1.16mm gentle spring grip)

// 2D profile of one wing extending along +X from x = x0 to x = x0 + SLOT_DEPTH
// PCB sits at y in [0, SLOT_W]: y < 0 is outer (LED) side spine, y > SLOT_W is inner (solder) side spring jaw
module wing_outer_2d(x0) {
  x1 = x0 + SLOT_DEPTH;
  union() {
    // Outer spine with rounded tip
    hull() {
      translate([0, -JAW_OUT]) square([x0 + 0.5, JAW_OUT]);
      translate([x1 - JAW_OUT/2, -JAW_OUT/2]) circle(r = JAW_OUT/2);
    }
    // Inner flexible cantilevered jaw
    hull() {
      translate([x0 + 0.2, SLOT_W]) square([1.2, JAW_IN]);
      translate([x1 - JAW_IN/2, SLOT_W + JAW_IN/2]) circle(r = JAW_IN/2);
    }
    // Apex bridge connecting outer spine to inner jaw
    translate([0, -JAW_OUT]) square([x0 + 1.0, JAW_OUT + SLOT_W + JAW_IN]);
  }
}

// Gentle friction-fit bump protruding NUB_PROUD into the slot from the inner flexible jaw
module wing_nub_2d(x0) {
  translate([x0 + SLOT_DEPTH * 0.60, SLOT_W + 0.14])
    circle(r = 0.14 + NUB_PROUD, $fn = 16);
}

// 2D slot cutout for one wing (with chamfered entry mouth at x = x1)
module wing_slot_cut_2d(x0) {
  x1 = x0 + SLOT_DEPTH;
  union() {
    translate([x0, 0]) square([SLOT_DEPTH + 2, SLOT_W]);
    // 45° flared entry mouth so PCBs slide in effortlessly
    polygon([
      [x1 - 1.2, 0],
      [x1 + 1.0, -1.1],
      [x1 + 1.0, SLOT_W + 1.1],
      [x1 - 1.2, SLOT_W]
    ]);
  }
}

// Complete standalone dihedral clip for interior angle `ang` (degrees, 180 = flat)
// Oriented with outer (LED) apex toward -Y and interior (solder) side toward +Y
module dihedral_clip(ang = 142.6, label = "") {
  tilt = (180 - ang) / 2; // angle each wing tilts UP from horizontal toward +Y
  // Guarantee >=0.90mm solid web connecting inner V-jaw to outer spine at every angle (including 70.5°!)
  x0 = max(SEAM_HALF, (0.45 + SLOT_W * sin(tilt)) / cos(tilt));
  lbl = (label != "") ? label : str(round(ang));

  difference() {
    linear_extrude(height = CLIP_H, convexity = 8) {
      difference() {
        union() {
          // Right wing (+X tilted up by +tilt)
          rotate([0, 0, tilt]) wing_outer_2d(x0);
          // Left wing (mirrored across Y axis)
          mirror([1, 0, 0]) rotate([0, 0, tilt]) wing_outer_2d(x0);
          // Smooth rounded outer corner knuckle at (0, -JAW_OUT)
          translate([0, -JAW_OUT * 0.65]) circle(r = JAW_OUT * 1.15);
          // Small flat tab on the outer (-Y) spine for finger grip & angle label
          hull() {
            translate([-3.8, -JAW_OUT - 3.6]) circle(r = 1.6);
            translate([ 3.8, -JAW_OUT - 3.6]) circle(r = 1.6);
            translate([ 0,   -JAW_OUT * 0.5]) circle(r = 2.0);
          }
        }
        // Carve the two clean PCB slots (leaving solid >=0.90mm apex web connecting inner & outer jaws!)
        rotate([0, 0, tilt]) wing_slot_cut_2d(x0);
        mirror([1, 0, 0]) rotate([0, 0, tilt]) wing_slot_cut_2d(x0);
      }
      // Add friction-fit retention bumps after slot cutout so they protrude gently into the 1.32mm slots
      rotate([0, 0, tilt]) wing_nub_2d(x0);
      mirror([1, 0, 0]) rotate([0, 0, tilt]) wing_nub_2d(x0);
    }

    // Embossed angle label on top face of the finger grip tab (0.6mm deep)
    translate([0, -JAW_OUT - 2.6, CLIP_H - 0.6])
      linear_extrude(height = 0.8)
        text(lbl, size = 3.2, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
  }
}

// Demo preview: clip slid onto two translucent 1.2mm FR4 PCBs
module demo_fit(ang = 142.6) {
  tilt = (180 - ang) / 2;
  x0 = max(SEAM_HALF, (0.45 + SLOT_W * sin(tilt)) / cos(tilt));
  color([0.98, 0.55, 0.15, 1.0]) dihedral_clip(ang);
  // Two 1.2mm FR4 PCB corners sitting in the slots
  color([0.15, 0.45, 0.90, 0.55]) {
    rotate([0, 0, tilt])
      translate([x0 + 0.05, 0.06, -12]) cube([22, PCB_T, 24]);
    mirror([1, 0, 0]) rotate([0, 0, tilt])
      translate([x0 + 0.05, 0.06, -12]) cube([22, PCB_T, 24]);
  }
}

// Starter kit plate: 4x 143°, 4x 159°, 2x 174°, 2x 71° (12 clips total, ~35 min print!)
module plate_kit() {
  // Row 1: 4x 142.6° (3-5-3-5 & 3x4-5 L/R)
  for (i = [0:3]) translate([-42 + i * 28,  26, 0]) dihedral_clip(142.6, "143");
  // Row 2: 4x 159.0° (3x4-5 L/R)
  for (i = [0:3]) translate([-42 + i * 28,   2, 0]) dihedral_clip(159.0, "159");
  // Row 3: 2x 174.4° (3x4-5 L/R) + 2x 70.5° (3x3 & 3x4)
  for (i = [0:1]) translate([-42 + i * 28, -22, 0]) dihedral_clip(174.4, "174");
  for (i = [0:1]) translate([ 14 + i * 28, -22, 0]) dihedral_clip(70.5,  "71");
}

if (CLIP_MODE == "single")    dihedral_clip(SINGLE_ANGLE);
if (CLIP_MODE == "demo_fit")  demo_fit(SINGLE_ANGLE);
if (CLIP_MODE == "plate_kit") plate_kit();
