// =========================================================================
// 1. UTILITY FUNCTIONS (Currency, Dates, Image Compression, WhatsApp, PO)
// =========================================================================
const formatIDR = (num) => {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(Number(num) || 0);
};

const formatWhatsAppUrl = (phone, message) => {
  const encoded = encodeURIComponent(message);
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) {
    return `https://api.whatsapp.com/send?text=${encoded}`;
  }
  let normalized = digits;
  if (normalized.startsWith('0')) {
    normalized = '62' + normalized.slice(1);
  } else if (!normalized.startsWith('62')) {
    normalized = '62' + normalized;
  }
  return `https://wa.me/${normalized}?text=${encoded}`;
};

const buildReceiptWhatsAppText = (trx, settings) => {
  const method = trx.paymentMethod || 'Tunai';
  const lines = [
    `*STRUK DIGITAL - ${settings.pharmacyName}*`,
    `${settings.address}`,
    `Telp: ${settings.phone}`,
    `${settings.siaNumber}`,
    `--------------------------------`,
    `No. Struk : *${trx.id}*`,
    `Tanggal : ${new Date(trx.date).toLocaleString('id-ID')}`,
    `Metode : *${method}*`,
    trx.voided ? `Status : *DIBATALKAN (Stok Dikembalikan)*` : null,
    `--------------------------------`,
    `*Rincian Pembelian:*`,
    ...(trx.items || []).map(
      (i, idx) =>
        `${idx + 1}. ${i.name}\n ${i.qty} ${i.unit} x ${formatIDR(i.sellPrice)} = *${formatIDR(i.qty * i.sellPrice)}*` +
        (i.fefoDiscountAmount > 0 ? `\n Diskon FEFO ${i.fefoDiscountPct}%: -${formatIDR(i.fefoDiscountAmount)}` : '')
    ),
    `--------------------------------`,
    `Subtotal : ${formatIDR(trx.subtotal)}`,
    trx.discount > 0 ? `Diskon : -${formatIDR(trx.discount)}` : null,
    `*TOTAL : ${formatIDR(trx.total)}*`,
    `Bayar (${method}) : ${formatIDR(trx.cashReceived)}`,
    `Kembalian : ${formatIDR(trx.change)}`,
    `--------------------------------`,
    `_${settings.receiptFooter}_`
  ].filter(Boolean);
  return lines.join('\n');
};

const buildPrescriptionWhatsAppText = (rx, settings) => {
  const lines = [
    `*INFORMASI & EDUKASI RESEP OBAT*`,
    `*${settings.pharmacyName}*`,
    `${settings.address} | Telp: ${settings.phone}`,
    `Apoteker: ${settings.pharmacistName} (${settings.sipaNumber})`,
    `--------------------------------`,
    `No. Arsip Resep : *${rx.id}*`,
    `Tanggal Tebus : ${rx.date}`,
    `Nama Pasien : *${rx.patientName}*`,
    `Dokter Resep : ${rx.doctorName || '-'}`,
    `--------------------------------`,
    `*Obat yang Ditebus:*`,
    `${rx.medications}`,
    rx.allergyNotes ? `\n*Catatan Aturan Pakai & Alergi:*\n${rx.allergyNotes}` : null,
    `--------------------------------`,
    `Mohon konsumsi obat sesuai anjuran dokter/apoteker. Jika muncul reaksi alergi atau keluhan berlanjut, segera hubungi apotik atau fasilitas kesehatan terdekat. Semoga lekas sehat!`
  ].filter(Boolean);
  return lines.join('\n');
};

const buildPurchaseOrderText = (poItems, supplierName, settings) => {
  const poNumber =
    'PO-' +
    new Date().toISOString().slice(0, 10).replace(/-/g, '') +
    '-' +
    String(poItems.length).padStart(2, '0');
  const totalModal = poItems.reduce(
    (sum, it) => sum + (Number(it.buyPrice) || 0) * (Number(it.orderQty) || 0),
    0
  );
  const lines = [
    `*SURAT PESANAN OBAT (PURCHASE ORDER)*`,
    `*${settings.pharmacyName}*`,
    `Alamat : ${settings.address}`,
    `Telp : ${settings.phone}`,
    `No. SIA: ${settings.siaNumber}`,
    `Apoteker Penanggung Jawab: ${settings.pharmacistName}`,
    `No. SIPA: ${settings.sipaNumber}`,
    `================================`,
    `No. PO : *${poNumber}*`,
    `Tanggal : ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    `Kepada Yth : *${supplierName.trim() || 'Sales / PBF Rekanan'}*`,
    `================================`,
    `Mohon dikirimkan pesanan kebutuhan apotik berikut:`,
    ``,
    ...poItems.map(
      (it, idx) =>
        `${idx + 1}. *${it.name}*\n Jumlah Order: *${it.orderQty} ${it.unit}* (Est. @${formatIDR(it.buyPrice)} = ${formatIDR((Number(it.buyPrice) || 0) * (Number(it.orderQty) || 0))})`
    ),
    ``,
    `================================`,
    `Total Item : ${poItems.length} SKU`,
    `*Estimasi Total Belanja : ${formatIDR(totalModal)}*`,
    `================================`,
    `Mohon konfirmasi ketersediaan stok & jadwal pengiriman. Terima kasih.`,
    `Hormat kami,`,
    `*${settings.pharmacistName}*`
  ];
  return lines.join('\n');
};

const getDaysUntilExpiry = (dateStr) => {
  if (!dateStr) return 999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const parts = String(dateStr).split('-');
  const exp =
    parts.length === 3
      ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
      : new Date(dateStr);

  if (isNaN(exp.getTime())) return 999;
  exp.setHours(0, 0, 0, 0);
  return Math.ceil((exp - today) / (1000 * 60 * 60 * 24));
};

// =========================================================================
// FEFO (First Expired, First Out) HELPERS
// =========================================================================
const FEFO_THRESHOLD_DAYS = 60;
const FEFO_DISCOUNT_OPTIONS = [15, 25];

const isFefoItem = (item) => {
  if (!item || !item.expiryDate || (Number(item.stock) || 0) <= 0) return false;
  const days = getDaysUntilExpiry(item.expiryDate);
  return days >= 0 && days < FEFO_THRESHOLD_DAYS;
};

const isExpiredItem = (item) =>
  Boolean(item && item.expiryDate) && getDaysUntilExpiry(item.expiryDate) < 0;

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
      reason:
        stock <= 0
          ? 'Segera Restock (0 unit)'
          : days < 0
          ? 'Tarik dari Etalase (Kedaluwarsa)'
          : `Tarik/Promo Cepat (Sisa ${days} hari)`
    };
  }
  if (stock <= minStock || days <= 90) {
    return {
      level: 'yellow',
      label: stock <= minStock ? `Stok Menipis (${stock})` : `Exp H-${days}`,
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
      dotClass: 'bg-amber-500',
      reason:
        stock <= minStock
          ? `Stok di bawah batas (${stock} ${item.unit})`
          : `Mendekati Expired (${days} hari)`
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

// Kompresi khusus QRIS: latar putih & resolusi tetap tajam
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

// =========================================================================
// PECAHAN RUPIAH & SHIFT KASIR (Z-REPORT) HELPERS
// =========================================================================
const RUPIAH_NOTES = [
  { value: 2000, style: 'from-slate-200 to-slate-300 text-slate-800 border-slate-400' },
  { value: 5000, style: 'from-amber-100 to-orange-200 text-amber-900 border-amber-500' },
  { value: 10000, style: 'from-violet-100 to-purple-200 text-purple-900 border-purple-400' },
  { value: 20000, style: 'from-lime-100 to-green-200 text-green-900 border-green-500' },
  { value: 50000, style: 'from-sky-100 to-blue-200 text-blue-900 border-blue-400' },
  { value: 100000, style: 'from-rose-100 to-red-200 text-red-900 border-red-400' }
];

const normalizeShifts = (val) =>
  normalizeArray(val).sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)));

const toShiftMap = (list) =>
  list.reduce((acc, sh) => {
    acc[sh.id] = sh;
    return acc;
  }, {});

const mergeShiftLists = (base, incoming) => {
  const map = toShiftMap(base);
  incoming.forEach((sh) => {
    if (!map[sh.id] || (sh.updatedAt || 0) > (map[sh.id].updatedAt || 0)) map[sh.id] = sh;
  });
  return normalizeShifts(map);
};

const computeShiftSummary = (shift, transactions, endIso) => {
  const start = new Date(shift.openedAt).getTime();
  const end = new Date(endIso).getTime();
  const inWindow = (iso) => {
    const t = new Date(iso).getTime();
    return t >= start && t <= end;
  };
  const belongs = (trx) => (trx.shiftId ? trx.shiftId === shift.id : inWindow(trx.date));
  const sum = { cash: 0, qris: 0, transfer: 0, count: 0, voidCount: 0, refunds: 0 };

  transactions.forEach((trx) => {
    const method = trx.paymentMethod || 'Tunai';
    const total = Number(trx.total) || 0;
    const mine = belongs(trx);
    if (trx.voided) {
      if (mine) sum.voidCount += 1;
      else if (method === 'Tunai' && trx.voidedAt && inWindow(trx.voidedAt)) sum.refunds += total;
      return;
    }
    if (!mine) return;
    sum.count += 1;
    if (method === 'QRIS') sum.qris += total;
    else if (method === 'Transfer/Debit') sum.transfer += total;
    else sum.cash += total;
  });

  sum.totalSales = sum.cash + sum.qris + sum.transfer;
  sum.expectedCash = (Number(shift.openingCash) || 0) + sum.cash - sum.refunds;
  return sum;
};

const getCashDiffStatus = (diff) => {
  if (diff === 0) return { label: 'Klop', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
  if (diff > 0) return { label: 'Selisih Lebih', className: 'bg-sky-100 text-sky-800 border-sky-200' };
  return { label: 'Selisih Kurang', className: 'bg-rose-100 text-rose-800 border-rose-200' };
};

const formatDateTime = (iso) =>
  new Date(iso).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

const getShiftReportRows = (shift) => {
  const sm = shift.summary || {};
  return [
    ['Penjualan Tunai', formatIDR(sm.cash)],
    ['Penjualan QRIS', formatIDR(sm.qris)],
    ['Transfer/Debit', formatIDR(sm.transfer)],
    ['Total Penjualan', formatIDR(sm.totalSales)],
    ['Jumlah Struk', String(sm.count || 0)],
    ['Struk di-VOID', String(sm.voidCount || 0)],
    ['Modal Awal Laci', formatIDR(shift.openingCash)],
    ['Refund VOID shift lalu', (sm.refunds > 0 ? '-' : '') + formatIDR(sm.refunds)],
    ['Kas Seharusnya', formatIDR(sm.expectedCash)],
    ['Uang Fisik Dihitung', formatIDR(shift.countedCash)]
  ];
};

const buildShiftReportText = (shift, settings) => {
  const diff = Number(shift.difference) || 0;
  return [
    `*LAPORAN TUTUP SHIFT (Z-REPORT)*`,
    `*${settings.pharmacyName}*`,
    `No. Shift : ${shift.id}`,
    `Kasir : ${shift.cashierName}`,
    `Buka : ${formatDateTime(shift.openedAt)}`,
    `Tutup : ${formatDateTime(shift.closedAt)}`,
    `--------------------------------`,
    ...getShiftReportRows(shift).map(([k, v]) => `${k} : ${v}`),
    `--------------------------------`,
    `*STATUS KAS : ${getCashDiffStatus(diff).label.toUpperCase()}${diff !== 0 ? ' ' + formatIDR(Math.abs(diff)) : ''}*`,
    shift.note ? `Catatan : ${shift.note}` : null
  ]
    .filter(Boolean)
    .join('\n');
};

const addDaysStr = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
