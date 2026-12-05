/*
 * ==============================================================================
 * PROYEK: SISTEM MONITORING AIR & PAKAN IKAN OTOMATIS (AMBAJAYA FISH)
 * Microcontroller: ESP32 + Firebase Realtime Database + Web Dashboard
 * ==============================================================================
 * 
 * Hardware Pin Mapping:
 * - DS18B20 Waterproof Temp     : GPIO 4  (Pull-up resistor 4.7k ke 3.3V)
 * - Turbidity Sensor (ADC1)      : GPIO 34 (Analog Read 12-bit)
 * - HC-SR04 Ultrasonic Trigger   : GPIO 16 (Output Pulsa Trigger)
 * - HC-SR04 Ultrasonic Echo      : GPIO 17 (Input Pulsa Echo) -> Pengukur Level Pakan Tabung
 * - Servo Feeder Signal          : GPIO 18 (PWM 50Hz)
 * 
 * Fitur Utama yang Digabungkan:
 * 1. Logika Fuzzy Sugeno (Zero-Order) 3-Input: Suhu Air, Kekeruhan Air, dan Level Stok Pakan Ultrasonik.
 * 2. Pembacaan Akurat Sensor Suhu DS18B20 & Kekeruhan Air (ADC + Persentase %).
 * 3. Sensor Jarak Ultrasonik HC-SR04 untuk mengukur ketinggian permukaan pakan di tabung (jarak cm & persen %).
 * 4. Sinkronisasi Dua Arah dengan Firebase Realtime Database:
 *    - Upload telemetri sensor secara berkala (suhu, kekeruhan, level pakan ultrasonik, skor fuzzy).
 *    - Mendengarkan trigger perintah pakan dari Web Dashboard (Manual / Jadwal).
 *    - Otomatis mereset status trigger setelah motor servo selesai berputar.
 * 5. Dukungan WebServer Lokal (Port 80) sebagai fallback jika tanpa internet.
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ESP32Servo.h>

// ==============================================================================
// 1. KONFIGURASI PIN HARDWARE
// ==============================================================================
constexpr uint8_t PIN_ONEWIRE   = 4;   // DS18B20 OneWire Bus
constexpr uint8_t PIN_TURBIDITY = 34;  // Turbidity Sensor (ADC1, aman saat Wi-Fi aktif)
constexpr uint8_t PIN_TRIG      = 16;  // HC-SR04 Ultrasonic Trigger
constexpr uint8_t PIN_ECHO      = 17;  // HC-SR04 Ultrasonic Echo
constexpr uint8_t PIN_SERVO     = 18;  // Motor Servo Dispenser Pakan

// ==============================================================================
// >>> [2] KREDENSIAL FIREBASE RESMI ANDA TELAH DITERAPKAN DI SINI <<<
// ==============================================================================
// Ganti dengan SSID dan Password WiFi Anda
const char *WIFI_SSID     = "01_4G";
const char *WIFI_PASSWORD = "1sampai9";

// URL Firebase Realtime Database Anda (Penuh dengan https://, tanpa garis miring di akhir)
const char *FIREBASE_URL  = "https://connect-esp32-to-database-default-rtdb.asia-southeast1.firebasedatabase.app"; 

// API Key / Auth Token Firebase
const char *FIREBASE_AUTH_TOKEN = "AIzaSyBJ56CgfhMKdp9HY9V6o1YbYz7Qb8Q374E"; 

// (Opsional) Root CA PEM jika ingin verifikasi TLS ketat. Jika dikosongkan (""), 
// sistem otomatis menggunakan mode secure tanpa perlu sertifikat manual.
const char *FIREBASE_ROOT_CA = "";  

// ==============================================================================
// ==============================================================================
// 3. KALIBRASI SENSOR ULTRASONIK HC-SR04 & PARAMETER SERVO
// ==============================================================================
// Jarak sensor ke dasar saat tabung pakan kosong (cm)
constexpr float CONTAINER_DEPTH_CM  = 25.0f;
// Jarak sensor ke permukaan pelet saat tabung pakan terisi penuh (cm)
constexpr float DISTANCE_FULL_CM    = 4.0f;
// Estimasi bobot pakan saat tabung terisi 100% penuh (gram)
constexpr float HOPPER_MAX_GRAMS    = 850.0f;
// Batas minimum persentase pakan di tabung (di bawah ini dianggap kritis/habis)
constexpr float STOCK_MIN_PERCENT   = 8.0f;

// Kalibrasi Sensor Kekeruhan (Turbidity ADC 12-bit ESP32: 0 - 4095)
// Sesuaikan TURBIDITY_ADC_CLEAR dengan nilai ADC saat probe di udara kering / air jernih
constexpr float TURBIDITY_ADC_CLEAR = 2950.0f; // 0% keruh (udara bersih / air jernih)
constexpr float TURBIDITY_ADC_MID   = 2100.0f; // 50% keruh (mulai keruh)
constexpr float TURBIDITY_ADC_DIRTY = 900.0f;  // 100% keruh (sangat keruh/pekat)

constexpr uint32_t FEED_INTERVAL_MS = 5UL * 60UL * 60UL * 1000UL; // Interval jeda pakan manual (5 jam)
constexpr uint32_t DEFAULT_SERVO_OPEN_MS = 2500; // Durasi default pakan jika tidak ditentukan (2.5 detik)
constexpr int SERVO_CLOSED_DEG      = 10;     // Sudut servo tertutup rapat
constexpr int SERVO_OPEN_DEG        = 80;     // Sudut servo terbuka menuang pakan

// Inisialisasi Objek Hardware & Server
OneWire oneWire(PIN_ONEWIRE);
DallasTemperature tempSensor(&oneWire);
Servo feeder;
WebServer localServer(80); // Fallback Web Server lokal

// Variabel Status Telemetri
float waterC           = NAN;
bool  tempSensorOk     = false;
float turbidityAdc     = NAN;
float turbidityNtu     = NAN;
float foodDistanceCm   = NAN;
float foodLevelPercent = NAN;
float stockGrams       = NAN;
float sugenoScore      = 0.0f;
String sugenoDecision  = "Menunggu Evaluasi";

// Profil Tipe Ikan Aktif (otomatis disinkronkan dari Firebase /pond/fish_profile)
String activeFishName     = "Ikan Koki";
float  fishTempMin        = 20.0f;
float  fishTempMax        = 24.0f;
float  fishTurbidityMax   = 25.0f; // Batas kekeruhan maksimal (%) sesuai tipe ikan

bool feeding           = false;
uint32_t feedStartedAt = 0;
uint32_t currentFeedDurationMs = DEFAULT_SERVO_OPEN_MS;
uint32_t lastFeedAt    = 0;
uint32_t lastSampleAt  = 0;
uint32_t lastUploadAt  = 0;
uint32_t lastCheckTriggerAt = 0;
uint32_t lastCheckFishProfileAt = 0;

// ==============================================================================
// 4. PEMBACAAN JARAK SENSOR ULTRASONIK HC-SR04
// ==============================================================================
float readUltrasonicDistanceCm() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  // Timeout 25000 mikrodetik (~4.3 meter maks)
  long duration = pulseIn(PIN_ECHO, HIGH, 25000);
  if (duration <= 0) return -1.0f;

  float cm = (duration * 0.0343f) / 2.0f;
  if (cm < 1.0f || cm > 400.0f) return -1.0f;
  return cm;
}

// ==============================================================================
// 5. LOGIKA FUZZY SUGENO (ZERO-ORDER) - 3 INPUT MONITORING & PAKAN CERDAS
// ==============================================================================
float clamp01(float x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

float triangle(float x, float a, float b, float c) {
  if (x <= a || x >= c) return 0;
  if (x == b) return 1;
  return x < b ? (x - a) / (b - a) : (c - x) / (c - b);
}

float rampUp(float x, float a, float b)   { return clamp01((x - a) / (b - a)); }
float rampDown(float x, float a, float b) { return 1.0f - rampUp(x, a, b); }

/**
 * Menghitung skor kelayakan pakan [0.0 - 1.0] dan rekomendasi status berdasarkan 3 Parameter
 * yang menyesuaikan ambang batas profil tipe ikan aktif (fishTempMin, fishTempMax, fishTurbidityMax):
 * 1. Suhu Air Kolam (°C) -> Dingin, Ideal, Hangat/Panas
 * 2. Kekeruhan Air (%) -> Jernih (< fishTurbidityMax), Keruh (> fishTurbidityMax)
 * 3. Ketersediaan Pakan (%) dari Sensor Ultrasonik -> Kritis/Kosong, Cukup, Penuh
 */
float sugenoSuitability(float t, float turbidityPct, float foodPct) {
  // Derajat Keanggotaan Suhu Air (dinamis mengikuti profil tipe ikan aktif)
  const float tempMid  = (fishTempMin + fishTempMax) * 0.5f;
  const float tempCold = rampDown(t, fishTempMin - 2.5f, fishTempMin);
  const float tempOK   = triangle(t, fishTempMin - 1.5f, tempMid, fishTempMax + 1.5f);
  const float tempWarm = rampUp(t, fishTempMax, fishTempMax + 3.0f);

  // Derajat Keanggotaan Kekeruhan Air (0% = Jernih, 100% = Keruh)
  // Menyesuaikan batas toleransi kekeruhan tipe ikan aktif (fishTurbidityMax)
  const float clearLow    = max(5.0f, fishTurbidityMax - 10.0f);
  const float waterClear  = rampDown(turbidityPct, clearLow, fishTurbidityMax + 5.0f);
  const float waterCloudy = rampUp(turbidityPct, fishTurbidityMax, fishTurbidityMax + 15.0f);

  // Derajat Keanggotaan Level Pakan Tabung (Sensor Ultrasonik)
  const float foodReady  = rampUp(foodPct, 10.0f, 35.0f);
  const float foodEmpty  = rampDown(foodPct, 5.0f, 15.0f);

  // Aturan Fuzzy Sugeno (Fuzzy Rules):
  // R1: Jika Suhu Ideal AND Air Jernih AND Pakan Cukup -> Sangat Layak (1.00)
  const float r1 = tempOK * waterClear * foodReady;
  // R2: Jika Suhu Ideal AND Air Agak Keruh AND Pakan Cukup -> Cukup Layak (0.50)
  const float r2 = tempOK * waterCloudy * foodReady;
  // R3: Jika Suhu Hangat/Panas AND Pakan Cukup -> Kurang Layak (0.15)
  const float r3 = tempWarm * foodReady;
  // R4: Jika Suhu Dingin -> Tidak Layak (0.05)
  const float r4 = tempCold * foodReady;
  // R5: Jika Pakan Tabung Kritis/Kosong -> Dilarang Buka Katup (0.00)
  const float r5 = foodEmpty;

  const float denom = r1 + r2 + r3 + r4 + r5;
  if (denom < 0.0001f) return 0.0f;

  // Defuzzifikasi Sugeno Weighted Average (Zero-Order)
  float score = (r1 * 1.00f + r2 * 0.50f + r3 * 0.15f + r4 * 0.05f + r5 * 0.00f) / denom;
  return clamp01(score);
}

// ==============================================================================
// 6. PEMBACAAN SENSOR (DS18B20, TURBIDITY, ULTRASONIK HC-SR04)
// ==============================================================================
void sampleSensors() {
  // 1. Suhu Air (DS18B20)
  tempSensor.requestTemperatures();
  const float t = tempSensor.getTempCByIndex(0);

  // Nilai -127.0f = DEVICE_DISCONNECTED_C (sensor putus / resistor pull-up 4.7k tidak ada)
  // Nilai 85.0f   = Power-on reset value dari IC Dallas
  if (t != DEVICE_DISCONNECTED_C && t != 85.0f && t > -40.0f && t < 125.0f) {
    waterC = t;
    tempSensorOk = true;
  } else {
    waterC = NAN;
    tempSensorOk = false;
  }

  // 2. Kekeruhan Air (ADC1 rata-rata 16 sampel & Estimasi % Kekeruhan)
  long adcSum = 0;
  constexpr int TURB_SAMPLES = 16;
  for (int i = 0; i < TURB_SAMPLES; i++) {
    adcSum += analogRead(PIN_TURBIDITY);
    delayMicroseconds(200);
  }
  const float adcAvg = static_cast<float>(adcSum) / TURB_SAMPLES;
  if (adcAvg >= 0.0f && adcAvg <= 4095.0f) {
    turbidityAdc = adcAvg;

    // Konversi ADC ke Persentase Kekeruhan (0 - 100%):
    // ADC >= TURBIDITY_ADC_CLEAR = Jernih / Udara (0% keruh)
    // ADC <= TURBIDITY_ADC_DIRTY = Sangat Keruh (100% keruh)
    float ntu = 0.0f;
    if (turbidityAdc >= TURBIDITY_ADC_CLEAR) {
      ntu = 0.0f;
    } else if (turbidityAdc >= TURBIDITY_ADC_MID) {
      ntu = (TURBIDITY_ADC_CLEAR - turbidityAdc) / (TURBIDITY_ADC_CLEAR - TURBIDITY_ADC_MID) * 50.0f;
    } else if (turbidityAdc >= TURBIDITY_ADC_DIRTY) {
      ntu = 50.0f + (TURBIDITY_ADC_MID - turbidityAdc) / (TURBIDITY_ADC_MID - TURBIDITY_ADC_DIRTY) * 50.0f;
    } else {
      ntu = 100.0f;
    }
    turbidityNtu = max(0.0f, min(100.0f, ntu));
  }

  // 3. Sensor Ultrasonik HC-SR04 (Tinggi Permukaan Pakan Tabung)
  float dist = readUltrasonicDistanceCm();
  if (dist > 0.0f) {
    foodDistanceCm = dist;
    // Jarak dekat (<= DISTANCE_FULL_CM) = 100% penuh, Jarak jauh (>= CONTAINER_DEPTH_CM) = 0% kosong
    float pct = ((CONTAINER_DEPTH_CM - dist) / (CONTAINER_DEPTH_CM - DISTANCE_FULL_CM)) * 100.0f;
    foodLevelPercent = constrain(pct, 0.0f, 100.0f);
    stockGrams = (foodLevelPercent / 100.0f) * HOPPER_MAX_GRAMS;
  } else {
    // Jika sensor ultrasonik sedang tidak terpasang/di luar jangkauan pantul, pertahankan nilai aman nominal
    if (!isfinite(foodDistanceCm)) {
      foodDistanceCm = 5.0f;
      foodLevelPercent = 85.0f;
      stockGrams = (85.0f / 100.0f) * HOPPER_MAX_GRAMS;
    }
  }

  // 4. Hitung Skor & Keputusan Logika Fuzzy Sugeno (mengikuti batas profil tipe ikan)
  float tempForFuzzy = isfinite(waterC) ? waterC : ((fishTempMin + fishTempMax) * 0.5f);
  float turbForFuzzy = isfinite(turbidityNtu) ? turbidityNtu : 18.0f;
  float foodForFuzzy = isfinite(foodLevelPercent) ? foodLevelPercent : 85.0f;
  sugenoScore = sugenoSuitability(tempForFuzzy, turbForFuzzy, foodForFuzzy);

  // Status Teks Keputusan Logika Fuzzy Sugeno
  if (foodLevelPercent <= STOCK_MIN_PERCENT) {
    sugenoDecision = "Pakan Habis / Kritis (Ultrasonik)";
  } else if (sugenoScore >= 0.75f) {
    sugenoDecision = "Sangat Layak (Kondisi Prima)";
  } else if (sugenoScore >= 0.45f) {
    sugenoDecision = "Cukup Layak (Porsi Standar)";
  } else if (tempForFuzzy > fishTempMax + 2.5f) {
    sugenoDecision = "Tunda Pakan: Suhu Air Terlalu Hangat";
  } else if (tempForFuzzy < fishTempMin - 2.0f) {
    sugenoDecision = "Tunda Pakan: Suhu Air Terlalu Dingin";
  } else if (turbForFuzzy > fishTurbidityMax + 15.0f) {
    sugenoDecision = "Tunda Pakan: Air Kolam Terlalu Keruh";
  } else {
    sugenoDecision = "Tunda Pakan: Air Kolam Keruh";
  }
}

// ==============================================================================
// 7. KONTROL MOTOR SERVO DISPENSER PAKAN (DURASI PRESISI)
// ==============================================================================
void triggerFeederAction(uint32_t now, uint32_t durationMs, const char* reason, bool bypassCooldown = false) {
  if (isfinite(foodLevelPercent) && foodLevelPercent <= STOCK_MIN_PERCENT) {
    Serial.println("[Feeder] Dibatalkan: Stok pakan di tabung habis/kritis berdasarkan sensor ultrasonik!");
    return;
  }

  // Pengaman hardware: pastikan ada jeda minimal 5 jam antar pemberian pakan jika bukan bypass
  if (!bypassCooldown && lastFeedAt > 0 && (now - lastFeedAt < FEED_INTERVAL_MS)) {
    uint32_t remainingMs = FEED_INTERVAL_MS - (now - lastFeedAt);
    uint32_t remMin = remainingMs / 60000UL;
    Serial.printf("[Feeder] Ditolak: Jeda 5 jam masih berlangsung (%lu menit tersisa). Menghindari overfeeding.\n", remMin);
    return;
  }

  // Validasi batas aman durasi: minimal 500 ms (0.5 detik), maksimal 30000 ms (30 detik)
  if (durationMs == 0) durationMs = DEFAULT_SERVO_OPEN_MS;
  if (durationMs < 500) durationMs = 500;
  if (durationMs > 30000) durationMs = 30000;

  currentFeedDurationMs = durationMs;
  feedStartedAt = millis(); // Catat waktu tepat saat motor servo mulai membuka
  feeding = true;

  Serial.printf("[Feeder] >>> MEMBUKA KATUP SERVO (%s) selama %lu ms (%.2f detik)... <<<\n", 
                reason, currentFeedDurationMs, currentFeedDurationMs / 1000.0f);
  feeder.write(SERVO_OPEN_DEG);
}

void updateFeeder(uint32_t now) {
  // Menutup corong jika durasi terbuka sudah terpenuhi secara presisi
  if (feeding) {
    if (now - feedStartedAt >= currentFeedDurationMs) {
      feeder.write(SERVO_CLOSED_DEG);
      feeding = false;
      lastFeedAt = now;
      uint32_t actualDuration = now - feedStartedAt;
      Serial.printf("[Feeder] >>> SELESAI: Corong servo ditutup kembali tepat setelah %lu ms (%.2f detik). <<<\n", 
                    actualDuration, actualDuration / 1000.0f);
    }
    return;
  }

  // Pakan Otomatis berdasarkan Siklus Waktu & Skor Fuzzy Sugeno
  if (!isfinite(turbidityAdc) || !isfinite(foodLevelPercent)) return;

  const bool firstCycle = (lastFeedAt == 0);
  if (!firstCycle && (now - lastFeedAt < FEED_INTERVAL_MS)) return;

  // Feeder otomatis dipicu jika stok pakan mencukupi dan skor fuzzy layak (>= 0.60)
  if (foodLevelPercent > STOCK_MIN_PERCENT && sugenoScore >= 0.60f) {
    triggerFeederAction(now, DEFAULT_SERVO_OPEN_MS, "Otomatis Fuzzy Sugeno", false);
  }
}

// ==============================================================================
// 7. FIREBASE REALTIME DATABASE: UPLOAD TELEMETRI SENSOR
// ==============================================================================
void uploadTelemetryToFirebase() {
  if (WiFi.status() != WL_CONNECTED || FIREBASE_URL[0] == '\0') {
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[Firebase] Gagal upload: WiFi ESP32 belum terhubung!");
    }
    return;
  }

  WiFiClientSecure client;
  if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
    client.setCACert(FIREBASE_ROOT_CA);
  } else {
    client.setInsecure(); // Memudahkan koneksi aman tanpa harus tempel sertifikat manual
  }

  HTTPClient http;
  String url = String(FIREBASE_URL) + "/pond/sensors.json";
  if (FIREBASE_AUTH_TOKEN[0] != '\0') {
    url += "?auth=" + String(FIREBASE_AUTH_TOKEN);
  }

  if (http.begin(client, url)) {
    http.addHeader("Content-Type", "application/json");

    // Format JSON lengkap yang sinkron dengan Web Dashboard
    String body = "{";
    if (isfinite(waterC)) {
      body += "\"suhu\":" + String(waterC, 2) + ",";
      body += "\"temperatureC\":" + String(waterC, 2) + ",";
      body += "\"sensor_suhu_ok\":true,";
    } else {
      body += "\"suhu\":null,";
      body += "\"temperatureC\":null,";
      body += "\"sensor_suhu_ok\":false,";
    }
    body += "\"kekeruhan\":" + String((int)turbidityNtu) + ",";
    body += "\"turbidityAdc\":" + String(turbidityAdc, 0) + ",";
    body += "\"sisa_pakan\":" + String(isfinite(stockGrams) ? stockGrams : 850.0f, 1) + ",";
    body += "\"stockGrams\":" + String(isfinite(stockGrams) ? stockGrams : 850.0f, 1) + ",";
    body += "\"food_distance_cm\":" + String(isfinite(foodDistanceCm) ? foodDistanceCm : -1.0f, 1) + ",";
    body += "\"food_level_percent\":" + String(isfinite(foodLevelPercent) ? foodLevelPercent : 0.0f, 1) + ",";
    body += "\"sugenoDecision\":\"" + sugenoDecision + "\",";
    body += "\"feedActive\":" + String(feeding ? "true" : "false") + ",";
    body += "\"sugenoScore\":" + String(sugenoScore, 3) + ",";
    body += "\"uptime_sec\":" + String(millis() / 1000UL) + ",";
    body += "\"updated_at\":\"ESP32 Live (" + String(millis() / 1000UL) + "s)\"";
    body += "}";

    int httpCode = http.PATCH(body);
    if (httpCode > 0) {
      Serial.printf("[Firebase] Telemetri terkirim! (HTTP %d | Suhu: %s | Keruh: %.0f ADC / %d%%)\n",
        httpCode, isfinite(waterC) ? (String(waterC, 2) + " C").c_str() : "DISCONNECTED (null)",
        turbidityAdc, (int)turbidityNtu);
    } else {
      Serial.printf("[Firebase] Gagal upload: %s\n", http.errorToString(httpCode).c_str());
    }
    http.end();
  }
}

// ==============================================================================
// 8. FIREBASE: CEK PERINTAH PAKAN DARI WEB DASHBOARD (REMOTE TRIGGER)
// ==============================================================================
// Helper parsing nilai numerik dari string JSON sederhana
long parseJsonInt(const String& json, const String& key) {
  int keyPos = json.indexOf("\"" + key + "\"");
  if (keyPos < 0) return -1;
  int colonPos = json.indexOf(':', keyPos);
  if (colonPos < 0) return -1;
  int startPos = colonPos + 1;
  while (startPos < json.length() && (json[startPos] == ' ' || json[startPos] == '"')) {
    startPos++;
  }
  int endPos = startPos;
  while (endPos < json.length() && (isDigit(json[endPos]) || json[endPos] == '-' || json[endPos] == '.')) {
    endPos++;
  }
  if (endPos > startPos) {
    return json.substring(startPos, endPos).toInt();
  }
  return -1;
}

float parseJsonFloat(const String& json, const String& key) {
  int keyPos = json.indexOf("\"" + key + "\"");
  if (keyPos < 0) return -1.0f;
  int colonPos = json.indexOf(':', keyPos);
  if (colonPos < 0) return -1.0f;
  int startPos = colonPos + 1;
  while (startPos < json.length() && (json[startPos] == ' ' || json[startPos] == '"')) {
    startPos++;
  }
  int endPos = startPos;
  while (endPos < json.length() && (isDigit(json[endPos]) || json[endPos] == '-' || json[endPos] == '.')) {
    endPos++;
  }
  if (endPos > startPos) {
    return json.substring(startPos, endPos).toFloat();
  }
  return -1.0f;
}

String parseJsonString(const String& json, const String& key) {
  int keyPos = json.indexOf("\"" + key + "\"");
  if (keyPos < 0) return "";
  int colonPos = json.indexOf(':', keyPos);
  if (colonPos < 0) return "";
  int firstQuote = json.indexOf('"', colonPos + 1);
  if (firstQuote < 0) return "";
  int secondQuote = json.indexOf('"', firstQuote + 1);
  if (secondQuote < 0) return "";
  return json.substring(firstQuote + 1, secondQuote);
}

void checkFirebaseFishProfile() {
  if (WiFi.status() != WL_CONNECTED || FIREBASE_URL[0] == '\0' || feeding) return;

  WiFiClientSecure client;
  if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
    client.setCACert(FIREBASE_ROOT_CA);
  } else {
    client.setInsecure();
  }

  HTTPClient http;
  String url = String(FIREBASE_URL) + "/pond/fish_profile.json";
  if (FIREBASE_AUTH_TOKEN[0] != '\0') {
    url += "?auth=" + String(FIREBASE_AUTH_TOKEN);
  }

  if (http.begin(client, url)) {
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
      String payload = http.getString();
      if (payload.length() > 2 && payload != "null") {
        float newTempMin = parseJsonFloat(payload, "temp_min");
        float newTempMax = parseJsonFloat(payload, "temp_max");
        float newTurbMax = parseJsonFloat(payload, "turbidity_max");
        String newName   = parseJsonString(payload, "name");

        bool updated = false;
        if (newTempMin >= 10.0f && newTempMax <= 40.0f && newTempMin < newTempMax) {
          if (fabs(fishTempMin - newTempMin) > 0.01f || fabs(fishTempMax - newTempMax) > 0.01f) {
            fishTempMin = newTempMin;
            fishTempMax = newTempMax;
            updated = true;
          }
        }
        if (newTurbMax >= 5.0f && newTurbMax <= 95.0f) {
          if (fabs(fishTurbidityMax - newTurbMax) > 0.01f) {
            fishTurbidityMax = newTurbMax;
            updated = true;
          }
        }
        if (newName.length() > 0 && activeFishName != newName) {
          activeFishName = newName;
          updated = true;
        }

        if (updated) {
          Serial.printf("[Profil Ikan] Sinkron Firebase: %s | Suhu Ideal: %.1f-%.1f C | Batas Keruh Maks: %.0f%%\n",
                        activeFishName.c_str(), fishTempMin, fishTempMax, fishTurbidityMax);
        }
      }
    }
    http.end();
  }
}

void checkFirebaseFeedTrigger() {
  if (WiFi.status() != WL_CONNECTED || FIREBASE_URL[0] == '\0' || feeding) return;

  WiFiClientSecure client;
  if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
    client.setCACert(FIREBASE_ROOT_CA);
  } else {
    client.setInsecure();
  }

  HTTPClient http;
  String url = String(FIREBASE_URL) + "/pond/control.json";
  if (FIREBASE_AUTH_TOKEN[0] != '\0') {
    url += "?auth=" + String(FIREBASE_AUTH_TOKEN);
  }

  if (http.begin(client, url)) {
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
      String payload = http.getString();

      // Cek apakah ada perintah trigger_feed: true dari website
      if (payload.indexOf("\"trigger_feed\":true") >= 0 || payload.indexOf("\"trigger_feed\": true") >= 0) {
        Serial.println("\n>>> [REMOTE] PERINTAH PAKAN DITERIMA DARI WEB DASHBOARD! <<<");
        Serial.printf("[Control Payload]: %s\n", payload.c_str());

        // Hitung durasi waktu yang diminta (dalam milidetik)
        uint32_t targetDurationMs = 0;

        // 1. Cek parameter duration_ms
        long durMs = parseJsonInt(payload, "duration_ms");
        if (durMs > 0) {
          targetDurationMs = (uint32_t)durMs;
        }

        // 2. Jika tidak ada, cek parameter duration_sec
        if (targetDurationMs == 0) {
          float durSec = parseJsonFloat(payload, "duration_sec");
          if (durSec > 0.0f) {
            targetDurationMs = (uint32_t)(durSec * 1000.0f);
          }
        }

        // 3. Jika tidak ada, konversi dari dispense_gram
        // (10g = 1 detik, 25g = 2.5 detik, 50g = 5 detik, 100g = 10 detik)
        if (targetDurationMs == 0) {
          long grams = parseJsonInt(payload, "dispense_gram");
          if (grams > 0) {
            if (grams >= 5) {
              targetDurationMs = (uint32_t)((grams / 10.0f) * 1000.0f);
            } else {
              targetDurationMs = (uint32_t)(grams * 1000);
            }
          }
        }

        if (targetDurationMs == 0) {
          targetDurationMs = DEFAULT_SERVO_OPEN_MS;
        }

        Serial.printf("[Feeder] Durasi servo ditentukan: %lu ms (%.2f detik).\n", 
                      targetDurationMs, targetDurationMs / 1000.0f);

        // Reset trigger di Firebase terlebih dahulu agar tidak memicu pakan berulang
        http.end();
        if (http.begin(client, url)) {
          http.addHeader("Content-Type", "application/json");
          http.PATCH("{\"trigger_feed\":false,\"dispense_gram\":0,\"duration_sec\":0,\"duration_ms\":0}");
          Serial.println("[Firebase] Trigger pakan berhasil di-reset ke false.");
        }

        // BUKA SERVO SETELAH URUSAN JARINGAN SELESAI
        // Dengan demikian waktu aktuasi servo murni dan akurat tanpa terpotong delay HTTP!
        triggerFeederAction(millis(), targetDurationMs, "Web Dashboard Trigger", true);
      }
    }
    http.end();
  }
}

// ==============================================================================
// 9. ENDPOINT HTTP LOCAL SERVER (FALLBACK JIKA AKSES LOKAL)
// ==============================================================================
void handleLocalGetData() {
  String json = "{";
  if (isfinite(waterC)) {
    json += "\"suhu\":" + String(waterC, 2) + ",";
    json += "\"temperatureC\":" + String(waterC, 2) + ",";
    json += "\"sensor_suhu_ok\":true,";
  } else {
    json += "\"suhu\":null,";
    json += "\"temperatureC\":null,";
    json += "\"sensor_suhu_ok\":false,";
  }
  json += "\"kekeruhan\":" + String((int)turbidityNtu) + ",";
  json += "\"turbidityAdc\":" + String(turbidityAdc, 0) + ",";
  json += "\"sisa_pakan\":" + String(isfinite(stockGrams) ? stockGrams : 850.0f, 1) + ",";
  json += "\"stockGrams\":" + String(isfinite(stockGrams) ? stockGrams : 850.0f, 1) + ",";
  json += "\"food_distance_cm\":" + String(isfinite(foodDistanceCm) ? foodDistanceCm : -1.0f, 1) + ",";
  json += "\"food_level_percent\":" + String(isfinite(foodLevelPercent) ? foodLevelPercent : 0.0f, 1) + ",";
  json += "\"sugenoDecision\":\"" + sugenoDecision + "\",";
  json += "\"sugenoScore\":" + String(sugenoScore, 3) + ",";
  json += "\"feedActive\":" + String(feeding ? "true" : "false");
  json += "}";

  localServer.sendHeader("Access-Control-Allow-Origin", "*");
  localServer.send(200, "application/json", json);
}

void handleLocalFeed() {
  uint32_t durMs = DEFAULT_SERVO_OPEN_MS;
  if (localServer.hasArg("duration_ms")) {
    durMs = localServer.arg("duration_ms").toInt();
  } else if (localServer.hasArg("duration_sec")) {
    durMs = (uint32_t)(localServer.arg("duration_sec").toFloat() * 1000.0f);
  } else if (localServer.hasArg("grams") || localServer.hasArg("gram")) {
    float g = localServer.hasArg("grams") ? localServer.arg("grams").toFloat() : localServer.arg("gram").toFloat();
    durMs = (g >= 5.0f) ? (uint32_t)((g / 10.0f) * 1000.0f) : (uint32_t)(g * 1000.0f);
  }
  triggerFeederAction(millis(), durMs, "Local HTTP /feed", true);
  localServer.sendHeader("Access-Control-Allow-Origin", "*");
  localServer.send(200, "application/json", "{\"status\":\"ok\",\"message\":\"Pakan dikeluarkan\",\"duration_ms\":" + String(durMs) + "}");
}

// ==============================================================================
// 10. SETUP & LOOP UTAMA
// ==============================================================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n=======================================================");
  Serial.println("  AMBAJAYA FISH — ESP32 FEEDER & MONITORING KOLAM");
  Serial.println("=======================================================");

  analogReadResolution(12);

  // 1. Inisialisasi Sensor Suhu DS18B20 dengan pullup internal & scanning bus
  pinMode(PIN_ONEWIRE, INPUT_PULLUP);
  tempSensor.begin();
  tempSensor.setWaitForConversion(true);

  uint8_t count = tempSensor.getDeviceCount();
  Serial.printf("[DS18B20] Mencari sensor pada GPIO %d... Ditemukan: %d sensor.\n", PIN_ONEWIRE, count);

  DeviceAddress devAddr;
  if (count > 0 && tempSensor.getAddress(devAddr, 0)) {
    tempSensor.setResolution(devAddr, 10); // 10-bit resolution (0.25 C)
    tempSensorOk = true;
    Serial.print("[DS18B20] Sensor terdeteksi OK. Alamat ROM: ");
    for (uint8_t i = 0; i < 8; i++) Serial.printf("%02X", devAddr[i]);
    Serial.println();
  } else {
    tempSensorOk = false;
    Serial.println("-------------------------------------------------------");
    Serial.println("⚠️  PERINGATAN: SENSOR SUHU DS18B20 TIDAK TERDETEKSI!");
    Serial.println("  Penyebab & Solusi Hardware:");
    Serial.println("  1. Pastikan kabel Data (Kuning/Biru) masuk ke GPIO 4.");
    Serial.println("  2. WAJIB: Pasang Resistor 4.7k ohm antara kabel DATA (GPIO 4) dan 3.3V.");
    Serial.println("  3. Kabel Merah (VCC) ke 3.3V, kabel Hitam (GND) ke GND.");
    Serial.println("-------------------------------------------------------");
  }

  // 2. Inisialisasi Sensor Ultrasonik HC-SR04 (Level Permukaan Pakan Tabung)
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  digitalWrite(PIN_TRIG, LOW);
  Serial.printf("[HC-SR04] Sensor ultrasonik level pakan diinisialisasi (TRIG: GPIO %d, ECHO: GPIO %d).\n", PIN_TRIG, PIN_ECHO);

  // 3. Inisialisasi Motor Servo Pakan
  feeder.setPeriodHertz(50);
  feeder.attach(PIN_SERVO, 500, 2400);
  feeder.write(SERVO_CLOSED_DEG);

  // 4. Koneksi WiFi
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("Menghubungkan ke Wi-Fi: %s", WIFI_SSID);

  uint8_t wifiRetry = 0;
  while (WiFi.status() != WL_CONNECTED && wifiRetry < 20) {
    delay(500);
    Serial.print(".");
    wifiRetry++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\nWiFi Berhasil Terhubung!");
    Serial.print("Alamat IP ESP32: http://");
    Serial.println(WiFi.localIP());
    checkFirebaseFishProfile();
  } else {
    Serial.println("\nWiFi belum terhubung. Melanjutkan dalam mode offline.");
  }

  // 5. Daftarkan route HTTP server lokal
  localServer.on("/data", HTTP_GET, handleLocalGetData);
  localServer.on("/feed", HTTP_GET, handleLocalFeed);
  localServer.begin();
  Serial.println("Web Server Lokal aktif pada port 80.");
}

void loop() {
  const uint32_t now = millis();

  // 1. Layani request HTTP server lokal jika ada
  localServer.handleClient();

  // 2. PRIORITAS UTAMA: Perbarui kondisi motor servo secara real-time per siklus loop
  updateFeeder(now);

  // Jika motor servo sedang aktif membuka katup pakan:
  // JANGAN jalankan network request HTTPS Firebase yang memblokir CPU agar durasi pembukaan servo 100% presisi!
  if (feeding) {
    delay(5);
    return;
  }

  // 3. Baca sensor setiap 2 detik (saat servo tertutup)
  if (now - lastSampleAt >= 2000UL) {
    lastSampleAt = now;
    sampleSensors();

    if (isfinite(waterC)) {
      Serial.printf("[Sensor] Suhu=%.2f C | Keruh=%.0f ADC (~%d%%) | Ultrasonik=%.1f cm (%.0f%% / ~%.0f g) | Sugeno=%.2f (%s) | Servo=%s\n",
        waterC, turbidityAdc, (int)turbidityNtu, foodDistanceCm, foodLevelPercent, stockGrams, sugenoScore, sugenoDecision.c_str(),
        feeding ? "TERBUKA" : "TERTUTUP");
    } else {
      Serial.printf("[Sensor] Suhu=[TIDAK TERDETEKSI / -127C] | Keruh=%.0f ADC (~%d%%) | Ultrasonik=%.1f cm (%.0f%% / ~%.0f g) | Sugeno=%.2f (%s) | Servo=%s\n",
        turbidityAdc, (int)turbidityNtu, foodDistanceCm, foodLevelPercent, stockGrams, sugenoScore, sugenoDecision.c_str(),
        feeding ? "TERBUKA" : "TERTUTUP");
    }
  }

  // 4. Cek perintah trigger pakan dari Web Dashboard setiap 1 detik agar responsif
  if (now - lastCheckTriggerAt >= 1000UL) {
    lastCheckTriggerAt = now;
    checkFirebaseFeedTrigger();
  }

  // 5. Upload data sensor ke Firebase setiap 4 detik (cepat sinkron ke website)
  if (now - lastUploadAt >= 4000UL) {
    lastUploadAt = now;
    uploadTelemetryToFirebase();
  }

  // 6. Sinkronkan profil tipe ikan aktif (suhu & batas kekeruhan) dari Firebase setiap 10 detik
  if (now - lastCheckFishProfileAt >= 10000UL) {
    lastCheckFishProfileAt = now;
    checkFirebaseFishProfile();
  }

  delay(5);
}
