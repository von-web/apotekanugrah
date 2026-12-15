// =========================================================================
// 0. FIREBASE REALTIME DATABASE CONFIGURATION & HELPERS
// =========================================================================
const DEFAULT_FIREBASE_URL = 'https://web-apotik-default-rtdb.asia-southeast1.firebasedatabase.app/';

const normalizeArray = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === 'object') return Object.values(val).filter(Boolean);
  return [];
};

const normalizeTransactions = (val) => {
  return normalizeArray(val).map((trx) => ({
    ...trx,
    paymentMethod: trx.paymentMethod || 'Tunai',
    voided: Boolean(trx.voided),
    stockRestored: Boolean(trx.stockRestored || trx.voided),
    items: normalizeArray(trx.items)
  }));
};

const normalizeHeldCarts = (val) => {
  return normalizeArray(val).map((hc) => ({
    ...hc,
    items: normalizeArray(hc.items)
  }));
};

let activeFirebaseApp = null;
let activeFirebaseUrl = '';

const getFirebaseDb = (dbUrl) => {
  const cleanUrl = (dbUrl || DEFAULT_FIREBASE_URL).trim();
  if (!cleanUrl || !window.firebase) return null;
  try {
    if (!activeFirebaseApp || activeFirebaseUrl !== cleanUrl) {
      if (window.firebase.apps && window.firebase.apps.length > 0) {
        const existing = window.firebase.apps.find((a) => a.name === 'medikacore_rtdb');
        if (existing) {
          activeFirebaseApp = existing;
        } else {
          activeFirebaseApp = window.firebase.initializeApp({ databaseURL: cleanUrl }, 'medikacore_rtdb');
        }
      } else {
        activeFirebaseApp = window.firebase.initializeApp({ databaseURL: cleanUrl }, 'medikacore_rtdb');
      }
      activeFirebaseUrl = cleanUrl;
    }
    return activeFirebaseApp.database();
  } catch (err) {
    console.warn('Firebase RTDB init error:', err);
    return null;
  }
};

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { DEFAULT_FIREBASE_URL, normalizeArray, normalizeTransactions, normalizeHeldCarts, getFirebaseDb });
