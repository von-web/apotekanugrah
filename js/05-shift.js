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

const toShiftMap = (list) => list.reduce((acc, sh) => { acc[sh.id] = sh; return acc; }, {});

// Gabungkan dua daftar shift; versi dengan updatedAt terbaru yang dipakai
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
      // Void tunai atas penjualan shift lain: uangnya keluar dari laci shift ini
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
  new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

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
    `Kasir     : ${shift.cashierName}`,
    `Buka      : ${formatDateTime(shift.openedAt)}`,
    `Tutup     : ${formatDateTime(shift.closedAt)}`,
    `--------------------------------`,
    ...getShiftReportRows(shift).map(([k, v]) => `${k} : ${v}`),
    `--------------------------------`,
    `*STATUS KAS : ${getCashDiffStatus(diff).label.toUpperCase()}${diff !== 0 ? ' ' + formatIDR(Math.abs(diff)) : ''}*`,
    shift.note ? `Catatan : ${shift.note}` : null
  ].filter(Boolean).join('\n');
};

// Helper for generating future dates relative to today
const addDaysStr = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
};

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { RUPIAH_NOTES, normalizeShifts, toShiftMap, mergeShiftLists, computeShiftSummary, getCashDiffStatus, formatDateTime, getShiftReportRows, buildShiftReportText, addDaysStr });
