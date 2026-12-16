#include "whale_engine.hpp"
#include "ws2812.pio.h"

#include "pico/stdlib.h"
#include "pico/multicore.h"
#include "pico/flash.h"
#include "hardware/pio.h"
#include "hardware/dma.h"
#include "hardware/adc.h"
#include "hardware/sync.h"

#include <cmath>
#include <cstring>

namespace whale {

SharedState g_state = {
    22,    // bri
    350,   // max_led_ma
    20,    // mode_sec
    1,     // shuffle
    -1,    // req_mode
    0,     // req_next
    0,     // cur_mode
    0      // fps_x10
};

// Exact 3D whale LED geometry (116 WS2812B-V5 LEDs)
static const int16_t LX[NUM_LEDS] = {
    0, -22, -36, -20, -56, -60, -50, -50, -34, -15, 6, 13, -1, -5, -26, 21, 47, 34, 38, 43, 19, 6, -15, -34, -26, -5, 13, 34, 47, 59, 69, 53, 59, 68, 65, 74, 69, 73, 69, 62, 62, 65, 21, 39, 50, 0, 0, -22, -34, -51, -47, -48, -24, -22, -12, 13, 22, 47, 51, 48, 24, 22, 34, 40, 51, 44, 51, 25, 0, 18, 11, 40, 43, 59, 53, 38, 21, 22, 0, -22, -1, -20, -36, -56, -60, -66, -73, -69, -74, -68, -65, -43, -39, -50, -65, -62, -62, -69, -59, -43, -40, -11, -18, -25, -51, -44, -51, -40, -39, -21, -21, 0, 39, 21, 43, 22
};
static const int16_t LY[NUM_LEDS] = {
    -73, -69, -51, -62, -40, -18, -11, 11, -25, -11, -18, -40, -62, -51, -44, -65, -21, -39, -50, 0, 0, 18, 11, 25, 44, 51, 40, 39, 21, 21, 0, -39, -21, -50, -57, -44, -22, 0, 22, 20, 1, -21, -47, -34, -38, -43, -21, -15, -11, 6, 21, 12, 6, 14, 17, 17, 14, 21, 6, 12, 6, -15, -11, -13, 5, 26, 36, 34, 66, 60, 50, 56, 59, 43, 39, 50, 65, 69, 73, 69, 62, 62, 51, 40, 18, 0, 0, -22, -44, -50, -57, -59, -53, -38, -21, 1, 20, 22, 43, 59, 56, 50, 60, 34, 36, 26, 5, -13, -34, -47, -59, -69, -53, -59, -59, -69
};
static const int16_t LZ[NUM_LEDS] = {
    14, 28, 64, 52, 54, 64, 83, 83, 97, 105, 105, 97, 64, 83, 83, 54, 83, 83, 64, 97, 105, 105, 105, 97, 83, 83, 97, 83, 83, 64, 54, 52, 64, 38, 24, 24, 14, 28, 14, -11, -22, -12, -41, -41, -22, -55, -71, -84, -76, -85, -86, -99, -98, -85, -71, -71, -85, -86, -85, -99, -98, -84, -76, -55, -41, -41, -22, -55, -11, -22, -41, -12, 14, 28, 52, 64, 54, 28, 14, 28, 64, 52, 64, 54, 64, 52, 28, 14, 24, 38, 24, 14, -11, -22, -12, -22, -11, 14, 28, 14, -12, -41, -22, -55, -22, -41, -41, -55, -41, -41, -22, -12, -11, -22, 14, 28
};
static const uint8_t LY_U8[NUM_LEDS] = {
    0, 7, 38, 19, 58, 96, 108, 147, 84, 108, 96, 58, 19, 38, 51, 14, 91, 59, 40, 128, 128, 159, 147, 171, 204, 217, 197, 196, 164, 164, 128, 59, 91, 40, 28, 51, 89, 128, 166, 162, 129, 91, 45, 68, 61, 52, 91, 101, 108, 138, 164, 148, 138, 152, 157, 157, 152, 164, 138, 148, 138, 101, 108, 105, 136, 173, 190, 187, 243, 232, 215, 225, 231, 203, 196, 215, 241, 248, 255, 248, 236, 236, 217, 197, 159, 128, 128, 89, 51, 40, 28, 24, 35, 61, 91, 129, 162, 166, 203, 231, 225, 215, 232, 187, 190, 173, 136, 105, 68, 45, 24, 7, 35, 24, 24, 7
};
static const uint8_t ZF_U8[NUM_LEDS] = {
    114, 96, 51, 66, 64, 51, 28, 28, 10, 0, 0, 10, 51, 28, 28, 64, 28, 28, 51, 10, 0, 0, 0, 10, 28, 28, 10, 28, 28, 51, 64, 66, 51, 84, 101, 101, 114, 96, 114, 145, 159, 146, 182, 182, 159, 200, 220, 236, 226, 238, 239, 255, 254, 238, 220, 220, 238, 239, 238, 255, 254, 236, 226, 200, 182, 182, 159, 200, 145, 159, 182, 146, 114, 96, 66, 51, 64, 96, 114, 96, 51, 66, 51, 64, 51, 66, 96, 114, 101, 84, 101, 114, 145, 159, 146, 159, 145, 114, 96, 114, 146, 182, 159, 200, 159, 182, 182, 200, 182, 182, 159, 146, 145, 159, 114, 96
};
static const uint8_t LANG[NUM_LEDS] = {
    192, 180, 167, 180, 154, 140, 137, 119, 154, 154, 206, 205, 192, 189, 171, 205, 239, 222, 219, 0, 0, 50, 102, 102, 85, 67, 51, 34, 17, 13, 0, 231, 243, 231, 227, 235, 244, 0, 12, 12, 0, 244, 210, 227, 230, 192, 192, 153, 141, 123, 110, 118, 118, 104, 89, 37, 23, 17, 4, 9, 9, 232, 244, 244, 3, 21, 25, 38, 64, 52, 55, 38, 38, 25, 25, 37, 51, 51, 64, 76, 64, 76, 89, 102, 116, 128, 128, 141, 150, 154, 158, 167, 167, 155, 141, 127, 115, 115, 102, 89, 89, 72, 75, 89, 102, 106, 124, 141, 158, 175, 179, 192, 218, 206, 218, 205
};
static const uint8_t LHASH[NUM_LEDS] = {
    223, 228, 65, 169, 82, 131, 70, 57, 236, 146, 103, 21, 25, 106, 39, 139, 91, 153, 218, 51, 76, 230, 241, 65, 169, 48, 12, 229, 221, 251, 225, 71, 192, 205, 84, 201, 229, 210, 203, 26, 135, 219, 153, 167, 38, 213, 248, 220, 61, 255, 80, 200, 252, 8, 14, 0, 207, 141, 86, 112, 116, 198, 191, 65, 41, 134, 115, 23, 211, 5, 170, 19, 62, 93, 252, 55, 174, 50, 203, 216, 129, 235, 107, 137, 102, 127, 25, 70, 18, 189, 170, 169, 171, 123, 86, 250, 31, 116, 168, 59, 8, 11, 10, 9, 131, 22, 93, 125, 2, 234, 182, 176, 141, 91, 238, 82
};
static const uint8_t HEART_D[NUM_LEDS] = {
    89, 81, 62, 66, 70, 63, 54, 54, 53, 44, 44, 53, 62, 54, 54, 69, 55, 55, 63, 54, 44, 44, 44, 53, 54, 54, 53, 55, 55, 63, 70, 67, 63, 89, 96, 95, 89, 82, 89, 100, 107, 103, 118, 118, 107, 127, 138, 151, 145, 159, 160, 171, 165, 152, 138, 138, 152, 160, 159, 171, 165, 151, 145, 127, 118, 118, 107, 127, 101, 107, 118, 103, 89, 82, 67, 63, 69, 81, 89, 81, 62, 66, 62, 70, 63, 67, 82, 89, 95, 89, 96, 89, 101, 107, 103, 107, 100, 89, 82, 89, 103, 118, 107, 127, 107, 118, 118, 127, 118, 118, 107, 103, 101, 107, 89, 81
};
// Precomputed 3D surface geodesic & branching-structure tables (fins, veins, forks)
static const uint8_t FIN_GEO[NUM_LEDS] = {
    128, 92, 83, 114, 48, 82, 113, 143, 148, 182, 178, 144, 145, 132, 114, 113, 110, 110, 79, 145, 180, 210, 212, 178, 212, 243, 226, 192, 161, 130, 106, 49, 79, 22, 22, 0, 34, 70, 106, 134, 103, 70, 139, 126, 104, 174, 212, 208, 191, 226, 248, 248, 232, 231, 224, 223, 231, 248, 226, 248, 232, 208, 191, 161, 134, 153, 164, 187, 255, 232, 222, 198, 180, 144, 161, 180, 214, 217, 254, 217, 247, 231, 199, 165, 131, 104, 70, 34, 0, 22, 22, 55, 91, 104, 70, 103, 134, 106, 144, 180, 198, 222, 232, 187, 164, 153, 134, 161, 126, 139, 121, 156, 91, 121, 55, 92
};
static const uint8_t VEIN_MASK[NUM_LEDS] = {
    255, 255, 0, 2, 9, 0, 0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 255, 255, 2, 255, 255, 255, 1, 0, 0, 0, 6, 0, 255, 255, 255, 255, 255, 255, 0, 3, 255, 10, 255, 9, 0, 0, 54, 255, 255, 50, 255, 51, 255, 36, 40, 255, 50, 255, 255, 51, 54, 255, 255, 1, 2, 0, 255, 255, 11, 255, 0, 255, 255, 2, 2, 255, 255, 255, 255, 9, 255, 8, 0, 0, 2, 255, 255, 255, 255, 255, 255, 0, 9, 255, 3, 0, 255, 255, 255, 0, 255, 11, 255, 0, 2, 1, 255, 255, 10, 0, 0, 0, 0, 255, 255
};
static const uint8_t FIN_DIFF[NUM_LEDS] = {
    128, 92, 66, 97, 32, 32, 53, 53, 87, 119, 139, 139, 127, 106, 87, 160, 188, 174, 194, 188, 153, 140, 121, 87, 89, 119, 149, 183, 197, 222, 217, 224, 213, 241, 234, 255, 255, 253, 253, 229, 229, 229, 163, 184, 195, 128, 128, 108, 93, 93, 94, 94, 103, 103, 111, 145, 153, 162, 166, 162, 153, 148, 166, 184, 215, 211, 219, 177, 128, 152, 143, 186, 201, 237, 222, 202, 168, 164, 128, 92, 135, 105, 74, 40, 37, 28, 1, 1, 1, 15, 22, 55, 65, 62, 28, 28, 28, 1, 19, 55, 70, 113, 104, 79, 37, 45, 41, 72, 72, 93, 94, 128, 192, 162, 201, 164
};

static const uint8_t DISJOINT6[9][6] = {
    {55, 54, 103, 101, 70, 67}, {69, 68, 78, 77, 72, 71}, {0, 111, 113, 112, 114, 115},
    {104, 96, 97, 98, 99, 100}, {37, 36, 41, 40, 39, 38}, {108, 93, 94, 95, 106, 107},
    {23, 22, 21, 26, 25, 24}, {11, 17, 16, 19, 20, 10}, {4, 2, 14, 8, 6, 5}
};
static const uint8_t HEX_4T1P[15][6] = {
    {55, 54, 103, 101, 70, 67}, {69, 68, 78, 77, 72, 71}, {100, 99, 79, 78, 68, 102},
    {0, 111, 113, 112, 114, 115}, {1, 91, 92, 110, 111, 0}, {38, 39, 66, 71, 72, 73},
    {104, 96, 97, 98, 99, 100}, {37, 36, 41, 40, 39, 38}, {94, 87, 86, 97, 96, 95},
    {12, 3, 1, 0, 115, 15}, {30, 37, 38, 73, 74, 29}, {75, 74, 73, 72, 77, 76},
    {79, 81, 80, 76, 77, 78}, {98, 83, 82, 81, 79, 99}, {86, 85, 84, 83, 98, 97}
};
static const uint8_t PENT5[11][5] = {
    {102, 68, 69, 70, 101}, {113, 42, 43, 44, 112}, {93, 108, 109, 110, 92},
    {40, 64, 65, 66, 39}, {96, 104, 105, 106, 95}, {10, 20, 21, 22, 9},
    {25, 80, 81, 82, 24}, {32, 16, 17, 18, 31}, {3, 12, 13, 14, 2},
    {75, 27, 28, 29, 74}, {85, 5, 6, 7, 84}
};
static const uint8_t PENT_HALO[11][5] = {
    {100, 78, 71, 67, 103}, {111, 45, 63, 41, 114}, {94, 107, 45, 111, 91},
    {41, 63, 67, 71, 38}, {97, 100, 103, 107, 94}, {11, 19, 26, 23, 8},
    {26, 76, 79, 83, 23}, {30, 19, 11, 15, 33}, {1, 15, 11, 8, 4},
    {76, 26, 19, 30, 73}, {86, 4, 8, 23, 83}
};

static uint8_t IN_DISJ6[NUM_LEDS];
static uint8_t IN_PENT5[NUM_LEDS];
static constexpr int K_NBR = 6;
static uint8_t NBR_IDX[NUM_LEDS][K_NBR];
static uint8_t NBR_DIST[NUM_LEDS][K_NBR];
static uint8_t PERM[512];
static uint8_t SIN_U8[256];
static uint8_t SMOOTH_U8[256];

static constexpr int HW_SPH = 80;
static uint8_t BELL_SPH[HW_SPH + 1];

struct Lut { uint8_t r[256], g[256], b[256]; };
static Lut RAIN, KELV, OCEAN, FIRE, LEAF, SHRM, CORAL, LAVA, SUN;

struct Stop { float x; uint8_t r, g, b; };

static void make_lut(Lut &out, const Stop *stops, int n) {
    for (int i = 0; i < 256; ++i) {
        float x = i / 255.0f;
        float r = stops[n - 1].r, g = stops[n - 1].g, b = stops[n - 1].b;
        for (int k = 0; k < n - 1; ++k) {
            if (x <= stops[k + 1].x) {
                float dx = stops[k + 1].x - stops[k].x;
                float t = (dx > 1e-6f) ? (x - stops[k].x) / dx : 0.0f;
                r = stops[k].r + (stops[k + 1].r - stops[k].r) * t;
                g = stops[k].g + (stops[k + 1].g - stops[k].g) * t;
                b = stops[k].b + (stops[k + 1].b - stops[k].b) * t;
                break;
            }
        }
        out.r[i] = (uint8_t)r;
        out.g[i] = (uint8_t)g;
        out.b[i] = (uint8_t)b;
    }
}

// Pastel Yellow & Pink anchors
static constexpr int YR0 = 255, YG0 = 195, YB0 = 45;
static constexpr int YR1 = 255, YG1 = 232, YB1 = 80;
static constexpr int PR0 = 240, PG0 = 60,  PB0 = 125;
static constexpr int PR1 = 255, PG1 = 95,  PB1 = 160;

// Frame buffers & error diffusion accumulators
static uint8_t br[NUM_LEDS], bg[NUM_LEDS], bb[NUM_LEDS];
static uint8_t xr[NUM_LEDS], xg[NUM_LEDS], xb[NUM_LEDS];
static uint8_t er[NUM_LEDS], eg[NUM_LEDS], eb[NUM_LEDS];

// Double-buffered PIO DMA output buffers
static uint32_t pio_buf[2][NUM_LEDS];
static int pio_sel = 0;
static int dma_chan = -1;
static dma_channel_config dma_cfg;

// Fast xorshift32 PRNG
static uint32_t rng_state = 0x12345678u;
static inline uint32_t xrand() {
    uint32_t x = rng_state;
    x ^= x << 13; x ^= x >> 17; x ^= x << 5;
    return rng_state = x;
}
static inline int randrange(int n) { return (int)(xrand() % (uint32_t)n); }

// Spherical wave state
static uint8_t dist_a[NUM_LEDS], dist_b[NUM_LEDS];
static float ra_mm = -80.0f, rb_mm = 40.0f;
static int max_a = 150, max_b = 150;

static int fill_sphere_dists(uint8_t *dist_arr) {
    int idx = randrange(NUM_LEDS);
    int ox = LX[idx], oy = LY[idx], oz = LZ[idx];
    int md = 0;
    for (int i = 0; i < NUM_LEDS; ++i) {
        int dx = LX[i] - ox, dy = LY[i] - oy, dz = LZ[i] - oz;
        int d = (int)sqrtf((float)(dx * dx + dy * dy + dz * dz));
        if (d > 255) d = 255;
        dist_arr[i] = (uint8_t)d;
        if (d > md) md = d;
    }
    return md;
}

static inline uint8_t clamp255(int v) { return v > 255 ? 255 : (v < 0 ? 0 : (uint8_t)v); }
static inline void clear_buf() { memset(br, 0, NUM_LEDS); memset(bg, 0, NUM_LEDS); memset(bb, 0, NUM_LEDS); }

// Per-mode randomized starting hue & harmonious offset (re-rolled on mode select + slow time drift)
static uint8_t MODE_HUE[NUM_MODES];
static uint8_t MODE_HUE2[NUM_MODES];

static inline void roll_mode_palette(int m) {
    if (m < 0 || m >= NUM_MODES) return;
    MODE_HUE[m]  = (uint8_t)randrange(256);
    MODE_HUE2[m] = (uint8_t)(82 + randrange(92)); // harmonious triadic/complementary separation
}

static inline void hsv_rgb(uint8_t h, uint8_t s, uint8_t v, int &r, int &g, int &b) {
    int inv_s = 255 - s;
    int rr = inv_s + (((int)RAIN.r[h] * s) >> 8);
    int gg = inv_s + (((int)RAIN.g[h] * s) >> 8);
    int bb_ = inv_s + (((int)RAIN.b[h] * s) >> 8);
    r = (rr * v) >> 8;
    g = (gg * v) >> 8;
    b = (bb_ * v) >> 8;
}

// ---- 16 PATTERNS ----
static void m_z_rainbow(uint32_t t_ms, uint32_t, uint32_t) {
    int span = 256 + 2 * HW_SPH;
    int pz = (int)((t_ms * 92ULL / 1000ULL) % (uint32_t)span) - HW_SPH;
    int hb = (int)(t_ms * 24ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int z = ZF_U8[i];
        int dz = z - pz; if (dz < 0) dz = -dz;
        if (dz <= HW_SPH) {
            int b = BELL_SPH[dz];
            int h = (z - pz + hb) & 255;
            br[i] = (RAIN.r[h] * b) >> 8;
            bg[i] = (RAIN.g[h] * b) >> 8;
            bb[i] = (RAIN.b[h] * b) >> 8;
        } else {
            br[i] = bg[i] = bb[i] = 0;
        }
    }
}

static void m_sph_rainbow(uint32_t t_ms, uint32_t, uint32_t dt_ms) {
    ra_mm += dt_ms * 0.072f;
    if (ra_mm > max_a + HW_SPH) { ra_mm = -HW_SPH; max_a = fill_sphere_dists(dist_a); }
    int ri = (int)ra_mm;
    int hb = (int)(t_ms * 22ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int dr = (int)dist_a[i] - ri; if (dr < 0) dr = -dr;
        if (dr <= HW_SPH) {
            int b = BELL_SPH[dr];
            int h = ((int)dist_a[i] - ri + hb) & 255;
            br[i] = (RAIN.r[h] * b) >> 8;
            bg[i] = (RAIN.g[h] * b) >> 8;
            bb[i] = (RAIN.b[h] * b) >> 8;
        } else {
            br[i] = bg[i] = bb[i] = 0;
        }
    }
}

static void m_rosettes(uint32_t t_ms, uint32_t, uint32_t) {
    clear_buf();
    int pb = (int)(t_ms * 20ULL / 1000ULL);
    int si = (int)(t_ms * 52ULL / 1000ULL);
    int sh = (int)(t_ms * 32ULL / 1000ULL);
    uint8_t h_pent = (uint8_t)((MODE_HUE[2] + (t_ms * 6ULL / 1000ULL)) & 255);
    uint8_t h_halo = (uint8_t)((h_pent + MODE_HUE2[2]) & 255);
    for (int ri = 0; ri < 11; ++ri) {
        int bl = 90 + ((165 * SIN_U8[(pb + ri * 38) & 255]) >> 8);
        for (int k = 0; k < 5; ++k) {
            int wi = ((64 + ((191 * SIN_U8[(k * 51 - si - ri * 48) & 255]) >> 8)) * bl) >> 8;
            int idx = PENT5[ri][k];
            int r1, g1, b1;
            hsv_rgb((uint8_t)(h_pent + (wi >> 3)), (uint8_t)(235 - (wi >> 2)), (uint8_t)wi, r1, g1, b1);
            br[idx] = (uint8_t)r1; bg[idx] = (uint8_t)g1; bb[idx] = (uint8_t)b1;

            int wh = ((40 + ((215 * SIN_U8[(k * 51 + sh + ri * 28) & 255]) >> 8)) * (255 - (bl >> 1))) >> 9;
            int hi = PENT_HALO[ri][k];
            int r2, g2, b2;
            hsv_rgb((uint8_t)(h_halo + (wh >> 3)), 225, (uint8_t)wh, r2, g2, b2);
            br[hi] = clamp255(br[hi] + r2);
            bg[hi] = clamp255(bg[hi] + g2);
            bb[hi] = clamp255(bb[hi] + b2);
        }
    }
}

static void m_kelvin(uint32_t t_ms, uint32_t, uint32_t) {
    int t1 = (int)(t_ms * 28ULL / 1000ULL);
    int t2 = (int)(t_ms * 18ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int w = (((int)SIN_U8[(ZF_U8[i] - t1) & 255] - 128) * 42 + ((int)SIN_U8[((LX[i] & 255) + t2) & 255] - 128) * 30) >> 8;
        int k = clamp255((int)LY_U8[i] + w);
        int b = 140 + ((115 * SIN_U8[(t2 - (ZF_U8[i] >> 1)) & 255]) >> 8);
        br[i] = (KELV.r[k] * b) >> 8;
        bg[i] = (KELV.g[k] * b) >> 8;
        bb[i] = (KELV.b[k] * b) >> 8;
    }
}

static int sp_idx = -1, sp_val = 0;
static void m_ocean(uint32_t t_ms, uint32_t, uint32_t) {
    int t1 = (int)(t_ms * 35ULL / 1000ULL);
    int t2 = (int)(t_ms * 25ULL / 1000ULL);
    if (sp_val < 12 && randrange(60) == 0) {
        sp_idx = randrange(NUM_LEDS); sp_val = 255;
    } else {
        sp_val = (sp_val * 248) >> 8;
    }
    for (int i = 0; i < NUM_LEDS; ++i) {
        int w1 = SIN_U8[(ZF_U8[i] * 2 + t1 + (LY_U8[i] >> 1)) & 255];
        int w2 = SIN_U8[((LX[i] * 2) - t2 + ZF_U8[i]) & 255];
        int c = (w1 * 140 + w2 * 116) >> 8;
        c = (c * c) >> 8;
        int b = 70 + ((185 * c) >> 8);
        br[i] = (OCEAN.r[c] * b) >> 8;
        bg[i] = (OCEAN.g[c] * b) >> 8;
        bb[i] = (OCEAN.b[c] * b) >> 8;
    }
    if (sp_idx >= 0 && sp_val > 12) {
        br[sp_idx] = clamp255(br[sp_idx] + ((180 * sp_val) >> 8));
        bg[sp_idx] = clamp255(bg[sp_idx] + sp_val);
        bb[sp_idx] = clamp255(bb[sp_idx] + ((245 * sp_val) >> 8));
    }
}

static void m_interference(uint32_t t_ms, uint32_t, uint32_t dt_ms) {
    ra_mm += dt_ms * 0.052f;
    rb_mm += dt_ms * 0.042f;
    if (ra_mm > max_a + HW_SPH) { ra_mm = -HW_SPH; max_a = fill_sphere_dists(dist_a); }
    if (rb_mm > max_b + HW_SPH) { rb_mm = -HW_SPH; max_b = fill_sphere_dists(dist_b); }
    uint8_t ha = (uint8_t)((MODE_HUE[5] + (t_ms * 7ULL / 1000ULL)) & 255);
    uint8_t hb = (uint8_t)((ha + MODE_HUE2[5] + ((int)SIN_U8[(t_ms * 4ULL / 1000ULL) & 255] >> 3)) & 255);
    int ar, ag, ab, b_r, b_g, b_b;
    hsv_rgb(ha, 235, 255, ar, ag, ab);
    hsv_rgb(hb, 235, 255, b_r, b_g, b_b);
    int ia = (int)ra_mm, ib = (int)rb_mm;
    for (int i = 0; i < NUM_LEDS; ++i) {
        int ea = (int)dist_a[i] - ia; if (ea < 0) ea = -ea;
        int ba = ea <= HW_SPH ? BELL_SPH[ea] : 0;
        int eb_ = (int)dist_b[i] - ib; if (eb_ < 0) eb_ = -eb_;
        int bb_ = eb_ <= HW_SPH ? BELL_SPH[eb_] : 0;
        br[i] = clamp255(((ar * ba) >> 8) + ((b_r * bb_) >> 8));
        bg[i] = clamp255(((ag * ba) >> 8) + ((b_g * bb_) >> 8));
        bb[i] = clamp255(((ab * ba) >> 8) + ((b_b * bb_) >> 8));
    }
}

static void m_mosaic(uint32_t t_ms, uint32_t el_ms, uint32_t) {
    clear_buf();
    int blend = (el_ms <= 8500) ? 0 : (el_ms >= 11000 ? 255 : SMOOTH_U8[((el_ms - 8500) * 255) / 2500]);
    int wA = 255 - blend, wB = blend;
    uint8_t hA = (uint8_t)((MODE_HUE[6] + (t_ms * 6ULL / 1000ULL)) & 255);
    uint8_t hAbg = (uint8_t)((hA + MODE_HUE2[6]) & 255);
    uint8_t hB = (uint8_t)((hA + 72) & 255);
    uint8_t hBbg = (uint8_t)((hB + MODE_HUE2[6]) & 255);
    if (wA > 0) {
        int gb = ((88 + ((60 * SIN_U8[(t_ms * 20ULL / 1000ULL) & 255]) >> 8)) * wA) >> 8;
        int bgr, bgg, bgb;
        hsv_rgb(hAbg, 235, (uint8_t)((gb * 145) >> 8), bgr, bgg, bgb);
        for (int i = 0; i < NUM_LEDS; ++i) {
            if (!IN_DISJ6[i]) { br[i] = (uint8_t)bgr; bg[i] = (uint8_t)bgg; bb[i] = (uint8_t)bgb; }
        }
        int pb = (int)(t_ms * 30ULL / 1000ULL), sb = (int)(t_ms * 46ULL / 1000ULL);
        for (int ci = 0; ci < 9; ++ci) {
            int pu = 85 + ((170 * SIN_U8[(pb + ci * 36) & 255]) >> 8);
            int sp = (ci & 1) == 0 ? sb : -sb;
            for (int k = 0; k < 6; ++k) {
                int w = ((((105 + ((150 * SIN_U8[(k * 43 - sp) & 255]) >> 8)) * pu) >> 8) * wA) >> 8;
                int idx = DISJOINT6[ci][k];
                int r, g, b;
                hsv_rgb((uint8_t)(hA + (w >> 4)), (uint8_t)(240 - (w >> 2)), (uint8_t)w, r, g, b);
                br[idx] = (uint8_t)r; bg[idx] = (uint8_t)g; bb[idx] = (uint8_t)b;
            }
        }
    }
    if (wB > 0) {
        int gb = ((82 + ((55 * SIN_U8[(t_ms * 20ULL / 1000ULL + 64) & 255]) >> 8)) * wB) >> 8;
        int bgr, bgg, bgb;
        hsv_rgb(hBbg, 230, (uint8_t)((gb * 135) >> 8), bgr, bgg, bgb);
        for (int i = 0; i < NUM_LEDS; ++i) {
            if (!IN_PENT5[i]) {
                br[i] = clamp255(br[i] + bgr);
                bg[i] = clamp255(bg[i] + bgg);
                bb[i] = clamp255(bb[i] + bgb);
            }
        }
        int pb = (int)(t_ms * 32ULL / 1000ULL), sb = (int)(t_ms * 52ULL / 1000ULL);
        for (int ci = 0; ci < 11; ++ci) {
            int pu = 85 + ((170 * SIN_U8[(pb + ci * 38) & 255]) >> 8);
            int sp = (ci & 1) == 0 ? sb : -sb;
            for (int k = 0; k < 5; ++k) {
                int w = ((((105 + ((150 * SIN_U8[(k * 51 - sp) & 255]) >> 8)) * pu) >> 8) * wB) >> 8;
                int idx = PENT5[ci][k];
                int r, g, b;
                hsv_rgb((uint8_t)(hB + (w >> 4)), (uint8_t)(235 - (w >> 2)), (uint8_t)w, r, g, b);
                br[idx] = clamp255(br[idx] + r);
                bg[idx] = clamp255(bg[idx] + g);
                bb[idx] = clamp255(bb[idx] + b);
            }
        }
    }
}

struct Portal { int idx; float phase; int dir; };
static Portal portals[3] = {{0, 0.0f, 1}, {4, 85.0f, -1}, {8, 170.0f, 1}};
static void m_portals(uint32_t t_ms, uint32_t, uint32_t dt_ms) {
    int tp = (int)(t_ms * 22ULL / 1000ULL);
    uint8_t h_bg = (uint8_t)((MODE_HUE[7] + (t_ms * 5ULL / 1000ULL)) & 255);
    uint8_t h_pt = (uint8_t)((h_bg + MODE_HUE2[7]) & 255);
    int bgr0, bgg0, bgb0;
    hsv_rgb(h_bg, 220, 105, bgr0, bgg0, bgb0);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int sh = 55 + ((22 * SIN_U8[(tp + ZF_U8[i]) & 255]) >> 8);
        br[i] = (bgr0 * sh) >> 8; bg[i] = (bgg0 * sh) >> 8; bb[i] = (bgb0 * sh) >> 8;
    }
    int sp_base = (int)(t_ms * 60ULL / 1000ULL);
    for (int p = 0; p < 3; ++p) {
        portals[p].phase += dt_ms * 0.025f;
        if (portals[p].phase >= 256.0f) {
            portals[p].phase -= 256.0f;
            portals[p].idx = randrange(15);
            portals[p].dir = -portals[p].dir;
        }
        int env = SIN_U8[((int)portals[p].phase - 64) & 255];
        int inv = 255 - env;
        int sp = sp_base * portals[p].dir;
        uint8_t hp = (uint8_t)(h_pt + p * 22);
        for (int k = 0; k < 6; ++k) {
            int w = ((90 + ((165 * SIN_U8[(k * 43 - sp) & 255]) >> 8)) * env) >> 8;
            int idx = HEX_4T1P[portals[p].idx][k];
            int r, g, b;
            hsv_rgb(hp, (uint8_t)(235 - (w >> 1)), (uint8_t)w, r, g, b);
            br[idx] = clamp255(((br[idx] * inv) >> 8) + r);
            bg[idx] = clamp255(((bg[idx] * inv) >> 8) + g);
            bb[idx] = clamp255(((bb[idx] * inv) >> 8) + b);
        }
    }
}

static void m_yellow_pink(uint32_t t_ms, uint32_t el_ms, uint32_t) {
    uint8_t h0 = (uint8_t)((MODE_HUE[8] + (t_ms * 6ULL / 1000ULL)) & 255);
    uint8_t h1 = (uint8_t)((h0 + MODE_HUE2[8]) & 255);
    int c0r, c0g, c0b, c1r, c1g, c1b;
    hsv_rgb(h0, 175, 255, c0r, c0g, c0b); // soft luminous pastel A
    hsv_rgb(h1, 200, 245, c1r, c1g, c1b); // harmonious contrasting pastel B
    if (el_ms < 10000) {
        clear_buf();
        int gb = 90 + ((60 * SIN_U8[(t_ms * 22ULL / 1000ULL) & 255]) >> 8);
        uint8_t pr = (c1r * gb) >> 8, pg = (c1g * gb) >> 8, pb = (c1b * gb) >> 8;
        for (int i = 0; i < NUM_LEDS; ++i) {
            if (!IN_DISJ6[i]) { br[i] = pr; bg[i] = pg; bb[i] = pb; }
        }
        int p_b = (int)(t_ms * 32ULL / 1000ULL), sp_b = (int)(t_ms * 48ULL / 1000ULL);
        for (int ci = 0; ci < 9; ++ci) {
            int pu = 90 + ((165 * SIN_U8[(p_b + ci * 36) & 255]) >> 8);
            int sp = (ci & 1) == 0 ? sp_b : -sp_b;
            for (int k = 0; k < 6; ++k) {
                int w = ((100 + ((155 * SIN_U8[(k * 43 - sp) & 255]) >> 8)) * pu) >> 8;
                int idx = DISJOINT6[ci][k];
                int wh = (w * w) >> 10; // gentle pearl highlight at peak
                br[idx] = clamp255(((c0r * w) >> 8) + wh);
                bg[idx] = clamp255(((c0g * w) >> 8) + wh);
                bb[idx] = clamp255(((c0b * w) >> 8) + wh);
            }
        }
    } else {
        int t1 = (int)(t_ms * 30ULL / 1000ULL), t2 = (int)(t_ms * 18ULL / 1000ULL), t3 = (int)(t_ms * 16ULL / 1000ULL);
        for (int i = 0; i < NUM_LEDS; ++i) {
            int sw = SIN_U8[(LANG[i] * 2 + (LZ[i] * 13 / 10) - t1) & 255];
            int wv = SIN_U8[((LZ[i] + LY[i]) + t2) & 255];
            int u = SMOOTH_U8[(sw * 166 + wv * 90) >> 8];
            int r = c1r + (((c0r - c1r) * u) >> 8);
            int g = c1g + (((c0g - c1g) * u) >> 8);
            int b = c1b + (((c0b - c1b) * u) >> 8);
            int bri = 115 + ((140 * SIN_U8[(t3 + LZ[i]) & 255]) >> 8);
            br[i] = (r * bri) >> 8; bg[i] = (g * bri) >> 8; bb[i] = (b * bri) >> 8;
        }
    }
}

static void m_sunset(uint32_t t_ms, uint32_t, uint32_t) {
    int t1 = (int)(t_ms * 32ULL / 1000ULL), t2 = (int)(t_ms * 18ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int c = (((int)SIN_U8[(ZF_U8[i] - t1) & 255] - 128) * 38 + ((int)SIN_U8[((LX[i] & 255) + t2) & 255] - 128) * 26) >> 8;
        int u = clamp255((int)LY_U8[i] + c);
        int b = 125 + ((130 * SIN_U8[(t2 + (ZF_U8[i] >> 1)) & 255]) >> 8);
        br[i] = (SUN.r[u] * b) >> 8; bg[i] = (SUN.g[u] * b) >> 8; bb[i] = (SUN.b[u] * b) >> 8;
    }
}

static void m_flames(uint32_t t_ms, uint32_t, uint32_t) {
    int t1 = (int)(t_ms * 65ULL / 1000ULL), t2 = (int)(t_ms * 105ULL / 1000ULL), t3 = (int)(t_ms * 30ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int y = LY_U8[i], z = ZF_U8[i], h = LHASH[i];
        int turb = (SIN_U8[(y * 2 - t1 + ((z * 3) >> 2)) & 255] * 135 + SIN_U8[(y * 3 - t2 + h) & 255] * 85 + SIN_U8[(z + t3) & 255] * 36) >> 8;
        int heat = clamp255((265 - ((y * 195) >> 8)) + ((turb * 155) >> 8) - 105);
        br[i] = FIRE.r[heat]; bg[i] = FIRE.g[heat]; bb[i] = FIRE.b[heat];
    }
}

static void m_leaves(uint32_t t_ms, uint32_t, uint32_t) {
    int tw = (int)(t_ms * 30ULL / 1000ULL), tr = (int)(t_ms * 18ULL / 1000ULL), ts = (int)(t_ms * 45ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int z = ZF_U8[i], y = LY_U8[i], h = LHASH[i];
        int hue = (h + ((SIN_U8[(z - tw) & 255] * 95) >> 8) + ((SIN_U8[(y + tr) & 255] * 60) >> 8)) & 255;
        int gust = 110 + ((145 * SIN_U8[(z * 2 - ts + (y >> 1)) & 255]) >> 8);
        br[i] = (LEAF.r[hue] * gust) >> 8; bg[i] = (LEAF.g[hue] * gust) >> 8; bb[i] = (LEAF.b[hue] * gust) >> 8;
    }
}

static void m_mushrooms(uint32_t t_ms, uint32_t, uint32_t) {
    clear_buf();
    int tm = (int)(t_ms * 20ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        if (!IN_DISJ6[i]) {
            int m = 45 + ((55 * SIN_U8[(ZF_U8[i] + tm + LHASH[i]) & 255]) >> 8);
            br[i] = (92 * m) >> 8; bg[i] = (34 * m) >> 8; bb[i] = (52 * m) >> 8;
        }
    }
    int pb = (int)(t_ms * 28ULL / 1000ULL), sb = (int)(t_ms * 36ULL / 1000ULL);
    for (int ci = 0; ci < 9; ++ci) {
        int bl = 65 + ((190 * SIN_U8[(pb + ci * 41) & 255]) >> 8);
        int sp = (ci & 1) == 0 ? sb : -sb;
        for (int k = 0; k < 6; ++k) {
            int val = ((115 + ((140 * SIN_U8[(k * 43 + sp) & 255]) >> 8)) * bl) >> 8;
            int idx = DISJOINT6[ci][k];
            br[idx] = (SHRM.r[val] * val) >> 8; bg[idx] = (SHRM.g[val] * val) >> 8; bb[idx] = (SHRM.b[val] * val) >> 8;
        }
    }
}

static void m_reef(uint32_t t_ms, uint32_t, uint32_t) {
    int t1 = (int)(t_ms * 24ULL / 1000ULL), t2 = (int)(t_ms * 42ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int y = LY_U8[i], z = ZF_U8[i];
        int ci = (LHASH[i] + ((SIN_U8[(z + t1) & 255] * 80) >> 8)) & 255;
        int ca = (SIN_U8[(z * 2 - t2 + (LX[i] & 255)) & 255] * SIN_U8[(z * 3 + t1 - (LX[i] & 255)) & 255]) >> 8;
        int sw = (y * ca) >> 8, inv = 255 - sw;
        br[i] = clamp255(((CORAL.r[ci] * inv) >> 8) + ((35 * sw) >> 8));
        bg[i] = clamp255(((CORAL.g[ci] * inv) >> 8) + ((235 * sw) >> 8));
        bb[i] = clamp255(((CORAL.b[ci] * inv) >> 8) + ((215 * sw) >> 8));
    }
}

static void m_magma(uint32_t t_ms, uint32_t, uint32_t) {
    int tf = (int)(t_ms * 26ULL / 1000ULL), tp = (int)(t_ms * 38ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        if (IN_PENT5[i]) {
            int g = 25 + ((48 * SIN_U8[(tf + LHASH[i]) & 255]) >> 8);
            br[i] = LAVA.r[g]; bg[i] = LAVA.g[g]; bb[i] = LAVA.b[g];
        } else {
            int mag = clamp255(95 + ((SIN_U8[(ZF_U8[i] * 2 - tf + (LY_U8[i] >> 1)) & 255] * 110 + SIN_U8[(LHASH[i] + tp) & 255] * 50) >> 8));
            br[i] = LAVA.r[mag]; bg[i] = LAVA.g[mag]; bb[i] = LAVA.b[mag];
        }
    }
}

static void m_heartbeat(uint32_t t_ms, uint32_t, uint32_t) {
    // Crisp lub-dub double pulse (2.2s cycle, 32mm tight rings separated by 64mm so the trough is distinct)
    static constexpr int HW_HB = 32;
    int cyc = (int)(t_ms % 2200U);
    int r1 = 20 + (cyc * 145) / 1000;
    int r2 = 20 + ((cyc - 440) * 145) / 1000;
    for (int i = 0; i < NUM_LEDS; ++i) {
        int d = HEART_D[i];
        int r = 6, g = 20, b = 52;
        int e1 = d - r1; if (e1 < 0) e1 = -e1;
        if (e1 <= HW_HB && cyc < 1300) {
            int p1 = BELL_SPH[(e1 * 5) >> 1];
            r += p1; g += (205 * p1) >> 8; b += (140 * p1) >> 8;
        }
        if (cyc >= 440 && cyc < 1750) {
            int e2 = d - r2; if (e2 < 0) e2 = -e2;
            if (e2 <= HW_HB) {
                int p2 = (BELL_SPH[(e2 * 5) >> 1] * 195) >> 8;
                r += p2; g += (165 * p2) >> 8; b += (95 * p2) >> 8;
            }
        }
        br[i] = clamp255(r); bg[i] = clamp255(g); bb[i] = clamp255(b);
    }
}

static void m_five_way(uint32_t t_ms, uint32_t, uint32_t) {
    // 5-way symmetric meridian ribbons locked onto the 5 front nose pentagon vertices,
    // gently undulating & streaming backwards along the whale body to the tail.
    int t_flow = (int)(t_ms * 58ULL / 1000ULL);
    int t_tw   = (int)(t_ms * 18ULL / 1000ULL);
    int t_hue  = (int)(t_ms * 16ULL / 1000ULL);
    int tw_amt = (int)SIN_U8[t_tw & 255] - 128;
    for (int i = 0; i < NUM_LEDS; ++i) {
        int z = ZF_U8[i];
        int twist = (tw_amt * z) >> 9; // 0 at nose pentagon, smoothly curves toward tail
        int ridge = SIN_U8[(LANG[i] * 5 + 64 - twist) & 255];
        ridge = (ridge * ridge) >> 8;
        ridge = (ridge * ridge) >> 8; // crisp 5-way glowing lines
        int flow = 95 + ((160 * SIN_U8[(z * 2 - t_flow) & 255]) >> 8);
        int v = (ridge * flow) >> 8;
        int h = (z / 2 + t_hue + (LANG[i] >> 2)) & 255;
        // Deep midnight base + luminous cyan/violet/magenta 5-fold ribbons
        int r = 5 + ((RAIN.r[h] * v) >> 8);
        int g = 8 + ((RAIN.g[h] * v) >> 8);
        int b = 22 + ((RAIN.b[h] * v) >> 8);
        // Subtle warm highlight on pectoral fin tips where geometry breaks 5-fold symmetry
        if (FIN_GEO[i] <= 24) {
            int fp = 55 + ((70 * SIN_U8[(t_flow - 64) & 255]) >> 8);
            r += fp; g += (fp * 200) >> 8; b += (fp * 110) >> 8;
        }
        br[i] = clamp255(r); bg[i] = clamp255(g); bb[i] = clamp255(b);
    }
}

static void m_veins(uint32_t t_ms, uint32_t, uint32_t) {
    // Bioluminescent energy enters through both Pectoral Fins, forks across the body veins,
    // and flows out to the dorsal crown, nose, and tail flukes.
    int head = (int)((t_ms * 75ULL / 1000ULL) % 340ULL) - 42;
    int t_amb = (int)(t_ms * 22ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int fg = FIN_GEO[i];
        int vm = VEIN_MASK[i];
        // Dim organic body backdrop
        int r = 4, g = 14, b = 30;
        if (vm > 0) {
            // Subtle standing vein trace so the branching network stays readable
            int base_v = (vm * 42) >> 8;
            r += base_v >> 2;
            g += (base_v * 180) >> 8;
            b += base_v;
            // Traveling luminous pulse along the geodesic vein tree from fins -> body -> flukes
            int d = fg - head;
            int pulse = 0;
            if (d <= 0 && d > -110) {
                // Soft fading comet tail behind the leading wavefront
                int u = 255 + (d * 255) / 110;
                pulse = (u * u) >> 8;
            } else if (d > 0 && d < 32) {
                pulse = 255 - (d * 255) / 32;
            }
            int pv = (pulse * vm) >> 8;
            // Cyan-teal vein body with warm golden-white leading edge
            r += (pv * 195) >> 8;
            g += pv;
            b += (pv * 215) >> 8;
        }
        // Pectoral fin entry points glow softly as the pulse originates there
        if (fg <= 24) {
            int glow = 85 + ((130 * SIN_U8[t_amb & 255]) >> 8);
            r += (glow * 180) >> 8; g += glow; b += (glow * 160) >> 8;
        }
        br[i] = clamp255(r); bg[i] = clamp255(g); bb[i] = clamp255(b);
    }
}

struct Wisp {
    uint8_t trail[6]; // trail[0] = head fading in, trail[1..5] = 5-LED fading tail
    float prog;       // 0..1 smooth sub-hop interpolation
    float speed;      // hops per ms
    uint8_t cr, cg, cb;
};
static constexpr int NUM_WISPS = 5;
static Wisp wisps[NUM_WISPS];

static void init_wisps() {
    static const uint8_t PAL[NUM_WISPS][3] = {
        { 45, 255, 175}, // Electric Mint-Jade
        {215,  70, 255}, // Luminous Orchid
        {255, 185,  75}, // Warm Champagne
        { 70, 175, 255}, // Ice Periwinkle
        {255,  75, 140}  // Electric Rose
    };
    static const uint8_t STARTS[NUM_WISPS] = {10, 35, 78, 88, 51};
    static const float SPEEDS[NUM_WISPS] = {0.0062f, 0.0056f, 0.0066f, 0.0059f, 0.0053f};
    for (int w = 0; w < NUM_WISPS; ++w) {
        uint8_t s = STARTS[w];
        for (int k = 0; k < 6; ++k) wisps[w].trail[k] = s;
        wisps[w].prog = (float)w * 0.2f;
        wisps[w].speed = SPEEDS[w];
        wisps[w].cr = PAL[w][0];
        wisps[w].cg = PAL[w][1];
        wisps[w].cb = PAL[w][2];
    }
}

static uint8_t pick_wisp_next(const Wisp &w) {
    uint8_t u = w.trail[0];
    auto in_tail = [&](uint8_t v) {
        for (int k = 0; k < 5; ++k) if (w.trail[k] == v) return true;
        return false;
    };
    auto pick_closest = [&](bool only_tri) -> int {
        int best_d = 999;
        for (int k = 0; k < K_NBR; ++k) {
            uint8_t v = NBR_IDX[u][k];
            if (in_tail(v)) continue;
            if (only_tri && IN_PENT5[v]) continue;
            int d = NBR_DIST[u][k];
            if (d < best_d) best_d = d;
        }
        if (best_d == 999) return -1;
        uint8_t cands[K_NBR];
        int nc = 0;
        // Treat neighbors within 2mm of closest as equidistant and randomize among them
        for (int k = 0; k < K_NBR; ++k) {
            uint8_t v = NBR_IDX[u][k];
            if (in_tail(v)) continue;
            if (only_tri && IN_PENT5[v]) continue;
            if ((int)NBR_DIST[u][k] <= best_d + 2) cands[nc++] = v;
        }
        return cands[randrange(nc)];
    };

    int nxt = -1;
    // 20% chance on a pentagon LED to break free onto an adjacent triangle LED
    if (IN_PENT5[u] && randrange(5) == 0) {
        nxt = pick_closest(true);
    }
    if (nxt < 0) nxt = pick_closest(false);
    if (nxt < 0) nxt = NBR_IDX[u][randrange(3)];
    return (uint8_t)nxt;
}

static void m_wisps(uint32_t t_ms, uint32_t, uint32_t dt_ms) {
    // Soft moonlit midnight-slate backdrop so all 5 drifting jewel-toned wisps pop cleanly
    for (int i = 0; i < NUM_LEDS; ++i) {
        br[i] = 3; bg[i] = 5; bb[i] = 14;
    }
    // Smooth C0-continuous brightness curve across the 5-LED tail
    static const uint8_t KNOTS[7] = {0, 255, 178, 114, 62, 24, 0};
    for (int w = 0; w < NUM_WISPS; ++w) {
        wisps[w].prog += dt_ms * wisps[w].speed;
        while (wisps[w].prog >= 1.0f) {
            wisps[w].prog -= 1.0f;
            uint8_t nxt = pick_wisp_next(wisps[w]);
            for (int k = 5; k > 0; --k) wisps[w].trail[k] = wisps[w].trail[k - 1];
            wisps[w].trail[0] = nxt;
        }
        // Each wisp drifts around the hue wheel at a slightly different pace from the random seed
        uint8_t hw = (uint8_t)((MODE_HUE[18] + w * 51 + (t_ms * (uint64_t)(5 + w) / 1000ULL)) & 255);
        int wr, wg, wb;
        hsv_rgb(hw, 215, 255, wr, wg, wb);
        int p = (int)(wisps[w].prog * 256.0f);
        if (p < 0) p = 0;
        if (p > 256) p = 256;
        for (int k = 0; k < 6; ++k) {
            int a = KNOTS[k];
            int b = KNOTS[k + 1];
            int inten = a + (((b - a) * p) >> 8);
            if (inten <= 0) continue;
            uint8_t idx = wisps[w].trail[k];
            // White-hot tint on the leading edge fading into pure jewel color along the tail
            int wh = (k == 0) ? (inten >> 2) : ((k == 1) ? ((inten * (256 - p)) >> 10) : 0);
            int r = ((wr * inten) >> 8) + wh;
            int g = ((wg * inten) >> 8) + wh;
            int b_ = ((wb * inten) >> 8) + wh;
            br[idx] = clamp255(br[idx] + r);
            bg[idx] = clamp255(bg[idx] + g);
            bb[idx] = clamp255(bb[idx] + b_);
        }
    }
}

static void m_fin_arcs(uint32_t t_ms, uint32_t, uint32_t) {
    // Fin-to-Fin Geodesic Arcs: treats the two Pectoral Fins as fixed luminous anchors
    // and sweeps glowing arcs from Left Fin over the curved body to Right Fin & back,
    // interwoven with a nose-to-tail meridian wave.
    int s_lr = SIN_U8[(t_ms * 34ULL / 1000ULL) & 255]; // smoothly oscillates 0..255 (L fin <-> R fin)
    int s_fb = SIN_U8[(t_ms * 23ULL / 1000ULL + 64) & 255]; // orthogonal nose <-> tail arc
    int t_anc = (int)(t_ms * 28ULL / 1000ULL);
    for (int i = 0; i < NUM_LEDS; ++i) {
        int r = 8, g = 6, b = 28;
        // Arc 1: Left-Fin to Right-Fin rib wave (warm magenta-gold)
        int d1 = (int)FIN_DIFF[i] - s_lr; if (d1 < 0) d1 = -d1;
        if (d1 <= 40) {
            int p1 = BELL_SPH[d1 * 2];
            r += p1; g += (p1 * 120) >> 8; b += (p1 * 175) >> 8;
        }
        // Arc 2: Nose-to-Tail orthogonal wave (cool cyan-violet)
        int d2 = (int)ZF_U8[i] - s_fb; if (d2 < 0) d2 = -d2;
        if (d2 <= 40) {
            int p2 = (BELL_SPH[d2 * 2] * 210) >> 8;
            r += (p2 * 70) >> 8; g += (p2 * 210) >> 8; b += p2;
        }
        // Fixed glowing anchors on both Pectoral Fins
        if (FIN_GEO[i] <= 24) {
            int a = 110 + ((110 * SIN_U8[t_anc & 255]) >> 8);
            r += a; g += (a * 195) >> 8; b += (a * 75) >> 8;
        }
        br[i] = clamp255(r); bg[i] = clamp255(g); bb[i] = clamp255(b);
    }
}

static inline int grad3(uint8_t h, int x, int y, int z) {
    h &= 15;
    int u = (h < 8) ? x : y;
    int v = (h < 4) ? y : ((h == 12 || h == 14) ? x : z);
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
}

static inline int lerp8(int a, int b, int t) {
    return a + (((b - a) * t) >> 8);
}

// Fast Q8.8 fixed-point 3D Perlin gradient noise (returns roughly -256..+256)
static int perlin3(int x, int y, int z) {
    int X = (x >> 8) & 255, Y = (y >> 8) & 255, Z = (z >> 8) & 255;
    int xf = x & 255, yf = y & 255, zf = z & 255;
    int u = SMOOTH_U8[xf], v = SMOOTH_U8[yf], w = SMOOTH_U8[zf];
    int A  = PERM[X] + Y,     AA = PERM[A] + Z,     AB = PERM[A + 1] + Z;
    int B  = PERM[X + 1] + Y, BA = PERM[B] + Z,     BB = PERM[B + 1] + Z;
    int x00 = lerp8(grad3(PERM[AA],     xf, yf,       zf),       grad3(PERM[BA],     xf - 256, yf,       zf),       u);
    int x10 = lerp8(grad3(PERM[AB],     xf, yf - 256, zf),       grad3(PERM[BB],     xf - 256, yf - 256, zf),       u);
    int x01 = lerp8(grad3(PERM[AA + 1], xf, yf,       zf - 256), grad3(PERM[BA + 1], xf - 256, yf,       zf - 256), u);
    int x11 = lerp8(grad3(PERM[AB + 1], xf, yf - 256, zf - 256), grad3(PERM[BB + 1], xf - 256, yf - 256, zf - 256), u);
    return lerp8(lerp8(x00, x10, v), lerp8(x01, x11, v), w);
}

static void m_perlin_chroma(uint32_t t_ms, uint32_t, uint32_t) {
    // 3D Perlin Chromaticity Drift: whole whale bathes in smoothly morphing 3D Perlin color fields
    int ox = (int)(t_ms * 26ULL / 1000ULL) + ((int)MODE_HUE[20] << 4);
    int oy = (int)(t_ms * 19ULL / 1000ULL) + ((int)MODE_HUE2[20] << 4);
    int oz = (int)(t_ms * 14ULL / 1000ULL);
    int h_drift = (int)(t_ms * 4ULL / 1000ULL) + MODE_HUE[20];
    for (int i = 0; i < NUM_LEDS; ++i) {
        int px = (int)LX[i] * 3 + ox;
        int py = (int)LY[i] * 3 + oy;
        int pz = (int)LZ[i] * 3 + oz;
        int n1 = perlin3(px, py, pz);
        int n2 = perlin3(px + 913, py - 571, pz + 1307);
        uint8_t h = (uint8_t)((h_drift + ((n1 * 3) >> 2)) & 255);
        int s_raw = 222 + (n2 >> 3);
        uint8_t s = (uint8_t)(s_raw < 165 ? 165 : (s_raw > 255 ? 255 : s_raw));
        int v_raw = 212 + (n2 >> 2);
        uint8_t v = (uint8_t)(v_raw < 140 ? 140 : (v_raw > 255 ? 255 : v_raw));
        int r, g, b;
        hsv_rgb(h, s, v, r, g, b);
        br[i] = (uint8_t)r; bg[i] = (uint8_t)g; bb[i] = (uint8_t)b;
    }
}

static void m_perlin_nebula(uint32_t t_ms, uint32_t, uint32_t) {
    // 3D Perlin Nebula Clouds: both chromaticity AND full-range brightness (0..255) drift
    // smoothly through 3D Perlin space, creating dark valleys and luminous morphing color clouds.
    int ox = (int)(t_ms * 24ULL / 1000ULL) + ((int)MODE_HUE[21] << 4);
    int oy = (int)(t_ms * 17ULL / 1000ULL) + ((int)MODE_HUE2[21] << 4);
    int oz = (int)(t_ms * 13ULL / 1000ULL);
    int bx = (int)(t_ms * 31ULL / 1000ULL) + 1733;
    int by = (int)(t_ms * 22ULL / 1000ULL) - 887;
    int bz = (int)(t_ms * 18ULL / 1000ULL) + 419;
    int h_drift = (int)(t_ms * 5ULL / 1000ULL) + MODE_HUE[21];
    for (int i = 0; i < NUM_LEDS; ++i) {
        int n_hue = perlin3((int)LX[i] * 3 + ox, (int)LY[i] * 3 + oy, (int)LZ[i] * 3 + oz);
        int n_bri = perlin3((int)LX[i] * 4 + bx, (int)LY[i] * 4 + by, (int)LZ[i] * 4 + bz);
        // Full 0..255 brightness with deep dark troughs and quadratic bloom on cloud peaks
        int b_lin = ((n_bri + 145) * 255) / 260;
        if (b_lin < 0) b_lin = 0;
        if (b_lin > 255) b_lin = 255;
        uint8_t v = (uint8_t)((b_lin * b_lin) >> 8);
        uint8_t h = (uint8_t)((h_drift + ((n_hue * 3) >> 2)) & 255);
        uint8_t s = (uint8_t)(240 - (v >> 3));
        int r, g, b;
        hsv_rgb(h, s, v, r, g, b);
        br[i] = (uint8_t)r; bg[i] = (uint8_t)g; bb[i] = (uint8_t)b;
    }
}

using ModeFn = void(*)(uint32_t, uint32_t, uint32_t);
static const ModeFn MODES[NUM_MODES] = {
    m_z_rainbow, m_sph_rainbow, m_rosettes, m_kelvin,
    m_ocean, m_interference, m_mosaic, m_portals,
    m_yellow_pink, m_sunset, m_flames, m_leaves,
    m_mushrooms, m_reef, m_magma, m_heartbeat,
    m_five_way, m_veins, m_wisps, m_fin_arcs,
    m_perlin_chroma, m_perlin_nebula
};

static inline uint8_t dither_ch(uint8_t val, int sc, uint8_t &err) {
    int v = (int)val * sc;
    // At 277 FPS: <64/256 would be <70 Hz -> clamp to 0; outer edges of 1<->2 snap cleanly
    if (v < 64) { err = 0; return 0; }
    if (v >= 256 && v < 512 && ((v & 255) < 64 || (v & 255) > 192)) {
        err = 0; return (uint8_t)((v + 128) >> 8);
    }
    int a = (int)err + v;
    int o = a >> 8;
    if (o > 255) o = 255;
    err = (uint8_t)(a & 255);
    return (uint8_t)o;
}

static void flush_to_pio(uint32_t *out32, int sc, int max_led_ma) {
    int max_sum = (max_led_ma * 255) / 12;
    int tot = 0;
    for (int i = 0; i < NUM_LEDS; ++i) tot += br[i] + bg[i] + bb[i];
    int est = (tot * sc) >> 8;
    if (est > max_sum && est > 0) sc = (sc * max_sum) / est;

    for (int i = 0; i < NUM_LEDS; ++i) {
        uint8_t og = dither_ch(bg[i], sc, eg[i]);
        uint8_t or_ = dither_ch(br[i], sc, er[i]);
        uint8_t ob = dither_ch(bb[i], sc, eb[i]);
        out32[i] = ((uint32_t)og << 24) | ((uint32_t)or_ << 16) | ((uint32_t)ob << 8);
    }
}

static void make_bag(uint8_t bag[NUM_MODES], int last_idx) {
    for (int i = 0; i < NUM_MODES; ++i) bag[i] = (uint8_t)i;
    for (int i = NUM_MODES - 1; i > 0; --i) {
        int j = randrange(i + 1);
        uint8_t t = bag[i]; bag[i] = bag[j]; bag[j] = t;
    }
    if (bag[0] == last_idx) {
        uint8_t t = bag[0]; bag[0] = bag[NUM_MODES - 1]; bag[NUM_MODES - 1] = t;
    }
}

void init_engine() {
    memset(IN_DISJ6, 0, sizeof(IN_DISJ6));
    for (int r = 0; r < 9; ++r) for (int k = 0; k < 6; ++k) IN_DISJ6[DISJOINT6[r][k]] = 1;
    memset(IN_PENT5, 0, sizeof(IN_PENT5));
    for (int r = 0; r < 11; ++r) for (int k = 0; k < 5; ++k) IN_PENT5[PENT5[r][k]] = 1;

    // Build exact K_NBR=6 nearest-neighbor surface graph for wandering wisps
    for (int i = 0; i < NUM_LEDS; ++i) {
        int best_d[K_NBR];
        uint8_t best_j[K_NBR];
        for (int k = 0; k < K_NBR; ++k) { best_d[k] = 999999; best_j[k] = 0; }
        for (int j = 0; j < NUM_LEDS; ++j) {
            if (j == i) continue;
            int dx = LX[i] - LX[j], dy = LY[i] - LY[j], dz = LZ[i] - LZ[j];
            int d = (int)lroundf(sqrtf((float)(dx * dx + dy * dy + dz * dz)));
            if (d < best_d[K_NBR - 1]) {
                int pos = K_NBR - 1;
                while (pos > 0 && d < best_d[pos - 1]) {
                    best_d[pos] = best_d[pos - 1];
                    best_j[pos] = best_j[pos - 1];
                    pos--;
                }
                best_d[pos] = d;
                best_j[pos] = (uint8_t)j;
            }
        }
        for (int k = 0; k < K_NBR; ++k) {
            NBR_IDX[i][k] = best_j[k];
            NBR_DIST[i][k] = (uint8_t)(best_d[k] > 255 ? 255 : best_d[k]);
        }
    }
    init_wisps();

    for (int i = 0; i < 256; ++i) {
        SIN_U8[i] = (uint8_t)lroundf(127.5f + 127.5f * sinf(2.0f * 3.14159265f * i / 256.0f));
        float x = i / 255.0f;
        SMOOTH_U8[i] = (uint8_t)lroundf(255.0f * x * x * (3.0f - 2.0f * x));
    }
    for (int d = 0; d <= HW_SPH; ++d) {
        BELL_SPH[d] = (uint8_t)lroundf(127.5f + 127.5f * cosf(3.14159265f * d / HW_SPH));
    }

    static const Stop s_rain[] = {{0.000f,255,0,0},{0.167f,255,255,0},{0.333f,0,255,0},{0.500f,0,255,255},{0.667f,0,0,255},{0.833f,255,0,255},{1.000f,255,0,0}};
    static const Stop s_kelv[] = {{0.00f,255,68,6},{0.35f,255,130,32},{0.62f,255,188,115},{0.82f,210,222,255},{1.00f,155,205,255}};
    static const Stop s_ocea[] = {{0.00f,4,18,70},{0.38f,0,110,145},{0.72f,18,225,200},{1.00f,190,255,245}};
    static const Stop s_fire[] = {{0.00f,0,0,0},{0.16f,145,14,0},{0.48f,255,82,4},{0.86f,255,175,28},{1.00f,255,238,125}};
    static const Stop s_leaf[] = {{0.00f,28,72,14},{0.32f,165,125,12},{0.66f,235,72,10},{1.00f,175,18,14}};
    static const Stop s_shrm[] = {{0.00f,12,55,22},{0.45f,45,215,95},{0.82f,135,255,145},{1.00f,220,255,210}};
    static const Stop s_corl[] = {{0.00f,75,18,58},{0.45f,235,68,62},{0.82f,255,138,92},{1.00f,255,200,145}};
    static const Stop s_lava[] = {{0.00f,16,3,4},{0.35f,120,10,4},{0.70f,255,65,4},{1.00f,255,195,32}};
    static const Stop s_sun[]  = {{0.00f,48,8,65},{0.35f,185,32,72},{0.70f,255,95,22},{1.00f,255,200,85}};
    make_lut(RAIN, s_rain, 7); make_lut(KELV, s_kelv, 5); make_lut(OCEAN, s_ocea, 4);
    make_lut(FIRE, s_fire, 5); make_lut(LEAF, s_leaf, 4); make_lut(SHRM, s_shrm, 4);
    make_lut(CORAL, s_corl, 4); make_lut(LAVA, s_lava, 4); make_lut(SUN, s_sun, 4);

    for (int i = 0; i < NUM_LEDS; ++i) {
        er[i] = (uint8_t)((i * 97) & 255);
        eg[i] = (uint8_t)((i * 151 + 85) & 255);
        eb[i] = (uint8_t)((i * 211 + 170) & 255);
    }

    adc_init();
    adc_set_temp_sensor_enabled(true);
    adc_select_input(4);
    rng_state = (time_us_32() ^ ((uint32_t)adc_read() << 16) ^ 0x9E3779B9u) | 1u;

    max_a = fill_sphere_dists(dist_a);
    max_b = fill_sphere_dists(dist_b);
    for (int i = 0; i < 256; ++i) PERM[i] = (uint8_t)i;
    for (int i = 255; i > 0; --i) {
        int j = randrange(i + 1);
        uint8_t t = PERM[i]; PERM[i] = PERM[j]; PERM[j] = t;
    }
    for (int i = 0; i < 256; ++i) PERM[i + 256] = PERM[i];
    for (int m = 0; m < NUM_MODES; ++m) roll_mode_palette(m);

    // PIO0 SM0 (CYW43 uses PIO1 on Pico W — zero conflict!)
    uint offset = pio_add_program(pio0, &ws2812_program);
    ws2812_program_init(pio0, 0, offset, PIN_NUM, 800000.0f);

    dma_chan = dma_claim_unused_channel(true);
    dma_cfg = dma_channel_get_default_config(dma_chan);
    channel_config_set_transfer_data_size(&dma_cfg, DMA_SIZE_32);
    channel_config_set_read_increment(&dma_cfg, true);
    channel_config_set_write_increment(&dma_cfg, false);
    channel_config_set_dreq(&dma_cfg, DREQ_PIO0_TX0);
}

static void core1_main() {
    // Allow Core 0 flash_safe_execute() to safely pause Core 1 + CYW43 during OTA flash writes!
    flash_safe_execute_core_init();

    uint8_t bag[NUM_MODES];
    make_bag(bag, -1);
    int bag_pos = 0;
    int cur_mode = bag[0];
    int prev_mode = -1;
    g_state.cur_mode = cur_mode;

    uint32_t t0 = to_ms_since_boot(get_absolute_time());
    uint32_t mode_start = t0, prev_mode_start = t0, xfade_start = t0, prev_ms = t0;
    uint32_t fps_t = t0, fps_n = 0;
    uint32_t last_req_next = g_state.req_next;
    uint32_t dma_start_us = time_us_32() - 5000;
    bool sleeping = false;
    static constexpr uint32_t XFADE_MS = 1800;

    auto switch_to = [&](int new_idx, uint32_t now) {
        new_idx = ((new_idx % NUM_MODES) + NUM_MODES) % NUM_MODES;
        roll_mode_palette(new_idx);
        if (new_idx != cur_mode) {
            prev_mode = cur_mode;
            prev_mode_start = mode_start;
            xfade_start = now;
            cur_mode = new_idx;
            mode_start = now;
            g_state.cur_mode = cur_mode;
        }
    };

    while (true) {
        uint32_t now = to_ms_since_boot(get_absolute_time());
        int32_t cur_bri = g_state.bri;

        // Check Core 0 control requests (even while sleeping so UI mode selection stays synced)
        int req_m = g_state.req_mode;
        if (req_m >= 0) {
            g_state.req_mode = -1;
            switch_to(req_m, now);
            if (sleeping) prev_mode = -1;
        }
        uint32_t rn = g_state.req_next;
        if (rn != last_req_next) {
            last_req_next = rn;
            if (g_state.shuffle) {
                bag_pos++;
                if (bag_pos >= NUM_MODES) { make_bag(bag, cur_mode); bag_pos = 0; }
                switch_to(bag[bag_pos], now);
            } else {
                switch_to(cur_mode + 1, now);
            }
            if (sleeping) prev_mode = -1;
        }

        // Low-power idle when LEDs are turned off (bri == 0):
        // Flush a single all-black frame, then let Core 1 sleep in WFE instead of spinning at 276 FPS.
        if (cur_bri <= 0) {
            if (!sleeping) {
                uint32_t *buf = pio_buf[pio_sel];
                memset(buf, 0, sizeof(pio_buf[0]));
                while (dma_channel_is_busy(dma_chan) || (uint32_t)(time_us_32() - dma_start_us) < 3620u) {
                    tight_loop_contents();
                }
                dma_start_us = time_us_32();
                dma_channel_configure(dma_chan, &dma_cfg, &pio0->txf[0], buf, NUM_LEDS, true);
                pio_sel ^= 1;
                dma_channel_wait_for_finish_blocking(dma_chan);
                g_state.fps_x10 = 0;
                sleeping = true;
            }
            sleep_ms(20);
            continue;
        }

        if (sleeping) {
            sleeping = false;
            prev_mode = -1;
            prev_ms = now;
            mode_start = now;
            fps_t = now;
            fps_n = 0;
            dma_start_us = time_us_32() - 5000u;
        }

        uint32_t dt_ms = now - prev_ms;
        if (dt_ms < 1) dt_ms = 1;
        prev_ms = now;
        uint32_t t_ms = now - t0;

        uint32_t el_ms = now - mode_start;
        uint32_t m_sec = (uint32_t)g_state.mode_sec;
        if (g_state.shuffle && el_ms >= m_sec * 1000u) {
            bag_pos++;
            if (bag_pos >= NUM_MODES) { make_bag(bag, cur_mode); bag_pos = 0; }
            switch_to(bag[bag_pos], now);
            el_ms = 0;
        }

        // Render pattern (with silky 1.8s smoothstep live crossfade!)
        if (prev_mode >= 0) {
            uint32_t xf_el = now - xfade_start;
            if (xf_el >= XFADE_MS) {
                prev_mode = -1;
                MODES[cur_mode](t_ms, el_ms, dt_ms);
            } else {
                MODES[prev_mode](t_ms, now - prev_mode_start, dt_ms);
                memcpy(xr, br, NUM_LEDS); memcpy(xg, bg, NUM_LEDS); memcpy(xb, bb, NUM_LEDS);
                MODES[cur_mode](t_ms, el_ms, dt_ms);
                uint32_t u = (xf_el * 256u) / XFADE_MS;
                uint32_t alpha = (u * u * (768u - 2u * u)) >> 16;
                uint32_t inv = 256u - alpha;
                for (int i = 0; i < NUM_LEDS; ++i) {
                    br[i] = (uint8_t)((xr[i] * inv + br[i] * alpha) >> 8);
                    bg[i] = (uint8_t)((xg[i] * inv + bg[i] * alpha) >> 8);
                    bb[i] = (uint8_t)((xb[i] * inv + bb[i] * alpha) >> 8);
                }
            }
        } else {
            MODES[cur_mode](t_ms, el_ms, dt_ms);
        }

        // Pack into inactive DMA buffer while previous DMA runs
        uint32_t *buf = pio_buf[pio_sel];
        flush_to_pio(buf, (int)cur_bri, (int)g_state.max_led_ma);

        // Wait for previous DMA + WS2812B 120us reset latch (3620 us total = 276 FPS!)
        while (dma_channel_is_busy(dma_chan) || (uint32_t)(time_us_32() - dma_start_us) < 3620u) {
            tight_loop_contents();
        }
        dma_start_us = time_us_32();
        dma_channel_configure(dma_chan, &dma_cfg, &pio0->txf[0], buf, NUM_LEDS, true);
        pio_sel ^= 1;

        fps_n++;
        if (fps_n >= 250) {
            uint32_t dur = now - fps_t;
            g_state.fps_x10 = (dur > 0) ? (fps_n * 10000u) / dur : 0;
            fps_t = now;
            fps_n = 0;
        }
    }
}

void launch_core1() {
    multicore_launch_core1(core1_main);
}

} // namespace whale
