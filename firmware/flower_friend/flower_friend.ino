// «Цветочный друг» — прошивка ESP32 (NodeMCU ESP-32S)
//
// Подключение:
//   Датчик влажности: S → GPIO34, «+» → GPIO25 (питание только на время замера), «−» → GND
//   OLED SSD1306 I2C: VDD → 3V3, GND → GND, SCK → GPIO22, SDA → GPIO21
//   Светодиод: длинная ножка через 220 Ом → GPIO4, короткая → GND
//
// Библиотеки (Arduino IDE → Library Manager): «Adafruit SSD1306», «Adafruit GFX Library».
// Плата: «ESP32 Dev Module» (пакет esp32 by Espressif).

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include "config.h"

// ---------- пины ----------
const int PIN_SENSOR = 34;
const int PIN_SENSOR_PWR = 25;
const int PIN_LED = 4;
const int PIN_SDA = 21;
const int PIN_SCL = 22;

// ---------- дисплей ----------
Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool displayOk = false;

// ---------- состояние ----------
enum Status { ST_DRY, ST_OK, ST_WET };
Status status = ST_OK;
int moisture = -1;     // %
int rawValue = 0;
int thDry = DEFAULT_DRY;
int thWet = DEFAULT_WET;
bool gotServerConfig = false;
bool lastSendOk = false;
unsigned long lastUsbMsg = 0;   // когда мост на ПК последний раз прислал данные
String serialLine;
const int HYSTERESIS = 3;

unsigned long lastMeasure = 0;
unsigned long lastSend = 0;
unsigned long lastBlink = 0;
bool ledOn = false;

WebServer web(80);

// ---------- датчик (D1, D7) ----------
int readRaw() {
  digitalWrite(PIN_SENSOR_PWR, HIGH);   // включаем питание только на время замера
  delay(50);                            // даём датчику стабилизироваться
  long sum = 0;
  const int N = 16;
  for (int i = 0; i < N; i++) {
    sum += analogRead(PIN_SENSOR);
    delay(5);
  }
  digitalWrite(PIN_SENSOR_PWR, LOW);    // выключаем — меньше коррозии
  return sum / N;
}

int rawToPercent(int raw) {
  long p = (long)(raw - RAW_DRY) * 100 / (RAW_WET - RAW_DRY);
  if (p < 0) p = 0;
  if (p > 100) p = 100;
  return (int)p;
}

// ---------- состояние с гистерезисом (D2) ----------
Status computeStatus(int m, Status prev) {
  if (prev == ST_DRY && m < thDry + HYSTERESIS) return ST_DRY;
  if (prev == ST_WET && m > thWet - HYSTERESIS) return ST_WET;
  if (m < thDry) return ST_DRY;
  if (m > thWet) return ST_WET;
  return ST_OK;
}

const char* statusCode(Status s) { return s == ST_DRY ? "dry" : s == ST_WET ? "wet" : "ok"; }

// ---------- экран (D3) ----------
void drawFace(int cx, int cy, Status s) {
  display.drawCircle(cx, cy, 12, SSD1306_WHITE);
  display.fillCircle(cx - 4, cy - 3, 2, SSD1306_WHITE);
  display.fillCircle(cx + 4, cy - 3, 2, SSD1306_WHITE);
  if (s == ST_OK) {
    // улыбка: середина ниже краёв
    for (int x = -5; x <= 5; x++) display.drawPixel(cx + x, cy + 7 - (x * x) / 8, SSD1306_WHITE);
  } else if (s == ST_DRY) {
    // грусть: середина выше краёв
    for (int x = -5; x <= 5; x++) display.drawPixel(cx + x, cy + 4 + (x * x) / 8, SSD1306_WHITE);
  } else {
    // «о» — удивление
    display.drawCircle(cx, cy + 5, 2, SSD1306_WHITE);
  }
}

void drawScreen() {
  if (!displayOk) return;
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);

  // статус
  display.setTextSize(2);
  display.setCursor(0, 0);
  if (status == ST_DRY) display.print("WATER ME!");
  else if (status == ST_WET) display.print("TOO WET");
  else display.print("I'M OK :)");

  // проценты
  display.setTextSize(2);
  display.setCursor(0, 22);
  if (moisture >= 0) { display.print(moisture); display.print("%"); }
  else display.print("--%");

  drawFace(110, 30, status);

  // шкала с отметками порогов
  const int bx = 0, by = 46, bw = 128, bh = 8;
  display.drawRect(bx, by, bw, bh, SSD1306_WHITE);
  if (moisture > 0) display.fillRect(bx + 1, by + 1, (bw - 2) * moisture / 100, bh - 2, SSD1306_WHITE);
  int xd = bx + bw * thDry / 100, xw = bx + bw * thWet / 100;
  display.drawFastVLine(xd, by - 2, 2, SSD1306_WHITE);
  display.drawFastVLine(xw, by - 2, 2, SSD1306_WHITE);

  // строка связи
  display.setTextSize(1);
  display.setCursor(0, 57);
#if USE_WIFI
  if (WiFi.status() != WL_CONNECTED) display.print("offline");
  else display.print(lastSendOk ? "online" : "wifi ok");
#else
  // мост на ПК присылает пороги после каждого замера — значит, связь есть
  display.print(lastUsbMsg && millis() - lastUsbMsg < 15000 ? "usb online" : "usb wait");
#endif
  display.setCursor(64, 57);
  display.print("norm ");
  display.print(thDry);
  display.print("-");
  display.print(thWet);

  display.display();
}

// ---------- светодиод (D4) ----------
void updateLed() {
  if (status != ST_DRY) {
    if (ledOn) { ledOn = false; digitalWrite(PIN_LED, LOW); }
    return;
  }
  if (millis() - lastBlink >= 500) {
    lastBlink = millis();
    ledOn = !ledOn;
    digitalWrite(PIN_LED, ledOn ? HIGH : LOW);
  }
}

// ---------- сеть ----------
void connectWifi(unsigned long timeoutMs) {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long t = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t < timeoutMs) {
    delay(200);
    updateLed();
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Wi-Fi: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("Wi-Fi: нет подключения, работаю автономно");
  }
}

// Достаёт число из JSON вида {"dry":35,...} без сторонних библиотек
int jsonInt(const String& body, const char* key, int fallback) {
  String k = String("\"") + key + "\":";
  int i = body.indexOf(k);
  if (i < 0) return fallback;
  i += k.length();
  while (i < (int)body.length() && body[i] == ' ') i++;
  int j = i;
  while (j < (int)body.length() && (isDigit(body[j]) || body[j] == '-')) j++;
  if (j == i) return fallback;
  return body.substring(i, j).toInt();
}

void applyThresholds(const String& body) {
  int d = jsonInt(body, "dry", -1);
  int w = jsonInt(body, "wet", -1);
  if (d >= 0 && w > d && w <= 100) {
    if (d != thDry || w != thWet) {
      Serial.printf("Новые пороги с сайта: %d-%d%%\n", d, w);
    }
    thDry = d;
    thWet = w;
    gotServerConfig = true;
  }
}

bool httpRequest(const char* method, const String& path, const String& payload, String& response) {
  if (WiFi.status() != WL_CONNECTED) return false;
  String url = String(SERVER_URL) + path;
  HTTPClient http;
  WiFiClientSecure secure;
  bool ok;
  if (url.startsWith("https")) {
    secure.setInsecure();   // для соревнования; в продакшене — проверка сертификата
    ok = http.begin(secure, url);
  } else {
    ok = http.begin(url);
  }
  if (!ok) return false;
  http.setTimeout(15000);   // бесплатный хостинг может «просыпаться»
  http.addHeader("Content-Type", "application/json");
  if (strlen(DEVICE_TOKEN) > 0) http.addHeader("X-Device-Token", DEVICE_TOKEN);
  int code = String(method) == "POST" ? http.POST(payload) : http.GET();
  if (code > 0) response = http.getString();
  http.end();
  Serial.printf("%s %s → %d\n", method, path.c_str(), code);
  return code == 200;
}

void fetchConfig() {   // D8
  String resp;
  if (httpRequest("GET", "/api/config", "", resp)) applyThresholds(resp);
}

void sendReading() {   // D6
  String resp;
  String payload = String("{\"moisture\":") + moisture + ",\"raw\":" + rawValue +
                   ",\"status\":\"" + statusCode(status) + "\"}";
  lastSendOk = httpRequest("POST", "/api/reading", payload, resp);
  if (lastSendOk) applyThresholds(resp);  // сервер возвращает актуальные пороги растения
}

// ---------- локальная страница (работает без интернета) ----------
void handleRoot() {
  const char* st = status == ST_DRY ? "Полейте меня" : status == ST_WET ? "Слишком влажно" : "Мне хорошо";
  String html = F("<!doctype html><html lang=ru><meta charset=utf-8>"
                  "<meta name=viewport content='width=device-width,initial-scale=1'>"
                  "<meta http-equiv=refresh content=10><title>Цветочный друг</title>"
                  "<body style='font-family:sans-serif;background:#fbf3e6;color:#4a3226;text-align:center;padding:40px'>");
  html += "<h1 style='color:#c65d3b'>";
  html += st;
  html += "</h1><p style='font-size:48px;margin:0'>";
  html += moisture;
  html += "%</p><p>норма ";
  html += thDry;
  html += "–";
  html += thWet;
  html += "% · raw ";
  html += rawValue;
  html += "</p></body></html>";
  web.send(200, "text/html; charset=utf-8", html);
}

void handleJson() {
  String j = String("{\"moisture\":") + moisture + ",\"raw\":" + rawValue + ",\"status\":\"" +
             statusCode(status) + "\",\"dry\":" + thDry + ",\"wet\":" + thWet + "}";
  web.send(200, "application/json", j);
}

// ---------- связь по USB ----------
// Плата пишет в Serial строку:  DATA {"moisture":42,"raw":1300,"status":"ok"}
// Мост на ПК (server/usb-bridge.js) отвечает:  TH 35 75   — пороги растения с сайта
void sendUsb() {
  Serial.printf("DATA {\"moisture\":%d,\"raw\":%d,\"status\":\"%s\"}\n", moisture, rawValue, statusCode(status));
}

void readUsb() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      serialLine.trim();
      if (serialLine.startsWith("TH ")) {
        int d = -1, w = -1;
        if (sscanf(serialLine.c_str() + 3, "%d %d", &d, &w) == 2 && d >= 0 && w > d && w <= 100) {
          bool changed = d != thDry || w != thWet;
          thDry = d;
          thWet = w;
          gotServerConfig = true;
          lastUsbMsg = millis();
          if (changed) {
            Serial.printf("Новые пороги с сайта: %d-%d%%\n", d, w);
            status = computeStatus(moisture, status);
            drawScreen();
          }
        }
      }
      serialLine = "";
    } else if (serialLine.length() < 64) {
      serialLine += c;
    }
  }
}

// ---------- основной цикл ----------
void measure() {
  rawValue = readRaw();
  int m = rawToPercent(rawValue);
  Status prev = status;
  moisture = m;
  status = computeStatus(m, status);
  sendUsb();
  drawScreen();
#if USE_WIFI
  // при смене статуса сразу сообщаем сайту — для живой демонстрации
  if (prev != status && WiFi.status() == WL_CONNECTED) {
    sendReading();
    lastSend = millis();
  }
#else
  (void)prev;
#endif
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_SENSOR_PWR, OUTPUT);
  digitalWrite(PIN_SENSOR_PWR, LOW);
  pinMode(PIN_LED, OUTPUT);
  digitalWrite(PIN_LED, LOW);
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_SENSOR, ADC_11db);

  Wire.begin(PIN_SDA, PIN_SCL);
  displayOk = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (displayOk) {
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(1);
    display.setCursor(0, 0);
    display.println("Flower Friend");
    display.println("starting...");
    display.display();
  } else {
    Serial.println("OLED не найден (проверьте адрес 0x3C и провода)");
  }
  Serial.println("READY flower-friend");

#if USE_WIFI
  connectWifi(15000);
  if (WiFi.status() == WL_CONNECTED) fetchConfig();
  web.on("/", handleRoot);
  web.on("/json", handleJson);
  web.begin();
#endif

  measure();
#if USE_WIFI
  sendReading();
#endif
  lastMeasure = lastSend = millis();
}

void loop() {
  unsigned long now = millis();

  readUsb();

  if (now - lastMeasure >= MEASURE_INTERVAL_MS) {
    lastMeasure = now;
    measure();
  }

#if USE_WIFI
  if (now - lastSend >= SEND_INTERVAL_MS) {
    lastSend = now;
    if (WiFi.status() != WL_CONNECTED) connectWifi(5000);  // D5: короткая попытка, не мешает экрану
    sendReading();
    drawScreen();
  }
  web.handleClient();
#endif

  updateLed();
  delay(10);
}
