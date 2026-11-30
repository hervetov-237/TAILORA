import type {
  Client,
  MeasureTemplate,
  MeasureTemplateCategory,
  Order,
  OrderPhoto,
  OrderPhotoCategory,
  Payment,
  PresetMeasureTemplate,
} from '../types/tailora';

export const ORDER_STATUSES = [
  'Nouvelle commande',
  'En cours',
  'En essayage',
  'À retoucher',
  'Terminée',
  'Livrée',
  'Annulée',
] as const;

export const PAYMENT_METHODS = [
  'Espèces',
  'Orange Money',
  'MTN Mobile Money',
  'Virement bancaire',
  'Autre',
] as const;

export const STANDARD_MEASURES = [
  'Poitrine',
  'Taille',
  'Hanches',
  'Épaules',
  'Longueur manche',
  'Longueur vêtement',
  'Tour de cou',
] as const;

export const MEASURE_TEMPLATE_CATEGORIES: readonly MeasureTemplateCategory[] = [
  'femme',
  'homme',
  'enfant',
] as const;

export const MEASURE_CATEGORY_LABELS: Record<MeasureTemplateCategory, string> = {
  femme: 'Femme',
  homme: 'Homme',
  enfant: 'Enfant',
};

export const PRESET_MEASURE_TEMPLATES: readonly PresetMeasureTemplate[] = [
  // Femme
  {
    presetId: 'preset-femme-robe',
    category: 'femme',
    garment: 'Robe',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Tour de bassin',
      'Carrure',
      'Longueur épaule',
      'Longueur manche',
      'Tour de bras',
      'Longueur robe',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-femme-jupe',
    category: 'femme',
    garment: 'Jupe',
    fields: ['Tour de taille', 'Tour de bassin', 'Longueur jupe'],
    isSystem: true,
  },
  {
    presetId: 'preset-femme-pantalon',
    category: 'femme',
    garment: 'Pantalon',
    fields: [
      'Tour de taille',
      'Tour de bassin',
      'Longueur pantalon',
      'Tour de cuisse',
      'Tour de genou',
      'Bas pantalon',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-femme-chemisier',
    category: 'femme',
    garment: 'Chemisier',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Carrure',
      'Longueur dos',
      'Longueur manche',
      'Tour de bras',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-femme-ensemble',
    category: 'femme',
    garment: 'Ensemble',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Tour de bassin',
      'Carrure',
      'Longueur épaule',
      'Longueur manche',
      'Tour de bras',
      'Longueur haut',
      'Longueur bas',
      'Tour de cuisse',
      'Bas pantalon',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-femme-kaba',
    category: 'femme',
    garment: 'Kaba / boubou',
    fields: [
      'Longueur vêtement',
      'Tour de poitrine',
      'Carrure',
      'Longueur manche',
      'Tour de bras',
      'Envergure',
    ],
    isSystem: true,
  },
  // Homme
  {
    presetId: 'preset-homme-chemise',
    category: 'homme',
    garment: 'Chemise',
    fields: [
      'Tour de cou',
      'Tour de poitrine',
      'Tour de taille',
      'Carrure',
      'Longueur manche',
      'Tour de bras',
      'Longueur chemise',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-homme-pantalon',
    category: 'homme',
    garment: 'Pantalon',
    fields: [
      'Tour de taille',
      'Tour de bassin',
      'Longueur pantalon',
      'Tour de cuisse',
      'Tour de genou',
      'Bas pantalon',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-homme-costume',
    category: 'homme',
    garment: 'Costume',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Tour de bassin',
      'Carrure',
      'Longueur veste',
      'Longueur manche',
      'Tour de bras',
      'Longueur pantalon',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-homme-veste',
    category: 'homme',
    garment: 'Veste',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Carrure',
      'Longueur veste',
      'Longueur manche',
      'Tour de bras',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-homme-boubou',
    category: 'homme',
    garment: 'Boubou',
    fields: [
      'Longueur vêtement',
      'Tour de poitrine',
      'Carrure',
      'Longueur manche',
      'Tour de bras',
      'Envergure',
    ],
    isSystem: true,
  },
  // Enfant
  {
    presetId: 'preset-enfant-robe',
    category: 'enfant',
    garment: 'Robe',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Tour de bassin',
      'Carrure',
      'Longueur robe',
      'Longueur manche',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-enfant-chemise',
    category: 'enfant',
    garment: 'Chemise',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Carrure',
      'Longueur chemise',
      'Longueur manche',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-enfant-pantalon',
    category: 'enfant',
    garment: 'Pantalon',
    fields: [
      'Tour de taille',
      'Tour de bassin',
      'Longueur pantalon',
      'Tour de cuisse',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-enfant-ensemble',
    category: 'enfant',
    garment: 'Ensemble',
    fields: [
      'Tour de poitrine',
      'Tour de taille',
      'Tour de bassin',
      'Carrure',
      'Longueur manche',
      'Longueur haut',
      'Longueur bas',
      'Tour de cuisse',
    ],
    isSystem: true,
  },
  {
    presetId: 'preset-enfant-short',
    category: 'enfant',
    garment: 'Short',
    fields: ['Tour de taille', 'Tour de bassin', 'Longueur short'],
    isSystem: true,
  },
  {
    presetId: 'preset-enfant-tenue-traditionnelle',
    category: 'enfant',
    garment: 'Tenue traditionnelle',
    fields: [
      'Longueur vêtement',
      'Tour de poitrine',
      'Carrure',
      'Longueur manche',
      'Tour de taille',
    ],
    isSystem: true,
  },
];

export const DEFAULT_TIME_ZONE = 'Africa/Douala';

export const formatCurrency = (n?: number): string =>
  new Intl.NumberFormat('fr-FR').format(
    typeof n === 'number' && Number.isFinite(n) ? n : 0
  ) + ' FCFA';

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const formatDateShort = (d?: string, timeZone?: string): string => {
  if (!d) return '—';
  const match = DATE_ONLY_RE.exec(d.trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const localDate = new Date(year, month - 1, day);
    if (
      Number.isNaN(localDate.getTime()) ||
      localDate.getFullYear() !== year ||
      localDate.getMonth() !== month - 1 ||
      localDate.getDate() !== day
    ) {
      return '—';
    }
    return localDate.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
    });
  }

  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    ...(timeZone ? { timeZone } : {}),
  });
};

export const formatDateTime = (d?: string, timeZone?: string): string => {
  if (!d) return '—';
  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString('fr-FR', {
    dateStyle: 'short',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  });
};

export const getInitials = (name?: string): string =>
  (name || '?')
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

export const todayIso = (
  now: Date = new Date(),
  timeZone?: string
): string => {
  if (timeZone) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const getPaidAmount = (order: Order, payments: Payment[]): number =>
  payments
    .filter((p) => p.oid == order.id)
    .reduce(
      (acc, p) => acc + (Number.isFinite(p.amt) ? p.amt : 0),
      0
    );

export const getOrderBalance = (order: Order, payments: Payment[]): number => {
  const price = Number.isFinite(order.price) ? order.price : 0;
  return price - getPaidAmount(order, payments);
};

export const isOrderLive = (order: Order): boolean =>
  !['Livrée', 'Annulée'].includes(order.st);

export const isOrderLate = (
  order: Order,
  referenceDate: Date = new Date(),
  timeZone?: string
): boolean =>
  Boolean(order.due && order.due < todayIso(referenceDate, timeZone) && isOrderLive(order));

export const findClientById = (
  clients: Client[],
  id: number
): Client | { name: string; tel?: string; adr?: string } =>
  clients.find((c) => c.id == id) || { name: '(client supprimé)' };

export const hasValidPhone = (tel?: string): boolean =>
  (tel || '').replace(/\D/g, '').length > 0;

export const buildWhatsappUrl = (tel?: string, message = ''): string => {
  let num = (tel || '').replace(/\D/g, '');
  if (!num) return '';
  if (num.length === 9) {
    num = '237' + num;
  }
  return `https://wa.me/${num}?text=${encodeURIComponent(message)}`;
};

/* ---- Validations métier ---- */

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function validateClientInput(input: {
  name?: unknown;
  tel?: unknown;
  adr?: unknown;
}): ValidationResult<{ name: string; tel: string; adr: string }> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) {
    return { ok: false, error: 'Le nom du client est obligatoire.' };
  }
  const tel = typeof input.tel === 'string' ? input.tel.trim() : '';
  const adr = typeof input.adr === 'string' ? input.adr.trim() : '';
  return { ok: true, value: { name, tel, adr } };
}

export function normalizeMeasureFieldKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function reorderListItem<T>(
  list: readonly T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function createCustomTemplateCopyFromPreset(
  preset: PresetMeasureTemplate
): Omit<MeasureTemplate, 'id' | 'date'> {
  return {
    category: preset.category,
    garment: `${preset.garment} (perso)`,
    fields: [...preset.fields],
  };
}

export function isPresetMeasureTemplate(
  tpl: PresetMeasureTemplate | MeasureTemplate
): tpl is PresetMeasureTemplate {
  return 'isSystem' in tpl && tpl.isSystem === true;
}

export function validateMeasureTemplateInput(input: {
  category: unknown;
  garment: unknown;
  fields: unknown[];
}): ValidationResult<{
  category: MeasureTemplateCategory;
  garment: string;
  fields: string[];
}> {
  if (
    typeof input.category !== 'string' ||
    !MEASURE_TEMPLATE_CATEGORIES.includes(input.category as MeasureTemplateCategory)
  ) {
    return { ok: false, error: 'Veuillez choisir une catégorie valide (Femme, Homme ou Enfant).' };
  }

  const garment = typeof input.garment === 'string' ? input.garment.trim() : '';
  if (!garment) {
    return { ok: false, error: 'Veuillez indiquer le nom du vêtement pour le modèle.' };
  }

  const cleanedFields: string[] = [];
  const seen = new Set<string>();

  for (const rawField of input.fields) {
    const label = typeof rawField === 'string' ? rawField.trim() : '';
    if (!label) continue;
    const key = normalizeMeasureFieldKey(label);
    if (seen.has(key)) {
      return {
        ok: false,
        error: `La mesure « ${label} » est en double dans ce modèle.`,
      };
    }
    seen.add(key);
    cleanedFields.push(label);
  }

  if (cleanedFields.length === 0) {
    return {
      ok: false,
      error: 'Ajoutez au moins une mesure au modèle avant de l’enregistrer.',
    };
  }

  return {
    ok: true,
    value: {
      category: input.category as MeasureTemplateCategory,
      garment,
      fields: cleanedFields,
    },
  };
}

const POSITIVE_DECIMAL_RE = /^\d+(?:[.,]\d+)?$/;

export function parseOptionalMeasureCm(rawValue: string): ValidationResult<string> {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }
  if (trimmed.startsWith('-')) {
    const candidate = Number(trimmed.replace(',', '.'));
    if (Number.isFinite(candidate) && candidate < 0) {
      return {
        ok: false,
        error: 'Les valeurs de mesures ne peuvent pas être négatives.',
      };
    }
  }
  if (!POSITIVE_DECIMAL_RE.test(trimmed)) {
    return {
      ok: false,
      error: `Valeur invalide « ${trimmed} » : saisissez un nombre positif en cm (ex : 92 ou 92.5).`,
    };
  }
  const normalized = trimmed.replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) {
    return {
      ok: false,
      error: 'Chaque mesure renseignée doit être un nombre positif valide en cm.',
    };
  }
  return { ok: true, value: normalized };
}

export function validateMeasureInput(
  rawName: unknown,
  fields: Array<[string, string]>
): ValidationResult<{ name: string; fields: Array<[string, string]> }> {
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) {
    return { ok: false, error: 'Veuillez indiquer le vêtement concerné.' };
  }

  const cleaned: Array<[string, string]> = [];
  const seenLabels = new Set<string>();

  for (const [rawLabel, rawVal] of fields) {
    const label = rawLabel.trim();
    if (!label) continue;

    const key = normalizeMeasureFieldKey(label);
    if (seenLabels.has(key)) {
      return {
        ok: false,
        error: `La mesure « ${label} » apparaît en double.`,
      };
    }
    seenLabels.add(key);

    const parsedVal = parseOptionalMeasureCm(rawVal);
    if (!parsedVal.ok) {
      return {
        ok: false,
        error: `${label} : ${parsedVal.error}`,
      };
    }
    cleaned.push([label, parsedVal.value]);
  }

  if (cleaned.length === 0) {
    return {
      ok: false,
      error: "Ajoutez au moins un champ de mesure avant d'enregistrer.",
    };
  }
  return { ok: true, value: { name, fields: cleaned } };
}

export function validateOrderInput(
  input: {
    cid: unknown;
    items: unknown;
    price: unknown;
    dep: unknown;
    pm: unknown;
    due?: unknown;
    note?: unknown;
  },
  clients: Client[]
): ValidationResult<{
  cid: number;
  items: string;
  price: number;
  dep: number;
  pm: string;
  due: string;
  note: string;
}> {
  const cid = Number(input.cid);
  if (!Number.isInteger(cid) || !clients.some((c) => c.id == cid)) {
    return { ok: false, error: 'Client introuvable.' };
  }

  const items = typeof input.items === 'string' ? input.items.trim() : '';
  if (!items) {
    return { ok: false, error: 'Veuillez indiquer les vêtements commandés.' };
  }

  const price =
    typeof input.price === 'number'
      ? input.price
      : typeof input.price === 'string' && input.price.trim() !== ''
        ? Number(input.price)
        : NaN;

  if (!Number.isFinite(price) || price < 0) {
    return {
      ok: false,
      error: 'Le prix global doit être un nombre valide supérieur ou égal à 0.',
    };
  }

  const rawDep =
    input.dep === undefined || input.dep === null || input.dep === ''
      ? 0
      : typeof input.dep === 'number'
        ? input.dep
        : Number(input.dep);

  if (!Number.isFinite(rawDep) || rawDep < 0) {
    return {
      ok: false,
      error: "L'acompte doit être un nombre valide supérieur ou égal à 0.",
    };
  }

  if (rawDep > price) {
    return { ok: false, error: "L'acompte dépasse le prix global." };
  }

  const pm =
    typeof input.pm === 'string' && input.pm.trim()
      ? input.pm.trim()
      : PAYMENT_METHODS[0];
  const due = typeof input.due === 'string' ? input.due.trim() : '';
  const note = typeof input.note === 'string' ? input.note.trim() : '';

  return {
    ok: true,
    value: { cid, items, price, dep: rawDep, pm, due, note },
  };
}

export function validatePaymentInput(
  order: Order,
  payments: Payment[],
  rawAmount: unknown,
  rawPm: unknown
): ValidationResult<{ amt: number; pm: string }> {
  if (order.st === 'Annulée') {
    return {
      ok: false,
      error: "Impossible d'ajouter un paiement sur une commande annulée.",
    };
  }

  const amt =
    typeof rawAmount === 'number'
      ? rawAmount
      : typeof rawAmount === 'string' && rawAmount.trim() !== ''
        ? Number(rawAmount)
        : NaN;

  if (!Number.isFinite(amt) || amt <= 0) {
    return {
      ok: false,
      error: 'Le montant du paiement doit être un nombre supérieur à 0.',
    };
  }

  const balance = getOrderBalance(order, payments);
  if (amt > balance) {
    return { ok: false, error: 'Le montant dépasse le solde restant.' };
  }

  const pm =
    typeof rawPm === 'string' && rawPm.trim()
      ? rawPm.trim()
      : PAYMENT_METHODS[0];

  return { ok: true, value: { amt, pm } };
}

export async function compressOrderPhoto(file: File | Blob): Promise<Blob> {
  if (!file || !(file instanceof Blob) || file.size === 0) {
    throw new Error('Fichier image invalide ou vide.');
  }

  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        bitmap = null;
      }
    }

    let width = bitmap ? bitmap.width : 0;
    let height = bitmap ? bitmap.height : 0;

    if (!bitmap) {
      objectUrl = URL.createObjectURL(file);
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          width = img.width;
          height = img.height;
          resolve(true);
        };
        img.onerror = () => reject(new Error('Image illisible.'));
        img.src = objectUrl!;
      });
    }

    if (width <= 0 || height <= 0) {
      throw new Error('Dimensions d image invalides.');
    }

    const attempts = [
      { maxDim: 1280, quality: 0.78 },
      { maxDim: 1280, quality: 0.65 },
      { maxDim: 960, quality: 0.65 },
    ];

    let finalBlob: Blob | null = null;

    for (const attempt of attempts) {
      let w = width;
      let h = height;
      if (w > attempt.maxDim || h > attempt.maxDim) {
        if (w > h) {
          h = Math.round((h * attempt.maxDim) / w);
          w = attempt.maxDim;
        } else {
          w = Math.round((w * attempt.maxDim) / h);
          h = attempt.maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        throw new Error('Contexte canvas indisponible.');
      }

      if (bitmap) {
        ctx.drawImage(bitmap, 0, 0, w, h);
      } else if (objectUrl) {
        const img = await new Promise<HTMLImageElement>((res, rej) => {
          const image = new Image();
          image.onload = () => res(image);
          image.onerror = () => rej(new Error('Erreur de chargement image.'));
          image.src = objectUrl!;
        });
        ctx.drawImage(img, 0, 0, w, h);
      }

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', attempt.quality);
      });

      canvas.width = 0;
      canvas.height = 0;

      if (blob && blob.size > 0 && blob.size <= 2 * 1024 * 1024) {
        finalBlob = blob;
        break;
      }
    }

    if (!finalBlob) {
      throw new Error('Impossible de compresser la photo sous la limite de 2 Mo.');
    }

    if (finalBlob.type !== 'image/jpeg') {
      throw new Error("Le format final n'est pas un JPEG valide.");
    }

    const buffer = await finalBlob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
      throw new Error("Le contenu de l'image ne possède pas la signature JPEG valide.");
    }

    return finalBlob;
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : 'Échec du traitement de la photo.');
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {}
    }
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
    }
  }
}

export function validateOrderPhotoAddition(
  orderPhotos: OrderPhoto[],
  stats: { count: number; totalBytes: number },
  category: OrderPhotoCategory,
  blobSize: number
): { ok: boolean; error?: string } {
  const orderCategoryCount = orderPhotos.filter((p) => p.category === category).length;
  if (orderCategoryCount >= 3) {
    return {
      ok: false,
      error: `Maximum de 3 photos de catégorie « ${category === 'modele' ? 'Modèle' : 'Tissu'} » atteint pour cette commande.`,
    };
  }
  if (orderPhotos.length >= 6) {
    return { ok: false, error: 'Maximum de 6 photos par commande atteint.' };
  }
  if (stats.count >= 200) {
    return { ok: false, error: "Limite globale de 200 photos atteinte dans l'application." };
  }
  if (stats.totalBytes + blobSize > 25 * 1024 * 1024) {
    return { ok: false, error: "La taille totale des photos dépasse la limite de 25 Mo de l'application." };
  }
  if (blobSize > 2 * 1024 * 1024) {
    return { ok: false, error: 'La photo dépasse la taille maximale autorisée de 2 Mo.' };
  }
  return { ok: true };
}

