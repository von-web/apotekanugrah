// =========================================================================
// 2. INITIAL DEFAULT DATA (Realistic Indonesian Pharmacy Seed)
// =========================================================================
const DEFAULT_SETTINGS = {
  pharmacyName: 'APOTIK SEHAT MANDIRI',
  tagline: 'Pelayanan Kefarmasian Terpercaya & Lengkap',
  address: 'Jl. Merdeka Kesehatan No. 45, Medan',
  phone: '0812-6000-8899',
  siaNumber: 'SIA: 503/2026/AP-0192',
  sipaNumber: 'SIPA: 19940512/SIPA-12/2026/2041',
  pharmacistName: 'apt. Hendra Pratama, S.Farm.',
  receiptFooter: 'Terima kasih atas kepercayaan Anda. Semoga lekas sembuh. Barang yang sudah dibeli tidak dapat ditukar kecuali kesalahan resep.',
  logo: '',
  pinEnabled: true,
  pinCode: '123456',
  firebaseUrl: DEFAULT_FIREBASE_URL,
  qrisImage: '',
  ownerPhone: ''
};

const INITIAL_INVENTORY = [
  {
    id: 'MED-001',
    name: 'Paracetamol 500 mg',
    category: 'Obat Bebas',
    activeIngredient: 'Paracetamol 500 mg',
    dosage: '3x1 tablet sesudah makan bila demam/nyeri',
    symptoms: 'demam, sakit kepala, nyeri gigi, pusing',
    unit: 'Strip',
    buyPrice: 3500,
    sellPrice: 6000,
    stock: 48,
    minStock: 15,
    batchNumber: 'BTH-2601A',
    expiryDate: addDaysStr(420),
    image: ''
  },
  {
    id: 'MED-002',
    name: 'Amoxicillin Trihydrate 500 mg',
    category: 'Obat Keras',
    activeIngredient: 'Amoxicillin 500 mg',
    dosage: '3x1 kaplet tiap 8 jam (Wajib Resep Dokter, habiskan)',
    symptoms: 'infeksi bakteri, radang tenggorokan',
    unit: 'Strip',
    buyPrice: 7500,
    sellPrice: 12000,
    stock: 8,
    minStock: 12,
    batchNumber: 'BTH-2511C',
    expiryDate: addDaysStr(210),
    image: ''
  },
  {
    id: 'MED-003',
    name: 'Antasida DOEN Kunyah',
    category: 'Obat Bebas',
    activeIngredient: 'Aluminium Hidroksida 200mg, Magnesium Hidroksida 200mg',
    dosage: '3x1-2 tablet dikunyah 1 jam sebelum makan',
    symptoms: 'maag, asam lambung, perih perut, kembung, mual',
    unit: 'Strip',
    buyPrice: 3000,
    sellPrice: 5500,
    stock: 32,
    minStock: 10,
    batchNumber: 'BTH-2602F',
    expiryDate: addDaysStr(65),
    image: ''
  },
  {
    id: 'MED-004',
    name: 'OBH Combi Batuk Berdahak 100ml',
    category: 'Obat Bebas Terbatas',
    activeIngredient: 'Succus Liquiritiae, Ammonium Chloride',
    dosage: '3x3 sendok takar (15 ml) sehari',
    symptoms: 'batuk berdahak, tenggorokan gatal, flu',
    unit: 'Botol',
    buyPrice: 14500,
    sellPrice: 20000,
    stock: 19,
    minStock: 8,
    batchNumber: 'BTH-2509K',
    expiryDate: addDaysStr(22),
    image: ''
  },
  {
    id: 'MED-005',
    name: 'Enervon-C Multivitamin',
    category: 'Herbal/Suplemen',
    activeIngredient: 'Vitamin C 500mg, Vitamin B Kompleks',
    dosage: '1x1 tablet sehari setelah makan pagi',
    symptoms: 'daya tahan tubuh, imun, lemas, sariawan',
    unit: 'Strip',
    buyPrice: 5200,
    sellPrice: 8000,
    stock: 0,
    minStock: 10,
    batchNumber: 'BTH-2604M',
    expiryDate: addDaysStr(360),
    image: ''
  },
  {
    id: 'MED-006',
    name: 'Betadine Antiseptic Solution 30ml',
    category: 'Alat Kesehatan',
    activeIngredient: 'Povidone Iodine 10%',
    dosage: 'Oleskan pada luka luar secukupnya',
    symptoms: 'luka gores, antiseptik, infeksi kulit luar',
    unit: 'Botol',
    buyPrice: 19000,
    sellPrice: 26000,
    stock: 15,
    minStock: 5,
    batchNumber: 'BTH-2603P',
    expiryDate: addDaysStr(540),
    image: ''
  }
];

const INITIAL_TRANSACTIONS = [
  {
    id: 'TRX-2026001',
    date: new Date(Date.now() - 86400000 * 2).toISOString(),
    paymentMethod: 'Tunai',
    voided: false,
    items: [
      { id: 'MED-001', name: 'Paracetamol 500 mg', unit: 'Strip', qty: 3, buyPrice: 3500, sellPrice: 6000 },
      { id: 'MED-005', name: 'Enervon-C Multivitamin', unit: 'Strip', qty: 2, buyPrice: 5200, sellPrice: 8000 }
    ],
    subtotal: 34000,
    discount: 0,
    total: 34000,
    totalCost: 20900,
    profit: 13100,
    cashReceived: 50000,
    change: 16000
  },
  {
    id: 'TRX-2026002',
    date: new Date().toISOString(),
    paymentMethod: 'QRIS',
    voided: false,
    items: [
      { id: 'MED-003', name: 'Antasida DOEN Kunyah', unit: 'Strip', qty: 2, buyPrice: 3000, sellPrice: 5500 },
      { id: 'MED-006', name: 'Betadine Antiseptic Solution 30ml', unit: 'Botol', qty: 1, buyPrice: 19000, sellPrice: 26000 }
    ],
    subtotal: 37000,
    discount: 2000,
    total: 35000,
    totalCost: 25000,
    profit: 10000,
    cashReceived: 35000,
    change: 0
  }
];

const INITIAL_PRESCRIPTIONS = [
  {
    id: 'RSP-001',
    date: new Date().toISOString().split('T')[0],
    patientName: 'Budi Santoso (42 Thn)',
    patientPhone: '0813-7721-9011',
    doctorName: 'dr. Rina Wijaya, Sp.PD',
    medications: 'Amoxicillin 500mg (1 Strip), Paracetamol 500mg (1 Strip)',
    allergyNotes: 'Alergi obat golongan Sulfa. Minum antibiotik sampai habis.',
    image: ''
  }
];

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { DEFAULT_SETTINGS, INITIAL_INVENTORY, INITIAL_TRANSACTIONS, INITIAL_PRESCRIPTIONS });
