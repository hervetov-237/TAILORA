/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { IC } from './assets/tailoraAssets';
import { BottomSheet } from './components/BottomSheet';
import { ClientDetailSheet, ClientFormSheet } from './components/ClientSheets';
import { HomeView } from './components/HomeView';
import { ClientsView } from './components/ClientsView';
import { MeasureFormSheet } from './components/MeasureFormSheet';
import { OrderDetailSheet, OrderFormSheet } from './components/OrderSheets';
import { OrdersView } from './components/OrdersView';
import { PaymentFormSheet } from './components/PaymentFormSheet';
import { PaymentsView } from './components/PaymentsView';
import { ProfileSheet } from './components/ProfileSheet';
import { SettingsView } from './components/SettingsView';
import {
  SplashAndPinGate,
  type PinMode,
} from './components/SplashAndPinGate';
import {
  BackupFormatError,
  BackupStorageError,
  clearAllStores,
  countOrderPhotos,
  deleteOrderWithRelations,
  deleteRecord,
  enableMemoryFallback,
  exportBackupPayload,
  getRestoreConfirmationMessage,
  getStoredProfile,
  loadAllData,
  loadMeasureTemplates,
  lsGet,
  lsSet,
  openDatabase,
  PIN_STORAGE_KEY,
  PROFILE_STORAGE_KEY,
  putRecord,
  restoreBackupPayload,
  saveStoredProfile,
  validateBackupPayload,
} from './db/indexedDb';
import type {
  AtelierProfile,
  BackupExportMode,
  MeasureField,
  MeasureTemplate,
  MeasureTemplateCategory,
  TabKey,
  TailoraState,
} from './types/tailora';
import {
  ORDER_STATUSES,
  todayIso,
  validateClientInput,
  validateMeasureInput,
  validateMeasureTemplateInput,
  validateOrderInput,
  validatePaymentInput,
} from './utils/tailora';
import { usePWAUpdate } from './utils/pwa';

const PIN_RELOCK_INACTIVITY_MS = 5 * 60 * 1000;

type ActiveSheet =
  | { type: 'profile' }
  | { type: 'backupExport' }
  | { type: 'clientForm'; clientId?: number }
  | { type: 'clientDetail'; clientId: number }
  | { type: 'measureForm'; clientId: number; measureId?: number }
  | { type: 'orderForm'; clientId?: number }
  | { type: 'orderDetail'; orderId: number }
  | { type: 'paymentForm' }
  | null;

interface ConfirmDialogState {
  message: string;
  resolve: (confirmed: boolean) => void;
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [data, setData] = useState<TailoraState>({
    clients: [],
    measures: [],
    orders: [],
    payments: [],
  });
  const [measureTemplates, setMeasureTemplates] = useState<MeasureTemplate[]>([]);
  const [profile, setProfile] = useState<AtelierProfile>(() =>
    getStoredProfile()
  );
  const [hasPin, setHasPin] = useState<boolean>(() =>
    Boolean(lsGet(PIN_STORAGE_KEY))
  );
  const [memoryMode, setMemoryMode] = useState(false);

  const [gateMode, setGateMode] = useState<'splash' | 'pin' | null>('splash');
  const [pinMode, setPinMode] = useState<PinMode>('check');
  const [pinMessage, setPinMessage] = useState<string | undefined>(undefined);

  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const [isSheetBusy, setIsSheetBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(
    null
  );
  const pwa = usePWAUpdate();
  const offlineToastShownRef = useRef(false);
  const pwaErrorShownRef = useRef<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const exportTimersRef = useRef<number[]>([]);
  const exportAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const isSheetBusyRef = useRef(false);
  const confirmOpenRef = useRef(false);
  const gateModeRef = useRef<'splash' | 'pin' | null>(gateMode);
  const hiddenAtRef = useRef<number | null>(null);
  const sheetHistoryPushedRef = useRef(false);
  const closedByPopstateRef = useRef(false);

  gateModeRef.current = gateMode;
  confirmOpenRef.current = confirmState !== null;

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 4200);
  }, []);

  const askConfirm = useCallback((message: string): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmState({ message, resolve });
    });
  }, []);

  const refreshData = useCallback(async () => {
    const [next, templates] = await Promise.all([
      loadAllData(),
      loadMeasureTemplates(),
    ]);
    setData(next);
    setMeasureTemplates(templates);
  }, []);

  const runSheetMutation = useCallback(
    async <T,>(task: () => Promise<T>): Promise<T> => {
      isSheetBusyRef.current = true;
      setIsSheetBusy(true);
      try {
        return await task();
      } finally {
        isSheetBusyRef.current = false;
        setIsSheetBusy(false);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      exportTimersRef.current.forEach((id) => window.clearTimeout(id));
      exportTimersRef.current = [];
      exportAnchorRef.current?.remove();
      exportAnchorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason as { message?: string } | string | undefined;
      const msg =
        typeof reason === 'object' && reason?.message
          ? reason.message
          : String(reason ?? '');
      const isNetworkOrChunkFailure =
        /failed to fetch|dynamically imported module|loading chunk|networkerror/i.test(
          msg
        );
      if (isNetworkOrChunkFailure || !navigator.onLine) {
        showToast(
          'Ressource indisponible hors connexion. Reconnectez-vous puis actualisez.'
        );
      } else {
        showToast('Une erreur est survenue. Veuillez réessayer.');
      }
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [showToast]);

  useEffect(() => {
    if (
      pwa.offlineReady &&
      !offlineToastShownRef.current &&
      gateMode === null
    ) {
      offlineToastShownRef.current = true;
      showToast('Application prête pour une utilisation hors connexion.');
    }
  }, [pwa.offlineReady, gateMode, showToast]);

  useEffect(() => {
    if (
      pwa.errorMessage &&
      pwaErrorShownRef.current !== pwa.errorMessage &&
      gateMode === null
    ) {
      pwaErrorShownRef.current = pwa.errorMessage;
      showToast(pwa.errorMessage);
    }
  }, [pwa.errorMessage, gateMode, showToast]);

  useEffect(() => {
    let active = true;
    (async () => {
      const { memoryMode: isMem } = await openDatabase();
      if (!active) return;
      if (isMem) {
        setMemoryMode(true);
      }
      try {
        await refreshData();
      } catch {
        enableMemoryFallback();
        if (!active) return;
        setMemoryMode(true);
        await refreshData();
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshData]);

  useEffect(() => {
    if (!sheet) return;
    if (sheet.type === 'clientDetail') {
      if (!data.clients.some((c) => c.id == sheet.clientId)) {
        setSheet(null);
      }
    } else if (sheet.type === 'clientForm' && sheet.clientId != null) {
      if (!data.clients.some((c) => c.id == sheet.clientId)) {
        setSheet(null);
      }
    } else if (sheet.type === 'measureForm') {
      if (!data.clients.some((c) => c.id == sheet.clientId)) {
        setSheet(null);
      } else if (
        sheet.measureId != null &&
        !data.measures.some((m) => m.id == sheet.measureId)
      ) {
        setSheet({ type: 'clientDetail', clientId: sheet.clientId });
      }
    } else if (sheet.type === 'orderDetail') {
      if (!data.orders.some((o) => o.id == sheet.orderId)) {
        setSheet(null);
      }
    }
  }, [data, sheet]);

  const hasSheet = sheet !== null;

  useEffect(() => {
    if (!hasSheet) return;

    closedByPopstateRef.current = false;
    try {
      window.history.pushState({ tailoraSheet: true }, '');
      sheetHistoryPushedRef.current = true;
    } catch {
      sheetHistoryPushedRef.current = false;
    }

    const onPopState = () => {
      if (isSheetBusyRef.current || confirmOpenRef.current) {
        try {
          window.history.pushState({ tailoraSheet: true }, '');
          sheetHistoryPushedRef.current = true;
        } catch {
          sheetHistoryPushedRef.current = false;
        }
        return;
      }
      closedByPopstateRef.current = true;
      sheetHistoryPushedRef.current = false;
      setSheet(null);
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (sheetHistoryPushedRef.current && !closedByPopstateRef.current) {
        sheetHistoryPushedRef.current = false;
        try {
          window.history.back();
        } catch {
          // Ignore history restrictions in sandboxed environments
        }
      }
      closedByPopstateRef.current = false;
    };
  }, [hasSheet]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (lsGet(PIN_STORAGE_KEY) && gateModeRef.current === null) {
          hiddenAtRef.current = Date.now();
        }
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (
          hiddenAt !== null &&
          Date.now() - hiddenAt >= PIN_RELOCK_INACTIVITY_MS &&
          lsGet(PIN_STORAGE_KEY)
        ) {
          setPinMode('check');
          setPinMessage(undefined);
          setGateMode('pin');
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  const handleStorageError = useCallback(() => {
    showToast("Impossible d'enregistrer le code sur cet appareil.");
  }, [showToast]);

  const handleProfileStorageError = useCallback(() => {
    showToast("Impossible d'enregistrer le profil sur cet appareil.");
  }, [showToast]);

  const handleSplashFinish = useCallback(() => {
    if (lsGet(PIN_STORAGE_KEY)) {
      setPinMode('check');
      setPinMessage(undefined);
      setGateMode('pin');
    } else {
      setGateMode(null);
    }
  }, []);

  const handlePinForgot = async () => {
    const ok = await askConfirm(
      "Le code ne peut pas être récupéré. Vous pouvez effacer toutes les données de l'application, puis restaurer votre dernière sauvegarde. Tout effacer maintenant ?"
    );
    if (!ok) return;
    try {
      await clearAllStores();
      lsSet(PIN_STORAGE_KEY, null, handleStorageError);
      lsSet(PROFILE_STORAGE_KEY, null, handleProfileStorageError);
      setHasPin(false);
      setProfile({});
      await refreshData();
      setGateMode(null);
    } catch {
      showToast("Impossible d'effacer les données pour le moment.");
    }
  };

  const handleRemovePin = async () => {
    const ok = await askConfirm('Retirer le code PIN ?');
    if (!ok) return;
    lsSet(PIN_STORAGE_KEY, null, handleStorageError);
    setHasPin(false);
  };

  /* ---- Profil atelier ---- */
  const handleSaveProfile = (nextProfile: AtelierProfile) => {
    saveStoredProfile(nextProfile, handleProfileStorageError);
    setProfile(nextProfile);
    setSheet(null);
  };

  /* ---- Clients ---- */
  const handleSaveClient = async (
    values: { name: string; tel: string; adr: string },
    id?: number
  ): Promise<boolean> => {
    const validation = validateClientInput(values);
    if (!validation.ok) {
      showToast(validation.error);
      return false;
    }

    return runSheetMutation(async () => {
      try {
        const existing = id ? data.clients.find((c) => c.id == id) : undefined;
        await putRecord('clients', {
          ...(existing || {}),
          name: validation.value.name,
          tel: validation.value.tel,
          adr: validation.value.adr,
          date: existing?.date || new Date().toISOString(),
        });
        await refreshData();
        if (id) {
          setSheet({ type: 'clientDetail', clientId: id });
        } else {
          setSheet(null);
        }
        return true;
      } catch {
        showToast("Impossible d'enregistrer le client.");
        return false;
      }
    });
  };

  const handleDeleteClient = async (clientId: number) => {
    if (data.orders.some((o) => o.cid == clientId)) {
      showToast("Ce client a des commandes. Supprimez-les d'abord.");
      return;
    }
    const ok = await askConfirm('Supprimer ce client et ses mesures ?');
    if (!ok) return;
    await runSheetMutation(async () => {
      try {
        for (const m of data.measures.filter((x) => x.cid == clientId)) {
          if (m.id != null) await deleteRecord('measures', m.id);
        }
        await deleteRecord('clients', clientId);
        await refreshData();
        setSheet(null);
      } catch {
        showToast('Impossible de supprimer ce client.');
      }
    });
  };

  /* ---- Mesures ---- */
  const handleSaveMeasure = async (
    clientId: number,
    name: string,
    fields: MeasureField[],
    measureId?: number
  ): Promise<boolean> => {
    const validation = validateMeasureInput(name, fields);
    if (!validation.ok) {
      showToast(validation.error);
      return false;
    }

    return runSheetMutation(async () => {
      try {
        const existing = measureId
          ? data.measures.find((m) => m.id == measureId)
          : undefined;
        await putRecord('measures', {
          ...(existing || {}),
          cid: clientId,
          name: validation.value.name,
          f: validation.value.fields,
          date: new Date().toISOString(),
        });
        await refreshData();
        setSheet({ type: 'clientDetail', clientId });
        return true;
      } catch {
        showToast("Impossible d'enregistrer les mesures.");
        return false;
      }
    });
  };

  const handleDeleteMeasure = async (measureId: number, clientId: number) => {
    const ok = await askConfirm('Supprimer ce profil de mesures ?');
    if (!ok) return;
    await runSheetMutation(async () => {
      try {
        await deleteRecord('measures', measureId);
        await refreshData();
        setSheet({ type: 'clientDetail', clientId });
      } catch {
        showToast('Impossible de supprimer ce profil de mesures.');
      }
    });
  };

  const handleSaveMeasureTemplate = async (
    input: {
      category: MeasureTemplateCategory;
      garment: string;
      fields: string[];
    },
    templateId?: number
  ): Promise<MeasureTemplate | null> => {
    const validation = validateMeasureTemplateInput(input);
    if (!validation.ok) {
      showToast(validation.error);
      return null;
    }

    return runSheetMutation(async () => {
      try {
        const existing =
          templateId != null
            ? measureTemplates.find((t) => t.id == templateId)
            : undefined;
        const record: MeasureTemplate = {
          ...(existing || {}),
          category: validation.value.category,
          garment: validation.value.garment,
          fields: validation.value.fields,
          date: new Date().toISOString(),
        };
        const savedId = await putRecord('measureTemplates', record);
        await refreshData();
        showToast(
          existing
            ? 'Modèle personnalisé mis à jour.'
            : 'Modèle personnalisé enregistré.'
        );
        return { ...record, id: savedId };
      } catch {
        showToast("Impossible d'enregistrer le modèle personnalisé.");
        return null;
      }
    });
  };

  const handleDeleteMeasureTemplate = async (
    templateId: number
  ): Promise<boolean> => {
    const existing = measureTemplates.find((t) => t.id == templateId);
    if (!existing) {
      showToast('Seuls les modèles personnalisés peuvent être supprimés.');
      return false;
    }

    const ok = await askConfirm(
      `Supprimer le modèle « ${existing.garment} » ? Les fiches de mesures déjà enregistrées seront conservées.`
    );
    if (!ok) return false;

    return runSheetMutation(async () => {
      try {
        await deleteRecord('measureTemplates', templateId);
        await refreshData();
        showToast('Modèle personnalisé supprimé.');
        return true;
      } catch {
        showToast('Impossible de supprimer ce modèle.');
        return false;
      }
    });
  };

  /* ---- Commandes & Paiements ---- */
  const handleOpenOrderForm = (clientId?: number) => {
    if (isSheetBusyRef.current) return;
    if (data.clients.length === 0) {
      showToast("Ajoutez d'abord un client.");
      return;
    }
    setSheet({ type: 'orderForm', clientId });
  };

  const handleSaveOrder = async (payload: {
    cid: number;
    items: string;
    price: string;
    dep: string;
    pm: string;
    due: string;
    note: string;
  }): Promise<boolean> => {
    const validation = validateOrderInput(payload, data.clients);
    if (!validation.ok) {
      showToast(validation.error);
      return false;
    }

    const v = validation.value;
    return runSheetMutation(async () => {
      try {
        const orderId = await putRecord('orders', {
          cid: v.cid,
          items: v.items,
          price: v.price,
          due: v.due,
          note: v.note,
          st: ORDER_STATUSES[0],
          date: new Date().toISOString(),
        });
        if (v.dep > 0) {
          await putRecord('payments', {
            oid: orderId,
            amt: v.dep,
            pm: v.pm,
            date: new Date().toISOString(),
          });
        }
        await refreshData();
        setSheet({ type: 'orderDetail', orderId });
        return true;
      } catch {
        showToast('Impossible de créer la commande.');
        return false;
      }
    });
  };

  const handleOrderStatusChange = async (orderId: number, status: string) => {
    const existing = data.orders.find((o) => o.id == orderId);
    if (!existing) {
      showToast('Commande introuvable.');
      setSheet(null);
      return;
    }
    await runSheetMutation(async () => {
      try {
        await putRecord('orders', { ...existing, st: status });
        await refreshData();
      } catch {
        showToast('Impossible de mettre à jour le statut.');
      }
    });
  };

  const handleAddPayment = async (
    orderId: number,
    amount: string | number,
    pm: string
  ): Promise<boolean> => {
    const order = data.orders.find((o) => o.id == orderId);
    if (!order) {
      showToast('Commande introuvable.');
      setSheet(null);
      return false;
    }

    const validation = validatePaymentInput(order, data.payments, amount, pm);
    if (!validation.ok) {
      showToast(validation.error);
      return false;
    }

    return runSheetMutation(async () => {
      try {
        await putRecord('payments', {
          oid: orderId,
          amt: validation.value.amt,
          pm: validation.value.pm,
          date: new Date().toISOString(),
        });
        await refreshData();
        showToast('Paiement enregistré.');
        return true;
      } catch {
        showToast("Impossible d'enregistrer le paiement.");
        return false;
      }
    });
  };

  const handleDeletePayment = async (paymentId: number) => {
    const ok = await askConfirm('Supprimer ce paiement ?');
    if (!ok) return;
    await runSheetMutation(async () => {
      try {
        await deleteRecord('payments', paymentId);
        await refreshData();
      } catch {
        showToast('Impossible de supprimer ce paiement.');
      }
    });
  };

  const handleDeleteOrder = async (orderId: number) => {
    const ok = await askConfirm('Supprimer cette commande et ses paiements ?');
    if (!ok) return;
    await runSheetMutation(async () => {
      try {
        await deleteOrderWithRelations(orderId);
        await refreshData();
        setSheet(null);
      } catch {
        showToast('Impossible de supprimer cette commande.');
      }
    });
  };

  /* ---- Sauvegarde Export / Import JSON v1 & v2 ---- */
  const handleExport = async (mode: BackupExportMode) => {
    await runSheetMutation(async () => {
      let url = '';
      try {
        const payload = await exportBackupPayload(mode);
        const blob = new Blob([JSON.stringify(payload)], {
          type: 'application/json',
        });
        url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `tailora-sauvegarde-${mode === 'full' ? 'complete' : 'legere'}-${todayIso()}.json`;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        exportAnchorRef.current = a;
        a.click();

        const removeTimer = window.setTimeout(() => {
          a.remove();
          if (exportAnchorRef.current === a) {
            exportAnchorRef.current = null;
          }
        }, 1500);
        const revokeTimer = window.setTimeout(() => {
          URL.revokeObjectURL(url);
        }, 60000);
        exportTimersRef.current.push(removeTimer, revokeTimer);
        setSheet(null);
      } catch (err) {
        if (url) {
          URL.revokeObjectURL(url);
        }
        if (
          err instanceof BackupStorageError ||
          err instanceof BackupFormatError
        ) {
          showToast(err.message);
        } else {
          showToast("Impossible d'exporter la sauvegarde sur cet appareil.");
        }
      }
    });
  };

  const handleImport = async (file: File, resetInput: () => void) => {
    await runSheetMutation(async () => {
      try {
        const text = await file.text();
        const parsed: unknown = JSON.parse(text);
        const validated = validateBackupPayload(parsed);
        const existingPhotoCount = await countOrderPhotos();
        const confirmMessage = getRestoreConfirmationMessage(
          validated,
          existingPhotoCount
        );

        const ok = await askConfirm(confirmMessage);
        if (!ok) {
          return;
        }

        await restoreBackupPayload(parsed, handleProfileStorageError);
        setProfile(getStoredProfile());
        await refreshData();
        setSheet(null);
        showToast('Sauvegarde restaurée.');
      } catch (err) {
        if (err instanceof BackupStorageError) {
          showToast(err.message);
        } else if (err instanceof BackupFormatError || err instanceof SyntaxError) {
          showToast(
            'Fichier invalide : choisissez une sauvegarde Tailora (.json).'
          );
        } else {
          showToast(
            'Impossible de restaurer la sauvegarde. Les données précédentes ont été conservées.'
          );
        }
      } finally {
        resetInput();
      }
    });
  };

  const activeClient =
    sheet?.type === 'clientDetail'
      ? data.clients.find((c) => c.id == sheet.clientId)
      : sheet?.type === 'clientForm' && sheet.clientId
        ? data.clients.find((c) => c.id == sheet.clientId)
        : undefined;

  const activeMeasure =
    sheet?.type === 'measureForm' && sheet.measureId
      ? data.measures.find((m) => m.id == sheet.measureId)
      : undefined;

  const activeOrder =
    sheet?.type === 'orderDetail'
      ? data.orders.find((o) => o.id == sheet.orderId)
      : undefined;

  const isUserBusy =
    sheet !== null || confirmState !== null || gateMode !== null || isSheetBusy;

  const handleConfirmPwaUpdate = useCallback(async () => {
    if (sheet !== null || isSheetBusyRef.current) {
      showToast('Terminez votre opération en cours avant de mettre à jour.');
      return;
    }
    const ok = await askConfirm(
      "Installer la nouvelle version de Tailora maintenant ? L'application va se recharger. Vos données locales sont conservées."
    );
    if (!ok) return;
    await pwa.applyUpdate();
  }, [sheet, askConfirm, pwa, showToast]);

  return (
    <>
      {memoryMode && (
        <div className="mem-banner">
          Stockage bloqué : vos données ne seront pas conservées. Ouvrez le
          fichier directement dans Chrome.
        </div>
      )}

      <div id="app">
        {tab === 'home' && (
          <HomeView
            profile={profile}
            clients={data.clients}
            orders={data.orders}
            payments={data.payments}
            onOpenProfile={() => setSheet({ type: 'profile' })}
            onSelectOrder={(orderId) =>
              setSheet({ type: 'orderDetail', orderId })
            }
            onNewOrder={() => handleOpenOrderForm()}
          />
        )}

        {tab === 'clients' && (
          <ClientsView
            clients={data.clients}
            orders={data.orders}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelectClient={(clientId) =>
              setSheet({ type: 'clientDetail', clientId })
            }
            onNewClient={() => setSheet({ type: 'clientForm' })}
          />
        )}

        {tab === 'orders' && (
          <OrdersView
            clients={data.clients}
            orders={data.orders}
            payments={data.payments}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            onSelectOrder={(orderId) =>
              setSheet({ type: 'orderDetail', orderId })
            }
            onNewOrder={() => handleOpenOrderForm()}
          />
        )}

        {tab === 'payments' && (
          <PaymentsView
            clients={data.clients}
            orders={data.orders}
            payments={data.payments}
            onNewPayment={() => {
              if (!isSheetBusyRef.current) {
                setSheet({ type: 'paymentForm' });
              }
            }}
            onSelectOrder={(orderId) =>
              setSheet({ type: 'orderDetail', orderId })
            }
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            profile={profile}
            hasPin={hasPin}
            isBackupBusy={isSheetBusy}
            pwaUpdateReady={pwa.needRefresh}
            pwaIsUpdating={pwa.isUpdating}
            pwaError={pwa.errorMessage}
            onApplyPwaUpdate={() => void handleConfirmPwaUpdate()}
            onOpenProfile={() => setSheet({ type: 'profile' })}
            onExport={() => setSheet({ type: 'backupExport' })}
            onImport={(file, reset) => void handleImport(file, reset)}
            onSetupPin={() => {
              setPinMode('set1');
              setPinMessage(undefined);
              setGateMode('pin');
            }}
            onRemovePin={() => void handleRemovePin()}
          />
        )}

        <nav>
          <button
            type="button"
            className={tab === 'home' ? 'on' : ''}
            onClick={() => {
              setTab('home');
              window.scrollTo(0, 0);
            }}
          >
            <svg viewBox="0 0 24 24">
              <path d="M3 11l9-8 9 8v10h-6v-7H9v7H3z" />
            </svg>
            Accueil
          </button>

          <button
            type="button"
            className={tab === 'clients' ? 'on' : ''}
            onClick={() => {
              setTab('clients');
              window.scrollTo(0, 0);
            }}
          >
            <i
              className="mi"
              style={{ '--m': `url(${IC.clients})` } as CSSProperties}
            />
            Clients
          </button>

          <button
            type="button"
            className={tab === 'orders' ? 'on' : ''}
            onClick={() => {
              setTab('orders');
              window.scrollTo(0, 0);
            }}
          >
            <i
              className="mi"
              style={{ '--m': `url(${IC.orders})` } as CSSProperties}
            />
            Commandes
          </button>

          <button
            type="button"
            className={tab === 'payments' ? 'on' : ''}
            onClick={() => {
              setTab('payments');
              window.scrollTo(0, 0);
            }}
          >
            <svg viewBox="0 0 24 24">
              <rect x="2" y="6" width="20" height="12" rx="2" />
              <circle cx="12" cy="12" r="2.5" />
              <path d="M6 12h.01M18 12h.01" />
            </svg>
            Encaissements
          </button>

          <button
            type="button"
            className={tab === 'settings' ? 'on' : ''}
            onClick={() => {
              setTab('settings');
              window.scrollTo(0, 0);
            }}
          >
            <svg
              viewBox="0 0 24 24"
              width="23"
              height="23"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            Réglages
          </button>
        </nav>
      </div>

      {sheet?.type === 'profile' && (
        <ProfileSheet
          profile={profile}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onSave={handleSaveProfile}
          onToast={showToast}
        />
      )}

      {sheet?.type === 'backupExport' && (
        <BottomSheet onClose={() => setSheet(null)} isBusy={isSheetBusy}>
          <h2>Exporter une sauvegarde</h2>
          <small style={{ display: 'block', marginBottom: '12px' }}>
            Choisissez le format de sauvegarde à télécharger :
          </small>

          <div className="tpl-card">
            <div className="tpl-card-head">
              <b>Sauvegarde complète (avec photos)</b>
            </div>
            <small style={{ display: 'block', marginBottom: '10px' }}>
              Inclut clients, mesures, commandes, paiements, modèles
              personnalisés et toutes les photos de commandes.
            </small>
            <button
              type="button"
              className="btn"
              disabled={isSheetBusy}
              onClick={() => void handleExport('full')}
            >
              Exporter avec photos
            </button>
          </div>

          <div className="tpl-card" style={{ marginBottom: 0 }}>
            <div className="tpl-card-head">
              <b>Sauvegarde légère (sans photos)</b>
            </div>
            <small style={{ display: 'block', marginBottom: '10px' }}>
              Fichier plus léger et facile à partager sur WhatsApp ou Drive.
              Inclut vos modèles personnalisés, sans les photos.
            </small>
            <button
              type="button"
              className="btn s"
              disabled={isSheetBusy}
              onClick={() => void handleExport('light')}
            >
              Exporter sans photos
            </button>
          </div>
        </BottomSheet>
      )}

      {sheet?.type === 'clientForm' && (
        <ClientFormSheet
          key={activeClient?.id ?? 'new'}
          client={activeClient}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onSave={handleSaveClient}
        />
      )}

      {sheet?.type === 'clientDetail' && activeClient && (
        <ClientDetailSheet
          key={activeClient.id}
          client={activeClient}
          clients={data.clients}
          measures={data.measures}
          orders={data.orders}
          payments={data.payments}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onEditClient={(clientId) =>
            setSheet({ type: 'clientForm', clientId })
          }
          onDeleteClient={handleDeleteClient}
          onOpenMeasureForm={(clientId, measureId) =>
            setSheet({ type: 'measureForm', clientId, measureId })
          }
          onOpenOrderForm={(clientId) => handleOpenOrderForm(clientId)}
          onOpenOrderDetail={(orderId) =>
            setSheet({ type: 'orderDetail', orderId })
          }
        />
      )}

      {sheet?.type === 'measureForm' && (
        <MeasureFormSheet
          key={`${sheet.clientId}-${sheet.measureId ?? 'new'}`}
          clientId={sheet.clientId}
          measure={activeMeasure}
          customTemplates={measureTemplates}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onSave={handleSaveMeasure}
          onDelete={handleDeleteMeasure}
          onSaveTemplate={handleSaveMeasureTemplate}
          onDeleteTemplate={handleDeleteMeasureTemplate}
        />
      )}

      {sheet?.type === 'orderForm' && (
        <OrderFormSheet
          key={sheet.clientId ?? 'new'}
          clients={data.clients}
          initialClientId={sheet.clientId}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onSave={handleSaveOrder}
          onOpenClientForm={() => setSheet({ type: 'clientForm' })}
        />
      )}

      {sheet?.type === 'orderDetail' && activeOrder && (
        <OrderDetailSheet
          key={activeOrder.id}
          order={activeOrder}
          clients={data.clients}
          payments={data.payments}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onStatusChange={handleOrderStatusChange}
          onAddPayment={handleAddPayment}
          onDeletePayment={handleDeletePayment}
          onDeleteOrder={handleDeleteOrder}
          onToast={showToast}
          onConfirm={askConfirm}
        />
      )}

      {sheet?.type === 'paymentForm' && (
        <PaymentFormSheet
          clients={data.clients}
          orders={data.orders}
          payments={data.payments}
          isBusy={isSheetBusy}
          onClose={() => setSheet(null)}
          onAddPayment={handleAddPayment}
          onOpenNewOrder={() => handleOpenOrderForm()}
        />
      )}

      <SplashAndPinGate
        mode={gateMode}
        pinMode={pinMode}
        pinMessage={pinMessage}
        onSplashFinish={handleSplashFinish}
        onPinModeChange={(nextPinMode, message) => {
          setPinMode(nextPinMode);
          setPinMessage(message);
        }}
        onGateClose={() => setGateMode(null)}
        onPinSaved={() => {
          setHasPin(true);
          showToast('Code PIN enregistré.');
        }}
        onPinForgot={handlePinForgot}
        onStorageError={handleStorageError}
      />

      {pwa.needRefresh && !pwa.updateDismissed && !isUserBusy && (
        <div
          className="pwa-update-banner"
          role="status"
          aria-live="polite"
        >
          <div className="pwa-update-banner-text">
            <b>Nouvelle version disponible</b>
            <small>
              Mettez à jour Tailora sans perdre vos données locales.
            </small>
          </div>
          <div className="pwa-update-actions">
            <button
              type="button"
              className="btn s"
              disabled={pwa.isUpdating}
              onClick={pwa.dismissUpdateNotice}
            >
              Plus tard
            </button>
            <button
              type="button"
              className="btn"
              disabled={pwa.isUpdating}
              onClick={() => void handleConfirmPwaUpdate()}
            >
              {pwa.isUpdating ? 'Mise à jour...' : 'Mettre à jour'}
            </button>
          </div>
        </div>
      )}

      {toastMessage && <div className="toast-banner">{toastMessage}</div>}

      {confirmState && (
        <div className="ask-overlay">
          <div className="ask-box">
            <p>{confirmState.message}</p>
            <div className="two" style={{ margin: 0 }}>
              <button
                type="button"
                className="btn s"
                onClick={() => {
                  confirmState.resolve(false);
                  setConfirmState(null);
                }}
              >
                Annuler
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  confirmState.resolve(true);
                  setConfirmState(null);
                }}
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
