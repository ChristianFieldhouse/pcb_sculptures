#pragma once
#include <cstdint>

namespace whale {

static constexpr int PIN_NUM    = 2;
static constexpr int NUM_LEDS   = 116;
static constexpr int NUM_MODES  = 22;

struct SharedState {
    // Written by Core 0 (HTTP), read by Core 1 (LEDs)
    volatile int32_t  bri;          // 0..255 (default 22)
    volatile int32_t  max_led_ma;   // 50..3000 (default 350)
    volatile int32_t  mode_sec;     // 5..300 (default 20)
    volatile int32_t  shuffle;      // 0 or 1 (default 1)
    volatile int32_t  req_mode;     // >=0 to request mode switch, -1 idle
    volatile uint32_t req_next;     // increment to trigger next_mode()

    // Written by Core 1 (LEDs), read by Core 0 (HTTP)
    volatile int32_t  cur_mode;
    volatile uint32_t fps_x10;      // FPS * 10 (e.g. 2778 = 277.8 FPS)
};

extern SharedState g_state;

void init_engine();
void launch_core1();

} // namespace whale
