export type V1StoreName = 'clients' | 'measures' | 'orders' | 'payments';

export type StoreName =
  | V1StoreName
  | 'measureTemplates'
  | 'orderPhotos';

export type TabKey = 'home' | 'clients' | 'orders' | 'payments' | 'settings';

export interface Client {
  id?: number;
  name: string;
  tel?: string;
  adr?: string;
  date: string;
}

export type MeasureField = [string, string];

export interface MeasureProfile {
  id?: number;
  cid: number;
  name: string;
  f: MeasureField[];
  date: string;
}

export type MeasureTemplateCategory = 'femme' | 'homme' | 'enfant';

export interface MeasureTemplate {
  id?: number;
  category: MeasureTemplateCategory;
  garment: string;
  fields: string[];
  date: string;
}

export interface PresetMeasureTemplate {
  presetId: string;
  category: MeasureTemplateCategory;
  garment: string;
  fields: readonly string[];
  isSystem: true;
}

export interface Order {
  id?: number;
  cid: number;
  items: string;
  price: number;
  due?: string;
  note?: string;
  st: string;
  date: string;
}

export type OrderPhotoCategory = 'modele' | 'tissu';

export interface OrderPhoto {
  id?: number;
  oid: number;
  category: OrderPhotoCategory;
  blob: Blob;
  mimeType: 'image/jpeg';
  date: string;
}

export interface Payment {
  id?: number;
  oid: number;
  amt: number;
  pm: string;
  date: string;
}

export interface AtelierProfile {
  atelier?: string;
  name?: string;
  photo?: string;
}

export interface TailoraState {
  clients: Client[];
  measures: MeasureProfile[];
  orders: Order[];
  payments: Payment[];
}

export interface TailoraBackupV1 {
  app: 'tailora';
  v: 1;
  profile?: AtelierProfile;
  clients: Client[];
  measures: MeasureProfile[];
  orders: Order[];
  payments: Payment[];
}

export type BackupExportMode = 'full' | 'light';

export interface SerializedOrderPhoto {
  id?: number;
  oid: number;
  category: OrderPhotoCategory;
  mimeType: 'image/jpeg';
  dataBase64: string;
  date: string;
}

export interface TailoraBackupV2Light {
  app: 'tailora';
  v: 2;
  mode: 'light';
  profile?: AtelierProfile;
  clients: Client[];
  measures: MeasureProfile[];
  orders: Order[];
  payments: Payment[];
  measureTemplates: MeasureTemplate[];
}

export interface TailoraBackupV2Full {
  app: 'tailora';
  v: 2;
  mode: 'full';
  profile?: AtelierProfile;
  clients: Client[];
  measures: MeasureProfile[];
  orders: Order[];
  payments: Payment[];
  measureTemplates: MeasureTemplate[];
  orderPhotos: SerializedOrderPhoto[];
}

export type TailoraBackupV2 = TailoraBackupV2Light | TailoraBackupV2Full;

export type TailoraBackup = TailoraBackupV1 | TailoraBackupV2;

