// wifi_link.h — WiFi AP（SSID = DEVICE_NAME，固定 IP）、HTTP（/files 下載）、精簡 WebSocket 伺服器（binary record）。
// v8 起沒有觀眾：WiFi 只服務 MCC（第二條連線收不到資料，送指令回 DENIED）。
// 全部只用 ESP32 Arduino core 內建的函式庫。WiFi 何時開關見 link.h linkStatusStep（link mode）。
#pragma once
#include <WiFi.h>
#include <WebServer.h>
#include <SHA1Builder.h>
#include <base64.h>
#include <lwip/sockets.h>

#define WS_MAX 2               // MCC＋一條備用（MCC 重連時舊連線還沒逾時）
struct WsClient {
  NetworkClient c;
  bool open, upgraded, mcc;
  uint8_t rx[512];
  uint16_t rxLen;
  char key[32];                // 握手中讀到的 Sec-WebSocket-Key
  uint32_t lastRx;
  Parser parser;
} g_ws[WS_MAX];
uint8_t g_wsMcc;               // 取得 MCC 身分的連線（1..WS_MAX），0 = 無
int8_t g_wifiTx;               // 目前的發射功率（0.25 dBm）

const IPAddress AP_IP(NET_AP_IP);   // protocol.yaml network.ap_ip
WebServer g_http(NET_HTTP_PORT);
NetworkServer g_wsServer(NET_WS_PORT);
RingbufHandle_t g_wsRing;      // 項目 = [目標][record]；目標 bit7 = 送 MCC，否則為連線編號

void handleRecord(uint8_t link, const uint8_t* f);   // link.h

// emit() 呼叫：只放進佇列，實際送出在 link task，飛行 task 不會被網路卡住
void wsPush(const uint8_t* f, size_t n, uint8_t dest, uint8_t client) {
  uint8_t item[FRAME_MAX + 1];
  item[0] = client ? client : 0x80;
  memcpy(item + 1, f, n);
  xRingbufferSend(g_wsRing, item, n + 1, 0);   // 滿了就丟（遙測只保留最新值）
}

void wsClose(uint8_t i, bool report = true) {
  WsClient& w = g_ws[i];
  if (w.mcc) { g_wsMcc = 0; if (report) raiseError(E_MCC_LOST); }
  w.c.stop();
  w.open = w.upgraded = w.mcc = false;
  w.rxLen = 0;
  w.key[0] = 0;
}

bool wsSend(uint8_t i, const uint8_t* f, size_t n) {   // 非阻塞；送不完就關閉連線
  uint8_t buf[FRAME_MAX + 4];
  size_t h = 2;
  buf[0] = 0x82;   // FIN + binary
  if (n < 126) buf[1] = n;
  else { buf[1] = 126; buf[2] = n >> 8; buf[3] = n & 0xFF; h = 4; }
  memcpy(buf + h, f, n);
  int sent = send(g_ws[i].c.fd(), buf, h + n, MSG_DONTWAIT);
  if (sent == (int)(h + n)) return true;
  wsClose(i);
  return false;
}

// 逐行讀取 HTTP 升級請求（手機瀏覽器的請求常超過 rx 大小，不能整包暫存），空行時回 101
void wsHandshake(uint8_t i) {
  WsClient& w = g_ws[i];
  for (;;) {
    uint8_t* e = (uint8_t*)memchr(w.rx, '\n', w.rxLen);
    if (!e) { if (w.rxLen >= sizeof w.rx - 1) wsClose(i); return; }   // 單行超過 rx：不合理，關閉
    size_t len = e - w.rx + 1;
    *e = 0;
    if (e > w.rx && e[-1] == '\r') e[-1] = 0;
    char* line = (char*)w.rx;
    if (!*line) { memmove(w.rx, w.rx + len, w.rxLen - len); w.rxLen -= len; break; }   // 空行 = 標頭結束
    if (!strncasecmp(line, "Sec-WebSocket-Key:", 18)) {
      char* k = line + 18;
      while (*k == ' ') k++;
      strlcpy(w.key, k, sizeof w.key);
    }
    memmove(w.rx, w.rx + len, w.rxLen - len);
    w.rxLen -= len;
  }
  if (!w.key[0]) { wsClose(i); return; }
  String key = String(w.key) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  SHA1Builder sha;
  uint8_t digest[20];
  sha.begin();
  sha.add((const uint8_t*)key.c_str(), key.length());
  sha.calculate();
  sha.getBytes(digest);
  String resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
                base64::encode(digest, 20) + "\r\n\r\n";
  w.c.write((const uint8_t*)resp.c_str(), resp.length());
  w.upgraded = true;
  w.rxLen = 0;
}

// 解析 client → server 的 frame（一律有 mask）
void wsFrames(uint8_t i) {
  WsClient& w = g_ws[i];
  while (w.rxLen >= 2) {
    uint8_t op = w.rx[0] & 0x0F;
    size_t len = w.rx[1] & 0x7F, h = 2;
    if (len == 126) { if (w.rxLen < 4) return; len = w.rx[2] << 8 | w.rx[3]; h = 4; }
    else if (len == 127 || !(w.rx[1] & 0x80)) { wsClose(i); return; }
    if (h + 4 + len > sizeof w.rx) { wsClose(i); return; }
    if (w.rxLen < h + 4 + len) return;
    uint8_t* mask = w.rx + h;
    uint8_t* p = mask + 4;
    for (size_t k = 0; k < len; k++) p[k] ^= mask[k & 3];
    if (op == 0x2) {
      for (size_t k = 0; k < len; k++)
        if (w.parser.feed(p[k])) handleRecord(i + 1, w.parser.buf);
    } else if (op == 0x8) { wsClose(i); return; }
    else if (op == 0x9) {   // ping → pong
      uint8_t pong[2] = {0x8A, 0};
      send(w.c.fd(), pong, 2, MSG_DONTWAIT);
    }
    if (!w.open) return;   // handleRecord 可能關閉連線
    size_t used = h + 4 + len;
    memmove(w.rx, w.rx + used, w.rxLen - used);
    w.rxLen -= used;
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
bool downloadAllowed() {
  uint8_t s = g_state;
  return s == STATE_IDLE || s == STATE_STANDBY || s == STATE_LANDED || s == STATE_RECOVERED || s == STATE_COMPLETE;
}

bool safeName(const String& n) {   // 只允許任務檔名，避免讀到其他路徑
  if (n.isEmpty() || n.length() > 30 || n.indexOf("..") >= 0) return false;
  for (char ch : n) if (!isalnum(ch) && ch != '.' && ch != '_' && ch != '-') return false;
  return true;
}

void httpFiles() {   // GET /files：每行「檔名 大小」
  if (!g_sdOk) { g_http.send(503, "text/plain", "no sd"); return; }
  String out;
  sdLock();
  File dir = SD.open(MISSION_DIR);
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) out += String(f.name()) + " " + f.size() + "\n";
  sdUnlock();
  g_http.send(200, "text/plain", out);
}

void httpFile() {   // GET /files/<name>
  String uri = g_http.uri();
  String name = uri.substring(7);
  if (!uri.startsWith("/files/") || !safeName(name)) { g_http.send(404, "text/plain", "not found"); return; }
  if (!downloadAllowed() || !g_sdOk) { g_http.send(503, "text/plain", "busy"); return; }
  String path = String(MISSION_DIR "/") + name;
  sdLock();
  File f = SD.open(path, FILE_READ);
  size_t size = f ? f.size() : 0;
  sdUnlock();
  if (!f) { g_http.send(404, "text/plain", "not found"); return; }
  g_http.setContentLength(size);
  g_http.sendHeader("Content-Disposition", "attachment; filename=" + name);
  g_http.send(200, "application/octet-stream", "");
  uint8_t buf[1024];
  for (size_t done = 0; done < size;) {
    sdLock();
    size_t n = f.read(buf, sizeof buf);
    sdUnlock();
    if (!n || g_http.client().write(buf, n) != n) break;
    done += n;
  }
  sdLock();
  f.close();
  sdUnlock();
}

// ---------------------------------------------------------------------------
// AP：依 link mode 開關（serial 連線中或 HIL 任務時關閉）
// ---------------------------------------------------------------------------
void wifiTxStep() {   // 發射功率：BOOST 到 LANDED 前用 WIFI_TX_FLIGHT（只有展示時連線），其餘 WIFI_TX_GROUND
  bool flight = g_state >= STATE_BOOST && g_state < STATE_LANDED;
  int8_t tx = flight ? PV(WIFI_TX_FLIGHT) : PV(WIFI_TX_GROUND);
  if (tx != g_wifiTx && WiFi.setTxPower((wifi_power_t)tx)) g_wifiTx = tx;
}

void wifiStart() {
  WiFi.mode(WIFI_AP);
  WiFi.softAPConfig(AP_IP, AP_IP, IPAddress(255, 255, 255, 0));
  WiFi.softAP(DEVICE_NAME, WIFI_PASSWORD, WIFI_CHANNEL, 0, WS_MAX);
  g_wifiTx = 0;
  wifiTxStep();
  g_http.begin();
  g_wsServer.begin();
  g_wifiOn = true;
}

void wifiStop() {
  g_wifiOn = false;
  for (uint8_t i = 0; i < WS_MAX; i++) if (g_ws[i].open) wsClose(i, false);   // 主動關閉，不算 MCC 斷線
  g_wsServer.end();
  g_http.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_OFF);
}

void wifiInit() {   // 只註冊路由；AP 由 linkStatusStep 開啟
  g_wsRing = xRingbufferCreate(WS_RING_BYTES, RINGBUF_TYPE_NOSPLIT);
  g_http.on("/files", httpFiles);
  g_http.onNotFound(httpFile);   // /files/<name> → 下載，其他 404
}

// link task 每圈呼叫
void wifiLoop(uint32_t now) {
  size_t n;
  uint8_t* item;
  if (!g_wifiOn) {   // 清掉殘留佇列
    while ((item = (uint8_t*)xRingbufferReceive(g_wsRing, &n, 0))) vRingbufferReturnItem(g_wsRing, item);
    return;
  }
  wifiTxStep();
  g_http.handleClient();

  NetworkClient nc = g_wsServer.accept();
  if (nc) {
    uint8_t i = 0;
    while (i < WS_MAX && g_ws[i].open) i++;
    if (i < WS_MAX) {
      g_ws[i].c = nc;
      g_ws[i].c.setNoDelay(true);
      g_ws[i].open = true;
      g_ws[i].lastRx = now;
    } else nc.stop();
  }

  for (uint8_t i = 0; i < WS_MAX; i++) {
    WsClient& w = g_ws[i];
    if (!w.open) continue;
    if (!w.c.connected()) { wsClose(i); continue; }
    int avail = w.c.available();
    if (avail > 0) {
      w.rxLen += w.c.read(w.rx + w.rxLen, min((int)(sizeof w.rx - 1 - w.rxLen), avail));
      w.lastRx = now;
      w.upgraded ? wsFrames(i) : wsHandshake(i);
    }
    if (w.open && w.mcc && now - w.lastRx > 10000) wsClose(i);   // MCC 10 s 無資料 → 釋放 MCC 身分
  }

  while ((item = (uint8_t*)xRingbufferReceive(g_wsRing, &n, 0))) {
    uint8_t t = item[0];
    for (uint8_t i = 0; i < WS_MAX; i++) {
      WsClient& w = g_ws[i];
      if (!w.open || !w.upgraded) continue;
      bool want = (t & 0x80) ? w.mcc : t == i + 1;
      if (want) wsSend(i, item + 1, n - 1);
    }
    vRingbufferReturnItem(g_wsRing, item);
  }
}

bool wsAnyClient() {
  for (uint8_t i = 0; i < WS_MAX; i++) if (g_ws[i].open && g_ws[i].upgraded) return true;
  return false;
}
