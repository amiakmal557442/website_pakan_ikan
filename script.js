/**
 * SISTEM PAKAN & MONITORING KOLAM IKAN
 * Logika Aplikasi (JavaScript):
 * - Pemantauan Suhu Air (°C)
 * - Pemantauan Kekeruhan Air (%)
 * - Perhitungan & Kontrol Gram Pakan yang Dikeluarkan
 * - Kalkulator Kebutuhan Pakan Ikan
 * - Manajemen Jadwal Pakan
 * - Integrasi Hardware Arduino / ESP32 / ESP8266 & Mode Simulasi
 */

// ========================================================
// KREDENSIAL FIREBASE RESMI (WEB & DATABASE)
// ========================================================
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBJ56CgfhMKdp9HY9V6o1YbYz7Qb8Q374E",
  authDomain: "connect-esp32-to-database.firebaseapp.com",
  databaseURL: "https://connect-esp32-to-database-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "connect-esp32-to-database",
  storageBucket: "connect-esp32-to-database.firebasestorage.app",
  messagingSenderId: "623633657442",
  appId: "1:623633657442:web:fbf8fbb80f48df125aeb3b"
};

// ========================================================
// 1. STATE & DATA AWAL (Disimpan juga di LocalStorage)
// ========================================================
function getTodayDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DEFAULT_STATE = {
  // Mode default langsung aktif ke Firebase
  mode: 'firebase',
  arduinoIp: 'http://192.168.1.50',
  feedApiUrl: 'http://192.168.1.50/feed?gram=',
  refreshInterval: 3,

  // Endpoint Backend Firebase (PHP Native atau Laravel)
  firebaseApiUrl: 'backend-php/api.php',
  fbRefreshInterval: 3,

  // Kalibrasi Laju Feeder (gram per 1 detik bukaan servo)
  feederGramPerSec: 10,

  // Jeda Pakan Manual (Cooldown 5 Jam) & Pelacak Penundaan Fuzzy
  lastManualFeedTimestamp: 0,
  fuzzyDelayStartedAt: 0,

  // Kapasitas Tabung Pakan (tinggi 15,5 cm, diameter 9 cm, kapasitas penuh 360g)
  storageCapacity: 360, // gram
  storageRemaining: 306, // gram

  // Pakan Hari Ini
  feedDate: getTodayDateKey(),
  feedToday: 0, // gram
  feedTarget: 75, // gram (otomatis mengikuti total jadwal aktif)
  feedCountToday: 0,
  feedManualToday: 0,

  // Sensor
  currentTemp: 28.4,
  currentTurbidity: 18,
  foodDistanceCm: 3.3,
  foodLevelPercent: 85,
  sugenoScore: 0.88,
  sugenoDecision: 'Sangat Layak (Porsi Penuh 100%)',

  // Jadwal Pakan (Disesuaikan porsi bulat & ideal untuk ikan kecil)
  schedules: [
    { id: 1, time: '07:30', grams: 25, enabled: true },
    { id: 2, time: '12:30', grams: 25, enabled: true },
    { id: 3, time: '17:00', grams: 25, enabled: true }
  ],

  // Profil & Tipe Ikan yang Dipakai (Koki, Guppy, Ikan Mas)
  selectedFishId: 'koki',
  fishTypes: [
    {
      id: 'koki',
      name: 'Ikan Koki',
      fullName: 'Ikan Mas Koki',
      latinName: 'Carassius auratus',
      icon: '',
      image: 'image/ikan_koki.jpeg',
      tempMin: 20,
      tempMax: 24,
      turbidityMax: 25,
      feedDesc: 'Pelet mudah cerna 2,5 detik (25g), 2-3x sehari (lambat tenggelam)',
      desc: 'Ikan mas koki bertubuh bulat dengan nafsu makan besar. Membutuhkan air sejuk, filtrasi bersih, dan aerasi kaya oksigen.'
    },
    {
      id: 'guppy',
      name: 'Ikan Guppy',
      fullName: 'Ikan Guppy Hias',
      latinName: 'Poecilia reticulata',
      icon: '',
      image: 'image/ikan_guppy.jfif',
      tempMin: 24,
      tempMax: 28,
      turbidityMax: 30,
      feedDesc: 'Pelet mikro / flake halus 1 detik (10g), 2x sehari',
      desc: 'Ikan hias mungil yang berenang lincah di permukaan air. Menyukai air tropis bersuhu hangat stabil dan arus tenang.'
    },
    {
      id: 'ikan-mas',
      name: 'Ikan Mas',
      fullName: 'Ikan Mas Biasa / Kolam',
      latinName: 'Cyprinus carpio',
      icon: '',
      image: 'image/ikan_mas.jfif',
      tempMin: 25,
      tempMax: 30,
      turbidityMax: 40,
      feedDesc: 'Pelet standar 2,5 - 5 detik (25g-50g), 3x sehari',
      desc: 'Ikan omnivora yang tangguh dan rakus di semua lapisan kolam. Mampu beradaptasi dengan variasi suhu dan kekeruhan air yang lebih luas.'
    }
  ],

  // Riwayat Pembacaan Sensor Air Berbasis Teks
  waterReadings: [
    { time: '17:00:00', temp: 28.5, turb: 18, statusText: 'Ideal & Normal', statusClass: 'status-safe' },
    { time: '16:30:00', temp: 28.4, turb: 17, statusText: 'Ideal & Normal', statusClass: 'status-safe' },
    { time: '16:00:00', temp: 28.6, turb: 18, statusText: 'Ideal & Normal', statusClass: 'status-safe' },
    { time: '15:30:00', temp: 28.7, turb: 19, statusText: 'Ideal & Normal', statusClass: 'status-safe' },
    { time: '15:00:00', temp: 28.5, turb: 17, statusText: 'Ideal & Normal', statusClass: 'status-safe' },
    { time: '14:30:00', temp: 28.1, turb: 16, statusText: 'Ideal & Normal', statusClass: 'status-safe' },
    { time: '14:00:00', temp: 27.8, turb: 15, statusText: 'Ideal & Normal', statusClass: 'status-safe' }
  ]
};

// Ambil state dari localStorage atau gunakan default
let appState = loadState();

function loadState() {
  try {
    const saved = localStorage.getItem('pondmaster_state');
    if (saved) {
      const parsed = JSON.parse(saved);
      const merged = { ...DEFAULT_STATE, ...parsed };
      if (!merged.waterReadings || !Array.isArray(merged.waterReadings) || merged.waterReadings.length === 0) {
        merged.waterReadings = [...DEFAULT_STATE.waterReadings];
      }
      if (merged.mode === 'simulation') {
        merged.mode = 'firebase';
      }
      // Sanitasi nilai jadwal agar selalu bilangan bulat & minimal 5 gram
      if (Array.isArray(merged.schedules)) {
        merged.schedules.forEach(s => {
          s.grams = Math.max(5, Math.round(parseFloat(s.grams) || 25));
        });
      }
      // Sanitasi data tipe ikan (Koki, Guppy, Ikan Mas) + pastikan gambar bawaan terisi
      const defaultFishImgMap = {
        'koki': 'image/ikan_koki.jpeg',
        'guppy': 'image/ikan_guppy.jfif',
        'ikan-mas': 'image/ikan_mas.jfif'
      };
      if (!Array.isArray(merged.fishTypes) || merged.fishTypes.length === 0) {
        merged.fishTypes = [...DEFAULT_STATE.fishTypes];
      } else {
        merged.fishTypes.forEach(f => {
          f.icon = '';
          if (!f.image && defaultFishImgMap[f.id]) {
            f.image = defaultFishImgMap[f.id];
          }
        });
      }
      if (!merged.selectedFishId) {
        merged.selectedFishId = DEFAULT_STATE.selectedFishId;
      }
      // Reset otomatis Pakan Hari Ini jika tanggal berganti
      const todayKey = getTodayDateKey();
      if (merged.feedDate !== todayKey) {
        merged.feedDate = todayKey;
        merged.feedToday = 0;
        merged.feedCountToday = 0;
        merged.feedManualToday = 0;
      }
      merged.storageCapacity = DEFAULT_STATE.storageCapacity;
      merged.feederGramPerSec = Math.max(0.5, Math.min(100, parseFloat(merged.feederGramPerSec) || 10));
      merged.feedToday = Math.max(0, Number(merged.feedToday) || 0);
      merged.feedCountToday = Math.max(0, Number(merged.feedCountToday) || 0);
      merged.feedManualToday = Math.max(0, Number(merged.feedManualToday) || 0);
      return merged;
    }
  } catch (e) {
    console.warn('Gagal memuat state dari storage, memakai default:', e);
  }
  return { ...DEFAULT_STATE };
}

function saveState() {
  try {
    localStorage.setItem('pondmaster_state', JSON.stringify(appState));
  } catch (e) {
    console.warn('Gagal menyimpan state:', e);
  }
}

/**
 * Memastikan penghitung Pakan Hari Ini di-reset otomatis saat berganti hari
 */
function ensureTodayFeedState() {
  const todayKey = getTodayDateKey();
  if (appState.feedDate !== todayKey) {
    appState.feedDate = todayKey;
    appState.feedToday = 0;
    appState.feedCountToday = 0;
    appState.feedManualToday = 0;
    saveState();
    return true;
  }
  return false;
}

/**
 * Menghitung target pakan harian dari total jadwal aktif (atau fallback minimal 25g)
 */
function computeDailyFeedTarget() {
  if (Array.isArray(appState.schedules)) {
    const activeSum = appState.schedules
      .filter(s => s && s.enabled)
      .reduce((sum, s) => sum + Math.max(5, Math.round(parseFloat(s.grams) || 0)), 0);
    if (activeSum > 0) {
      appState.feedTarget = activeSum;
      return activeSum;
    }
  }
  appState.feedTarget = Math.max(25, Number(appState.feedTarget) || 75);
  return appState.feedTarget;
}

// ========================================================
// 2. INISIALISASI ELEMEN DOM
// ========================================================
// Parameter Cards
const tempValueEl = document.getElementById('tempValue');
const tempStatusEl = document.getElementById('tempStatus');
const tempBarEl = document.getElementById('tempBar');

const turbidityValueEl = document.getElementById('turbidityValue');
const turbidityStatusEl = document.getElementById('turbidityStatus');
const turbidityBarEl = document.getElementById('turbidityBar');

const feedTodayValueEl = document.getElementById('feedTodayValue');
const feedTargetLabelEl = document.getElementById('feedTargetLabel');
const feedCountTodayEl = document.getElementById('feedCountToday');
const feedPercentTodayEl = document.getElementById('feedPercentToday');
const feedTodayBarEl = document.getElementById('feedTodayBar');

const storageGramsEl = document.getElementById('storageGrams');
const storageStatusEl = document.getElementById('storageStatus');
const storageBarEl = document.getElementById('storageBar');
const storageDistanceBadge = document.getElementById('storageDistanceBadge');
const storageSensorInfo = document.getElementById('storageSensorInfo');
const storageUnitEl = document.getElementById('storageUnit');
const storagePercentRightEl = document.getElementById('storagePercentRight');
const btnRefill = document.getElementById('btnRefill');

// Ringkasan Konsumsi & Status Perangkat (Realtime)
const feedChartTargetBadgeEl = document.getElementById('feedChartTargetBadge');
const feedChartTotalSummaryEl = document.getElementById('feedChartTotalSummary');
const devStatusEspDot = document.getElementById('devStatusEspDot');
const devStatusEspText = document.getElementById('devStatusEspText');
const devStatusServoDot = document.getElementById('devStatusServoDot');
const devStatusServoText = document.getElementById('devStatusServoText');
const devStatusSensorDot = document.getElementById('devStatusSensorDot');
const devStatusSensorText = document.getElementById('devStatusSensorText');
let isServoDispensingNow = false;

// Banner & Waktu
const currentDateTimeEl = document.getElementById('currentDateTime');
const nextFeedScheduleBadgeEl = document.getElementById('nextFeedScheduleBadge');
const connectionBadgeEl = document.getElementById('connectionBadge');
const connectionTextEl = document.getElementById('connectionText');

// Kontrol Pakan Cepat
const btnDispenseFeed = document.getElementById('btnDispenseFeed');
const feedActionProgress = document.getElementById('feedActionProgress');
const feedActionStatusText = document.getElementById('feedActionStatusText');
const feedCooldownBox = document.getElementById('feedCooldownBox');
const cooldownLastTime = document.getElementById('cooldownLastTime');
const cooldownTimerBadge = document.getElementById('cooldownTimerBadge');
const btnResetCooldown = document.getElementById('btnResetCooldown');

// Jadwal
const btnToggleAddSchedule = document.getElementById('btnToggleAddSchedule');
const addScheduleBox = document.getElementById('addScheduleBox');
const newScheduleTime = document.getElementById('newScheduleTime');
const newScheduleGrams = document.getElementById('newScheduleGrams');
const btnSaveSchedule = document.getElementById('btnSaveSchedule');
const scheduleListContainer = document.getElementById('scheduleListContainer');

// Pemantauan Air Berbasis Teks
const waterStatusBadge = document.getElementById('waterStatusBadge');
const waterSummaryDot = document.getElementById('waterSummaryDot');
const waterStatusSummaryTitle = document.getElementById('waterStatusSummaryTitle');
const waterStatusSummaryDesc = document.getElementById('waterStatusSummaryDesc');
const waterTempSummaryText = document.getElementById('waterTempSummaryText');
const waterTurbSummaryText = document.getElementById('waterTurbSummaryText');
const waterUltrasonicSummaryText = document.getElementById('waterUltrasonicSummaryText');
const waterFuzzySummaryText = document.getElementById('waterFuzzySummaryText');
const waterReadingsList = document.getElementById('waterReadingsList');

// Layar Intro / Splash
const introSplash = document.getElementById('introSplash');
const introVideo = document.getElementById('introVideo');
const introProgressBar = document.getElementById('introProgressBar');
const introStatusText = document.getElementById('introStatusText');
let introFinished = false;

// Modal Pengaturan
const btnOpenSettings = document.getElementById('btnOpenSettings');
const settingsModal = document.getElementById('settingsModal');
const btnCloseModal = document.getElementById('btnCloseModal');
const btnCancelSettings = document.getElementById('btnCancelSettings');
const btnSaveSettings = document.getElementById('btnSaveSettings');
const modeSimRadio = document.getElementById('modeSim');
const modeHwRadio = document.getElementById('modeHw');
const modeFbRadio = document.getElementById('modeFb');
const hardwareSettingsFields = document.getElementById('hardwareSettingsFields');
const firebaseSettingsFields = document.getElementById('firebaseSettingsFields');
const arduinoIpInput = document.getElementById('arduinoIpInput');
const feedApiUrlInput = document.getElementById('feedApiUrlInput');
const refreshIntervalInput = document.getElementById('refreshInterval');
const firebaseApiUrlInput = document.getElementById('firebaseApiUrlInput');
const fbRefreshIntervalInput = document.getElementById('fbRefreshInterval');
const btnTestConnection = document.getElementById('btnTestConnection');
const testConnectionResult = document.getElementById('testConnectionResult');
const btnTestFirebase = document.getElementById('btnTestFirebase');
const testFirebaseResult = document.getElementById('testFirebaseResult');
const feederGramPerSecInput = document.getElementById('feederGramPerSecInput');
const calibrationPreviewHint = document.getElementById('calibrationPreviewHint');
const btnTestFeederCalibration = document.getElementById('btnTestFeederCalibration');
const testCalibrationResult = document.getElementById('testCalibrationResult');

// Modal Panduan Pemasangan IoT
const btnOpenIotGuide = document.getElementById('btnOpenIotGuide');
const iotGuideModal = document.getElementById('iotGuideModal');
const btnCloseIotGuideModal = document.getElementById('btnCloseIotGuideModal');
const btnCloseIotGuideBottom = document.getElementById('btnCloseIotGuideBottom');
const btnIotGuideToSettings = document.getElementById('btnIotGuideToSettings');
const btnCopyPinout = document.getElementById('btnCopyPinout');

// Selektor & Modal Tipe Ikan
const quickPillFish = document.getElementById('quickPillFish');
const activeFishPillText = document.getElementById('activeFishPillText');
const fishPillButtonsContainer = document.getElementById('fishPillButtonsContainer');
const fishTypeModal = document.getElementById('fishTypeModal');
const btnCloseFishModal = document.getElementById('btnCloseFishModal');
const btnCloseFishModalBottom = document.getElementById('btnCloseFishModalBottom');
const fishCardsList = document.getElementById('fishCardsList');
const btnToggleAddFishForm = document.getElementById('btnToggleAddFishForm');
const addFishFormBox = document.getElementById('addFishFormBox');
const btnSaveNewFish = document.getElementById('btnSaveNewFish');
const newFishName = document.getElementById('newFishName');
const newFishTempMin = document.getElementById('newFishTempMin');
const newFishTempMax = document.getElementById('newFishTempMax');
const newFishTurbMax = document.getElementById('newFishTurbMax');
const newFishIcon = document.getElementById('newFishIcon');
const newFishFeedDesc = document.getElementById('newFishFeedDesc');
const newFishNotes = document.getElementById('newFishNotes');
const newFishImageInput = document.getElementById('newFishImageInput');
const newFishImagePreview = document.getElementById('newFishImagePreview');
const newFishImagePlaceholder = document.getElementById('newFishImagePlaceholder');
const btnClearFishImage = document.getElementById('btnClearFishImage');
const newFishImageHint = document.getElementById('newFishImageHint');
let pendingNewFishImageDataUrl = '';
const tempLabelCold = document.getElementById('tempLabelCold');
const tempLabelIdeal = document.getElementById('tempLabelIdeal');
const tempLabelWarm = document.getElementById('tempLabelWarm');
const turbLabelClear = document.getElementById('turbLabelClear');
const turbLabelModerate = document.getElementById('turbLabelModerate');
const turbLabelDirty = document.getElementById('turbLabelDirty');

// Switch Tema Latar Hitam / Putih
const themeToggleBtn = document.getElementById('themeToggleBtn');
const themeToggleText = document.getElementById('themeToggleText');

// Komponen Diagram Perbandingan Pakan
const tabFeedBarChart = document.getElementById('tabFeedBarChart');
const tabFeedDonutChart = document.getElementById('tabFeedDonutChart');
const feedBarChartView = document.getElementById('feedBarChartView');
const feedDonutChartView = document.getElementById('feedDonutChartView');
const feedBarsContainer = document.getElementById('feedBarsContainer');
const chartFeedTodayVal = document.getElementById('chartFeedTodayVal');
const chartFeedTodayGram = document.getElementById('chartFeedTodayGram');
const chartFeedTargetVal = document.getElementById('chartFeedTargetVal');
const chartFeedTargetGram = document.getElementById('chartFeedTargetGram');
const chartFeedPercentVal = document.getElementById('chartFeedPercentVal');
const chartFeedRemainingVal = document.getElementById('chartFeedRemainingVal');
const donutProgressRing = document.getElementById('donutProgressRing');
const donutPercentText = document.getElementById('donutPercentText');
const donutDoneText = document.getElementById('donutDoneText');
const donutRemainText = document.getElementById('donutRemainText');
const donutStorageText = document.getElementById('donutStorageText');
const feedChartFooterNote = document.getElementById('feedChartFooterNote');
let currentFeedChartTab = 'bar';

let selectedFeedGrams = 25;
let dataFetchTimer = null;
let lastTriggeredScheduleMinute = '';
let lastWaterLogTime = 0;

// ========================================================
// 3. INISIALISASI APLIKASI
// ========================================================
document.addEventListener('DOMContentLoaded', () => {
  initThemeToggle();
  initNavigationDrawer();
  initIntroSplash();
  initDateTime();
  initFeedChartTabs();
  renderWaterTextSummary();
  renderWaterReadingsList();
  renderAllState();
  updateScheduleDurationLabels();
  syncFishProfileToFirebase(getActiveFish());
  renderFeedChart();
  initEventListeners();
  startSensorMonitoring();
});

// ========================================================
// 3B. NAVIGATION DRAWER (MENU KIRI) & PERPINDAHAN HALAMAN
// ========================================================
function openDrawer() {
  const navDrawer = document.getElementById('navDrawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const btnOpenDrawer = document.getElementById('btnOpenDrawer');
  if (navDrawer) {
    navDrawer.classList.add('open');
    navDrawer.setAttribute('aria-hidden', 'false');
  }
  if (drawerBackdrop) {
    drawerBackdrop.classList.add('open');
    drawerBackdrop.setAttribute('aria-hidden', 'false');
  }
  if (btnOpenDrawer) {
    btnOpenDrawer.setAttribute('aria-expanded', 'true');
  }
  document.body.style.overflow = 'hidden';
}

function closeDrawer() {
  const navDrawer = document.getElementById('navDrawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const btnOpenDrawer = document.getElementById('btnOpenDrawer');
  if (navDrawer) {
    navDrawer.classList.remove('open');
    navDrawer.setAttribute('aria-hidden', 'true');
  }
  if (drawerBackdrop) {
    drawerBackdrop.classList.remove('open');
    drawerBackdrop.setAttribute('aria-hidden', 'true');
  }
  if (btnOpenDrawer) {
    btnOpenDrawer.setAttribute('aria-expanded', 'false');
  }
  document.body.style.overflow = '';
}

function switchView(viewName) {
  const views = document.querySelectorAll('.app-view');
  const navItems = document.querySelectorAll('.drawer-nav-item[data-nav-view], .mobile-nav-item[data-nav-view]');
  let matched = false;

  views.forEach(view => {
    if (view.dataset.view === viewName) {
      view.classList.add('active');
      matched = true;
    } else {
      view.classList.remove('active');
    }
  });

  if (!matched && views.length > 0) {
    views[0].classList.add('active');
    viewName = views[0].dataset.view || 'dashboard';
  }

  navItems.forEach(item => {
    item.classList.toggle('active', item.dataset.navView === viewName);
  });

  if (viewName === 'feed-chart' && typeof renderFeedChart === 'function') {
    renderFeedChart();
  } else if (viewName === 'water-report' && typeof renderWaterTextSummary === 'function') {
    renderWaterTextSummary();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function initNavigationDrawer() {
  const btnOpenDrawer = document.getElementById('btnOpenDrawer');
  const btnCloseDrawer = document.getElementById('btnCloseDrawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const brandHomeBtn = document.getElementById('brandHomeBtn');
  const drawerBtnIotGuide = document.getElementById('drawerBtnIotGuide');
  const drawerBtnSettings = document.getElementById('drawerBtnSettings');

  if (btnOpenDrawer) {
    btnOpenDrawer.addEventListener('click', openDrawer);
  }
  if (btnCloseDrawer) {
    btnCloseDrawer.addEventListener('click', closeDrawer);
  }
  if (drawerBackdrop) {
    drawerBackdrop.addEventListener('click', closeDrawer);
  }
  if (brandHomeBtn) {
    brandHomeBtn.addEventListener('click', () => {
      switchView('dashboard');
      closeDrawer();
    });
  }

  document.querySelectorAll('[data-nav-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetView = btn.dataset.navView;
      if (targetView) {
        switchView(targetView);
        closeDrawer();
      }
    });
  });

  if (drawerBtnIotGuide) {
    drawerBtnIotGuide.addEventListener('click', () => {
      closeDrawer();
      if (typeof openIotGuideModal === 'function') openIotGuideModal();
    });
  }
  if (drawerBtnSettings) {
    drawerBtnSettings.addEventListener('click', () => {
      closeDrawer();
      if (typeof openSettingsModal === 'function') openSettingsModal();
    });
  }

  const mobileNavIotGuide = document.getElementById('mobileNavIotGuide');
  if (mobileNavIotGuide) {
    mobileNavIotGuide.addEventListener('click', () => {
      if (typeof openIotGuideModal === 'function') openIotGuideModal();
    });
  }

  // Tutup drawer otomatis jika layar berubah ke mode mobile
  window.addEventListener('resize', () => {
    if (window.innerWidth <= 768) {
      closeDrawer();
    }
  });
}

// ========================================================
// 4. LAYAR INTRO / SPLASH SCREEN
// ========================================================
function dismissIntro() {
  if (introFinished || !introSplash) return;
  introFinished = true;
  if (introVideo) {
    try {
      introVideo.pause();
    } catch (e) { }
  }
  introSplash.classList.add('fade-out');
  setTimeout(() => {
    introSplash.style.display = 'none';
  }, 800);
}

function initIntroSplash() {
  if (!introSplash) return;

  // Jalankan video intro pembuka otomatis
  if (introVideo) {
    introVideo.play().catch(() => {
      // Browser autoplay policy fallback
    });

    // Otomatis selesai dan masuk jika video telah tuntas diputar
    introVideo.addEventListener('ended', () => {
      setTimeout(() => {
        dismissIntro();
      }, 350);
    });
  }

  // Klik di sembarang area splash screen juga bisa langsung masuk
  introSplash.addEventListener('click', () => {
    dismissIntro();
  });

  // Animasi progress bar & pesan status pembuka (menyesuaikan durasi video ~3 detik)
  setTimeout(() => {
    if (introFinished) return;
    if (introProgressBar) introProgressBar.style.width = '35%';
    if (introStatusText) introStatusText.textContent = 'Memeriksa sensor suhu & kekeruhan air...';
  }, 600);

  setTimeout(() => {
    if (introFinished) return;
    if (introProgressBar) introProgressBar.style.width = '70%';
    if (introStatusText) introStatusText.textContent = 'Menghubungkan kontrol dispenser pakan otomatis...';
  }, 1600);

  setTimeout(() => {
    if (introFinished) return;
    if (introProgressBar) introProgressBar.style.width = '100%';
    if (introStatusText) introStatusText.textContent = 'Sistem kolam siap digunakan!';
  }, 2700);

  // Fallback timer maksimal 3.8 detik jika video tidak trigger event ended
  setTimeout(() => {
    dismissIntro();
  }, 3800);
}

// ========================================================
// 5. WAKTU & JAM SISTEM
// ========================================================
function initDateTime() {
  const updateClock = () => {
    const now = new Date();
    const optionsDate = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    const dateStr = now.toLocaleDateString('id-ID', optionsDate);
    const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    currentDateTimeEl.textContent = `${dateStr} • ${timeStr}`;

    // Cek jadwal pakan per menit
    checkScheduledFeed(now);

    // Perbarui countdown jeda pakan manual 5 jam secara real-time
    updateFeedButtonCooldownUI();
  };

  updateClock();
  setInterval(updateClock, 1000);
}

// ========================================================
// 6. UPDATE TAMPILAN SENSOR & PARAMETER (UI)
// ========================================================
function renderAllState() {
  renderFishUI();
  renderSensors();
  renderFeedMetrics();
  renderSchedules();
  renderWaterTextSummary();
  renderWaterReadingsList();
  updateNextScheduleBadge();
  updateConnectionBadge();
  updateFeedButtonCooldownUI();
}

/**
 * Menghitung & Memperbarui status Suhu Air
 */
function updateTemperature(val) {
  if (val === null || val === undefined || isNaN(val) || val <= -50 || val >= 120) {
    appState.currentTemp = null;
    tempValueEl.textContent = '--';
    tempStatusEl.className = 'status-pill status-alert';
    tempStatusEl.textContent = 'Sensor Terputus';
    tempBarEl.style.width = '0%';
    tempBarEl.style.backgroundColor = '#cc2e2e';
    updateDeviceStatusPanel();
    return;
  }

  appState.currentTemp = parseFloat(Number(val).toFixed(1));
  tempValueEl.textContent = appState.currentTemp.toFixed(1).replace('.', ',');

  // Status Suhu disesuaikan dengan tipe ikan yang aktif
  const temp = appState.currentTemp;
  const activeFish = getActiveFish();
  const minT = activeFish.tempMin || 24;
  const maxT = activeFish.tempMax || 28;

  let statusText = 'Ideal';
  let pillClass = 'status-safe';
  let barPercent = Math.min(96, Math.max(8, ((temp - 15) / (35 - 15)) * 100));

  if (temp < minT - 2) {
    statusText = `Sangat Dingin (< ${minT}°C)`;
    pillClass = 'status-alert';
  } else if (temp < minT) {
    statusText = `Dingin (< ${minT}°C)`;
    pillClass = 'status-warn';
  } else if (temp >= minT && temp <= maxT) {
    statusText = 'Ideal';
    pillClass = 'status-safe';
  } else if (temp > maxT && temp <= maxT + 2.5) {
    statusText = `Mulai Hangat (> ${maxT}°C)`;
    pillClass = 'status-warn';
  } else {
    statusText = `Terlalu Panas (> ${maxT + 2.5}°C)`;
    pillClass = 'status-alert';
  }

  tempStatusEl.className = `status-pill ${pillClass}`;
  tempStatusEl.textContent = statusText;
  tempBarEl.style.width = `${barPercent}%`;

  if (temp > maxT + 2 || temp < minT - 1.5) {
    tempBarEl.style.backgroundColor = '#cc2e2e';
  } else if (temp >= minT && temp <= maxT) {
    tempBarEl.style.backgroundColor = '#187a7c';
  } else {
    tempBarEl.style.backgroundColor = '#c07718';
  }
  updateDeviceStatusPanel();
}

/**
 * Menghitung & Memperbarui status Kekeruhan Air (%)
 */
function updateTurbidity(val) {
  appState.currentTurbidity = Math.round(val);
  turbidityValueEl.textContent = appState.currentTurbidity;

  const ntu = appState.currentTurbidity;
  const activeFish = getActiveFish();
  const maxTurb = activeFish.turbidityMax || 30;
  const dangerTurb = maxTurb + 15;

  let statusText = 'Air jernih';
  let pillClass = 'status-safe';
  let barPercent = Math.min(96, Math.max(4, (ntu / 100) * 100));

  if (ntu > dangerTurb) {
    statusText = `Air keruh (> ${dangerTurb}%)`;
    pillClass = 'status-alert';
  } else if (ntu > maxTurb) {
    statusText = `Sedikit keruh (> ${maxTurb}%)`;
    pillClass = 'status-warn';
  } else {
    statusText = 'Air jernih';
    pillClass = 'status-safe';
  }

  turbidityStatusEl.className = `status-pill ${pillClass}`;
  turbidityStatusEl.textContent = statusText;
  turbidityBarEl.style.width = `${barPercent}%`;

  if (ntu > dangerTurb) {
    turbidityBarEl.style.backgroundColor = '#cc2e2e';
  } else if (ntu > maxTurb) {
    turbidityBarEl.style.backgroundColor = '#c07718';
  } else {
    turbidityBarEl.style.backgroundColor = '#187a7c';
  }
}

function renderSensors() {
  updateTemperature(appState.currentTemp);
  updateTurbidity(appState.currentTurbidity);
}

/**
 * Menghitung & Menampilkan Metrik Pakan (Hari Ini & Sisa Tabung)
 */
function renderFeedMetrics() {
  ensureTodayFeedState();
  const dailyTarget = computeDailyFeedTarget();
  const feedToday = Math.max(0, Number(appState.feedToday) || 0);
  const feedCount = Math.max(0, Number(appState.feedCountToday) || 0);

  // Pakan Hari Ini
  feedTodayValueEl.textContent = feedToday;
  feedTargetLabelEl.textContent = `${dailyTarget} gram`;
  if (feedCountTodayEl) feedCountTodayEl.textContent = `${feedCount} kali`;

  const percentToday = dailyTarget > 0 ? Math.min(100, Math.round((feedToday / dailyTarget) * 100)) : 0;
  feedPercentTodayEl.textContent = `${percentToday}%`;
  feedTodayBarEl.style.width = `${percentToday}%`;
  feedTodayBarEl.style.backgroundColor = '#187a7c';

  // Sisa di Tabung Dispenser (Sensor Ultrasonik HC-SR04)
  // Kalibrasi tabung: 2,1 cm = 100% penuh (360g), 10,16 cm = 0% kosong (10,0 cm = ~2%)
  const distCm = (appState.foodDistanceCm !== undefined && appState.foodDistanceCm !== null && !isNaN(appState.foodDistanceCm))
    ? parseFloat(appState.foodDistanceCm) : 3.3;

  let storagePercent;
  if (appState.foodLevelPercent !== undefined && appState.foodLevelPercent !== null && !isNaN(appState.foodLevelPercent)) {
    storagePercent = Math.max(0, Math.min(100, Math.round(appState.foodLevelPercent)));
  } else {
    // Formula otomatis dari jarak pantul sensor jika persen belum ada: 2,1 cm -> 100%, 10,16 cm -> 0%
    const calculatedPct = ((10.16 - distCm) / (10.16 - 2.1)) * 100;
    storagePercent = Math.max(0, Math.min(100, Math.round(calculatedPct)));
  }

  // Estimasi gram otomatis langsung disinkronkan ke storageRemaining dari sensor ultrasonik
  const maxCapacity = appState.storageCapacity || 360;
  const estGrams = Math.round((storagePercent / 100) * maxCapacity);
  appState.storageRemaining = estGrams;
  appState.foodLevelPercent = storagePercent;

  // Tampilkan jarak ultrasonik (cm) sebagai nilai utama dan persentase di sisi kanan progress bar
  storageGramsEl.textContent = distCm.toFixed(1).replace('.', ',');
  if (storageUnitEl) storageUnitEl.textContent = 'cm';
  if (storageDistanceBadge) storageDistanceBadge.textContent = `(${storagePercent}%)`;
  if (storagePercentRightEl) storagePercentRightEl.textContent = `${storagePercent}%`;

  if (storageSensorInfo) {
    storageSensorInfo.textContent = `(~${estGrams} / ${maxCapacity} gr)`;
  }

  storageBarEl.style.width = `${storagePercent}%`;

  if (storagePercent <= 15) {
    if (storageStatusEl) {
      storageStatusEl.className = 'status-pill status-alert';
      storageStatusEl.textContent = distCm >= 10.16 ? `Tabung Kosong (${storagePercent}%)` : `Kritis (${storagePercent}%)`;
    }
    storageBarEl.style.backgroundColor = '#cc2e2e';
  } else if (storagePercent <= 30) {
    if (storageStatusEl) {
      storageStatusEl.className = 'status-pill status-warn';
      storageStatusEl.textContent = `Tersisa ${storagePercent}%`;
    }
    storageBarEl.style.backgroundColor = '#c07718';
  } else {
    if (storageStatusEl) {
      storageStatusEl.className = 'status-pill status-safe';
      storageStatusEl.textContent = `Kapasitas ${storagePercent}%`;
    }
    storageBarEl.style.backgroundColor = '#187a7c';
  }

  // Perbarui Diagram Perbandingan Pakan
  renderFeedChart();
}

// ========================================================
// 7. LOGIKA PEMBERIAN PAKAN (DISPENSER) & JEDA 5 JAM
// ========================================================

// Durasi jeda tombol pakan manual: 5 Jam (5 * 60 * 60 * 1000 ms)
const FEED_COOLDOWN_HOURS = 5;
const FEED_COOLDOWN_MS = FEED_COOLDOWN_HOURS * 60 * 60 * 1000;

/**
 * Menghitung sisa waktu jeda pakan manual dalam milidetik
 */
function getFeedCooldownRemaining() {
  const lastTime = Number(appState.lastManualFeedTimestamp) || 0;
  if (!lastTime) return 0;
  const elapsed = Date.now() - lastTime;
  const remaining = FEED_COOLDOWN_MS - elapsed;
  return remaining > 0 ? remaining : 0;
}

/**
 * Cek apakah tombol pakan manual sedang dalam masa jeda 5 jam
 */
function isFeedOnCooldown() {
  return getFeedCooldownRemaining() > 0;
}

/**
 * Format milidetik ke string jam, menit, detik (contoh: "04j 58m 20d")
 */
function formatCooldownTimer(ms) {
  if (ms <= 0) return '00j 00m 00d';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hours)}j ${pad(minutes)}m ${pad(seconds)}d`;
}

/**
 * Memperbarui tampilan tombol dan notifikasi jeda pakan manual secara real-time
 */
function updateFeedButtonCooldownUI() {
  if (!btnDispenseFeed) return;

  // Jangan ubah tombol jika sedang dalam proses penuangan servo aktif
  if (feedActionProgress && feedActionProgress.style.display === 'flex') {
    return;
  }

  const remaining = getFeedCooldownRemaining();
  const onCooldown = remaining > 0;

  if (onCooldown) {
    btnDispenseFeed.disabled = true;
    btnDispenseFeed.classList.add('btn-cooldown');
    btnDispenseFeed.innerHTML = `<span>Jeda Pakan: ${formatCooldownTimer(remaining)}</span>`;

    if (feedCooldownBox) {
      feedCooldownBox.style.display = 'block';
    }
    if (cooldownTimerBadge) {
      cooldownTimerBadge.textContent = formatCooldownTimer(remaining);
    }
    if (cooldownLastTime && appState.lastManualFeedTimestamp) {
      const feedDate = new Date(appState.lastManualFeedTimestamp);
      cooldownLastTime.textContent = feedDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
  } else {
    btnDispenseFeed.disabled = false;
    btnDispenseFeed.classList.remove('btn-cooldown');
    btnDispenseFeed.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10l1 3v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7l1-3z"></path><path d="M9 4V2h6v2"></path><circle cx="10" cy="14" r="1"></circle><circle cx="14" cy="14" r="1"></circle><circle cx="12" cy="11.5" r="1"></circle></svg><span>Keluarkan Pakan</span>`;

    if (feedCooldownBox) {
      feedCooldownBox.style.display = 'none';
    }
  }
}

/**
 * Eksekusi pengeluaran pakan (manual maupun dari jadwal)
 */
async function dispenseFeed(grams, source = 'Manual', cycles = 3) {
  // Jika dipicu manual dan masih dalam periode jeda 5 jam, tolak
  if (source === 'Manual' && isFeedOnCooldown()) {
    const rem = getFeedCooldownRemaining();
    alert(`Pakan manual masih dalam masa jeda!\nSisa waktu: ${formatCooldownTimer(rem)}.\nJeda 5 jam diterapkan demi menjaga kesehatan ikan & kualitas air kolam.`);
    return false;
  }

  if (appState.mode === 'firebase' && !espIsLive) {
    const msg = espConnectionState === 'checking'
      ? 'Sedang memeriksa koneksi ESP32. Tunggu beberapa detik hingga status ESP32 Online sebelum memberi pakan.'
      : 'ESP32 sedang Offline! Perintah pakan tidak dikirim ke Firebase agar tidak tertahan dan keluar sendiri saat alat baru dinyalakan.';
    if (source === 'Manual') {
      alert(msg);
    } else {
      console.warn(`[Jadwal Dibatalkan] ${msg} (${source})`);
    }
    return false;
  }

  if (appState.storageRemaining < grams) {
    const allowTest = confirm(`Sensor ultrasonik mendeteksi level pakan tabung kritis/kosong (Tersisa: ~${appState.storageRemaining} gram / ${appState.foodLevelPercent}%).\n\nApakah Anda ingin tetap membuka servo dispenser untuk pengujian alat?`);
    if (!allowTest) return false;
  }

  const durationSec = calcFeedDurationSec(grams);
  const durationMs = Math.max(500, Math.min(30000, Math.round(durationSec * 1000)));
  const servoCycles = (cycles >= 1 && cycles <= 10) ? Math.round(cycles) : 3;

  // Tampilkan loading / status servo
  isServoDispensingNow = true;
  updateDeviceStatusPanel();
  feedActionProgress.style.display = 'flex';
  btnDispenseFeed.disabled = true;
  feedActionStatusText.textContent = source === 'Manual'
    ? 'Menggerakkan servo 3 kali mengeluarkan pakan...'
    : `Membuka katup pakan (${formatFeedDuration(grams)}, ${source})...`;

  let success = false;

  if (appState.mode === 'firebase') {
    // Mode Firebase: Kirim perintah pakan ke Backend PHP / Laravel (dengan Fallback Direct REST)
    try {
      let url = appState.firebaseApiUrl || 'backend-php/api.php';
      if (url.includes('.php')) {
        url += (url.includes('?') ? '&' : '?') + 'action=feed';
      } else {
        url = url.replace(/\/$/, '') + '/feed';
      }

      let resData = null;
      let ok = false;

      // Jika dibuka lewat web server HTTP/HTTPS, coba kirim ke backend PHP / Laravel
      if (window.location.protocol.startsWith('http')) {
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              grams: grams,
              source: source,
              duration_sec: durationSec,
              duration_ms: durationMs,
              servo_cycles: servoCycles
            })
          });
          if (response.ok) {
            resData = await response.json();
            ok = true;
          }
        } catch (backendErr) {
          ok = false;
        }
      }

      // Jika server PHP lokal belum menyala atau dibuka via file://, kirim langsung ke Firebase Cloud
      if (!ok) {
        console.warn('Backend server lokal belum aktif, mengirim trigger langsung ke Firebase Cloud...');
        const directUrl = `${FIREBASE_CONFIG.databaseURL}/pond/control.json?auth=${FIREBASE_CONFIG.apiKey}`;
        const directRes = await fetch(directUrl, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            trigger_feed: true,
            dispense_gram: grams,
            duration_sec: durationSec,
            duration_ms: durationMs,
            servo_cycles: servoCycles,
            source: source,
            requested_at: new Date().toISOString(),
            last_feed_time: new Date().toLocaleTimeString('id-ID')
          })
        });
        ok = directRes.ok;
        resData = { success: ok };

        // Sinkronkan juga akumulasi Pakan Hari Ini ke node sensors Firebase
        if (ok) {
          ensureTodayFeedState();
          const nextFeedToday = Math.max(0, Number(appState.feedToday) || 0) + grams;
          const nextFeedCount = Math.max(0, Number(appState.feedCountToday) || 0) + 1;
          const nextTarget = computeDailyFeedTarget();
          const sensorsUrl = `${FIREBASE_CONFIG.databaseURL}/pond/sensors.json?auth=${FIREBASE_CONFIG.apiKey}`;
          fetch(sensorsUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              feed_today: nextFeedToday,
              feed_target: nextTarget,
              feed_count_today: nextFeedCount,
              feed_date: getTodayDateKey()
            })
          }).catch(() => { });
        }
      }

      if (ok && resData && resData.success !== false) {
        success = true;
      } else {
        throw new Error(resData?.message || 'Gagal mengirim trigger pakan ke Firebase');
      }
    } catch (err) {
      console.error('Gagal mengirim pakan ke Firebase:', err);
      alert(`Gagal mengirim perintah pakan ke Firebase (${err.message}). Pakan hari ini tidak dicatat karena perintah gagal terkirim.`);
      success = false;
    }
  } else if (appState.mode === 'hardware') {
    // Mode Hardware: Kirim request HTTP ke Arduino / ESP32
    try {
      const sep = appState.feedApiUrl.includes('?') ? '&' : '?';
      const url = `${appState.feedApiUrl}${grams}${sep}duration_ms=${durationMs}&duration_sec=${durationSec}&servo_cycles=${servoCycles}`;
      const response = await fetch(url, { method: 'GET', mode: 'cors' });
      if (response.ok) {
        success = true;
      } else {
        throw new Error(`HTTP Status ${response.status}`);
      }
    } catch (err) {
      console.error('Gagal menghubungi ESP32/Arduino:', err);
      alert(`Gagal menghubungi ESP32/Arduino (${err.message}). Periksa koneksi alat, pakan hari ini tidak dicatat.`);
      success = false;
    }
  } else {
    // Mode Simulasi: Beri jeda sesuai durasi putaran servo
    await new Promise(r => setTimeout(r, Math.max(1000, durationMs)));
    success = true;
  }

  if (success) {
    ensureTodayFeedState();
    // Hitung pengurangan di tabung & penambahan hari ini
    appState.storageRemaining = Math.max(0, appState.storageRemaining - grams);
    appState.foodLevelPercent = Math.min(100, Math.max(0, Math.round((appState.storageRemaining / appState.storageCapacity) * 100)));
    appState.foodDistanceCm = Math.min(10.16, 10.16 - (appState.foodLevelPercent / 100.0) * (10.16 - 2.1));
    appState.feedToday = Math.max(0, Number(appState.feedToday) || 0) + grams;
    appState.feedCountToday = Math.max(0, Number(appState.feedCountToday) || 0) + 1;
    if (source === 'Manual') {
      appState.feedManualToday = Math.max(0, Number(appState.feedManualToday) || 0) + grams;
    }

    // Catat waktu pakan manual untuk mengaktifkan jeda 5 jam & reset penundaan fuzzy
    appState.fuzzyDelayStartedAt = 0;
    if (source === 'Manual') {
      appState.lastManualFeedTimestamp = Date.now();
    }

    saveState();
    renderFeedMetrics();
    renderWaterTextSummary();

    feedActionStatusText.textContent = source === 'Manual'
      ? 'Servo bergerak 3 kali mengeluarkan pakan...'
      : `Servo membuka katup (${formatFeedDuration(grams)})...`;
    setTimeout(() => {
      feedActionStatusText.textContent = source === 'Manual'
        ? 'Berhasil! Servo selesai bergerak 3 kali.'
        : `Berhasil! Pakan selesai dituangkan (${formatFeedDuration(grams)}).`;
      setTimeout(() => {
        feedActionProgress.style.display = 'none';
        isServoDispensingNow = false;
        updateDeviceStatusPanel();
        updateFeedButtonCooldownUI();
      }, 1500);
    }, durationMs);

    return true;
  } else {
    feedActionProgress.style.display = 'none';
    isServoDispensingNow = false;
    updateDeviceStatusPanel();
    updateFeedButtonCooldownUI();
    return false;
  }
}

// ========================================================
// 8. JADWAL PAKAN OTOMATIS
// ========================================================

/**
 * Mengambil laju kalibrasi keluar pakan (gram per detik)
 */
function getFeederGramPerSec() {
  const rate = parseFloat(appState.feederGramPerSec);
  return (!isNaN(rate) && rate >= 0.5 && rate <= 100) ? rate : 10;
}

/**
 * Menghitung durasi bukaan servo (detik) dari takaran gram berdasarkan kalibrasi alat
 */
function calcFeedDurationSec(grams, rateOverride) {
  const g = Math.max(1, parseFloat(grams) || 25);
  const rate = (rateOverride && !isNaN(rateOverride) && rateOverride >= 0.5)
    ? rateOverride
    : getFeederGramPerSec();
  return parseFloat((g / rate).toFixed(2));
}

/**
 * Konversi takaran gram ke format durasi waktu aktuator servo (detik)
 */
function formatFeedDuration(grams) {
  const sec = calcFeedDurationSec(grams);
  return `${sec.toString().replace('.', ',')} detik`;
}

/**
 * Menyelaraskan teks opsi dropdown Tambah Jadwal sesuai kalibrasi gram/detik aktif
 */
function updateScheduleDurationLabels() {
  if (!newScheduleGrams) return;
  Array.from(newScheduleGrams.options).forEach(opt => {
    const g = parseInt(opt.value, 10);
    if (!isNaN(g) && g > 0) {
      opt.textContent = `${g} gram (${formatFeedDuration(g)})`;
    }
  });
}

let editingScheduleId = null;

function renderSchedules() {
  scheduleListContainer.innerHTML = '';

  if (appState.schedules.length === 0) {
    scheduleListContainer.innerHTML = '<p class="section-desc" style="text-align:center;">Belum ada jadwal pakan aktif.</p>';
    return;
  }

  // Urutkan jadwal berdasarkan jam
  appState.schedules.sort((a, b) => a.time.localeCompare(b.time));

  appState.schedules.forEach(item => {
    // Pastikan takaran pakan selalu bilangan bulat yang aman
    item.grams = Math.max(5, Math.round(parseFloat(item.grams) || 25));

    const isEditing = (editingScheduleId === item.id);
    const itemEl = document.createElement('div');
    itemEl.className = `schedule-item ${item.enabled ? '' : 'disabled'}`;
    itemEl.innerHTML = `
      <div class="schedule-left">
        <span class="schedule-time">${item.time}</span>
        <span class="schedule-grams">Durasi: <strong>${formatFeedDuration(item.grams)}</strong></span>
      </div>
      <div class="schedule-actions">
        <label class="switch" title="${item.enabled ? 'Nonaktifkan' : 'Aktifkan'}">
          <input type="checkbox" ${item.enabled ? 'checked' : ''} data-id="${item.id}" class="schedule-toggle">
          <span class="slider"></span>
        </label>
        <button class="btn-icon-danger btn-delete-schedule" data-id="${item.id}" title="Hapus Jadwal">✕</button>
      </div>
    `;

    if (isEditing) {
      itemEl.className = 'schedule-item editing';
      itemEl.innerHTML = `
        <div class="schedule-edit-form">
          <div class="schedule-edit-title">
            <span>Edit Jam &amp; Durasi Pakan</span>
          </div>
          <div class="schedule-edit-inputs">
            <div class="schedule-edit-field">
              <label for="editScheduleTime_${item.id}">Jam Pakan:</label>
              <input type="time" id="editScheduleTime_${item.id}" class="edit-schedule-time" value="${item.time}">
            </div>
            <div class="schedule-edit-field">
              <label for="editScheduleGrams_${item.id}">Durasi Katup Servo:</label>
              <select id="editScheduleGrams_${item.id}" class="edit-schedule-grams schedule-grams-select">
                <option value="5" ${item.grams === 5 ? 'selected' : ''}>5 gram (${formatFeedDuration(5)})</option>
                <option value="9" ${item.grams === 9 ? 'selected' : ''}>9 gram (${formatFeedDuration(9)})</option>
                <option value="10" ${item.grams === 10 ? 'selected' : ''}>10 gram (${formatFeedDuration(10)})</option>
                <option value="25" ${item.grams === 25 ? 'selected' : ''}>25 gram (${formatFeedDuration(25)})</option>
                <option value="50" ${item.grams === 50 ? 'selected' : ''}>50 gram (${formatFeedDuration(50)})</option>
                <option value="100" ${item.grams === 100 ? 'selected' : ''}>100 gram (${formatFeedDuration(100)})</option>
                ${![5, 9, 10, 25, 50, 100].includes(item.grams) ? `<option value="${item.grams}" selected>${item.grams} gram (${formatFeedDuration(item.grams)})</option>` : ''}
              </select>
            </div>
          </div>
          <div class="schedule-edit-actions">
            <button class="btn btn-primary btn-sm btn-save-inline-schedule" data-id="${item.id}">✓ Simpan Perubahan</button>
            <button class="btn btn-outline btn-sm btn-cancel-inline-schedule" data-id="${item.id}">✕ Batal</button>
          </div>
        </div>
      `;
    } else {
      itemEl.className = `schedule-item ${item.enabled ? '' : 'disabled'}`;
      itemEl.innerHTML = `
        <div class="schedule-left">
          <span class="schedule-time-wrap">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9"></circle>
              <polyline points="12 7 12 12 15 14"></polyline>
            </svg>
            <span class="schedule-time">${item.time}</span>
          </span>
          <span class="schedule-grams" data-id="${item.id}" title="Durasi servo ${formatFeedDuration(item.grams)} — klik untuk edit">
            <strong>${item.grams} gram</strong>
          </span>
        </div>
        <div class="schedule-actions">
          <span class="schedule-status-label ${item.enabled ? '' : 'inactive'}">${item.enabled ? 'Aktif' : 'Nonaktif'}</span>
          <label class="switch" title="${item.enabled ? 'Nonaktifkan' : 'Aktifkan'}">
            <input type="checkbox" ${item.enabled ? 'checked' : ''} data-id="${item.id}" class="schedule-toggle">
            <span class="slider"></span>
          </label>
          <button type="button" class="btn-schedule-subtle btn-edit-schedule" data-id="${item.id}" title="Edit Jam &amp; Takaran" aria-label="Edit jadwal">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 20h9"></path>
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
            </svg>
          </button>
          <button type="button" class="btn-schedule-subtle btn-delete-schedule" data-id="${item.id}" title="Hapus Jadwal" aria-label="Hapus jadwal">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      `;
    }

    scheduleListContainer.appendChild(itemEl);
  });

  // Event listener tombol edit inline
  document.querySelectorAll('.btn-edit-schedule').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = parseInt(e.currentTarget.dataset.id, 10);
      editingScheduleId = id;
      renderSchedules();
    });
  });

  document.querySelectorAll('.schedule-grams').forEach(el => {
    el.addEventListener('click', (e) => {
      const id = parseInt(e.currentTarget.dataset.id, 10);
      if (id) {
        editingScheduleId = id;
        renderSchedules();
      }
    });
  });

  document.querySelectorAll('.btn-save-inline-schedule').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = parseInt(e.currentTarget.dataset.id, 10);
      const targetItem = appState.schedules.find(s => s.id === id);
      if (!targetItem) return;

      const timeInput = document.getElementById(`editScheduleTime_${id}`);
      const gramsSelect = document.getElementById(`editScheduleGrams_${id}`);
      if (!timeInput || !gramsSelect) return;

      const newTime = timeInput.value;
      const newGrams = parseInt(gramsSelect.value, 10);

      if (!newTime || isNaN(newGrams) || newGrams <= 0) {
        alert('Harap pilih jam dan durasi pakan yang valid!');
        return;
      }

      // Cek bentrok jam dengan jadwal lain
      const clash = appState.schedules.find(s => s.id !== id && s.time === newTime);
      if (clash) {
        if (!confirm(`Sudah ada jadwal lain pada jam ${newTime} (${formatFeedDuration(clash.grams)}).\nApakah Anda ingin tetap menyimpan perubahan jam ini?`)) {
          return;
        }
      }

      targetItem.time = newTime;
      targetItem.grams = newGrams;
      editingScheduleId = null;

      saveState();
      renderSchedules();
      updateNextScheduleBadge();
      renderFeedChart();
      syncSchedulesToCloud();
    });
  });

  document.querySelectorAll('.btn-cancel-inline-schedule').forEach(btn => {
    btn.addEventListener('click', () => {
      editingScheduleId = null;
      renderSchedules();
    });
  });

  // Event listener tombol toggle & hapus
  document.querySelectorAll('.schedule-toggle').forEach(input => {
    input.addEventListener('change', (e) => {
      const id = parseInt(e.target.dataset.id, 10);
      const schedule = appState.schedules.find(s => s.id === id);
      if (schedule) {
        schedule.enabled = e.target.checked;
        saveState();
        renderSchedules();
        updateNextScheduleBadge();
        syncSchedulesToCloud();
      }
    });
  });

  document.querySelectorAll('.btn-delete-schedule').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = parseInt(e.currentTarget.dataset.id, 10);
      appState.schedules = appState.schedules.filter(s => s.id !== id);
      if (editingScheduleId === id) editingScheduleId = null;
      saveState();
      renderSchedules();
      updateNextScheduleBadge();
      renderFeedChart();
      syncSchedulesToCloud();
    });
  });
}

async function syncSchedulesToCloud() {
  if (appState.mode !== 'firebase') return;
  try {
    if (window.location.protocol.startsWith('http')) {
      let url = appState.firebaseApiUrl || 'backend-php/api.php';
      if (url.includes('.php')) {
        url += (url.includes('?') ? '&' : '?') + 'action=schedules';
      } else {
        url = url.replace(/\/$/, '') + '/schedules';
      }
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedules: appState.schedules })
      }).catch(() => { });
    }
    if (FIREBASE_CONFIG && FIREBASE_CONFIG.databaseURL) {
      const directUrl = `${FIREBASE_CONFIG.databaseURL}/pond/schedules.json?auth=${FIREBASE_CONFIG.apiKey}`;
      await fetch(directUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appState.schedules)
      }).catch(() => { });
    }
  } catch (err) {
    console.warn('Gagal sinkron jadwal ke cloud:', err);
  }
}

function updateNextScheduleBadge() {
  const now = new Date();
  const currentHM = now.toTimeString().substring(0, 5); // "HH:MM"

  // Cari jadwal hari ini yang belum lewat
  const activeSchedules = appState.schedules.filter(s => s.enabled);
  if (activeSchedules.length === 0) {
    nextFeedScheduleBadgeEl.textContent = 'Tidak Ada Jadwal Aktif';
    return;
  }

  // Urutkan jadwal aktif berdasarkan urutan jam
  const sortedActive = [...activeSchedules].sort((a, b) => a.time.localeCompare(b.time));
  const upcoming = sortedActive.find(s => s.time > currentHM);
  if (upcoming) {
    nextFeedScheduleBadgeEl.textContent = `${upcoming.time} (${formatFeedDuration(upcoming.grams)})`;
  } else {
    // Lewat semua hari ini, tampilkan jadwal yang paling awal besok
    nextFeedScheduleBadgeEl.textContent = `${sortedActive[0].time} (${formatFeedDuration(sortedActive[0].grams)} - Besok)`;
  }
}

const MAX_FUZZY_DELAY_MS = 24 * 60 * 60 * 1000; // Batas maksimal tunda pakan 24 jam

/**
 * Menentukan rencana porsi bertingkat & failsafe darurat berdasarkan skor Fuzzy Sugeno
 */
function getFuzzyFeedPlan(score) {
  const s = (score !== null && score !== undefined && !isNaN(score)) ? parseFloat(score) : 0.88;
  if (s >= 0.75) {
    return { cycles: 3, ratio: 1.0, label: 'Porsi Penuh 100%', delayed: false, isFailsafe: false };
  }
  if (s >= 0.50) {
    return { cycles: 2, ratio: 2 / 3, label: 'Porsi Sedang ~66%', delayed: false, isFailsafe: false };
  }
  if (s >= 0.35) {
    return { cycles: 1, ratio: 1 / 3, label: 'Porsi Ringan ~33%', delayed: false, isFailsafe: false };
  }

  const delayElapsed = appState.fuzzyDelayStartedAt > 0
    ? (Date.now() - appState.fuzzyDelayStartedAt)
    : 0;
  if (delayElapsed >= MAX_FUZZY_DELAY_MS) {
    return { cycles: 1, ratio: 1 / 3, label: 'Failsafe Darurat ~33%', delayed: false, isFailsafe: true };
  }

  return { cycles: 0, ratio: 0, label: 'Tunda Pakan Sementara', delayed: true, isFailsafe: false };
}

/**
 * Menghasilkan label keputusan Fuzzy Sugeno secara konsisten dengan pengaman porsi bertingkat
 */
function resolveFuzzyDecisionText(score, temp, minT, maxT, foodPct) {
  const failsafeDue = appState.fuzzyDelayStartedAt > 0 && (Date.now() - appState.fuzzyDelayStartedAt >= MAX_FUZZY_DELAY_MS);
  if (foodPct !== undefined && foodPct <= 7) {
    return 'Pakan Habis / Kritis (Proteksi Katup)';
  }
  if (score >= 0.75) return 'Sangat Layak (Porsi Penuh 100%)';
  if (score >= 0.50) return 'Cukup Layak (Porsi Sedang ~66%)';
  if (score >= 0.35) return 'Waspada Air (Porsi Ringan ~33%)';
  if (failsafeDue) return 'Failsafe Darurat (Porsi Minimal ~33%)';
  if (temp > maxT) return 'Tunda Pakan: Suhu Air Terlalu Hangat';
  if (temp < minT) return 'Tunda Pakan: Suhu Air Terlalu Dingin';
  return 'Tunda Pakan: Air Kolam Sedang Keruh';
}

/**
 * Pengecekan otomatis jam jadwal pakan (menerapkan porsi bertingkat Fuzzy Sugeno)
 */
function checkScheduledFeed(nowDate) {
  const currentHM = nowDate.toTimeString().substring(0, 5); // "HH:MM"

  // Hindari eksekusi berulang dalam menit yang sama
  if (lastTriggeredScheduleMinute === currentHM) return;

  const matchSchedule = appState.schedules.find(s => s.enabled && s.time === currentHM);
  if (matchSchedule) {
    lastTriggeredScheduleMinute = currentHM;
    const plan = getFuzzyFeedPlan(appState.sugenoScore);

    if (plan.delayed) {
      if (!appState.fuzzyDelayStartedAt) {
        appState.fuzzyDelayStartedAt = Date.now();
        saveState();
      }
      console.warn(`Jadwal jam ${currentHM} ditunda oleh pengaman Fuzzy Sugeno (Skor ${(appState.sugenoScore || 0).toFixed(2)} < 0.35).`);
      renderWaterTextSummary();
      return;
    }

    const adjustedGrams = Math.max(5, Math.round(matchSchedule.grams * plan.ratio));
    console.log(`Menjalankan jadwal pakan otomatis jam ${currentHM}: ${adjustedGrams} gram (${plan.label}, ${plan.cycles} siklus).`);
    dispenseFeed(adjustedGrams, `Jadwal Jam ${currentHM} (${plan.label})`, plan.cycles);
  }
}

// ========================================================
// 10. PEMANTAUAN KUALITAS AIR BERBASIS TEKS (PENGGANTI GRAFIK)
// ========================================================

/**
 * Menentukan status kondisi air dan keterangan teks (disesuaikan dengan tipe ikan aktif)
 */
function getWaterCondition(temp, turb) {
  const activeFish = getActiveFish();
  const minT = activeFish.tempMin || 24;
  const maxT = activeFish.tempMax || 28;
  const maxTurb = activeFish.turbidityMax || 30;

  // Jika sensor suhu tidak terdeteksi (-127C / lepas)
  if (temp === null || temp === undefined || isNaN(temp)) {
    return {
      title: 'Peringatan: Sensor Suhu Belum Terdeteksi',
      badge: 'Sensor Suhu Terputus',
      dotClass: 'alert',
      pillClass: 'status-alert',
      statusLabel: 'Suhu Error',
      desc: `Sensor DS18B20 tidak terdeteksi pada ESP32 (Kekeruhan: ${turb}%). Periksa kabel pin GPIO 4 dan resistor pull-up 4.7k ohm.`
    };
  }

  if (turb > maxTurb + 15 || temp > maxT + 2.5 || temp < minT - 2.5) {
    return {
      title: `Peringatan: Kondisi Air Kolam Kritis untuk ${activeFish.name}!`,
      badge: 'Perlu Tindakan',
      dotClass: 'alert',
      pillClass: 'status-alert',
      statusLabel: 'Kritis / Waspada',
      desc: `Suhu ${temp.toFixed(1)}°C dan kekeruhan ${turb}% berisiko bagi kesehatan ${activeFish.name}. Standar ideal: suhu ${minT}-${maxT}°C, kekeruhan < ${maxTurb}%. Segera sirkulasi/kuras air dan tunda pemberian pakan.`
    };
  } else if (turb > maxTurb || temp < minT || temp > maxT) {
    return {
      title: `Kondisi Air Memerlukan Perhatian (${activeFish.name})`,
      badge: 'Perlu Pengawasan',
      dotClass: 'warn',
      pillClass: 'status-warn',
      statusLabel: 'Perlu Pantauan',
      desc: `Parameter air berada di luar rentang ideal ${activeFish.name} (Suhu saat ini: ${temp.toFixed(1)}°C [Ideal: ${minT}-${maxT}°C], Kekeruhan: ${turb}% [Maks: < ${maxTurb}%]). Amati keaktifan ikan dan pastikan filtrasi bekerja baik.`
    };
  } else {
    return {
      title: `Kondisi Air Kolam Sangat Ideal untuk ${activeFish.name}`,
      badge: 'Kondisi Ideal',
      dotClass: '',
      pillClass: 'status-safe',
      statusLabel: 'Ideal & Aman',
      desc: `Suhu air (${temp.toFixed(1)}°C) dan tingkat kekeruhan (${turb}%) berada pada rentang ideal budidaya ${activeFish.name}. Ikan nyaman, sehat, dan dapat mengonsumsi pakan dengan lahap.`
    };
  }
}

/**
 * Memperbarui ringkasan teks terkini
 */
function renderWaterTextSummary() {
  const temp = appState.currentTemp;
  const turb = appState.currentTurbidity;
  const cond = getWaterCondition(temp, turb);
  const activeFish = getActiveFish();
  const minT = activeFish.tempMin || 24;
  const maxT = activeFish.tempMax || 28;
  const maxTurb = activeFish.turbidityMax || 30;

  if (waterStatusBadge) waterStatusBadge.textContent = cond.badge;
  if (waterSummaryDot) {
    waterSummaryDot.className = `status-indicator-dot ${cond.dotClass}`;
  }
  if (waterStatusSummaryTitle) waterStatusSummaryTitle.textContent = cond.title;
  if (waterStatusSummaryDesc) waterStatusSummaryDesc.textContent = cond.desc;

  if (waterTempSummaryText) {
    if (temp === null || isNaN(temp)) {
      waterTempSummaryText.innerHTML = `<span class="kp-value">-- °C</span><span class="kp-note kp-alert">Tidak terdeteksi — cek GPIO 4 &amp; resistor 4.7kΩ</span>`;
    } else {
      let tempNote = `Sesuai Standar Ideal (${minT} - ${maxT} °C)`;
      let noteClass = 'kp-safe';
      if (temp < minT) { tempNote = `Cenderung Dingin (< ${minT} °C)`; noteClass = 'kp-warn'; }
      else if (temp > maxT) { tempNote = `Hangat / Panas (> ${maxT} °C)`; noteClass = 'kp-warn'; }
      waterTempSummaryText.innerHTML = `<span class="kp-value">${temp.toFixed(1)} °C</span><span class="kp-note ${noteClass}">${tempNote}</span>`;
    }
  }

  if (waterTurbSummaryText) {
    let turbNote = `Air Jernih (< ${maxTurb}%)`;
    let noteClass = 'kp-safe';
    if (turb > maxTurb + 15) { turbNote = `Keruh Pekat (${turb}%) — Bahaya untuk ${activeFish.name}`; noteClass = 'kp-alert'; }
    else if (turb > maxTurb) { turbNote = `Mulai Sedikit Keruh (> ${maxTurb}%)`; noteClass = 'kp-warn'; }
    waterTurbSummaryText.innerHTML = `<span class="kp-value">${turb}%</span><span class="kp-note ${noteClass}">${turbNote}</span>`;
  }

  if (waterUltrasonicSummaryText) {
    const dist = (appState.foodDistanceCm !== null && appState.foodDistanceCm !== undefined && !isNaN(appState.foodDistanceCm)) ? parseFloat(appState.foodDistanceCm) : 3.3;
    const pct = (appState.foodLevelPercent !== null && appState.foodLevelPercent !== undefined && !isNaN(appState.foodLevelPercent)) ? parseFloat(appState.foodLevelPercent) : 85;
    const cap = appState.storageCapacity || 360;
    const g = Math.round((pct / 100) * cap);
    let note = 'Stok Pakan Siap & Aman';
    let noteClass = 'kp-safe';
    if (pct <= 7) { note = 'Stok Pakan Kritis / Habis'; noteClass = 'kp-alert'; }
    else if (pct <= 30) { note = 'Stok Pakan Menipis'; noteClass = 'kp-warn'; }
    waterUltrasonicSummaryText.innerHTML = `<span class="kp-value">${dist.toFixed(1)} cm <small>(${Math.round(pct)}% &bull; ~${g} / ${cap} gr)</small></span><span class="kp-note ${noteClass}">${note}</span>`;
  }

  if (waterFuzzySummaryText) {
    const score = (appState.sugenoScore !== null && appState.sugenoScore !== undefined && !isNaN(appState.sugenoScore)) ? parseFloat(appState.sugenoScore) : 0.88;
    const decision = appState.sugenoDecision || resolveFuzzyDecisionText(score, temp, minT, maxT, appState.foodLevelPercent);
    const scoreClass = score >= 0.50 ? 'kp-safe' : (score >= 0.35 ? 'kp-warn' : 'kp-alert');
    waterFuzzySummaryText.innerHTML = `<span class="kp-value">Skor <span class="kp-score ${scoreClass}">${score.toFixed(2)}</span></span><span class="kp-note">${decision}</span>`;
  }
}

/**
 * Menampilkan riwayat pembacaan berkala dalam bentuk teks yang rapi
 */
function renderWaterReadingsList() {
  if (!waterReadingsList) return;
  waterReadingsList.innerHTML = '';

  if (!appState.waterReadings || appState.waterReadings.length === 0) {
    waterReadingsList.innerHTML = '<p class="section-desc" style="text-align:center; padding: 1rem;">Belum ada riwayat pembacaan sensor.</p>';
    return;
  }

  appState.waterReadings.forEach(item => {
    const row = document.createElement('div');
    row.className = 'reading-text-row';
    const tempDisplay = (item.temp !== null && item.temp !== '--' && !isNaN(item.temp)) ? `${item.temp}°C` : '--';
    row.innerHTML = `
      <div class="reading-time-col">
        <span class="reading-clock">${item.time}</span>
      </div>
      <div class="reading-info-col">
        <div class="reading-data">
          <span>Suhu: <strong>${tempDisplay}</strong></span>
          <span class="separator">•</span>
          <span>Kekeruhan: <strong>${item.turb}%</strong></span>
        </div>
      </div>
      <div class="reading-status-col">
        <span class="status-pill ${item.statusClass || 'status-safe'}">${item.statusText || 'Ideal'}</span>
      </div>
    `;
    waterReadingsList.appendChild(row);
  });
}

/**
 * Menambahkan catatan pembacaan baru ke daftar teks
 */
function addWaterReading(temp, turb, timeStr) {
  const cond = getWaterCondition(temp, turb);
  if (!appState.waterReadings) appState.waterReadings = [];

  const timeLabel = timeStr || new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  appState.waterReadings.unshift({
    time: timeLabel,
    temp: (temp !== null && !isNaN(temp)) ? parseFloat(temp.toFixed(1)) : '--',
    turb: Math.round(turb),
    statusText: cond.statusLabel,
    statusClass: cond.pillClass
  });

  // Pertahankan maksimal 12 baris teks terakhir agar ringkas dan cepat dimuat
  if (appState.waterReadings.length > 12) {
    appState.waterReadings.pop();
  }

  saveState();
  renderWaterReadingsList();
}

// ========================================================
// 11. MONITORING SENSOR & INTEGRASI ARDUINO
// ========================================================
// Pelacakan detak (heartbeat) ESP32 secara realtime agar indikator
// hanya berwarna hijau saat ESP32 benar-benar menyala & aktif mengirim data.
let espLastHeartbeatKey = null;
let espMonitorStartedAt = 0;
let espLastActiveAt = 0;
let espIsLive = false;
let espConnectionState = 'checking'; // 'checking' | 'online' | 'offline'
let espConnectionNote = null;

function extractEspUptimeSec(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.uptime_sec !== undefined && data.uptime_sec !== null && !isNaN(Number(data.uptime_sec))) {
    return Number(data.uptime_sec);
  }
  if (typeof data.updated_at === 'string') {
    const match = data.updated_at.match(/\((\d+)s\)/);
    if (match) return Number(match[1]);
  }
  return null;
}

function buildEspHeartbeatKey(data) {
  if (!data || typeof data !== 'object') return null;
  const uptime = extractEspUptimeSec(data);
  const updatedAt = (typeof data.updated_at === 'string' && data.updated_at.trim()) ? data.updated_at.trim() : '';
  if (uptime === null && !updatedAt) return null;
  return `${uptime !== null ? uptime : ''}|${updatedAt}`;
}

function startSensorMonitoring() {
  if (dataFetchTimer) clearInterval(dataFetchTimer);

  // Reset pelacak heartbeat setiap kali monitoring dimulai / ganti mode
  espLastHeartbeatKey = null;
  espMonitorStartedAt = Date.now();
  espLastActiveAt = 0;
  espIsLive = false;
  updateConnectionBadge('checking');

  const intervalSec = (appState.mode === 'firebase' ? (appState.fbRefreshInterval || 3) : (appState.refreshInterval || 3)) * 1000;
  // ESP32 mengunggah data tiap 4 detik:
  // - Grace awal >= 10 detik untuk menunggu minimal 1-2 perubahan uptime_sec saat halaman dibuka
  // - Timeout aktif >= 14 detik sebelum beralih otomatis ke Offline jika ESP32 mati/terputus
  const initGraceMs = Math.max(10000, intervalSec * 2 + 4000);
  const offlineTimeoutMs = Math.max(14000, intervalSec * 3 + 5000);

  const fetchLoop = async () => {
    if (appState.mode === 'firebase') {
      // Mode Firebase: Ambil data sensor terkini dari Backend PHP / Laravel
      try {
        let endpoint = appState.firebaseApiUrl || 'backend-php/api.php';
        if (endpoint.includes('.php')) {
          endpoint += (endpoint.includes('?') ? '&' : '?') + 'action=status';
        } else {
          endpoint = endpoint.replace(/\/$/, '') + '/status';
        }

        let data = null;
        let isOk = false;

        // Coba hubungi backend PHP / Laravel terlebih dahulu (jika server lokal menyala)
        if (window.location.protocol.startsWith('http')) {
          try {
            const res = await fetch(endpoint, { cache: 'no-store' });
            if (res.ok) {
              const text = await res.text();
              try {
                data = JSON.parse(text);
                isOk = true;
              } catch (parseErr) {
                // Respons bukan JSON (misal file PHP mentah karena server PHP belum menyala)
                isOk = false;
              }
            }
          } catch (fetchErr) {
            isOk = false;
          }
        }

        // Jika server lokal PHP belum menyala atau dibuka langsung lewat file://,
        // gunakan Direct Firebase Cloud REST API secara otomatis!
        if (!isOk) {
          try {
            const directUrl = `${FIREBASE_CONFIG.databaseURL}/pond/sensors.json`;
            const directRes = await fetch(directUrl, { cache: 'no-store' });
            if (directRes.ok) {
              const rawData = await directRes.json();
              if (rawData && typeof rawData === 'object') {
                const parseSuhu = (val) => {
                  if (val === null || val === undefined || isNaN(val) || Number(val) <= -50 || Number(val) >= 120) return null;
                  return Number(val);
                };

                data = {
                  suhu: parseSuhu(rawData.suhu !== undefined ? rawData.suhu : rawData.temperatureC),
                  kekeruhan: (rawData.kekeruhan !== undefined && rawData.kekeruhan !== null) ? Number(rawData.kekeruhan) : 18,
                  turbidityAdc: rawData.turbidityAdc !== undefined ? Number(rawData.turbidityAdc) : null,
                  sisa_pakan: (rawData.sisa_pakan !== undefined && rawData.sisa_pakan !== null) ? Number(rawData.sisa_pakan) : (rawData.stockGrams !== undefined ? Number(rawData.stockGrams) : 360),
                  food_distance_cm: (rawData.food_distance_cm !== undefined && rawData.food_distance_cm !== null) ? Number(rawData.food_distance_cm) : null,
                  food_level_percent: (rawData.food_level_percent !== undefined && rawData.food_level_percent !== null) ? Number(rawData.food_level_percent) : null,
                  sugenoDecision: rawData.sugenoDecision || null,
                  feed_today: (rawData.feed_today !== undefined && rawData.feed_today !== null) ? Number(rawData.feed_today) : undefined,
                  feed_target: (rawData.feed_target !== undefined && rawData.feed_target !== null) ? Number(rawData.feed_target) : undefined,
                  feed_count_today: (rawData.feed_count_today !== undefined && rawData.feed_count_today !== null) ? Number(rawData.feed_count_today) : undefined,
                  feed_date: rawData.feed_date || null,
                  sugenoScore: rawData.sugenoScore ?? null,
                  uptime_sec: (rawData.uptime_sec !== undefined && rawData.uptime_sec !== null && !isNaN(Number(rawData.uptime_sec))) ? Number(rawData.uptime_sec) : null,
                  updated_at: rawData.updated_at ?? null
                };
                isOk = true;
              }
            }
          } catch (e2) {
            isOk = false;
          }
        }

        if (isOk && data) {
          updateTemperature(data.suhu);
          if (data.kekeruhan !== undefined) updateTurbidity(data.kekeruhan);
          if (data.sisa_pakan !== undefined) {
            appState.storageRemaining = data.sisa_pakan;
          }
          if (data.food_distance_cm !== undefined && data.food_distance_cm !== null && !isNaN(data.food_distance_cm)) {
            appState.foodDistanceCm = data.food_distance_cm;
          }
          if (data.food_level_percent !== undefined && data.food_level_percent !== null && !isNaN(data.food_level_percent)) {
            appState.foodLevelPercent = data.food_level_percent;
          }
          if (data.sugenoDecision) {
            appState.sugenoDecision = data.sugenoDecision;
          }
          ensureTodayFeedState();
          const todayKey = getTodayDateKey();
          const isRemoteSameDay = !data.feed_date || data.feed_date === todayKey;
          if (isRemoteSameDay && data.feed_today !== undefined && !isNaN(data.feed_today)) {
            appState.feedToday = Math.max(appState.feedToday || 0, Number(data.feed_today));
          }
          if (isRemoteSameDay && data.feed_count_today !== undefined && !isNaN(data.feed_count_today)) {
            appState.feedCountToday = Math.max(appState.feedCountToday || 0, Number(data.feed_count_today));
          }
          computeDailyFeedTarget();
          if (data.sugenoScore !== undefined && data.sugenoScore !== null) {
            appState.sugenoScore = parseFloat(data.sugenoScore);
          }
          if (Array.isArray(data.schedules) && data.schedules.length > 0) {
            appState.schedules = data.schedules;
            renderSchedules();
          }

          renderFeedMetrics();

          // Verifikasi keaktifan ESP32 secara realtime berdasarkan perubahan heartbeat (uptime_sec / updated_at)
          const nowMs = Date.now();
          const heartbeatKey = buildEspHeartbeatKey(data);
          const uptimeSec = extractEspUptimeSec(data);

          if (!heartbeatKey) {
            // Data belum memiliki penanda heartbeat ESP32
            espIsLive = false;
            updateConnectionBadge(nowMs - espMonitorStartedAt >= initGraceMs ? 'offline' : 'checking', 'ESP32 Offline');
          } else if (espLastHeartbeatKey === null) {
            // Pembacaan pertama hanya disimpan sebagai patokan (bisa jadi data lama saat ESP32 sudah mati)
            espLastHeartbeatKey = heartbeatKey;
            if (nowMs - espMonitorStartedAt >= initGraceMs) {
              updateConnectionBadge('offline', 'ESP32 Offline');
            } else {
              updateConnectionBadge('checking');
            }
          } else if (heartbeatKey !== espLastHeartbeatKey) {
            // Heartbeat berubah -> ESP32 benar-benar menyala dan aktif mengirim data baru!
            espLastHeartbeatKey = heartbeatKey;
            espLastActiveAt = nowMs;
            espIsLive = true;
            updateConnectionBadge('online', uptimeSec !== null ? `${uptimeSec}s` : null);
          } else if (espIsLive) {
            // Heartbeat belum berubah sejak terakhir kali aktif
            if (nowMs - espLastActiveAt > offlineTimeoutMs) {
              espIsLive = false;
              updateConnectionBadge('offline', 'ESP32 Offline');
            }
          } else {
            // Belum pernah terdeteksi aktif sejak halaman dibuka
            if (nowMs - espMonitorStartedAt >= initGraceMs) {
              updateConnectionBadge('offline', 'ESP32 Offline');
            } else {
              updateConnectionBadge('checking');
            }
          }

          renderWaterTextSummary();

          if (nowMs - lastWaterLogTime >= 30000 || lastWaterLogTime === 0) {
            lastWaterLogTime = nowMs;
            const timeLabel = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            addWaterReading(appState.currentTemp, appState.currentTurbidity, timeLabel);
          }
        } else {
          espIsLive = false;
          updateConnectionBadge('offline', 'Firebase Offline');
        }
      } catch (e) {
        console.warn('Gagal membaca data dari Firebase:', e);
        espIsLive = false;
        updateConnectionBadge('offline', 'Firebase Offline');
      }
    } else if (appState.mode === 'hardware') {
      try {
        const endpoint = `${appState.arduinoIp}/data`;
        const res = await fetch(endpoint, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          // Format respons JSON yang diharapkan dari ESP32/Arduino:
          // { "suhu": 28.3, "kekeruhan": 19, "sisa_pakan": 800 }
          if (data.suhu !== undefined) updateTemperature(data.suhu);
          if (data.kekeruhan !== undefined) updateTurbidity(data.kekeruhan);
          if (data.sisa_pakan !== undefined) {
            appState.storageRemaining = data.sisa_pakan;
          }
          if (data.food_distance_cm !== undefined && data.food_distance_cm !== null && !isNaN(data.food_distance_cm)) {
            appState.foodDistanceCm = data.food_distance_cm;
          }
          if (data.food_level_percent !== undefined && data.food_level_percent !== null && !isNaN(data.food_level_percent)) {
            appState.foodLevelPercent = data.food_level_percent;
          }
          if (data.sugenoScore !== undefined && data.sugenoScore !== null) {
            appState.sugenoScore = parseFloat(data.sugenoScore);
          }
          if (data.sugenoDecision) {
            appState.sugenoDecision = data.sugenoDecision;
          }
          renderFeedMetrics();

          espIsLive = true;
          updateConnectionBadge('online');
          renderWaterTextSummary();

          // Catat ke riwayat teks berkala (setiap 30 detik agar rapi)
          const nowMs = Date.now();
          if (nowMs - lastWaterLogTime >= 30000 || lastWaterLogTime === 0) {
            lastWaterLogTime = nowMs;
            const timeLabel = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            addWaterReading(appState.currentTemp, appState.currentTurbidity, timeLabel);
          }
        } else {
          espIsLive = false;
          updateConnectionBadge('offline');
        }
      } catch (e) {
        console.warn('Gagal membaca data dari Arduino:', e);
        espIsLive = false;
        updateConnectionBadge('offline');
      }
    } else {
      // Mode Simulasi: berikan sedikit fluktuasi alami yang realistis
      const deltaTemp = (Math.random() - 0.5) * 0.2;
      let newTemp = appState.currentTemp + deltaTemp;
      newTemp = Math.max(26.0, Math.min(31.5, newTemp));
      updateTemperature(newTemp);

      const deltaTurb = Math.floor((Math.random() - 0.48) * 3);
      let newTurb = appState.currentTurbidity + deltaTurb;
      newTurb = Math.max(12, Math.min(45, newTurb));
      updateTurbidity(newTurb);

      // Hitung evaluasi Fuzzy Sugeno dinamis di mode simulasi (mengikuti profil ikan aktif)
      const activeFish = getActiveFish();
      const minT = activeFish.tempMin || 24;
      const maxT = activeFish.tempMax || 28;
      const maxTurb = activeFish.turbidityMax || 30;
      const idealMidT = (minT + maxT) / 2;
      const simPct = (appState.foodLevelPercent !== undefined && !isNaN(appState.foodLevelPercent)) ? appState.foodLevelPercent : 85;
      const tNorm = Math.max(0, Math.min(1, 1 - Math.abs(newTemp - idealMidT) / Math.max(3, (maxT - minT) / 2 + 3)));
      const turbNorm = Math.max(0, Math.min(1, (maxTurb + 15 - newTurb) / (maxTurb + 15)));
      const foodNorm = Math.max(0, Math.min(1, (simPct - 10) / 40));
      appState.sugenoScore = Math.max(0.05, Math.min(1.0, 0.45 * tNorm + 0.35 * turbNorm + 0.20 * foodNorm));
      appState.sugenoDecision = resolveFuzzyDecisionText(appState.sugenoScore, newTemp, minT, maxT, simPct);

      renderFeedMetrics();
      renderWaterTextSummary();

      // Catat ke riwayat teks berkala (setiap 30 detik agar rapi)
      const nowMs = Date.now();
      if (nowMs - lastWaterLogTime >= 30000 || lastWaterLogTime === 0) {
        lastWaterLogTime = nowMs;
        const timeLabel = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        addWaterReading(appState.currentTemp, appState.currentTurbidity, timeLabel);
      }
    }
  };

  // Lakukan pembacaan awal segera untuk menangkap patokan heartbeat ESP32 tanpa menunggu interval pertama
  fetchLoop();
  // Jalankan interval sesuai mode
  dataFetchTimer = setInterval(fetchLoop, intervalSec);
}

function updateDeviceStatusPanel() {
  if (!devStatusEspDot || !devStatusEspText) return;

  // 1. ESP32 (sinkron langsung dengan status koneksi realtime)
  if (espConnectionState === 'online') {
    devStatusEspDot.className = 'device-dot online';
    devStatusEspText.textContent = 'Terhubung';
  } else if (espConnectionState === 'checking') {
    devStatusEspDot.className = 'device-dot checking';
    devStatusEspText.textContent = 'Memeriksa';
  } else {
    devStatusEspDot.className = 'device-dot offline';
    devStatusEspText.textContent = 'Offline';
  }

  // 2. Servo (bergerak / siap / menunggu / offline)
  if (devStatusServoDot && devStatusServoText) {
    if (isServoDispensingNow) {
      devStatusServoDot.className = 'device-dot warn';
      devStatusServoText.textContent = 'Bergerak';
    } else if (espConnectionState === 'online') {
      devStatusServoDot.className = 'device-dot online';
      devStatusServoText.textContent = 'Siap';
    } else if (espConnectionState === 'checking') {
      devStatusServoDot.className = 'device-dot checking';
      devStatusServoText.textContent = 'Menunggu';
    } else {
      devStatusServoDot.className = 'device-dot offline';
      devStatusServoText.textContent = 'Offline';
    }
  }

  // 3. Sensor (DS18B20 + Turbidity + HC-SR04)
  if (devStatusSensorDot && devStatusSensorText) {
    if (espConnectionState === 'online') {
      if (appState.currentTemp === null || isNaN(appState.currentTemp)) {
        devStatusSensorDot.className = 'device-dot warn';
        devStatusSensorText.textContent = 'Cek Suhu';
      } else {
        devStatusSensorDot.className = 'device-dot online';
        devStatusSensorText.textContent = 'Aktif';
      }
    } else if (espConnectionState === 'checking') {
      devStatusSensorDot.className = 'device-dot checking';
      devStatusSensorText.textContent = 'Memeriksa';
    } else {
      devStatusSensorDot.className = 'device-dot offline';
      devStatusSensorText.textContent = 'Offline';
    }
  }
}

function updateConnectionBadge(status = espConnectionState, detailNote = espConnectionNote) {
  if (!connectionBadgeEl) return;

  // Kompatibilitas mundur jika dipanggil dengan boolean true/false
  let normalizedStatus = status;
  if (status === true) normalizedStatus = 'online';
  else if (status === false) normalizedStatus = 'offline';
  else if (status !== 'online' && status !== 'offline' && status !== 'checking') {
    normalizedStatus = 'checking';
  }

  espConnectionState = normalizedStatus;
  espConnectionNote = detailNote;

  if (appState.mode === 'hardware') {
    if (normalizedStatus === 'online') {
      connectionBadgeEl.innerHTML = `<span class="status-dot online"></span> <span id="connectionText">ESP32 Terhubung</span>`;
    } else if (normalizedStatus === 'checking') {
      connectionBadgeEl.innerHTML = `<span class="status-dot checking"></span> <span id="connectionText">Menghubungkan ESP32...</span>`;
    } else {
      connectionBadgeEl.innerHTML = `<span class="status-dot offline"></span> <span id="connectionText">ESP32 Offline</span>`;
    }
  } else {
    // Mode Firebase (Cloud Realtime dengan deteksi heartbeat ESP32)
    if (normalizedStatus === 'online') {
      const suffix = detailNote ? ` (${detailNote})` : '';
      connectionBadgeEl.innerHTML = `<span class="status-dot online"></span> <span id="connectionText">ESP32 Online${suffix}</span>`;
    } else if (normalizedStatus === 'checking') {
      connectionBadgeEl.innerHTML = `<span class="status-dot checking"></span> <span id="connectionText">Memeriksa ESP32...</span>`;
    } else {
      const offlineLabel = (typeof detailNote === 'string' && detailNote.trim()) ? detailNote.trim() : 'ESP32 Offline';
      connectionBadgeEl.innerHTML = `<span class="status-dot offline"></span> <span id="connectionText">${offlineLabel}</span>`;
    }
  }

  updateDeviceStatusPanel();
}

// ========================================================
// 12. EVENT LISTENERS
// ========================================================
function initEventListeners() {
  // Tombol Keluarkan Pakan Manual
  btnDispenseFeed.addEventListener('click', () => {
    if (isFeedOnCooldown()) {
      const rem = getFeedCooldownRemaining();
      alert(`Pakan manual sedang dalam periode jeda 5 jam!\nSisa waktu: ${formatCooldownTimer(rem)}.\nHarap tunggu jeda selesai demi kesehatan ikan dan stabilitas air kolam.`);
      return;
    }
    dispenseFeed(selectedFeedGrams, 'Manual');
  });

  // Tombol Reset Jeda Pakan (Khusus Uji Coba / Demo)
  if (btnResetCooldown) {
    btnResetCooldown.addEventListener('click', () => {
      if (confirm('Apakah Anda ingin mereset jeda pakan 5 jam untuk keperluan pengujian / demo?')) {
        appState.lastManualFeedTimestamp = 0;
        saveState();
        updateFeedButtonCooldownUI();
      }
    });
  }

  // Tombol Isi Ulang Tabung Pakan (Opsional jika tombol tersedia)
  if (btnRefill) {
    btnRefill.addEventListener('click', () => {
      alert(`Level pakan tabung terhitung secara otomatis via Sensor Ultrasonik HC-SR04: ${appState.foodLevelPercent}% (${appState.foodDistanceCm} cm / ~${appState.storageRemaining} gram). Tidak memerlukan input manual.`);
    });
  }

  // Toggle Box Tambah Jadwal
  btnToggleAddSchedule.addEventListener('click', () => {
    if (addScheduleBox.style.display === 'none') {
      addScheduleBox.style.display = 'block';
      btnToggleAddSchedule.textContent = '✕ Tutup';
    } else {
      addScheduleBox.style.display = 'none';
      btnToggleAddSchedule.textContent = '+ Tambah Jam';
    }
  });

  // Simpan Jadwal Baru
  btnSaveSchedule.addEventListener('click', () => {
    const time = newScheduleTime.value;
    const grams = parseInt(newScheduleGrams.value, 10);

    if (!time || isNaN(grams) || grams <= 0) {
      alert('Harap pilih jam dan durasi pakan yang valid!');
      return;
    }

    // Cek apakah jadwal pada jam ini sudah ada sebelumnya
    const existing = appState.schedules.find(s => s.time === time);
    if (existing) {
      if (confirm(`Jadwal untuk jam ${time} sudah terdaftar dengan durasi ${formatFeedDuration(existing.grams)}.\nApakah Anda ingin memperbarui durasinya menjadi ${formatFeedDuration(grams)}?`)) {
        existing.grams = grams;
        existing.enabled = true;
        saveState();
        renderSchedules();
        updateNextScheduleBadge();
        renderFeedChart();
        syncSchedulesToCloud();
        addScheduleBox.style.display = 'none';
        btnToggleAddSchedule.textContent = '+ Tambah Jam';
      }
      return;
    }

    const newId = appState.schedules.length > 0 ? Math.max(...appState.schedules.map(s => s.id)) + 1 : 1;
    appState.schedules.push({
      id: newId,
      time: time,
      grams: grams,
      enabled: true
    });

    saveState();
    renderSchedules();
    updateNextScheduleBadge();
    renderFeedChart();
    syncSchedulesToCloud();

    addScheduleBox.style.display = 'none';
    btnToggleAddSchedule.textContent = '+ Tambah Jam';
  });

  // Modal Pengaturan Arduino & Firebase
  btnOpenSettings.addEventListener('click', openSettingsModal);
  btnCloseModal.addEventListener('click', closeSettingsModal);
  btnCancelSettings.addEventListener('click', closeSettingsModal);
  btnSaveSettings.addEventListener('click', saveSettingsModal);

  if (modeSimRadio) {
    modeSimRadio.addEventListener('change', () => {
      hardwareSettingsFields.style.display = 'none';
      if (firebaseSettingsFields) firebaseSettingsFields.style.display = 'none';
    });
  }

  if (modeFbRadio) {
    modeFbRadio.addEventListener('change', () => {
      hardwareSettingsFields.style.display = 'none';
      if (firebaseSettingsFields) firebaseSettingsFields.style.display = 'block';
    });
  }

  modeHwRadio.addEventListener('change', () => {
    hardwareSettingsFields.style.display = 'block';
    if (firebaseSettingsFields) firebaseSettingsFields.style.display = 'none';
  });

  btnTestConnection.addEventListener('click', testArduinoConnection);
  if (btnTestFirebase) {
    btnTestFirebase.addEventListener('click', testFirebaseConnection);
  }
  if (feederGramPerSecInput) {
    feederGramPerSecInput.addEventListener('input', updateCalibrationPreviewHint);
  }
  if (btnTestFeederCalibration) {
    btnTestFeederCalibration.addEventListener('click', runFeederCalibrationTest);
  }

  // Modal Panduan Pemasangan IoT
  if (btnOpenIotGuide) {
    btnOpenIotGuide.addEventListener('click', openIotGuideModal);
  }
  if (btnCloseIotGuideModal) {
    btnCloseIotGuideModal.addEventListener('click', closeIotGuideModal);
  }
  if (btnCloseIotGuideBottom) {
    btnCloseIotGuideBottom.addEventListener('click', closeIotGuideModal);
  }
  if (btnIotGuideToSettings) {
    btnIotGuideToSettings.addEventListener('click', () => {
      closeIotGuideModal();
      openSettingsModal();
    });
  }
  if (btnCopyPinout) {
    btnCopyPinout.addEventListener('click', () => {
      const pinoutText =
        `[SKEMA PINOUT ESP32 - AMBAJAYA FISH]
- Sensor Suhu DS18B20      : GPIO 4  (D4, Pull-Up 4.7k ke 3.3V)
- Sensor Kekeruhan Air     : GPIO 34 (ADC1 Analog)
- Motor Servo Pakan        : GPIO 18 (PWM Signal)
- HC-SR04 Sensor Ultrasonik: GPIO 16 (TRIG) & GPIO 17 (ECHO)
- Common Ground (GND)      : Hubungkan semua pin GND bersama`;

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(pinoutText).then(() => {
          const orig = btnCopyPinout.textContent;
          btnCopyPinout.textContent = '✅ Tersalin!';
          setTimeout(() => {
            btnCopyPinout.textContent = orig;
          }, 2000);
        }).catch(() => {
          alert(pinoutText);
        });
      } else {
        alert(pinoutText);
      }
    });
  }

  // Modal Tipe Ikan
  if (quickPillFish) {
    quickPillFish.addEventListener('click', () => openFishModal('active-only'));
  }
  if (btnCloseFishModal) {
    btnCloseFishModal.addEventListener('click', closeFishModal);
  }
  if (btnCloseFishModalBottom) {
    btnCloseFishModalBottom.addEventListener('click', closeFishModal);
  }
  if (btnToggleAddFishForm) {
    btnToggleAddFishForm.addEventListener('click', () => {
      if (addFishFormBox.style.display === 'none') {
        addFishFormBox.style.display = 'block';
        btnToggleAddFishForm.textContent = '✕ Tutup Form';
      } else {
        addFishFormBox.style.display = 'none';
        btnToggleAddFishForm.textContent = '+ Buka Form';
      }
    });
  }
  if (btnSaveNewFish) {
    btnSaveNewFish.addEventListener('click', saveNewFishType);
  }
  if (newFishImageInput) {
    newFishImageInput.addEventListener('change', handleNewFishImageSelect);
  }
  if (btnClearFishImage) {
    btnClearFishImage.addEventListener('click', resetNewFishImageInput);
  }

  const btnOpenFishModalFromInfo = document.getElementById('btnOpenFishModalFromInfo');
  if (btnOpenFishModalFromInfo) {
    btnOpenFishModalFromInfo.addEventListener('click', openFishModal);
  }

  // Tombol Bulat Logo Ikan (Dropdown Animasi Turun Vertikal)
  const fishDropdownSection = document.getElementById('fishDropdownSection');
  const btnToggleFishDropdown = document.getElementById('btnToggleFishDropdown');
  const fishDropdownMenu = document.getElementById('fishDropdownMenu');
  if (fishDropdownSection && btnToggleFishDropdown) {
    const triggerRow = fishDropdownSection.querySelector('.fish-circle-trigger-row');
    const toggleFishDropdown = () => {
      const isOpen = fishDropdownSection.classList.toggle('open');
      btnToggleFishDropdown.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (fishDropdownMenu) {
        fishDropdownMenu.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
      }
    };
    if (triggerRow) {
      triggerRow.addEventListener('click', toggleFishDropdown);
    } else {
      btnToggleFishDropdown.addEventListener('click', toggleFishDropdown);
    }
  }

  // Popup Lightbox: Riwayat Catatan Suhu & Kekeruhan
  const btnOpenWaterHistory = document.getElementById('btnOpenWaterHistory');
  const waterHistoryModal = document.getElementById('waterHistoryModal');
  const btnCloseWaterHistory = document.getElementById('btnCloseWaterHistory');
  const btnCloseWaterHistoryBottom = document.getElementById('btnCloseWaterHistoryBottom');

  function openWaterHistoryModal() {
    if (!waterHistoryModal) return;
    renderWaterReadingsList();
    waterHistoryModal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  }

  function closeWaterHistoryModal() {
    if (!waterHistoryModal) return;
    waterHistoryModal.style.display = 'none';
    document.body.style.overflow = '';
  }

  if (btnOpenWaterHistory) {
    btnOpenWaterHistory.addEventListener('click', openWaterHistoryModal);
  }
  if (btnCloseWaterHistory) {
    btnCloseWaterHistory.addEventListener('click', closeWaterHistoryModal);
  }
  if (btnCloseWaterHistoryBottom) {
    btnCloseWaterHistoryBottom.addEventListener('click', closeWaterHistoryModal);
  }
  if (waterHistoryModal) {
    waterHistoryModal.addEventListener('click', (e) => {
      if (e.target === waterHistoryModal) {
        closeWaterHistoryModal();
      }
    });
  }

  // Klik di luar dialog (backdrop) untuk menutup modal
  if (fishTypeModal) {
    fishTypeModal.addEventListener('click', (e) => {
      if (e.target === fishTypeModal) {
        closeFishModal();
      }
    });
  }
  if (iotGuideModal) {
    iotGuideModal.addEventListener('click', (e) => {
      if (e.target === iotGuideModal) {
        closeIotGuideModal();
      }
    });
  }
  if (settingsModal) {
    settingsModal.addEventListener('click', (e) => {
      if (e.target === settingsModal) {
        closeSettingsModal();
      }
    });
  }

  // Tombol Escape di keyboard untuk menutup drawer dan modal
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDrawer();
      closeWaterHistoryModal();
      closeFishModal();
      closeIotGuideModal();
      closeSettingsModal();
    }
  });
}

// ========================================================
// 13. PENGATURAN KONEKSI ARDUINO & FIREBASE
// ========================================================
function openSettingsModal() {
  if (appState.mode === 'hardware') {
    if (modeHwRadio) modeHwRadio.checked = true;
    hardwareSettingsFields.style.display = 'block';
    if (firebaseSettingsFields) firebaseSettingsFields.style.display = 'none';
  } else {
    // Mode Firebase (Realtime Cloud)
    if (modeFbRadio) modeFbRadio.checked = true;
    if (firebaseSettingsFields) firebaseSettingsFields.style.display = 'block';
    hardwareSettingsFields.style.display = 'none';
  }

  if (firebaseApiUrlInput) firebaseApiUrlInput.value = appState.firebaseApiUrl || 'backend-php/api.php';
  if (fbRefreshIntervalInput) fbRefreshIntervalInput.value = appState.fbRefreshInterval || 3;
  if (testFirebaseResult) testFirebaseResult.style.display = 'none';

  arduinoIpInput.value = appState.arduinoIp || 'http://192.168.1.50';
  feedApiUrlInput.value = appState.feedApiUrl || 'http://192.168.1.50/feed?gram=';
  refreshIntervalInput.value = appState.refreshInterval || 3;
  testConnectionResult.style.display = 'none';

  if (feederGramPerSecInput) {
    feederGramPerSecInput.value = getFeederGramPerSec();
    updateCalibrationPreviewHint();
  }
  if (testCalibrationResult) testCalibrationResult.style.display = 'none';

  settingsModal.style.display = 'flex';
}

function updateCalibrationPreviewHint() {
  if (!calibrationPreviewHint || !feederGramPerSecInput) return;
  const val = parseFloat(feederGramPerSecInput.value);
  const rate = (!isNaN(val) && val >= 0.5 && val <= 100) ? val : getFeederGramPerSec();
  const sampleSec = calcFeedDurationSec(25, rate).toString().replace('.', ',');
  calibrationPreviewHint.textContent = `Saat ini: 25 gram = ${sampleSec} detik bukaan servo (${rate.toString().replace('.', ',')} g/detik).`;
}

async function runFeederCalibrationTest() {
  if (!testCalibrationResult) return;
  testCalibrationResult.style.display = 'block';
  testCalibrationResult.style.backgroundColor = 'var(--bg-subtle)';
  testCalibrationResult.style.border = '1px solid var(--border)';
  testCalibrationResult.style.color = 'var(--text-main)';
  testCalibrationResult.textContent = 'Mengirim perintah uji buka servo 1 detik (1 siklus) ke ESP32...';

  if (btnTestFeederCalibration) btnTestFeederCalibration.disabled = true;

  try {
    const useHw = modeHwRadio && modeHwRadio.checked;
    if (useHw) {
      const ip = (arduinoIpInput && arduinoIpInput.value.trim().replace(/\/$/, '')) || appState.arduinoIp;
      if (!ip) throw new Error('Alamat IP ESP32 belum diisi.');
      const res = await fetch(`${ip}/feed?duration_ms=1000&duration_sec=1&servo_cycles=1`, { method: 'GET', mode: 'cors' });
      if (!res.ok) throw new Error(`HTTP Status ${res.status}`);
    } else {
      if (!espIsLive) {
        const offlineMsg = espConnectionState === 'checking'
          ? 'Sedang memeriksa heartbeat ESP32. Tunggu status ESP32 Online dulu agar perintah kalibrasi tidak tertinggal di Firebase.'
          : 'ESP32 sedang Offline! Uji kalibrasi dibatalkan agar perintah buka servo tidak tertahan di Firebase dan memicu pakan hantu saat alat dinyalakan.';
        throw new Error(offlineMsg);
      }
      const directUrl = `${FIREBASE_CONFIG.databaseURL}/pond/control.json?auth=${FIREBASE_CONFIG.apiKey}`;
      const res = await fetch(directUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trigger_feed: true,
          dispense_gram: 0,
          duration_sec: 1,
          duration_ms: 1000,
          servo_cycles: 1,
          source: 'Kalibrasi 1 Detik',
          requested_at: new Date().toISOString()
        })
      });
      if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
    }

    testCalibrationResult.style.backgroundColor = 'var(--primary-soft)';
    testCalibrationResult.style.borderColor = 'var(--primary)';
    testCalibrationResult.style.color = 'var(--text-main)';
    testCalibrationResult.textContent = 'Perintah uji buka 1 detik (1 siklus) terkirim! Timbang pakan yang jatuh, masukkan hasilnya ke kolom di atas, lalu klik Simpan Perubahan.';
  } catch (err) {
    testCalibrationResult.style.backgroundColor = 'var(--bg-subtle)';
    testCalibrationResult.style.borderColor = 'var(--text-main)';
    testCalibrationResult.style.color = 'var(--text-main)';
    testCalibrationResult.textContent = `Gagal menjalankan uji kalibrasi: ${err.message}. Pastikan ESP32 menyala & terhubung.`;
  } finally {
    if (btnTestFeederCalibration) btnTestFeederCalibration.disabled = false;
  }
}

function closeSettingsModal() {
  settingsModal.style.display = 'none';
}

function saveSettingsModal() {
  if (modeHwRadio && modeHwRadio.checked) {
    appState.mode = 'hardware';
  } else {
    appState.mode = 'firebase';
  }

  if (firebaseApiUrlInput) {
    appState.firebaseApiUrl = firebaseApiUrlInput.value.trim() || 'backend-php/api.php';
  }
  if (fbRefreshIntervalInput) {
    appState.fbRefreshInterval = parseInt(fbRefreshIntervalInput.value) || 3;
  }

  if (feederGramPerSecInput) {
    const parsedRate = parseFloat(feederGramPerSecInput.value);
    if (!isNaN(parsedRate) && parsedRate >= 0.5 && parsedRate <= 100) {
      appState.feederGramPerSec = parseFloat(parsedRate.toFixed(2));
    }
  }

  appState.arduinoIp = arduinoIpInput.value.trim().replace(/\/$/, '');
  appState.feedApiUrl = feedApiUrlInput.value.trim();
  appState.refreshInterval = parseInt(refreshIntervalInput.value) || 3;

  saveState();
  closeSettingsModal();
  renderSchedules();
  updateNextScheduleBadge();
  updateScheduleDurationLabels();
  renderFeedChart();
  syncFishProfileToFirebase(getActiveFish());
  updateConnectionBadge();
  startSensorMonitoring();

  let modeLabel = 'Firebase Cloud (Realtime)';
  if (appState.mode === 'hardware') modeLabel = 'Hardware ESP32 WiFi Langsung';

  alert(`Pengaturan berhasil disimpan! Mode aktif: ${modeLabel}`);
}

async function testArduinoConnection() {
  const ip = arduinoIpInput.value.trim();
  if (!ip) {
    alert('Masukkan IP / URL Arduino terlebih dahulu.');
    return;
  }

  testConnectionResult.style.display = 'block';
  testConnectionResult.style.backgroundColor = '#e0f2fe';
  testConnectionResult.style.color = '#0369a1';
  testConnectionResult.textContent = 'Mencoba menghubungi mikrokontroler...';

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const res = await fetch(`${ip}/data`, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.ok) {
      testConnectionResult.style.backgroundColor = '#dcfce7';
      testConnectionResult.style.color = '#15803d';
      testConnectionResult.textContent = '✅ Berhasil tersambung ke Arduino/ESP32! Sensor siap dibaca.';
    } else {
      throw new Error(`Respons kode HTTP ${res.status}`);
    }
  } catch (err) {
    testConnectionResult.style.backgroundColor = '#fee2e2';
    testConnectionResult.style.color = '#b91c1c';
    testConnectionResult.textContent = `❌ Sambungan gagal: ${err.message}. Pastikan ESP32 satu jaringan WiFi dengan HP / Laptop Anda.`;
  }
}

async function testFirebaseConnection() {
  let url = (firebaseApiUrlInput && firebaseApiUrlInput.value.trim()) ? firebaseApiUrlInput.value.trim() : 'backend-php/api.php';
  if (!url) {
    alert('Masukkan URL Endpoint Backend Firebase terlebih dahulu.');
    return;
  }

  if (url.includes('.php')) {
    url += (url.includes('?') ? '&' : '?') + 'action=test';
  } else {
    url = url.replace(/\/$/, '') + '/test';
  }

  if (testFirebaseResult) {
    testFirebaseResult.style.display = 'block';
    testFirebaseResult.style.backgroundColor = '#e0f2fe';
    testFirebaseResult.style.color = '#0369a1';
    testFirebaseResult.textContent = 'Mencoba menghubungi backend dan Firebase...';
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    const data = await res.json();
    if (res.ok && data.success) {
      if (testFirebaseResult) {
        testFirebaseResult.style.backgroundColor = '#dcfce7';
        testFirebaseResult.style.color = '#15803d';
        testFirebaseResult.textContent = `✅ ${data.message || 'Koneksi ke Firebase Berhasil!'}`;
      }
    } else {
      throw new Error(data.message || `Respons kode HTTP ${res.status}`);
    }
  } catch (err) {
    // Jika backend lokal belum dinyalakan, uji koneksi langsung ke Firebase REST
    try {
      const directTest = await fetch(`${FIREBASE_CONFIG.databaseURL}/pond/sensors.json`, { cache: 'no-store' });
      if (directTest.ok) {
        if (testFirebaseResult) {
          testFirebaseResult.style.backgroundColor = '#dcfce7';
          testFirebaseResult.style.color = '#15803d';
          testFirebaseResult.textContent = `✅ Berhasil tersambung langsung ke Firebase Cloud (${FIREBASE_CONFIG.projectId})! Server siap membaca & menulis data.`;
        }
        return;
      }
    } catch (e2) {
      // Abaikan dan tampilkan pesan error asli
    }

    if (testFirebaseResult) {
      testFirebaseResult.style.backgroundColor = '#fee2e2';
      testFirebaseResult.style.color = '#b91c1c';
      testFirebaseResult.textContent = `❌ Koneksi gagal: ${err.message}. Pastikan koneksi internet aktif.`;
    }
  }
}

// ========================================================
// 14. PANDUAN PEMASANGAN PERANGKAT IOT (MODAL POPUP)
// ========================================================
function openIotGuideModal() {
  if (iotGuideModal) {
    iotGuideModal.style.display = 'flex';
  }
}

function closeIotGuideModal() {
  if (iotGuideModal) {
    iotGuideModal.style.display = 'none';
  }
}

// ========================================================
// 15. MANAJEMEN TIPE IKAN (KOKI, GUPPY, IKAN MAS)
// ========================================================
function getActiveFish() {
  if (!appState.fishTypes || !Array.isArray(appState.fishTypes) || appState.fishTypes.length === 0) {
    appState.fishTypes = [...DEFAULT_STATE.fishTypes];
  }
  const found = appState.fishTypes.find(f => f.id === appState.selectedFishId);
  return found || appState.fishTypes[0];
}

function syncFishProfileToFirebase(target) {
  if (!target) return;
  if (appState.mode === 'firebase' && FIREBASE_CONFIG?.databaseURL) {
    try {
      const fishUrl = `${FIREBASE_CONFIG.databaseURL}/pond/fish_profile.json?auth=${FIREBASE_CONFIG.apiKey}`;
      fetch(fishUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          active_fish_id: target.id,
          name: target.name,
          temp_min: target.tempMin,
          temp_max: target.tempMax,
          turbidity_max: target.turbidityMax,
          gram_per_sec: getFeederGramPerSec(),
          updated_at: new Date().toISOString()
        })
      }).catch(() => { });
    } catch (e) { }
  }
}

function selectFishType(fishId) {
  const target = appState.fishTypes.find(f => f.id === fishId);
  if (!target) return;

  appState.selectedFishId = fishId;
  saveState();
  renderFishUI();
  renderSensors();
  renderWaterTextSummary();
  syncFishProfileToFirebase(target);
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getFishThumbnailSrc(fish) {
  if (fish && typeof fish.image === 'string' && fish.image.trim()) {
    return fish.image.trim();
  }
  const fallbackMap = {
    'koki': 'image/ikan_koki.jpeg',
    'guppy': 'image/ikan_guppy.jfif',
    'ikan-mas': 'image/ikan_mas.jfif'
  };
  return (fish && fallbackMap[fish.id]) || 'Logo/ambajaya_logo.png';
}

function renderFishThumbHtml(fish, thumbClass = 'fish-pill-thumb') {
  const src = getFishThumbnailSrc(fish);
  const alt = escapeHtmlAttr(fish?.name || 'Ikan');
  const isFallbackLogo = (src === 'Logo/ambajaya_logo.png');
  return `<span class="${thumbClass}-wrap ${isFallbackLogo ? 'is-fallback' : ''}"><img src="${escapeHtmlAttr(src)}" alt="${alt}" class="${thumbClass}" loading="lazy" onerror="this.onerror=null;this.src='Logo/ambajaya_logo.png';this.parentElement.classList.add('is-fallback');"></span>`;
}

function resetNewFishImageInput() {
  pendingNewFishImageDataUrl = '';
  if (newFishImageInput) newFishImageInput.value = '';
  if (newFishImagePreview) {
    newFishImagePreview.src = '';
    newFishImagePreview.style.display = 'none';
  }
  if (newFishImagePlaceholder) newFishImagePlaceholder.style.display = 'inline-flex';
  if (btnClearFishImage) btnClearFishImage.style.display = 'none';
  if (newFishImageHint) {
    newFishImageHint.textContent = 'Format JPG/PNG/WebP. Gambar akan tampil di samping tombol tipe ikan.';
  }
}

function handleNewFishImageSelect(e) {
  const file = e.target && e.target.files ? e.target.files[0] : null;
  if (!file) {
    resetNewFishImageInput();
    return;
  }
  if (!file.type || !file.type.startsWith('image/')) {
    alert('Harap pilih file gambar yang valid (JPG, PNG, WebP, atau GIF).');
    resetNewFishImageInput();
    return;
  }

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      try {
        // Crop kotak di tengah & kompres ke 160x160 agar ringan disimpan di localStorage
        const targetSize = 160;
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

        pendingNewFishImageDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        if (newFishImagePreview) {
          newFishImagePreview.src = pendingNewFishImageDataUrl;
          newFishImagePreview.style.display = 'block';
        }
        if (newFishImagePlaceholder) newFishImagePlaceholder.style.display = 'none';
        if (btnClearFishImage) btnClearFishImage.style.display = 'inline-flex';
        if (newFishImageHint) {
          newFishImageHint.textContent = `Siap digunakan (${file.name}) — otomatis dioptimalkan untuk tombol ikan.`;
        }
      } catch (err) {
        console.warn('Gagal memproses gambar ikan:', err);
        alert('Gagal memproses gambar. Coba pilih file gambar lain.');
        resetNewFishImageInput();
      }
    };
    img.onerror = () => {
      alert('File gambar tidak dapat dibaca. Coba pilih gambar lain.');
      resetNewFishImageInput();
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function renderFishUI() {
  const active = getActiveFish();
  const maxTurb = active.turbidityMax || 30;
  const dangerTurb = maxTurb + 15;

  // Update Teks & Gambar di Banner Atas Dashboard
  if (activeFishPillText) {
    activeFishPillText.textContent = active.name;
  }
  const activeFishThumb = document.getElementById('activeFishPillThumb');
  const activeFishThumbWrap = document.getElementById('activeFishPillThumbWrap');
  if (activeFishThumb) {
    const thumbSrc = getFishThumbnailSrc(active);
    const isFallback = (thumbSrc === 'Logo/ambajaya_logo.png');
    activeFishThumb.src = thumbSrc;
    activeFishThumb.alt = active.name || 'Ikan';
    activeFishThumb.onerror = function () {
      this.onerror = null;
      this.src = 'Logo/ambajaya_logo.png';
      if (activeFishThumbWrap) activeFishThumbWrap.classList.add('is-fallback');
    };
    if (activeFishThumbWrap) {
      activeFishThumbWrap.classList.toggle('is-fallback', isFallback);
    }
  }

  // Update Label Rentang Skala Suhu di Kartu Suhu Air (ringkas & rapi)
  if (tempLabelCold) tempLabelCold.textContent = `${active.tempMin}°C`;
  if (tempLabelIdeal) tempLabelIdeal.textContent = 'Ideal';
  if (tempLabelWarm) tempLabelWarm.textContent = `${active.tempMax + 4}°C`;

  // Update Label Rentang Skala Kekeruhan di Kartu Kekeruhan Air
  if (turbLabelClear) turbLabelClear.textContent = '0%';
  if (turbLabelModerate) turbLabelModerate.textContent = 'Jernih';
  if (turbLabelDirty) turbLabelDirty.textContent = '100%';

  // Render Deretan Tombol Pill di Dropdown Tipe Ikan (dengan gambar di samping setiap tombol)
  if (fishPillButtonsContainer) {
    fishPillButtonsContainer.innerHTML = '';
    appState.fishTypes.forEach(fish => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fish-pill-btn ${fish.id === active.id ? 'active' : ''}`;
      btn.dataset.fishId = fish.id;
      btn.innerHTML = `${renderFishThumbHtml(fish, 'fish-pill-thumb')}<span class="fish-pill-name">${escapeHtmlAttr(fish.name)}</span>`;
      btn.addEventListener('click', () => {
        selectFishType(fish.id);
      });
      fishPillButtonsContainer.appendChild(btn);
    });

    // Tombol + Tambah Ikan di baris pill
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'fish-pill-btn fish-pill-btn-add';
    addBtn.innerHTML = `
      <span class="fish-pill-add-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
      </span>
      <span class="fish-pill-name">Tambah Tipe Ikan</span>
    `;
    addBtn.addEventListener('click', () => {
      openFishModal('manage');
      if (addFishFormBox) addFishFormBox.style.display = 'block';
      if (btnToggleAddFishForm) btnToggleAddFishForm.textContent = '✕ Tutup Form';
    });
    fishPillButtonsContainer.appendChild(addBtn);
  }

  // Render Daftar Kartu di dalam Modal (bisa mode 'active-only' dari Dashboard atau 'manage' dari Menu Tipe Ikan)
  renderFishModalCards();
}

let fishModalMode = 'manage';

function renderFishModalCards() {
  if (!fishCardsList) return;
  const active = getActiveFish();
  const isActiveOnly = (fishModalMode === 'active-only');

  const modalTitle = document.getElementById('fishModalTitle');
  const modalIntro = document.getElementById('fishModalIntroText');
  const modalListTitle = document.getElementById('fishModalListTitle');
  const addFishSection = document.getElementById('addFishSection');

  if (modalTitle) {
    modalTitle.textContent = isActiveOnly ? `Detail Tipe Ikan — ${active.name}` : 'Pilih & Kelola Tipe Ikan';
  }
  if (modalIntro) {
    modalIntro.textContent = isActiveOnly
      ? 'Informasi parameter suhu ideal, batas kekeruhan, dan rekomendasi pakan untuk tipe ikan yang sedang aktif.'
      : 'Pilih tipe ikan yang sedang Anda pelihara. Ambang batas parameter suhu ideal, toleransi kekeruhan, dan rekomendasi pakan akan otomatis disesuaikan secara real-time.';
  }
  if (modalListTitle) {
    modalListTitle.style.display = isActiveOnly ? 'none' : '';
  }
  if (addFishSection) {
    addFishSection.style.display = isActiveOnly ? 'none' : '';
  }

  const fishListToRender = isActiveOnly ? [active] : appState.fishTypes;
  fishCardsList.innerHTML = '';

  fishListToRender.forEach(fish => {
    const isSelected = fish.id === active.id;
    const card = document.createElement('div');
    card.className = `fish-card-item ${isSelected ? 'active' : ''} ${isActiveOnly ? 'fish-card-showcase' : ''}`;
    card.innerHTML = `
      <div class="fish-card-left">
        ${renderFishThumbHtml(fish, 'fish-card-thumb')}
        <div class="fish-card-details">
          <h4>
            ${escapeHtmlAttr(fish.name)}
            ${isSelected ? '<span class="status-pill status-safe" style="font-size:0.7rem; padding:0.1rem 0.45rem;">Sedang Aktif</span>' : ''}
          </h4>
          <span class="fish-latin">${escapeHtmlAttr(fish.latinName || 'Spesies Kolam / Akuarium')}</span>
          <p class="fish-card-desc">${escapeHtmlAttr(fish.desc)}</p>
          <div class="fish-specs-row">
            <span class="fish-spec-chip highlight">Suhu: ${fish.tempMin} - ${fish.tempMax} °C</span>
            <span class="fish-spec-chip">Keruh: &lt; ${fish.turbidityMax}%</span>
            <span class="fish-spec-chip">${escapeHtmlAttr(fish.feedDesc)}</span>
          </div>
        </div>
      </div>
      ${isActiveOnly ? '' : `
      <div class="fish-card-actions">
        ${isSelected
        ? '<button type="button" class="btn btn-sm btn-primary" disabled style="opacity:0.9; cursor:default;">Aktif</button>'
        : `<button type="button" class="btn btn-sm btn-outline btn-select-fish" data-fish-id="${fish.id}">Pilih Ikan</button>`
      }
        ${!['koki', 'guppy', 'ikan-mas'].includes(fish.id)
        ? `<button type="button" class="btn-link-subtle btn-delete-fish" data-fish-id="${fish.id}" style="color:#ef4444; font-size:0.75rem; margin-top:0.25rem;">Hapus</button>`
        : ''
      }
      </div>`}
    `;

    // Event listener tombol pilih ikan
    const selectBtn = card.querySelector('.btn-select-fish');
    if (selectBtn) {
      selectBtn.addEventListener('click', () => {
        selectFishType(fish.id);
        closeFishModal();
      });
    }

    // Event listener tombol hapus (untuk ikan kustom tambahan)
    const deleteBtn = card.querySelector('.btn-delete-fish');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm(`Hapus profil ikan "${fish.name}"?`)) {
          appState.fishTypes = appState.fishTypes.filter(f => f.id !== fish.id);
          if (appState.selectedFishId === fish.id) {
            appState.selectedFishId = 'koki';
          }
          saveState();
          renderFishUI();
          renderSensors();
          renderWaterTextSummary();
          syncFishProfileToFirebase(getActiveFish());
        }
      });
    }

    fishCardsList.appendChild(card);
  });
}

function openFishModal(mode = 'manage') {
  fishModalMode = (mode === 'active-only') ? 'active-only' : 'manage';
  renderFishModalCards();
  if (fishTypeModal) {
    fishTypeModal.style.display = 'flex';
  }
}

function closeFishModal() {
  if (fishTypeModal) {
    fishTypeModal.style.display = 'none';
  }
}

function saveNewFishType() {
  if (!newFishName) return;
  const name = newFishName.value.trim();
  const tempMin = parseFloat(newFishTempMin.value);
  const tempMax = parseFloat(newFishTempMax.value);
  const turbMax = parseFloat(newFishTurbMax.value);
  const feedDesc = (newFishFeedDesc && newFishFeedDesc.value.trim()) || 'Porsi pakan standar harian';
  const desc = (newFishNotes && newFishNotes.value.trim()) || `Tipe ikan budidaya baru yang ditambahkan ke sistem.`;

  if (!name) {
    alert('Harap masukkan nama tipe ikan!');
    newFishName.focus();
    return;
  }

  if (isNaN(tempMin) || isNaN(tempMax) || tempMin >= tempMax) {
    alert('Suhu minimal harus lebih kecil dari suhu maksimal!');
    return;
  }

  const validTurbMax = isNaN(turbMax) ? 30 : Math.max(5, Math.min(90, turbMax));
  const newId = 'fish-' + Date.now();
  const newFish = {
    id: newId,
    name: name,
    latinName: '',
    icon: '',
    image: pendingNewFishImageDataUrl || '',
    tempMin: tempMin,
    tempMax: tempMax,
    turbidityMax: validTurbMax,
    feedDesc: feedDesc,
    desc: desc
  };

  appState.fishTypes.push(newFish);
  appState.selectedFishId = newId;
  saveState();

  // Reset form
  newFishName.value = '';
  resetNewFishImageInput();
  if (newFishFeedDesc) newFishFeedDesc.value = '';
  if (newFishNotes) newFishNotes.value = '';
  if (addFishFormBox) addFishFormBox.style.display = 'none';
  if (btnToggleAddFishForm) btnToggleAddFishForm.textContent = '+ Buka Form';

  renderFishUI();
  renderSensors();
  renderWaterTextSummary();
  syncFishProfileToFirebase(newFish);
  alert(`Berhasil menambahkan tipe ikan "${name}" dan mengaktifkannya!`);
}

// ========================================================
// 14. SWITCH TEMA LATAR HITAM & PUTIH (DARK / LIGHT MODE)
// ========================================================
function initThemeToggle() {
  let isDark = false;
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'dark') {
      isDark = true;
    } else if (!saved && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      isDark = true;
    }
  } catch (e) { }

  applyTheme(isDark);

  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
      const currentDark = document.body.classList.contains('dark-theme');
      applyTheme(!currentDark);
    });
  }
}

function applyTheme(isDark) {
  if (isDark) {
    document.documentElement.classList.add('dark-theme');
    document.body.classList.add('dark-theme');
    if (themeToggleText) themeToggleText.textContent = 'Latar Putih';
    try { localStorage.setItem('theme', 'dark'); } catch (e) { }
  } else {
    document.documentElement.classList.remove('dark-theme');
    document.body.classList.remove('dark-theme');
    if (themeToggleText) themeToggleText.textContent = 'Latar Hitam';
    try { localStorage.setItem('theme', 'light'); } catch (e) { }
  }

  // Refresh tampilan chart agar sinkron dengan tema aktif
  renderFeedChart();
}

// ========================================================
// 15. DIAGRAM PERBANDINGAN PAKAN (CHART)
// ========================================================
function initFeedChartTabs() {
  if (tabFeedBarChart && tabFeedDonutChart) {
    tabFeedBarChart.addEventListener('click', () => {
      currentFeedChartTab = 'bar';
      tabFeedBarChart.classList.add('active');
      tabFeedDonutChart.classList.remove('active');
      if (feedBarChartView) feedBarChartView.style.display = 'block';
      if (feedDonutChartView) feedDonutChartView.style.display = 'none';
      renderFeedChart();
    });

    tabFeedDonutChart.addEventListener('click', () => {
      currentFeedChartTab = 'donut';
      tabFeedDonutChart.classList.add('active');
      tabFeedBarChart.classList.remove('active');
      if (feedBarChartView) feedBarChartView.style.display = 'none';
      if (feedDonutChartView) feedDonutChartView.style.display = 'block';
      renderFeedChart();
    });
  }
}

function renderFeedChart() {
  if (!chartFeedTodayVal) return;

  const todayGrams = Math.max(0, appState.feedToday || 0);
  const targetGrams = Math.max(10, appState.feedTarget || 200);
  const rate = getFeederGramPerSec();
  const todaySeconds = (todayGrams / rate).toFixed(1).replace('.0', '').replace('.', ',');
  const targetSeconds = (targetGrams / rate).toFixed(1).replace('.0', '').replace('.', ',');

  const percent = Math.min(100, Math.round((todayGrams / targetGrams) * 100));
  const remainingGrams = Math.max(0, targetGrams - todayGrams);
  const remainingSeconds = (remainingGrams / rate).toFixed(1).replace('.0', '').replace('.', ',');

  // Update Statistik Angka & Badge Target
  if (chartFeedTodayVal) chartFeedTodayVal.textContent = `${todaySeconds} detik`;
  if (chartFeedTodayGram) chartFeedTodayGram.textContent = `(~${todayGrams} gram)`;
  if (chartFeedTargetVal) chartFeedTargetVal.textContent = `${targetSeconds} detik`;
  if (chartFeedTargetGram) chartFeedTargetGram.textContent = `(~${targetGrams} gram)`;
  if (chartFeedPercentVal) chartFeedPercentVal.textContent = `${percent}%`;
  if (chartFeedRemainingVal) {
    chartFeedRemainingVal.textContent = remainingGrams > 0 ? `Sisa: ${remainingSeconds} detik` : 'Target Tercapai';
  }
  if (feedChartTargetBadgeEl) {
    feedChartTargetBadgeEl.textContent = `Target harian: ${targetGrams} gram`;
  }
  if (feedChartTotalSummaryEl) {
    feedChartTotalSummaryEl.textContent = `${todayGrams} gram (${percent}%)`;
  }

  // Render Diagram Batang Sesi (Horizontal Minimalis)
  if (feedBarsContainer) {
    feedBarsContainer.innerHTML = '';

    const sessions = [];
    if (Array.isArray(appState.schedules)) {
      appState.schedules.forEach((sch) => {
        let label = 'Jadwal';
        const hour = parseInt((sch.time || '12:00').split(':')[0], 10);
        if (hour < 11) {
          label = 'Pagi';
        } else if (hour < 15) {
          label = 'Siang';
        } else {
          label = 'Sore';
        }

        sessions.push({
          label: `${label} (${sch.time})`,
          grams: sch.grams,
          isManual: false
        });
      });
    }

    // Tambahkan sesi manual hanya jika benar-benar pernah diberikan secara manual hari ini
    if ((appState.feedManualToday || 0) > 0) {
      sessions.push({
        label: 'Manual',
        grams: appState.feedManualToday,
        isManual: true
      });
    }

    if (sessions.length === 0) {
      feedBarsContainer.innerHTML = '<p class="section-desc" style="text-align:center; padding:1rem 0;">Belum ada jadwal pakan terdaftar.</p>';
    } else {
      const maxGrams = Math.max(25, ...sessions.map(s => s.grams));

      sessions.forEach(session => {
        const barPercent = Math.min(100, Math.max(14, Math.round((session.grams / maxGrams) * 86)));

        const row = document.createElement('div');
        row.className = 'feed-bar-minimal-row';
        row.innerHTML = `
          <span class="feed-bar-minimal-label">${session.label}</span>
          <div class="feed-bar-minimal-track">
            <div class="feed-bar-minimal-fill ${session.isManual ? 'is-manual' : ''}" style="width: ${barPercent}%;"></div>
          </div>
          <span class="feed-bar-minimal-val">${session.grams} gram</span>
        `;
        feedBarsContainer.appendChild(row);
      });
    }
  }

  // Render Diagram Donut (SVG Progress Ring)
  if (donutProgressRing) {
    const circumference = 389.56; // 2 * pi * 62
    const offset = circumference - (circumference * percent / 100);
    donutProgressRing.style.strokeDashoffset = offset;
  }
  if (donutPercentText) donutPercentText.textContent = `${percent}%`;
  if (donutDoneText) donutDoneText.textContent = `${todaySeconds} detik (${todayGrams} gr)`;
  if (donutRemainText) donutRemainText.textContent = `${remainingSeconds} detik (${remainingGrams} gr)`;
  if (donutStorageText) {
    const cap = appState.storageCapacity || 360;
    const storagePercent = Math.max(0, Math.round((appState.storageRemaining / cap) * 100));
    donutStorageText.textContent = `${appState.storageRemaining} / ${cap} gr (${storagePercent}%)`;
  }

  // Keterangan Cerdas Rekomendasi
  if (feedChartFooterNote) {
    const activeFish = getActiveFish();
    if (percent >= 100) {
      feedChartFooterNote.innerHTML = `<span>Target pakan harian <strong>${activeFish.name}</strong> telah terpenuhi (${todaySeconds} detik). Jaga kolam tetap bersih dari sisa pakan.</span>`;
    } else if (percent >= 50) {
      feedChartFooterNote.innerHTML = `<span>Konsumsi pakan <strong>${activeFish.name}</strong> berjalan baik (${percent}%). Tersisa <strong>${remainingSeconds} detik</strong> untuk sesi berikutnya.</span>`;
    } else {
      feedChartFooterNote.innerHTML = `<span>Kebutuhan harian <strong>${activeFish.name}</strong> baru terpenuhi ${percent}%. Pastikan dispenser berjalan sesuai jadwal otomatis.</span>`;
    }
  }
}
