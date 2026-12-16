# PCB Sculptures — Polyhedron Whale

A 3D LED whale sculpture built from **only 2 unique regular-polygon PCBs** — **61 equilateral triangles** (1 LED each) and **11 regular pentagons** (5 LEDs each) — edge-soldered into a self-supporting **72-board, 116-LED (`WS2812B-V5`)** shell driven by a **Raspberry Pi Pico W**.

Because every face shares the exact same edge length and palindromic edge pads (`GND · DIN · 5V · DOUT · GND`), adjacent boards self-mate mechanically and electrically across all 119 seams in a single serial data chain.

---

### PCB Sculpture Studio (`index.html`)

Generates the exact regular-polygon geometry, routes a single-chain serial data path across all 72 boards, and exports fab-ready **Gerbers (`.zip`, including 6-up panels)** and **KiCad** files.

![PCB Sculpture Studio — Full PCB View](images/studio_fullpcb.png)

<img width="932" height="703" alt="image" src="https://github.com/user-attachments/assets/e1b8c137-806d-4bda-ae1f-710970153c57" />

---

### Step-by-Step 3D Soldering Guide (`build.html`)

Interactive 72-step assembly guide highlighting board orientation, which seams get `GND` + `5V` vs. a `DOUT → DIN` data bridge, and which 3D-printed vertex jig to use at each step.

![Whale Step-by-Step Soldering Guide](images/build_guide.png)

---

### Pico W Wi-Fi Control Portal (`pico_w_cpp/`)

Dual-core RP2040 C++ firmware running high-FPS PIO WS2812B animations with temporal dithering, a software current cap, OTA updates, and a built-in web UI for switching effects and brightness.

![Polyhedron Whale Web Portal](images/web_portal.png)

---

## What's Inside

- **`index.html` / `launch.sh`** — Browser-based 3D PCB Sculpture Studio & Gerber/KiCad exporter (run `./launch.sh` or serve with `python3 -m http.server`).
- **`build.html`** — Interactive 3D soldering guide for the 72-board Polyhedron Whale.
- **`jigs/` & `stand/`** — OpenSCAD sources and STLs for vertex/seam soldering jigs and the display stand.
- **`pico_w_cpp/`** — Raspberry Pi Pico W C++ firmware + web portal. Copy `pico_w_cpp/wifi_config.example.hpp` to `pico_w_cpp/wifi_config.hpp` with your Wi-Fi credentials, then run `./build.sh`.
- **`POWER_AND_DECOUPLING.md`** — Wiring diagram, data-line resistor sizing, and RLC decoupling simulation for the 72-board power mesh.
