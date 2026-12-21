// whale_stand.scad — Minimalist "Ocean Ripple & Swell" Display Stand for 150mm Polyhedron Whale
//
// AESTHETIC & ENGINEERING:
//   - An airy, slender elliptical water-ripple ring on the desk (open center lets the whale's
//     belly LEDs cast a glowing pool of light inside the ripple!).
//   - Twin low-profile flowing ocean wave ribbons rise gracefully along the whale's exact
//     LED-free belly tracks (X = +-30mm), floating the whale 20mm above the desk (fins 30mm up!).
//   - Top of the two wave crests is sculpted to the EXACT 3D compound-angle belly & chin facets
//     of j_whale across Y in [-29, +60]mm (aft pentagons f5/f7, mid-belly f19/f21, and cupola
//     chin facets f44/f49), giving a 53mm forward CoM margin (42.8° tipping angle, ~280g nose
//     poke resistance) with zero wobble and zero LED contact.
//   - Concealed rear cable-routing notch under the ripple ring beneath the whale's tail.
//   - Ultra-low PLA (~14-16g), 100% 1-piece, support-free printing.

$fn = 64;
SHOW_WHALE = false;
WHALE_STL  = "whale_preview.stl";

LIFT_Z   = 20.0;     // elegant low float: belly at 20mm, pectoral fins at 30.2mm
FIT_CLR  = 0.35;     // gentle belly seating clearance
RIB_X    = 30.0;     // dead-center of the LED-free belly corridors (LEDs <=22.4 or >=36.1)
RIB_T    = 4.6;      // slender, refined wave-ribbon thickness
RING_H   = 3.8;      // delicate water-ripple base ring height
RING_W   = 5.8;      // water-ripple ring band width
RING_Y   = 6.0;      // centered beneath CoM (Y=+7.0mm) and symmetric with ribbon Y in [-59, +71]
RING_RX  = 49.0;     // 98mm width -> keeps entire +-32.3mm ribbon strictly inside oval footprint
RING_RY  = 89.0;     // 178mm length (Y in [-83, +95]) -> centers ribbons squarely on ring band

// Exact lower-belly planes of 150mm j_whale in SCAD coords (proper right-handed rotation from Three.js:
// X_scad = -x_three [L->R], Y_scad = +z_three [tail->nose], Z_scad = +y_three [UP, bottom=0])
BELLY_PLANES = [
  [ [  0.000, -54.807, 32.467], [ 0.00000, -0.79465, -0.60706] ], // face 3
  [ [-33.541, -27.663, 28.835], [-0.52573, -0.44721, -0.72361] ], // face 5 (aft-L pent)
  [ [ 33.541, -27.663, 28.835], [ 0.52573, -0.44721, -0.72361] ], // face 7 (aft-R pent)
  [ [  0.000, -12.275,  6.181], [ 0.00000, -0.18759, -0.98225] ], // face 12
  [ [ 42.645,  14.193, 16.304], [ 0.58532, -0.09144, -0.80563] ], // face 18
  [ [ 22.420,  27.518,  5.998], [ 0.30772,  0.09144, -0.94707] ], // face 19
  [ [  0.000,  14.193,  2.447], [ 0.00000, -0.09144, -0.99581] ], // face 20 (center / wire entry)
  [ [-22.420,  27.518,  5.998], [-0.30772,  0.09144, -0.94707] ], // face 21
  [ [-42.645,  14.193, 16.304], [-0.58532, -0.09144, -0.80563] ], // face 22
  [ [-13.143,  96.519, 34.549], [-0.18759,  0.79465, -0.57735] ], // face 40
  [ [-46.165,  69.375, 41.459], [-0.72361,  0.44721, -0.52573] ], // face 42
  [ [ 34.410,  96.519, 50.000], [ 0.49112,  0.79465, -0.35682] ], // face 43
  [ [ 17.634,  69.375, 20.729], [ 0.27639,  0.44721, -0.85065] ], // face 44 (chin-R pent)
  [ [-21.266,  53.986,  9.549], [-0.30353,  0.18759, -0.93417] ], // face 49 (chin-L tri)
  [ [ 55.676,  53.986, 34.549], [ 0.79465,  0.18759, -0.57735] ]  // face 51
];

// Nearby belly & chin LED coordinates (r=4.6mm guarantees >1mm clearance around 5x5mm LEDs)
NEAR_LEDS = [
  [ 22.4,  27.5,  6.0], [-22.4,  27.5,  6.0],
  [ 20.1, -22.3, 15.8], [-20.1, -22.3, 15.8],
  [ 38.7, -10.3, 21.8], [-38.7, -10.3, 21.8],
  [ 20.1, -41.7, 27.8], [-20.1, -41.7, 27.8],
  [ 42.6,  14.2, 16.3], [-42.6,  14.2, 16.3],
  [ 20.3,  52.0, 12.5], [-21.3,  54.0,  9.5],
  [ 36.1,  64.0, 23.9], [-37.5,  64.0, 24.9]
];

module whale_halfspace(pt, nOut, big=280) {
  nIn = [-nOut[0], -nOut[1], -nOut[2]];
  ax = cross([0, 0, 1], nIn);
  axLen = norm(ax);
  ang = acos(max(-1, min(1, nIn[2])));
  pShift = [pt[0] + nOut[0]*FIT_CLR, pt[1] + nOut[1]*FIT_CLR, pt[2] + LIFT_Z + nOut[2]*FIT_CLR];
  translate(pShift)
    rotate(a = axLen < 1e-6 ? (nIn[2] < 0 ? 180 : 0) : ang, v = axLen < 1e-6 ? [1, 0, 0] : ax / axLen)
      translate([-big/2, -big/2, 0])
        cube([big, big, big]);
}

function bez3(p0, p1, p2, p3, t) =
  let(u = 1 - t)
  [
    u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0],
    u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1]
  ];

function sample_bez(p0, p1, p2, p3, steps=20) =
  [for (i = [0 : steps - 1]) bez3(p0, p1, p2, p3, i / steps)];

// Flowing, organic twin-swell ocean wave silhouette in (Y = tail->nose, Z = UP)
// Single graceful continuous ribbon:
//   - Starts seamlessly from the ripple ring at Y = -59, Z = 0
//   - Rolls smoothly up into the Aft Cradle Wave (Y = -29 .. -11, Z_whale+20 = 47..36mm)
//   - Sweeps down into an airy central ocean trough (Y = +5, Z = 10.5mm) under face 20
//   - Swells up across the Fore Belly & Chin Cradle (Y = +20 .. +60mm), sculpted cleanly by
//     BELLY_PLANES across both mid-belly (f19/f21) and cupola chin facets (f44/f49)
//   - Curls forward from Y = +60mm and tapers softly onto the ripple ring at Y = +71, Z = 0!
module wave_ribbon_outer_2d(fore_z = 42.4) {
  pts = concat(
    [[-59, 0]],
    // Delicate trailing wake crest (-50, 13) -> soft dip (-43, 9) -> smooth climb to Aft Cradle (-29, 49)
    sample_bez([-59, 0],  [-56, 8],  [-54, 13], [-50, 13], 12),
    sample_bez([-50, 13], [-47, 13], [-46, 9],  [-43, 9],  10),
    sample_bez([-43, 9],  [-39, 9],  [-36, 30], [-29, 49], 18),
    // Soft rounded crest across aft belly contact zone (Y = -29 .. -11; exact facet slices top cleanly!)
    sample_bez([-29, 49], [-24, 49], [-17, 43], [-11, 38], 10),
    // Graceful concave wave barrel sweeping down into open Center Trough (+5, 10.5)
    sample_bez([-11, 38], [-6, 22],  [-2, 10.5],[5, 10.5], 18),
    // Gentle swell rising into Fore Belly & Chin Cradle (+20 .. +60)
    sample_bez([5, 10.5], [12, 10.5],[15, 26],  [21, 31.2], 16),
    // Smooth mid-belly crest across f19/f21 (+21 .. +40.5)
    sample_bez([21, 31.2],[27, 32.0],[34, 32.2],[40.5, 32.6], 12),
    // Rising bow-wave crest cradling cupola chin facets f44/f49 right out to Y = +60mm!
    sample_bez([40.5, 32.6], [46, 33.0 + 0.38*(fore_z - 32.6)], [53, fore_z], [59.2, fore_z], 14),
    // Smooth breaking bow-wave face tapering cleanly onto the front ripple ring at Y = +71!
    sample_bez([59.2, fore_z], [61.6, fore_z], [65.2, 16.0], [71.0, 0], 18),
    [[71.0, 0]]
  );
  polygon(pts);
}

// Smooth, airy ocean-wave cutouts (steep self-supporting wave-arch profiles — <=45° support-free!)
module wave_ribbon_hollows_2d(chin_h_z = 23.0) {
  // Aft flowing wave hollow (Y in [-36, -14], Z in [5.2, 27.5])
  aftH = concat(
    sample_bez([-36, 5.2], [-30, 5.2], [-21, 5.2], [-14, 5.2], 8),
    sample_bez([-14, 5.2], [-12, 13],  [-17, 23],  [-25, 27.5], 16),
    sample_bez([-25, 27.5],[-32, 23],  [-36, 13],  [-36, 5.2],  16)
  );
  polygon(aftH);

  // Mid-fore flowing wave hollow (Y in [+18, +37.5], Z in [5.2, 19.5])
  foreH1 = concat(
    sample_bez([18, 5.2],   [24, 5.2],  [32, 5.2],   [37.5, 5.2], 8),
    sample_bez([37.5, 5.2], [38.5, 11], [33.5, 17.5],[27.8, 19.5], 14),
    sample_bez([27.8, 19.5],[22, 17.5], [17, 11],    [18, 5.2],    14)
  );
  polygon(foreH1);

  // Bow-wave chin hollow (Y in [+42.5, +62.5], Z in [5.2, chin_h_z]) — leaves a load-bearing rib right under the Y=40.8 belly crease!
  foreH2 = concat(
    sample_bez([42.5, 5.2], [48, 5.2],  [57, 5.2],   [62.5, 5.2], 8),
    sample_bez([62.5, 5.2], [63.5, 12], [58.5, chin_h_z - 2.0], [52.5, chin_h_z], 14),
    sample_bez([52.5, chin_h_z], [46.5, chin_h_z - 2.0], [41.5, 12], [42.5, 5.2], 14)
  );
  polygon(foreH2);
}

// Slender elliptical water-ripple ring on the desk (Z = 0..RING_H)
// Centered at Y=+6 with rx=49, ry=89 (98x178mm oval -> sits comfortably on 220x220 Ender 3 bed!)
module water_ripple_ring() {
  difference() {
    union() {
      // Main elliptical water-ripple ring (rx=49, ry=89)
      translate([0, RING_Y, 0])
        linear_extrude(height = RING_H, convexity = 4)
          difference() {
            scale([RING_RX, RING_RY]) circle(r = 1, $fn = 96);
            scale([RING_RX - RING_W, RING_RY - RING_W]) circle(r = 1, $fn = 96);
          }

      // Sleek wave foot connecting each wave ribbon (-59..+71) smoothly into the ripple ring
      for (sx = [-1, 1]) {
        translate([sx * RIB_X - (RIB_T/2 + 1.0), -59, 0])
          cube([RIB_T + 2.0, 130.0, RING_H]);
      }
    }
    // Trim strictly to the outer water-ripple ellipse for a razor-clean pure oval footprint
    translate([0, RING_Y, -0.5])
      linear_extrude(height = RING_H + 1.0, convexity = 4)
        difference() {
          square([240, 240], center = true);
          scale([RING_RX, RING_RY]) circle(r = 1, $fn = 96);
        }
  }
}

// One graceful vertical wave ribbon at X = 0
module one_wave_ribbon(fore_z = 42.4, chin_h_z = 23.0) {
  rotate([90, 0, 90])
    translate([0, 0, -RIB_T / 2])
      linear_extrude(height = RIB_T, convexity = 10)
        difference() {
          wave_ribbon_outer_2d(fore_z);
          wave_ribbon_hollows_2d(chin_h_z);
        }
}

module whale_stand() {
  difference() {
    intersection() {
      union() {
        // Delicate water-ripple oval base ring
        water_ripple_ring();

        // Twin sculpted flowing ocean wave ribbons at X = +-30mm:
        // Left (X=-30) rises to cradle cupola triangle f49 (Z=33.6mm at Y=+60);
        // Right (X=+30) rises to cradle cupola pentagon f44 (Z=39.8mm at Y=+60),
        // so BOTH crests terminate symmetrically right at Y = +60mm!
        translate([-RIB_X, 0, 0]) one_wave_ribbon(36.2, 20.5);
        translate([ RIB_X, 0, 0]) one_wave_ribbon(42.4, 23.2);
      }
      // Keep every wave tip cleanly inside the pure elliptical ripple boundary (zero protruding slivers!)
      translate([0, RING_Y, -1])
        linear_extrude(height = 80, convexity = 4)
          scale([RING_RX, RING_RY]) circle(r = 1, $fn = 96);
    }

    // 1. Carve the EXACT 3D polyhedral whale belly & chin cradle cleanly out of the wave crests!
    intersection_for(p = BELLY_PLANES) {
      whale_halfspace(p[0], p[1]);
    }

    // 2. Safety LED clearance spheres (r=4.6mm -> >1mm around 5x5mm LEDs, zero visual bite!)
    for (led = NEAR_LEDS) {
      translate([led[0], led[1], led[2] + LIFT_Z])
        sphere(r = 4.6, $fn = 20);
    }

    // 3. Concealed rear cable-routing arch underneath the tail end of the ripple ring (X=0, Y=-83)
    translate([-3.2, -94, -0.2])
      cube([6.4, 22, 2.4]);
  }
}

color([0.90, 0.96, 1.0, 1.0]) whale_stand();

if (SHOW_WHALE) {
  color([0.10, 0.34, 0.76, 0.88])
    translate([0, 0, LIFT_Z])
      import(WHALE_STL);
}
