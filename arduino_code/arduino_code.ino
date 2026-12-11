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
 * - OLED Display I2C 0.96" (128x64): GPIO 21 (SDA), GPIO 22 (SCL) (SSD1306, 0x3C/0x3D)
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
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>

// ==============================================================================
// 1. KONFIGURASI PIN HARDWARE
// ==============================================================================
constexpr uint8_t PIN_ONEWIRE   = 4;   // DS18B20 OneWire Bus
constexpr uint8_t PIN_TURBIDITY = 34;  // Turbidity Sensor (ADC1, aman saat Wi-Fi aktif)
constexpr uint8_t PIN_TRIG      = 16;  // HC-SR04 Ultrasonic Trigger
constexpr uint8_t PIN_ECHO      = 17;  // HC-SR04 Ultrasonic Echo
constexpr uint8_t PIN_SERVO     = 18;  // Motor Servo Dispenser Pakan
constexpr uint8_t PIN_OLED_SDA  = 21;  // I2C SDA untuk OLED SSD1306
constexpr uint8_t PIN_OLED_SCL  = 22;  // I2C SCL untuk OLED SSD1306

// Konfigurasi OLED Display 0.96" (128x64) - Animasi Ikan Halus (FreeRTOS Task)
constexpr uint8_t  OLED_WIDTH            = 128;
constexpr uint8_t  OLED_HEIGHT           = 64;
constexpr int8_t   OLED_RESET            = -1;
constexpr uint8_t  FISH_BMP_WIDTH        = 24;
constexpr uint8_t  FISH_BMP_HEIGHT       = 12;
constexpr uint32_t OLED_ANIM_INTERVAL_MS = 55UL;  // ~18 FPS di task terpisah agar sangat lancar

// ==============================================================================
// >>> [2] KREDENSIAL FIREBASE RESMI ANDA TELAH DITERAPKAN DI SINI <<<
// ==============================================================================
// Ganti dengan SSID dan Password WiFi Anda
const char *WIFI_SSID     = "Bang Bentar";
const char *WIFI_PASSWORD = "12345678";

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
// Jarak sensor ke dasar saat tabung pakan kosong (cm) -> 10.16f agar bacaan 10.0 cm = ~2%
constexpr float CONTAINER_DEPTH_CM  = 10.16f;
// Jarak sensor ke permukaan pelet saat tabung pakan terisi penuh (cm)
constexpr float DISTANCE_FULL_CM    = 2.1f;
// Estimasi bobot pakan saat tabung terisi 100% penuh (gram)
constexpr float HOPPER_MAX_GRAMS    = 360.0f;
// Batas minimum persentase pakan di tabung (di bawah ini dianggap kritis/habis)
constexpr float STOCK_MIN_PERCENT   = 7.0f;

// Kalibrasi Sensor Kekeruhan (Turbidity ADC 12-bit ESP32: 0 - 4095)
// Sesuaikan TURBIDITY_ADC_CLEAR dengan nilai ADC saat probe di udara kering / air jernih
constexpr float TURBIDITY_ADC_CLEAR = 2950.0f; // 0% keruh (udara bersih / air jernih)
constexpr float TURBIDITY_ADC_MID   = 2100.0f; // 50% keruh (mulai keruh)
constexpr float TURBIDITY_ADC_DIRTY = 900.0f;  // 100% keruh (sangat keruh/pekat)

constexpr uint32_t FEED_INTERVAL_MS = 5UL * 60UL * 1000UL; // Interval jeda pakan manual (5 menit)
constexpr uint32_t MAX_FEED_DELAY_MS = 24UL * 60UL * 60UL * 1000UL; // Batas maksimal penundaan pakan fuzzy (24 jam) agar ikan tidak kelaparan
constexpr long     NTP_GMT_OFFSET_SEC = 8L * 3600L; // UTC+8 (WITA). Ubah ke 7L * 3600L untuk WIB atau 9L * 3600L untuk WIT
constexpr uint8_t  MAX_WEB_SCHEDULES  = 12;
constexpr uint32_t DEFAULT_SERVO_OPEN_MS  = 2500; // Durasi total bukaan servo default (2.5 detik = 25g)
constexpr uint8_t  SERVO_CYCLES_COUNT     = 3;    // Jumlah gerakan buka-tutup servo default
constexpr uint32_t SERVO_MIN_STEP_OPEN_MS = 200UL; // Batas bawah durasi buka per gerakan agar servo sempat mencapai 70°
constexpr uint32_t SERVO_STEP_CLOSE_MS    = 550UL; // Jeda servo menutup penuh antar gerakan (ms)
constexpr int SERVO_CLOSED_DEG      = 0;     // Sudut servo tertutup rapat
constexpr int SERVO_OPEN_DEG        = 70;     // Sudut servo terbuka menuang pakan

// Inisialisasi Objek Hardware & Server
OneWire oneWire(PIN_ONEWIRE);
DallasTemperature tempSensor(&oneWire);
Servo feeder;
WebServer localServer(80); // Fallback Web Server lokal
Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, OLED_RESET);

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
float  feederGramPerSec   = 10.0f; // Hasil kalibrasi laju keluar pakan (gram per 1 detik bukaan servo)

volatile bool feeding  = false;
uint32_t feedStartedAt = 0;
uint32_t currentFeedDurationMs = DEFAULT_SERVO_OPEN_MS;
uint32_t currentFeedStepOpenMs = DEFAULT_SERVO_OPEN_MS / SERVO_CYCLES_COUNT;
uint8_t  feedCycleCurrent = 0;
uint8_t  feedCycleTarget  = SERVO_CYCLES_COUNT;
bool     servoIsOpen      = false;
uint32_t servoStepAt      = 0;
uint32_t lastFeedAt    = 0;
uint32_t fuzzyDelayStartedAt = 0; // Waktu awal penundaan pakan akibat skor fuzzy rendah
uint32_t lastSampleAt  = 0;
uint32_t lastUploadAt  = 0;
uint32_t lastCheckTriggerAt = 0;
uint32_t lastCheckFishProfileAt = 0;
uint32_t lastCheckSchedulesAt = 0;
uint32_t wifiLostAt = 0;
bool     wasWifiConnected = false;
bool     ntpTimeInitialized = false;

// Jadwal Pakan dari Web Dashboard (otomatis disinkronkan dari Firebase /pond/schedules)
struct FeedScheduleItem {
  uint8_t hour;
  uint8_t minute;
  uint16_t grams;
  bool enabled;
};

FeedScheduleItem webSchedules[MAX_WEB_SCHEDULES] = {
  { 7,  30, 50, true },
  { 12, 30, 50, true },
  { 17,  0, 50, true },
  { 21,  0, 10, true }
};
uint8_t webScheduleCount = 4;
char lastTriggeredScheduleHM[6] = "";

// Variabel Status & Animasi OLED
bool         oledAvailable   = false;
uint8_t      oledAddress     = 0x3C;
int16_t      fishPosX        = -24;
uint8_t      fishAnimStep    = 0;
TaskHandle_t oledTaskHandle  = nullptr;

// Posisi butiran pakan jatuh saat servo memberi pakan (feeding == true)
constexpr uint8_t PELLET_COUNT = 4;
int16_t pelletX[PELLET_COUNT]  = {84, 92, 88, 98};
int16_t pelletY[PELLET_COUNT]  = {14, 18, 24, 16};
uint8_t biteFlashTicks         = 0;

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

  // Status Teks Keputusan Logika Fuzzy Sugeno (Selaras dengan Pengaman Porsi Bertingkat)
  const bool failsafeActive = (fuzzyDelayStartedAt > 0 && (millis() - fuzzyDelayStartedAt >= MAX_FEED_DELAY_MS));
  if (foodLevelPercent <= STOCK_MIN_PERCENT) {
    sugenoDecision = "Pakan Habis / Kritis (Ultrasonik)";
  } else if (sugenoScore >= 0.75f) {
    sugenoDecision = "Sangat Layak (Porsi Penuh 120%)";
  } else if (sugenoScore >= 0.50f) {
    sugenoDecision = "Cukup Layak (Porsi Optimal ~90%)";
  } else if (sugenoScore >= 0.35f) {
    sugenoDecision = "Waspada Air (~65%)";
  } else if (failsafeActive) {
    sugenoDecision = "Failsafe Darurat (Porsi Minimal ~55%)";
  } else if (tempForFuzzy > fishTempMax + 2.5f) {
    sugenoDecision = "Waspada Kritis (~55%): Suhu Air Terlalu Hangat";
  } else if (tempForFuzzy < fishTempMin - 2.0f) {
    sugenoDecision = "Waspada Kritis (~55%): Suhu Air Terlalu Dingin";
  } else if (turbForFuzzy > fishTurbidityMax + 15.0f) {
    sugenoDecision = "Waspada Kritis (~55%): Air Kolam Terlalu Keruh";
  } else {
    sugenoDecision = "Waspada Kritis (~55%): Air Kolam Keruh";
  }
}

/**
 * Menentukan jumlah siklus gerakan servo (1-3) berdasarkan skor Fuzzy Sugeno
 */
uint8_t getFuzzyTargetCycles(float score) {
  if (score >= 0.75f) return SERVO_CYCLES_COUNT; // Porsi penuh (3 siklus)
  if (score >= 0.50f) return 2;                  // Porsi optimal (2 siklus)
  if (score >= 0.35f) return 2;                  // Waspada air (2 siklus)
  return 1;                                      // Tetap ikuti jadwal user dengan porsi minimal (1 siklus)
}

// ==============================================================================
// 7. KONTROL MOTOR SERVO DISPENSER PAKAN (3 KALI GERAKAN BUKA-TUTUP NON-BLOCKING)
// ==============================================================================
void triggerFeederAction(uint32_t now, uint32_t durationMs, const char* reason, bool bypassCooldown = false, uint8_t cycles = SERVO_CYCLES_COUNT) {
  if (feeding) {
    Serial.println("[Feeder] Diabaikan: Siklus gerakan servo sedang berlangsung.");
    return;
  }

  if (isfinite(foodLevelPercent) && foodLevelPercent <= STOCK_MIN_PERCENT) {
    if (!bypassCooldown) {
      Serial.println("[Feeder] Dibatalkan: Stok pakan di tabung habis/kritis berdasarkan sensor ultrasonik!");
      return;
    }
    Serial.printf("[Feeder] PERINGATAN: Stok pakan rendah (%.1f%%), tetap menjalankan perintah manual.\n", foodLevelPercent);
  }

  // Pengaman hardware: pastikan ada jeda minimal 5 menit antar pemberian pakan jika bukan bypass
  if (!bypassCooldown && lastFeedAt > 0 && (now - lastFeedAt < FEED_INTERVAL_MS)) {
    uint32_t remainingMs = FEED_INTERVAL_MS - (now - lastFeedAt);
    uint32_t remSec = (remainingMs + 999UL) / 1000UL;
    Serial.printf("[Feeder] Ditolak: Jeda 5 menit masih berlangsung (%lu detik tersisa). Menghindari overfeeding.\n", remSec);
    return;
  }

  // Validasi batas aman durasi total bukaan & jumlah siklus gerakan servo
  if (durationMs == 0) durationMs = DEFAULT_SERVO_OPEN_MS;
  if (durationMs < 500) durationMs = 500;
  if (durationMs > 30000) durationMs = 30000;
  if (cycles == 0 || cycles > 10) cycles = SERVO_CYCLES_COUNT;

  uint32_t stepOpenMs = durationMs / cycles;
  if (stepOpenMs < SERVO_MIN_STEP_OPEN_MS) {
    stepOpenMs = SERVO_MIN_STEP_OPEN_MS;
  }

  if (!feeder.attached()) {
    feeder.setPeriodHertz(50);
    feeder.attach(PIN_SERVO, 500, 2400);
  }

  currentFeedDurationMs = durationMs;
  currentFeedStepOpenMs = stepOpenMs;
  feedCycleTarget = cycles;
  feedCycleCurrent = 1;
  servoIsOpen = true;
  feedStartedAt = millis(); // Catat waktu tepat saat gerakan pertama servo dimulai
  servoStepAt = feedStartedAt;
  feeding = true;
  fuzzyDelayStartedAt = 0; // Reset timer penundaan karena pakan sudah dijalankan

  Serial.printf("[Feeder] >>> MEMULAI GERAKAN SERVO %u KALI (%s | buka %lu ms/gerakan, target total %lu ms) - Gerakan 1/%u (BUKA)... <<<\n",
                feedCycleTarget, reason, currentFeedStepOpenMs, currentFeedDurationMs, feedCycleTarget);
  feeder.write(SERVO_OPEN_DEG);
}

void updateFeeder(uint32_t now) {
  // Menjalankan siklus gerakan buka-tutup servo sebanyak feedCycleTarget kali secara non-blocking
  if (feeding) {
    if (now < servoStepAt) return; // Cegah underflow unsigned jika trigger berasal dari siklus loop yang sama

    if (servoIsOpen) {
      if (now - servoStepAt >= currentFeedStepOpenMs) {
        feeder.write(SERVO_CLOSED_DEG);
        servoIsOpen = false;
        servoStepAt = now;
        Serial.printf("[Feeder] Gerakan %u/%u (TUTUP)\n", feedCycleCurrent, feedCycleTarget);
      }
    } else {
      if (now - servoStepAt >= SERVO_STEP_CLOSE_MS) {
        if (feedCycleCurrent < feedCycleTarget) {
          feedCycleCurrent++;
          servoIsOpen = true;
          servoStepAt = now;
          feeder.write(SERVO_OPEN_DEG);
          Serial.printf("[Feeder] Gerakan %u/%u (BUKA)...\n", feedCycleCurrent, feedCycleTarget);
        } else {
          feeding = false;
          lastFeedAt = now;
          uint32_t actualDuration = now - feedStartedAt;
          Serial.printf("[Feeder] >>> SELESAI: Servo telah bergerak %u kali dan kembali tertutup (total siklus %lu ms / %.2f detik, buka %lu ms/gerakan). <<<\n",
                        feedCycleTarget, actualDuration, actualDuration / 1000.0f, currentFeedStepOpenMs);
        }
      }
    }
    return;
  }

  // Pakan Otomatis & Fuzzy Sugeno mengikuti Jadwal yang dimasukkan User pada Web Dashboard
  if (!isfinite(turbidityAdc) || !isfinite(foodLevelPercent)) return;
  if (foodLevelPercent <= STOCK_MIN_PERCENT) return;

  time_t nowEpoch = time(nullptr);
  if (nowEpoch < 1700000000L) return; // Menunggu sinkronisasi jam NTP (non-blocking)
  struct tm timeinfo;
  localtime_r(&nowEpoch, &timeinfo);

  char currentHM[6];
  snprintf(currentHM, sizeof(currentHM), "%02d:%02d", timeinfo.tm_hour, timeinfo.tm_min);

  // Hindari eksekusi/pengecekan berulang pada menit yang sama
  if (strcmp(lastTriggeredScheduleHM, currentHM) == 0) return;

  int matchedIdx = -1;
  for (uint8_t i = 0; i < webScheduleCount; i++) {
    if (webSchedules[i].enabled &&
        webSchedules[i].hour == (uint8_t)timeinfo.tm_hour &&
        webSchedules[i].minute == (uint8_t)timeinfo.tm_min) {
      matchedIdx = i;
      break;
    }
  }
  if (matchedIdx < 0) return;

  // Tandai menit ini sudah dievaluasi
  strncpy(lastTriggeredScheduleHM, currentHM, sizeof(lastTriggeredScheduleHM));
  lastTriggeredScheduleHM[5] = '\0';

  // Jika baru saja dipicu oleh Web Dashboard dalam 90 detik terakhir, jangan pakan ganda
  if (lastFeedAt > 0 && (now - lastFeedAt < 90000UL)) {
    Serial.printf("[Jadwal %s] Dilewati: pakan baru saja dijalankan oleh trigger web.\n", currentHM);
    return;
  }

  const uint16_t baseGrams = max((uint16_t)25, webSchedules[matchedIdx].grams);
  const uint8_t targetCycles = getFuzzyTargetCycles(sugenoScore);
  const float rate = (feederGramPerSec >= 0.5f) ? feederGramPerSec : 10.0f;

  if (targetCycles > 0) {
    fuzzyDelayStartedAt = 0;
    float ratio = 0.55f;
    const char* feedReason = "Jadwal Web + Fuzzy (Porsi Minimal)";
    if (sugenoScore >= 0.75f) {
      ratio = 1.20f;
      feedReason = "Jadwal Web + Fuzzy (Porsi Penuh 120%)";
    } else if (sugenoScore >= 0.50f) {
      ratio = 0.90f;
      feedReason = "Jadwal Web + Fuzzy (Porsi Optimal ~90%)";
    } else if (sugenoScore >= 0.35f) {
      ratio = 0.65f;
      feedReason = "Jadwal Web + Fuzzy (Waspada Air ~65%)";
    }
    const long adjustedGrams = max(12L, lroundf(baseGrams * ratio));
    const uint32_t autoDurationMs = (uint32_t)((adjustedGrams / rate) * 1000.0f);
    Serial.printf("[Jadwal %s] Menjalankan pakan Fuzzy %ld unit (~%.2f detik, %u siklus).\n",
                  currentHM, adjustedGrams, autoDurationMs / 1000.0f, targetCycles);
    triggerFeederAction(now, autoDurationMs, feedReason, true, targetCycles);
  } else {
    // Skor < 0.35: tunda sementara, namun pantau durasi agar tidak melebihi batas maksimal puasa (24 jam)
    if (fuzzyDelayStartedAt == 0) {
      fuzzyDelayStartedAt = (now == 0) ? 1UL : now;
      Serial.printf("[Jadwal %s] Pakan ditunda sementara oleh Fuzzy Sugeno (Skor %.2f < 0.35). Timer failsafe 24 jam dimulai.\n",
                    currentHM, sugenoScore);
    } else if ((now - fuzzyDelayStartedAt) >= MAX_FEED_DELAY_MS) {
      fuzzyDelayStartedAt = 0;
      const long emergencyGrams = max(5L, lroundf(baseGrams / 3.0f));
      const uint32_t emergencyDurationMs = (uint32_t)((emergencyGrams / rate) * 1000.0f);
      Serial.printf("[Jadwal %s | Fuzzy Failsafe] Penundaan melebihi 24 jam (Skor %.2f). Mengeluarkan porsi darurat %ld g (1 siklus)!\n",
                    currentHM, sugenoScore, emergencyGrams);
      triggerFeederAction(now, emergencyDurationMs, "Jadwal Web + Failsafe Darurat (24 Jam)", true, 1);
    } else {
      Serial.printf("[Jadwal %s] Masih ditunda oleh Fuzzy Sugeno (Skor %.2f < 0.35).\n", currentHM, sugenoScore);
    }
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
    body += "\"sisa_pakan\":" + String(isfinite(stockGrams) ? stockGrams : HOPPER_MAX_GRAMS, 1) + ",";
    body += "\"stockGrams\":" + String(isfinite(stockGrams) ? stockGrams : HOPPER_MAX_GRAMS, 1) + ",";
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
        float newGramSec = parseJsonFloat(payload, "gram_per_sec");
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
        if (newGramSec >= 0.5f && newGramSec <= 100.0f) {
          if (fabs(feederGramPerSec - newGramSec) > 0.01f) {
            feederGramPerSec = newGramSec;
            updated = true;
          }
        }
        if (newName.length() > 0 && activeFishName != newName) {
          activeFishName = newName;
          updated = true;
        }

        if (updated) {
          Serial.printf("[Profil Ikan] Sinkron Firebase: %s | Suhu Ideal: %.1f-%.1f C | Batas Keruh Maks: %.0f%% | Kalibrasi: %.1f g/detik\n",
                        activeFishName.c_str(), fishTempMin, fishTempMax, fishTurbidityMax, feederGramPerSec);
        }
      }
    }
    http.end();
  }
}

void initNtpClock() {
  if (ntpTimeInitialized || WiFi.status() != WL_CONNECTED) return;
  configTime(NTP_GMT_OFFSET_SEC, 0, "pool.ntp.org", "time.nist.gov", "time.google.com");
  ntpTimeInitialized = true;
  Serial.printf("[NTP] Sinkronisasi jam waktu lokal dimulai (UTC%+ld).\n", NTP_GMT_OFFSET_SEC / 3600L);
}

/**
 * Mengambil daftar jadwal pakan otomatis yang dimasukkan user dari Firebase /pond/schedules.json
 */
void checkFirebaseSchedules() {
  if (WiFi.status() != WL_CONNECTED || FIREBASE_URL[0] == '\0') return;

  WiFiClientSecure client;
  if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
    client.setCACert(FIREBASE_ROOT_CA);
  } else {
    client.setInsecure();
  }

  HTTPClient http;
  http.setTimeout(4000);
  String url = String(FIREBASE_URL) + "/pond/schedules.json";
  if (FIREBASE_AUTH_TOKEN[0] != '\0') {
    url += "?auth=" + String(FIREBASE_AUTH_TOKEN);
  }

  if (http.begin(client, url)) {
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
      String payload = http.getString();
      if (payload.length() > 2 && payload != "null") {
        FeedScheduleItem parsed[MAX_WEB_SCHEDULES];
        uint8_t parsedCount = 0;

        int pos = 0;
        while (pos < (int)payload.length() && parsedCount < MAX_WEB_SCHEDULES) {
          int objStart = payload.indexOf('{', pos);
          if (objStart < 0) break;
          int objEnd = payload.indexOf('}', objStart);
          if (objEnd < 0) break;

          String obj = payload.substring(objStart, objEnd + 1);
          String timeStr = parseJsonString(obj, "time");
          long gramsVal = parseJsonInt(obj, "grams");
          bool isEnabled = (obj.indexOf("\"enabled\":false") < 0 && obj.indexOf("\"enabled\": false") < 0);

          int colonIdx = timeStr.indexOf(':');
          if (colonIdx > 0) {
            int hh = timeStr.substring(0, colonIdx).toInt();
            int mm = timeStr.substring(colonIdx + 1).toInt();
            if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
              parsed[parsedCount].hour = (uint8_t)hh;
              parsed[parsedCount].minute = (uint8_t)mm;
              parsed[parsedCount].grams = (gramsVal >= 5 && gramsVal <= 500) ? (uint16_t)gramsVal : 25;
              parsed[parsedCount].enabled = isEnabled;
              parsedCount++;
            }
          }
          pos = objEnd + 1;
        }

        if (parsedCount > 0) {
          bool changed = (parsedCount != webScheduleCount);
          if (!changed) {
            for (uint8_t i = 0; i < parsedCount; i++) {
              if (parsed[i].hour != webSchedules[i].hour ||
                  parsed[i].minute != webSchedules[i].minute ||
                  parsed[i].grams != webSchedules[i].grams ||
                  parsed[i].enabled != webSchedules[i].enabled) {
                changed = true;
                break;
              }
            }
          }

          if (changed) {
            webScheduleCount = parsedCount;
            for (uint8_t i = 0; i < parsedCount; i++) {
              webSchedules[i] = parsed[i];
            }
            Serial.printf("[Jadwal Web] Sinkronisasi %u jadwal dari Firebase:\n", webScheduleCount);
            for (uint8_t i = 0; i < webScheduleCount; i++) {
              Serial.printf("  - %02u:%02u | %u g | %s\n",
                            webSchedules[i].hour, webSchedules[i].minute, webSchedules[i].grams,
                            webSchedules[i].enabled ? "AKTIF" : "NONAKTIF");
            }
          }
        }
      }
    }
    http.end();
  }
}

/**
 * Membersihkan sisa perintah trigger_feed:true di Firebase saat ESP32 baru boot
 * atau baru pulih dari putus WiFi agar tidak memicu "pakan hantu" tertunda.
 */
void clearStaleFirebaseFeedTrigger(const char* stageLabel) {
  if (WiFi.status() != WL_CONNECTED || FIREBASE_URL[0] == '\0') return;

  WiFiClientSecure client;
  if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
    client.setCACert(FIREBASE_ROOT_CA);
  } else {
    client.setInsecure();
  }

  String url = String(FIREBASE_URL) + "/pond/control.json";
  if (FIREBASE_AUTH_TOKEN[0] != '\0') {
    url += "?auth=" + String(FIREBASE_AUTH_TOKEN);
  }

  HTTPClient http;
  http.setTimeout(4000);
  if (http.begin(client, url)) {
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
      String payload = http.getString();
      if (payload.indexOf("\"trigger_feed\":true") >= 0 || payload.indexOf("\"trigger_feed\": true") >= 0) {
        http.end();
        client.stop();

        WiFiClientSecure patchClient;
        if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
          patchClient.setCACert(FIREBASE_ROOT_CA);
        } else {
          patchClient.setInsecure();
        }
        HTTPClient patchHttp;
        patchHttp.setTimeout(4000);
        if (patchHttp.begin(patchClient, url)) {
          patchHttp.addHeader("Content-Type", "application/json");
          int patchCode = patchHttp.PATCH("{\"trigger_feed\":false,\"dispense_gram\":0,\"duration_sec\":0,\"duration_ms\":0,\"servo_cycles\":0}");
          patchHttp.end();
          patchClient.stop();
          Serial.printf("[Firebase] Sisa trigger_feed lama dibersihkan saat %s (HTTP %d) — pakan hantu dicegah.\n", stageLabel, patchCode);
        }
        return;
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

        // 3. Jika tidak ada, konversi dari dispense_gram menggunakan kalibrasi feederGramPerSec
        if (targetDurationMs == 0) {
          long grams = parseJsonInt(payload, "dispense_gram");
          if (grams > 0) {
            const float rate = (feederGramPerSec >= 0.5f) ? feederGramPerSec : 10.0f;
            targetDurationMs = (uint32_t)((grams / rate) * 1000.0f);
          }
        }

        if (targetDurationMs == 0) {
          targetDurationMs = DEFAULT_SERVO_OPEN_MS;
        }

        long reqCycles = parseJsonInt(payload, "servo_cycles");
        uint8_t targetCycles = (reqCycles >= 1 && reqCycles <= 10) ? (uint8_t)reqCycles : SERVO_CYCLES_COUNT;

        const uint32_t estStepOpenMs = max(SERVO_MIN_STEP_OPEN_MS, targetDurationMs / targetCycles);
        Serial.printf("[Feeder] Perintah servo diterima: %u kali gerakan (target buka %lu ms, ~%lu ms/gerakan, estimasi total %lu ms).\n",
                      targetCycles, targetDurationMs, estStepOpenMs,
                      (uint32_t)targetCycles * (estStepOpenMs + SERVO_STEP_CLOSE_MS));

        // Reset trigger di Firebase terlebih dahulu agar tidak memicu pakan berulang
        http.end();
        client.stop();

        WiFiClientSecure patchClient;
        if (FIREBASE_ROOT_CA != nullptr && strlen(FIREBASE_ROOT_CA) > 0) {
          patchClient.setCACert(FIREBASE_ROOT_CA);
        } else {
          patchClient.setInsecure();
        }
        HTTPClient patchHttp;
        patchHttp.setTimeout(4000);
        if (patchHttp.begin(patchClient, url)) {
          patchHttp.addHeader("Content-Type", "application/json");
          int patchCode = patchHttp.PATCH("{\"trigger_feed\":false,\"dispense_gram\":0,\"duration_sec\":0,\"duration_ms\":0,\"servo_cycles\":0}");
          patchHttp.end();
          patchClient.stop();
          Serial.printf("[Firebase] Trigger pakan di-reset ke false (HTTP %d).\n", patchCode);
        }

        // GERAKKAN SERVO SETELAH URUSAN JARINGAN SELESAI
        // Dengan demikian waktu aktuasi servo murni dan akurat tanpa terpotong delay HTTP!
        triggerFeederAction(millis(), targetDurationMs, "Web Dashboard Trigger", true, targetCycles);
        return;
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
  json += "\"sisa_pakan\":" + String(isfinite(stockGrams) ? stockGrams : HOPPER_MAX_GRAMS, 1) + ",";
  json += "\"stockGrams\":" + String(isfinite(stockGrams) ? stockGrams : HOPPER_MAX_GRAMS, 1) + ",";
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
  uint8_t targetCycles = SERVO_CYCLES_COUNT;
  if (localServer.hasArg("duration_ms")) {
    durMs = localServer.arg("duration_ms").toInt();
  } else if (localServer.hasArg("duration_sec")) {
    durMs = (uint32_t)(localServer.arg("duration_sec").toFloat() * 1000.0f);
  } else if (localServer.hasArg("grams") || localServer.hasArg("gram")) {
    float g = localServer.hasArg("grams") ? localServer.arg("grams").toFloat() : localServer.arg("gram").toFloat();
    const float rate = (feederGramPerSec >= 0.5f) ? feederGramPerSec : 10.0f;
    durMs = (uint32_t)((g / rate) * 1000.0f);
  }
  if (localServer.hasArg("servo_cycles")) {
    long c = localServer.arg("servo_cycles").toInt();
    if (c >= 1 && c <= 10) targetCycles = (uint8_t)c;
  }
  triggerFeederAction(millis(), durMs, "Local HTTP /feed", true, targetCycles);
  localServer.sendHeader("Access-Control-Allow-Origin", "*");
  localServer.send(200, "application/json", "{\"status\":\"ok\",\"message\":\"Pakan dikeluarkan\",\"duration_ms\":" + String(durMs) + ",\"servo_cycles\":" + String(targetCycles) + "}");
}

// ==============================================================================
// 10. ANIMASI IKAN OLED SSD1306 (I2C 128x64, TASK TERPISAH AGAR BEBAS STUTTER)
// ==============================================================================
const uint8_t FISH_FRAME_UP[] PROGMEM = {
  0x00, 0x3C, 0x00,
  0x60, 0x7E, 0x00,
  0x70, 0xFF, 0x80,
  0x38, 0xFF, 0xC0,
  0x1D, 0xFE, 0x60,
  0x0F, 0xFF, 0xF0,
  0x07, 0xFF, 0xF0,
  0x03, 0xFF, 0xE0,
  0x01, 0xFF, 0xC0,
  0x00, 0xFF, 0x80,
  0x00, 0x7E, 0x00,
  0x00, 0x38, 0x00
};

const uint8_t FISH_FRAME_MID[] PROGMEM = {
  0x00, 0x3C, 0x00,
  0x00, 0x7E, 0x00,
  0x40, 0xFF, 0x80,
  0x61, 0xFF, 0xC0,
  0x3B, 0xFE, 0x60,
  0x1F, 0xFF, 0xF0,
  0x1F, 0xFF, 0xF0,
  0x3B, 0xFF, 0xE0,
  0x61, 0xFF, 0xC0,
  0x40, 0xFF, 0x80,
  0x00, 0x7E, 0x00,
  0x00, 0x38, 0x00
};

const uint8_t FISH_FRAME_DOWN[] PROGMEM = {
  0x00, 0x1E, 0x00,
  0x00, 0x7E, 0x00,
  0x00, 0xFF, 0x80,
  0x01, 0xFF, 0xC0,
  0x03, 0xFE, 0x60,
  0x07, 0xFF, 0xE0,
  0x0F, 0xFF, 0xF0,
  0x1D, 0xFF, 0xE0,
  0x38, 0xFF, 0xC0,
  0x70, 0xFF, 0x80,
  0x60, 0x7E, 0x00,
  0x00, 0x38, 0x00
};

// Frame mulut ikan terbuka lebar saat menyantap pakan
const uint8_t FISH_FRAME_EAT_OPEN[] PROGMEM = {
  0x00, 0x3C, 0x00,
  0x00, 0x7E, 0x00,
  0x40, 0xFF, 0x80,
  0x61, 0xFF, 0xC0,
  0x3B, 0xFE, 0x40,
  0x1F, 0xFF, 0x00,
  0x1F, 0xFF, 0x00,
  0x3B, 0xFF, 0xC0,
  0x61, 0xFF, 0xC0,
  0x40, 0xFF, 0x80,
  0x00, 0x7E, 0x00,
  0x00, 0x38, 0x00
};

// Kurva ayunan vertikal 16-langkah (±5 px) & dorongan gerak ekor yang halus
const int8_t  SWIM_BOB_Y[16]  = {0, 2, 3, 4, 5, 4, 3, 2, 0, -2, -3, -4, -5, -4, -3, -2};
const uint8_t SWIM_STEP_X[4]  = {2, 2, 3, 1};
const uint8_t* const FISH_FRAMES[4] = {
  FISH_FRAME_UP, FISH_FRAME_MID, FISH_FRAME_DOWN, FISH_FRAME_MID
};

uint8_t detectOledI2CAddress() {
  const uint8_t candidates[] = {0x3C, 0x3D};
  for (uint8_t addr : candidates) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      return addr;
    }
  }
  return 0;
}

void renderFishAnimation() {
  if (!oledAvailable) return;

  // Salin variabel status ke lokal agar konsisten selama render 1 frame (Core 0)
  const bool isFeedingNow = feeding;
  const uint32_t nowMs = millis();
  const uint32_t lastFeedNow = lastFeedAt;
  const float tempNow = waterC;
  const bool tempOkNow = tempSensorOk;
  const float turbNow = turbidityNtu;
  const float foodPctNow = foodLevelPercent;
  const float minTempNow = fishTempMin;
  const float maxTempNow = fishTempMax;
  const float maxTurbNow = fishTurbidityMax;

  display.clearDisplay();
  display.setTextSize(1);
  display.setTextWrap(false);
  display.setTextColor(SSD1306_WHITE);

  // 1. Baris Status Atas (Y: 0..8): Suhu Air, Kekeruhan Air, Level Pakan
  char bufTemp[12];
  if (tempOkNow && isfinite(tempNow)) {
    snprintf(bufTemp, sizeof(bufTemp), "S:%.1fC", tempNow);
  } else {
    snprintf(bufTemp, sizeof(bufTemp), "S:--.-C");
  }
  char bufTurb[10];
  if (isfinite(turbNow)) {
    snprintf(bufTurb, sizeof(bufTurb), "K:%d%%", (int)lroundf(turbNow));
  } else {
    snprintf(bufTurb, sizeof(bufTurb), "K:--%%");
  }
  char bufStock[10];
  if (isfinite(foodPctNow)) {
    snprintf(bufStock, sizeof(bufStock), "P:%d%%", (int)lroundf(foodPctNow));
  } else {
    snprintf(bufStock, sizeof(bufStock), "P:--%%");
  }

  display.setCursor(0, 0);
  display.print(bufTemp);
  display.setCursor(50, 0);
  display.print(bufTurb);
  display.setCursor(92, 0);
  display.print(bufStock);

  // 2. Gelombang permukaan air bergerak halus di bawah header (Y: 11..12)
  for (int16_t x = -10; x < OLED_WIDTH; x += 10) {
    int16_t wx = x + ((fishAnimStep * 2) % 10);
    int16_t waveY = 11 + (((x / 10 + (fishAnimStep / 2)) % 2 == 0) ? 0 : 1);
    display.drawLine(wx, waveY, wx + 6, waveY, SSD1306_WHITE);
  }

  // 3. Zona Berenang Ikan (Y: 16..48)
  int16_t fishY = 26 + SWIM_BOB_Y[fishAnimStep % 16];
  const bool justFed = (!isFeedingNow && lastFeedNow > 0 && (nowMs - lastFeedNow < 20000UL));

  if (isFeedingNow) {
    // Gambar butiran pakan jatuh dari atas menuju mulut ikan
    bool pelletNearMouth = false;
    int16_t mouthX = fishPosX + FISH_BMP_WIDTH - 2;
    int16_t mouthY = fishY + 6;

    for (uint8_t i = 0; i < PELLET_COUNT; i++) {
      if (pelletY[i] >= 14 && pelletY[i] <= 48) {
        display.fillCircle(pelletX[i], pelletY[i], 1, SSD1306_WHITE);
      }
      if (abs(pelletX[i] - mouthX) <= 10 && abs(pelletY[i] - mouthY) <= 8) {
        pelletNearMouth = true;
      }
    }

    // Pilih frame mulut terbuka saat menyambar pakan, atau kibasan ekor cepat
    const uint8_t* frame = (pelletNearMouth || (fishAnimStep % 4 < 2))
                           ? FISH_FRAME_EAT_OPEN
                           : FISH_FRAMES[(fishAnimStep / 2) % 4];
    display.drawBitmap(fishPosX, fishY, frame, FISH_BMP_WIDTH, FISH_BMP_HEIGHT, SSD1306_WHITE);

    // Efek percikan kecil saat pakan berhasil dimakan
    if (biteFlashTicks > 0) {
      display.drawPixel(mouthX + 4, mouthY - 3, SSD1306_WHITE);
      display.drawPixel(mouthX + 6, mouthY, SSD1306_WHITE);
      display.drawPixel(mouthX + 4, mouthY + 3, SSD1306_WHITE);
    }
  } else {
    // Mode berenang normal
    const uint8_t* frame = FISH_FRAMES[(fishAnimStep / 2) % 4];
    display.drawBitmap(fishPosX, fishY, frame, FISH_BMP_WIDTH, FISH_BMP_HEIGHT, SSD1306_WHITE);

    // Tiga gelembung udara naik halus dengan goyangan horizontal
    int16_t bubbleBaseX = fishPosX + FISH_BMP_WIDTH + 2;
    if (bubbleBaseX >= 0 && bubbleBaseX < OLED_WIDTH - 6) {
      int8_t wobble = ((fishAnimStep / 2) % 2 == 0) ? 1 : -1;
      int16_t b1Y = fishY + 4 - ((fishAnimStep % 8) * 2);
      int16_t b2Y = fishY - 1 - (((fishAnimStep + 3) % 8) * 2);
      int16_t b3Y = fishY - 6 - (((fishAnimStep + 6) % 8) * 2);
      if (b1Y > 14) display.drawCircle(bubbleBaseX + wobble, b1Y, 1, SSD1306_WHITE);
      if (b2Y > 14) display.drawCircle(bubbleBaseX + 3 - wobble, b2Y, 1, SSD1306_WHITE);
      if (b3Y > 14) display.drawCircle(bubbleBaseX + 5 + wobble, b3Y, 2, SSD1306_WHITE);
    }

    // Gelembung ucapan kecil di atas ikan saat baru selesai makan
    if (justFed && fishPosX >= 4 && fishPosX <= OLED_WIDTH - 36) {
      int16_t tagY = max((int16_t)14, (int16_t)(fishY - 9));
      display.setCursor(fishPosX + 2, tagY);
      display.print("NYAM!");
    }
  }

  // 4. Baris Pemberitahuan Status Ikan di Bawah (Y: 52..63)
  char notifText[24];
  bool highlightNotif = false;

  if (isFeedingNow) {
    snprintf(notifText, sizeof(notifText), "Ikan sedang makan...");
    highlightNotif = true;
  } else if (justFed) {
    snprintf(notifText, sizeof(notifText), "SUDAH MAKAN (Kenyang)");
    highlightNotif = true;
  } else {
    const uint8_t phase = (uint8_t)((nowMs / 3500UL) % 2UL);
    if (phase == 0) {
      if (lastFeedNow > 0) {
        uint32_t elapsedSec = (nowMs - lastFeedNow) / 1000UL;
        if (elapsedSec < 60UL) {
          snprintf(notifText, sizeof(notifText), "Sudah makan (<1m)");
        } else if (elapsedSec < 3600UL) {
          snprintf(notifText, sizeof(notifText), "Sudah makan (%lum)", elapsedSec / 60UL);
        } else {
          snprintf(notifText, sizeof(notifText), "Sudah makan (%luj)", elapsedSec / 3600UL);
        }
      } else {
        snprintf(notifText, sizeof(notifText), "Menunggu jadwal makan");
      }
    } else {
      if (!tempOkNow || !isfinite(tempNow)) {
        snprintf(notifText, sizeof(notifText), "Cek sensor suhu GPIO4");
      } else if (tempNow > maxTempNow + 2.5f) {
        snprintf(notifText, sizeof(notifText), "Air Hangat (>%.0fC)!", maxTempNow);
      } else if (tempNow < minTempNow - 2.0f) {
        snprintf(notifText, sizeof(notifText), "Air Dingin (<%.0fC)!", minTempNow);
      } else if (isfinite(turbNow) && turbNow > maxTurbNow) {
        snprintf(notifText, sizeof(notifText), "Air Keruh (%d%%)!", (int)lroundf(turbNow));
      } else {
        snprintf(notifText, sizeof(notifText), "Air Ideal & Nyaman");
      }
    }
  }

  if (highlightNotif) {
    display.fillRect(0, 52, OLED_WIDTH, 12, SSD1306_WHITE);
    display.setTextColor(SSD1306_BLACK);
    display.setCursor(2, 54);
    display.print(notifText);
    display.setTextColor(SSD1306_WHITE);
  } else {
    display.drawFastHLine(0, 52, OLED_WIDTH, SSD1306_WHITE);
    display.setCursor(0, 55);
    display.print(notifText);
  }

  display.display();
}

void oledAnimTask(void* pvParameters) {
  (void)pvParameters;
  for (;;) {
    if (oledAvailable) {
      if (feeding) {
        // Arahkan ikan mendekati area jatuhnya pakan (sekitar x = 58..64)
        const int16_t feedZoneX = 58;
        if (fishPosX < feedZoneX - 2) {
          fishPosX += 4;
        } else if (fishPosX > feedZoneX + 4) {
          fishPosX -= 3;
        } else {
          // Gerak maju-mundur kecil saat menyambar pakan
          fishPosX += ((fishAnimStep % 4 < 2) ? 1 : -1);
        }

        if (biteFlashTicks > 0) biteFlashTicks--;

        int16_t fishY = 26 + SWIM_BOB_Y[fishAnimStep % 16];
        int16_t mouthX = fishPosX + FISH_BMP_WIDTH - 2;
        int16_t mouthY = fishY + 6;

        // Gerakkan butiran pakan jatuh ke bawah di dalam zona berenang (Y: 14..48)
        for (uint8_t i = 0; i < PELLET_COUNT; i++) {
          pelletY[i] += 2 + (i % 2);
          // Jika pakan masuk ke mulut ikan atau melewati dasar zona berenang, reset ke atas
          bool eaten = (abs(pelletX[i] - mouthX) <= 7 && abs(pelletY[i] - mouthY) <= 6);
          if (eaten) {
            biteFlashTicks = 3;
          }
          if (eaten || pelletY[i] > 48) {
            pelletY[i] = 14 + (i * 2);
            pelletX[i] = 80 + ((fishAnimStep * 5 + i * 7) % 20);
          }
        }
      } else {
        // Berenang normal melintasi layar
        fishPosX += SWIM_STEP_X[(fishAnimStep / 2) % 4];
        if (fishPosX > OLED_WIDTH) {
          fishPosX = -FISH_BMP_WIDTH;
        }
      }

      fishAnimStep = (fishAnimStep + 1) % 16;
      renderFishAnimation();
    }
    vTaskDelay(pdMS_TO_TICKS(OLED_ANIM_INTERVAL_MS));
  }
}

void initOled() {
  Wire.begin(PIN_OLED_SDA, PIN_OLED_SCL);
  Wire.setClock(400000); // I2C Fast Mode 400 kHz agar transfer frame cepat (~20 ms)

  uint8_t detectedAddr = detectOledI2CAddress();
  if (detectedAddr == 0) {
    oledAvailable = false;
    Serial.println("[OLED] PERINGATAN: Modul OLED I2C tidak terdeteksi di alamat 0x3C maupun 0x3D.");
    Serial.println("[OLED] Pastikan SDA->GPIO 21, SCL->GPIO 22, VCC->3.3V, GND->GND. Sistem tetap berjalan tanpa OLED.");
    return;
  }

  oledAddress = detectedAddr;
  if (!display.begin(SSD1306_SWITCHCAPVCC, oledAddress)) {
    oledAvailable = false;
    Serial.printf("[OLED] Gagal menginisialisasi SSD1306 pada alamat 0x%02X.\n", oledAddress);
    return;
  }

  oledAvailable = true;
  Serial.printf("[OLED] SSD1306 128x64 (Animasi Ikan Halus FreeRTOS) aktif pada alamat I2C 0x%02X (SDA: GPIO %d, SCL: GPIO %d).\n",
                oledAddress, PIN_OLED_SDA, PIN_OLED_SCL);

  fishPosX = 16;
  fishAnimStep = 0;
  renderFishAnimation();

  // Jalankan animasi di Core 0 agar tidak pernah tersendat saat Core 1 melakukan request HTTPS Firebase
  xTaskCreatePinnedToCore(
    oledAnimTask,
    "OLEDAnimTask",
    4096,
    nullptr,
    1,
    &oledTaskHandle,
    0
  );
}

// ==============================================================================
// 11. SETUP & LOOP UTAMA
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

  // 4. Inisialisasi OLED Display I2C 0.96" (SSD1306)
  initOled();

  // 5. Koneksi WiFi
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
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
    wasWifiConnected = true;
    initNtpClock();
    checkFirebaseFishProfile();
    checkFirebaseSchedules();
    clearStaleFirebaseFeedTrigger("boot");
  } else {
    Serial.println("\nWiFi belum terhubung. Melanjutkan dalam mode offline.");
  }

  // 6. Daftarkan route HTTP server lokal
  localServer.on("/data", HTTP_GET, handleLocalGetData);
  localServer.on("/feed", HTTP_GET, handleLocalFeed);
  localServer.begin();
  Serial.println("Web Server Lokal aktif pada port 80.");
}

void loop() {
  const uint32_t now = millis();

  // Pantau status WiFi: jika sempat terputus > 15 detik lalu pulih, bersihkan trigger sisa
  if (WiFi.status() == WL_CONNECTED) {
    if (!wasWifiConnected) {
      wasWifiConnected = true;
      initNtpClock();
      if (wifiLostAt > 0 && (now - wifiLostAt >= 15000UL)) {
        clearStaleFirebaseFeedTrigger("reconnect WiFi");
      }
      wifiLostAt = 0;
    }
  } else {
    if (wasWifiConnected) {
      wasWifiConnected = false;
      wifiLostAt = now;
    }
  }

  // 1. Layani request HTTP server lokal jika ada
  localServer.handleClient();

  // 2. PRIORITAS UTAMA: Perbarui kondisi motor servo secara real-time per siklus loop
  updateFeeder(millis());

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
    if (feeding) {
      delay(5);
      return;
    }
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

  // 7. Sinkronkan daftar jadwal pakan user dari Firebase setiap 15 detik
  if (now - lastCheckSchedulesAt >= 15000UL) {
    lastCheckSchedulesAt = now;
    checkFirebaseSchedules();
  }

  delay(5);
}
