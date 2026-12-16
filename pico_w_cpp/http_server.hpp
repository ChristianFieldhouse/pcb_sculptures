#pragma once
#include <cstdint>

namespace whale {

void http_server_start(const char *ip_str);
// Call periodically from Core 0 main() loop to flush flash writes & OTA/BOOTSEL reboots safely outside lwIP IRQ
void http_server_tick();
// Monotonic counter incremented on active user HTTP requests (page load, control, OTA, bootsel)
uint32_t http_active_seq();
// True while an OTA upload is actively streaming or flashing
bool http_ota_active();
// Update cached Wi-Fi RSSI from Core 0 main loop (avoids re-entrant CYW43 ioctl inside lwIP IRQ)
void http_set_rssi(int32_t rssi);

} // namespace whale
