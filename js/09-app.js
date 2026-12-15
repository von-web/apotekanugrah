// =========================================================================
// 5. MAIN APPLICATION (WITH FIREBASE REALTIME DATABASE SYNC)
// =========================================================================
function App() {
  // Persistent State via LocalStorage (Instant Cache + Offline Fallback)
  const [settings, setSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('medikacore_settings');
      return saved ? { ...DEFAULT_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SETTINGS;
    } catch { return DEFAULT_SETTINGS; }
  });

  const [inventory, setInventory] = useState(() => {
    try {
      const saved = localStorage.getItem('medikacore_inventory');
      return saved ? JSON.parse(saved) : INITIAL_INVENTORY;
    } catch { return INITIAL_INVENTORY; }
  });

  const [transactions, setTransactions] = useState(() => {
    try {
      const saved = localStorage.getItem('medikacore_transactions');
      return saved ? normalizeTransactions(JSON.parse(saved)) : INITIAL_TRANSACTIONS;
    } catch { return INITIAL_TRANSACTIONS; }
  });

  const [prescriptions, setPrescriptions] = useState(() => {
    try {
      const saved = localStorage.getItem('medikacore_prescriptions');
      return saved ? JSON.parse(saved) : INITIAL_PRESCRIPTIONS;
    } catch { return INITIAL_PRESCRIPTIONS; }
  });

  const [heldCarts, setHeldCarts] = useState(() => {
    try {
      const saved = localStorage.getItem('medikacore_held_carts');
      return saved ? normalizeHeldCarts(JSON.parse(saved)) : [];
    } catch { return []; }
  });

  // Shift Kasir (localStorage + medikacore_v1/shifts)
  const [shifts, setShifts] = useState(() => {
    try {
      return normalizeShifts(JSON.parse(localStorage.getItem('medikacore_shifts')));
    } catch { return []; }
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
    try { localStorage.setItem('medikacore_shifts', JSON.stringify(shifts)); } catch (e) {}
  }, [shifts]);

  // Security Lock State
  const [isLocked, setIsLocked] = useState(() => settings.pinEnabled);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  // Navigation & UI State
  const [activeTab, setActiveTab] = useState('dashboard'); // dashboard | inventory | pos | prescriptions | settings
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
        // Database is brand new/empty: seed initial data to Firebase RTDB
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

      // Shift digabung per ID agar data yang dibuat saat offline tidak hilang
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
    try { localStorage.setItem('medikacore_settings', JSON.stringify(settings)); } catch (e) {}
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
    try { localStorage.setItem('medikacore_inventory', JSON.stringify(inventory)); } catch (e) {}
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
    try { localStorage.setItem('medikacore_transactions', JSON.stringify(transactions)); } catch (e) {}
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
    try { localStorage.setItem('medikacore_prescriptions', JSON.stringify(prescriptions)); } catch (e) {}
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
    try { localStorage.setItem('medikacore_held_carts', JSON.stringify(heldCarts)); } catch (e) {}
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
      if (trx.voided) return; // Skip voided transactions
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

    // Last 7 days chart data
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
  const [trxPeriodFilter, setTrxPeriodFilter] = useState('all'); // 'all' | 'today' | '7days'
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

    // Kunci ID transaksi secara sinkron agar tidak mungkin terproses 2x walau diklik berkali-kali
    if (voidedIdsRef.current.has(trx.id)) return;
    voidedIdsRef.current.add(trx.id);

    const nowIso = new Date().toISOString();
    const currentTransactions = latestDataRef.current.transactions || transactions;
    const targetTrx = currentTransactions.find((t) => t.id === trx.id) || trx;
    if (targetTrx.voided || targetTrx.stockRestored) return;

    // Hitung total qty per ID obat pada struk (aman jika ada item yang sama lebih dari 1 baris)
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

    // Perbarui state & lakukan atomic update ke Firebase agar tidak terjadi race condition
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
  const [invAlertFilter, setInvAlertFilter] = useState('all'); // all | red | yellow
  const [isMedModalOpen, setIsMedModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState(null);

  // Feature 4: Restock Cepat State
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
  // POINT OF SALE (POS) STATE & HANDLERS (MULTI-PAYMENT, HOLD CART, WA, OBAT KERAS)
  // =========================================================================
  const [posSearch, setPosSearch] = useState('');
  const [posCategory, setPosCategory] = useState('Semua');
  const [cart, setCart] = useState([]);
  const [discount, setDiscount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('Tunai'); // 'Tunai' | 'QRIS' | 'Transfer/Debit'
  const [cashReceived, setCashReceived] = useState('');
  const [completedReceipt, setCompletedReceipt] = useState(null);
  const [receiptWaPhone, setReceiptWaPhone] = useState('');

  // Hold Cart UI state
  const [isHoldPromptOpen, setIsHoldPromptOpen] = useState(false);
  const [holdLabelInput, setHoldLabelInput] = useState('');

  // Sync receiptWaPhone whenever completedReceipt opens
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
    // Produk FEFO tampil paling atas (yang paling cepat expired lebih dulu)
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
  // Persentase FEFO hanya berlaku jika data gudang TERBARU masih memenuhi syarat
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

  // Klik tombol yang sama sekali lagi = batalkan diskon
  const toggleFefoDiscount = (id, pct) => {
    setCart((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, fefoDiscountPct: item.fefoDiscountPct === pct ? 0 : pct } : item
      )
    );
  };

  // Auto-fill exact amount when QRIS or Transfer/Debit is active
  useEffect(() => {
    if (paymentMethod === 'QRIS' || paymentMethod === 'Transfer/Debit') {
      setCashReceived(cartTotal > 0 ? cartTotal : '');
    }
  }, [cartTotal, paymentMethod]);

  useEffect(() => {
    if (cashReceived === '') setNoteCounts({});
  }, [cashReceived]);

  const handleSelectPaymentMethod = (method) => {
    // Kembali ke Tunai: jangan bawa nominal pas dari QRIS/Transfer
    if (method === 'Tunai' && paymentMethod !== 'Tunai') setCashDirect('');
    if (method !== 'Tunai') setNoteCounts({});
    setPaymentMethod(method);
    if (method === 'QRIS' || method === 'Transfer/Debit') {
      setCashReceived(cartTotal > 0 ? cartTotal : '');
    }
  };

  const cartChange = (Number(cashReceived) || 0) - cartTotal;

  // Feature 3: Hold & Resume Cart Handlers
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

    // Re-validate stock against latest inventory
    const restoredItems = [];
    let adjustedNotice = false;
    (held.items || []).forEach((item) => {
      const latestInv = inventory.find((inv) => inv.id === item.id);
      if (!latestInv || latestInv.stock <= 0) {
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

  // Tulis per-ID (bukan menimpa seluruh daftar) agar aman dipakai lebih dari satu perangkat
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
    setCompletedReceipt(null); // hanya satu area cetak yang aktif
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

  // Kalkulator pecahan uang: akumulatif
  const addBanknote = (value) => {
    setCashReceived((prev) => (Number(prev) || 0) + value);
    setNoteCounts((prev) => ({ ...prev, [value]: (prev[value] || 0) + 1 }));
  };
  const setCashDirect = (value) => {
    setCashReceived(value);
    setNoteCounts({});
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

    // Deduct inventory automatically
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
      `        ${settings.pharmacyName}`,
      `  ${settings.address}`,
      `  Telp: ${settings.phone}`,
      `  ${settings.siaNumber}`,
      `  ${settings.sipaNumber}`,
      '========================================',
      `No. Struk : ${trx.id}`,
      `Tanggal   : ${new Date(trx.date).toLocaleString('id-ID')}`,
      `Metode    : ${method}`,
      trx.voided ? 'Status    : DIBATALKAN (Stok Dikembalikan)' : null,
      '----------------------------------------',
      ...trx.items.map(
        (i) => `${i.name}\n  ${i.qty} ${i.unit} x ${formatIDR(i.sellPrice)} = ${formatIDR(i.qty * i.sellPrice)}` +
          (i.fefoDiscountAmount > 0 ? `\n  Diskon FEFO ${i.fefoDiscountPct}%: -${formatIDR(i.fefoDiscountAmount)}` : '')
      ),
      '----------------------------------------',
      `Subtotal  : ${formatIDR(trx.subtotal)}`,
      `Diskon    : -${formatIDR(trx.discount)}`,
      `TOTAL     : ${formatIDR(trx.total)}`,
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
    date: new Date().toISOString().split('T')[0],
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
    const compressed = await compressImageFile(file, 520, 0.75);
    setRxForm((prev) => ({ ...prev, image: compressed }));
    showToast('Foto resep berhasil diunggah & dikompresi');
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
      date: new Date().toISOString().split('T')[0],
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
    a.download = `Backup_Apotik_${new Date().toISOString().split('T')[0]}.json`;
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
    a.download = `Inventaris_Apotik_${new Date().toISOString().split('T')[0]}.csv`;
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
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          className="bg-white rounded-3xl max-w-md w-full p-8 shadow-2xl border border-slate-100 text-center"
        >
          <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto mb-5 shadow-inner">
            <Icon name="lock" className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">{settings.pharmacyName}</h1>
          <p className="text-sm text-slate-500 mt-1">Akses Privat Pemilik Tunggal • Masukkan PIN Keamanan</p>

          <form onSubmit={handleUnlock} className="mt-6 space-y-4">
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="••••••"
              autoFocus
              className="w-full text-center tracking-[0.5em] text-2xl font-mono font-bold py-3.5 px-4 rounded-2xl border-2 border-slate-200 focus:border-emerald-600 focus:outline-none bg-slate-50"
            />
            {pinError && <p className="text-xs font-semibold text-rose-600">{pinError}</p>}
            <button
              type="submit"
              className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-2xl shadow-lg shadow-emerald-600/25 transition"
            >
              Buka Sistem Apotik
            </button>
          </form>
        </motion.div>
      </div>
    );
  }

  // =========================================================================
  // NAVIGATION ITEMS
  // =========================================================================
  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { id: 'pos', label: 'Kasir POS', icon: 'pos', badge: heldCarts.length },
    { id: 'inventory', label: 'Gudang Obat', icon: 'pill', badge: alertsData.totalAlerts },
    { id: 'prescriptions', label: 'Buku Resep', icon: 'rx' },
    { id: 'settings', label: 'Kontrol Pemilik', icon: 'settings' }
  ];

  const categories = ['Semua', 'Obat Bebas', 'Obat Bebas Terbatas', 'Obat Keras', 'Herbal/Suplemen', 'Alat Kesehatan'];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 pb-20 md:pb-0">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 no-print animate-bounce">
          <div
            className={`px-4 py-3 rounded-2xl shadow-xl text-sm font-semibold text-white flex items-center gap-2.5 max-w-sm ${
              toast.type === 'error'
                ? 'bg-rose-600'
                : toast.type === 'warning'
                ? 'bg-amber-600 border border-amber-300/40'
                : 'bg-slate-900 border border-emerald-500/40'
            }`}
          >
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              toast.type === 'warning' ? 'bg-amber-200' : 'bg-emerald-400'
            }`}></span>
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Brand Identity */}
          <div className="flex items-center gap-3 min-w-0">
            {settings.logo ? (
              <img src={settings.logo} alt="Logo" className="w-10 h-10 rounded-xl object-cover border border-emerald-200 shrink-0" />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center shadow-md shadow-emerald-600/20 shrink-0">
                <Icon name="cross" className="w-6 h-6" />
              </div>
            )}
            <div className="min-w-0">
              <div className="font-extrabold text-slate-900 text-sm sm:text-base leading-tight tracking-tight truncate">
                {settings.pharmacyName}
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                  syncStatus === 'connected'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : syncStatus === 'connecting'
                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    syncStatus === 'connected'
                      ? 'bg-emerald-500 animate-pulse'
                      : syncStatus === 'connecting'
                      ? 'bg-amber-500 animate-ping'
                      : 'bg-rose-500'
                  }`}></span>
                  {syncStatus === 'connected'
                    ? `Live Sync${lastSyncTime ? ` • ${lastSyncTime}` : ''}`
                    : syncStatus === 'connecting'
                    ? 'Menghubungkan...'
                    : 'Offline (Cache Lokal)'}
                </span>
                <span className="text-[11px] text-slate-400 font-semibold hidden lg:inline truncate">
                  {settings.siaNumber}
                </span>
              </div>
            </div>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1.5 bg-slate-100 p-1 rounded-2xl">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition ${
                  activeTab === item.id
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon name={item.icon} className="w-4 h-4" />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className={`px-1.5 py-0.5 text-[10px] font-extrabold rounded-full text-white ${
                    item.id === 'pos' ? 'bg-amber-500' : 'bg-rose-500'
                  }`}>
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Quick Lock Button */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsShiftModalOpen(true)}
              title={activeShift ? `Shift aktif: ${activeShift.cashierName}` : 'Buka shift kasir'}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                activeShift
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${activeShift ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
              <span>{activeShift ? 'Tutup Shift' : 'Buka Shift'}</span>
            </button>
            <button
              onClick={() => setActiveTab('pos')}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
            >
              <Icon name="pos" className="w-4 h-4" />
              <span>Kasir Cepat</span>
            </button>
            <button
              onClick={() => setIsLocked(true)}
              title="Kunci Layar Apotik"
              className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
            >
              <Icon name="lock" className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 no-print">
        {/* ================================================================= */}
        {/* TAB 1: DASHBOARD UTAMA, ANALITIK KEUANGAN & RIWAYAT TRANSAKSI     */}
        {/* ================================================================= */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            {/* Hero Operational Banner */}
            <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
              <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="space-y-2 max-w-2xl">
                  <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-xs font-bold">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                    Real-Time Cloud Aktif • {new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  </span>
                  <RevealHeading
                    as="h1"
                    text={`Kendali Penuh Operasional ${settings.pharmacyName}`}
                    className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white leading-snug"
                    triggerKey={activeTab}
                  />
                  <p className="text-slate-300 text-sm">
                    Apoteker Penanggung Jawab: <strong className="text-white">{settings.pharmacistName}</strong> ({settings.sipaNumber})
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => setActiveTab('pos')}
                    className="px-5 py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold rounded-2xl text-sm shadow-lg shadow-emerald-500/25 flex items-center gap-2 transition"
                  >
                    <Icon name="pos" className="w-5 h-5" />
                    <span>Buka Meja Kasir</span>
                  </button>
                  <button
                    onClick={() => { setActiveTab('inventory'); openAddMed(); }}
                    className="px-5 py-3 bg-white/10 hover:bg-white/20 text-white font-bold rounded-2xl text-sm border border-white/15 flex items-center gap-2 transition"
                  >
                    <Icon name="plus" className="w-5 h-5" />
                    <span>Tambah Obat</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Shift Kasir & Riwayat Z-Report */}
            <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">Shift Kasir & Tutup Buku Harian</h3>
                  <p className="text-xs text-slate-500">
                    {activeShift
                      ? `Aktif: ${activeShift.cashierName} sejak ${formatDateTime(activeShift.openedAt)} • Penjualan ${formatIDR(liveShiftSummary.totalSales)}`
                      : 'Belum ada shift yang dibuka.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsShiftModalOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                >
                  {activeShift ? 'Tutup Shift Kasir' : 'Buka Shift Kasir'}
                </button>
              </div>
              {shifts.filter((sh) => sh.status === 'closed').slice(0, 7).map((sh) => (
                <button
                  key={sh.id}
                  type="button"
                  onClick={() => openZReport(sh.id)}
                  className="w-full flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 hover:bg-emerald-50 border border-slate-100 text-left transition"
                >
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">{sh.cashierName} • {formatDateTime(sh.closedAt)}</div>
                    <div className="text-[11px] font-mono text-slate-500">{sh.id} • {formatIDR(sh.summary && sh.summary.totalSales)}</div>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full border text-[11px] font-extrabold ${getCashDiffStatus(sh.difference).className}`}>
                    {getCashDiffStatus(sh.difference).label}
                    {sh.difference !== 0 && ` ${formatIDR(Math.abs(sh.difference))}`}
                  </span>
                </button>
              ))}
            </div>


            {/* SMART EXPIRY & STOCK ALERT PANEL */}
            {alertsData.totalAlerts > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-white rounded-3xl border-2 border-amber-200 p-5 shadow-sm space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center">
                      <Icon name="alert" className="w-6 h-6" />
                    </div>
                    <div>
                      <h2 className="font-extrabold text-slate-900 text-base">
                        Sistem Peringatan Dini Cerdas ({alertsData.totalAlerts} Item Perlu Tindakan)
                      </h2>
                      <p className="text-xs text-slate-500">
                        Daftar obat yang habis/kritis (Merah) dan stok menipis atau mendekati kedaluwarsa H-90 (Kuning).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 self-start">
                    <button
                      onClick={() => { setActiveTab('inventory'); openPoGenerator(); }}
                      className="text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 px-3.5 py-2 rounded-xl border border-emerald-200"
                    >
                      Buat PO Kulakan →
                    </button>
                    <button
                      onClick={() => { setActiveTab('inventory'); setInvAlertFilter('red'); }}
                      className="text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3.5 py-2 rounded-xl border border-rose-200"
                    >
                      Filter Semua Kritis →
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[...alertsData.redItems, ...alertsData.yellowItems].slice(0, 6).map((item) => (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-2xl border flex items-start justify-between gap-3 ${
                        item.status.level === 'red'
                          ? 'bg-rose-50/70 border-rose-200'
                          : 'bg-amber-50/70 border-amber-200'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full ${item.status.dotClass}`}></span>
                          <span className="font-bold text-sm text-slate-900">{item.name}</span>
                        </div>
                        <p className="text-xs font-semibold text-slate-600 mt-1">{item.status.reason}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Batch: {item.batchNumber || '-'} • Exp: {item.expiryDate}
                        </p>
                      </div>
                      <button
                        onClick={() => { setActiveTab('inventory'); openRestockModal(item); }}
                        className="px-2.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold shrink-0"
                      >
                        + Restock
                      </button>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}

            {/* FINANCIAL STAT CARDS (Animated with Motion + Hover Elevation) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  title: 'Omzet Hari Ini',
                  value: formatIDR(analytics.todayRev),
                  sub: `Laba Bersih: ${formatIDR(analytics.todayProfit)}`,
                  accent: 'emerald'
                },
                {
                  title: 'Omzet 7 Hari (Mingguan)',
                  value: formatIDR(analytics.weekRev),
                  sub: `Laba Bersih: ${formatIDR(analytics.weekProfit)}`,
                  accent: 'teal'
                },
                {
                  title: 'Omzet 30 Hari (Bulanan)',
                  value: formatIDR(analytics.monthRev),
                  sub: `Laba Bersih: ${formatIDR(analytics.monthProfit)}`,
                  accent: 'slate'
                },
                {
                  title: 'Nilai Aset Stok Gudang',
                  value: formatIDR(analytics.totalAssetValue),
                  sub: `${inventory.length} SKU Produk Terdaftar`,
                  accent: 'emerald'
                }
              ].map((stat, idx) => (
                <motion.div
                  key={stat.title}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.07, duration: 0.4 }}
                  className="med-card bg-white rounded-3xl p-5 border border-slate-200/80 shadow-sm flex flex-col justify-between"
                >
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">{stat.title}</div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-2 font-mono">{stat.value}</div>
                  <div className="mt-3 pt-2.5 border-t border-slate-100 text-xs font-bold text-emerald-700">
                    {stat.sub}
                  </div>
                </motion.div>
              ))}
            </div>

            {/* CHARTS & TOP SELLING RANKING */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* 7-Day Revenue & Net Profit Bar Chart */}
              <div className="lg:col-span-2 bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <RevealHeading as="h3" text="Grafik Omzet & Laba Bersih (7 Hari Terakhir)" className="text-lg font-extrabold text-slate-900" triggerKey={activeTab} />
                    <p className="text-xs text-slate-500">Perbandingan otomatis total penjualan sah dan margin laba bersih harian</p>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold">
                    <span className="flex items-center gap-1.5 text-slate-700"><span className="w-3 h-3 rounded bg-slate-800"></span> Omzet</span>
                    <span className="flex items-center gap-1.5 text-emerald-700"><span className="w-3 h-3 rounded bg-emerald-500"></span> Laba</span>
                  </div>
                </div>

                {(() => {
                  const maxVal = Math.max(...analytics.dailyChart.map((d) => d.rev), 50000);
                  return (
                    <div className="grid grid-cols-7 gap-2 sm:gap-4 items-end h-52 pt-4">
                      {analytics.dailyChart.map((day, idx) => {
                        const revHeight = Math.max(6, Math.round((day.rev / maxVal) * 100));
                        const profHeight = Math.max(4, Math.round((day.prof / maxVal) * 100));
                        return (
                          <div key={idx} className="flex flex-col items-center h-full justify-end group">
                            <div className="text-[10px] font-mono font-bold text-slate-500 opacity-0 group-hover:opacity-100 transition mb-1 text-center">
                              {formatIDR(day.rev)}
                            </div>
                            <div className="w-full flex items-end justify-center gap-1 h-36">
                              <div
                                style={{ height: `${revHeight}%` }}
                                className="w-3 sm:w-5 bg-slate-800 rounded-t-lg transition-all duration-500"
                                title={`Omzet: ${formatIDR(day.rev)}`}
                              ></div>
                              <div
                                style={{ height: `${profHeight}%` }}
                                className="w-3 sm:w-5 bg-emerald-500 rounded-t-lg transition-all duration-500"
                                title={`Laba: ${formatIDR(day.prof)}`}
                              ></div>
                            </div>
                            <div className="text-[11px] font-bold text-slate-600 mt-2 text-center">{day.label}</div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* Top Selling Drugs Ranking */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm flex flex-col justify-between">
                <div>
                  <RevealHeading as="h3" text="Peringkat Obat Paling Laris" className="text-lg font-extrabold text-slate-900" triggerKey={activeTab} />
                  <p className="text-xs text-slate-500 mb-4">Berdasarkan jumlah unit terjual di kasir</p>

                  {analytics.topProducts.length === 0 ? (
                    <p className="text-sm text-slate-400 py-8 text-center">Belum ada transaksi penjualan.</p>
                  ) : (
                    <div className="space-y-3">
                      {analytics.topProducts.map((prod, idx) => (
                        <div key={prod.name} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className={`w-7 h-7 rounded-xl flex items-center justify-center text-xs font-extrabold shrink-0 ${
                              idx === 0 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                            }`}>
                              #{idx + 1}
                            </span>
                            <div className="truncate">
                              <div className="font-bold text-sm text-slate-900 truncate">{prod.name}</div>
                              <div className="text-[11px] text-emerald-700 font-semibold">Laba: {formatIDR(prod.profit)}</div>
                            </div>
                          </div>
                          <span className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-xs font-extrabold text-slate-800 shrink-0">
                            {prod.qty} terjual
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => setActiveTab('inventory')}
                  className="mt-4 w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition"
                >
                  Kelola Semua Stok Obat →
                </button>
              </div>
            </div>

            {/* ============================================================= */}
            {/* FEATURE 1: RIWAYAT TRANSAKSI & AUDIT KASIR (DASHBOARD)        */}
            {/* ============================================================= */}
            <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <RevealHeading as="h3" text="Riwayat Transaksi & Audit Kasir" className="text-lg font-extrabold text-slate-900" triggerKey={activeTab} />
                  <p className="text-xs text-slate-500">
                    Cetak ulang struk, kirim ke WhatsApp pembeli, atau <strong>Batalkan</strong> transaksi salah input (stok obat otomatis kembali ke gudang 1x & omzet/laba disesuaikan).
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  {/* Period Filter Pills */}
                  <div className="flex items-center bg-slate-100 p-1 rounded-2xl shrink-0">
                    {[
                      { id: 'all', label: 'Semua' },
                      { id: 'today', label: 'Hari Ini' },
                      { id: '7days', label: '7 Hari' }
                    ].map((p) => (
                      <button
                        key={p.id}
                        onClick={() => setTrxPeriodFilter(p.id)}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                          trxPeriodFilter === p.id
                            ? 'bg-white text-emerald-700 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {/* Quick Search */}
                  <div className="relative min-w-[240px]">
                    <span className="absolute left-3 top-2.5 text-slate-400">
                      <Icon name="search" className="w-4 h-4" />
                    </span>
                    <input
                      type="text"
                      value={trxSearch}
                      onChange={(e) => setTrxSearch(e.target.value)}
                      placeholder="Cari no. struk, obat, metode..."
                      className="w-full pl-9 pr-3.5 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              {filteredTransactions.length === 0 ? (
                <div className="py-12 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-sm text-slate-400">
                  Tidak ada riwayat transaksi yang sesuai filter pencarian.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                        <th className="py-3 px-3">No. Struk & Waktu</th>
                        <th className="py-3 px-3">Rincian Obat</th>
                        <th className="py-3 px-3">Metode Bayar</th>
                        <th className="py-3 px-3 text-right">Total & Laba</th>
                        <th className="py-3 px-3 text-right">Aksi Audit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredTransactions.map((trx) => {
                        const method = trx.paymentMethod || 'Tunai';
                        const isVoided = Boolean(trx.voided);
                        return (
                          <tr
                            key={trx.id}
                            className={`transition ${isVoided ? 'bg-rose-50/50 opacity-75' : 'hover:bg-slate-50/80'}`}
                          >
                            <td className="py-3.5 px-3 align-top whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className={`font-mono font-extrabold ${isVoided ? 'line-through text-rose-700' : 'text-slate-900'}`}>
                                  {trx.id}
                                </span>
                                {isVoided && (
                                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-extrabold">
                                    DIBATALKAN
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {new Date(trx.date).toLocaleString('id-ID', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 align-top max-w-xs">
                              <div className="space-y-0.5">
                                {(trx.items || []).map((it, idx) => (
                                  <div key={idx} className="text-slate-700 truncate">
                                    <span className="font-bold text-slate-900">{it.qty}x</span> {it.name}
                                  </div>
                                ))}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 align-top whitespace-nowrap">
                              <span className={`inline-flex items-center px-2.5 py-1 rounded-xl text-[11px] font-bold border ${
                                method === 'QRIS'
                                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                                  : method === 'Transfer/Debit'
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}>
                                {method}
                              </span>
                            </td>

                            <td className="py-3.5 px-3 align-top text-right whitespace-nowrap">
                              <div className={`font-mono font-extrabold text-sm ${isVoided ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                                {formatIDR(trx.total)}
                              </div>
                              <div className={`text-[11px] font-semibold ${isVoided ? 'text-rose-600' : 'text-emerald-700'}`}>
                                {isVoided ? 'Dibatalkan (Stok Kembali)' : `Laba: +${formatIDR(trx.profit)}`}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 align-top text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => setCompletedReceipt(trx)}
                                  className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] inline-flex items-center gap-1 transition"
                                  title="Lihat, Cetak Ulang, Unduh, atau Kirim WA Struk"
                                >
                                  <Icon name="receipt" className="w-3.5 h-3.5" />
                                  <span>Struk</span>
                                </button>
                                {!isVoided ? (
                                  <button
                                    type="button"
                                    onClick={() => handleVoidTransaction(trx)}
                                    className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] inline-flex items-center gap-1 transition"
                                    title="Batalkan transaksi & kembalikan stok obat ke gudang (hanya 1x)"
                                  >
                                    <Icon name="void" className="w-3.5 h-3.5" />
                                    <span>Batalkan</span>
                                  </button>
                                ) : (
                                  <>
                                    <span
                                      className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-500 border border-slate-200 font-bold text-[11px] inline-flex items-center gap-1 select-none"
                                      title="Transaksi sudah dibatalkan dan stok sudah dikembalikan ke gudang"
                                    >
                                      <Icon name="check" className="w-3.5 h-3.5 text-emerald-600" />
                                      <span>Dibatalkan</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteVoidedTransaction(trx)}
                                      className="p-1.5 rounded-xl bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 border border-slate-200 transition"
                                      title="Hapus baris riwayat batal dari daftar (tidak mengubah stok)"
                                    >
                                      <Icon name="trash" className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: KATALOG & MANAJEMEN INVENTARIS OBAT (FULL CRUD + RESTOCK + PO) */}
        {/* ================================================================= */}
        {activeTab === 'inventory' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <RevealHeading as="h2" text="Katalog & Gudang Inventaris Obat" className="text-2xl font-extrabold text-slate-900" triggerKey={activeTab} />
                <p className="text-sm text-slate-500">Kontrol penuh CRUD produk, restock cepat barang masuk, nomor batch, kedaluwarsa, dan order kulakan PBF.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 self-start">
                <button
                  onClick={openPoGenerator}
                  className="px-4 py-3 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-2xl text-sm shadow-md flex items-center gap-2 transition"
                >
                  <Icon name="clipboard" className="w-5 h-5 text-emerald-400" />
                  <span>Daftar Kulakan (PO)</span>
                  {lowStockCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-xs font-extrabold">
                      {lowStockCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={openAddMed}
                  className="px-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-2xl text-sm shadow-lg shadow-emerald-600/20 flex items-center gap-2 transition"
                >
                  <Icon name="plus" className="w-5 h-5" />
                  <span>Tambah Obat Baru</span>
                </button>
              </div>
            </div>

            {/* Search & Filter Toolbar */}
            <div className="bg-white p-4 rounded-3xl border border-slate-200/80 shadow-sm space-y-3">
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <span className="absolute left-3.5 top-3 text-slate-400">
                    <Icon name="search" className="w-5 h-5" />
                  </span>
                  <input
                    type="text"
                    value={invSearch}
                    onChange={(e) => setInvSearch(e.target.value)}
                    placeholder="Cari nama obat, zat aktif, gejala, atau nomor batch..."
                    className="w-full pl-11 pr-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
                  {[
                    { id: 'all', label: `Semua (${inventory.length})` },
                    { id: 'red', label: `Kritis Merah (${alertsData.redItems.length})` },
                    { id: 'yellow', label: `Peringatan Kuning (${alertsData.yellowItems.length})` }
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setInvAlertFilter(f.id)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition ${
                        invAlertFilter === f.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pt-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setInvCategory(cat)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition ${
                      invCategory === cat
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Drug Catalog Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredInventory.map((item, idx) => {
                const status = getItemHealthStatus(item);
                const margin = item.sellPrice - item.buyPrice;
                return (
                  <motion.div
                    key={item.id}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(idx * 0.04, 0.3) }}
                    className="med-card bg-white rounded-3xl border border-slate-200/90 overflow-hidden flex flex-col justify-between shadow-sm"
                  >
                    <div>
                      {/* Top Photo & Status Badge */}
                      <div className="relative h-40 bg-slate-100 flex items-center justify-center overflow-hidden">
                        {item.image ? (
                          <img src={item.image} alt={item.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="flex flex-col items-center text-slate-400">
                            <Icon name="pill" className="w-10 h-10 text-emerald-600/40" />
                            <span className="text-[11px] font-semibold mt-1">{item.category}</span>
                          </div>
                        )}
                        <span className={`absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-extrabold border flex items-center gap-1.5 shadow-sm ${status.badgeClass}`}>
                          <span className={`w-2 h-2 rounded-full ${status.dotClass}`}></span>
                          {status.label}
                        </span>
                        <span className={`absolute top-3 right-3 px-2.5 py-1 rounded-xl backdrop-blur text-white text-[11px] font-bold ${
                          item.category === 'Obat Keras' ? 'bg-rose-700/90' : 'bg-slate-900/80'
                        }`}>
                          {item.category}
                        </span>
                      </div>

                      {/* Drug Details */}
                      <div className="p-5 space-y-2.5">
                        <div>
                          <h3 className="font-extrabold text-base text-slate-900 leading-snug">{item.name}</h3>
                          <p className="text-xs text-emerald-700 font-semibold mt-0.5">
                            Zat Aktif: {item.activeIngredient || '-'}
                          </p>
                        </div>

                        <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                          <strong className="text-slate-800">Aturan Pakai:</strong> {item.dosage || '-'}
                        </p>

                        <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                          <div className="p-2 rounded-xl bg-slate-50">
                            <span className="text-slate-400 block text-[10px] font-bold uppercase">Harga Modal</span>
                            <span className="font-mono font-bold text-slate-700">{formatIDR(item.buyPrice)}</span>
                          </div>
                          <div className="p-2 rounded-xl bg-emerald-50/70">
                            <span className="text-emerald-700 block text-[10px] font-bold uppercase">Harga Jual</span>
                            <span className="font-mono font-extrabold text-emerald-800">{formatIDR(item.sellPrice)}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                          <span>Stok: <strong className="text-slate-900">{item.stock} {item.unit}</strong></span>
                          <span>Exp: <strong className="text-slate-800">{item.expiryDate}</strong></span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Batch: {item.batchNumber || '-'}</span>
                          <span className="text-emerald-600 font-bold">Margin: +{formatIDR(margin)}/{item.unit}</span>
                        </div>
                      </div>
                    </div>

                    {/* CRUD + Restock Cepat Actions */}
                    <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                      <button
                        onClick={() => openRestockModal(item)}
                        className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-1 shadow-sm transition"
                      >
                        <Icon name="plus" className="w-3.5 h-3.5" />
                        <span>Restock</span>
                      </button>
                      <button
                        onClick={() => openEditMed(item)}
                        className="py-2 px-3 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1 transition"
                      >
                        <Icon name="edit" className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        onClick={() => handleDeleteMed(item.id, item.name)}
                        className="py-2 px-2.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 text-xs font-bold flex items-center justify-center transition"
                        title="Hapus Obat"
                      >
                        <Icon name="trash" className="w-4 h-4" />
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 3: KASIR CEPAT (POINT OF SALE / POS APOTIK)                   */}
        {/* ================================================================= */}
        {activeTab === 'pos' && (
          <div className="space-y-4">
            <div>
              <RevealHeading as="h2" text="Meja Kasir Cepat (Point of Sale Apotik)" className="text-2xl font-extrabold text-slate-900" triggerKey={activeTab} />
              <p className="text-sm text-slate-500">Cari obat berdasarkan nama, kategori, atau keluhan pasien. Mendukung multi-metode bayar, tahan antrean, dan struk WhatsApp.</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Product Picker */}
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white p-4 rounded-3xl border border-slate-200/80 shadow-sm space-y-3">
                  <div className="relative">
                    <span className="absolute left-3.5 top-3 text-slate-400">
                      <Icon name="search" className="w-5 h-5" />
                    </span>
                    <input
                      type="text"
                      value={posSearch}
                      onChange={(e) => setPosSearch(e.target.value)}
                      placeholder="Ketik nama obat atau gejala (cth: demam, maag, batuk, luka)..."
                      className="w-full pl-11 pr-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setPosCategory(cat)}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition ${
                          posCategory === cat
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Product Cards Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {posFilteredProducts.map((prod) => {
                    const outOfStock = prod.stock <= 0;
                    const isHardDrug = prod.category === 'Obat Keras';
                    const isFefo = isFefoItem(prod);
                    const isExpired = isExpiredItem(prod);
                    const daysLeft = getDaysUntilExpiry(prod.expiryDate);
                    return (
                      <motion.div
                        key={prod.id}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => !outOfStock && addToCart(prod)}
                        className={`med-card bg-white rounded-2xl p-3.5 border flex items-center gap-3.5 cursor-pointer select-none ${
                          outOfStock
                            ? 'opacity-55 border-slate-200 cursor-not-allowed'
                            : isHardDrug
                            ? 'border-rose-200/90 hover:border-rose-500'
                            : 'border-slate-200/90 hover:border-emerald-500'
                        }`}
                      >
                        <div className="w-16 h-16 rounded-xl bg-slate-100 shrink-0 overflow-hidden flex items-center justify-center relative">
                          {prod.image ? (
                            <img src={prod.image} alt={prod.name} className="w-full h-full object-cover" />
                          ) : (
                            <Icon name="pill" className="w-7 h-7 text-emerald-600/60" />
                          )}
                          {isHardDrug && (
                            <span
                              title="Obat Keras — Wajib Resep Dokter"
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 border-2 border-white text-white font-extrabold text-[10px] flex items-center justify-center shadow"
                            >
                              K
                            </span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-extrabold text-sm text-slate-900 truncate">{prod.name}</span>
                          </div>
                          {isHardDrug && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 mt-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-extrabold">
                              <span>K • Wajib Resep Dokter</span>
                            </div>
                          )}
                          {isFefo && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 mt-0.5 mr-1 rounded-md bg-orange-50 border border-orange-300 text-orange-800 text-[10px] font-extrabold">
                              <span>Prioritas FEFO</span>
                              <span className="font-mono">• {daysLeft === 0 ? 'Exp hari ini' : `H-${daysLeft}`}</span>
                            </div>
                          )}
                          {isExpired && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 mt-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                              <span>Sudah Expired — Jangan Dijual</span>
                            </div>
                          )}
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">{prod.dosage}</div>
                          <div className="flex items-center justify-between mt-2">
                            <span className="font-mono font-extrabold text-sm text-emerald-700">
                              {formatIDR(prod.sellPrice)}
                            </span>
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-lg ${
                              outOfStock ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-700'
                            }`}>
                              {outOfStock ? 'Habis' : `Stok: ${prod.stock} ${prod.unit}`}
                            </span>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: Cart, Held Queue & Checkout */}
              <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/90 shadow-lg p-5 space-y-4 sticky top-20">
                {!activeShift && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 text-xs text-amber-900">
                    <span className="font-semibold">Shift belum dibuka. Penjualan sekarang tidak masuk Z-Report.</span>
                    <button
                      type="button"
                      onClick={() => setIsShiftModalOpen(true)}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold shrink-0"
                    >
                      Buka Shift
                    </button>
                  </div>
                )}

                {/* FEATURE 3: ANTREAN TERTAHAN (HELD CARTS) */}
                {heldCarts.length > 0 && (
                  <div className="p-3 rounded-2xl bg-amber-50/90 border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                        <Icon name="pause" className="w-4 h-4 text-amber-600" />
                        <span>Antrean Tertahan ({heldCarts.length})</span>
                      </span>
                      <span className="text-[10px] font-semibold text-amber-700">Klik Lanjut untuk pulihkan</span>
                    </div>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                      {heldCarts.map((held) => {
                        const heldTotal = Math.max(
                          0,
                          (held.items || []).reduce((s, it) => s + (Number(it.sellPrice) || 0) * (Number(it.qty) || 0) - getFefoDiscountAmount(it.sellPrice, it.fefoDiscountPct, it.qty), 0) -
                            (Number(held.discount) || 0)
                        );
                        return (
                          <div
                            key={held.id}
                            className="p-2.5 rounded-xl bg-white border border-amber-200/80 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-extrabold text-xs text-slate-900 truncate">{held.label}</div>
                              <div className="text-[11px] text-slate-500">
                                {(held.items || []).length} item • <span className="font-mono font-bold text-slate-700">{formatIDR(heldTotal)}</span> •{' '}
                                {new Date(held.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleResumeHeldCart(held)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 transition"
                              >
                                <Icon name="play" className="w-3.5 h-3.5" />
                                <span>Lanjut</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteHeldCart(held.id, held.label)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                title="Hapus antrean tertahan"
                              >
                                <Icon name="close" className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Cart Header with Tahan (Hold) & Kosongkan */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                    <Icon name="pos" className="w-5 h-5 text-emerald-600" />
                    <span>Rincian Keranjang</span>
                  </h3>
                  {cart.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsHoldPromptOpen((v) => !v)}
                        className="px-2.5 py-1 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-extrabold inline-flex items-center gap-1 transition"
                      >
                        <Icon name="pause" className="w-3.5 h-3.5" />
                        <span>Tahan</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCart([]);
                          setCashDirect('');
                          setIsHoldPromptOpen(false);
                        }}
                        className="text-xs font-bold text-rose-600 hover:underline"
                      >
                        Kosongkan
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Hold Label Prompt */}
                {isHoldPromptOpen && cart.length > 0 && (
                  <form
                    onSubmit={handleHoldCurrentCart}
                    className="p-3 rounded-2xl bg-slate-900 text-white space-y-2"
                  >
                    <label className="text-[11px] font-bold text-amber-300 block">
                      Label Antrean Pembeli (Opsional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        autoFocus
                        value={holdLabelInput}
                        onChange={(e) => setHoldLabelInput(e.target.value)}
                        placeholder={`Cth: Ibu Baju Biru (Default: Antrean #${heldCarts.length + 1})`}
                        className="flex-1 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-amber-400"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs shrink-0"
                      >
                        Simpan
                      </button>
                    </div>
                  </form>
                )}

                {/* Hard Drug Verification Banner */}
                {cartHasHardDrug && (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-900">
                    <Icon name="alert" className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-extrabold">Perhatian Obat Keras:</strong> Keranjang mengandung obat golongan K. Pastikan resep dokter telah diperiksa.
                    </div>
                  </div>
                )}

                {cart.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-sm">
                    Klik kartu obat di sebelah kiri untuk menambahkan ke keranjang transaksi.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                    {cart.map((item) => {
                      const latest = inventory.find((inv) => inv.id === item.id);
                      const isFefo = isFefoItem(latest);
                      const pct = getActiveFefoPct(item);
                      const unitAfter = item.sellPrice - getFefoDiscountAmount(item.sellPrice, pct, 1);
                      return (
                      <div key={item.id} className={`p-3 rounded-2xl border space-y-2 ${isFefo ? 'bg-orange-50/60 border-orange-200' : 'bg-slate-50 border-slate-100'}`}>
                        <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-xs sm:text-sm text-slate-900 truncate">{item.name}</span>
                            {item.category === 'Obat Keras' && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-extrabold shrink-0">
                                Resep
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono text-slate-500">
                            {formatIDR(item.sellPrice)} / {item.unit}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => updateCartQty(item.id, -1)}
                            className="w-7 h-7 rounded-lg bg-white border border-slate-200 font-bold text-slate-700 hover:bg-slate-100"
                          >
                            -
                          </button>
                          <span className="w-6 text-center font-mono font-extrabold text-sm">{item.qty}</span>
                          <button
                            onClick={() => updateCartQty(item.id, 1)}
                            className="w-7 h-7 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                          >
                            +
                          </button>
                        </div>
                        </div>

                        {isFefo && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-800 text-[10px] font-extrabold">
                                Prioritas FEFO
                              </span>
                              {FEFO_DISCOUNT_OPTIONS.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  aria-pressed={pct === opt}
                                  onClick={() => toggleFefoDiscount(item.id, opt)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition ${
                                    pct === opt
                                      ? 'bg-orange-600 text-white border-orange-600 shadow-sm'
                                      : 'bg-white text-orange-700 border-orange-300 hover:bg-orange-100'
                                  }`}
                                >
                                  {pct === opt ? '✓ ' : ''}Diskon FEFO {opt}%
                                </button>
                              ))}
                            </div>
                            {pct > 0 && (
                              <div className="text-[11px] font-mono font-bold text-emerald-700">
                                Hemat {formatIDR(getFefoDiscountAmount(item.sellPrice, pct, item.qty))} • Jadi {formatIDR(unitAfter)} / {item.unit}
                              </div>
                            )}
                            {pct > 0 && unitAfter < item.buyPrice && (
                              <div className="text-[11px] font-bold text-rose-600">
                                Perhatian: harga di bawah modal ({formatIDR(item.buyPrice)})
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}

                {/* Payment Calculator & Multi-Payment Method Selector */}
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500 font-medium">Subtotal</span>
                    <span className="font-mono font-bold text-slate-900">{formatIDR(cartSubtotal)}</span>
                  </div>
                  {fefoDiscountTotal > 0 && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-orange-700 font-bold">Diskon FEFO</span>
                      <span className="font-mono font-bold text-orange-700">-{formatIDR(fefoDiscountTotal)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-sm gap-4">
                    <span className="text-slate-500 font-medium">{fefoDiscountTotal > 0 ? 'Diskon Tambahan (Rp)' : 'Diskon (Rp)'}</span>
                    <input
                      type="number"
                      min="0"
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      className="w-32 text-right font-mono font-bold px-2.5 py-1 rounded-xl border border-slate-200 bg-slate-50 text-sm"
                    />
                  </div>
                  <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-900 text-white">
                    <span className="text-sm font-bold">Total Tagihan</span>
                    <span className="text-xl font-mono font-extrabold text-emerald-400">{formatIDR(cartTotal)}</span>
                  </div>

                  {/* FEATURE 2: MULTI-METODE PEMBAYARAN (TUNAI, QRIS, TRANSFER/DEBIT) */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700">Metode Pembayaran</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {['Tunai', 'QRIS', 'Transfer/Debit'].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => handleSelectPaymentMethod(m)}
                          className={`py-2 px-2 rounded-xl text-xs font-extrabold border transition ${
                            paymentMethod === m
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  {paymentMethod === 'Tunai' ? (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-700">Uang Tunai Diterima (Rp)</label>
                      <input
                        type="number"
                        value={cashReceived}
                        onChange={(e) => setCashDirect(e.target.value)}
                        placeholder="Masukkan nominal bayar..."
                        className="w-full font-mono font-bold text-base px-3.5 py-2.5 rounded-2xl border-2 border-slate-200 focus:border-emerald-600 focus:outline-none"
                      />
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] font-bold text-slate-500">Ketuk pecahan untuk menambah</span>
                        <button
                          type="button"
                          onClick={() => setCashDirect('')}
                          className="text-[11px] font-bold text-rose-600 hover:underline"
                        >
                          Reset Uang
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {RUPIAH_NOTES.map((note) => (
                          <button
                            key={note.value}
                            type="button"
                            onClick={() => addBanknote(note.value)}
                            aria-label={`Tambah ${formatIDR(note.value)}`}
                            className={`relative p-1 rounded-xl bg-gradient-to-br border shadow-sm active:scale-95 transition ${note.style}`}
                          >
                            <div className="rounded-lg border border-dashed border-current py-1.5 text-center">
                              <div className="text-[9px] font-bold tracking-widest opacity-70">RUPIAH</div>
                              <div className="font-mono font-extrabold text-xs">+{note.value.toLocaleString('id-ID')}</div>
                            </div>
                            {noteCounts[note.value] > 0 && (
                              <span className="absolute -top-1.5 -right-1.5 px-1.5 min-w-[20px] h-5 rounded-full bg-slate-900 text-white text-[10px] font-extrabold flex items-center justify-center">
                                {noteCounts[note.value]}×
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                      <div className="text-[11px] font-bold text-slate-500 pt-1">Atau isi langsung</div>
                      <div className="flex gap-1.5">
                        {[cartTotal, 20000, 50000, 100000].map((nom, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setCashDirect(nom)}
                            className="flex-1 py-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 font-mono text-xs font-bold transition"
                          >
                            {i === 0 ? 'Uang Pas' : formatIDR(nom).replace('Rp', '')}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center justify-between">
                      <span>Nominal <strong>{paymentMethod}</strong> (Pas):</span>
                      <span className="font-mono font-extrabold text-sm">{formatIDR(cartTotal)}</span>
                    </div>
                  )}

                  {paymentMethod === 'QRIS' && (
                    <button
                      type="button"
                      onClick={() => setIsQrisModalOpen(true)}
                      disabled={cart.length === 0 || cartTotal <= 0}
                      className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-extrabold text-sm transition"
                    >
                      Tampilkan QRIS ke Pembeli
                    </button>
                  )}

                  {paymentMethod === 'Tunai' && Number(cashReceived) > 0 && (
                    <div className={`flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-sm font-bold ${
                      cartChange >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
                    }`}>
                      <span>{cartChange >= 0 ? 'Kembalian' : 'Kurang Bayar'}</span>
                      <span className="font-mono text-base">{formatIDR(Math.abs(cartChange))}</span>
                    </div>
                  )}

                  <button
                    onClick={handleCheckout}
                    disabled={cart.length === 0 || (paymentMethod === 'Tunai' && (cartChange < 0 || !cashReceived))}
                    className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-extrabold text-sm shadow-lg shadow-emerald-600/20 transition"
                  >
                    {paymentMethod === 'Tunai'
                      ? 'Selesaikan Transaksi & Cetak Struk'
                      : `Konfirmasi Bayar ${paymentMethod} (1 Klik)`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 4: BUKU CATATAN RESEP & PASIEN TETAP                          */}
        {/* ================================================================= */}
        {activeTab === 'prescriptions' && (
          <div className="space-y-6">
            <div>
              <RevealHeading as="h2" text="Buku Catatan Resep & Pasien Tetap" className="text-2xl font-extrabold text-slate-900" triggerKey={activeTab} />
              <p className="text-sm text-slate-500">Arsip digital resep dokter, riwayat alergi pasien, dokumentasi foto resep fisik, serta kirim edukasi aturan pakai via WhatsApp.</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Form Input Resep */}
              <form onSubmit={handleAddPrescription} className="lg:col-span-5 bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
                <h3 className="font-extrabold text-base text-slate-900">Catat Resep Baru</h3>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700">Tanggal Tebus</label>
                    <input
                      type="date"
                      required
                      value={rxForm.date}
                      onChange={(e) => setRxForm({ ...rxForm, date: e.target.value })}
                      className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">No. WhatsApp Pasien</label>
                    <input
                      type="text"
                      value={rxForm.patientPhone}
                      onChange={(e) => setRxForm({ ...rxForm, patientPhone: e.target.value })}
                      placeholder="0812..."
                      className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Nama Pasien & Usia *</label>
                  <input
                    type="text"
                    required
                    value={rxForm.patientName}
                    onChange={(e) => setRxForm({ ...rxForm, patientName: e.target.value })}
                    placeholder="Cth: Siti Aminah (35 Thn)"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Nama Dokter Penulis Resep</label>
                  <input
                    type="text"
                    value={rxForm.doctorName}
                    onChange={(e) => setRxForm({ ...rxForm, doctorName: e.target.value })}
                    placeholder="Cth: dr. Ahmad Fauzi, Sp.A"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Daftar Obat yang Ditebus *</label>
                  <textarea
                    rows="2"
                    required
                    value={rxForm.medications}
                    onChange={(e) => setRxForm({ ...rxForm, medications: e.target.value })}
                    placeholder="Tulis rincian obat & jumlah..."
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  ></textarea>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Catatan Alergi / Dosis Khusus</label>
                  <textarea
                    rows="2"
                    value={rxForm.allergyNotes}
                    onChange={(e) => setRxForm({ ...rxForm, allergyNotes: e.target.value })}
                    placeholder="Cth: Alergi penisilin, diminum setelah makan..."
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  ></textarea>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Foto Lembar Resep (Opsional)</label>
                  <label className="flex items-center justify-center gap-2 p-3 rounded-2xl border-2 border-dashed border-slate-300 hover:border-emerald-500 cursor-pointer bg-slate-50 text-xs font-bold text-slate-600">
                    <Icon name="camera" className="w-5 h-5 text-emerald-600" />
                    <span>{rxForm.image ? 'Ganti Foto Resep' : 'Ambil Foto / Pilih Galeri'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleRxImageUpload(e.target.files[0])}
                    />
                  </label>
                  {rxForm.image && (
                    <img src={rxForm.image} alt="Preview Resep" className="mt-2 h-28 w-full object-cover rounded-xl border border-slate-200" />
                  )}
                </div>

                <button
                  type="submit"
                  className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md transition"
                >
                  Simpan ke Buku Resep
                </button>
              </form>

              {/* Daftar Riwayat Resep */}
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 flex items-center gap-3">
                  <Icon name="search" className="w-5 h-5 text-slate-400" />
                  <input
                    type="text"
                    value={rxSearch}
                    onChange={(e) => setRxSearch(e.target.value)}
                    placeholder="Cari nama pasien, dokter, atau obat resep..."
                    className="w-full text-sm focus:outline-none"
                  />
                </div>

                <div className="space-y-3.5">
                  {filteredPrescriptions.map((rx) => (
                    <motion.div
                      key={rx.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="med-card bg-white rounded-3xl p-5 border border-slate-200/90 shadow-sm space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-mono font-bold">
                            {rx.id} • {rx.date}
                          </span>
                          <h4 className="font-extrabold text-base text-slate-900 mt-1">{rx.patientName}</h4>
                          <p className="text-xs text-slate-500">
                            Dokter: <strong className="text-slate-700">{rx.doctorName || '-'}</strong> • Telp: {rx.patientPhone || '-'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* FEATURE 6: TOMBOL INFO WA DI BUKU RESEP */}
                          <button
                            onClick={() => handleSendRxWhatsApp(rx)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm transition"
                            title="Kirim ringkasan obat, aturan pakai & catatan alergi ke WhatsApp pasien"
                          >
                            <Icon name="whatsapp" className="w-4 h-4" />
                            <span>Info WA</span>
                          </button>
                          <button
                            onClick={() => {
                              if (window.confirm('Hapus catatan resep ini?')) {
                                setPrescriptions((prev) => prev.filter((item) => item.id !== rx.id));
                              }
                            }}
                            className="p-2 rounded-xl text-rose-600 hover:bg-rose-50"
                            title="Hapus Resep"
                          >
                            <Icon name="trash" className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 text-xs space-y-1">
                        <div className="font-bold text-slate-800">Obat Ditebus:</div>
                        <div className="text-slate-700">{rx.medications}</div>
                      </div>

                      {rx.allergyNotes && (
                        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                          <strong>Catatan Alergi / Dosis:</strong> {rx.allergyNotes}
                        </div>
                      )}

                      {rx.image && (
                        <img src={rx.image} alt="Foto Resep" className="w-full max-h-48 object-cover rounded-2xl border border-slate-200" />
                      )}
                    </motion.div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 5: PANEL KONTROL PEMILIK, KEAMANAN PIN & BACKUP/RESTORE       */}
        {/* ================================================================= */}
        {activeTab === 'settings' && (
          <div className="space-y-6">
            <div>
              <RevealHeading as="h2" text="Panel Kontrol Pemilik & Keamanan Database" className="text-2xl font-extrabold text-slate-900" triggerKey={activeTab} />
              <p className="text-sm text-slate-500">Kustomisasi identitas apotik, kelola PIN privat, sinkronisasi Firebase real-time, serta export/import database.</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Identitas Apotik & Struk */}
              <div className="lg:col-span-7 bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
                <h3 className="font-extrabold text-base text-slate-900">Identitas Usaha & Legalitas Apotik</h3>

                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                    {settings.logo ? (
                      <img src={settings.logo} alt="Logo" className="w-full h-full object-cover" />
                    ) : (
                      <Icon name="cross" className="w-8 h-8 text-emerald-600" />
                    )}
                  </div>
                  <div>
                    <label className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer inline-block">
                      Unggah Logo Apotik
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files[0];
                          if (f) {
                            const img = await compressImageFile(f, 200, 0.8);
                            setSettings({ ...settings, logo: img });
                            showToast('Logo apotik diperbarui');
                          }
                        }}
                      />
                    </label>
                    {settings.logo && (
                      <button
                        onClick={() => setSettings({ ...settings, logo: '' })}
                        className="ml-2 text-xs font-bold text-rose-600"
                      >
                        Hapus Logo
                      </button>
                    )}
                    <p className="text-[11px] text-slate-400 mt-1">Otomatis dikompresi & tampil di header serta struk.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700">Nama Apotik</label>
                    <input
                      type="text"
                      value={settings.pharmacyName}
                      onChange={(e) => setSettings({ ...settings, pharmacyName: e.target.value })}
                      className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">Nomor Telepon / WhatsApp</label>
                    <input
                      type="text"
                      value={settings.phone}
                      onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                      className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">Nomor SIA (Surat Izin Apotik)</label>
                    <input
                      type="text"
                      value={settings.siaNumber}
                      onChange={(e) => setSettings({ ...settings, siaNumber: e.target.value })}
                      className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">Nomor SIPA Apoteker</label>
                    <input
                      type="text"
                      value={settings.sipaNumber}
                      onChange={(e) => setSettings({ ...settings, sipaNumber: e.target.value })}
                      className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Nama Apoteker Penanggung Jawab</label>
                  <input
                    type="text"
                    value={settings.pharmacistName}
                    onChange={(e) => setSettings({ ...settings, pharmacistName: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Alamat Lengkap Apotik</label>
                  <input
                    type="text"
                    value={settings.address}
                    onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Catatan Kaki Struk Digital</label>
                  <textarea
                    rows="2"
                    value={settings.receiptFooter}
                    onChange={(e) => setSettings({ ...settings, receiptFooter: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  ></textarea>
                </div>
              </div>

              {/* PIN Security, Firebase RTDB Config & Backup/Restore */}
              <div className="lg:col-span-5 space-y-6">
                {/* Firebase Real-Time Sync Card */}
                <div className="bg-white rounded-3xl p-6 border-2 border-emerald-200/80 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                      <Icon name="cloud" className="w-5 h-5 text-emerald-600" />
                      <span>Firebase Real-Time Cloud</span>
                    </h3>
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                      syncStatus === 'connected' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {syncStatus === 'connected' ? 'Terhubung' : 'Menghubungkan'}
                    </span>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">URL Realtime Database</label>
                    <input
                      type="url"
                      value={settings.firebaseUrl || DEFAULT_FIREBASE_URL}
                      onChange={(e) => setSettings({ ...settings, firebaseUrl: e.target.value })}
                      className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 font-mono text-xs bg-slate-50"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleForceCloudPush}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs transition"
                  >
                    Sinkronkan Paksa Sekarang ke Cloud
                  </button>
                </div>

                {/* QRIS Statis & Nomor Pemilik */}
                <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-3">
                  <h3 className="font-extrabold text-base text-slate-900">Kode QRIS Statis Apotik</h3>
                  {settings.qrisImage ? (
                    <img src={settings.qrisImage} alt="QRIS Apotik" className="w-40 mx-auto rounded-2xl border border-slate-200" />
                  ) : (
                    <div className="p-6 rounded-2xl border-2 border-dashed border-slate-200 text-center text-xs text-slate-400">
                      Belum ada gambar QRIS.
                    </div>
                  )}
                  <div className="flex items-center gap-3">
                    <label className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">
                      {settings.qrisImage ? 'Ganti Gambar QRIS' : 'Unggah Gambar QRIS'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const input = e.target;
                          const f = input.files[0];
                          if (!f) return;
                          try {
                            const img = await compressQrisImage(f);
                            setSettings((prev) => ({ ...prev, qrisImage: img }));
                            showToast('QRIS disimpan. Coba pindai sekali untuk memastikan.');
                          } catch {
                            showToast('Gambar QRIS tidak dapat dibaca.', 'error');
                          }
                          input.value = '';
                        }}
                      />
                    </label>
                    {settings.qrisImage && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm('Hapus gambar QRIS apotik?')) setSettings((prev) => ({ ...prev, qrisImage: '' }));
                        }}
                        className="text-xs font-bold text-rose-600"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">Nomor WhatsApp Pemilik (Laporan Shift)</label>
                    <input
                      type="tel"
                      value={settings.ownerPhone || ''}
                      onChange={(e) => setSettings({ ...settings, ownerPhone: e.target.value })}
                      placeholder="0812..."
                      className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                    />
                  </div>
                </div>

                {/* PIN Security Card */}
                <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
                  <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                    <Icon name="lock" className="w-5 h-5 text-emerald-600" />
                    <span>Keamanan PIN Pemilik</span>
                  </h3>

                  <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50">
                    <div>
                      <div className="text-sm font-bold text-slate-900">Kunci Aplikasi saat Dibuka</div>
                      <div className="text-xs text-slate-500">Mencegah akses tidak sah ke data apotik</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.pinEnabled}
                      onChange={(e) => setSettings({ ...settings, pinEnabled: e.target.checked })}
                      className="w-5 h-5 accent-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700">Ubah Kode PIN Privat (4-8 Digit)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      value={settings.pinCode}
                      onChange={(e) => setSettings({ ...settings, pinCode: e.target.value.replace(/\D/g, '') })}
                      className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono font-bold text-sm bg-slate-50"
                    />
                  </div>
                </div>

                {/* Backup & Restore Card */}
                <div className="bg-slate-900 text-white rounded-3xl p-6 shadow-xl space-y-4">
                  <div>
                    <h3 className="font-extrabold text-base text-white">Backup & Restore Database</h3>
                    <p className="text-xs text-slate-300 mt-1">
                      Unduh cadangan berkala ke Google Drive / memori HP agar data inventaris & keuangan tetap aman.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <button
                      onClick={exportFullJSON}
                      className="w-full py-3 px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 transition"
                    >
                      <Icon name="download" className="w-4 h-4" />
                      <span>Export Full Backup (.JSON)</span>
                    </button>

                    <button
                      onClick={exportInventoryCSV}
                      className="w-full py-3 px-4 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center justify-center gap-2 border border-white/15 transition"
                    >
                      <Icon name="download" className="w-4 h-4" />
                      <span>Export Stok Obat ke Excel (.CSV)</span>
                    </button>

                    <label className="w-full py-3 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold text-xs flex items-center justify-center gap-2 border border-emerald-500/30 cursor-pointer transition">
                      <Icon name="upload" className="w-4 h-4" />
                      <span>Restore / Import File Backup (.JSON)</span>
                      <input
                        type="file"
                        accept=".json"
                        className="hidden"
                        onChange={(e) => handleImportJSON(e.target.files[0])}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 flex justify-around py-2 px-1 no-print">
        {navItems.map((item) => (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={`relative flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl text-[11px] font-bold transition ${
              activeTab === item.id ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <Icon name={item.icon} className="w-5 h-5" />
            <span>{item.label}</span>
            {item.badge > 0 && (
              <span className={`absolute top-0.5 right-1.5 w-4 h-4 text-[9px] flex items-center justify-center rounded-full text-white font-extrabold ${
                item.id === 'pos' ? 'bg-amber-500' : 'bg-rose-500'
              }`}>
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* ================================================================= */}
      {/* MODAL: TAMBAH / EDIT OBAT (DRAG & DROP IMAGE + FULL FIELDS)       */}
      {/* ================================================================= */}
      {isMedModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto no-print">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
              <h3 className="font-extrabold text-lg text-slate-900">
                {editingMed ? `Edit Produk: ${editingMed.name}` : 'Tambah Produk Obat Baru'}
              </h3>
              <button onClick={() => setIsMedModalOpen(false)} className="p-2 rounded-xl hover:bg-slate-100">
                <Icon name="close" className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMed} className="space-y-4">
              {/* Drag & Drop Image Upload */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files[0]) handleMedImageUpload(e.dataTransfer.files[0]);
                }}
                className="border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-4 bg-slate-50 flex flex-col sm:flex-row items-center gap-4"
              >
                <div className="w-24 h-24 rounded-2xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                  {medForm.image ? (
                    <img src={medForm.image} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <Icon name="camera" className="w-8 h-8 text-slate-300" />
                  )}
                </div>
                <div className="text-center sm:text-left space-y-1.5">
                  <div className="text-sm font-bold text-slate-800">Foto Kemasan Obat (Kompresi Otomatis)</div>
                  <p className="text-xs text-slate-500">Tarik & lepas foto ke kotak ini, atau pilih dari galeri/kamera HP.</p>
                  <div className="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
                    <label className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">
                      Pilih / Ambil Foto
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleMedImageUpload(e.target.files[0])}
                      />
                    </label>
                    {medForm.image && (
                      <button
                        type="button"
                        onClick={() => setMedForm({ ...medForm, image: '' })}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 text-xs font-bold"
                      >
                        Hapus Foto
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700">Nama Obat / Produk *</label>
                  <input
                    type="text"
                    required
                    value={medForm.name}
                    onChange={(e) => setMedForm({ ...medForm, name: e.target.value })}
                    placeholder="Cth: Paracetamol 500 mg"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Kategori Golongan *</label>
                  <select
                    value={medForm.category}
                    onChange={(e) => setMedForm({ ...medForm, category: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  >
                    {categories.filter((c) => c !== 'Semua').map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Kandungan Zat Aktif</label>
                  <input
                    type="text"
                    value={medForm.activeIngredient}
                    onChange={(e) => setMedForm({ ...medForm, activeIngredient: e.target.value })}
                    placeholder="Cth: Paracetamol 500mg"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Satuan Kemasan</label>
                  <select
                    value={medForm.unit}
                    onChange={(e) => setMedForm({ ...medForm, unit: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  >
                    {['Strip', 'Botol', 'Box', 'Pcs', 'Tube', 'Sachet'].map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Harga Modal / Beli (Rp) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={medForm.buyPrice}
                    onChange={(e) => setMedForm({ ...medForm, buyPrice: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Harga Jual Apotik (Rp) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={medForm.sellPrice}
                    onChange={(e) => setMedForm({ ...medForm, sellPrice: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Jumlah Stok Saat Ini *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={medForm.stock}
                    onChange={(e) => setMedForm({ ...medForm, stock: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Batas Peringatan Stok Menipis</label>
                  <input
                    type="number"
                    min="1"
                    value={medForm.minStock}
                    onChange={(e) => setMedForm({ ...medForm, minStock: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Nomor Batch Produksi</label>
                  <input
                    type="text"
                    value={medForm.batchNumber}
                    onChange={(e) => setMedForm({ ...medForm, batchNumber: e.target.value })}
                    placeholder="Cth: BTH-2026X"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Tanggal Kedaluwarsa (Expired) *</label>
                  <input
                    type="date"
                    required
                    value={medForm.expiryDate}
                    onChange={(e) => setMedForm({ ...medForm, expiryDate: e.target.value })}
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">Dosis & Aturan Pakai</label>
                <input
                  type="text"
                  value={medForm.dosage}
                  onChange={(e) => setMedForm({ ...medForm, dosage: e.target.value })}
                  placeholder="Cth: 3x1 tablet sesudah makan"
                  className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">Kata Kunci Keluhan / Gejala (Untuk Pencarian Cepat Kasir)</label>
                <input
                  type="text"
                  value={medForm.symptoms}
                  onChange={(e) => setMedForm({ ...medForm, symptoms: e.target.value })}
                  placeholder="Cth: demam, pusing, nyeri gigi"
                  className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsMedModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md"
                >
                  Simpan Data Obat
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* ================================================================= */}
      {/* FEATURE 4 MODAL: RESTOCK CEPAT BARANG MASUK                       */}
      {/* ================================================================= */}
      {restockMed && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto no-print">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3.5">
              <div>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                  Restock Cepat Gudang
                </span>
                <h3 className="font-extrabold text-lg text-slate-900 mt-1">{restockMed.name}</h3>
                <p className="text-xs text-slate-500">
                  Stok saat ini: <strong className="text-slate-800">{restockMed.stock} {restockMed.unit}</strong>
                </p>
              </div>
              <button onClick={() => setRestockMed(null)} className="p-2 rounded-xl hover:bg-slate-100">
                <Icon name="close" className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRestock} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700">Jumlah Barang Masuk ({restockMed.unit}) *</label>
                  <button
                    type="button"
                    onClick={() => setRestockForm({ ...restockForm, addQty: 0 })}
                    className="text-[11px] font-bold text-slate-400 hover:text-slate-700"
                  >
                    Reset 0
                  </button>
                </div>
                <input
                  type="number"
                  min="1"
                  required
                  value={restockForm.addQty}
                  onChange={(e) => setRestockForm({ ...restockForm, addQty: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-emerald-200 focus:border-emerald-600 focus:outline-none font-mono font-extrabold text-lg bg-slate-50"
                />
                <div className="grid grid-cols-4 gap-2 mt-2">
                  {[5, 10, 20, 50].map((qty) => (
                    <button
                      key={qty}
                      type="button"
                      onClick={() =>
                        setRestockForm((prev) => ({
                          ...prev,
                          addQty: (Number(prev.addQty) || 0) + qty
                        }))
                      }
                      className="py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-200 font-mono font-extrabold text-xs transition"
                    >
                      +{qty}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Preview Total Stok Baru */}
              <div className="p-3.5 rounded-2xl bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-slate-400 font-semibold">Pratinjau Total Stok Baru</div>
                  <div className="text-xs text-slate-300 font-mono mt-0.5">
                    {restockMed.stock} + {Number(restockForm.addQty) || 0} {restockMed.unit}
                  </div>
                </div>
                <div className="text-2xl font-mono font-extrabold text-emerald-400">
                  {(Number(restockMed.stock) || 0) + (Number(restockForm.addQty) || 0)} {restockMed.unit}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">No. Batch Terbaru</label>
                  <input
                    type="text"
                    value={restockForm.batchNumber}
                    onChange={(e) => setRestockForm({ ...restockForm, batchNumber: e.target.value })}
                    placeholder="Cth: BTH-2609A"
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 font-mono text-xs bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Tanggal Expired Terbaru</label>
                  <input
                    type="date"
                    value={restockForm.expiryDate}
                    onChange={(e) => setRestockForm({ ...restockForm, expiryDate: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">Harga Modal Terbaru / {restockMed.unit} (Rp)</label>
                <input
                  type="number"
                  min="0"
                  value={restockForm.buyPrice}
                  onChange={(e) => setRestockForm({ ...restockForm, buyPrice: e.target.value })}
                  className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 font-mono text-sm bg-slate-50"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setRestockMed(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-md"
                >
                  Simpan Stok Masuk
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* ================================================================= */}
      {/* FEATURE 5 MODAL: GENERATOR DAFTAR KULAKAN / ORDER PBF OTOMATIS    */}
      {/* ================================================================= */}
      {isPoModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto no-print">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-100 max-h-[92vh] flex flex-col"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-4 shrink-0">
              <div>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-extrabold">
                  Purchase Order (PO) Otomatis
                </span>
                <h3 className="font-extrabold text-lg text-slate-900 mt-1">Generator Daftar Kulakan / Order PBF</h3>
                <p className="text-xs text-slate-500">
                  Otomatis mengumpulkan obat stok habis/menipis. Sesuaikan jumlah order lalu kirim ke WhatsApp Sales/PBF.
                </p>
              </div>
              <button onClick={() => setIsPoModalOpen(false)} className="p-2 rounded-xl hover:bg-slate-100">
                <Icon name="close" className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 space-y-4 overflow-y-auto flex-1 pr-1">
              {/* PBF / Sales Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">Nama PBF / Sales Tujuan (Opsional)</label>
                  <input
                    type="text"
                    value={poSupplierName}
                    onChange={(e) => setPoSupplierName(e.target.value)}
                    placeholder="Cth: PT Bina San Prima / Sales Budi"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">No. WhatsApp Sales / PBF (Opsional)</label>
                  <input
                    type="text"
                    value={poSupplierPhone}
                    onChange={(e) => setPoSupplierPhone(e.target.value)}
                    placeholder="Cth: 0812-3456-7890"
                    className="w-full mt-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50"
                  />
                </div>
              </div>

              {/* Add Extra Item to PO */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row gap-2">
                <select
                  value={poExtraMedId}
                  onChange={(e) => setPoExtraMedId(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
                >
                  <option value="">+ Tambah item obat lain ke daftar kulakan...</option>
                  {inventory
                    .filter((m) => !poItems.some((p) => p.id === m.id))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (Sisa: {m.stock} {m.unit} • Modal: {formatIDR(m.buyPrice)})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddExtraPoItem}
                  disabled={!poExtraMedId}
                  className="px-4 py-2 rounded-xl bg-slate-900 disabled:bg-slate-300 text-white text-xs font-bold shrink-0"
                >
                  Tambah Item
                </button>
              </div>

              {/* PO Items List */}
              {poItems.length === 0 ? (
                <div className="py-10 text-center bg-emerald-50/60 border border-dashed border-emerald-200 rounded-2xl text-xs text-emerald-800 font-semibold">
                  Semua stok obat masih aman di atas batas minimum! Anda tetap bisa menambahkan item secara manual di atas.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {poItems.map((it) => (
                    <div
                      key={it.id}
                      className="p-3.5 rounded-2xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm text-slate-900 truncate">{it.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Sisa Stok: <strong className={it.currentStock <= 0 ? 'text-rose-600' : 'text-amber-700'}>{it.currentStock} {it.unit}</strong> (Min: {it.minStock}) • Modal: <span className="font-mono font-bold text-slate-700">{formatIDR(it.buyPrice)}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updatePoItemQty(it.id, it.orderQty - 1)}
                            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={it.orderQty}
                            onChange={(e) => updatePoItemQty(it.id, e.target.value)}
                            className="w-14 text-center font-mono font-extrabold text-xs py-1.5 rounded-lg border border-slate-200"
                          />
                          <button
                            type="button"
                            onClick={() => updatePoItemQty(it.id, it.orderQty + 1)}
                            className="w-7 h-7 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                          >
                            +
                          </button>
                          <span className="text-[11px] font-bold text-slate-500 w-10">{it.unit}</span>
                        </div>

                        <div className="font-mono font-extrabold text-xs text-emerald-700 w-24 text-right">
                          {formatIDR(it.buyPrice * it.orderQty)}
                        </div>

                        <button
                          type="button"
                          onClick={() => removePoItem(it.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          title="Hapus dari daftar PO"
                        >
                          <Icon name="close" className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer PO Summary & Actions */}
            <div className="pt-4 border-t border-slate-100 shrink-0 space-y-3">
              <div className="p-3.5 rounded-2xl bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-300">Estimasi Total Modal Belanja ({poItems.length} Item)</div>
                </div>
                <div className="text-xl font-mono font-extrabold text-emerald-400">{formatIDR(poTotalCost)}</div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyPoText}
                  disabled={poItems.length === 0}
                  className="py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-900 font-extrabold text-xs flex items-center justify-center gap-2 transition"
                >
                  <Icon name="clipboard" className="w-4 h-4" />
                  <span>Salin Surat Pesanan ke Clipboard</span>
                </button>
                <button
                  type="button"
                  onClick={handleSendPoWhatsApp}
                  disabled={poItems.length === 0}
                  className="py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition"
                >
                  <Icon name="whatsapp" className="w-4 h-4" />
                  <span>Kirim WA ke Sales / PBF</span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: QRIS UNTUK PEMBELI                                         */}
      {/* ================================================================= */}
      {isQrisModalOpen && (
        <div data-lenis-prevent className="fixed inset-0 z-50 bg-slate-900/80 overflow-y-auto no-print">
          <div className="min-h-full flex items-center justify-center p-3">
            <div role="dialog" aria-label="Pembayaran QRIS" className="bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl space-y-3 text-center">
              <div className="font-extrabold text-lg text-slate-900">{settings.pharmacyName}</div>
              <div className="rounded-2xl bg-slate-900 text-white py-3">
                <div className="text-xs font-bold text-slate-300">Total yang dibayar</div>
                <div className="text-4xl font-mono font-extrabold text-emerald-400">{formatIDR(cartTotal)}</div>
              </div>
              {settings.qrisImage ? (
                <>
                  <img src={settings.qrisImage} alt="Kode QRIS apotik" className="w-full max-h-[55vh] object-contain bg-white" />
                  <p className="text-xs font-semibold text-slate-600">
                    Pindai, lalu ketik nominal <strong>{formatIDR(cartTotal)}</strong> di aplikasi pembayaran Anda.
                  </p>
                  <button
                    type="button"
                    onClick={() => { setIsQrisModalOpen(false); handleCheckout(); }}
                    className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm"
                  >
                    Dana Sudah Masuk — Selesaikan Transaksi
                  </button>
                  <p className="text-[11px] text-slate-400">Kasir: cek notifikasi dana masuk, jangan hanya melihat layar HP pembeli.</p>
                </>
              ) : (
                <div className="p-6 rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50 text-sm text-amber-900 space-y-3">
                  <p className="font-bold">Gambar QRIS belum diunggah.</p>
                  <button
                    type="button"
                    onClick={() => { setIsQrisModalOpen(false); setActiveTab('settings'); }}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
                  >
                    Unggah di Kontrol Pemilik
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setIsQrisModalOpen(false)}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: BUKA / TUTUP SHIFT KASIR                                   */}
      {/* ================================================================= */}
      {isShiftModalOpen && (
        <div data-lenis-prevent className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm overflow-y-auto no-print">
          <div className="min-h-full flex items-center justify-center p-4">
            <div role="dialog" aria-label="Shift Kasir" className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-lg text-slate-900">{activeShift ? 'Tutup Shift Kasir' : 'Buka Shift Kasir'}</h3>
                <button type="button" aria-label="Tutup" onClick={() => setIsShiftModalOpen(false)} className="p-2 rounded-lg hover:bg-slate-100">
                  <Icon name="close" className="w-4 h-4" />
                </button>
              </div>

              {!activeShift ? (
                <form onSubmit={handleOpenShift} className="space-y-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700">Nama Kasir</label>
                    <input
                      type="text"
                      value={openShiftForm.cashierName}
                      onChange={(e) => setOpenShiftForm({ ...openShiftForm, cashierName: e.target.value })}
                      className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">Modal Awal Laci Kas (Rp)</label>
                    <input
                      type="number"
                      min="0"
                      value={openShiftForm.openingCash}
                      onChange={(e) => setOpenShiftForm({ ...openShiftForm, openingCash: e.target.value })}
                      className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-slate-200 font-mono font-bold bg-slate-50"
                    />
                  </div>
                  <button type="submit" className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm">
                    Buka Shift
                  </button>
                </form>
              ) : (
                <form onSubmit={handleCloseShift} className="space-y-3">
                  <div className="p-3 rounded-2xl bg-slate-50 text-xs space-y-1.5">
                    <div className="font-bold text-slate-900">{activeShift.cashierName} • sejak {formatDateTime(activeShift.openedAt)}</div>
                    {[
                      ['Modal Awal', activeShift.openingCash],
                      ['Penjualan Tunai', liveShiftSummary.cash],
                      ['Penjualan QRIS', liveShiftSummary.qris],
                      ['Transfer/Debit', liveShiftSummary.transfer],
                      ['Refund VOID shift lalu', liveShiftSummary.refunds ? -liveShiftSummary.refunds : 0]
                    ].map(([label, val]) => (
                      <div key={label} className="flex justify-between text-slate-600">
                        <span>{label}</span>
                        <span className="font-mono font-bold text-slate-900">{formatIDR(val)}</span>
                      </div>
                    ))}
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700">Uang Fisik di Laci (Rp)</label>
                    <input
                      type="number"
                      min="0"
                      value={closeShiftForm.countedCash}
                      onChange={(e) => setCloseShiftForm({ ...closeShiftForm, countedCash: e.target.value })}
                      placeholder="Hitung semua uang di laci..."
                      className="w-full mt-1 px-3.5 py-2.5 rounded-xl border-2 border-slate-200 focus:border-emerald-600 focus:outline-none font-mono font-bold"
                    />
                  </div>
                  {closeShiftForm.countedCash !== '' && (() => {
                    const diff = Number(closeShiftForm.countedCash) - liveShiftSummary.expectedCash;
                    const st = getCashDiffStatus(diff);
                    return (
                      <div className={`p-3 rounded-2xl border text-sm font-bold ${st.className}`}>
                        <div className="flex justify-between text-xs">
                          <span>Kas Seharusnya</span>
                          <span className="font-mono">{formatIDR(liveShiftSummary.expectedCash)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>{st.label}</span>
                          <span className="font-mono">{formatIDR(Math.abs(diff))}</span>
                        </div>
                      </div>
                    );
                  })()}
                  <input
                    type="text"
                    value={closeShiftForm.note}
                    onChange={(e) => setCloseShiftForm({ ...closeShiftForm, note: e.target.value })}
                    placeholder="Catatan (opsional), mis. beli galon Rp 20.000"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50"
                  />
                  <button type="submit" className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm">
                    Tutup Shift & Buat Z-Report
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: Z-REPORT (CETAK / KIRIM WHATSAPP KE PEMILIK)               */}
      {/* ================================================================= */}
      {zReport && (
        <div data-lenis-prevent className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm overflow-y-auto">
          <div className="min-h-full flex items-center justify-center p-4">
            <div role="dialog" aria-label="Z-Report" className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
              <div id="printable-receipt" className="font-mono text-xs text-slate-800 space-y-2 border border-dashed border-slate-300 p-4 rounded-2xl bg-slate-50">
                <div className="text-center border-b border-dashed border-slate-300 pb-2">
                  <div className="font-extrabold text-sm">{settings.pharmacyName}</div>
                  <div className="font-bold">LAPORAN TUTUP SHIFT (Z-REPORT)</div>
                  <div>{zReport.id}</div>
                </div>
                <div>
                  <div>Kasir: {zReport.cashierName}</div>
                  <div>Buka : {formatDateTime(zReport.openedAt)}</div>
                  <div>Tutup: {formatDateTime(zReport.closedAt)}</div>
                </div>
                <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1">
                  {getShiftReportRows(zReport).map(([label, val]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <span>{label}</span>
                      <span className="font-bold">{val}</span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between font-extrabold text-sm">
                  <span>{getCashDiffStatus(zReport.difference).label.toUpperCase()}</span>
                  <span>{formatIDR(Math.abs(zReport.difference))}</span>
                </div>
                {zReport.note && <div>Catatan: {zReport.note}</div>}
              </div>

              <div className="space-y-2 no-print">
                <input
                  type="tel"
                  value={ownerWaPhone}
                  onChange={(e) => setOwnerWaPhone(e.target.value)}
                  placeholder="No. WA Pemilik (0812...)"
                  className="w-full px-3 py-2 rounded-xl border border-emerald-200 text-xs font-mono"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => window.print()} className="py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs flex items-center justify-center gap-1.5">
                    <Icon name="print" className="w-4 h-4" />
                    <span>Cetak</span>
                  </button>
                  <button type="button" onClick={handleSendShiftWhatsApp} className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5">
                    <Icon name="whatsapp" className="w-4 h-4" />
                    <span>Kirim WA</span>
                  </button>
                </div>
                <button type="button" onClick={() => setZReportId(null)} className="w-full py-2.5 rounded-xl bg-slate-100 text-slate-800 font-bold text-xs">
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: STRUK DIGITAL TRANSAKSI (CETAK / UNDUH / KIRIM WHATSAPP)   */}
      {/* ================================================================= */}
      {completedReceipt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div id="printable-receipt" className="font-mono text-xs text-slate-800 space-y-2 border border-dashed border-slate-300 p-4 rounded-2xl bg-slate-50">
              <div className="text-center border-b border-dashed border-slate-300 pb-2.5">
                <div className="font-extrabold text-sm text-slate-900">{settings.pharmacyName}</div>
                <div>{settings.address}</div>
                <div>Telp: {settings.phone}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{settings.siaNumber}</div>
              </div>

              <div className="space-y-0.5 text-[11px] text-slate-600">
                <div className="flex justify-between">
                  <span>No: {completedReceipt.id}</span>
                  <span>{new Date(completedReceipt.date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div className="flex justify-between">
                  <span>Metode: <strong className="text-slate-900">{completedReceipt.paymentMethod || 'Tunai'}</strong></span>
                  {completedReceipt.voided && <span className="font-extrabold text-rose-600">[DIBATALKAN]</span>}
                </div>
              </div>

              <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1.5">
                {completedReceipt.items.map((it, idx) => (
                  <div key={idx}>
                    <div className="font-bold">{it.name}</div>
                    <div className="flex justify-between text-slate-600">
                      <span>{it.qty} {it.unit} x {formatIDR(it.sellPrice)}</span>
                      <span className="font-bold text-slate-900">{formatIDR(it.qty * it.sellPrice)}</span>
                    </div>
                    {it.fefoDiscountAmount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Diskon FEFO {it.fefoDiscountPct}%</span>
                        <span>-{formatIDR(it.fefoDiscountAmount)}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatIDR(completedReceipt.subtotal)}</span>
                </div>
                {completedReceipt.discount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Diskon</span>
                    <span>-{formatIDR(completedReceipt.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-extrabold text-sm pt-1 border-t border-slate-200">
                  <span>TOTAL</span>
                  <span>{formatIDR(completedReceipt.total)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Bayar ({completedReceipt.paymentMethod || 'Tunai'})</span>
                  <span>{formatIDR(completedReceipt.cashReceived)}</span>
                </div>
                <div className="flex justify-between font-bold text-emerald-700">
                  <span>Kembalian</span>
                  <span>{formatIDR(completedReceipt.change)}</span>
                </div>
              </div>

              <div className="text-center text-[10px] text-slate-500 pt-2 border-t border-dashed border-slate-300">
                {settings.receiptFooter}
              </div>
            </div>

            {/* FEATURE 2: KIRIM STRUK DIGITAL VIA WHATSAPP */}
            <div className="p-3 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-2 no-print">
              <label className="text-[11px] font-extrabold text-emerald-900 block">
                Kirim Struk Digital via WhatsApp (Opsional)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="tel"
                  value={receiptWaPhone}
                  onChange={(e) => setReceiptWaPhone(e.target.value)}
                  placeholder="No. WA Pasien (0812...)"
                  className="flex-1 px-3 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-mono focus:outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  onClick={handleSendReceiptWhatsApp}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 shadow-sm transition"
                >
                  <Icon name="whatsapp" className="w-4 h-4" />
                  <span>Kirim WA</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 no-print">
              <button
                onClick={() => window.print()}
                className="py-2.5 px-3 rounded-xl bg-slate-900 text-white font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <Icon name="print" className="w-4 h-4" />
                <span>Cetak Struk</span>
              </button>
              <button
                onClick={() => downloadReceiptTxt(completedReceipt)}
                className="py-2.5 px-3 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <Icon name="download" className="w-4 h-4" />
                <span>Unduh .TXT</span>
              </button>
            </div>

            <button
              onClick={() => setCompletedReceipt(null)}
              className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs no-print"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { App });
