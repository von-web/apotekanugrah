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
    `Tanggal   : ${new Date(trx.date).toLocaleString('id-ID')}`,
    `Metode    : *${method}*`,
    trx.voided ? `Status    : *DIBATALKAN (Stok Dikembalikan)*` : null,
    `--------------------------------`,
    `*Rincian Pembelian:*`,
    ...(trx.items || []).map(
      (i, idx) => `${idx + 1}. ${i.name}\n   ${i.qty} ${i.unit} x ${formatIDR(i.sellPrice)} = *${formatIDR(i.qty * i.sellPrice)}*` +
        (i.fefoDiscountAmount > 0 ? `\n   Diskon FEFO ${i.fefoDiscountPct}%: -${formatIDR(i.fefoDiscountAmount)}` : '')
    ),
    `--------------------------------`,
    `Subtotal  : ${formatIDR(trx.subtotal)}`,
    trx.discount > 0 ? `Diskon    : -${formatIDR(trx.discount)}` : null,
    `*TOTAL    : ${formatIDR(trx.total)}*`,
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
    `Tanggal Tebus   : ${rx.date}`,
    `Nama Pasien     : *${rx.patientName}*`,
    `Dokter Resep    : ${rx.doctorName || '-'}`,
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
  const poNumber = 'PO-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + String(poItems.length).padStart(2, '0');
  const totalModal = poItems.reduce((sum, it) => sum + (Number(it.buyPrice) || 0) * (Number(it.orderQty) || 0), 0);
  const lines = [
    `*SURAT PESANAN OBAT (PURCHASE ORDER)*`,
    `*${settings.pharmacyName}*`,
    `Alamat : ${settings.address}`,
    `Telp   : ${settings.phone}`,
    `No. SIA: ${settings.siaNumber}`,
    `Apoteker Penanggung Jawab: ${settings.pharmacistName}`,
    `No. SIPA: ${settings.sipaNumber}`,
    `================================`,
    `No. PO  : *${poNumber}*`,
    `Tanggal : ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    `Kepada Yth : *${supplierName.trim() || 'Sales / PBF Rekanan'}*`,
    `================================`,
    `Mohon dikirimkan pesanan kebutuhan apotik berikut:`,
    ``,
    ...poItems.map(
      (it, idx) =>
        `${idx + 1}. *${it.name}*\n   Jumlah Order: *${it.orderQty} ${it.unit}* (Est. @${formatIDR(it.buyPrice)} = ${formatIDR((Number(it.buyPrice) || 0) * (Number(it.orderQty) || 0))})`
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
  const exp = new Date(dateStr);
  exp.setHours(0, 0, 0, 0);
  return Math.ceil((exp - today) / (1000 * 60 * 60 * 24));
};

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { formatIDR, formatWhatsAppUrl, buildReceiptWhatsAppText, buildPrescriptionWhatsAppText, buildPurchaseOrderText, getDaysUntilExpiry });
