// =========================================================================
// 5. MAIN APPLICATION (WITH FIREBASE REALTIME DATABASE SYNC)
// =========================================================================
function App() {
  // Persistent State via LocalStorage (Instant Cache + Offline Fallback)
  const [settings, setSettings] = useState(() => {
    try {
      const saved = safeStorageGet('medikacore_settings');
      return saved ? { ...DEFAULT_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [inventory, setInventory] = useState(() => {
    try {
      const saved = safeStorageGet('medikacore_inventory');
      return saved ? JSON.parse(saved) : INITIAL_INVENTORY;
    } catch {
      return INITIAL_INVENTORY;
    }
  });

  const [transactions, setTransactions] = useState(() => {
    try {
      const saved = safeStorageGet('medikacore_transactions');
      return saved ? normalizeTransactions(JSON.parse(saved)) : INITIAL_TRANSACTIONS;
    } catch {
      return INITIAL_TRANSACTIONS;
    }
  });

  const [prescriptions, setPrescriptions] = useState(() => {
    try {
      const saved = safeStorageGet('medikacore_prescriptions');
      return saved ? JSON.parse(saved) : INITIAL_PRESCRIPTIONS;
    } catch {
      return INITIAL_PRESCRIPTIONS;
    }
  });

  const [heldCarts, setHeldCarts] = useState(() => {
    try {
      const saved = safeStorageGet('medikacore_held_carts');
      return saved ? normalizeHeldCarts(JSON.parse(saved)) : [];
    } catch {
      return [];
    }
  });

  // Shift Kasir (localStorage + medikacore_v1/shifts)
  const [shifts, setShifts] = useState(() => {
    try {
      return normalizeShifts(JSON.parse(safeStorageGet('medikacore_shifts')));
    } catch {
      return [];
    }
  });
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [openShiftForm, setOpenShiftForm] = useState({ cashierName: '', openingCash: '' });
  const [closeShiftForm, setCloseShiftForm] = useState({ countedCash: '', note: '' });
  const [zReportId, setZReportId] = useState(null);
  const [ownerWaPhone, setOwnerWaPhone] = useState('');
  const [isQrisModalOpen, setIsQrisModalOpen] = useState(false);
  const [noteCounts, setNoteCounts] = useState({});

  // Real-Time Cloud Sync Status ('connecting' | 'connected' | 'offline' | 'error')
  const [syncStatus, setSyncStatus] = useState('connecting');
  const [lastSyncTime, setLastSyncTime] = useState('');

  // Refs to prevent circular write loops, double-void race conditions & keep latest snapshot
  const voidedIdsRef = useRef(
    new Set(
      (transactions || [])
        .filter((t) => t && (t.voided || t.stockRestored))
        .map((t) => t.id)
    )
  );
  const isRemoteUpdateRef = useRef({
    settings: false,
    inventory: false,
    transactions: false,
    prescriptions: false,
    heldCarts: false
  });
  const latestDataRef = useRef({ settings, inventory, transactions, prescriptions, heldCarts, shifts });
  useEffect(() => {
    latestDataRef.current = { settings, inventory, transactions, prescriptions, heldCarts, shifts };
  }, [settings, inventory, transactions, prescriptions, heldCarts, shifts]);

  useEffect(() => {
    safeStorageSet('medikacore_shifts', JSON.stringify(shifts));
  }, [shifts]);

  // Security Lock State
  const [isLocked, setIsLocked] = useState(() => settings.pinEnabled);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  // Navigation & UI State
  const [activeTab, setActiveTab] = useState('dashboard');
  const [toast, setToast] = useState(null);

  // =========================================================================
  // FIREBASE REALTIME DATABASE LISTENERS (LIVE ACROSS ALL DEVICES)
  // =========================================================================
  useEffect(() => {
    const db = getFirebaseDb(settings.firebaseUrl || DEFAULT_FIREBASE_URL);
    if (!db) {
      setSyncStatus('offline');
      return;
    }

    const connectedRef = db.ref('.info/connected');
    const rootRef = db.ref('medikacore_v1');

    const handleConnected = (snap) => {
      if (snap.val() === true) {
        setSyncStatus('connected');
      } else {
        setSyncStatus('offline');
      }
    };

    const handleRootValue = (snapshot) => {
      const val = snapshot.val();
      if (!val) {
        rootRef.set({
          settings: latestDataRef.current.settings,
          inventory: latestDataRef.current.inventory,
          transactions: latestDataRef.current.transactions,
          prescriptions: latestDataRef.current.prescriptions,
          heldCarts: latestDataRef.current.heldCarts,
          shifts: toShiftMap(latestDataRef.current.shifts),
          updatedAt: Date.now()
        }).catch((err) => {
          console.warn('Seed RTDB error:', err);
          setSyncStatus('error');
        });
        return;
      }

      if (val.settings) {
        isRemoteUpdateRef.current.settings = true;
        setSettings((prev) => ({
          ...DEFAULT_SETTINGS,
          ...val.settings,
          firebaseUrl: val.settings.firebaseUrl || prev.firebaseUrl || DEFAULT_FIREBASE_URL
        }));
      }

      if (val.inventory !== undefined) {
        isRemoteUpdateRef.current.inventory = true;
        setInventory(normalizeArray(val.inventory));
      }

      if (val.transactions !== undefined) {
        isRemoteUpdateRef.current.transactions = true;
        const normalizedRemote = normalizeTransactions(val.transactions).map((trx) => {
          if (trx.voided || trx.stockRestored) {
            voidedIdsRef.current.add(trx.id);
            return { ...trx, voided: true, stockRestored: true };
          }
          if (voidedIdsRef.current.has(trx.id)) {
            return { ...trx, voided: true, stockRestored: true };
          }
          return trx;
        });
        setTransactions(normalizedRemote);
      }

      if (val.prescriptions !== undefined) {
        isRemoteUpdateRef.current.prescriptions = true;
        setPrescriptions(normalizeArray(val.prescriptions));
      }

      if (val.heldCarts !== undefined) {
        isRemoteUpdateRef.current.heldCarts = true;
        setHeldCarts(normalizeHeldCarts(val.heldCarts));
      }

      setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

      const remoteShifts = toShiftMap(normalizeShifts(val.shifts));
      const localShifts = latestDataRef.current.shifts;
      const merged = mergeShiftLists(Object.values(remoteShifts), localShifts);
      latestDataRef.current = { ...latestDataRef.current, shifts: merged };
      setShifts(merged);
      const pending = localShifts.filter(
        (sh) => !remoteShifts[sh.id] || (sh.updatedAt || 0) > (remoteShifts[sh.id].updatedAt || 0)
      );
      if (pending.length) {
        db.ref('medikacore_v1/shifts').update(toShiftMap(pending)).catch(() => setSyncStatus('error'));
      }
    };

    const handleError = (err) => {
      console.warn('Firebase listener error:', err);
      setSyncStatus('error');
    };

    connectedRef.on('value', handleConnected);
    rootRef.on('value', handleRootValue, handleError);

    return () => {
      connectedRef.off('value', handleConnected);
      rootRef.off('value', handleRootValue);
    };
  }, [settings.firebaseUrl]);

  // Sync Settings -> LocalStorage & Firebase RTDB
  useEffect(() => {
    safeStorageSet('medikacore_settings', JSON.stringify(settings));
    if (isRemoteUpdateRef.current.settings) {
      isRemoteUpdateRef.current.settings = false;
      return;
    }
    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref('medikacore_v1/settings').set(settings).then(() => {
        setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }).catch(() => setSyncStatus('error'));
    }
  }, [settings]);

  // Sync Inventory -> LocalStorage & Firebase RTDB
  useEffect(() => {
    safeStorageSet('medikacore_inventory', JSON.stringify(inventory));
    if (isRemoteUpdateRef.current.inventory) {
      isRemoteUpdateRef.current.inventory = false;
      return;
    }
    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref('medikacore_v1/inventory').set(inventory).then(() => {
        setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }).catch(() => setSyncStatus('error'));
    }
  }, [inventory]);

  // Sync Transactions -> LocalStorage & Firebase RTDB
  useEffect(() => {
    safeStorageSet('medikacore_transactions', JSON.stringify(transactions));
    if (isRemoteUpdateRef.current.transactions) {
      isRemoteUpdateRef.current.transactions = false;
      return;
    }
    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref('medikacore_v1/transactions').set(transactions).then(() => {
        setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }).catch(() => setSyncStatus('error'));
    }
  }, [transactions]);

  // Sync Prescriptions -> LocalStorage & Firebase RTDB
  useEffect(() => {
    safeStorageSet('medikacore_prescriptions', JSON.stringify(prescriptions));
    if (isRemoteUpdateRef.current.prescriptions) {
      isRemoteUpdateRef.current.prescriptions = false;
      return;
    }
    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref('medikacore_v1/prescriptions').set(prescriptions).then(() => {
        setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }).catch(() => setSyncStatus('error'));
    }
  }, [prescriptions]);

  // Sync Held Carts -> LocalStorage & Firebase RTDB
  useEffect(() => {
    safeStorageSet('medikacore_held_carts', JSON.stringify(heldCarts));
    if (isRemoteUpdateRef.current.heldCarts) {
      isRemoteUpdateRef.current.heldCarts = false;
      return;
    }
    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref('medikacore_v1/heldCarts').set(heldCarts).then(() => {
        setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }).catch(() => setSyncStatus('error'));
    }
  }, [heldCarts]);

  // Initialize Lenis Smooth Scroll
  useEffect(() => {
    let lenisInstance = null;
    let rafId = null;
    try {
      if (window.Lenis) {
        lenisInstance = new window.Lenis({
          duration: 1.1,
          easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
          smoothWheel: true
        });
        const raf = (time) => {
          lenisInstance.raf(time);
          rafId = requestAnimationFrame(raf);
        };
        rafId = requestAnimationFrame(raf);
      }
    } catch (err) {
      console.warn('Lenis init skipped:', err);
    }
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (lenisInstance) lenisInstance.destroy();
    };
  }, []);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3600);
  };

  // =========================================================================
  // SMART EXPIRY & STOCK ALERT CALCULATIONS
  // =========================================================================
  const alertsData = useMemo(() => {
    const redItems = [];
    const yellowItems = [];
    inventory.forEach((item) => {
      const status = getItemHealthStatus(item);
      if (status.level === 'red') redItems.push({ ...item, status });
      else if (status.level === 'yellow') yellowItems.push({ ...item, status });
    });
    return { redItems, yellowItems, totalAlerts: redItems.length + yellowItems.length };
  }, [inventory]);

  // =========================================================================
  // FINANCIAL ANALYTICS CALCULATIONS (EXCLUDES VOIDED TRANSACTIONS)
  // =========================================================================
  const analytics = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);

    let todayRev = 0, todayProfit = 0;
    let weekRev = 0, weekProfit = 0;
    let monthRev = 0, monthProfit = 0;
    const productSales = {};

    transactions.forEach((trx) => {
      if (trx.voided) return;
      const d = new Date(trx.date);
      const rev = Number(trx.total) || 0;
      const prof = Number(trx.profit) || 0;

      if (d >= startOfToday) {
        todayRev += rev;
        todayProfit += prof;
      }
      if (d >= sevenDaysAgo) {
        weekRev += rev;
        weekProfit += prof;
      }
      if (d >= thirtyDaysAgo) {
        monthRev += rev;
        monthProfit += prof;
      }

      (trx.items || []).forEach((it) => {
        if (!productSales[it.name]) {
          productSales[it.name] = { name: it.name, qty: 0, revenue: 0, profit: 0 };
        }
        productSales[it.name].qty += Number(it.qty) || 0;
        const fefoCut = Number(it.fefoDiscountAmount) || 0;
        productSales[it.name].revenue += (Number(it.sellPrice) || 0) * (Number(it.qty) || 0) - fefoCut;
        productSales[it.name].profit += ((Number(it.sellPrice) || 0) - (Number(it.buyPrice) || 0)) * (Number(it.qty) || 0) - fefoCut;
      });
    });

    const topProducts = Object.values(productSales).sort((a, b) => b.qty - a.qty).slice(0, 5);

    const dailyChart = [];
    for (let i = 6; i >= 0; i--) {
      const dayObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const nextDayObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1);
      const label = dayObj.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric' });
      let rev = 0, prof = 0;
      transactions.forEach((t) => {
        if (t.voided) return;
        const td = new Date(t.date);
        if (td >= dayObj && td < nextDayObj) {
          rev += Number(t.total) || 0;
          prof += Number(t.profit) || 0;
        }
      });
      dailyChart.push({ label, rev, prof });
    }

    const totalAssetValue = inventory.reduce((acc, item) => acc + (Number(item.buyPrice) || 0) * (Number(item.stock) || 0), 0);

    return {
      todayRev, todayProfit,
      weekRev, weekProfit,
      monthRev, monthProfit,
      topProducts,
      dailyChart,
      totalAssetValue
    };
  }, [transactions, inventory]);

  // =========================================================================
  // FEATURE 1: RIWAYAT TRANSAKSI & AUDIT KASIR (DASHBOARD)
  // =========================================================================
  const [trxPeriodFilter, setTrxPeriodFilter] = useState('all');
  const [trxSearch, setTrxSearch] = useState('');

  const filteredTransactions = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);
    const q = trxSearch.toLowerCase().trim();

    return transactions.filter((trx) => {
      const d = new Date(trx.date);
      if (trxPeriodFilter === 'today' && d < startOfToday) return false;
      if (trxPeriodFilter === '7days' && d < sevenDaysAgo) return false;

      if (!q) return true;
      const method = (trx.paymentMethod || 'Tunai').toLowerCase();
      const matchId = (trx.id || '').toLowerCase().includes(q);
      const matchMethod = method.includes(q);
      const matchPhone = (trx.customerPhone || '').toLowerCase().includes(q);
      const matchDrug = (trx.items || []).some((it) => (it.name || '').toLowerCase().includes(q));
      return matchId || matchMethod || matchPhone || matchDrug;
    });
  }, [transactions, trxPeriodFilter, trxSearch]);

  const handleVoidTransaction = (trx) => {
    if (!trx || trx.voided || trx.stockRestored || voidedIdsRef.current.has(trx.id)) {
      showToast(`Transaksi ${trx?.id || ''} sudah pernah dibatalkan dan stoknya sudah dikembalikan.`, 'warning');
      return;
    }

    const confirmed = window.confirm(
      `Batalkan transaksi ${trx.id} senilai ${formatIDR(trx.total)}?\n\n• Stok seluruh obat pada struk ini akan dikembalikan ke Gudang Obat (hanya 1 kali).\n• Omzet dan laba bersih akan otomatis disesuaikan.`
    );
    if (!confirmed) return;

    if (voidedIdsRef.current.has(trx.id)) return;
    voidedIdsRef.current.add(trx.id);

    const nowIso = new Date().toISOString();
    const currentTransactions = latestDataRef.current.transactions || transactions;
    const targetTrx = currentTransactions.find((t) => t.id === trx.id) || trx;
    if (targetTrx.voided || targetTrx.stockRestored) return;

    const qtyToRestoreById = {};
    (targetTrx.items || []).forEach((it) => {
      if (!it || !it.id) return;
      const q = Math.max(0, Number(it.qty) || 0);
      qtyToRestoreById[it.id] = (qtyToRestoreById[it.id] || 0) + q;
    });

    const nextTransactions = currentTransactions.map((t) =>
      t.id === trx.id
        ? { ...t, voided: true, stockRestored: true, voidedAt: nowIso }
        : t
    );

    const currentInventory = latestDataRef.current.inventory || inventory;
    const nextInventory = currentInventory.map((invItem) => {
      const restoreQty = qtyToRestoreById[invItem.id] || 0;
      if (restoreQty <= 0) return invItem;
      return {
        ...invItem,
        stock: (Number(invItem.stock) || 0) + restoreQty
      };
    });

    isRemoteUpdateRef.current.transactions = true;
    isRemoteUpdateRef.current.inventory = true;
    latestDataRef.current = {
      ...latestDataRef.current,
      transactions: nextTransactions,
      inventory: nextInventory
    };
    setTransactions(nextTransactions);
    setInventory(nextInventory);

    if (completedReceipt && completedReceipt.id === trx.id) {
      setCompletedReceipt({ ...completedReceipt, voided: true, stockRestored: true, voidedAt: nowIso });
    }

    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref('medikacore_v1').update({
        transactions: nextTransactions,
        inventory: nextInventory,
        updatedAt: Date.now()
      }).then(() => {
        setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }).catch(() => setSyncStatus('error'));
    }

    showToast(`Transaksi ${trx.id} dibatalkan! Stok obat dikembalikan 1x ke gudang.`, 'warning');
  };

  const handleDeleteVoidedTransaction = (trx) => {
    if (!trx || !trx.voided) return;
    const confirmed = window.confirm(
      `Hapus riwayat struk ${trx.id} yang sudah dibatalkan dari daftar tampilan?\n\nCatatan: Stok obat sudah dikembalikan saat pembatalan sebelumnya dan tidak akan berubah lagi.`
    );
    if (!confirmed) return;

    const nextTransactions = (latestDataRef.current.transactions || transactions).filter((t) => t.id !== trx.id);
    setTransactions(nextTransactions);
    if (completedReceipt && completedReceipt.id === trx.id) {
      setCompletedReceipt(null);
    }
    showToast(`Riwayat struk batal ${trx.id} dihapus dari daftar.`, 'warning');
  };

  // =========================================================================
  // INVENTORY CRUD + RESTOCK CEPAT + GENERATOR KULAKAN (PO)
  // =========================================================================
  const [invSearch, setInvSearch] = useState('');
  const [invCategory, setInvCategory] = useState('Semua');
  const [invAlertFilter, setInvAlertFilter] = useState('all');
  const [isMedModalOpen, setIsMedModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState(null);

  const [restockMed, setRestockMed] = useState(null);
  const [restockForm, setRestockForm] = useState({
    addQty: 10,
    batchNumber: '',
    expiryDate: '',
    buyPrice: 0
  });

  const openRestockModal = (med) => {
    setRestockMed(med);
    setRestockForm({
      addQty: 10,
      batchNumber: med.batchNumber || '',
      expiryDate: med.expiryDate || addDaysStr(365),
      buyPrice: Number(med.buyPrice) || 0
    });
  };

  const handleSaveRestock = (e) => {
    e.preventDefault();
    if (!restockMed) return;
    const added = Math.max(0, Number(restockForm.addQty) || 0);
    if (added <= 0) {
      showToast('Masukkan jumlah stok masuk minimal 1!', 'error');
      return;
    }
    const nextStock = (Number(restockMed.stock) || 0) + added;
    setInventory((prev) =>
      prev.map((item) =>
        item.id === restockMed.id
          ? {
              ...item,
              stock: nextStock,
              batchNumber: restockForm.batchNumber.trim() || item.batchNumber,
              expiryDate: restockForm.expiryDate || item.expiryDate,
              buyPrice: Number(restockForm.buyPrice) >= 0 ? Number(restockForm.buyPrice) : item.buyPrice
            }
          : item
      )
    );
    showToast(`Restock +${added} ${restockMed.unit} untuk "${restockMed.name}" berhasil (Stok: ${nextStock})!`);
    setRestockMed(null);
  };

  // Feature 5: Generator Daftar Kulakan / Order PBF Otomatis
  const [isPoModalOpen, setIsPoModalOpen] = useState(false);
  const [poItems, setPoItems] = useState([]);
  const [poSupplierName, setPoSupplierName] = useState('');
  const [poSupplierPhone, setPoSupplierPhone] = useState('');
  const [poExtraMedId, setPoExtraMedId] = useState('');

  const lowStockCount = useMemo(
    () => inventory.filter((m) => (Number(m.stock) || 0) <= (Number(m.minStock) || 10)).length,
    [inventory]
  );

  const openPoGenerator = () => {
    const autoList = inventory
      .filter((m) => (Number(m.stock) || 0) <= (Number(m.minStock) || 10))
      .map((m) => {
        const cur = Number(m.stock) || 0;
        const min = Number(m.minStock) || 10;
        const suggested = Math.max(min * 2 - cur, min, 5);
        return {
          id: m.id,
          name: m.name,
          unit: m.unit,
          currentStock: cur,
          minStock: min,
          buyPrice: Number(m.buyPrice) || 0,
          orderQty: suggested
        };
      });
    setPoItems(autoList);
    setPoExtraMedId('');
    setIsPoModalOpen(true);
  };

  const updatePoItemQty = (id, nextQty) => {
    const cleanQty = Math.max(1, Number(nextQty) || 1);
    setPoItems((prev) => prev.map((it) => (it.id === id ? { ...it, orderQty: cleanQty } : it)));
  };

  const removePoItem = (id) => {
    setPoItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleAddExtraPoItem = () => {
    if (!poExtraMedId) return;
    const med = inventory.find((m) => m.id === poExtraMedId);
    if (!med) return;
    if (poItems.some((it) => it.id === med.id)) {
      showToast(`"${med.name}" sudah ada di daftar kulakan`, 'warning');
      return;
    }
    setPoItems((prev) => [
      ...prev,
      {
        id: med.id,
        name: med.name,
        unit: med.unit,
        currentStock: Number(med.stock) || 0,
        minStock: Number(med.minStock) || 10,
        buyPrice: Number(med.buyPrice) || 0,
        orderQty: Math.max(Number(med.minStock) || 10, 5)
      }
    ]);
    setPoExtraMedId('');
    showToast(`"${med.name}" ditambahkan ke daftar PO`);
  };

  const poTotalCost = useMemo(
    () => poItems.reduce((sum, it) => sum + (Number(it.buyPrice) || 0) * (Number(it.orderQty) || 0), 0),
    [poItems]
  );

  const handleCopyPoText = async () => {
    if (poItems.length === 0) return;
    const text = buildPurchaseOrderText(poItems, poSupplierName, settings);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast('Surat Pesanan (PO) berhasil disalin ke clipboard!');
    } catch {
      showToast('Gagal menyalin otomatis, silakan salin manual.', 'error');
    }
  };

  const handleSendPoWhatsApp = () => {
    if (poItems.length === 0) return;
    const text = buildPurchaseOrderText(poItems, poSupplierName, settings);
    const url = formatWhatsAppUrl(poSupplierPhone, text);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const emptyMedForm = {
    name: '',
    category: 'Obat Bebas',
    activeIngredient: '',
    dosage: '',
    symptoms: '',
    unit: 'Strip',
    buyPrice: '',
    sellPrice: '',
    stock: '',
    minStock: 10,
    batchNumber: '',
    expiryDate: addDaysStr(365),
    image: ''
  };
  const [medForm, setMedForm] = useState(emptyMedForm);

  const openAddMed = () => {
    setEditingMed(null);
    setMedForm(emptyMedForm);
    setIsMedModalOpen(true);
  };

  const openEditMed = (med) => {
    setEditingMed(med);
    setMedForm({ ...med });
    setIsMedModalOpen(true);
  };

  const handleMedImageUpload = async (file) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setMedForm((prev) => ({ ...prev, image: compressed }));
      showToast('Gambar obat berhasil dikompresi & dimuat');
    } catch {
      showToast('Gagal memproses gambar', 'error');
    }
  };

  const handleSaveMed = (e) => {
    e.preventDefault();
    if (!medForm.name.trim()) return;
    const payload = {
      ...medForm,
      buyPrice: Number(medForm.buyPrice) || 0,
      sellPrice: Number(medForm.sellPrice) || 0,
      stock: Number(medForm.stock) || 0,
      minStock: Number(medForm.minStock) || 10
    };

    if (editingMed) {
      setInventory((prev) => prev.map((item) => (item.id === editingMed.id ? { ...payload, id: editingMed.id } : item)));
      showToast(`Data "${payload.name}" diperbarui & disinkronkan real-time`);
    } else {
      const newId = 'MED-' + Date.now().toString().slice(-6);
      setInventory((prev) => [{ ...payload, id: newId }, ...prev]);
      showToast(`"${payload.name}" ditambahkan & disinkronkan real-time`);
    }
    setIsMedModalOpen(false);
  };

  const handleDeleteMed = (id, name) => {
    if (window.confirm(`Hapus permanen "${name}" dari inventaris apotik?`)) {
      setInventory((prev) => prev.filter((item) => item.id !== id));
      showToast(`"${name}" telah dihapus`, 'warning');
    }
  };

  const filteredInventory = useMemo(() => {
    return inventory.filter((item) => {
      const q = invSearch.toLowerCase();
      const matchText =
        item.name.toLowerCase().includes(q) ||
        (item.activeIngredient || '').toLowerCase().includes(q) ||
        (item.symptoms || '').toLowerCase().includes(q) ||
        (item.batchNumber || '').toLowerCase().includes(q);
      const matchCat = invCategory === 'Semua' || item.category === invCategory;
      const status = getItemHealthStatus(item);
      const matchAlert =
        invAlertFilter === 'all' ||
        (invAlertFilter === 'red' && status.level === 'red') ||
        (invAlertFilter === 'yellow' && status.level === 'yellow');
      return matchText && matchCat && matchAlert;
    });
  }, [inventory, invSearch, invCategory, invAlertFilter]);

  // =========================================================================
  // POINT OF SALE (POS) STATE & HANDLERS
  // =========================================================================
  const [posSearch, setPosSearch] = useState('');
  const [posCategory, setPosCategory] = useState('Semua');
  const [cart, setCart] = useState([]);
  const [discount, setDiscount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('Tunai');
  const [cashReceived, setCashReceived] = useState('');
  const [completedReceipt, setCompletedReceipt] = useState(null);
  const [receiptWaPhone, setReceiptWaPhone] = useState('');

  const [isHoldPromptOpen, setIsHoldPromptOpen] = useState(false);
  const [holdLabelInput, setHoldLabelInput] = useState('');

  useEffect(() => {
    if (completedReceipt) {
      setReceiptWaPhone(completedReceipt.customerPhone || '');
    }
  }, [completedReceipt]);

  const posFilteredProducts = useMemo(() => {
    const matches = inventory.filter((item) => {
      const q = posSearch.toLowerCase();
      const matchText =
        item.name.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.activeIngredient || '').toLowerCase().includes(q) ||
        (item.symptoms || '').toLowerCase().includes(q);
      const matchCat = posCategory === 'Semua' || item.category === posCategory;
      return matchText && matchCat;
    });
    const fefo = matches
      .filter(isFefoItem)
      .sort((a, b) => getDaysUntilExpiry(a.expiryDate) - getDaysUntilExpiry(b.expiryDate));
    return [...fefo, ...matches.filter((item) => !isFefoItem(item))];
  }, [inventory, posSearch, posCategory]);

  const addToCart = (product) => {
    if (product.stock <= 0) {
      showToast(`Stok "${product.name}" habis!`, 'error');
      return;
    }
    if (isExpiredItem(product)) {
      showToast(`Obat "${product.name}" sudah kedaluwarsa (Expired) dan tidak boleh dijual!`, 'error');
      return;
    }
    const isHardDrug = product.category === 'Obat Keras';
    setCart((prev) => {
      const existing = prev.find((c) => c.id === product.id);
      if (existing) {
        if (existing.qty >= product.stock) {
          showToast(`Maksimal stok tersedia (${product.stock} ${product.unit})`, 'warning');
          return prev;
        }
        if (isHardDrug) {
          showToast(`Pengingat Resep: "${product.name}" adalah OBAT KERAS (Wajib Resep Dokter)`, 'warning');
        }
        return prev.map((c) => (c.id === product.id ? { ...c, qty: c.qty + 1 } : c));
      }
      if (isHardDrug) {
        showToast(`PERINGATAN OBAT KERAS: "${product.name}" wajib menggunakan resep dokter!`, 'warning');
      }
      return [...prev, { ...product, qty: 1 }];
    });
  };

  const updateCartQty = (id, delta) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.id !== id) return item;
          const stockObj = inventory.find((inv) => inv.id === id);
          const maxStock = stockObj ? stockObj.stock : item.stock;
          const nextQty = item.qty + delta;
          if (nextQty <= 0) return null;
          if (nextQty > maxStock) {
            showToast(`Stok hanya tersedia ${maxStock}`, 'warning');
            return item;
          }
          return { ...item, qty: nextQty };
        })
        .filter(Boolean)
    );
  };

  const cartHasHardDrug = useMemo(
    () => cart.some((item) => item.category === 'Obat Keras'),
    [cart]
  );

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.sellPrice * item.qty, 0),
    [cart]
  );

  const getActiveFefoPct = (cartItem) => {
    const latest = inventory.find((inv) => inv.id === cartItem.id);
    return isFefoItem(latest) ? Number(cartItem.fefoDiscountPct) || 0 : 0;
  };
  const fefoDiscountTotal = cart.reduce(
    (sum, item) => sum + getFefoDiscountAmount(item.sellPrice, getActiveFefoPct(item), item.qty),
    0
  );
  const manualDiscount = Math.min(Number(discount) || 0, cartSubtotal - fefoDiscountTotal);
  const totalDiscount = fefoDiscountTotal + manualDiscount;
  const cartTotal = Math.max(0, cartSubtotal - totalDiscount);

  const toggleFefoDiscount = (id, pct) => {
    setCart((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, fefoDiscountPct: item.fefoDiscountPct === pct ? 0 : pct } : item
      )
    );
  };

  useEffect(() => {
    if (paymentMethod === 'QRIS' || paymentMethod === 'Transfer/Debit') {
      setCashReceived(cartTotal > 0 ? cartTotal : '');
    }
  }, [cartTotal, paymentMethod]);

  useEffect(() => {
    if (cashReceived === '') setNoteCounts({});
  }, [cashReceived]);

  const setCashDirect = (value) => {
    setCashReceived(value);
    setNoteCounts({});
  };

  const handleSelectPaymentMethod = (method) => {
    if (method === 'Tunai' && paymentMethod !== 'Tunai') setCashDirect('');
    if (method !== 'Tunai') setNoteCounts({});
    setPaymentMethod(method);
    if (method === 'QRIS' || method === 'Transfer/Debit') {
      setCashReceived(cartTotal > 0 ? cartTotal : '');
    }
  };

  const cartChange = (Number(cashReceived) || 0) - cartTotal;

  // Hold & Resume Cart Handlers
  const handleHoldCurrentCart = (e) => {
    if (e) e.preventDefault();
    if (cart.length === 0) return;
    const label = holdLabelInput.trim() || `Antrean #${heldCarts.length + 1}`;
    const heldEntry = {
      id: 'HOLD-' + Date.now().toString().slice(-6),
      label,
      createdAt: new Date().toISOString(),
      items: cart.map((c) => ({ ...c })),
      discount: Number(discount) || 0,
      paymentMethod
    };
    setHeldCarts((prev) => [heldEntry, ...prev]);
    setCart([]);
    setDiscount(0);
    setPaymentMethod('Tunai');
    setCashReceived('');
    setHoldLabelInput('');
    setIsHoldPromptOpen(false);
    showToast(`Keranjang "${label}" ditahan. Siap melayani pembeli berikutnya!`);
  };

  const handleResumeHeldCart = (held) => {
    if (cart.length > 0) {
      const ok = window.confirm(
        `Keranjang aktif masih berisi ${cart.length} item. Ganti dengan antrean "${held.label}"?`
      );
      if (!ok) return;
    }

    const restoredItems = [];
    let adjustedNotice = false;
    (held.items || []).forEach((item) => {
      const latestInv = inventory.find((inv) => inv.id === item.id);
      if (!latestInv || latestInv.stock <= 0 || isExpiredItem(latestInv)) {
        adjustedNotice = true;
        return;
      }
      const validQty = Math.min(item.qty, latestInv.stock);
      if (validQty < item.qty) adjustedNotice = true;
      const heldPct = Number(item.fefoDiscountPct) || 0;
      const keepPct = isFefoItem(latestInv) ? heldPct : 0;
      if (keepPct !== heldPct) adjustedNotice = true;
      restoredItems.push({ ...latestInv, qty: validQty, fefoDiscountPct: keepPct });
    });

    setCart(restoredItems);
    setDiscount(Number(held.discount) || 0);
    const restoredMethod = held.paymentMethod || 'Tunai';
    setPaymentMethod(restoredMethod);
    if (restoredMethod === 'Tunai') {
      setCashReceived('');
    }
    setHeldCarts((prev) => prev.filter((h) => h.id !== held.id));

    if (adjustedNotice) {
      showToast(`Antrean "${held.label}" dipulihkan dengan penyesuaian stok/diskon terbaru.`, 'warning');
    } else {
      showToast(`Antrean "${held.label}" berhasil dilanjutkan!`);
    }
  };

  const handleDeleteHeldCart = (id, label) => {
    if (window.confirm(`Hapus antrean tertahan "${label}"?`)) {
      setHeldCarts((prev) => prev.filter((h) => h.id !== id));
      showToast(`Antrean "${label}" dihapus`, 'warning');
    }
  };

  // =========================================================================
  // MANAJEMEN SHIFT KASIR & TUTUP BUKU (Z-REPORT)
  // =========================================================================
  const activeShift = shifts.find((sh) => sh.status === 'open') || null;
  const liveShiftSummary = activeShift
    ? computeShiftSummary(activeShift, transactions, new Date().toISOString())
    : null;

  const saveShift = (shift) => {
    const next = mergeShiftLists(latestDataRef.current.shifts, [shift]);
    latestDataRef.current = { ...latestDataRef.current, shifts: next };
    setShifts(next);
    const db = getFirebaseDb(settings.firebaseUrl);
    if (db) {
      db.ref(`medikacore_v1/shifts/${shift.id}`).set(shift).catch(() => setSyncStatus('error'));
    }
  };

  const handleOpenShift = (e) => {
    e.preventDefault();
    if (activeShift) return;
    const openingCash = Number(openShiftForm.openingCash);
    if (!openShiftForm.cashierName.trim() || openShiftForm.openingCash === '' || !(openingCash >= 0)) {
      showToast('Isi nama kasir dan modal awal laci (boleh 0).', 'error');
      return;
    }
    saveShift({
      id: 'SHF-' + Date.now().toString().slice(-8),
      status: 'open',
      cashierName: openShiftForm.cashierName.trim(),
      openingCash,
      openedAt: new Date().toISOString(),
      updatedAt: Date.now()
    });
    setOpenShiftForm({ cashierName: '', openingCash: '' });
    setCloseShiftForm({ countedCash: '', note: '' });
    setIsShiftModalOpen(false);
    showToast('Shift kasir dibuka. Selamat bertugas!');
  };

  const openZReport = (id) => {
    setOwnerWaPhone(settings.ownerPhone || '');
    setCompletedReceipt(null);
    setZReportId(id);
  };

  const handleCloseShift = (e) => {
    e.preventDefault();
    if (!activeShift) return;
    const countedCash = Number(closeShiftForm.countedCash);
    if (closeShiftForm.countedCash === '' || !(countedCash >= 0)) {
      showToast('Masukkan jumlah uang fisik di laci.', 'error');
      return;
    }
    const closedAt = new Date().toISOString();
    const summary = computeShiftSummary(activeShift, transactions, closedAt);
    const difference = countedCash - summary.expectedCash;
    const status = getCashDiffStatus(difference);
    if (!window.confirm(`Tutup shift ${activeShift.cashierName}?\nStatus kas: ${status.label} (${formatIDR(Math.abs(difference))})`)) return;
    saveShift({
      ...activeShift,
      status: 'closed',
      closedAt,
      countedCash,
      difference,
      summary,
      note: closeShiftForm.note.trim(),
      updatedAt: Date.now()
    });
    setCloseShiftForm({ countedCash: '', note: '' });
    setIsShiftModalOpen(false);
    openZReport(activeShift.id);
  };

  const zReport = shifts.find((sh) => sh.id === zReportId && sh.status === 'closed') || null;

  const handleSendShiftWhatsApp = () => {
    if (!zReport) return;
    window.open(formatWhatsAppUrl(ownerWaPhone, buildShiftReportText(zReport, settings)), '_blank', 'noopener,noreferrer');
  };

  const addBanknote = (value) => {
    setCashReceived((prev) => (Number(prev) || 0) + value);
    setNoteCounts((prev) => ({ ...prev, [value]: (prev[value] || 0) + 1 }));
  };

  const handleCheckout = () => {
    if (cart.length === 0) return;
    const paid = paymentMethod === 'Tunai' ? (Number(cashReceived) || 0) : cartTotal;
    if (paid < cartTotal) {
      showToast('Nominal pembayaran kurang dari total belanja!', 'error');
      return;
    }

    const totalCost = cart.reduce((sum, item) => sum + item.buyPrice * item.qty, 0);
    const profit = cartTotal - totalCost;
    const trxRecord = {
      id: 'TRX-' + Date.now().toString().slice(-7),
      ...(activeShift ? { shiftId: activeShift.id } : {}),
      date: new Date().toISOString(),
      paymentMethod,
      voided: false,
      customerPhone: '',
      items: cart.map((c) => ({
        id: c.id,
        name: c.name,
        unit: c.unit,
        qty: c.qty,
        buyPrice: c.buyPrice,
        sellPrice: c.sellPrice,
        fefoDiscountPct: getActiveFefoPct(c),
        fefoDiscountAmount: getFefoDiscountAmount(c.sellPrice, getActiveFefoPct(c), c.qty)
      })),
      subtotal: cartSubtotal,
      discount: totalDiscount,
      fefoDiscount: fefoDiscountTotal,
      total: cartTotal,
      totalCost,
      profit,
      cashReceived: paid,
      change: Math.max(0, paid - cartTotal)
    };

    setInventory((prev) =>
      prev.map((invItem) => {
        const sold = cart.find((c) => c.id === invItem.id);
        if (!sold) return invItem;
        return { ...invItem, stock: Math.max(0, invItem.stock - sold.qty) };
      })
    );

    setTransactions((prev) => [trxRecord, ...prev]);
    setCompletedReceipt(trxRecord);
    setCart([]);
    setDiscount(0);
    setPaymentMethod('Tunai');
    setCashReceived('');
    showToast(`Transaksi (${paymentMethod}) selesai! Stok & omzet ter-update real-time.`);
  };

  const handleSendReceiptWhatsApp = () => {
    if (!completedReceipt) return;
    const cleanPhone = receiptWaPhone.trim();
    if (cleanPhone && cleanPhone !== completedReceipt.customerPhone) {
      setTransactions((prev) =>
        prev.map((t) => (t.id === completedReceipt.id ? { ...t, customerPhone: cleanPhone } : t))
      );
      setCompletedReceipt((prev) => (prev ? { ...prev, customerPhone: cleanPhone } : null));
    }
    const message = buildReceiptWhatsAppText(completedReceipt, settings);
    const waUrl = formatWhatsAppUrl(cleanPhone, message);
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const downloadReceiptTxt = (trx) => {
    const method = trx.paymentMethod || 'Tunai';
    const lines = [
      '========================================',
      ` ${settings.pharmacyName}`,
      ` ${settings.address}`,
      ` Telp: ${settings.phone}`,
      ` ${settings.siaNumber}`,
      ` ${settings.sipaNumber}`,
      '========================================',
      `No. Struk : ${trx.id}`,
      `Tanggal : ${new Date(trx.date).toLocaleString('id-ID')}`,
      `Metode : ${method}`,
      trx.voided ? 'Status : DIBATALKAN (Stok Dikembalikan)' : null,
      '----------------------------------------',
      ...trx.items.map(
        (i) =>
          `${i.name}\n ${i.qty} ${i.unit} x ${formatIDR(i.sellPrice)} = ${formatIDR(i.qty * i.sellPrice)}` +
          (i.fefoDiscountAmount > 0 ? `\n Diskon FEFO ${i.fefoDiscountPct}%: -${formatIDR(i.fefoDiscountAmount)}` : '')
      ),
      '----------------------------------------',
      `Subtotal : ${formatIDR(trx.subtotal)}`,
      `Diskon : -${formatIDR(trx.discount)}`,
      `TOTAL : ${formatIDR(trx.total)}`,
      `Bayar (${method}) : ${formatIDR(trx.cashReceived)}`,
      `Kembalian : ${formatIDR(trx.change)}`,
      '========================================',
      settings.receiptFooter,
      '========================================'
    ].filter(Boolean);
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Struk_${trx.id}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // =========================================================================
  // PRESCRIPTIONS (RESEP & PASIEN) STATE & HANDLERS + INFO WA
  // =========================================================================
  const [rxForm, setRxForm] = useState({
    date: getLocalTodayStr(),
    patientName: '',
    patientPhone: '',
    doctorName: '',
    medications: '',
    allergyNotes: '',
    image: ''
  });
  const [rxSearch, setRxSearch] = useState('');

  const handleRxImageUpload = async (file) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 520, 0.75);
      setRxForm((prev) => ({ ...prev, image: compressed }));
      showToast('Foto resep berhasil diunggah & dikompresi');
    } catch {
      showToast('Gagal memproses foto resep', 'error');
    }
  };

  const handleAddPrescription = (e) => {
    e.preventDefault();
    if (!rxForm.patientName.trim() || !rxForm.medications.trim()) return;
    const newRx = {
      ...rxForm,
      id: 'RSP-' + Date.now().toString().slice(-5)
    };
    setPrescriptions((prev) => [newRx, ...prev]);
    setRxForm({
      date: getLocalTodayStr(),
      patientName: '',
      patientPhone: '',
      doctorName: '',
      medications: '',
      allergyNotes: '',
      image: ''
    });
    showToast('Catatan resep disimpan & disinkronkan real-time');
  };

  const handleSendRxWhatsApp = (rx) => {
    const message = buildPrescriptionWhatsAppText(rx, settings);
    const waUrl = formatWhatsAppUrl(rx.patientPhone, message);
    if (!rx.patientPhone || !rx.patientPhone.trim()) {
      showToast('Nomor HP pasien kosong — silakan pilih kontak pasien di WhatsApp.', 'warning');
    }
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const filteredPrescriptions = useMemo(() => {
    const q = rxSearch.toLowerCase();
    return prescriptions.filter(
      (r) =>
        r.patientName.toLowerCase().includes(q) ||
        (r.doctorName || '').toLowerCase().includes(q) ||
        (r.medications || '').toLowerCase().includes(q)
    );
  }, [prescriptions, rxSearch]);

  // =========================================================================
  // BACKUP & RESTORE (JSON & CSV EXPORT / IMPORT)
  // =========================================================================
  const exportFullJSON = () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      app: 'MedikaCore POS Privat Real-Time',
      settings,
      inventory,
      transactions,
      prescriptions,
      heldCarts,
      shifts
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Backup_Apotik_${getLocalTodayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup database (.JSON) berhasil diunduh!');
  };

  const exportInventoryCSV = () => {
    const headers = ['ID,Nama Obat,Kategori,Zat Aktif,Satuan,Harga Modal,Harga Jual,Stok,Min Stok,Batch,Expired Date'];
    const rows = inventory.map((m) =>
      [
        m.id,
        `"${(m.name || '').replace(/"/g, '""')}"`,
        `"${m.category}"`,
        `"${(m.activeIngredient || '').replace(/"/g, '""')}"`,
        m.unit,
        m.buyPrice,
        m.sellPrice,
        m.stock,
        m.minStock,
        m.batchNumber,
        m.expiryDate
      ].join(',')
    );
    const blob = new Blob([headers.concat(rows).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Inventaris_Apotik_${getLocalTodayStr()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Data inventaris (.CSV) berhasil diunduh!');
  };

  const handleImportJSON = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target.result);
        if (parsed.inventory) setInventory(parsed.inventory);
        if (parsed.transactions) setTransactions(normalizeTransactions(parsed.transactions));
        if (parsed.prescriptions) setPrescriptions(parsed.prescriptions);
        if (parsed.heldCarts) setHeldCarts(normalizeHeldCarts(parsed.heldCarts));
        if (parsed.settings) setSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
        normalizeShifts(parsed.shifts).forEach(saveShift);
        showToast('Seluruh database berhasil dipulihkan & disinkronkan!');
      } catch {
        showToast('Format file backup JSON tidak valid!', 'error');
      }
    };
    reader.readAsText(file);
  };

  const handleForceCloudPush = () => {
    const db = getFirebaseDb(settings.firebaseUrl);
    if (!db) {
      showToast('URL Firebase tidak valid!', 'error');
      return;
    }
    db.ref('medikacore_v1').set({
      settings,
      inventory,
      transactions,
      prescriptions,
      heldCarts,
      shifts: toShiftMap(shifts),
      updatedAt: Date.now()
    }).then(() => {
      setSyncStatus('connected');
      setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      showToast('Sinkronisasi paksa ke Firebase berhasil!');
    }).catch(() => {
      setSyncStatus('error');
      showToast('Gagal terhubung ke Firebase. Cek koneksi / Test Mode.', 'error');
    });
  };

  // Keyboard Escape support for Laptop
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (zReportId) return setZReportId(null);
      if (completedReceipt) return setCompletedReceipt(null);
      if (isQrisModalOpen) return setIsQrisModalOpen(false);
      if (isShiftModalOpen) return setIsShiftModalOpen(false);
      if (isPoModalOpen) return setIsPoModalOpen(false);
      if (restockMed) return setRestockMed(null);
      if (isMedModalOpen) return setIsMedModalOpen(false);
      if (isHoldPromptOpen) return setIsHoldPromptOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zReportId, completedReceipt, isQrisModalOpen, isShiftModalOpen, isPoModalOpen, restockMed, isMedModalOpen, isHoldPromptOpen]);

  // =========================================================================
  // OWNER PIN LOCK SCREEN
  // =========================================================================
  const handleUnlock = (e) => {
    e.preventDefault();
    if (pinInput === settings.pinCode) {
      setIsLocked(false);
      setPinInput('');
      setPinError('');
    } else {
      setPinError('PIN salah! Gunakan PIN pemilik Anda (Default: 123456).');
    }
  };

  if (isLocked) {
    return h(
      'div',
      { className: 'min-h-screen bg-slate-900 flex items-center justify-
