import type {
  AtelierProfile,
  BackupExportMode,
  Client,
  MeasureProfile,
  MeasureTemplate,
  MeasureTemplateCategory,
  Order,
  OrderPhoto,
  Payment,
  SerializedOrderPhoto,
  StoreName,
  TailoraBackup,
  TailoraBackupV1,
  TailoraBackupV2,
  TailoraBackupV2Light,
  TailoraState,
  V1StoreName,
} from '../types/tailora';

export const DB_NAME = 'tailora';
export const DB_VERSION = 2;
export const V1_STORES: readonly V1StoreName[] = [
  'clients',
  'measures',
  'orders',
  'payments',
];
export const STORES: readonly StoreName[] = [
  ...V1_STORES,
  'measureTemplates',
  'orderPhotos',
];

export const PIN_STORAGE_KEY = 'tl_pin';
export const PROFILE_STORAGE_KEY = 'tl_prof';

export class BackupFormatError extends Error {
  constructor(message = 'Fichier invalide : choisissez une sauvegarde Tailora (.json).') {
    super(message);
    this.name = 'BackupFormatError';
  }
}

export class BackupStorageError extends Error {
  constructor(message = 'Erreur de stockage lors de la restauration. Les données précédentes ont été conservées.') {
    super(message);
    this.name = 'BackupStorageError';
  }
}

export class DatabaseMigrationError extends Error {
  constructor(message = 'Échec de la migration IndexedDB vers la version 2.') {
    super(message);
    this.name = 'DatabaseMigrationError';
  }
}

let dbInstance: IDBDatabase | null = null;
let openPromise: Promise<{ memoryMode: boolean }> | null = null;
let memStore: Record<StoreName, unknown[]> | null = null;
const memNextId: Partial<Record<StoreName, number>> = {};

export function isUsingMemoryFallback(): boolean {
  return memStore !== null;
}

export function enableMemoryFallback(): void {
  if (memStore) return;
  memStore = {
    clients: [],
    measures: [],
    orders: [],
    payments: [],
    measureTemplates: [],
    orderPhotos: [],
  };
}

export function resetDatabaseConnectionForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close errors in mocks
    }
  }
  dbInstance = null;
  openPromise = null;
  memStore = null;
  for (const key of Object.keys(memNextId) as StoreName[]) {
    delete memNextId[key];
  }
}

function createV1Stores(database: IDBDatabase): void {
  V1_STORES.forEach((storeName) => {
    if (!database.objectStoreNames.contains(storeName)) {
      database.createObjectStore(storeName, {
        keyPath: 'id',
        autoIncrement: true,
      });
    }
  });
}

function applyMigrationV2(
  database: IDBDatabase,
  upgradeTx: IDBTransaction | null
): void {
  // Sécurité : garantit l'existence des magasins v1 sans jamais supprimer ni recréer l'existant
  createV1Stores(database);

  if (!database.objectStoreNames.contains('measureTemplates')) {
    database.createObjectStore('measureTemplates', {
      keyPath: 'id',
      autoIncrement: true,
    });
  }

  let orderPhotosStore: IDBObjectStore | null = null;
  if (!database.objectStoreNames.contains('orderPhotos')) {
    orderPhotosStore = database.createObjectStore('orderPhotos', {
      keyPath: 'id',
      autoIncrement: true,
    });
  } else if (upgradeTx) {
    orderPhotosStore = upgradeTx.objectStore('orderPhotos');
  }

  if (orderPhotosStore && !orderPhotosStore.indexNames.contains('by_oid')) {
    orderPhotosStore.createIndex('by_oid', 'oid', { unique: false });
  }
}

export function openDatabase(): Promise<{ memoryMode: boolean }> {
  if (memStore) {
    return Promise.resolve({ memoryMode: true });
  }
  if (dbInstance) {
    return Promise.resolve({ memoryMode: false });
  }
  if (openPromise) {
    return openPromise;
  }

  if (typeof indexedDB === 'undefined') {
    enableMemoryFallback();
    return Promise.resolve({ memoryMode: true });
  }

  openPromise = new Promise((resolve, reject) => {
    let upgradeStarted = false;
    let upgradeError: Error | null = null;
    let settled = false;

    const finishResolve = (result: { memoryMode: boolean }) => {
      if (settled) return;
      settled = true;
      openPromise = null;
      resolve(result);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      openPromise = null;
      reject(err);
    };

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        upgradeStarted = true;
        const database = request.result;
        const upgradeTx = request.transaction;
        const oldVersion = event.oldVersion ?? 0;

        if (upgradeTx) {
          const prevOnError = upgradeTx.onerror;
          const prevOnAbort = upgradeTx.onabort;
          upgradeTx.onerror = (ev) => {
            if (!upgradeError) {
              upgradeError =
                upgradeTx.error ||
                new DatabaseMigrationError(
                  'Erreur lors de la transaction de mise à niveau IndexedDB.'
                );
            }
            if (typeof prevOnError === 'function') {
              prevOnError.call(upgradeTx, ev);
            }
          };
          upgradeTx.onabort = (ev) => {
            if (!upgradeError) {
              upgradeError =
                upgradeTx.error ||
                new DatabaseMigrationError(
                  'Transaction de mise à niveau IndexedDB annulée.'
                );
            }
            if (typeof prevOnAbort === 'function') {
              prevOnAbort.call(upgradeTx, ev);
            }
            finishReject(
              upgradeError instanceof DatabaseMigrationError
                ? upgradeError
                : new DatabaseMigrationError(upgradeError.message)
            );
          };
        }

        try {
          if (oldVersion < 1) {
            createV1Stores(database);
          }
          if (oldVersion < 2) {
            applyMigrationV2(database, upgradeTx);
          }
        } catch (err) {
          upgradeError =
            err instanceof Error
              ? new DatabaseMigrationError(err.message)
              : new DatabaseMigrationError();
          try {
            upgradeTx?.abort();
          } catch {
            // Ignore abort failure if transaction already inactive
          }
          finishReject(upgradeError);
        }
      };

      request.onsuccess = () => {
        if (settled) {
          try {
            request.result.close();
          } catch {
            // Ignore close errors
          }
          return;
        }

        if (upgradeError) {
          try {
            request.result.close();
          } catch {
            // Ignore close errors
          }
          finishReject(
            upgradeError instanceof DatabaseMigrationError
              ? upgradeError
              : new DatabaseMigrationError(upgradeError.message)
          );
          return;
        }

        const database = request.result;
        database.onversionchange = () => {
          database.close();
          if (dbInstance === database) {
            dbInstance = null;
          }
        };
        database.onclose = () => {
          if (dbInstance === database) {
            dbInstance = null;
          }
        };
        dbInstance = database;
        finishResolve({ memoryMode: false });
      };

      request.onerror = () => {
        if (upgradeStarted || upgradeError) {
          const err = upgradeError || request.error;
          finishReject(
            err instanceof DatabaseMigrationError
              ? err
              : new DatabaseMigrationError(
                  err instanceof Error
                    ? err.message
                    : 'Échec de la mise à niveau IndexedDB.'
                )
          );
          return;
        }
        enableMemoryFallback();
        finishResolve({ memoryMode: true });
      };

      request.onblocked = () => {
        finishReject(
          new DatabaseMigrationError(
            'La mise à jour de Tailora est bloquée par un autre onglet ouvert. Fermez les autres onglets de Tailora puis réessayez.'
          )
        );
      };
    } catch {
      enableMemoryFallback();
      finishResolve({ memoryMode: true });
    }
  });

  return openPromise;
}

function memPut<T extends { id?: number }>(store: StoreName, value: T): number {
  const copy = { ...value };
  if (copy.id == null) {
    const next = (memNextId[store] || 0) + 1;
    memNextId[store] = next;
    copy.id = next;
  } else {
    memNextId[store] = Math.max(memNextId[store] || 0, copy.id);
  }
  const arr = memStore![store] as T[];
  const idx = arr.findIndex((x) => x.id == copy.id);
  if (idx < 0) {
    arr.push(copy);
  } else {
    arr[idx] = copy;
  }
  return copy.id;
}

function runTx<R>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<R>
): Promise<R> {
  return new Promise((resolve, reject) => {
    if (!dbInstance) {
      reject(new Error('Base IndexedDB non initialisée.'));
      return;
    }
    const transaction = dbInstance.transaction(storeName, mode);
    const request = fn(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () =>
      reject(transaction.error || new Error('Erreur transaction IndexedDB.'));
    transaction.onabort = () =>
      reject(transaction.error || new Error('Transaction IndexedDB annulée.'));
  });
}

export function getAllRecords<T>(storeName: StoreName): Promise<T[]> {
  if (memStore) {
    return Promise.resolve([...(memStore[storeName] as T[])]);
  }
  return runTx<T[]>(storeName, 'readonly', (store) => store.getAll());
}

export interface StoreRecordMap {
  clients: Client;
  measures: MeasureProfile;
  orders: Order;
  payments: Payment;
  measureTemplates: MeasureTemplate;
  orderPhotos: OrderPhoto;
}

export function putRecord<K extends StoreName>(
  storeName: K,
  value: StoreRecordMap[K]
): Promise<number> {
  if (memStore) {
    return Promise.resolve(memPut(storeName, value));
  }
  return runTx<IDBValidKey>(storeName, 'readwrite', (store) =>
    store.put(value)
  ) as Promise<number>;
}

export function deleteRecord(storeName: StoreName, id: number): Promise<void> {
  if (memStore) {
    memStore[storeName] = (memStore[storeName] as Array<{ id?: number }>).filter(
      (x) => x.id != id
    );
    return Promise.resolve();
  }
  return runTx<undefined>(storeName, 'readwrite', (store) =>
    store.delete(id)
  ).then(() => undefined);
}

export function clearStore(storeName: StoreName): Promise<void> {
  if (memStore) {
    memStore[storeName] = [];
    return Promise.resolve();
  }
  return runTx<undefined>(storeName, 'readwrite', (store) =>
    store.clear()
  ).then(() => undefined);
}

export async function loadAllData(): Promise<TailoraState> {
  const [clients, measures, orders, payments] = await Promise.all([
    getAllRecords<Client>('clients'),
    getAllRecords<MeasureProfile>('measures'),
    getAllRecords<Order>('orders'),
    getAllRecords<Payment>('payments'),
  ]);
  return { clients, measures, orders, payments };
}

export function loadMeasureTemplates(): Promise<MeasureTemplate[]> {
  return getAllRecords<MeasureTemplate>('measureTemplates');
}

export async function clearAllStores(): Promise<void> {
  for (const storeName of STORES) {
    await clearStore(storeName);
  }
}

/* ---- localStorage : tl_pin et tl_prof ---- */

export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function lsSet(
  key: string,
  value: string | null,
  onError?: () => void
): void {
  try {
    if (value == null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    onError?.();
  }
}

export function hashPin(pin: string): string {
  let h = 5381;
  for (const c of 'tl' + pin) {
    h = (h * 33) ^ c.charCodeAt(0);
  }
  return String(h >>> 0);
}

export function getStoredProfile(): AtelierProfile {
  try {
    const raw = lsGet(PROFILE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as AtelierProfile;
  } catch {
    return {};
  }
}

export function saveStoredProfile(
  profile: AtelierProfile,
  onError?: () => void
): void {
  lsSet(PROFILE_STORAGE_KEY, JSON.stringify(profile), onError);
}

/* ---- Sauvegarde & Restauration JSON v1 / v2 ---- */

export const MAX_BACKUP_PHOTO_BYTES = 2 * 1024 * 1024;
export const MAX_BACKUP_PHOTOS_TOTAL_BYTES = 25 * 1024 * 1024;
export const MAX_BACKUP_PHOTO_COUNT = 200;

const VALID_TEMPLATE_CATEGORIES: readonly MeasureTemplateCategory[] = [
  'femme',
  'homme',
  'enfant',
];
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function getBase64DecodedByteLength(cleanB64: string): number {
  if (!cleanB64 || cleanB64.length % 4 !== 0 || !STRICT_BASE64_RE.test(cleanB64)) {
    throw new BackupFormatError('Données photo Base64 invalides dans la sauvegarde.');
  }
  let padding = 0;
  if (cleanB64.endsWith('==')) padding = 2;
  else if (cleanB64.endsWith('=')) padding = 1;
  return (cleanB64.length * 3) / 4 - padding;
}

function decodeBase64ToBytes(cleanB64: string): Uint8Array {
  getBase64DecodedByteLength(cleanB64);
  try {
    const binary = atob(cleanB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch (err) {
    if (err instanceof RangeError) {
      throw new BackupStorageError(
        'Mémoire insuffisante pour décoder les photos de la sauvegarde.'
      );
    }
    throw new BackupFormatError('Données photo Base64 corrompues dans la sauvegarde.');
  }
}

interface AllStoresSnapshot {
  clients: Client[];
  measures: MeasureProfile[];
  orders: Order[];
  payments: Payment[];
  measureTemplates: MeasureTemplate[];
  orderPhotos: OrderPhoto[];
}

function readAllStoresSnapshot(): Promise<AllStoresSnapshot> {
  if (memStore) {
    return Promise.resolve({
      clients: [...(memStore.clients as Client[])],
      measures: [...(memStore.measures as MeasureProfile[])],
      orders: [...(memStore.orders as Order[])],
      payments: [...(memStore.payments as Payment[])],
      measureTemplates: [...(memStore.measureTemplates as MeasureTemplate[])],
      orderPhotos: [...(memStore.orderPhotos as OrderPhoto[])],
    });
  }

  return new Promise((resolve, reject) => {
    if (!dbInstance) {
      reject(new BackupStorageError('Base IndexedDB non initialisée.'));
      return;
    }

    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(
        new BackupStorageError(
          err instanceof Error
            ? err.message
            : "Erreur de lecture IndexedDB lors de l'export."
        )
      );
    };

    try {
      const tx = dbInstance.transaction([...STORES], 'readonly');
      const reqClients = tx.objectStore('clients').getAll() as IDBRequest<Client[]>;
      const reqMeasures = tx.objectStore('measures').getAll() as IDBRequest<MeasureProfile[]>;
      const reqOrders = tx.objectStore('orders').getAll() as IDBRequest<Order[]>;
      const reqPayments = tx.objectStore('payments').getAll() as IDBRequest<Payment[]>;
      const reqTemplates = tx.objectStore('measureTemplates').getAll() as IDBRequest<
        MeasureTemplate[]
      >;
      const reqPhotos = tx.objectStore('orderPhotos').getAll() as IDBRequest<OrderPhoto[]>;

      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve({
          clients: reqClients.result ?? [],
          measures: reqMeasures.result ?? [],
          orders: reqOrders.result ?? [],
          payments: reqPayments.result ?? [],
          measureTemplates: reqTemplates.result ?? [],
          orderPhotos: reqPhotos.result ?? [],
        });
      };
      tx.onerror = () => fail(tx.error);
      tx.onabort = () => fail(tx.error);
    } catch (err) {
      fail(err);
    }
  });
}

export async function countOrderPhotos(): Promise<number> {
  const photos = await getAllRecords<OrderPhoto>('orderPhotos');
  return photos.length;
}

export function buildBackupPayload(state: TailoraState): TailoraBackupV1 {
  return {
    app: 'tailora',
    v: 1,
    profile: getStoredProfile(),
    clients: state.clients,
    measures: state.measures,
    orders: state.orders,
    payments: state.payments,
  };
}

function hasJpegSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

function validatePayloadForExport(payload: TailoraBackupV2): TailoraBackupV2 {
  try {
    return validateBackupPayload(payload) as TailoraBackupV2;
  } catch (err) {
    if (err instanceof BackupFormatError) {
      throw new BackupStorageError(
        `Impossible d'exporter la sauvegarde : ${err.message}`
      );
    }
    throw err;
  }
}

export async function exportBackupPayload(
  mode: BackupExportMode
): Promise<TailoraBackupV2> {
  // 1. Lecture cohérente en une seule transaction readonly sur les 6 magasins
  const snapshot = await readAllStoresSnapshot();
  const profile = getStoredProfile();

  if (mode === 'light') {
    return validatePayloadForExport({
      app: 'tailora',
      v: 2,
      mode: 'light',
      profile,
      clients: snapshot.clients,
      measures: snapshot.measures,
      orders: snapshot.orders,
      payments: snapshot.payments,
      measureTemplates: snapshot.measureTemplates,
    });
  }

  // 2. Préparation et validation complète des données et photos hors transaction IndexedDB
  if (snapshot.orderPhotos.length > MAX_BACKUP_PHOTO_COUNT) {
    throw new BackupStorageError(
      `Trop de photos (${snapshot.orderPhotos.length}) pour une sauvegarde complète JSON (maximum ${MAX_BACKUP_PHOTO_COUNT}). Utilisez une sauvegarde légère.`
    );
  }

  let validatedBase: TailoraBackupV2Light;
  try {
    validatedBase = validateBackupPayload({
      app: 'tailora',
      v: 2,
      mode: 'light',
      profile,
      clients: snapshot.clients,
      measures: snapshot.measures,
      orders: snapshot.orders,
      payments: snapshot.payments,
      measureTemplates: snapshot.measureTemplates,
    }) as TailoraBackupV2Light;
  } catch (err) {
    if (err instanceof BackupFormatError) {
      throw new BackupStorageError(
        `Impossible d'exporter la sauvegarde : ${err.message}`
      );
    }
    throw err;
  }

  const orderIds = new Set<number>();
  for (const order of validatedBase.orders) {
    if (order.id !== undefined) {
      orderIds.add(order.id);
    }
  }

  const serializedPhotos: SerializedOrderPhoto[] = [];
  let totalBytes = 0;

  for (const photo of snapshot.orderPhotos) {
    if (!isPlainObject(photo)) {
      throw new BackupStorageError(
        'Une photo enregistrée est invalide et ne peut pas être exportée.'
      );
    }
    if (!isValidOptionalId(photo.id) || !isValidOptionalString(photo.date)) {
      throw new BackupStorageError(
        "Les métadonnées d'une photo sont invalides et ne peuvent pas être exportées."
      );
    }
    if (photo.category !== 'modele' && photo.category !== 'tissu') {
      throw new BackupStorageError(
        'Une photo possède une catégorie invalide et ne peut pas être exportée.'
      );
    }
    if (
      typeof photo.oid !== 'number' ||
      !Number.isFinite(photo.oid) ||
      photo.oid < 0 ||
      !orderIds.has(photo.oid)
    ) {
      throw new BackupStorageError(
        'Une photo est rattachée à une commande introuvable (orpheline) et ne peut pas être exportée en sauvegarde complète. Utilisez une sauvegarde légère.'
      );
    }
    if (
      photo.mimeType !== 'image/jpeg' ||
      !(photo.blob instanceof Blob) ||
      photo.blob.type !== 'image/jpeg'
    ) {
      throw new BackupStorageError(
        "Une photo enregistrée n'est pas un fichier JPEG valide et ne peut pas être exportée."
      );
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await photo.blob.arrayBuffer();
    } catch {
      throw new BackupStorageError(
        'Mémoire insuffisante pour lire les photos lors de la sauvegarde.'
      );
    }

    if (buffer.byteLength === 0) {
      throw new BackupStorageError(
        'Une photo enregistrée est vide et ne peut pas être exportée.'
      );
    }
    if (buffer.byteLength > MAX_BACKUP_PHOTO_BYTES) {
      throw new BackupStorageError(
        'Une photo dépasse la taille maximale autorisée (2 Mo) pour la sauvegarde.'
      );
    }
    totalBytes += buffer.byteLength;
    if (totalBytes > MAX_BACKUP_PHOTOS_TOTAL_BYTES) {
      throw new BackupStorageError(
        'La taille totale des photos dépasse la limite de sauvegarde JSON (25 Mo). Utilisez une sauvegarde légère.'
      );
    }

    const bytes = new Uint8Array(buffer);
    if (!hasJpegSignature(bytes)) {
      throw new BackupStorageError(
        "Le contenu réel d'une photo ne correspond pas à une image JPEG valide."
      );
    }

    let dataBase64: string;
    try {
      dataBase64 = bytesToBase64(bytes);
    } catch {
      throw new BackupStorageError(
        "Mémoire insuffisante lors de l'encodage des photos."
      );
    }

    serializedPhotos.push({
      ...(photo.id !== undefined ? { id: photo.id } : {}),
      oid: photo.oid,
      category: photo.category,
      mimeType: 'image/jpeg',
      dataBase64,
      date:
        typeof photo.date === 'string' ? photo.date : new Date().toISOString(),
    });
  }

  return validatePayloadForExport({
    app: 'tailora',
    v: 2,
    mode: 'full',
    ...(validatedBase.profile !== undefined
      ? { profile: validatedBase.profile }
      : {}),
    clients: validatedBase.clients,
    measures: validatedBase.measures,
    orders: validatedBase.orders,
    payments: validatedBase.payments,
    measureTemplates: validatedBase.measureTemplates,
    orderPhotos: serializedPhotos,
  });
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isValidOptionalId(v: unknown): boolean {
  return v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
}

function isValidOptionalString(v: unknown): boolean {
  return v === undefined || typeof v === 'string';
}

function validateClientRecord(r: unknown): Client {
  if (!isPlainObject(r)) {
    throw new BackupFormatError('Client invalide dans la sauvegarde.');
  }
  if (!isValidOptionalId(r.id)) {
    throw new BackupFormatError('Identifiant client invalide dans la sauvegarde.');
  }
  if (typeof r.name !== 'string' || !r.name.trim()) {
    throw new BackupFormatError('Nom de client manquant dans la sauvegarde.');
  }
  if (
    !isValidOptionalString(r.tel) ||
    !isValidOptionalString(r.adr) ||
    !isValidOptionalString(r.date)
  ) {
    throw new BackupFormatError('Champs client invalides dans la sauvegarde.');
  }
  return {
    ...(r.id !== undefined ? { id: r.id as number } : {}),
    name: r.name.trim(),
    tel: typeof r.tel === 'string' ? r.tel.trim() : '',
    adr: typeof r.adr === 'string' ? r.adr.trim() : '',
    date: typeof r.date === 'string' ? r.date : new Date().toISOString(),
  };
}

function validateMeasureRecord(r: unknown): MeasureProfile {
  if (!isPlainObject(r)) {
    throw new BackupFormatError('Profil de mesures invalide dans la sauvegarde.');
  }
  if (!isValidOptionalId(r.id)) {
    throw new BackupFormatError('Identifiant de mesures invalide.');
  }
  if (typeof r.cid !== 'number' || !Number.isFinite(r.cid)) {
    throw new BackupFormatError('Référence client invalide dans les mesures.');
  }
  if (typeof r.name !== 'string' || !r.name.trim()) {
    throw new BackupFormatError('Nom de vêtement manquant dans les mesures.');
  }
  if (!Array.isArray(r.f)) {
    throw new BackupFormatError('Liste de mesures invalide dans la sauvegarde.');
  }
  const fields: [string, string][] = r.f.map((entry) => {
    if (
      !Array.isArray(entry) ||
      entry.length < 2 ||
      typeof entry[0] !== 'string' ||
      typeof entry[1] !== 'string'
    ) {
      throw new BackupFormatError('Champ de mesure invalide dans la sauvegarde.');
    }
    return [entry[0], entry[1]];
  });
  if (!isValidOptionalString(r.date)) {
    throw new BackupFormatError('Date de mesures invalide dans la sauvegarde.');
  }
  return {
    ...(r.id !== undefined ? { id: r.id as number } : {}),
    cid: r.cid,
    name: r.name.trim(),
    f: fields,
    date: typeof r.date === 'string' ? r.date : new Date().toISOString(),
  };
}

function validateOrderRecord(r: unknown): Order {
  if (!isPlainObject(r)) {
    throw new BackupFormatError('Commande invalide dans la sauvegarde.');
  }
  if (!isValidOptionalId(r.id)) {
    throw new BackupFormatError('Identifiant de commande invalide.');
  }
  if (typeof r.cid !== 'number' || !Number.isFinite(r.cid)) {
    throw new BackupFormatError('Référence client invalide dans une commande.');
  }
  if (typeof r.items !== 'string' || !r.items.trim()) {
    throw new BackupFormatError('Articles manquants dans une commande.');
  }
  if (typeof r.price !== 'number' || !Number.isFinite(r.price) || r.price < 0) {
    throw new BackupFormatError('Prix invalide dans une commande.');
  }
  if (typeof r.st !== 'string' || !r.st.trim()) {
    throw new BackupFormatError('Statut manquant dans une commande.');
  }
  if (
    !isValidOptionalString(r.due) ||
    !isValidOptionalString(r.note) ||
    !isValidOptionalString(r.date)
  ) {
    throw new BackupFormatError('Champs de commande invalides.');
  }
  return {
    ...(r.id !== undefined ? { id: r.id as number } : {}),
    cid: r.cid,
    items: r.items.trim(),
    price: r.price,
    due: typeof r.due === 'string' ? r.due : '',
    note: typeof r.note === 'string' ? r.note : '',
    st: r.st,
    date: typeof r.date === 'string' ? r.date : new Date().toISOString(),
  };
}

function validatePaymentRecord(r: unknown): Payment {
  if (!isPlainObject(r)) {
    throw new BackupFormatError('Paiement invalide dans la sauvegarde.');
  }
  if (!isValidOptionalId(r.id)) {
    throw new BackupFormatError('Identifiant de paiement invalide.');
  }
  if (typeof r.oid !== 'number' || !Number.isFinite(r.oid)) {
    throw new BackupFormatError('Référence commande invalide dans un paiement.');
  }
  if (typeof r.amt !== 'number' || !Number.isFinite(r.amt) || r.amt <= 0) {
    throw new BackupFormatError('Montant invalide dans un paiement.');
  }
  if (typeof r.pm !== 'string' || !r.pm.trim()) {
    throw new BackupFormatError('Moyen de paiement manquant dans la sauvegarde.');
  }
  if (!isValidOptionalString(r.date)) {
    throw new BackupFormatError('Date de paiement invalide.');
  }
  return {
    ...(r.id !== undefined ? { id: r.id as number } : {}),
    oid: r.oid,
    amt: r.amt,
    pm: r.pm,
    date: typeof r.date === 'string' ? r.date : new Date().toISOString(),
  };
}

function validateMeasureTemplateRecord(r: unknown): MeasureTemplate {
  if (!isPlainObject(r)) {
    throw new BackupFormatError('Modèle de mesures invalide dans la sauvegarde.');
  }
  if (!isValidOptionalId(r.id)) {
    throw new BackupFormatError('Identifiant de modèle invalide dans la sauvegarde.');
  }
  if (
    typeof r.category !== 'string' ||
    !VALID_TEMPLATE_CATEGORIES.includes(r.category as MeasureTemplateCategory)
  ) {
    throw new BackupFormatError('Catégorie de modèle invalide dans la sauvegarde.');
  }
  if (typeof r.garment !== 'string' || !r.garment.trim()) {
    throw new BackupFormatError('Nom de vêtement manquant dans un modèle.');
  }
  if (!Array.isArray(r.fields)) {
    throw new BackupFormatError('Champs de modèle invalides dans la sauvegarde.');
  }
  const fields: string[] = [];
  const seen = new Set<string>();
  for (const rawField of r.fields) {
    if (typeof rawField !== 'string' || !rawField.trim()) {
      throw new BackupFormatError('Champ de modèle invalide dans la sauvegarde.');
    }
    const label = rawField.trim();
    const key = label.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(key)) {
      throw new BackupFormatError('Doublon de mesure dans un modèle de la sauvegarde.');
    }
    seen.add(key);
    fields.push(label);
  }
  if (fields.length === 0) {
    throw new BackupFormatError('Modèle de mesures vide dans la sauvegarde.');
  }
  if (!isValidOptionalString(r.date)) {
    throw new BackupFormatError('Date de modèle invalide dans la sauvegarde.');
  }
  return {
    ...(r.id !== undefined ? { id: r.id as number } : {}),
    category: r.category as MeasureTemplateCategory,
    garment: r.garment.trim(),
    fields,
    date: typeof r.date === 'string' ? r.date : new Date().toISOString(),
  };
}

function validateSerializedOrderPhoto(
  r: unknown,
  orderIds: Set<number>
): { serialized: SerializedOrderPhoto; byteLength: number } {
  if (!isPlainObject(r)) {
    throw new BackupFormatError('Photo invalide dans la sauvegarde.');
  }
  if (!isValidOptionalId(r.id)) {
    throw new BackupFormatError('Identifiant photo invalide dans la sauvegarde.');
  }
  if (
    typeof r.oid !== 'number' ||
    !Number.isFinite(r.oid) ||
    r.oid < 0 ||
    !orderIds.has(r.oid)
  ) {
    throw new BackupFormatError(
      'Référence de commande invalide ou introuvable pour une photo.'
    );
  }
  if (r.category !== 'modele' && r.category !== 'tissu') {
    throw new BackupFormatError('Catégorie de photo invalide dans la sauvegarde.');
  }
  if (r.mimeType !== 'image/jpeg') {
    throw new BackupFormatError('Type MIME photo non autorisé dans la sauvegarde.');
  }
  if (typeof r.dataBase64 !== 'string') {
    throw new BackupFormatError('Données Base64 manquantes pour une photo.');
  }
  const cleanB64 = r.dataBase64.trim();
  const byteLength = getBase64DecodedByteLength(cleanB64);
  if (byteLength <= 0 || byteLength > MAX_BACKUP_PHOTO_BYTES) {
    throw new BackupFormatError(
      'Une photo dépasse la taille maximale autorisée (2 Mo).'
    );
  }
  if (!isValidOptionalString(r.date)) {
    throw new BackupFormatError('Date de photo invalide dans la sauvegarde.');
  }
  return {
    serialized: {
      ...(r.id !== undefined ? { id: r.id as number } : {}),
      oid: r.oid,
      category: r.category,
      mimeType: 'image/jpeg',
      dataBase64: cleanB64,
      date: typeof r.date === 'string' ? r.date : new Date().toISOString(),
    },
    byteLength,
  };
}

function validateProfile(rawProfile: unknown): AtelierProfile | undefined {
  if (rawProfile === undefined || rawProfile === null) {
    return undefined;
  }
  if (!isPlainObject(rawProfile)) {
    throw new BackupFormatError('Profil atelier invalide dans la sauvegarde.');
  }
  if (
    !isValidOptionalString(rawProfile.atelier) ||
    !isValidOptionalString(rawProfile.name) ||
    !isValidOptionalString(rawProfile.photo)
  ) {
    throw new BackupFormatError('Champs du profil atelier invalides.');
  }
  return {
    atelier: typeof rawProfile.atelier === 'string' ? rawProfile.atelier.trim() : '',
    name: typeof rawProfile.name === 'string' ? rawProfile.name.trim() : '',
    photo: typeof rawProfile.photo === 'string' ? rawProfile.photo : '',
  };
}

export function validateBackupPayload(raw: unknown): TailoraBackup {
  if (!isPlainObject(raw)) {
    throw new BackupFormatError();
  }
  if (raw.app !== 'tailora') {
    throw new BackupFormatError();
  }
  if (!V1_STORES.every((store) => Array.isArray(raw[store]))) {
    throw new BackupFormatError();
  }

  const version = raw.v === undefined ? 1 : raw.v;
  if (version !== 1 && version !== 2) {
    throw new BackupFormatError();
  }

  const clients = (raw.clients as unknown[]).map(validateClientRecord);
  const measures = (raw.measures as unknown[]).map(validateMeasureRecord);
  const orders = (raw.orders as unknown[]).map(validateOrderRecord);
  const payments = (raw.payments as unknown[]).map(validatePaymentRecord);
  const profile = validateProfile(raw.profile);

  if (version === 1) {
    return {
      app: 'tailora',
      v: 1,
      ...(profile !== undefined ? { profile } : {}),
      clients,
      measures,
      orders,
      payments,
    };
  }

  // Format v2 : mode 'light' ou 'full' obligatoire + measureTemplates obligatoire
  if (raw.mode !== 'light' && raw.mode !== 'full') {
    throw new BackupFormatError('Mode de sauvegarde v2 invalide ou manquant.');
  }
  if (!Array.isArray(raw.measureTemplates)) {
    throw new BackupFormatError(
      'Liste des modèles personnalisés manquante dans la sauvegarde v2.'
    );
  }
  const measureTemplates = (raw.measureTemplates as unknown[]).map(
    validateMeasureTemplateRecord
  );

  if (raw.mode === 'light') {
    if (
      raw.orderPhotos !== undefined &&
      (!Array.isArray(raw.orderPhotos) || raw.orderPhotos.length > 0)
    ) {
      throw new BackupFormatError(
        'Une sauvegarde légère ne doit pas contenir de photos.'
      );
    }
    return {
      app: 'tailora',
      v: 2,
      mode: 'light',
      ...(profile !== undefined ? { profile } : {}),
      clients,
      measures,
      orders,
      payments,
      measureTemplates,
    };
  }

  // Format v2 complet : orderPhotos obligatoire et validé strictement
  if (!Array.isArray(raw.orderPhotos)) {
    throw new BackupFormatError(
      'Photos manquantes dans une sauvegarde complète v2.'
    );
  }
  if (raw.orderPhotos.length > MAX_BACKUP_PHOTO_COUNT) {
    throw new BackupFormatError(
      `Nombre de photos excessif dans la sauvegarde (maximum ${MAX_BACKUP_PHOTO_COUNT}).`
    );
  }

  const orderIds = new Set<number>();
  for (const order of orders) {
    if (order.id !== undefined) {
      orderIds.add(order.id);
    }
  }

  const orderPhotos: SerializedOrderPhoto[] = [];
  let totalPhotoBytes = 0;
  for (const rawPhoto of raw.orderPhotos as unknown[]) {
    const validated = validateSerializedOrderPhoto(rawPhoto, orderIds);
    totalPhotoBytes += validated.byteLength;
    if (totalPhotoBytes > MAX_BACKUP_PHOTOS_TOTAL_BYTES) {
      throw new BackupFormatError(
        'La taille totale des photos dépasse la limite autorisée (25 Mo).'
      );
    }
    orderPhotos.push(validated.serialized);
  }

  return {
    app: 'tailora',
    v: 2,
    mode: 'full',
    ...(profile !== undefined ? { profile } : {}),
    clients,
    measures,
    orders,
    payments,
    measureTemplates,
    orderPhotos,
  };
}

function prepareOrderPhotosForRestore(backup: TailoraBackup): OrderPhoto[] {
  if (backup.v !== 2 || backup.mode !== 'full') {
    return [];
  }
  return backup.orderPhotos.map((p) => {
    const bytes = decodeBase64ToBytes(p.dataBase64);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    let blob: Blob;
    try {
      blob = new Blob([buffer], { type: 'image/jpeg' });
    } catch {
      throw new BackupStorageError(
        'Mémoire insuffisante pour reconstruire les photos. Les données précédentes ont été conservées.'
      );
    }
    return {
      ...(p.id !== undefined ? { id: p.id } : {}),
      oid: p.oid,
      category: p.category,
      blob,
      mimeType: 'image/jpeg',
      date: p.date,
    };
  });
}

function formatStorageErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && err.name === 'QuotaExceededError') {
    return 'Espace de stockage insuffisant sur cet appareil pour restaurer la sauvegarde. Les données précédentes ont été conservées.';
  }
  return err instanceof Error ? err.message : 'Erreur de stockage IndexedDB.';
}

function restoreIndexedDbAtomic(
  backup: TailoraBackup,
  decodedPhotos: OrderPhoto[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!dbInstance) {
      reject(new BackupStorageError('Base IndexedDB non initialisée.'));
      return;
    }

    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(new BackupStorageError(formatStorageErrorMessage(err)));
    };

    try {
      const tx = dbInstance.transaction([...STORES], 'readwrite');

      tx.oncomplete = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      tx.onerror = () => fail(tx.error);
      tx.onabort = () => fail(tx.error);

      const writeStore = <K extends StoreName>(
        name: K,
        records: StoreRecordMap[K][]
      ) => {
        const store = tx.objectStore(name);
        store.clear();
        for (const record of records) {
          store.put(record);
        }
      };

      writeStore('clients', backup.clients);
      writeStore('measures', backup.measures);
      writeStore('orders', backup.orders);
      writeStore('payments', backup.payments);

      if (backup.v === 1) {
        // Restauration v1 : conserve measureTemplates, supprime les anciennes photos
        tx.objectStore('orderPhotos').clear();
      } else {
        writeStore('measureTemplates', backup.measureTemplates);
        if (backup.mode === 'full') {
          writeStore('orderPhotos', decodedPhotos);
        } else {
          tx.objectStore('orderPhotos').clear();
        }
      }
    } catch (err) {
      fail(err);
    }
  });
}

function restoreMemoryAtomic(
  backup: TailoraBackup,
  decodedPhotos: OrderPhoto[]
): void {
  if (!memStore) {
    throw new BackupStorageError('Stockage mémoire non initialisé.');
  }

  const prevStore: Record<StoreName, unknown[]> = {
    clients: memStore.clients.map((x) => ({ ...(x as object) })),
    measures: memStore.measures.map((x) => ({ ...(x as object) })),
    orders: memStore.orders.map((x) => ({ ...(x as object) })),
    payments: memStore.payments.map((x) => ({ ...(x as object) })),
    measureTemplates: memStore.measureTemplates.map((x) => ({ ...(x as object) })),
    orderPhotos: memStore.orderPhotos.map((x) => ({ ...(x as object) })),
  };
  const prevNextId = { ...memNextId };

  try {
    for (const storeName of V1_STORES) {
      memStore[storeName] = [];
      memNextId[storeName] = 0;
    }
    for (const r of backup.clients) memPut('clients', r);
    for (const r of backup.measures) memPut('measures', r);
    for (const r of backup.orders) memPut('orders', r);
    for (const r of backup.payments) memPut('payments', r);

    memStore.orderPhotos = [];
    memNextId.orderPhotos = 0;

    if (backup.v === 2) {
      memStore.measureTemplates = [];
      memNextId.measureTemplates = 0;
      for (const r of backup.measureTemplates) memPut('measureTemplates', r);
      if (backup.mode === 'full') {
        for (const r of decodedPhotos) memPut('orderPhotos', r);
      }
    }
  } catch (err) {
    memStore = prevStore;
    Object.keys(memNextId).forEach((k) => delete memNextId[k as StoreName]);
    Object.assign(memNextId, prevNextId);
    throw new BackupStorageError(
      err instanceof Error
        ? err.message
        : 'Erreur de stockage mémoire lors de la restauration.'
    );
  }
}

export async function restoreBackupPayload(
  rawBackup: unknown,
  onProfileError?: () => void
): Promise<void> {
  // 1. Valide l'intégralité de la sauvegarde AVANT toute écriture/suppression
  const backup = validateBackupPayload(rawBackup);

  // 2. Décode toutes les photos hors transaction IndexedDB
  const decodedPhotos = prepareOrderPhotosForRestore(backup);

  // 3. Exécute une restauration atomique sur les magasins concernés
  if (memStore) {
    restoreMemoryAtomic(backup, decodedPhotos);
  } else {
    await restoreIndexedDbAtomic(backup, decodedPhotos);
  }

  // 4. Met à jour tl_prof uniquement après succès de la base
  if (backup.profile !== undefined) {
    saveStoredProfile(backup.profile, onProfileError);
  } else {
    lsSet(PROFILE_STORAGE_KEY, null, onProfileError);
  }
}

export function getRestoreConfirmationMessage(
  backup: TailoraBackup,
  existingPhotoCount: number
): string {
  if (backup.v === 1) {
    return existingPhotoCount > 0
      ? `Attention : cette ancienne sauvegarde (v1) ne contient pas de photos. Les ${existingPhotoCount} photo(s) actuellement enregistrées sur cet appareil seront supprimées pour éviter toute erreur sur les commandes. Vos modèles personnalisés seront conservés. Continuer ?`
      : 'Remplacer les données actuelles par cette sauvegarde v1 ? Vos modèles personnalisés existants seront conservés.';
  }
  if (backup.mode === 'light') {
    return existingPhotoCount > 0
      ? `Cette sauvegarde légère ne contient pas de photos. Les ${existingPhotoCount} photo(s) actuellement enregistrées sur cet appareil seront supprimées pour éviter toute confusion avec les commandes restaurées. Remplacer les données actuelles ?`
      : 'Remplacer les données actuelles (clients, mesures, commandes, paiements et modèles personnalisés) par cette sauvegarde légère sans photos ?';
  }
  return `Remplacer toutes les données actuelles (clients, mesures, commandes, paiements, modèles personnalisés et ${backup.orderPhotos.length} photo(s)) par cette sauvegarde complète ?`;
}

export async function getOrderPhotosByOrderId(
  orderId: number
): Promise<OrderPhoto[]> {
  if (memStore) {
    return (memStore.orderPhotos as OrderPhoto[])
      .filter((p) => p.oid === orderId)
      .map((p) => ({ ...p }));
  }
  return new Promise((resolve, reject) => {
    if (!dbInstance) {
      reject(new Error('Base IndexedDB non initialisée.'));
      return;
    }
    try {
      const tx = dbInstance.transaction('orderPhotos', 'readonly');
      const store = tx.objectStore('orderPhotos');
      const index = store.index('by_oid');
      const range =
        typeof IDBKeyRange !== 'undefined'
          ? IDBKeyRange.only(orderId)
          : orderId;
      const req = index.getAll(range);
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () =>
        reject(
          req.error || new Error('Erreur de lecture des photos par commande.')
        );
    } catch (err) {
      reject(err);
    }
  });
}

export async function getOrderPhotosStats(): Promise<{
  count: number;
  totalBytes: number;
}> {
  const photos = await getAllRecords<OrderPhoto>('orderPhotos');
  let totalBytes = 0;
  for (const p of photos) {
    if (p.blob instanceof Blob) {
      totalBytes += p.blob.size;
    }
  }
  return { count: photos.length, totalBytes };
}

export function deleteOrderWithRelations(orderId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (memStore) {
      const prevOrders = [...memStore.orders];
      const prevPayments = [...memStore.payments];
      const prevPhotos = [...memStore.orderPhotos];
      try {
        memStore.orders = memStore.orders.filter(
          (o: any) => o.id !== orderId
        );
        memStore.payments = memStore.payments.filter(
          (p: any) => p.oid !== orderId
        );
        memStore.orderPhotos = memStore.orderPhotos.filter(
          (ph: any) => ph.oid !== orderId
        );
        resolve();
      } catch (err) {
        memStore.orders = prevOrders;
        memStore.payments = prevPayments;
        memStore.orderPhotos = prevPhotos;
        reject(new Error('Erreur lors de la suppression en mémoire.'));
      }
      return;
    }

    if (!dbInstance) {
      reject(new Error('Base IndexedDB non initialisée.'));
      return;
    }

    try {
      const tx = dbInstance.transaction(
        ['orders', 'payments', 'orderPhotos'],
        'readwrite'
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(
          tx.error ||
            new Error('Erreur de suppression atomique de la commande.')
        );
      tx.onabort = () =>
        reject(tx.error || new Error('Suppression atomique annulée.'));

      const ordersStore = tx.objectStore('orders');
      const paymentsStore = tx.objectStore('payments');
      const photosStore = tx.objectStore('orderPhotos');

      ordersStore.delete(orderId);

      const pReq = paymentsStore.getAll();
      pReq.onsuccess = () => {
        const payments = pReq.result || [];
        for (const p of payments) {
          if (p.oid === orderId && p.id != null) {
            paymentsStore.delete(p.id);
          }
        }
      };

      const photoIndex = photosStore.index('by_oid');
      const range =
        typeof IDBKeyRange !== 'undefined'
          ? IDBKeyRange.only(orderId)
          : orderId;
      const phReq = photoIndex.getAll(range);
      phReq.onsuccess = () => {
        const photos = phReq.result || [];
        for (const ph of photos) {
          if (ph.id != null) {
            photosStore.delete(ph.id);
          }
        }
      };
    } catch (err) {
      reject(err);
    }
  });
}


