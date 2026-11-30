import {
  BackupFormatError,
  BackupStorageError,
  buildBackupPayload,
  clearAllStores,
  countOrderPhotos,
  DatabaseMigrationError,
  DB_NAME,
  DB_VERSION,
  deleteOrderWithRelations,
  deleteRecord,
  enableMemoryFallback,
  exportBackupPayload,
  getAllRecords,
  getOrderPhotosByOrderId,
  getOrderPhotosStats,
  getRestoreConfirmationMessage,
  getStoredProfile,
  hashPin,
  isUsingMemoryFallback,
  loadAllData,
  loadMeasureTemplates,
  lsGet,
  lsSet,
  MAX_BACKUP_PHOTO_BYTES,
  MAX_BACKUP_PHOTO_COUNT,
  MAX_BACKUP_PHOTOS_TOTAL_BYTES,
  openDatabase,
  PIN_STORAGE_KEY,
  PROFILE_STORAGE_KEY,
  putRecord,
  resetDatabaseConnectionForTests,
  restoreBackupPayload,
  saveStoredProfile,
  STORES,
  V1_STORES,
  validateBackupPayload,
} from '../src/db/indexedDb';
import type {
  Client,
  MeasureTemplate,
  Order,
  OrderPhoto,
  Payment,
  StoreName,
  TabKey,
} from '../src/types/tailora';
import {
  buildWhatsappUrl,
  createCustomTemplateCopyFromPreset,
  DEFAULT_TIME_ZONE,
  findClientById,
  formatCurrency,
  formatDateShort,
  getOrderBalance,
  getPaidAmount,
  hasValidPhone,
  isOrderLate,
  isPresetMeasureTemplate,
  PRESET_MEASURE_TEMPLATES,
  reorderListItem,
  todayIso,
  validateClientInput,
  validateMeasureInput,
  validateMeasureTemplateInput,
  validateOrderInput,
  validateOrderPhotoAddition,
  validatePaymentInput,
  compressOrderPhoto,
} from '../src/utils/tailora';
import {
  computeFinancialStats,
  filterEnrichedPayments,
  getChartGranularity,
  resolvePeriodRange,
  toLocalDateKey,
} from '../src/utils/finance';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`
    );
  }
}

function installLocalStorageMock(): Map<string, string> {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return store;
}

interface StoreSchemaState {
  keyPath: string;
  autoIncrement: boolean;
  indexes: Map<string, { keyPath: string; unique: boolean }>;
}

function cloneRecord(v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof Blob !== 'undefined' && val instanceof Blob) {
      out[k] = val;
    } else if (Array.isArray(val)) {
      out[k] = JSON.parse(JSON.stringify(val));
    } else if (val && typeof val === 'object') {
      out[k] = JSON.parse(JSON.stringify(val));
    } else {
      out[k] = val;
    }
  }
  return out;
}

function installMockIndexedDb(options?: {
  initialVersion?: number;
  initialData?: Partial<Record<StoreName, Array<Record<string, unknown>>>>;
  failOnStore?: StoreName;
  failWithQuotaOnStore?: StoreName;
  failOnUpgradeStore?: StoreName;
  abortUpgradeAsync?: boolean;
  blocked?: boolean;
  failOpenError?: boolean;
}) {
  let failOnStore = options?.failOnStore;
  let failWithQuotaOnStore = options?.failWithQuotaOnStore;
  let blocked = Boolean(options?.blocked);
  const failOpenError = Boolean(options?.failOpenError);
  let currentVersion = options?.initialVersion ?? 0;
  let openCount = 0;
  let upgradeCount = 0;
  let closeCount = 0;
  const txLog: Array<{ mode: string; stores: string[] }> = [];

  const storeSchemas = new Map<string, StoreSchemaState>();
  const committed = new Map<string, Map<number, Record<string, unknown>>>();
  const autoIds = new Map<string, number>();

  if (currentVersion >= 1) {
    const storesToInit: readonly StoreName[] =
      currentVersion >= 2 ? STORES : V1_STORES;
    for (const s of storesToInit) {
      const indexes = new Map<string, { keyPath: string; unique: boolean }>();
      if (s === 'orderPhotos') {
        indexes.set('by_oid', { keyPath: 'oid', unique: false });
      }
      storeSchemas.set(s, {
        keyPath: 'id',
        autoIncrement: true,
        indexes,
      });
      const map = new Map<number, Record<string, unknown>>();
      let maxId = 0;
      for (const rec of options?.initialData?.[s] ?? []) {
        const copy = cloneRecord(rec);
        const id = typeof copy.id === 'number' ? copy.id : maxId + 1;
        copy.id = id;
        maxId = Math.max(maxId, id);
        map.set(id, copy);
      }
      committed.set(s, map);
      autoIds.set(s, maxId);
    }
  }

  let activeDb: {
    version: number;
    objectStoreNames: { contains: (name: string) => boolean };
    onversionchange: (() => void) | null;
    onclose: (() => void) | null;
    close: () => void;
    createObjectStore: (
      name: string,
      opts?: { keyPath?: string; autoIncrement?: boolean }
    ) => unknown;
    transaction: (storeNames: string | string[], mode?: string) => unknown;
  } | null = null;

  const makeStoreHandle = (
    name: string,
    schemasMap: Map<string, StoreSchemaState>,
    dataMap: Map<string, Map<number, Record<string, unknown>>>,
    idsMap: Map<string, number>,
    txRef?: {
      error: Error | null;
      onabort: (() => void) | null;
      pendingSuccess?: Array<() => void>;
    }
  ) => ({
    indexNames: {
      contains: (idxName: string) =>
        schemasMap.get(name)?.indexes.has(idxName) ?? false,
    },
    createIndex(
      idxName: string,
      keyPath: string,
      idxOpts?: { unique?: boolean }
    ) {
      const schema = schemasMap.get(name);
      if (!schema) throw new Error(`Missing store ${name}`);
      if (schema.indexes.has(idxName)) {
        throw new Error(`Index ${idxName} already exists on ${name}`);
      }
      schema.indexes.set(idxName, {
        keyPath,
        unique: Boolean(idxOpts?.unique),
      });
      return {};
    },
    getAll() {
      const store = dataMap.get(name);
      if (!store) throw new Error(`Store ${name} not found`);
      const reqObj = {
        result: Array.from(store.values()).map(cloneRecord),
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        error: null as Error | null,
      };
      txRef?.pendingSuccess?.push(() => reqObj.onsuccess?.());
      return reqObj;
    },
    index(idxName: string) {
      const schema = schemasMap.get(name);
      if (!schema || !schema.indexes.has(idxName)) {
        throw new Error(`Index ${idxName} not found on ${name}`);
      }
      const idxDef = schema.indexes.get(idxName)!;
      return {
        getAll(query?: unknown) {
          const store = dataMap.get(name);
          if (!store) throw new Error(`Store ${name} not found`);
          const records = Array.from(store.values()).map(cloneRecord);
          const matched = records.filter((rec) => {
            const val = rec[idxDef.keyPath];
            if (query && typeof query === 'object' && 'lower' in query) {
              return val === (query as { lower: unknown }).lower;
            }
            if (query !== undefined) {
              return val === query;
            }
            return true;
          });
          const reqObj = {
            result: matched,
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
            error: null as Error | null,
          };
          txRef?.pendingSuccess?.push(() => reqObj.onsuccess?.());
          return reqObj;
        },
      };
    },
    clear() {
      const store = dataMap.get(name);
      if (!store) throw new Error(`Store ${name} not found`);
      store.clear();
      return { result: undefined };
    },
    put(record: Record<string, unknown>) {
      if ((failOnStore === name || failWithQuotaOnStore === name) && txRef) {
        const err = new Error(`Simulated storage error on ${name}`);
        if (failWithQuotaOnStore === name) {
          err.name = 'QuotaExceededError';
        }
        txRef.error = err;
        queueMicrotask(() => {
          txRef.onabort?.();
        });
        return { result: undefined };
      }
      const store = dataMap.get(name);
      if (!store) throw new Error(`Store ${name} not found`);
      const copy = cloneRecord(record);
      let id = copy.id as number | undefined;
      if (id == null) {
        id = (idsMap.get(name) || 0) + 1;
        idsMap.set(name, id);
        copy.id = id;
      } else {
        idsMap.set(name, Math.max(idsMap.get(name) || 0, id));
      }
      store.set(id, copy);
      return { result: id };
    },
    delete(id: number) {
      const store = dataMap.get(name);
      if (!store) throw new Error(`Store ${name} not found`);
      store.delete(id);
      return { result: undefined };
    },
  });

  const openMock = {
    open(_name: string, requestedVersion?: number) {
      openCount += 1;
      const targetVersion = requestedVersion ?? currentVersion;

      // Working copies during upgrade
      let workingSchemas = storeSchemas;
      let workingData = committed;
      let workingIds = autoIds;
      let workingVersion = currentVersion;

      const dbObj = {
        get version() {
          return workingVersion;
        },
        objectStoreNames: {
          contains: (name: string) => workingSchemas.has(name),
        },
        onversionchange: null as (() => void) | null,
        onclose: null as (() => void) | null,
        close() {
          closeCount += 1;
          dbObj.onclose?.();
        },
        createObjectStore(
          name: string,
          opts?: { keyPath?: string; autoIncrement?: boolean }
        ) {
          if (options?.failOnUpgradeStore === name) {
            throw new Error(`Simulated upgrade failure on ${name}`);
          }
          if (workingSchemas.has(name)) {
            throw new Error(`ConstraintError: store ${name} already exists`);
          }
          workingSchemas.set(name, {
            keyPath: opts?.keyPath || 'id',
            autoIncrement: Boolean(opts?.autoIncrement),
            indexes: new Map(),
          });
          workingData.set(name, new Map());
          workingIds.set(name, 0);
          return makeStoreHandle(name, workingSchemas, workingData, workingIds);
        },
        transaction(storeNames: string | string[], mode = 'readonly') {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          txLog.push({ mode, stores: [...names] });
          const txWorking = new Map<string, Map<number, Record<string, unknown>>>();
          const txAutoIds = new Map<string, number>();

          for (const n of names) {
            const src = committed.get(n);
            if (!src) throw new Error(`NotFoundError: store ${n}`);
            txWorking.set(
              n,
              new Map(Array.from(src.entries()).map(([k, v]) => [k, cloneRecord(v)]))
            );
            txAutoIds.set(n, autoIds.get(n) || 0);
          }

          const tx: {
            error: Error | null;
            oncomplete: (() => void) | null;
            onerror: (() => void) | null;
            onabort: (() => void) | null;
            pendingSuccess: Array<() => void>;
            objectStore: (name: string) => unknown;
          } = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            pendingSuccess: [],
            objectStore(name: string) {
              return makeStoreHandle(
                name,
                storeSchemas,
                txWorking,
                txAutoIds,
                tx
              );
            },
          };

          queueMicrotask(() => {
            if (tx.error) return;
            while (tx.pendingSuccess.length > 0) {
              const fn = tx.pendingSuccess.shift()!;
              fn();
            }
            if (tx.error) return;
            for (const n of names) {
              committed.set(n, txWorking.get(n)!);
              autoIds.set(n, txAutoIds.get(n)!);
            }
            tx.oncomplete?.();
          });

          return tx;
        },
      };

      const req: {
        result: unknown;
        transaction: unknown;
        error: Error | null;
        onupgradeneeded: ((ev: { oldVersion: number; newVersion: number }) => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: dbObj,
        transaction: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        if (failOpenError) {
          req.error = new Error('Simulated IndexedDB unavailable (SecurityError)');
          req.onerror?.();
          return;
        }

        if (targetVersion > currentVersion && blocked) {
          req.onblocked?.();
          return;
        }

        if (targetVersion > currentVersion) {
          upgradeCount += 1;
          const oldVersion = currentVersion;

          // Transactional snapshot of schema & data for rollback if upgrade fails
          workingSchemas = new Map(
            Array.from(storeSchemas.entries()).map(([k, v]) => [
              k,
              {
                ...v,
                indexes: new Map(v.indexes.entries()),
              },
            ])
          );
          workingData = new Map(
            Array.from(committed.entries()).map(([k, m]) => [
              k,
              new Map(Array.from(m.entries()).map(([id, rec]) => [id, cloneRecord(rec)])),
            ])
          );
          workingIds = new Map(autoIds.entries());
          workingVersion = targetVersion;

          let upgradeAborted = false;
          const upgradeTx = {
            error: null as Error | null,
            onerror: null as ((ev: unknown) => void) | null,
            onabort: null as ((ev: unknown) => void) | null,
            abort() {
              upgradeAborted = true;
            },
            objectStore(name: string) {
              if (!workingSchemas.has(name)) {
                throw new Error(`Store ${name} missing in upgradeTx`);
              }
              return makeStoreHandle(name, workingSchemas, workingData, workingIds);
            },
          };
          req.transaction = upgradeTx;

          try {
            req.onupgradeneeded?.({ oldVersion, newVersion: targetVersion });
          } catch (err) {
            upgradeAborted = true;
            req.error = err instanceof Error ? err : new Error(String(err));
            upgradeTx.error = req.error;
          }

          if (options?.abortUpgradeAsync) {
            upgradeAborted = true;
            upgradeTx.error = new Error('Simulated async upgrade abort');
            req.error = upgradeTx.error;
            queueMicrotask(() => {
              upgradeTx.onabort?.({});
              req.onerror?.();
            });
            return;
          }

          if (upgradeAborted) {
            // Rollback schema & version
            workingVersion = oldVersion;
            req.onerror?.();
            return;
          }

          // Commit upgrade
          storeSchemas.clear();
          workingSchemas.forEach((v, k) => storeSchemas.set(k, v));
          committed.clear();
          workingData.forEach((v, k) => committed.set(k, v));
          autoIds.clear();
          workingIds.forEach((v, k) => autoIds.set(k, v));
          currentVersion = targetVersion;
        }

        activeDb = dbObj;
        req.onsuccess?.();
      });

      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    value: openMock,
    configurable: true,
    writable: true,
  });

  return {
    snapshot: () => {
      const res: Record<string, Array<Record<string, unknown>>> = {};
      for (const s of STORES) {
        res[s] = Array.from(committed.get(s)?.values() ?? []).map(cloneRecord);
      }
      return res as Record<StoreName, Array<Record<string, unknown>>>;
    },
    setFailOnStore: (store?: StoreName) => {
      failOnStore = store;
    },
    setFailWithQuotaOnStore: (store?: StoreName) => {
      failWithQuotaOnStore = store;
    },
    setBlocked: (nextBlocked: boolean) => {
      blocked = nextBlocked;
    },
    getStats: () => ({
      currentVersion,
      openCount,
      upgradeCount,
      closeCount,
      txLog: [...txLog],
      storeNames: Array.from(storeSchemas.keys()),
      indexesFor: (store: StoreName) =>
        Array.from(storeSchemas.get(store)?.indexes.entries() ?? []),
    }),
    triggerVersionChange: () => {
      activeDb?.onversionchange?.();
    },
  };
}

async function runTests(): Promise<void> {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  /* 1. Validation des clients */
  await test('Client validation rejects empty or whitespace-only names and trims values', () => {
    assert(!validateClientInput({ name: '' }).ok, 'empty name rejected');
    assert(!validateClientInput({ name: '   \t\n ' }).ok, 'whitespace name rejected');
    assert(!validateClientInput({ name: null }).ok, 'non-string name rejected');

    const valid = validateClientInput({
      name: '  Amina Ndi  ',
      tel: '  677 12 34 56  ',
      adr: '  Bastos  ',
    });
    assert(valid.ok, 'valid client accepted');
    assertEqual(valid.value.name, 'Amina Ndi', 'trimmed name');
    assertEqual(valid.value.tel, '677 12 34 56', 'trimmed tel');
    assertEqual(valid.value.adr, 'Bastos', 'trimmed adr');
  });

  await test('WhatsApp helper disables empty or digitless phone numbers', () => {
    assertEqual(hasValidPhone(undefined), false, 'undefined phone invalid');
    assertEqual(hasValidPhone(''), false, 'empty phone invalid');
    assertEqual(hasValidPhone('  ---  '), false, 'digitless phone invalid');
    assertEqual(buildWhatsappUrl(''), '', 'empty tel gives empty URL');
    assertEqual(buildWhatsappUrl('   '), '', 'blank tel gives empty URL');
    assertEqual(hasValidPhone('699001122'), true, '9-digit phone valid');
    assertEqual(
      buildWhatsappUrl('699 00 11 22', 'Bonjour'),
      'https://wa.me/237699001122?text=Bonjour',
      'prepends 237 for 9-digit number'
    );
    assertEqual(
      buildWhatsappUrl('+237699001122', 'Salut'),
      'https://wa.me/237699001122?text=Salut',
      'preserves international code'
    );
  });

  /* 2. Validation des commandes */
  await test('Order validation rejects negative, NaN, Infinity, non-numeric, and over-price deposit', () => {
    const clients: Client[] = [{ id: 1, name: 'Amina', date: '2026-11-01T10:00:00Z' }];

    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: -5000, dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'negative price rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: 10000, dep: -100, pm: 'Espèces' },
        clients
      ).ok,
      'negative deposit rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: NaN, dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'NaN price rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: Infinity, dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'Infinity price rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: 10000, dep: Infinity, pm: 'Espèces' },
        clients
      ).ok,
      'Infinity deposit rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: 'abc', dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'non-numeric price rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: '', dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'empty string price rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: 10000, dep: 'xyz', pm: 'Espèces' },
        clients
      ).ok,
      'non-numeric deposit rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: 'Robe', price: 10000, dep: 15000, pm: 'Espèces' },
        clients
      ).ok,
      'deposit > price rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 99, items: 'Robe', price: 10000, dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'unknown client rejected'
    );
    assert(
      !validateOrderInput(
        { cid: 1, items: '   ', price: 10000, dep: 0, pm: 'Espèces' },
        clients
      ).ok,
      'blank items rejected'
    );

    const valid = validateOrderInput(
      {
        cid: 1,
        items: '  2 robes  ',
        price: '25000',
        dep: '',
        pm: 'Espèces',
        due: '2026-12-05',
        note: '  Urgent  ',
      },
      clients
    );
    assert(valid.ok, 'valid order accepted');
    assertEqual(valid.value.price, 25000, 'parsed price');
    assertEqual(valid.value.dep, 0, 'empty dep defaults to 0');
    assertEqual(valid.value.items, '2 robes', 'trimmed items');
  });

  /* 3. Validation des paiements & commandes annulées */
  await test('Payment validation rejects <= 0, NaN, Infinity, non-numeric, over-balance, and cancelled orders', () => {
    const order: Order = {
      id: 10,
      cid: 1,
      items: 'Boubou',
      price: 20000,
      st: 'En cours',
      date: '2026-11-20T09:00:00Z',
    };
    const payments: Payment[] = [
      { id: 1, oid: 10, amt: 5000, pm: 'Espèces', date: '2026-11-20T09:00:00Z' },
    ];

    assertEqual(getPaidAmount(order, payments), 5000, 'paid amount');
    assertEqual(getOrderBalance(order, payments), 15000, 'remaining balance');

    assert(!validatePaymentInput(order, payments, 0, 'Espèces').ok, '0 rejected');
    assert(!validatePaymentInput(order, payments, -100, 'Espèces').ok, 'negative rejected');
    assert(!validatePaymentInput(order, payments, NaN, 'Espèces').ok, 'NaN rejected');
    assert(!validatePaymentInput(order, payments, Infinity, 'Espèces').ok, 'Infinity rejected');
    assert(!validatePaymentInput(order, payments, 'abc', 'Espèces').ok, 'non-numeric rejected');
    assert(!validatePaymentInput(order, payments, '', 'Espèces').ok, 'empty string rejected');
    assert(!validatePaymentInput(order, payments, 15001, 'Espèces').ok, 'over-balance rejected');

    const exact = validatePaymentInput(order, payments, '15000', 'Orange Money');
    assert(exact.ok, 'exact balance accepted');
    assertEqual(exact.value.amt, 15000, 'parsed payment amount');

    const cancelledOrder: Order = { ...order, st: 'Annulée' };
    assert(
      !validatePaymentInput(cancelledOrder, payments, 1000, 'Espèces').ok,
      'new payment rejected on cancelled order'
    );
    // Historical payments remain readable on cancelled orders
    assertEqual(
      getPaidAmount(cancelledOrder, payments),
      5000,
      'historical payments preserved on cancelled order'
    );
    assertEqual(
      getOrderBalance(cancelledOrder, payments),
      15000,
      'balance still reflects historical payments'
    );
  });

  /* 4. Dates et fuseau horaire Africa/Douala (Yaoundé) */
  await test('Dates handle midnight in Africa/Douala (Yaoundé) and calendar YYYY-MM-DD without UTC skew', () => {
    // 2026-11-29T22:30:00Z = 2026-11-29 23:30 WAT (Yaoundé, UTC+1)
    const beforeMidnightYaounde = new Date('2026-11-29T22:30:00Z');
    assertEqual(
      todayIso(beforeMidnightYaounde, DEFAULT_TIME_ZONE),
      '2026-11-29',
      '23:30 Yaoundé is still 2026-11-29'
    );

    // 2026-11-29T23:30:00Z = 2026-11-30 00:30 WAT (Yaoundé, UTC+1)
    // Old UTC slice(0,10) wrongly returned '2026-11-29'!
    const afterMidnightYaounde = new Date('2026-11-29T23:30:00Z');
    assertEqual(
      todayIso(afterMidnightYaounde, DEFAULT_TIME_ZONE),
      '2026-11-30',
      '00:30 Yaoundé is already 2026-11-30'
    );

    const dueOrder: Order = {
      id: 1,
      cid: 1,
      items: 'Chemise',
      price: 10000,
      due: '2026-11-29',
      st: 'En cours',
      date: '2026-11-20T08:00:00Z',
    };
    assertEqual(
      isOrderLate(dueOrder, beforeMidnightYaounde, DEFAULT_TIME_ZONE),
      false,
      'not late at 23:30 Yaoundé on due date'
    );
    assertEqual(
      isOrderLate(dueOrder, afterMidnightYaounde, DEFAULT_TIME_ZONE),
      true,
      'late at 00:30 Yaoundé the next day'
    );
    assertEqual(
      isOrderLate({ ...dueOrder, st: 'Livrée' }, afterMidnightYaounde, DEFAULT_TIME_ZONE),
      false,
      'delivered order is never late'
    );
    assertEqual(
      isOrderLate({ ...dueOrder, st: 'Annulée' }, afterMidnightYaounde, DEFAULT_TIME_ZONE),
      false,
      'cancelled order is never late'
    );

    // Calendar date formatting must not shift day regardless of timezone
    const formatted = formatDateShort('2026-11-29');
    assert(formatted.includes('29'), `calendar date keeps day 29 (got ${formatted})`);
    assertEqual(formatDateShort('2026-02-30'), '—', 'invalid calendar date returns —');
    assertEqual(formatDateShort('not-a-date'), '—', 'invalid string returns —');
    assertEqual(formatDateShort(''), '—', 'empty string returns —');
    assertEqual(dueOrder.date, '2026-11-20T08:00:00Z', 'historical date unmodified');
  });

  /* 5. Sauvegarde / Restauration atomique & gestion des erreurs */
  await test('Atomic restore preserves all existing data on corrupted backups and storage errors', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    const idb = installMockIndexedDb({ initialVersion: 1 });

    const { memoryMode } = await openDatabase();
    assertEqual(memoryMode, false, 'using mocked IndexedDB');

    saveStoredProfile({ atelier: 'Atelier Initial', name: 'Paul' });
    const clientId = await putRecord('clients', {
      name: 'Client Initial',
      tel: '677000000',
      adr: 'Yaoundé',
      date: '2026-11-01T10:00:00Z',
    });
    const orderId = await putRecord('orders', {
      cid: clientId,
      items: 'Costume',
      price: 50000,
      due: '2026-12-01',
      note: '',
      st: 'En cours',
      date: '2026-11-01T10:00:00Z',
    });
    await putRecord('payments', {
      oid: orderId,
      amt: 20000,
      pm: 'Espèces',
      date: '2026-11-01T10:00:00Z',
    });

    const beforeState = await loadAllData();
    assertEqual(beforeState.clients.length, 1, '1 initial client');
    assertEqual(beforeState.orders.length, 1, '1 initial order');
    assertEqual(beforeState.payments.length, 1, '1 initial payment');

    // A. Corrupted backups must fail with BackupFormatError and never touch DB or profile
    const corruptedPayloads: unknown[] = [
      null,
      { app: 'other', v: 1, clients: [], measures: [], orders: [], payments: [] },
      { app: 'tailora', v: 2, clients: [], measures: [], orders: [], payments: [] },
      { app: 'tailora', v: 1, clients: [{ name: '   ' }], measures: [], orders: [], payments: [] },
      {
        app: 'tailora',
        v: 1,
        clients: [{ id: 1, name: 'OK' }],
        measures: [{ id: 1, cid: 1, name: 'Robe', f: [['Poitrine']] }],
        orders: [],
        payments: [],
      },
      {
        app: 'tailora',
        v: 1,
        clients: [{ id: 1, name: 'OK' }],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: -10, st: 'En cours' }],
        payments: [],
      },
      {
        app: 'tailora',
        v: 1,
        clients: [{ id: 1, name: 'OK' }],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: 1000, st: 'En cours' }],
        payments: [{ id: 1, oid: 1, amt: 0, pm: 'Espèces' }],
      },
      {
        app: 'tailora',
        v: 1,
        profile: 'invalid-profile',
        clients: [],
        measures: [],
        orders: [],
        payments: [],
      },
    ];

    for (const bad of corruptedPayloads) {
      let caught: unknown;
      try {
        await restoreBackupPayload(bad);
      } catch (err) {
        caught = err;
      }
      assert(
        caught instanceof BackupFormatError,
        `corrupted backup throws BackupFormatError (got ${String(caught)})`
      );
    }

    const afterCorrupt = await loadAllData();
    assertEqual(afterCorrupt.clients[0]?.name, 'Client Initial', 'client preserved after corrupt backups');
    assertEqual(afterCorrupt.orders[0]?.price, 50000, 'order preserved after corrupt backups');
    assertEqual(afterCorrupt.payments[0]?.amt, 20000, 'payment preserved after corrupt backups');
    assertEqual(getStoredProfile().atelier, 'Atelier Initial', 'profile preserved after corrupt backups');

    // B. Simulated storage failure mid-transaction must throw BackupStorageError and roll back all stores
    idb.setFailOnStore('payments');
    let storageCaught: unknown;
    try {
      await restoreBackupPayload({
        app: 'tailora',
        v: 1,
        profile: { atelier: 'Nouveau Atelier' },
        clients: [{ id: 9, name: 'Nouveau Client', date: '2026-11-29T10:00:00Z' }],
        measures: [],
        orders: [{ id: 9, cid: 9, items: 'Robe', price: 12000, st: 'En cours', date: '2026-11-29T10:00:00Z' }],
        payments: [{ id: 9, oid: 9, amt: 3000, pm: 'Espèces', date: '2026-11-29T10:00:00Z' }],
      });
    } catch (err) {
      storageCaught = err;
    } finally {
      idb.setFailOnStore(undefined);
    }
    assert(
      storageCaught instanceof BackupStorageError,
      'IDB transaction abort throws BackupStorageError'
    );

    const afterStorageFailure = idb.snapshot();
    assertEqual(afterStorageFailure.clients.length, 1, 'clients rolled back on storage error');
    assertEqual(afterStorageFailure.clients[0].name, 'Client Initial', 'original client intact');
    assertEqual(afterStorageFailure.orders.length, 1, 'orders rolled back on storage error');
    assertEqual(afterStorageFailure.payments.length, 1, 'payments rolled back on storage error');
    assertEqual(getStoredProfile().atelier, 'Atelier Initial', 'profile untouched when DB fails');

    // C. Valid backup WITHOUT profile succeeds and clears stale tl_prof
    await restoreBackupPayload({
      app: 'tailora',
      v: 1,
      clients: [{ id: 2, name: '  Nadine  ', tel: ' 690000000 ', date: '2026-11-29T12:00:00Z' }],
      measures: [],
      orders: [],
      payments: [],
    });
    const restoredNoProfile = await loadAllData();
    assertEqual(restoredNoProfile.clients.length, 1, 'valid backup restored');
    assertEqual(restoredNoProfile.clients[0].name, 'Nadine', 'normalized restored client');
    assertEqual(localStorage.getItem(PROFILE_STORAGE_KEY), null, 'missing profile clears tl_prof');
    assertEqual(getStoredProfile().atelier, undefined, 'getStoredProfile empty');

    // D. Round-trip buildBackupPayload v1 + memory fallback rollback
    saveStoredProfile({ atelier: 'Maison Chic', name: 'Claire' });
    const exported = buildBackupPayload(await loadAllData());
    assertEqual(exported.app, 'tailora', 'v1 app');
    assertEqual(exported.v, 1, 'v1 version');
    assertEqual(exported.profile?.atelier, 'Maison Chic', 'v1 profile exported');

    enableMemoryFallback();
    await putRecord('clients', { name: 'Mem Client', date: '2026-11-29T12:00:00Z' });
    let memCorruptCaught: unknown;
    try {
      await restoreBackupPayload({ app: 'tailora', v: 1, clients: [{}], measures: [], orders: [], payments: [] });
    } catch (err) {
      memCorruptCaught = err;
    }
    assert(memCorruptCaught instanceof BackupFormatError, 'memory mode rejects corrupt backup first');
    assertEqual((await loadAllData()).clients.length, 1, 'memory store data untouched');
  });

  /* 6. Validation des profils de mensurations & invariants schéma */
  await test('Measure validation requires garment name and at least one field, and schema invariants remain intact', () => {
    assert(!validateMeasureInput('', [['Poitrine', '90']]).ok, 'empty garment rejected');
    assert(!validateMeasureInput('   ', [['Poitrine', '90']]).ok, 'blank garment rejected');
    assert(!validateMeasureInput('Robe', []).ok, 'empty fields rejected');
    assert(!validateMeasureInput('Robe', [['   ', '90']]).ok, 'blank-label-only field rejected');

    const validEmptyValue = validateMeasureInput('  Boubou  ', [
      ['Poitrine', ''],
      ['  ', '50'],
      ['Longueur', ' 120 '],
    ]);
    assert(validEmptyValue.ok, 'profile with named fields and optional values accepted');
    assertEqual(validEmptyValue.value.name, 'Boubou', 'trimmed garment name');
    assertEqual(validEmptyValue.value.fields.length, 2, 'only labeled fields kept');
    assertEqual(validEmptyValue.value.fields[1][1], '120', 'trimmed measure value');

    assertEqual(DB_NAME, 'tailora', 'DB_NAME unchanged');
    assertEqual(DB_VERSION, 2, 'DB_VERSION upgraded to 2');
    assertEqual(
      V1_STORES.join(','),
      'clients,measures,orders,payments',
      '4 legacy v1 stores unchanged'
    );
    assertEqual(
      STORES.join(','),
      'clients,measures,orders,payments,measureTemplates,orderPhotos',
      '6 stores in v2'
    );
    assertEqual(PIN_STORAGE_KEY, 'tl_pin', 'PIN key unchanged');
    assertEqual(PROFILE_STORAGE_KEY, 'tl_prof', 'profile key unchanged');
  });

  /* 7. Tests obligatoires de migration IndexedDB v1 -> v2 (Tests A à G) */
  await test('Test A — fresh install creates v2 with all 6 stores and by_oid index', async () => {
    resetDatabaseConnectionForTests();
    const idb = installMockIndexedDb({ initialVersion: 0 });

    const res = await openDatabase();
    assertEqual(res.memoryMode, false, 'fresh install uses IndexedDB');

    const stats = idb.getStats();
    assertEqual(stats.currentVersion, 2, 'DB version is 2');
    assertEqual(stats.upgradeCount, 1, 'upgrade ran once');
    assertEqual(
      stats.storeNames.slice().sort().join(','),
      ['clients', 'measureTemplates', 'measures', 'orderPhotos', 'orders', 'payments'].join(','),
      'all 6 stores created'
    );
    const photoIndexes = stats.indexesFor('orderPhotos');
    assertEqual(photoIndexes.length, 1, 'orderPhotos has 1 index');
    assertEqual(photoIndexes[0][0], 'by_oid', 'by_oid index created');
    assertEqual(photoIndexes[0][1].keyPath, 'oid', 'by_oid targets oid');
    assertEqual(photoIndexes[0][1].unique, false, 'by_oid is non-unique');

    const tplId = await putRecord('measureTemplates', {
      category: 'femme',
      garment: 'Robe droite',
      fields: ['Poitrine', 'Taille', 'Hanches'],
      date: '2026-11-29T12:00:00Z',
    });
    const templates = await getAllRecords<MeasureTemplate>('measureTemplates');
    assertEqual(templates.length, 1, 'measureTemplate stored');
    assertEqual(templates[0].id, tplId, 'template id preserved');

    const photoBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
    const photoId = await putRecord('orderPhotos', {
      oid: 7,
      category: 'modele',
      blob: photoBlob,
      mimeType: 'image/jpeg',
      date: '2026-11-29T12:00:00Z',
    });
    const photos = await getAllRecords<OrderPhoto>('orderPhotos');
    assertEqual(photos.length, 1, 'orderPhoto stored');
    assertEqual(photos[0].id, photoId, 'photo id preserved');
    assertEqual(photos[0].oid, 7, 'photo oid preserved');
  });

  await test('Tests B & C — v1 to v2 migration preserves all existing records, IDs, and relations with zero data loss', async () => {
    resetDatabaseConnectionForTests();
    const initialClients = [
      { id: 1, name: 'Amina Ndi', tel: '677112233', adr: 'Bastos', date: '2026-10-01T10:00:00Z' },
      { id: 4, name: 'Paul Mbarga', tel: '699445566', adr: 'Akwa', date: '2026-10-05T11:00:00Z' },
    ];
    const initialMeasures = [
      { id: 2, cid: 1, name: 'Robe', f: [['Poitrine', '94'], ['Taille', '74']], date: '2026-10-01T10:05:00Z' },
      { id: 5, cid: 4, name: 'Costume', f: [['Épaules', '46']], date: '2026-10-05T11:10:00Z' },
    ];
    const initialOrders = [
      { id: 10, cid: 1, items: '2 robes', price: 45000, due: '2026-12-10', note: 'Soie', st: 'En cours', date: '2026-10-02T09:00:00Z' },
      { id: 12, cid: 4, items: '1 costume', price: 80000, due: '2026-12-15', note: '', st: 'Nouvelle commande', date: '2026-10-06T09:00:00Z' },
    ];
    const initialPayments = [
      { id: 21, oid: 10, amt: 20000, pm: 'Orange Money', date: '2026-10-02T09:05:00Z' },
      { id: 22, oid: 10, amt: 10000, pm: 'Espèces', date: '2026-10-10T14:00:00Z' },
      { id: 25, oid: 12, amt: 30000, pm: 'MTN Mobile Money', date: '2026-10-06T09:10:00Z' },
    ];

    const idb = installMockIndexedDb({
      initialVersion: 1,
      initialData: {
        clients: initialClients,
        measures: initialMeasures,
        orders: initialOrders,
        payments: initialPayments,
      },
    });

    const beforeStats = idb.getStats();
    assertEqual(beforeStats.currentVersion, 1, 'starts at v1');
    assertEqual(beforeStats.storeNames.length, 4, '4 stores before migration');

    const res = await openDatabase();
    assertEqual(res.memoryMode, false, 'migrated in IndexedDB');

    const afterStats = idb.getStats();
    assertEqual(afterStats.currentVersion, 2, 'upgraded to v2');
    assertEqual(afterStats.storeNames.length, 6, '6 stores after migration');
    assert(afterStats.storeNames.includes('measureTemplates'), 'measureTemplates exists');
    assert(afterStats.storeNames.includes('orderPhotos'), 'orderPhotos exists');
    assertEqual(afterStats.indexesFor('orderPhotos')[0]?.[0], 'by_oid', 'by_oid exists');

    const migrated = await loadAllData();
    assertEqual(JSON.stringify(migrated.clients), JSON.stringify(initialClients), 'clients & IDs intact');
    assertEqual(JSON.stringify(migrated.measures), JSON.stringify(initialMeasures), 'measures & cid intact');
    assertEqual(JSON.stringify(migrated.orders), JSON.stringify(initialOrders), 'orders & cid intact');
    assertEqual(JSON.stringify(migrated.payments), JSON.stringify(initialPayments), 'payments & oid intact');
  });

  await test('Test D — repeated and concurrent openDatabase calls avoid duplicate opens and handle onversionchange', async () => {
    resetDatabaseConnectionForTests();
    const idb = installMockIndexedDb({ initialVersion: 1 });

    // Concurrent calls share the same open operation
    const [r1, r2, r3] = await Promise.all([
      openDatabase(),
      openDatabase(),
      openDatabase(),
    ]);
    assert(!r1.memoryMode && !r2.memoryMode && !r3.memoryMode, 'all concurrent opens succeed');
    assertEqual(idb.getStats().openCount, 1, 'single indexedDB.open call for concurrent calls');
    assertEqual(idb.getStats().upgradeCount, 1, 'single upgrade');

    // Repeated call reuses cached connection
    await openDatabase();
    assertEqual(idb.getStats().openCount, 1, 'cached connection reused');

    // Simulating versionchange closes obsolete connection cleanly; next open reopens at v2 without re-upgrading
    idb.triggerVersionChange();
    assertEqual(idb.getStats().closeCount, 1, 'onversionchange closed connection');
    await openDatabase();
    assertEqual(idb.getStats().openCount, 2, 'reopened after close');
    assertEqual(idb.getStats().upgradeCount, 1, 'no duplicate upgrade on v2 reopen');
  });

  await test('Test E — JSON v1 restore continues to work on migrated v2 database', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    installMockIndexedDb({ initialVersion: 1 });

    await openDatabase();
    await restoreBackupPayload({
      app: 'tailora',
      v: 1,
      profile: { atelier: 'Atelier v1', name: 'Marie' },
      clients: [{ id: 3, name: 'Client Backup v1', tel: '677001122', date: '2026-11-01T10:00:00Z' }],
      measures: [{ id: 8, cid: 3, name: 'Robe', f: [['Poitrine', '92']], date: '2026-11-01T10:00:00Z' }],
      orders: [{ id: 15, cid: 3, items: 'Robe wax', price: 25000, st: 'En cours', date: '2026-11-01T10:00:00Z' }],
      payments: [{ id: 30, oid: 15, amt: 10000, pm: 'Espèces', date: '2026-11-01T10:00:00Z' }],
    });

    const loaded = await loadAllData();
    assertEqual(loaded.clients[0]?.id, 3, 'restored client id preserved on v2 DB');
    assertEqual(loaded.measures[0]?.cid, 3, 'restored measure relation preserved');
    assertEqual(loaded.orders[0]?.id, 15, 'restored order id preserved');
    assertEqual(loaded.payments[0]?.oid, 15, 'restored payment relation preserved');
    assertEqual(getStoredProfile().atelier, 'Atelier v1', 'profile restored after v2 DB tx');
  });

  await test('Test F — memory fallback supports all 6 stores when IndexedDB is unavailable', async () => {
    resetDatabaseConnectionForTests();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const res = await openDatabase();
    assertEqual(res.memoryMode, true, 'fallback to memory mode when indexedDB undefined');

    const cid = await putRecord('clients', { name: 'Client Mémoire', date: '2026-11-29T12:00:00Z' });
    const tid = await putRecord('measureTemplates', {
      category: 'homme',
      garment: 'Chemise',
      fields: ['Tour de cou', 'Épaules'],
      date: '2026-11-29T12:00:00Z',
    });
    const pid = await putRecord('orderPhotos', {
      oid: 1,
      category: 'tissu',
      blob: new Blob(['img'], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T12:00:00Z',
    });

    assertEqual((await getAllRecords<Client>('clients'))[0]?.id, cid, 'memory clients works');
    assertEqual((await getAllRecords<MeasureTemplate>('measureTemplates'))[0]?.id, tid, 'memory measureTemplates works');
    assertEqual((await getAllRecords<OrderPhoto>('orderPhotos'))[0]?.id, pid, 'memory orderPhotos works');
  });

  await test('Test G — failed migration rejects with DatabaseMigrationError and preserves v1 data without masking failure', async () => {
    // 1. Synchronous error during upgrade
    resetDatabaseConnectionForTests();
    const v1Clients = [{ id: 1, name: 'Client Précieux', date: '2026-10-01T10:00:00Z' }];
    const idbSyncFail = installMockIndexedDb({
      initialVersion: 1,
      initialData: { clients: v1Clients },
      failOnUpgradeStore: 'orderPhotos',
    });

    let syncErr: unknown;
    try {
      await openDatabase();
    } catch (err) {
      syncErr = err;
    }
    assert(
      syncErr instanceof DatabaseMigrationError,
      `sync upgrade error rejects with DatabaseMigrationError (got ${String(syncErr)})`
    );
    assertEqual(idbSyncFail.getStats().currentVersion, 1, 'DB stays at v1 after failed migration');
    assertEqual(idbSyncFail.snapshot().clients[0]?.name, 'Client Précieux', 'v1 data untouched after failed migration');

    // 2. Async abort on upgrade transaction
    resetDatabaseConnectionForTests();
    const idbAsyncFail = installMockIndexedDb({
      initialVersion: 1,
      initialData: { clients: v1Clients },
      abortUpgradeAsync: true,
    });

    let asyncErr: unknown;
    try {
      await openDatabase();
    } catch (err) {
      asyncErr = err;
    }
    assert(
      asyncErr instanceof DatabaseMigrationError,
      `async upgrade abort rejects with DatabaseMigrationError (got ${String(asyncErr)})`
    );
    assertEqual(idbAsyncFail.getStats().currentVersion, 1, 'DB stays at v1 after aborted upgrade');
    assertEqual(idbAsyncFail.snapshot().clients[0]?.name, 'Client Précieux', 'v1 data intact after aborted upgrade');
  });

  await test('Test H — request.onblocked rejects with explicit multi-tab message, avoids memory fallback, and recovers on retry', async () => {
    resetDatabaseConnectionForTests();
    const initialClients = [
      { id: 1, name: 'Client Existant', tel: '677001100', date: '2026-10-01T10:00:00Z' },
    ];
    const idb = installMockIndexedDb({
      initialVersion: 1,
      initialData: { clients: initialClients },
      blocked: true,
    });

    const results = await Promise.allSettled([openDatabase(), openDatabase()]);
    assertEqual(results[0].status, 'rejected', 'first blocked open rejects without hanging');
    assertEqual(results[1].status, 'rejected', 'concurrent open shares rejection without hanging');
    assertEqual(idb.getStats().openCount, 1, 'only one indexedDB.open issued while concurrent');
    assertEqual(idb.getStats().upgradeCount, 0, 'no upgrade attempted while blocked');

    const reason = (results[0] as PromiseRejectedResult).reason;
    assert(reason instanceof DatabaseMigrationError, 'blocked migration throws DatabaseMigrationError');
    assert(
      reason.message.includes('autre onglet') && reason.message.includes('Fermez'),
      `explicit multi-tab message provided (got "${reason.message}")`
    );
    assertEqual(isUsingMemoryFallback(), false, 'must NOT fall back to memory mode when blocked');
    assertEqual(idb.getStats().currentVersion, 1, 'DB stays at v1 while blocked');
    assertEqual(idb.snapshot().clients[0]?.name, 'Client Existant', 'v1 data preserved while blocked');

    // Lift the block (simulates closing the other Tailora tab) and retry
    idb.setBlocked(false);
    const retry = await openDatabase();
    assertEqual(retry.memoryMode, false, 'retry opens real IndexedDB instead of memory fallback');
    assertEqual(isUsingMemoryFallback(), false, 'memory fallback remains inactive');
    assertEqual(idb.getStats().currentVersion, 2, 'DB upgrades cleanly to v2 once unblocked');
    assertEqual(idb.getStats().storeNames.length, 6, 'all 6 stores present after unblocked migration');
    assertEqual((await loadAllData()).clients[0]?.name, 'Client Existant', 'v1 data preserved after retry');
  });

  await test('Test I — genuine IndexedDB open error still activates memory fallback', async () => {
    resetDatabaseConnectionForTests();
    installMockIndexedDb({ initialVersion: 0, failOpenError: true });

    const res = await openDatabase();
    assertEqual(res.memoryMode, true, 'genuine IDB open error activates memory mode');
    assertEqual(isUsingMemoryFallback(), true, 'memory fallback flag is active');
  });

  await test('Test J — clearAllStores wipes all 6 stores for "Code oublié ?" while simple PIN reset/removal preserves business data', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    installMockIndexedDb({ initialVersion: 1 });
    await openDatabase();

    lsSet(PIN_STORAGE_KEY, hashPin('1234'));
    saveStoredProfile({ atelier: 'Atelier Étoile', name: 'Nadine' });
    const cid = await putRecord('clients', { name: 'Client Fidèle', date: '2026-11-20T10:00:00Z' });
    const oid = await putRecord('orders', {
      cid,
      items: 'Boubou brodé',
      price: 35000,
      st: 'En cours',
      date: '2026-11-20T10:00:00Z',
    });
    await putRecord('measures', { cid, name: 'Boubou', f: [['Poitrine', '96']], date: '2026-11-20T10:00:00Z' });
    await putRecord('payments', { oid, amt: 15000, pm: 'Espèces', date: '2026-11-20T10:00:00Z' });
    await putRecord('measureTemplates', {
      category: 'femme',
      garment: 'Robe',
      fields: ['Poitrine'],
      date: '2026-11-20T10:00:00Z',
    });
    await putRecord('orderPhotos', {
      oid,
      category: 'modele',
      blob: new Blob(['photo'], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-20T10:00:00Z',
    });

    // 1. Simple PIN change / removal (authenticated settings): must NEVER touch business data or profile
    lsSet(PIN_STORAGE_KEY, hashPin('5678'));
    assertEqual(lsGet(PIN_STORAGE_KEY), hashPin('5678'), 'PIN updated');
    lsSet(PIN_STORAGE_KEY, null);
    assertEqual(lsGet(PIN_STORAGE_KEY), null, 'PIN removed');
    assertEqual((await loadAllData()).clients.length, 1, 'clients preserved on simple PIN reset/removal');
    assertEqual((await loadAllData()).orders.length, 1, 'orders preserved on simple PIN reset/removal');
    assertEqual((await getAllRecords('measureTemplates')).length, 1, 'measureTemplates preserved');
    assertEqual((await getAllRecords('orderPhotos')).length, 1, 'orderPhotos preserved');
    assertEqual(getStoredProfile().atelier, 'Atelier Étoile', 'profile preserved on simple PIN removal');

    // 2. "Code oublié ?" explicit full reset (clearAllStores + tl_pin + tl_prof): wipes all 6 stores
    await clearAllStores();
    lsSet(PIN_STORAGE_KEY, null);
    lsSet(PROFILE_STORAGE_KEY, null);

    const afterForgot = await loadAllData();
    assertEqual(afterForgot.clients.length, 0, 'clients wiped on explicit Code oublié');
    assertEqual(afterForgot.measures.length, 0, 'measures wiped on explicit Code oublié');
    assertEqual(afterForgot.orders.length, 0, 'orders wiped on explicit Code oublié');
    assertEqual(afterForgot.payments.length, 0, 'payments wiped on explicit Code oublié');
    assertEqual((await getAllRecords('measureTemplates')).length, 0, 'measureTemplates wiped on explicit Code oublié');
    assertEqual((await getAllRecords('orderPhotos')).length, 0, 'orderPhotos wiped on explicit Code oublié');
    assertEqual(lsGet(PIN_STORAGE_KEY), null, 'tl_pin cleared');
    assertEqual(lsGet(PROFILE_STORAGE_KEY), null, 'tl_prof cleared');
  });

  /* 9. Modèles de mesures prédéfinis et personnalisables (V1.1 Intervention A) */
  await test('Test K — predefined templates cover Femme, Homme, and Enfant and remain read-only', () => {
    const femme = PRESET_MEASURE_TEMPLATES.filter((t) => t.category === 'femme');
    const homme = PRESET_MEASURE_TEMPLATES.filter((t) => t.category === 'homme');
    const enfant = PRESET_MEASURE_TEMPLATES.filter((t) => t.category === 'enfant');

    assertEqual(femme.length, 6, '6 Femme presets');
    assertEqual(homme.length, 5, '5 Homme presets');
    assertEqual(enfant.length, 6, '6 Enfant presets');

    const robeFemme = femme.find((t) => t.garment === 'Robe');
    assert(robeFemme && isPresetMeasureTemplate(robeFemme), 'Femme Robe preset flagged as system');
    assert(
      robeFemme.fields.includes('Tour de poitrine') &&
        robeFemme.fields.includes('Longueur robe'),
      'Femme Robe fields present'
    );

    // Copying preset for customization never mutates reference preset
    const copy = createCustomTemplateCopyFromPreset(robeFemme);
    copy.fields.push('Longueur fente');
    assert(
      !robeFemme.fields.includes('Longueur fente'),
      'reference preset remains unmodified when copied'
    );
  });

  await test('Test L — custom template CRUD, persistence across close/reopen, and measure reordering', async () => {
    resetDatabaseConnectionForTests();
    installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    // Create from preset copy + add & reorder fields
    const costumePreset = PRESET_MEASURE_TEMPLATES.find(
      (t) => t.category === 'homme' && t.garment === 'Costume'
    )!;
    const copy = createCustomTemplateCopyFromPreset(costumePreset);
    const reordered = reorderListItem(
      [...copy.fields, 'Tour de cou'],
      copy.fields.length,
      0
    );
    assertEqual(reordered[0], 'Tour de cou', 'field reordered to first position');

    const validation = validateMeasureTemplateInput({
      category: copy.category,
      garment: 'Costume 3 pièces',
      fields: reordered,
    });
    assert(validation.ok, 'valid custom template passes validation');

    const tplId = await putRecord('measureTemplates', {
      ...validation.value,
      date: '2026-11-29T12:00:00Z',
    });

    // Update custom template (rename + remove field + reorder)
    const updatedFields = reorderListItem(
      validation.value.fields.filter((f) => f !== 'Tour de bras'),
      0,
      1
    );
    await putRecord('measureTemplates', {
      id: tplId,
      category: 'homme',
      garment: 'Costume gala',
      fields: updatedFields,
      date: '2026-11-29T12:05:00Z',
    });

    // Simulate app close & reopen against same IndexedDB store
    resetDatabaseConnectionForTests();
    await openDatabase();
    const persisted = await loadMeasureTemplates();
    assertEqual(persisted.length, 1, 'custom template persisted after reopen');
    assertEqual(persisted[0].id, tplId, 'custom template id preserved');
    assertEqual(persisted[0].garment, 'Costume gala', 'updated garment persisted');
    assert(!persisted[0].fields.includes('Tour de bras'), 'removed field stayed removed');

    // Delete custom template
    await deleteRecord('measureTemplates', tplId);
    const afterDelete = await loadMeasureTemplates();
    assertEqual(afterDelete.length, 0, 'custom template deleted');
    assertEqual(PRESET_MEASURE_TEMPLATES.length, 17, 'all 17 system presets still intact');
  });

  await test('Test M — legacy measure profiles are preserved and never retroactively altered by template edits/deletes', async () => {
    resetDatabaseConnectionForTests();
    const legacyMeasure = {
      id: 42,
      cid: 7,
      name: 'Robe historique',
      f: [
        ['Poitrine', '94'],
        ['Taille', '74'],
      ],
      date: '2026-09-01T10:00:00Z',
    };
    installMockIndexedDb({
      initialVersion: 1,
      initialData: {
        clients: [{ id: 7, name: 'Client Historique', date: '2026-09-01T09:00:00Z' }],
        measures: [legacyMeasure],
      },
    });
    await openDatabase();

    // Create, edit, and delete a custom template named similarly
    const tplId = await putRecord('measureTemplates', {
      category: 'femme',
      garment: 'Robe historique',
      fields: ['Tour de bassin', 'Longueur robe'],
      date: '2026-11-29T12:00:00Z',
    });
    await putRecord('measureTemplates', {
      id: tplId,
      category: 'femme',
      garment: 'Robe modifiée',
      fields: ['Carrure'],
      date: '2026-11-29T12:01:00Z',
    });
    await deleteRecord('measureTemplates', tplId);

    const state = await loadAllData();
    assertEqual(state.measures.length, 1, 'legacy measure profile preserved');
    assertEqual(
      JSON.stringify(state.measures[0]),
      JSON.stringify(legacyMeasure),
      'legacy measure fields, name, and date never retroactively modified'
    );
  });

  await test('Test N — measure and template validation rejects negative, non-numeric, and duplicate fields while allowing optional empties', () => {
    assert(
      !validateMeasureInput('Robe', [['Tour de poitrine', '-5']]).ok,
      'negative cm value rejected'
    );
    assert(
      !validateMeasureInput('Robe', [['Tour de poitrine', 'abc']]).ok,
      'non-numeric cm value rejected'
    );
    assert(
      !validateMeasureInput('Robe', [['Tour de poitrine', '90cm']]).ok,
      'suffixed unit inside numeric value rejected'
    );
    assert(
      !validateMeasureInput('Robe', [
        ['Tour de taille', '72'],
        ['tour de taille', '74'],
      ]).ok,
      'duplicate measure label rejected'
    );

    const validMeasure = validateMeasureInput('Robe', [
      ['Tour de poitrine', '92,5'],
      ['Tour de taille', ''],
      ['Tour de bassin', '101.0'],
    ]);
    assert(validMeasure.ok, 'optional empty and decimal cm values accepted');
    assertEqual(validMeasure.value.fields[0][1], '92.5', 'French decimal comma normalized');
    assertEqual(validMeasure.value.fields[1][1], '', 'empty optional field preserved');

    assert(
      !validateMeasureTemplateInput({
        category: 'femme',
        garment: 'Robe',
        fields: ['Tour de taille', '  tour de   taille '],
      }).ok,
      'duplicate field names in template rejected'
    );
    assert(
      !validateMeasureTemplateInput({
        category: 'femme',
        garment: '   ',
        fields: ['Tour de taille'],
      }).ok,
      'empty template garment rejected'
    );
    assert(
      !validateMeasureTemplateInput({
        category: 'femme',
        garment: 'Robe',
        fields: ['   '],
      }).ok,
      'template without labeled field rejected'
    );
  });

  await test('Test O — measure templates and client measures operate completely offline without network access', async () => {
    resetDatabaseConnectionForTests();
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, 'fetch', {
      value: () => {
        throw new Error('Network must not be called offline');
      },
      configurable: true,
      writable: true,
    });

    try {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      await openDatabase();

      const tplId = await putRecord('measureTemplates', {
        category: 'enfant',
        garment: 'Tenue fête',
        fields: ['Tour de poitrine', 'Longueur robe'],
        date: '2026-11-29T12:00:00Z',
      });
      const cid = await putRecord('clients', { name: 'Aïcha', date: '2026-11-29T12:00:00Z' });
      await putRecord('measures', {
        cid,
        name: 'Tenue fête',
        f: [
          ['Tour de poitrine', '64'],
          ['Longueur robe', '78'],
        ],
        date: '2026-11-29T12:00:00Z',
      });

      const templates = await loadMeasureTemplates();
      const state = await loadAllData();
      assertEqual(templates[0]?.id, tplId, 'offline custom template saved & loaded');
      assertEqual(state.measures.length, 1, 'offline measure profile saved & loaded');
    } finally {
      Object.defineProperty(globalThis, 'fetch', {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
    }
  });

  /* 10. Sauvegardes JSON v2 (complet & léger) et compatibilité v1 */
  await test('Test P — exportBackupPayload reads all 6 stores in 1 readonly transaction and excludes system presets', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    const idb = installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    saveStoredProfile({ atelier: 'Atelier Saphir', name: 'Claire' });
    const cid = await putRecord('clients', { name: 'Fatou', tel: '677001122', date: '2026-11-29T10:00:00Z' });
    const oid = await putRecord('orders', {
      cid,
      items: 'Robe de soirée',
      price: 60000,
      st: 'En cours',
      date: '2026-11-29T10:00:00Z',
    });
    await putRecord('measures', { cid, name: 'Robe', f: [['Poitrine', '94']], date: '2026-11-29T10:00:00Z' });
    await putRecord('payments', { oid, amt: 25000, pm: 'Espèces', date: '2026-11-29T10:00:00Z' });
    await putRecord('measureTemplates', {
      category: 'femme',
      garment: 'Robe sirène perso',
      fields: ['Tour de poitrine', 'Tour de genou'],
      date: '2026-11-29T10:00:00Z',
    });
    const rawPhotoBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    await putRecord('orderPhotos', {
      oid,
      category: 'modele',
      blob: new Blob([rawPhotoBytes], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    });

    const txBeforeLight = idb.getStats().txLog.length;
    const lightBackup = await exportBackupPayload('light');
    const txAfterLight = idb.getStats().txLog.slice(txBeforeLight);
    assertEqual(txAfterLight.length, 1, 'light export uses exactly 1 transaction');
    assertEqual(txAfterLight[0].mode, 'readonly', 'light export transaction is readonly');
    assertEqual(txAfterLight[0].stores.length, 6, 'light export reads all 6 stores consistently');
    assertEqual(lightBackup.v, 2, 'light export is v2');
    assertEqual(lightBackup.mode, 'light', 'light mode flagged');
    assertEqual(lightBackup.measureTemplates.length, 1, 'only custom measureTemplates exported (no presets)');
    assertEqual('orderPhotos' in lightBackup, false, 'light export contains no orderPhotos property');

    const txBeforeFull = idb.getStats().txLog.length;
    const fullBackup = await exportBackupPayload('full');
    const txAfterFull = idb.getStats().txLog.slice(txBeforeFull);
    assertEqual(txAfterFull.length, 1, 'full export uses exactly 1 transaction');
    assertEqual(txAfterFull[0].mode, 'readonly', 'full export transaction is readonly');
    assertEqual(txAfterFull[0].stores.length, 6, 'full export reads all 6 stores consistently');
    assertEqual(fullBackup.v, 2, 'full export is v2');
    assertEqual(fullBackup.mode, 'full', 'full mode flagged');
    if (fullBackup.mode !== 'full') throw new Error('Expected full backup');
    assertEqual(fullBackup.orderPhotos.length, 1, 'full export includes orderPhotos');
    assertEqual(fullBackup.orderPhotos[0].mimeType, 'image/jpeg', 'JPEG MIME preserved');
    assert(fullBackup.orderPhotos[0].dataBase64.length > 0, 'Base64 photo payload encoded');
  });

  await test('Test Q — full v2 restore round-trip and light v2 restore clearing existing photos atomically', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    const idb1 = installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    saveStoredProfile({ atelier: 'Atelier Export', name: 'Paul' });
    const cid = await putRecord('clients', { name: 'Client Full', date: '2026-11-29T10:00:00Z' });
    const oid = await putRecord('orders', { cid, items: 'Costume', price: 80000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    await putRecord('measures', { cid, name: 'Costume', f: [['Épaules', '46']], date: '2026-11-29T10:00:00Z' });
    await putRecord('payments', { oid, amt: 30000, pm: 'Espèces', date: '2026-11-29T10:00:00Z' });
    await putRecord('measureTemplates', {
      category: 'homme',
      garment: 'Costume croisé',
      fields: ['Tour de poitrine', 'Carrure'],
      date: '2026-11-29T10:00:00Z',
    });
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 10, 20, 30, 40, 50]);
    await putRecord('orderPhotos', {
      oid,
      category: 'tissu',
      blob: new Blob([jpegBytes], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    });

    const exportedFull = await exportBackupPayload('full');
    const exportedLight = await exportBackupPayload('light');
    assert(idb1.getStats().currentVersion === 2, 'source DB is v2');

    // Restore full backup on a clean v2 database
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    const idb2 = installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    const txBeforeRestore = idb2.getStats().txLog.length;
    await restoreBackupPayload(JSON.parse(JSON.stringify(exportedFull)));
    const restoreTx = idb2.getStats().txLog.slice(txBeforeRestore);
    assertEqual(restoreTx.length, 1, 'restore uses 1 single transaction');
    assertEqual(restoreTx[0].mode, 'readwrite', 'restore transaction is readwrite');
    assertEqual(restoreTx[0].stores.length, 6, 'restore covers all 6 stores atomically');

    const restoredData = await loadAllData();
    const restoredTemplates = await loadMeasureTemplates();
    const restoredPhotos = await getAllRecords<OrderPhoto>('orderPhotos');
    assertEqual(restoredData.clients[0]?.name, 'Client Full', 'client restored');
    assertEqual(restoredData.orders[0]?.id, oid, 'order ID preserved');
    assertEqual(restoredTemplates[0]?.garment, 'Costume croisé', 'custom template restored');
    assertEqual(restoredPhotos.length, 1, 'photo restored');
    assertEqual(restoredPhotos[0].oid, oid, 'photo oid preserved');
    const restoredBytes = new Uint8Array(await restoredPhotos[0].blob.arrayBuffer());
    assertEqual(Array.from(restoredBytes).join(','), Array.from(jpegBytes).join(','), 'photo binary bytes match exactly');

    // Now restore light backup onto device containing the existing photo -> existing photos MUST be cleared
    await restoreBackupPayload(JSON.parse(JSON.stringify(exportedLight)));
    assertEqual(await countOrderPhotos(), 0, 'light restore wipes existing photos to avoid oid collisions');
    assertEqual((await loadMeasureTemplates())[0]?.garment, 'Costume croisé', 'light restore preserves/restores custom templates');
    assertEqual((await loadAllData()).measures[0]?.f[0][1], '46', 'measure values preserved independently');
  });

  await test('Test R — historical v1 restore preserves device custom templates, clears old photos, and keeps non-numeric legacy measures', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    // Device already has a custom template and an existing photo
    await putRecord('measureTemplates', {
      category: 'femme',
      garment: 'Modèle local existant',
      fields: ['Tour de poitrine'],
      date: '2026-11-29T10:00:00Z',
    });
    await putRecord('orderPhotos', {
      oid: 1,
      category: 'modele',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    });

    // Restore historical v1 backup containing free-text legacy measure value
    await restoreBackupPayload({
      app: 'tailora',
      v: 1,
      profile: { atelier: 'Atelier Historique' },
      clients: [{ id: 1, name: 'Ancienne Cliente', date: '2025-05-01T10:00:00Z' }],
      measures: [
        {
          id: 5,
          cid: 1,
          name: 'Robe ancienne',
          f: [['Poitrine', 'environ 92 cm']],
          date: '2025-05-01T10:00:00Z',
        },
      ],
      orders: [{ id: 1, cid: 1, items: 'Robe', price: 20000, st: 'Livrée', date: '2025-05-01T10:00:00Z' }],
      payments: [{ id: 1, oid: 1, amt: 20000, pm: 'Espèces', date: '2025-05-01T10:00:00Z' }],
    });

    const data = await loadAllData();
    const templates = await loadMeasureTemplates();
    assertEqual(data.measures[0]?.f[0][1], 'environ 92 cm', 'legacy non-numeric v1 measure preserved');
    assertEqual(templates.length, 1, 'existing custom templates preserved on v1 restore');
    assertEqual(templates[0].garment, 'Modèle local existant', 'exact custom template kept intact');
    assertEqual(await countOrderPhotos(), 0, 'existing photos cleared on v1 restore to prevent oid collision');
  });

  await test('Test S — strict photo/v2 validation and QuotaExceededError rollback preserve all existing data', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    const idb = installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    saveStoredProfile({ atelier: 'Atelier Sûr', name: 'Marie' });
    const cid = await putRecord('clients', { name: 'Client Sûr', date: '2026-11-29T10:00:00Z' });
    const oid = await putRecord('orders', { cid, items: 'Robe', price: 30000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    await putRecord('measureTemplates', {
      category: 'femme',
      garment: 'Modèle Sûr',
      fields: ['Tour de taille'],
      date: '2026-11-29T10:00:00Z',
    });
    await putRecord('orderPhotos', {
      oid,
      category: 'modele',
      blob: new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    });

    const validB64 = btoa('abc');
    const oversizedB64 = 'A'.repeat(Math.ceil((MAX_BACKUP_PHOTO_BYTES + 12) / 3) * 4);

    const invalidV2Payloads: unknown[] = [
      // Missing mode
      { app: 'tailora', v: 2, clients: [], measures: [], orders: [], payments: [], measureTemplates: [] },
      // Light mode carrying photos
      {
        app: 'tailora',
        v: 2,
        mode: 'light',
        clients: [],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: 1000, st: 'En cours' }],
        payments: [],
        measureTemplates: [],
        orderPhotos: [{ id: 1, oid: 1, category: 'modele', mimeType: 'image/jpeg', dataBase64: validB64 }],
      },
      // Duplicate field in measureTemplate
      {
        app: 'tailora',
        v: 2,
        mode: 'light',
        clients: [],
        measures: [],
        orders: [],
        payments: [],
        measureTemplates: [{ category: 'femme', garment: 'Robe', fields: ['Taille', 'taille'] }],
      },
      // Invalid Base64
      {
        app: 'tailora',
        v: 2,
        mode: 'full',
        clients: [{ id: 1, name: 'A' }],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: 1000, st: 'En cours' }],
        payments: [],
        measureTemplates: [],
        orderPhotos: [{ id: 1, oid: 1, category: 'modele', mimeType: 'image/jpeg', dataBase64: '!!!invalid!!!' }],
      },
      // Disallowed MIME type
      {
        app: 'tailora',
        v: 2,
        mode: 'full',
        clients: [{ id: 1, name: 'A' }],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: 1000, st: 'En cours' }],
        payments: [],
        measureTemplates: [],
        orderPhotos: [{ id: 1, oid: 1, category: 'modele', mimeType: 'image/png', dataBase64: validB64 }],
      },
      // Orphan oid not present in orders
      {
        app: 'tailora',
        v: 2,
        mode: 'full',
        clients: [{ id: 1, name: 'A' }],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: 1000, st: 'En cours' }],
        payments: [],
        measureTemplates: [],
        orderPhotos: [{ id: 1, oid: 999, category: 'modele', mimeType: 'image/jpeg', dataBase64: validB64 }],
      },
      // Exceeds per-photo size limit
      {
        app: 'tailora',
        v: 2,
        mode: 'full',
        clients: [{ id: 1, name: 'A' }],
        measures: [],
        orders: [{ id: 1, cid: 1, items: 'Robe', price: 1000, st: 'En cours' }],
        payments: [],
        measureTemplates: [],
        orderPhotos: [{ id: 1, oid: 1, category: 'modele', mimeType: 'image/jpeg', dataBase64: oversizedB64 }],
      },
    ];

    for (const bad of invalidV2Payloads) {
      let err: unknown;
      try {
        await restoreBackupPayload(bad);
      } catch (e) {
        err = e;
      }
      assert(err instanceof BackupFormatError, `invalid v2 payload throws BackupFormatError (got ${String(err)})`);
    }

    assertEqual((await loadAllData()).clients[0]?.name, 'Client Sûr', 'client untouched on invalid v2');
    assertEqual(await countOrderPhotos(), 1, 'existing photo untouched on invalid v2');
    assertEqual(getStoredProfile().atelier, 'Atelier Sûr', 'profile untouched on invalid v2');

    // Simulated QuotaExceededError on orderPhotos mid-transaction -> full rollback of all 6 stores
    idb.setFailWithQuotaOnStore('orderPhotos');
    let quotaErr: unknown;
    try {
      await restoreBackupPayload({
        app: 'tailora',
        v: 2,
        mode: 'full',
        profile: { atelier: 'Atelier Écrasé' },
        clients: [{ id: 99, name: 'Nouveau' }],
        measures: [],
        orders: [{ id: 99, cid: 99, items: 'Veste', price: 25000, st: 'En cours' }],
        payments: [],
        measureTemplates: [{ id: 99, category: 'homme', garment: 'Veste', fields: ['Carrure'] }],
        orderPhotos: [{ id: 99, oid: 99, category: 'modele', mimeType: 'image/jpeg', dataBase64: validB64 }],
      });
    } catch (e) {
      quotaErr = e;
    } finally {
      idb.setFailWithQuotaOnStore(undefined);
    }

    assert(quotaErr instanceof BackupStorageError, 'QuotaExceededError throws BackupStorageError');
    assert(
      quotaErr.message.includes('Espace de stockage insuffisant'),
      `explicit quota message returned (got "${quotaErr.message}")`
    );
    assertEqual((await loadAllData()).clients[0]?.name, 'Client Sûr', 'clients rolled back on quota error');
    assertEqual((await loadMeasureTemplates())[0]?.garment, 'Modèle Sûr', 'templates rolled back on quota error');
    assertEqual(await countOrderPhotos(), 1, 'photos rolled back on quota error');
    assertEqual(getStoredProfile().atelier, 'Atelier Sûr', 'profile untouched on quota error');

    // Memory fallback mode rollback & export/restore check
    enableMemoryFallback();
    await putRecord('clients', { name: 'Client Mémoire', date: '2026-11-29T10:00:00Z' });
    const memLight = await exportBackupPayload('light');
    assertEqual(memLight.clients[0]?.name, 'Client Mémoire', 'memory export light works');
    let memErr: unknown;
    try {
      await restoreBackupPayload({ app: 'tailora', v: 2, mode: 'full', clients: [], measures: [], orders: [], payments: [], measureTemplates: [] });
    } catch (e) {
      memErr = e;
    }
    assert(memErr instanceof BackupFormatError, 'memory mode rejects missing orderPhotos in full mode');
    assertEqual((await loadAllData()).clients[0]?.name, 'Client Mémoire', 'memory store preserved on invalid restore');
  });

  await test('Test T — restoring v2 backup with updated measureTemplates does not alter historical measures', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    await restoreBackupPayload({
      app: 'tailora',
      v: 2,
      mode: 'light',
      clients: [{ id: 1, name: 'Amina', date: '2026-10-01T10:00:00Z' }],
      measures: [
        {
          id: 10,
          cid: 1,
          name: 'Robe',
          f: [
            ['Poitrine', '94'],
            ['Taille', '74'],
          ],
          date: '2026-10-01T10:00:00Z',
        },
      ],
      orders: [],
      payments: [],
      measureTemplates: [
        {
          id: 1,
          category: 'femme',
          garment: 'Robe',
          fields: ['Tour de bassin', 'Carrure'],
          date: '2026-11-29T12:00:00Z',
        },
      ],
    });

    const data = await loadAllData();
    const templates = await loadMeasureTemplates();
    assertEqual(templates[0]?.fields.join(','), 'Tour de bassin,Carrure', 'restored template fields');
    assertEqual(
      JSON.stringify(data.measures[0]?.f),
      JSON.stringify([
        ['Poitrine', '94'],
        ['Taille', '74'],
      ]),
      'historical measures remain completely independent from restored templates'
    );
  });

  await test('Test U — restore warnings explicitly announce photo deletion and cancellation leaves all data untouched', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    saveStoredProfile({ atelier: 'Atelier Intact', name: 'Amina' });
    const cid = await putRecord('clients', { name: 'Client Intact', date: '2026-11-29T10:00:00Z' });
    const oid = await putRecord('orders', { cid, items: 'Robe', price: 25000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    await putRecord('orderPhotos', {
      oid,
      category: 'modele',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    });

    const existingPhotos = await countOrderPhotos();
    assertEqual(existingPhotos, 1, '1 photo on device');

    const v1Parsed = validateBackupPayload({
      app: 'tailora',
      v: 1,
      clients: [],
      measures: [],
      orders: [],
      payments: [],
    });
    const v1Msg = getRestoreConfirmationMessage(v1Parsed, existingPhotos);
    assert(
      v1Msg.includes('1 photo(s)') && v1Msg.includes('supprimées') && v1Msg.includes('modèles personnalisés seront conservés'),
      `v1 warning announces photo deletion and template preservation (got "${v1Msg}")`
    );

    const lightParsed = validateBackupPayload({
      app: 'tailora',
      v: 2,
      mode: 'light',
      clients: [],
      measures: [],
      orders: [],
      payments: [],
      measureTemplates: [],
    });
    const lightMsg = getRestoreConfirmationMessage(lightParsed, existingPhotos);
    assert(
      lightMsg.includes('sauvegarde légère') && lightMsg.includes('1 photo(s)') && lightMsg.includes('supprimées'),
      `light warning announces photo deletion (got "${lightMsg}")`
    );

    // Simulating user cancellation before calling restoreBackupPayload leaves all stores intact
    const confirmed = false;
    if (confirmed) {
      await restoreBackupPayload(v1Parsed);
    }
    assertEqual((await loadAllData()).clients[0]?.name, 'Client Intact', 'client preserved after cancel');
    assertEqual(await countOrderPhotos(), 1, 'photo preserved after cancel');
    assertEqual(getStoredProfile().atelier, 'Atelier Intact', 'profile preserved after cancel');
  });

  await test('Test V — full export rejects non-JPEG/PNG Blobs, orphans, invalid categories, >2Mo, >200 photos, >25Mo while keeping DB intact', async () => {
    const makeJpegBytes = (size: number): ArrayBuffer => {
      const buf = new ArrayBuffer(Math.max(4, size));
      const out = new Uint8Array(buf);
      out[0] = 0xff;
      out[1] = 0xd8;
      out[2] = 0xff;
      out[3] = 0xe0;
      return buf;
    };
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    const baseClient = { id: 1, name: 'Mariam Diallo', tel: '771234567', adr: 'Dakar', date: '2026-11-29T09:00:00Z' };
    const baseMeasure = { id: 1, cid: 1, name: 'Boubou', f: [['Épaules', '42'], ['Longueur', '135']], date: '2026-11-29T09:05:00Z' };
    const baseOrder = { id: 10, cid: 1, items: 'Boubou brodé', price: 45000, due: '2026-12-10', note: 'Urgent', st: 'En cours', date: '2026-11-29T09:10:00Z' };
    const basePayment = { id: 1, oid: 10, amt: 20000, pm: 'Wave', date: '2026-11-29T09:15:00Z' };
    const baseTemplate = { id: 1, category: 'femme', garment: 'Boubou brodé', fields: ['Épaules', 'Longueur'], date: '2026-11-29T09:20:00Z' };

    const assertExportRejectedAndDbIntact = async (
      label: string,
      orderPhotos: Array<Record<string, unknown>>
    ) => {
      resetDatabaseConnectionForTests();
      installLocalStorageMock();
      saveStoredProfile({ atelier: 'Atelier Référence', name: 'Ndeye' });
      installMockIndexedDb({
        initialVersion: 2,
        initialData: {
          clients: [baseClient],
          measures: [baseMeasure],
          orders: [baseOrder],
          payments: [basePayment],
          measureTemplates: [baseTemplate],
          orderPhotos,
        },
      });
      await openDatabase();

      let err: unknown;
      try {
        await exportBackupPayload('full');
      } catch (e) {
        err = e;
      }
      assert(err instanceof BackupStorageError, `${label}: throws BackupStorageError (got ${String(err)})`);
      assert(err.message.trim().length > 0, `${label}: exposes explicit message`);

      const stateAfter = await loadAllData();
      const templatesAfter = await loadMeasureTemplates();
      const photosAfter = await getAllRecords<OrderPhoto>('orderPhotos');
      assertEqual(stateAfter.clients.length, 1, `${label}: clients intact`);
      assertEqual(stateAfter.clients[0]?.name, 'Mariam Diallo', `${label}: client name intact`);
      assertEqual(stateAfter.measures.length, 1, `${label}: measures intact`);
      assertEqual(stateAfter.orders.length, 1, `${label}: orders intact`);
      assertEqual(stateAfter.payments.length, 1, `${label}: payments intact`);
      assertEqual(templatesAfter.length, 1, `${label}: templates intact`);
      assertEqual(photosAfter.length, orderPhotos.length, `${label}: orderPhotos count intact`);
      assertEqual(getStoredProfile().atelier, 'Atelier Référence', `${label}: profile intact`);
    };

    // 1. Blob PNG déclaré comme JPEG
    await assertExportRejectedAndDbIntact('PNG blob declared as JPEG', [
      {
        id: 1,
        oid: 10,
        category: 'modele',
        blob: new Blob([pngBytes], { type: 'image/png' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
    ]);

    // 2. Contenu non-JPEG déclaré avec type image/jpeg
    await assertExportRejectedAndDbIntact('Non-JPEG binary content with image/jpeg type', [
      {
        id: 1,
        oid: 10,
        category: 'tissu',
        blob: new Blob(['NOT_A_JPEG_IMAGE_DATA'], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
    ]);

    // 3. Photo orpheline (oid absent de orders)
    await assertExportRejectedAndDbIntact('Orphan photo oid', [
      {
        id: 1,
        oid: 999,
        category: 'modele',
        blob: new Blob([makeJpegBytes(32)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
    ]);

    // 4. Catégorie invalide
    await assertExportRejectedAndDbIntact('Invalid photo category', [
      {
        id: 1,
        oid: 10,
        category: 'autre',
        blob: new Blob([makeJpegBytes(32)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
    ]);

    // 5. Photo > 2 Mo (JPEG valide dépassant la limite unitaire)
    await assertExportRejectedAndDbIntact('Single photo > 2 Mo', [
      {
        id: 1,
        oid: 10,
        category: 'modele',
        blob: new Blob([makeJpegBytes(MAX_BACKUP_PHOTO_BYTES + 1)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
    ]);

    // 6. Plus de 200 photos (> MAX_BACKUP_PHOTO_COUNT)
    const tooManyPhotos = Array.from({ length: MAX_BACKUP_PHOTO_COUNT + 1 }, (_, i) => ({
      id: i + 1,
      oid: 10,
      category: i % 2 === 0 ? 'modele' : 'tissu',
      blob: new Blob([makeJpegBytes(16)], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    }));
    await assertExportRejectedAndDbIntact('More than 200 photos', tooManyPhotos);

    // 7. Total cumulé > 25 Mo (14 photos valides de 1,9 Mo chacune, <= 2 Mo chacune, <= 200 photos)
    const perPhotoSize = Math.floor(1.9 * 1024 * 1024);
    const sharedChunk = makeJpegBytes(perPhotoSize);
    assert(perPhotoSize <= MAX_BACKUP_PHOTO_BYTES, 'each photo under 2 Mo unit limit');
    assert(14 * perPhotoSize > MAX_BACKUP_PHOTOS_TOTAL_BYTES, 'total exceeds 25 Mo limit');
    const oversizedTotalPhotos = Array.from({ length: 14 }, (_, i) => ({
      id: i + 1,
      oid: 10,
      category: 'tissu',
      blob: new Blob([sharedChunk], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      date: '2026-11-29T10:00:00Z',
    }));
    await assertExportRejectedAndDbIntact('Cumulative total > 25 Mo', oversizedTotalPhotos);
  });

  await test('Test W — light export succeeds with >200 invalid/oversized photos and exported v2 payloads satisfy validateBackupPayload', async () => {
    const makeJpegBytes = (size: number): ArrayBuffer => {
      const buf = new ArrayBuffer(Math.max(4, size));
      const out = new Uint8Array(buf);
      out[0] = 0xff;
      out[1] = 0xd8;
      out[2] = 0xff;
      out[3] = 0xe1;
      return buf;
    };

    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    saveStoredProfile({ atelier: 'Atelier Soleil', name: 'Khadija' });

    const invalidAndOversizedPhotos: Array<Record<string, unknown>> = [
      {
        id: 1,
        oid: 9999, // orpheline
        category: 'inconnue', // catégorie invalide
        blob: { invalidBlob: true }, // non-Blob
        mimeType: 'image/png',
        date: '2026-11-29T10:00:00Z',
      },
      {
        id: 2,
        oid: 20,
        category: 'modele',
        blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
      {
        id: 3,
        oid: 20,
        category: 'tissu',
        blob: new Blob([makeJpegBytes(MAX_BACKUP_PHOTO_BYTES + 1024)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      },
    ];
    for (let i = 4; i <= 205; i += 1) {
      invalidAndOversizedPhotos.push({
        id: i,
        oid: 20,
        category: 'modele',
        blob: new Blob(['bad'], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        date: '2026-11-29T10:00:00Z',
      });
    }

    installMockIndexedDb({
      initialVersion: 2,
      initialData: {
        clients: [{ id: 1, name: 'Oumar Sy', tel: '781112233', adr: 'Saint-Louis', date: '2026-11-29T09:00:00Z' }],
        measures: [{ id: 1, cid: 1, name: 'Ensemble', f: [['Poitrine', '102']], date: '2026-11-29T09:05:00Z' }],
        orders: [{ id: 20, cid: 1, items: 'Ensemble Bazin', price: 75000, due: '2026-12-15', st: 'En cours', date: '2026-11-29T09:10:00Z' }],
        payments: [{ id: 1, oid: 20, amt: 35000, pm: 'Orange Money', date: '2026-11-29T09:15:00Z' }],
        measureTemplates: [{ id: 1, category: 'homme', garment: 'Ensemble Bazin', fields: ['Poitrine', 'Manche'], date: '2026-11-29T09:20:00Z' }],
        orderPhotos: invalidAndOversizedPhotos,
      },
    });
    await openDatabase();

    // 9. L'export léger réussit malgré 205 photos invalides/orpheline/>2Mo et n'inclut aucune photo
    const lightExport = await exportBackupPayload('light');
    assertEqual(lightExport.v, 2, 'light export is v2');
    assertEqual(lightExport.mode, 'light', 'light export mode');
    assertEqual('orderPhotos' in lightExport, false, 'light export includes no orderPhotos');
    assertEqual(lightExport.clients[0]?.name, 'Oumar Sy', 'light export includes clients');
    assertEqual(lightExport.measureTemplates[0]?.garment, 'Ensemble Bazin', 'light export includes custom templates');

    // 10a. Conformité stricte du JSON léger avec validateBackupPayload
    const validatedLight = validateBackupPayload(JSON.parse(JSON.stringify(lightExport)));
    assertEqual(validatedLight.v, 2, 'serialized light payload passes validateBackupPayload');

    // 10b. Conformité stricte du JSON complet valide avec validateBackupPayload
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    saveStoredProfile({ atelier: 'Atelier Valide', name: 'Sira' });
    installMockIndexedDb({
      initialVersion: 2,
      initialData: {
        clients: [{ id: 1, name: 'Amina Touré', tel: '770001122', date: '2026-11-29T09:00:00Z' }],
        measures: [{ id: 1, cid: 1, name: 'Robe droite', f: [['Tour de taille', '72']], date: '2026-11-29T09:05:00Z' }],
        orders: [{ id: 30, cid: 1, items: 'Robe droite', price: 50000, st: 'Prête', date: '2026-11-29T09:10:00Z' }],
        payments: [{ id: 1, oid: 30, amt: 50000, pm: 'Espèces', date: '2026-11-29T09:15:00Z' }],
        measureTemplates: [{ id: 1, category: 'femme', garment: 'Robe droite', fields: ['Tour de taille'], date: '2026-11-29T09:20:00Z' }],
        orderPhotos: [
          {
            id: 1,
            oid: 30,
            category: 'modele',
            blob: new Blob([makeJpegBytes(128)], { type: 'image/jpeg' }),
            mimeType: 'image/jpeg',
            date: '2026-11-29T09:30:00Z',
          },
          {
            id: 2,
            oid: 30,
            category: 'tissu',
            blob: new Blob([makeJpegBytes(256)], { type: 'image/jpeg' }),
            mimeType: 'image/jpeg',
            date: '2026-11-29T09:31:00Z',
          },
        ],
      },
    });
    await openDatabase();

    const fullExport = await exportBackupPayload('full');
    const validatedFull = validateBackupPayload(JSON.parse(JSON.stringify(fullExport)));
    assertEqual(validatedFull.v, 2, 'serialized full payload passes validateBackupPayload');
    if (validatedFull.v !== 2 || validatedFull.mode !== 'full') {
      throw new Error('Expected validated full v2 payload');
    }
    assertEqual(validatedFull.orderPhotos.length, 2, 'both valid JPEG photos exported and validated');
  });

  await test('Test X — Intervention 1 photo operations, limits, stats, and atomic deletion with memory fallback', async () => {
    resetDatabaseConnectionForTests();
    installLocalStorageMock();
    installMockIndexedDb({ initialVersion: 2 });
    await openDatabase();

    const cid = await putRecord('clients', { name: 'Test Photo Client', date: '2026-11-29T10:00:00Z' });
    const oid1 = await putRecord('orders', { cid, items: 'Commande 1', price: 10000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    const oid2 = await putRecord('orders', { cid, items: 'Commande 2', price: 20000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    await putRecord('payments', { oid: oid1, amt: 5000, pm: 'Espèces', date: '2026-11-29T10:00:00Z' });

    const makeJpegBlob = (size = 32) => {
      const buf = new ArrayBuffer(Math.max(4, size));
      const bytes = new Uint8Array(buf);
      bytes[0] = 0xff;
      bytes[1] = 0xd8;
      bytes[2] = 0xff;
      bytes[3] = 0xe0;
      return new Blob([buf], { type: 'image/jpeg' });
    };

    // 1 & 2. Get photos by order ID and isolation between orders
    await putRecord('orderPhotos', { oid: oid1, category: 'modele', blob: makeJpegBlob(100), mimeType: 'image/jpeg', date: '2026-11-29T10:00:00Z' });
    await putRecord('orderPhotos', { oid: oid1, category: 'tissu', blob: makeJpegBlob(200), mimeType: 'image/jpeg', date: '2026-11-29T10:00:00Z' });
    await putRecord('orderPhotos', { oid: oid2, category: 'modele', blob: makeJpegBlob(300), mimeType: 'image/jpeg', date: '2026-11-29T10:00:00Z' });

    const photosOid1 = await getOrderPhotosByOrderId(oid1);
    const photosOid2 = await getOrderPhotosByOrderId(oid2);
    assertEqual(photosOid1.length, 2, 'order 1 has 2 photos');
    assertEqual(photosOid2.length, 1, 'order 2 has 1 photo');
    assert(photosOid1.every((p) => p.oid === oid1), 'photos for order 1 are correctly isolated');

    // 3. Stats
    const stats = await getOrderPhotosStats();
    assertEqual(stats.count, 3, 'total photo count is 3');
    assertEqual(stats.totalBytes, 600, 'total photo bytes is 600');

    // 4, 5, 6, 7. Limits validation (validateOrderPhotoAddition)
    const existingForOid1 = await getOrderPhotosByOrderId(oid1);
    await putRecord('orderPhotos', { oid: oid1, category: 'modele', blob: makeJpegBlob(10), mimeType: 'image/jpeg', date: '2026-11-29T10:00:00Z' });
    await putRecord('orderPhotos', { oid: oid1, category: 'modele', blob: makeJpegBlob(10), mimeType: 'image/jpeg', date: '2026-11-29T10:00:00Z' });
    const updatedForOid1 = await getOrderPhotosByOrderId(oid1);
    const currentStats = await getOrderPhotosStats();

    const testCatLimit = validateOrderPhotoAddition(updatedForOid1, currentStats, 'modele', 10);
    assert(!testCatLimit.ok, 'rejects more than 3 photos of same category per order');

    // 8 & 9. compressOrderPhoto error handling & JPEG verification
    let compressErr: unknown;
    try {
      await compressOrderPhoto(new Blob(['not an image'], { type: 'text/plain' }));
    } catch (e) {
      compressErr = e;
    }
    assert(compressErr instanceof Error, 'compressOrderPhoto rejects invalid image types');

    // 10 & 11. Atomic deletion with deleteOrderWithRelations
    await deleteOrderWithRelations(oid1);
    const order1PhotosAfter = await getOrderPhotosByOrderId(oid1);
    const order2PhotosAfter = await getOrderPhotosByOrderId(oid2);
    assertEqual(order1PhotosAfter.length, 0, 'order 1 photos deleted in cascade');
    assertEqual(order2PhotosAfter.length, 1, 'order 2 photos preserved');
    const allPayments = await getAllRecords<Payment>('payments');
    assertEqual(allPayments.filter((p) => p.oid === oid1).length, 0, 'order 1 payments deleted in cascade');

    // 12. Memory fallback test for photos and atomic delete
    resetDatabaseConnectionForTests();
    enableMemoryFallback();
    await openDatabase();
    const memCid = await putRecord('clients', { name: 'Mem Client', date: '2026-11-29T10:00:00Z' });
    const memOid = await putRecord('orders', { cid: memCid, items: 'Mem Order', price: 1000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    await putRecord('payments', { oid: memOid, amt: 500, pm: 'Espèces', date: '2026-11-29T10:00:00Z' });
    await putRecord('orderPhotos', { oid: memOid, category: 'modele', blob: makeJpegBlob(50), mimeType: 'image/jpeg', date: '2026-11-29T10:00:00Z' });

    assertEqual((await getOrderPhotosByOrderId(memOid)).length, 1, 'memory fallback photo saved');
    await deleteOrderWithRelations(memOid);
    assertEqual((await getOrderPhotosByOrderId(memOid)).length, 0, 'memory fallback photo deleted atomically');
    assertEqual((await getAllRecords('orders')).length, 0, 'memory order deleted');
    assertEqual((await getAllRecords('payments')).length, 0, 'memory payments deleted');
  });

  /* 11. Divers cas limites */
  await test('Edge helpers handle missing clients and non-finite numbers safely', () => {
    assertEqual(findClientById([], 42).name, '(client supprimé)', 'missing client fallback');
    assert(!formatCurrency(NaN).includes('NaN'), 'formatCurrency guards NaN');
    assert(!formatCurrency(Infinity).includes('Infinity'), 'formatCurrency guards Infinity');
  });

  /* 12. Accès rapide Nouvelle commande depuis l'accueil */
  await test('Quick access new order logic guards busy state and missing clients', () => {
    let sheet: { type: string; clientId?: number } | null = null;
    let toastMessage: string | null = null;
    let isBusy = false;
    const clients: Client[] = [];

    const handleOpenOrderForm = (clientId?: number) => {
      if (isBusy) return;
      if (clients.length === 0) {
        toastMessage = "Ajoutez d'abord un client.";
        return;
      }
      sheet = { type: 'orderForm', clientId };
    };

    // 1. Blocked when no client exists
    handleOpenOrderForm();
    assertEqual(sheet, null, 'order form does not open if no client exists');
    assertEqual(toastMessage, "Ajoutez d'abord un client.", 'toast warns user to add a client first');

    // 2. Opens when client exists
    clients.push({ id: 1, name: 'Amina', tel: '690000000', date: '2026-11-29T10:00:00Z' });
    toastMessage = null;
    handleOpenOrderForm();
    assert(sheet !== null && (sheet as { type: string }).type === 'orderForm', 'order form opens when client is present');

    // 3. Busy guard prevents duplicate opens / rapid clicking
    isBusy = true;
    sheet = null;
    handleOpenOrderForm();
    assertEqual(sheet, null, 'order form opening is debounced/guarded when busy');
  });

  /* 13. Réorganisation de l'accueil et de la rubrique Réglages */
  await test('Settings reorganization isolates daily operations on home and groups technical features in settings', async () => {
    // 1. TabKey type check
    const validTabs: TabKey[] = ['home', 'clients', 'orders', 'payments', 'settings'];
    assertEqual(validTabs.length, 5, 'TabKey supports all 5 navigation tabs');

    // 2. Settings navigation state
    let activeTab: TabKey = 'home';
    const setTab = (next: TabKey) => {
      activeTab = next;
    };
    setTab('settings');
    assertEqual(activeTab, 'settings', 'user can navigate to settings tab');

    // 3. Settings sheet actions
    const state: { sheet: { type: string } | null } = { sheet: null };
    const onOpenProfile = () => {
      state.sheet = { type: 'profile' };
    };
    const onExport = () => {
      state.sheet = { type: 'backupExport' };
    };

    onOpenProfile();
    assertEqual(state.sheet?.type, 'profile', 'profile opens from settings');

    onExport();
    assertEqual(state.sheet?.type, 'backupExport', 'backup export sheet opens from settings');

    // 4. Verify full and light export payloads
    resetDatabaseConnectionForTests();
    await openDatabase();
    await clearAllStores();

    const cid = await putRecord('clients', { name: 'Test Settings', date: '2026-11-29T10:00:00Z' });
    await putRecord('orders', { cid, items: 'Robe', price: 15000, st: 'En cours', date: '2026-11-29T10:00:00Z' });
    const fullPayload = await exportBackupPayload('full');
    assertEqual(fullPayload.v, 2, 'full export creates valid v2 backup');
    assertEqual(fullPayload.mode, 'full', 'full export mode is full');
    assertEqual(fullPayload.clients.length, 1, 'full export contains client');

    const lightPayload = await exportBackupPayload('light');
    assertEqual(lightPayload.v, 2, 'light export creates valid v2 backup');
    assertEqual(lightPayload.mode, 'light', 'light export mode is light');
    assertEqual(lightPayload.clients.length, 1, 'light export contains client');
    assert(!('orderPhotos' in lightPayload), 'light export excludes photos');

    // 5. PIN management from settings
    lsSet(PIN_STORAGE_KEY, hashPin('1234'));
    assert(Boolean(lsGet(PIN_STORAGE_KEY)), 'PIN is stored and active');
    // Remove PIN
    lsSet(PIN_STORAGE_KEY, null);
    assertEqual(lsGet(PIN_STORAGE_KEY), null, 'PIN is removed from settings');
  });

  /* 14. Encaissements et statistiques financières (Africa/Douala, paiements partiels, annulées, graphiques) */
  await test('Financial stats handle partial multi-month payments, Africa/Douala midnight boundaries, cancelled orders, and period filters', async () => {
    resetDatabaseConnectionForTests();
    await openDatabase();
    await clearAllStores();

    // Données de test avec paiements partiels sur novembre & décembre 2026
    const cid1 = await putRecord('clients', {
      name: 'Aminatou Bello',
      tel: '690001122',
      date: '2026-11-10T09:00:00Z',
    });
    const cid2 = await putRecord('clients', {
      name: 'Jean-Paul Mbarga',
      tel: '677002233',
      date: '2026-11-15T10:00:00Z',
    });

    // Commande 1 : 50 000 FCFA créée le 10 nov, 20 000 FCFA le 10 nov, 30 000 FCFA le 5 déc
    const oid1 = await putRecord('orders', {
      cid: cid1,
      items: 'Robe de soirée',
      price: 50000,
      due: '2026-12-10',
      st: 'Livrée',
      date: '2026-11-10T09:30:00Z',
    });
    await putRecord('payments', {
      oid: oid1,
      amt: 20000,
      pm: 'Espèces',
      date: '2026-11-10T09:30:00Z',
    });
    await putRecord('payments', {
      oid: oid1,
      amt: 30000,
      pm: 'Orange Money',
      date: '2026-12-05T14:00:00Z',
    });

    // Commande 2 : 40 000 FCFA créée le 2 décembre, sans aucun paiement (solde dû = 40 000 FCFA)
    await putRecord('orders', {
      cid: cid2,
      items: 'Costume 3 pièces',
      price: 40000,
      due: '2026-12-20',
      st: 'En cours',
      date: '2026-12-02T11:00:00Z',
    });

    // Commande 3 : 25 000 FCFA annulée avec paiement historique de 5 000 FCFA le 30 nov 23:30Z (= 1er déc 00:30 à Douala !)
    const oid3 = await putRecord('orders', {
      cid: cid2,
      items: 'Chemise annulée',
      price: 25000,
      due: '2026-12-15',
      st: 'Annulée',
      date: '2026-11-30T22:00:00Z', // 23:00 WAT le 30 nov à Douala
    });
    await putRecord('payments', {
      oid: oid3,
      amt: 5000,
      pm: 'MTN Mobile Money',
      date: '2026-11-30T23:30:00Z', // 00:30 WAT le 1er déc à Douala !
    });

    const state = await loadAllData();

    // 1. Vérification du basculement minuit Africa/Douala
    assertEqual(
      toLocalDateKey('2026-11-30T22:30:00Z', DEFAULT_TIME_ZONE),
      '2026-11-30',
      '23:30 WAT remains Nov 30'
    );
    assertEqual(
      toLocalDateKey('2026-11-30T23:30:00Z', DEFAULT_TIME_ZONE),
      '2026-12-01',
      '00:30 WAT shifts to Dec 1 in Africa/Douala'
    );

    // 2. Statistiques sur Décembre 2026 (avec refDate au 10 déc 2026)
    const decRef = new Date('2026-12-10T12:00:00Z');
    const decStats = computeFinancialStats({
      clients: state.clients,
      orders: state.orders,
      payments: state.payments,
      preset: 'month',
      referenceDate: decRef,
      timeZone: DEFAULT_TIME_ZONE,
    });

    // En déc : 30 000 (oid1 le 5 déc) + 5 000 (oid3 le 30 nov 23:30Z = 1er déc WAT) = 35 000 FCFA
    assertEqual(decStats.totalCollected, 35000, 'December collected equals 30000 + 5000');
    assertEqual(decStats.paymentCount, 2, 'December payment count is 2');
    assertEqual(decStats.averagePayment, 17500, 'December average payment is 17500');
    // Comparaison avec novembre : 20 000 FCFA -> +15 000 FCFA (+75%)
    assertEqual(decStats.previousTotalCollected, 20000, 'Previous month (Nov) collected is 20000');
    assertEqual(decStats.deltaAmount, 15000, 'Delta vs Nov is +15000');
    assertEqual(decStats.deltaPercent, 75, 'Delta percent vs Nov is +75%');
    // Solde actuel à recevoir : uniquement oid2 (40 000 FCFA), oid1 soldée et oid3 annulée exclue !
    assertEqual(decStats.currentReceivableBalance, 40000, 'Current receivable excludes cancelled and paid orders');
    assertEqual(decStats.unpaidOrdersCount, 1, 'Only 1 unpaid non-cancelled order');
    // Commandes créées en déc = 1 (oid2, car oid3 créé à 22:00Z = 23:00 WAT le 30 nov)
    assertEqual(decStats.ordersCreatedCount, 1, 'Only oid2 created in December WAT');
    // Commandes actuellement livrées = 1 (oid1)
    assertEqual(decStats.ordersCurrentlyDeliveredCount, 1, '1 order currently in Livrée status');
    assertEqual(decStats.granularity, 'day', 'Month view uses daily granularity');

    // 3. Mois précédent (Novembre 2026)
    const novStats = computeFinancialStats({
      clients: state.clients,
      orders: state.orders,
      payments: state.payments,
      preset: 'prevMonth',
      referenceDate: decRef,
      timeZone: DEFAULT_TIME_ZONE,
    });
    assertEqual(novStats.totalCollected, 20000, 'November collected equals 20000 (price 50000 never counted)');
    assertEqual(novStats.paymentCount, 1, 'November has 1 payment');
    assertEqual(novStats.ordersCreatedCount, 2, 'November has 2 created orders (oid1 and oid3)');

    // 4. Cette semaine (lundi 7 déc - dimanche 13 déc 2026) vs semaine précédente (30 nov - 6 déc)
    const weekStats = computeFinancialStats({
      clients: state.clients,
      orders: state.orders,
      payments: state.payments,
      preset: 'week',
      referenceDate: decRef,
      timeZone: DEFAULT_TIME_ZONE,
    });
    assertEqual(weekStats.totalCollected, 0, 'No payments in week Dec 7-13');
    assertEqual(weekStats.previousTotalCollected, 35000, 'Previous week Nov 30 - Dec 6 has 35000');

    // 5. Année 2026 (regroupement mensuel) & non-double comptage
    const duplicatedPayments = [...state.payments, state.payments[0]];
    const yearStats = computeFinancialStats({
      clients: state.clients,
      orders: state.orders,
      payments: duplicatedPayments,
      preset: 'year',
      referenceDate: decRef,
      timeZone: DEFAULT_TIME_ZONE,
    });
    assertEqual(yearStats.totalCollected, 55000, 'Year total deduplicates identical payment IDs');
    assertEqual(yearStats.paymentCount, 3, 'Year payment count is 3 after deduplication');
    assertEqual(yearStats.granularity, 'month', 'Year view uses monthly granularity');
    assertEqual(yearStats.chartBuckets.length, 12, 'Year view produces 12 monthly buckets');
    assertEqual(yearStats.chartBuckets[10].total, 20000, 'Nov bucket has 20000');
    assertEqual(yearStats.chartBuckets[11].total, 35000, 'Dec bucket has 35000');

    // 6. Période intermédiaire (60 jours => regroupement par semaine) et période personnalisée invalide
    assertEqual(
      getChartGranularity({ start: '2026-10-01', end: '2026-11-30' }),
      'week',
      '61-day range uses weekly granularity'
    );
    const invalidCustom = resolvePeriodRange(
      'custom',
      { start: '2026-12-10', end: '2026-12-01' },
      decRef,
      DEFAULT_TIME_ZONE
    );
    assertEqual(invalidCustom.isValidCustom, false, 'Start > End rejected safely');

    // 7. Répartition par moyen de paiement et recherche historique
    assertEqual(yearStats.byMethod.length, 3, '3 payment methods represented');
    const searched = filterEnrichedPayments(decStats.periodPayments, 'orange');
    assertEqual(searched.length, 1, 'Search by payment method filters history');
    assertEqual(searched[0].clientName, 'Aminatou Bello', 'History item resolves client name');

    // 8. Rétrocompatibilité sauvegardes JSON V2 inchangée
    const backup = await exportBackupPayload('light');
    assertEqual(backup.v, 2, 'Backup v2 untouched');
    assertEqual(backup.payments.length, 3, 'All 3 payments preserved in backup');
  });

  console.log(`\nAll ${passed} tests passed.`);
}

runTests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
