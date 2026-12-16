# Power Chain, Resistors & Decoupling Capacitor Guide

This document summarizes the **power distribution network (PDN)**, **signal/power-chain resistors**, and **recommended decoupling capacitor layout** for the 72-board, 116-LED (`WS2812B-V5`) Polyhedron Whale sculpture driven by a Raspberry Pi Pico W.

---

## 1. Electrical Topology Overview

- **PCB Mesh:** 72 modular PCBs (61 single-LED triangles + 11 five-LED pentagons = **116 WS2812B-V5 LEDs**) joined along **119 soldered edge seams** into a 2D closed polyhedron shell.
- **Power Distribution:** Every soldered seam bridges `+5 V` (`0.45 mm` copper ring, 1 edge pad → `~40 mΩ`, `~25 nH` per seam) and `GND` (`0.50 mm` copper ring, 2 parallel edge pads → `~25 mΩ`, `~16 nH` per seam).
- **Power Entry:** Single feed point at **Face 20** (belly/mid-body) via twisted leads (`~0.5 m`, `~70 mΩ`, `~350 nH` loop).
- **DC Voltage Drop (2D Mesh Advantage):** Because current spreads across many parallel 2D paths, DC drop is very low even across 6 hops from the feed:
  - At `~350 mA` (default USB-safe desktop lamp mode): `< 0.04 V` drop across the entire whale.
  - At `2.9 A` (`25 mA/LED`, ~50% white): worst-case `VDD = 4.66 V` (`0.34 V` drop), `ΔGND = 0.15 V`.
  - At `5.8 A` (`50 mA/LED`, 100% white): worst-case `VDD = 4.33 V` (`0.68 V` drop), `ΔGND = 0.31 V`.

---

## 2. Power Chain & Resistors

```
                     +---[ 470 µF Electrolytic ]---+  (right at Face 20 power entry)
                     |                             |
[USB 5V / PSU 5V] ---+---> Whale +5V Mesh (Face 20)
                     |
  Pico W Pin 40 -----+  (VBUS, NOT VSYS!)
  (USB-powered mode)

  Pico W GPIO 2 -----[ 330–470 Ω ]-----> Whale DIN (LED 0)
  (Physical Pin 4)     (at Pico end)

  Pico W GND --------+---> Whale GND Mesh (Face 20)
                     |
[USB GND / PSU GND] -+
```

### Data-Line Series Resistor: **`330 Ω – 470 Ω`** (Required)
Place a **`330 Ω` to `470 Ω`** (`1/8 W` or `1/4 W`) resistor in series on the `DIN` line, **close to the Pico W `GPIO 2` (Physical Pin 4)** before the wire leading to the whale:
1. **Damps ringing & reflections** on the `800 kHz` WS2812B data edges along the `~30–50 cm` lead wire.
2. **Protects the RP2040 `3.3 V` GPIO pin** against back-powering or shorts if the whale's `+5 V` rail is disconnected/unpowered while `DIN` is driven (driving an unpowered WS2812B directly without a series resistor can blow the RP2040's pull-down N-FET — observed on `GPIO 0` during bring-up).
3. **Limits ESD / hot-plug current** into the first LED's internal `DIN` protection diode.

### Power-Chain Resistors & Power Routing Rules
- **No series resistors on `+5 V` or `GND`:** Power rails must be as low-impedance as possible; any series resistance creates load-dependent voltage droop and ground bounce that eats into the WS2812B data logic margin.
- **Permanent USB Power — Use `VBUS` (Pin 40), NOT `VSYS` (Pin 39):**
  - `VBUS` connects straight to the USB `+5 V` rail (minimal drop).
  - `VSYS` sits behind the Pico W's onboard `1 A` Schottky diode (`~0.3 V` drop), which reduces LED headroom and risks overheating the diode at higher brightness.
  - Firmware enforces a software LED current cap (`MAX_LED_MA = 350 mA` default → `~420 mA` total including Pico W + Wi-Fi, safely under the `500 mA` USB 2.0 host port limit; adjustable up to `1200 mA` when powered from a dedicated `2 A+` USB wall brick).
- **Simultaneous USB Debugging + External 5 V Benchtop PSU:**
  - Leave Pico W powered by USB; connect the external `5 V` PSU (`+5 V` and `GND`) to the whale; tie **only `GND` and `GPIO 2` (via `330–470 Ω`)** between Pico W and whale. **Never** tie an external `5 V` PSU to `VBUS` while USB is plugged into a PC.
- **Logic Level (`3.3 V` → `5 V`):**
  - `WS2812B-V5` has a lowered `VIH` threshold (`~2.7 V`), so `3.3 V` from `GPIO 2` works reliably over short twisted leads (`≤ 0.5 m`). If using older `WS2812B-B` chips (`VIH = 0.7 × VDD = 3.5 V`) or long cables (`> 1 m`), insert a `74AHCT125` level shifter powered at `5 V`.
- **Optional Overcurrent Protection:** If running without software current limiting, add a `1 A` (USB) or `2–3 A` (wall brick) PTC polyfuse in series with `+5 V` at the power input.

---

## 3. Proposed Decoupling Capacitor Layout

### Why Decoupling Matters (72-Board RLC PDN Simulation)
Even though the 2D copper mesh has low DC resistance, the `~350 nH` power leads and `16–25 nH` seam inductances resonate with PCB/pin capacitance at **`~6.5 MHz`** when LEDs switch their internal `2 kHz` PWM edges (`~15 ns` rise time).

We simulated the exact 72-board, 119-seam whale graph using a Modified Nodal Analysis (MNA) frequency-domain + `2 ns` transient RLC simulator at the farthest 5-LED pentagon (`f2`, 6 hops from `face 20`):

| Capacitor Configuration | `\|Z\|` @ 1 MHz | `\|Z\|` @ 10 MHz | 5-LED Pentagon Droop (`200 mA`, `15 ns`) | Pentagon Ringing (`Vpp`) | Correlated Burst (`~1.4 A`, `Vpp`) | Adjacent-Board `ΔGND` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **1. No Caps** | `2.79 Ω` | `11.22 Ω` | **`2.80 V`** | **`5.46 V`** *(spikes to `7.7 V`!)* | **`10.33 V`** *(brownout/reset)* | `0.46 V` |
| **2. `470 µF` Bulk at Feed Only** | `0.67 Ω` | `7.21 Ω` | `0.96 V` | `1.43 V` | `2.13 V` *(near reset)* | `0.46 V` |
| **3. `470 µF` + `4× 100 µF` Electrolytics inside** | `0.36 Ω` | `2.82 Ω` | `0.36 V` | `0.37 V` | `1.13 V` | `0.42 V` |
| **4. `470 µF` + `11× 100 nF` MLCC (Pentagons only)** | `0.27 Ω` | **`0.10 Ω`** | `0.15 V` | `0.17 V` | `0.32 V` | `0.12 V` |
| **5. Hybrid: `4× 100 µF` Elec + `11× 100 nF` (Pentagons)** | `0.39 Ω` | **`0.10 Ω`** | **`0.13 V`** | **`0.17 V`** | **`0.15 V`** | **`0.08 V`** |
| **6. `470 µF` + `72× 100 nF` MLCC (All 72 Boards)** | `0.41 Ω` | **`0.10 Ω`** | `0.13 V` | `0.18 V` | `0.18 V` | **`0.05 V`** |

### Recommended Capacitor Layout

You do **not** need to hand-solder capacitors onto all 72 boards. The **sweet spot** is:

1. **1× Bulk Electrolytic at Power Entry (`Face 20`):**
   - **`470 µF` (or `1000 µF`), `10 V – 16 V`**, low-ESR aluminum electrolytic soldered across `+5 V` and `GND` right where the power cable enters the whale.
   - *Purpose:* Decouples the `~350 nH` supply leads and provides `~0.15 Ω` of ESR damping to kill the `~2 MHz` LC anti-resonance of the ceramic mesh.

2. **Local Ceramic Decoupling on the 11 Five-LED Pentagons (+ Key Isolated Tips):**
   - **`11×` MLCCs** — one on each of the **11 five-LED Pentagon boards** (these carry 5× the switching current of a triangle and act as hubs for nearly every adjacent triangle).
   - **Optional `+6` MLCCs** on the feed board (`face 20`) and isolated tail-fluke / pectoral-fin tip triangles (`≥ 2` hops from any pentagon) so **every single LED on the sculpture is within 1 hop of a ceramic capacitor**.
   - **Value choice (`100 nF` vs `4.7 µF`):**
     - Standard **`100 nF` (`0.1 µF`) X7R `0603`/`0805` (`≥ 10 V`)** meets all high-frequency targets (`|Z| = 0.10 Ω` at `10 MHz`, `0.15 V` droop).
     - **`4.7 µF` X5R/X7R `0603`/`0805` (`≥ 10 V`)** works **even better** for mid-frequency (`100 kHz – 5 MHz`) PWM droop while maintaining comparable `~1 nH` ESL — just **keep the `470 µF` electrolytic at the feed** so its ESR damps the ceramic-to-mesh resonance.

3. **Optional High-Brightness Hybrid Upgrade (`> 1 A` Operation):**
   - Scatter **`4× 100 µF` (`10–16 V`) through-hole electrolytics** inside the hollow shell (e.g., nose, mid-dorsal, tail base, and opposite flank) in addition to the 11 Pentagon ceramics.
   - This is **Scenario 5** above: it outperforms populating all 72 boards with `100 nF` caps on correlated-burst ripple (`0.15 Vpp` vs `0.18 Vpp`) and keeps inter-board ground bounce under `0.08 V`.

---

## 4. Quick-Reference BOM (Power & Signal Conditioning)

| Component | Qty | Spec | Placement |
| :--- | :---: | :--- | :--- |
| Series Data Resistor | 1 | `330 Ω – 470 Ω`, `1/8 W`+ | In series on `GPIO 2` (Pin 4) at the Pico W end |
| Bulk Electrolytic Cap | 1 | `470 µF`, `10–16 V` | Across `+5 V` / `GND` at power entry (`face 20`) |
| Local Ceramic Caps | 11–18 | `100 nF` or `4.7 µF` X5R/X7R, `≥ 10 V` | Across `+5 V` / `GND` on all 11 Pentagons (+ feed & fin/tail tips) |
| Internal Bulk Caps *(optional, `> 1 A`)* | 4 | `100 µF`, `10–16 V` electrolytic | Distributed inside the shell (nose, mid, tail, flank) |

---

## 5. Bring-Up, Wiring & Oscilloscope Notes

- **Twist the 3 Lead Wires (`+5 V`, `GND`, `DIN`):** Keep the Pico-to-whale cable twisted and reasonably short (`≤ 40–50 cm`) to minimize loop inductance (`~350 nH`) and EMI pickup.
- **First-Time Smoke Test Current Limit:**
  - The 116 `WS2812B-V5` chips draw **`~65–70 mA` quiescent** even when all LEDs are off (black).
  - Setting a benchtop PSU to **`4.8–5.0 V`** with a **`100–150 mA` current limit** is enough to safely verify data flow across all 116 LEDs with a dim test pattern before raising brightness.
- **Safe Operating Voltage & Brightness:**
  - `WS2812B-V5` operates reliably from **`4.5 V` to `5.3 V`** (`5.5 V` absolute maximum; **`4.8–5.0 V`** is ideal).
  - The default firmware cap (`MAX_LED_MA = 350 mA` → `~420 mA` total with Pico W + Wi-Fi) is verified safe for standard `500 mA` USB 2.0 host ports and keeps the closed PCB shell cool.
- **Avoid Back-Powering Unpowered LEDs:** Always check `+5 V` and `GND` continuity on every board before sending `DIN` signals; driving `DIN` into an LED whose `+5 V` pad is unsoldered back-feeds current through its internal ESD clamp diode.
- **Oscilloscope Grounding Warning:** On floating benchtop SMPS supplies, common-mode Y-capacitor noise (`~60 kHz` / `8 MHz`) can disrupt `800 kHz` WS2812B data the instant an earth-referenced scope ground clip touches the whale. Strap the PSU negative (`-`) terminal to Earth/PE (green binding post) before attaching an earth-referenced scope probe.

---

## 6. Controller, Firmware & Update Paths (`pico_w_cpp/`)

- **Pinout (Raspberry Pi Pico W):**
  - `GPIO 2` (Physical Pin 4) → `330–470 Ω` → Whale `DIN` (LED 0)
  - `VBUS` (Pin 40) → Whale `+5 V` (when USB-powered)
  - `GND` (Pin 38) → Whale `GND`
- **Dual-Core Architecture (`pico_w_cpp/`):**
  - **Core 1 (LED Engine):** Hardware `PIO0 SM0` + double-buffered DMA drives all 116 LEDs at a locked **`276.2 FPS`** (99.5% of the `800 kHz` WS2812B wire limit), leaving `PIO1` untouched for the Pico W's CYW43 Wi-Fi chip. Includes 16 3D-mapped patterns, `1.8 s` smoothstep live crossfading, software current limiting, and golden-ratio phase-staggered dithering with a sub-70 Hz deadband to eliminate low-brightness flicker.
  - **Core 0 (Network & OTA):** Raw lwIP Keep-Alive HTTP server (`~5 ms` response, `~17 ms` gzipped portal load), native lwIP mDNS (**`http://whale.local/`**), and sector-by-sector **SHA-256 Wi-Fi FOTA** via `pico_fota_bootloader` with automatic rollback if new firmware fails to connect and commit.
- **Updating Firmware:**
  - **Over Wi-Fi (OTA):** Run `pico_w_cpp/ota_push.sh` (or upload `whale_fota_image.bin` directly in the `http://whale.local/` web portal).
  - **Over USB (no BOOTSEL button needed):** Run `pico_w_cpp/flash_usb.sh` (triggers automatic 1200-baud USB CDC reset into `RPI-RP2` and copies `whale.uf2`).

---

## 7. Mechanical & Stand Specs (`stand/`)

- **Assembled Whale Mass:** `~236 g` (61 triangles at `~2.28 g` + 11 pentagons at `~8.79 g`, including LEDs and solder).
- **Center of Mass:** `X = 0.0 mm`, `Y = +7.0 mm` (7 mm forward of geometric center), `Z = 73.7 mm` above the belly (`93.7 mm` above the desk).
- **Wave Cradle Stand (`stand/whale_stand.scad`):** Fore chin cradle extends to `Y = +60 mm` (aft contact at `Y = -29 mm`), staying completely clear of all belly LEDs along `X = ±30 mm`. Provides a **`42.1°` forward tipping angle** (`53 mm` CoM margin; requires `~281 g` downward force at the nose tip to tip), `37.7°` backward, and `25.2°` sideways.

