#include "whale_engine.hpp"
#include "http_server.hpp"
#if __has_include("wifi_config.hpp")
#include "wifi_config.hpp"
#else
#include "wifi_config.example.hpp"
#endif

#include "pico/stdlib.h"
#include "pico/flash.h"
#include "pico/cyw43_arch.h"
#include "lwip/netif.h"
#include "lwip/apps/mdns.h"
#include "pico_fota_bootloader/core.h"

#include <cstdio>

static void do_commit(void *) { pfb_firmware_commit(); }

static void srv_txt(struct mdns_service *service, void *) {
    mdns_resp_add_service_txtitem(service, "path=/", 6);
}

int main() {
    stdio_init_all();

    // 1. Start Core 1 LED engine IMMEDIATELY (whale lights up in <50ms, even without Wi-Fi!)
    whale::init_engine();
    whale::launch_core1();

    if (pfb_is_after_firmware_update()) {
        printf("[BOOT] Running freshly OTA-updated C++ firmware!\n");
    } else if (pfb_is_after_rollback()) {
        printf("[BOOT] WARNING: Rolled back to previous working firmware!\n");
    }

    // 2. Initialize CYW43 Wi-Fi on Core 0
    if (cyw43_arch_init()) {
        printf("[WIFI] cyw43_arch_init failed!\n");
        while (true) sleep_ms(1000);
    }
    cyw43_arch_enable_sta_mode();
    // Disable Wi-Fi power saving while active for ~2-5ms HTTP latency;
    // switches automatically to CYW43_DEFAULT_PM (PM2) when LEDs are off & idle.
    cyw43_wifi_pm(&cyw43_state, CYW43_NONE_PM);

    // Set DHCP hostname before connecting
    cyw43_arch_lwip_begin();
    netif_set_hostname(&cyw43_state.netif[CYW43_ITF_STA], HOSTNAME);
    cyw43_arch_lwip_end();

    bool server_started = false;
    bool committed = false;
    bool idle_pm = false;
    bool wake_pending = false;
    uint32_t last_try = 0;
    uint32_t last_blink = 0;
    uint32_t last_rssi = 0;
    uint32_t active_until_ms = 0;
    uint32_t wake_at_ms = 0;
    uint32_t last_seen_http_seq = whale::http_active_seq();
    bool led_on = true;
    cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 1);
    static constexpr uint32_t IDLE_GRACE_MS = 15000;
    static constexpr uint32_t WAKE_SETTLE_MS = 150;

    printf("[WIFI] Connecting to '%s'...\n", WIFI_SSID);
    while (true) {
        whale::http_server_tick();

        uint32_t now = to_ms_since_boot(get_absolute_time());
        int link = cyw43_tcpip_link_status(&cyw43_state, CYW43_ITF_STA);

        if (link == CYW43_LINK_UP) {
            if (!server_started) {
                const ip4_addr_t *ip = netif_ip4_addr(&cyw43_state.netif[CYW43_ITF_STA]);
                char ip_str[20];
                snprintf(ip_str, sizeof(ip_str), "%s", ip4addr_ntoa(ip));
                printf("[WIFI] Connected! IP: %s | http://%s.local/\n", ip_str, HOSTNAME);

                // Start native lwIP mDNS responder (http://whale.local/)
                cyw43_arch_lwip_begin();
                mdns_resp_init();
                mdns_resp_add_netif(&cyw43_state.netif[CYW43_ITF_STA], HOSTNAME);
                mdns_resp_add_service(&cyw43_state.netif[CYW43_ITF_STA], "Polyhedron Whale",
                                      "_http", DNSSD_PROTO_TCP, 80, srv_txt, nullptr);
                cyw43_arch_lwip_end();

                whale::http_server_start(ip_str);
                server_started = true;
            }
            if (!committed) {
                if (pfb_is_after_firmware_update()) {
                    printf("[BOOT] Committing newly OTA-updated firmware...\n");
                    int rc = flash_safe_execute(do_commit, nullptr, 5000);
                    printf("[BOOT] Commit rc=%d\n", rc);
                }
                committed = true;
            }
        } else {
            if (last_try == 0 || (now - last_try) > 15000) {
                last_try = now;
                printf("[WIFI] Connecting (link=%d)...\n", link);
                cyw43_arch_wifi_connect_async(WIFI_SSID, WIFI_PASS, CYW43_AUTH_WPA2_AES_PSK);
            }
        }

        // Adaptive Wi-Fi power management:
        // Keep CYW43_NONE_PM while LEDs are on, during OTA, or for 15s after active web control;
        // drop to CYW43_DEFAULT_PM (PM2) and turn off onboard LED blink once idle with LEDs off.
        uint32_t seq = whale::http_active_seq();
        bool new_http = (seq != last_seen_http_seq);
        if (new_http) {
            last_seen_http_seq = seq;
            active_until_ms = now + IDLE_GRACE_MS;
        }
        bool force_active = (whale::g_state.bri > 0) || whale::http_ota_active() || (link != CYW43_LINK_UP);
        if (force_active && !new_http && !idle_pm) {
            // Keep grace window fresh while active so turning off always gets a clean 15s window
            active_until_ms = now + IDLE_GRACE_MS;
        }
        if (idle_pm) {
            if (!wake_pending && (force_active || new_http)) {
                if (link != CYW43_LINK_UP) {
                    wake_at_ms = now;
                } else {
                    // Wait 150ms (inside PM2's 200ms awake window) so the waking HTTP response finishes cleanly
                    wake_at_ms = now + WAKE_SETTLE_MS;
                }
                wake_pending = true;
            }
            if (wake_pending && ((int32_t)(now - wake_at_ms) >= 0)) {
                wake_pending = false;
                idle_pm = false;
                cyw43_wifi_pm(&cyw43_state, CYW43_NONE_PM);
                led_on = true;
                last_blink = now;
                last_rssi = 0; // refresh RSSI promptly
                cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 1);
                printf("[PWR] Active mode (Wi-Fi NO_POWERSAVE)\n");
            }
        } else {
            bool grace_active = ((int32_t)(active_until_ms - now) > 0);
            if (!force_active && !grace_active) {
                idle_pm = true;
                wake_pending = false;
                led_on = false;
                cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 0);
                cyw43_wifi_pm(&cyw43_state, CYW43_DEFAULT_PM);
                printf("[PWR] Idle power-save mode (Wi-Fi PM2)\n");
            }
        }

        if (!idle_pm && link == CYW43_LINK_UP && (last_rssi == 0 || (now - last_rssi) > 2000)) {
            last_rssi = now;
            int32_t rssi = 0;
            if (cyw43_wifi_get_rssi(&cyw43_state, &rssi) == 0) {
                whale::http_set_rssi(rssi);
            }
        }

        if (!idle_pm && (now - last_blink > 1000)) {
            last_blink = now;
            led_on = !led_on;
            cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, led_on ? 1 : 0);
        }
        sleep_ms((idle_pm && !wake_pending) ? 50 : 2);
    }
}
