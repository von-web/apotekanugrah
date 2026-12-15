// =========================================================================
// FEFO (First Expired, First Out) HELPERS
// =========================================================================
const FEFO_THRESHOLD_DAYS = 60;
const FEFO_DISCOUNT_OPTIONS = [15, 25];

// FEFO = masih ada stok, belum expired, dan sisa umur kurang dari 60 hari
const isFefoItem = (item) => {
  if (!item || !item.expiryDate || (Number(item.stock) || 0) <= 0) return false;
  const days = getDaysUntilExpiry(item.expiryDate);
  return days >= 0 && days < FEFO_THRESHOLD_DAYS;
};

const isExpiredItem = (item) => Boolean(item && item.expiryDate) && getDaysUntilExpiry(item.expiryDate) < 0;

// Potongan per satuan (dibulatkan ke rupiah) x jumlah
const getFefoDiscountAmount = (sellPrice, pct, qty) =>
  Math.round(((Number(sellPrice) || 0) * (Number(pct) || 0)) / 100) * (Number(qty) || 0);

const getItemHealthStatus = (item) => {
  const days = getDaysUntilExpiry(item.expiryDate);
  const stock = Number(item.stock) || 0;
  const minStock = Number(item.minStock) || 10;

  if (stock <= 0 || days <= 30) {
    return {
      level: 'red',
      label: stock <= 0 ? 'Stok Habis' : days < 0 ? 'Sudah Expired' : `Expired H-${days}`,
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
      dotClass: 'bg-rose-500',
      reason: stock <= 0 ? 'Segera Restock (0 unit)' : days < 0 ? 'Tarik dari Etalase (Kedaluwarsa)' : `Tarik/Promo Cepat (Sisa ${days} hari)`
    };
  }
  if (stock <= minStock || days <= 90) {
    return {
      level: 'yellow',
      label: stock <= minStock ? `Stok Menipis (${stock})` : `Exp H-${days}`,
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
      dotClass: 'bg-amber-500',
      reason: stock <= minStock ? `Stok di bawah batas (${stock} ${item.unit})` : `Mendekati Expired (${days} hari)`
    };
  }
  return {
    level: 'green',
    label: 'Aman',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-500',
    reason: 'Stok & Masa Berlaku Aman'
  };
};

// Automatic Image Compression via HTML5 Canvas
const compressImageFile = (file, maxWidth = 420, quality = 0.72) => {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = event.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

// Kompresi khusus QRIS: latar putih (PNG transparan tidak jadi hitam) & resolusi tetap tajam
const compressQrisImage = (file, maxSide = 900, quality = 0.88) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = event.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { FEFO_THRESHOLD_DAYS, FEFO_DISCOUNT_OPTIONS, isFefoItem, isExpiredItem, getFefoDiscountAmount, getItemHealthStatus, compressImageFile, compressQrisImage });
