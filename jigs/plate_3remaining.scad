// Combined build plate of the remaining 3 Polyhedron Whale soldering jigs
// Layout: jig_3-5-3-5 (left), jig_3-3-3 (center), jig_3-3-3-3 (right), ~12mm spacing
translate([-48, 0, 0]) import("jig_3-5-3-5.stl");
translate([0, 0, 0])   import("jig_3-3-3.stl");
translate([44, 0, 0])  import("jig_3-3-3-3.stl");
