#include "http_server.hpp"
#include "whale_engine.hpp"
#include "portal_gz.hpp"

#include "pico/stdlib.h"
#include "pico/flash.h"
#include "pico/bootrom.h"
#include "pico/cyw43_arch.h"
#include "lwip/tcp.h"
#include "lwip/pbuf.h"
#include "hardware/flash.h"
#include "pico_fota_bootloader/core.h"

extern uint32_t __FLASH_DOWNLOAD_SLOT_START;

struct FlashWriteReq {
    uint8_t *src;
    uint32_t off;
    uint32_t len;
    bool erase_sector;
    int rc;
};

static void do_flash_commit(void *) { pfb_firmware_commit(); }
static void do_flash_mark(void *p) {
    if (*(bool *)p) pfb_mark_download_slot_as_valid();
    else pfb_mark_download_slot_as_invalid();
}
static void do_flash_write(void *p) {
    FlashWriteReq *r = (FlashWriteReq *)p;
    if (r->erase_sector) {
        uint32_t slot_off = ((uint32_t)&__FLASH_DOWNLOAD_SLOT_START - XIP_BASE) + r->off;
        flash_range_erase(slot_off, FLASH_SECTOR_SIZE);
    }
    r->rc = pfb_write_to_flash_aligned_256_bytes(r->src, r->off, r->len);
}

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <strings.h>

namespace whale {

static char g_ip_str[20] = "0.0.0.0";
static volatile bool g_pending_bootsel = false;
static volatile bool g_pending_fota_reboot = false;
static volatile uint32_t g_http_active_seq = 0;
static volatile int32_t g_cached_rssi = 0;

// ---- Safe Core 0 OTA Flash State (never touches flash inside lwIP IRQ!) ----
struct OtaSession {
    volatile bool active;
    volatile bool need_init;
    volatile bool done_rx;
    volatile bool aborted;
    struct tcp_pcb *pcb;
    uint32_t total_len;
    uint32_t rx_len;
    uint32_t flash_off;
    // 16 KB staging buffer protected by cyw43_arch_lwip_begin/end
    uint8_t  buf[16384];
    uint32_t buf_len;
};
static OtaSession g_ota = {};

struct HttpConn {
    struct tcp_pcb *pcb;
    char hdr[1024];
    uint16_t hdr_len;
    bool is_ota;
    uint16_t idle_ticks;
    // Pending response slice (for large responses if TCP_SND_BUF is momentarily full)
    const uint8_t *tx_ptr;
    size_t tx_rem;
    bool close_after_tx;
};

static int parse_int_param(const char *qs, const char *key, int &out) {
    size_t klen = strlen(key);
    const char *p = qs;
    while (p && *p) {
        if (strncmp(p, key, klen) == 0 && p[klen] == '=') {
            out = atoi(p + klen + 1);
            return 1;
        }
        p = strchr(p, '&');
        if (p) p++;
    }
    return 0;
}

static int format_status_json(char *dst, size_t cap) {
    int32_t rssi = g_cached_rssi;
    uint32_t fps10 = g_state.fps_x10;
    return snprintf(dst, cap,
        "{\"ip\":\"%s\",\"r\":%ld,\"m\":%ld,\"b\":%ld,\"s\":%ld,\"a\":%ld,\"f\":%ld,\"p\":%lu.%lu,\"fw\":\"C++\"}",
        g_ip_str, (long)rssi, (long)g_state.cur_mode, (long)g_state.bri,
        (long)g_state.mode_sec, (long)g_state.max_led_ma, (long)g_state.shuffle,
        (unsigned long)(fps10 / 10), (unsigned long)(fps10 % 10));
}

static void conn_close(HttpConn *c) {
    if (!c) return;
    if (c->is_ota && g_ota.pcb == c->pcb) {
        g_ota.aborted = true;
        g_ota.pcb = nullptr;
    }
    if (c->pcb) {
        tcp_arg(c->pcb, nullptr);
        tcp_recv(c->pcb, nullptr);
        tcp_sent(c->pcb, nullptr);
        tcp_err(c->pcb, nullptr);
        tcp_poll(c->pcb, nullptr, 0);
        if (tcp_close(c->pcb) != ERR_OK) {
            tcp_abort(c->pcb);
        }
        c->pcb = nullptr;
    }
    free(c);
}

static void flush_tx(HttpConn *c) {
    if (!c || !c->pcb || !c->tx_ptr || c->tx_rem == 0) return;
    u16_t avail = tcp_sndbuf(c->pcb);
    if (avail == 0) return;
    // Stream in 1024-byte copied chunks (paced by on_sent ACKs) to avoid PBUF_ROM/burst stalls on CYW43
    size_t chunk = c->tx_rem;
    if (chunk > 1024) chunk = 1024;
    if (chunk > avail) chunk = avail;
    err_t err = tcp_write(c->pcb, c->tx_ptr, (u16_t)chunk, TCP_WRITE_FLAG_COPY);
    if (err == ERR_OK) {
        c->tx_ptr += chunk;
        c->tx_rem -= chunk;
        tcp_output(c->pcb);
    }
}

static void send_simple(HttpConn *c, const char *code, const char *ctype, const char *body, size_t blen, bool ka) {
    char resp[512];
    int hlen = snprintf(resp, sizeof(resp),
        "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %u\r\nConnection: %s\r\n\r\n",
        code, ctype, (unsigned)blen, ka ? "keep-alive" : "close");
    if (blen > 0 && (size_t)hlen + blen <= sizeof(resp)) {
        memcpy(resp + hlen, body, blen);
        tcp_write(c->pcb, resp, (u16_t)(hlen + blen), TCP_WRITE_FLAG_COPY);
    } else {
        tcp_write(c->pcb, resp, (u16_t)hlen, TCP_WRITE_FLAG_COPY);
        if (blen > 0) tcp_write(c->pcb, body, (u16_t)blen, TCP_WRITE_FLAG_COPY);
    }
    tcp_output(c->pcb);
    c->close_after_tx = !ka;
}

static void send_portal_gz(HttpConn *c, bool ka) {
    char hdr[224];
    int hlen = snprintf(hdr, sizeof(hdr),
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Encoding: gzip\r\nContent-Length: %u\r\nConnection: %s\r\n\r\n",
        (unsigned)PORTAL_GZ_LEN, ka ? "keep-alive" : "close");
    tcp_write(c->pcb, hdr, (u16_t)hlen, TCP_WRITE_FLAG_COPY);
    c->tx_ptr = PORTAL_GZ;
    c->tx_rem = PORTAL_GZ_LEN;
    c->close_after_tx = !ka;
    flush_tx(c);
}

static err_t on_sent(void *arg, struct tcp_pcb *, u16_t) {
    HttpConn *c = (HttpConn *)arg;
    if (!c) return ERR_OK;
    if (c->tx_rem > 0) {
        flush_tx(c);
    } else if (c->close_after_tx) {
        conn_close(c);
    }
    return ERR_OK;
}

static err_t on_poll(void *arg, struct tcp_pcb *) {
    HttpConn *c = (HttpConn *)arg;
    if (!c) return ERR_OK;
    if (c->tx_rem > 0) {
        flush_tx(c);
        return ERR_OK;
    }
    c->idle_ticks++;
    // Close idle Keep-Alive sockets after ~15s (poll every 2s -> 8 ticks)
    if (!c->is_ota && c->idle_ticks >= 8) {
        conn_close(c);
    }
    return ERR_OK;
}

static void on_err(void *arg, err_t) {
    HttpConn *c = (HttpConn *)arg;
    if (!c) return;
    if (c->is_ota && g_ota.pcb == c->pcb) {
        g_ota.aborted = true;
        g_ota.pcb = nullptr;
    }
    c->pcb = nullptr; // lwIP already freed pcb
    free(c);
}

static err_t on_recv(void *arg, struct tcp_pcb *pcb, struct pbuf *p, err_t err) {
    HttpConn *c = (HttpConn *)arg;
    if (!c) { if (p) pbuf_free(p); return ERR_OK; }
    if (!p || err != ERR_OK) {
        if (p) pbuf_free(p);
        conn_close(c);
        return ERR_OK;
    }
    c->idle_ticks = 0;

    // If this connection is streaming an OTA binary, append to g_ota.buf
    if (c->is_ota) {
        if (g_ota.aborted || !g_ota.active || g_ota.pcb != pcb) {
            pbuf_free(p);
            conn_close(c);
            return ERR_OK;
        }
        if (g_ota.buf_len + p->tot_len > sizeof(g_ota.buf)) {
            // Backpressure: ask lwIP to redeliver once Core 0 drains flash buffer!
            return ERR_MEM;
        }
        pbuf_copy_partial(p, g_ota.buf + g_ota.buf_len, p->tot_len, 0);
        g_ota.buf_len += p->tot_len;
        g_ota.rx_len  += p->tot_len;
        if (g_ota.rx_len >= g_ota.total_len) {
            g_ota.done_rx = true;
        }
        pbuf_free(p);
        // Note: tcp_recved() is called by Core 0 after draining to flash!
        return ERR_OK;
    }

    // Normal HTTP request header accumulation
    u16_t space = (u16_t)(sizeof(c->hdr) - 1 - c->hdr_len);
    u16_t take = p->tot_len < space ? p->tot_len : space;
    pbuf_copy_partial(p, c->hdr + c->hdr_len, take, 0);
    c->hdr_len += take;
    c->hdr[c->hdr_len] = '\0';

    char *hdr_end = strstr(c->hdr, "\r\n\r\n");
    if (!hdr_end) {
        tcp_recved(pcb, p->tot_len);
        pbuf_free(p);
        if (c->hdr_len >= sizeof(c->hdr) - 1) conn_close(c);
        return ERR_OK;
    }

    size_t hdr_bytes = (size_t)(hdr_end - c->hdr) + 4;
    size_t body_in_hdr = c->hdr_len - hdr_bytes;

    // Parse request line: METHOD /path?qs HTTP/1.1
    char method[8] = {}, uri[160] = {};
    sscanf(c->hdr, "%7s %159s", method, uri);
    char *qs = strchr(uri, '?');
    if (qs) { *qs = '\0'; qs++; }

    bool ka = true;
    uint32_t clen = 0;
    const char *lp = strstr(c->hdr, "\r\n");
    while (lp && lp < hdr_end) {
        lp += 2;
        if (strncasecmp(lp, "Content-Length:", 15) == 0) {
            clen = (uint32_t)strtoul(lp + 15, nullptr, 10);
        } else if (strncasecmp(lp, "Connection:", 11) == 0) {
            if (strstr(lp, "close") && strstr(lp, "close") < strstr(lp, "\r\n")) ka = false;
        }
        lp = strstr(lp, "\r\n");
    }

    // ---- Route Dispatch ----
    if (strcmp(uri, "/api/ota") == 0 && strcmp(method, "POST") == 0) {
        g_http_active_seq = g_http_active_seq + 1;
        if (g_ota.active || clen == 0 || clen > 900000) {
            tcp_recved(pcb, p->tot_len);
            pbuf_free(p);
            send_simple(c, "400 Bad Request", "text/plain", "OTA busy or invalid size", 24, false);
            return ERR_OK;
        }
        memset(&g_ota, 0, sizeof(g_ota));
        g_ota.active    = true;
        g_ota.need_init = true;
        g_ota.pcb       = pcb;
        g_ota.total_len = clen;
        c->is_ota       = true;
        // Copy any body bytes that arrived in the same packet as the HTTP headers
        u16_t hdr_in_this_p = (u16_t)(hdr_bytes - (c->hdr_len - take));
        u16_t body_in_this_p = (p->tot_len > hdr_in_this_p) ? (u16_t)(p->tot_len - hdr_in_this_p) : 0;
        if (body_in_this_p > 0 && body_in_this_p <= sizeof(g_ota.buf)) {
            pbuf_copy_partial(p, g_ota.buf, body_in_this_p, hdr_in_this_p);
            g_ota.buf_len = body_in_this_p;
            g_ota.rx_len  = body_in_this_p;
            if (g_ota.rx_len >= g_ota.total_len) g_ota.done_rx = true;
        }
        tcp_recved(pcb, hdr_in_this_p);
        pbuf_free(p);
        return ERR_OK;
    }

    tcp_recved(pcb, p->tot_len);
    pbuf_free(p);
    c->hdr_len = 0; // Ready for next Keep-Alive request!

    if (strcmp(uri, "/") == 0 && strcmp(method, "GET") == 0) {
        g_http_active_seq = g_http_active_seq + 1;
        send_portal_gz(c, ka);
    } else if (strcmp(uri, "/api/status") == 0) {
        char j[160];
        int n = format_status_json(j, sizeof(j));
        send_simple(c, "200 OK", "application/json", j, (size_t)n, ka);
    } else if (strcmp(uri, "/api/control") == 0) {
        g_http_active_seq = g_http_active_seq + 1;
        if (qs) {
            int v;
            if (parse_int_param(qs, "bri", v))     g_state.bri        = v < 0 ? 0 : (v > 255 ? 255 : v);
            if (parse_int_param(qs, "sec", v))     g_state.mode_sec   = v < 5 ? 5 : (v > 300 ? 300 : v);
            if (parse_int_param(qs, "max_ma", v))  g_state.max_led_ma = v < 50 ? 50 : (v > 3000 ? 3000 : v);
            if (parse_int_param(qs, "shuffle", v)) g_state.shuffle    = (v != 0) ? 1 : 0;
            if (parse_int_param(qs, "mode", v))    g_state.req_mode   = v % NUM_MODES;
            if (parse_int_param(qs, "next", v))    g_state.req_next   = g_state.req_next + 1;
        }
        char j[160];
        int n = format_status_json(j, sizeof(j));
        send_simple(c, "200 OK", "application/json", j, (size_t)n, ka);
    } else if (strcmp(uri, "/favicon.ico") == 0) {
        send_simple(c, "204 No Content", "image/x-icon", "", 0, ka);
    } else if (strcmp(uri, "/api/bootsel") == 0 && strcmp(method, "POST") == 0) {
        g_http_active_seq = g_http_active_seq + 1;
        send_simple(c, "200 OK", "text/plain", "Rebooting to USB BOOTSEL...", 27, false);
        g_pending_bootsel = true;
    } else {
        send_simple(c, "404 Not Found", "text/plain", "Not found", 9, false);
    }
    return ERR_OK;
}

static err_t on_accept(void *, struct tcp_pcb *newpcb, err_t err) {
    if (err != ERR_OK || !newpcb) return ERR_VAL;
    HttpConn *c = (HttpConn *)calloc(1, sizeof(HttpConn));
    if (!c) { tcp_abort(newpcb); return ERR_MEM; }
    c->pcb = newpcb;
    tcp_nagle_disable(newpcb); // Instant ~3ms responses!
    tcp_arg(newpcb, c);
    tcp_recv(newpcb, on_recv);
    tcp_sent(newpcb, on_sent);
    tcp_err(newpcb, on_err);
    tcp_poll(newpcb, on_poll, 4); // every 2s
    return ERR_OK;
}

uint32_t http_active_seq() {
    return g_http_active_seq;
}

bool http_ota_active() {
    return g_ota.active || g_pending_fota_reboot || g_pending_bootsel;
}

void http_set_rssi(int32_t rssi) {
    g_cached_rssi = rssi;
}

void http_server_start(const char *ip_str) {
    snprintf(g_ip_str, sizeof(g_ip_str), "%s", ip_str);
    cyw43_arch_lwip_begin();
    struct tcp_pcb *pcb = tcp_new_ip_type(IPADDR_TYPE_ANY);
    if (pcb) {
        tcp_bind(pcb, IP_ANY_TYPE, 80);
        pcb = tcp_listen_with_backlog(pcb, 8);
        tcp_accept(pcb, on_accept);
    }
    cyw43_arch_lwip_end();
}

void http_server_tick() {
    if (g_pending_bootsel) {
        sleep_ms(250);
        reset_usb_boot(0, 0);
    }
    if (g_pending_fota_reboot) {
        sleep_ms(300);
        pfb_perform_update();
    }
    if (!g_ota.active) return;

    if (g_ota.aborted) {
        g_ota.active = false;
        return;
    }

    if (g_ota.need_init) {
        g_ota.need_init = false;
        printf("[OTA] Starting sector-by-sector download (%lu bytes)...\n", (unsigned long)g_ota.total_len);
    }

    // Drain 256-byte aligned blocks to flash, erasing each 4 KB sector on demand via flash_safe_execute!
    uint8_t page[1024];
    uint32_t to_write = 0;
    uint32_t raw_consumed = 0;
    bool finish = false;

    cyw43_arch_lwip_begin();
    if (g_ota.buf_len >= 256) {
        to_write = (g_ota.buf_len / 256) * 256;
        if (to_write > sizeof(page)) to_write = sizeof(page);
        uint32_t rem_in_sec = FLASH_SECTOR_SIZE - (g_ota.flash_off % FLASH_SECTOR_SIZE);
        if (to_write > rem_in_sec) to_write = rem_in_sec;
        memcpy(page, g_ota.buf, to_write);
        memmove(g_ota.buf, g_ota.buf + to_write, g_ota.buf_len - to_write);
        g_ota.buf_len -= to_write;
        raw_consumed = to_write;
    } else if (g_ota.done_rx && g_ota.buf_len > 0) {
        raw_consumed = g_ota.buf_len;
        memset(page, 0xFF, 256);
        memcpy(page, g_ota.buf, raw_consumed);
        g_ota.buf_len = 0;
        to_write = 256;
    }
    if (g_ota.done_rx && g_ota.buf_len == 0) {
        finish = true;
    }
    cyw43_arch_lwip_end();

    if (to_write > 0) {
        FlashWriteReq req = { page, g_ota.flash_off, to_write, (g_ota.flash_off % FLASH_SECTOR_SIZE) == 0, -1 };
        int fse = flash_safe_execute(do_flash_write, &req, 5000);
        int rc = (fse == PICO_OK) ? req.rc : fse;
        g_ota.flash_off += to_write;
        if ((g_ota.flash_off % 65536) < to_write) {
            printf("[OTA] Flashed %lu / %lu bytes\n", (unsigned long)g_ota.flash_off, (unsigned long)g_ota.total_len);
        }
        cyw43_arch_lwip_begin();
        if (g_ota.pcb && raw_consumed > 0) {
            tcp_recved(g_ota.pcb, (u16_t)raw_consumed);
        }
        cyw43_arch_lwip_end();
        if (rc != 0) {
            printf("[OTA] Flash write error rc=%d at off=%lu\n", rc, (unsigned long)g_ota.flash_off);
            cyw43_arch_lwip_begin();
            if (g_ota.pcb) {
                HttpConn *c = (HttpConn *)g_ota.pcb->callback_arg;
                if (c) send_simple(c, "500 Internal Server Error", "text/plain", "Flash write error", 17, false);
            }
            cyw43_arch_lwip_end();
            g_ota.active = false;
            return;
        }
    }

    if (finish) {
        printf("[OTA] Received %lu bytes (aligned %lu), verifying SHA-256...\n",
               (unsigned long)g_ota.rx_len, (unsigned long)g_ota.flash_off);
        int sha_rc = pfb_firmware_sha256_check(g_ota.flash_off);
        bool valid = (sha_rc == 0);
        flash_safe_execute(do_flash_mark, &valid, 5000);

        char msg[96];
        if (sha_rc == 0) {
            int n = snprintf(msg, sizeof(msg), "OTA OK (%lu bytes, SHA-256 verified) -> rebooting!", (unsigned long)g_ota.rx_len);
            cyw43_arch_lwip_begin();
            if (g_ota.pcb) {
                HttpConn *c = (HttpConn *)g_ota.pcb->callback_arg;
                if (c) send_simple(c, "200 OK", "text/plain", msg, (size_t)n, false);
            }
            cyw43_arch_lwip_end();
            printf("[OTA] %s\n", msg);
            g_ota.active = false;
            g_pending_fota_reboot = true;
        } else {
            int n = snprintf(msg, sizeof(msg), "OTA FAILED: SHA-256 mismatch (rc=%d)", sha_rc);
            cyw43_arch_lwip_begin();
            if (g_ota.pcb) {
                HttpConn *c = (HttpConn *)g_ota.pcb->callback_arg;
                if (c) send_simple(c, "400 Bad Request", "text/plain", msg, (size_t)n, false);
            }
            cyw43_arch_lwip_end();
            printf("[OTA] %s\n", msg);
            g_ota.active = false;
        }
    }
}

} // namespace whale
