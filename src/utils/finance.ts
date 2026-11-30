import type { Client, Order, Payment } from '../types/tailora';
import {
  DEFAULT_TIME_ZONE,
  findClientById,
  getOrderBalance,
  PAYMENT_METHODS,
  todayIso,
} from './tailora';

export type PeriodPreset =
  | 'today'
  | 'week'
  | 'month'
  | 'prevMonth'
  | 'year'
  | 'custom';

export type ChartGranularity = 'day' | 'week' | 'month';

export interface DateRange {
  start: string;
  end: string;
}

export interface ResolvedPeriod {
  preset: PeriodPreset;
  current: DateRange;
  previous: DateRange;
  label: string;
  previousLabel: string;
  isValidCustom: boolean;
  customError?: string;
}

export interface PaymentMethodStat {
  method: string;
  total: number;
  count: number;
  sharePercent: number;
}

export interface ChartBucket {
  key: string;
  label: string;
  fullLabel: string;
  total: number;
  count: number;
}

export interface EnrichedPayment {
  payment: Payment;
  dateKey: string;
  clientName: string;
  orderItems: string;
  orderExists: boolean;
  orderCancelled: boolean;
}

export interface FinancialStats {
  period: ResolvedPeriod;
  totalCollected: number;
  paymentCount: number;
  averagePayment: number;
  previousTotalCollected: number;
  previousPaymentCount: number;
  deltaAmount: number;
  deltaPercent: number | null;
  currentReceivableBalance: number;
  unpaidOrdersCount: number;
  byMethod: PaymentMethodStat[];
  ordersCreatedCount: number;
  ordersCurrentlyDeliveredCount: number;
  granularity: ChartGranularity;
  chartBuckets: ChartBucket[];
  periodPayments: EnrichedPayment[];
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_SHORT_FR = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];

const MONTH_LONG_FR = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

function parseDateKeyParts(
  key: string
): { year: number; month: number; day: number } | null {
  const match = DATE_KEY_RE.exec(key.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(check.getTime()) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidDateKey(value?: string): value is string {
  return typeof value === 'string' && parseDateKeyParts(value) !== null;
}

export function toLocalDateKey(
  input?: string | Date,
  timeZone: string = DEFAULT_TIME_ZONE
): string | null {
  if (!input) return null;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return todayIso(input, timeZone);
  }
  const trimmed = input.trim();
  if (!trimmed) return null;
  const direct = parseDateKeyParts(trimmed);
  if (direct) {
    return `${String(direct.year).padStart(4, '0')}-${String(direct.month).padStart(2, '0')}-${String(direct.day).padStart(2, '0')}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return todayIso(parsed, timeZone);
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const parts = parseDateKeyParts(dateKey);
  if (!parts) return dateKey;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return formatUtcDateKey(d);
}

export function diffDaysInclusive(startKey: string, endKey: string): number {
  const s = parseDateKeyParts(startKey);
  const e = parseDateKeyParts(endKey);
  if (!s || !e) return 1;
  const ms =
    Date.UTC(e.year, e.month - 1, e.day) -
    Date.UTC(s.year, s.month - 1, s.day);
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

export function getMondayOfWeekKey(dateKey: string): string {
  const parts = parseDateKeyParts(dateKey);
  if (!parts) return dateKey;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayOfWeek = d.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const offset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDaysToDateKey(dateKey, offset);
}

function getMonthDateRange(year: number, monthIndex0: number): DateRange {
  const first = new Date(Date.UTC(year, monthIndex0, 1));
  const last = new Date(Date.UTC(year, monthIndex0 + 1, 0));
  return {
    start: formatUtcDateKey(first),
    end: formatUtcDateKey(last),
  };
}

function formatMonthLabel(year: number, monthIndex0: number): string {
  const normalized = new Date(Date.UTC(year, monthIndex0, 1));
  const y = normalized.getUTCFullYear();
  const m = normalized.getUTCMonth();
  return `${MONTH_LONG_FR[m]} ${y}`;
}

export function formatDateKeyShort(key: string): string {
  const parts = parseDateKeyParts(key);
  if (!parts) return key;
  return `${String(parts.day).padStart(2, '0')} ${MONTH_SHORT_FR[parts.month - 1]}`;
}

export function resolvePeriodRange(
  preset: PeriodPreset,
  customRange?: { start?: string; end?: string },
  referenceDate: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE
): ResolvedPeriod {
  const today = todayIso(referenceDate, timeZone);
  const todayParts = parseDateKeyParts(today)!;

  if (preset === 'today') {
    const yesterday = addDaysToDateKey(today, -1);
    return {
      preset,
      current: { start: today, end: today },
      previous: { start: yesterday, end: yesterday },
      label: "Aujourd'hui",
      previousLabel: 'Hier',
      isValidCustom: true,
    };
  }

  if (preset === 'week') {
    const start = getMondayOfWeekKey(today);
    const end = addDaysToDateKey(start, 6);
    const prevStart = addDaysToDateKey(start, -7);
    const prevEnd = addDaysToDateKey(start, -1);
    return {
      preset,
      current: { start, end },
      previous: { start: prevStart, end: prevEnd },
      label: 'Cette semaine',
      previousLabel: 'Semaine précédente',
      isValidCustom: true,
    };
  }

  if (preset === 'month') {
    const current = getMonthDateRange(todayParts.year, todayParts.month - 1);
    const previous = getMonthDateRange(todayParts.year, todayParts.month - 2);
    return {
      preset,
      current,
      previous,
      label: `Ce mois (${formatMonthLabel(todayParts.year, todayParts.month - 1)})`,
      previousLabel: formatMonthLabel(todayParts.year, todayParts.month - 2),
      isValidCustom: true,
    };
  }

  if (preset === 'prevMonth') {
    const current = getMonthDateRange(todayParts.year, todayParts.month - 2);
    const previous = getMonthDateRange(todayParts.year, todayParts.month - 3);
    return {
      preset,
      current,
      previous,
      label: `Mois précédent (${formatMonthLabel(todayParts.year, todayParts.month - 2)})`,
      previousLabel: formatMonthLabel(todayParts.year, todayParts.month - 3),
      isValidCustom: true,
    };
  }

  if (preset === 'year') {
    const y = todayParts.year;
    return {
      preset,
      current: { start: `${y}-01-01`, end: `${y}-12-31` },
      previous: { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` },
      label: `Année ${y}`,
      previousLabel: `Année ${y - 1}`,
      isValidCustom: true,
    };
  }

  // preset === 'custom'
  const rawStart = customRange?.start?.trim() || '';
  const rawEnd = customRange?.end?.trim() || '';
  if (!isValidDateKey(rawStart) || !isValidDateKey(rawEnd)) {
    const fallback = getMonthDateRange(todayParts.year, todayParts.month - 1);
    const prevFallback = getMonthDateRange(todayParts.year, todayParts.month - 2);
    return {
      preset,
      current: fallback,
      previous: prevFallback,
      label: 'Période personnalisée',
      previousLabel: 'Période précédente',
      isValidCustom: false,
      customError: 'Veuillez choisir une date de début et une date de fin valides.',
    };
  }

  if (rawStart > rawEnd) {
    const fallback = getMonthDateRange(todayParts.year, todayParts.month - 1);
    const prevFallback = getMonthDateRange(todayParts.year, todayParts.month - 2);
    return {
      preset,
      current: fallback,
      previous: prevFallback,
      label: 'Période personnalisée',
      previousLabel: 'Période précédente',
      isValidCustom: false,
      customError: 'La date de début doit être antérieure ou égale à la date de fin.',
    };
  }

  const days = diffDaysInclusive(rawStart, rawEnd);
  const prevEnd = addDaysToDateKey(rawStart, -1);
  const prevStart = addDaysToDateKey(rawStart, -days);
  return {
    preset,
    current: { start: rawStart, end: rawEnd },
    previous: { start: prevStart, end: prevEnd },
    label: `Du ${formatDateKeyShort(rawStart)} au ${formatDateKeyShort(rawEnd)}`,
    previousLabel: `Du ${formatDateKeyShort(prevStart)} au ${formatDateKeyShort(prevEnd)}`,
    isValidCustom: true,
  };
}

export function getChartGranularity(range: DateRange): ChartGranularity {
  const days = diffDaysInclusive(range.start, range.end);
  if (days <= 31) return 'day';
  if (days <= 120) return 'week';
  return 'month';
}

export function deduplicatePayments(payments: Payment[]): Payment[] {
  const seenIds = new Set<number>();
  const unique: Payment[] = [];
  for (const p of payments) {
    if (!p || typeof p.amt !== 'number' || !Number.isFinite(p.amt) || p.amt <= 0) {
      continue;
    }
    if (p.id != null) {
      if (seenIds.has(p.id)) continue;
      seenIds.add(p.id);
    }
    unique.push(p);
  }
  return unique;
}

function buildChartBuckets(
  range: DateRange,
  granularity: ChartGranularity,
  enrichedPayments: EnrichedPayment[]
): ChartBucket[] {
  const bucketMap = new Map<string, ChartBucket>();
  const orderedKeys: string[] = [];

  if (granularity === 'day') {
    const days = diffDaysInclusive(range.start, range.end);
    for (let i = 0; i < days; i += 1) {
      const key = addDaysToDateKey(range.start, i);
      const parts = parseDateKeyParts(key)!;
      const label =
        days <= 7
          ? `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`
          : String(parts.day);
      bucketMap.set(key, {
        key,
        label,
        fullLabel: formatDateKeyShort(key),
        total: 0,
        count: 0,
      });
      orderedKeys.push(key);
    }
    for (const item of enrichedPayments) {
      const b = bucketMap.get(item.dateKey);
      if (b) {
        b.total += item.payment.amt;
        b.count += 1;
      }
    }
  } else if (granularity === 'week') {
    let cursor = getMondayOfWeekKey(range.start);
    while (cursor <= range.end) {
      const weekEnd = addDaysToDateKey(cursor, 6);
      const parts = parseDateKeyParts(cursor)!;
      const label = `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`;
      bucketMap.set(cursor, {
        key: cursor,
        label,
        fullLabel: `Sem. ${formatDateKeyShort(cursor)} – ${formatDateKeyShort(weekEnd)}`,
        total: 0,
        count: 0,
      });
      orderedKeys.push(cursor);
      cursor = addDaysToDateKey(cursor, 7);
    }
    for (const item of enrichedPayments) {
      const weekKey = getMondayOfWeekKey(item.dateKey);
      const b = bucketMap.get(weekKey);
      if (b) {
        b.total += item.payment.amt;
        b.count += 1;
      }
    }
  } else {
    const startParts = parseDateKeyParts(range.start)!;
    const endParts = parseDateKeyParts(range.end)!;
    let y = startParts.year;
    let m = startParts.month;
    while (y < endParts.year || (y === endParts.year && m <= endParts.month)) {
      const key = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
      const shortMonth = MONTH_SHORT_FR[m - 1];
      const fullLabel = `${MONTH_LONG_FR[m - 1]} ${y}`;
      bucketMap.set(key, {
        key,
        label: shortMonth.replace('.', ''),
        fullLabel,
        total: 0,
        count: 0,
      });
      orderedKeys.push(key);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    for (const item of enrichedPayments) {
      const monthKey = item.dateKey.slice(0, 7);
      const b = bucketMap.get(monthKey);
      if (b) {
        b.total += item.payment.amt;
        b.count += 1;
      }
    }
  }

  return orderedKeys.map((k) => bucketMap.get(k)!);
}

export function computeFinancialStats(params: {
  clients: Client[];
  orders: Order[];
  payments: Payment[];
  preset: PeriodPreset;
  customRange?: { start?: string; end?: string };
  referenceDate?: Date;
  timeZone?: string;
}): FinancialStats {
  const timeZone = params.timeZone ?? DEFAULT_TIME_ZONE;
  const period = resolvePeriodRange(
    params.preset,
    params.customRange,
    params.referenceDate ?? new Date(),
    timeZone
  );

  const uniquePayments = deduplicatePayments(params.payments);
  const orderById = new Map<number, Order>();
  for (const order of params.orders) {
    if (order.id != null) {
      orderById.set(order.id, order);
    }
  }

  const periodPayments: EnrichedPayment[] = [];
  let totalCollected = 0;
  let previousTotalCollected = 0;
  let previousPaymentCount = 0;

  const methodTotals = new Map<string, { total: number; count: number }>();

  for (const payment of uniquePayments) {
    const dateKey = toLocalDateKey(payment.date, timeZone);
    if (!dateKey) continue;

    if (
      dateKey >= period.previous.start &&
      dateKey <= period.previous.end
    ) {
      previousTotalCollected += payment.amt;
      previousPaymentCount += 1;
    }

    if (dateKey >= period.current.start && dateKey <= period.current.end) {
      totalCollected += payment.amt;

      const method = payment.pm?.trim() || PAYMENT_METHODS[0];
      const existing = methodTotals.get(method) ?? { total: 0, count: 0 };
      existing.total += payment.amt;
      existing.count += 1;
      methodTotals.set(method, existing);

      const order = orderById.get(payment.oid);
      const client = order
        ? findClientById(params.clients, order.cid)
        : { name: '(commande introuvable)' };

      periodPayments.push({
        payment,
        dateKey,
        clientName: client.name,
        orderItems: order ? order.items : 'Commande supprimée',
        orderExists: Boolean(order),
        orderCancelled: order?.st === 'Annulée',
      });
    }
  }

  // Tri décroissant par date réelle (plus récent en premier)
  periodPayments.sort((a, b) => {
    const ta = new Date(a.payment.date).getTime();
    const tb = new Date(b.payment.date).getTime();
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
      return tb - ta;
    }
    return (b.payment.id ?? 0) - (a.payment.id ?? 0);
  });

  const paymentCount = periodPayments.length;
  const averagePayment =
    paymentCount > 0 ? Math.round(totalCollected / paymentCount) : 0;

  const deltaAmount = totalCollected - previousTotalCollected;
  const deltaPercent =
    previousTotalCollected > 0
      ? Math.round((deltaAmount / previousTotalCollected) * 100)
      : null;

  // Solde actuel restant à recevoir (commandes non annulées uniquement)
  let currentReceivableBalance = 0;
  let unpaidOrdersCount = 0;
  let ordersCreatedCount = 0;
  let ordersCurrentlyDeliveredCount = 0;

  for (const order of params.orders) {
    if (order.st === 'Livrée') {
      ordersCurrentlyDeliveredCount += 1;
    }

    const orderDateKey = toLocalDateKey(order.date, timeZone);
    if (
      orderDateKey &&
      orderDateKey >= period.current.start &&
      orderDateKey <= period.current.end
    ) {
      ordersCreatedCount += 1;
    }

    if (order.st !== 'Annulée') {
      const bal = Math.max(0, getOrderBalance(order, uniquePayments));
      if (bal > 0) {
        currentReceivableBalance += bal;
        unpaidOrdersCount += 1;
      }
    }
  }

  const byMethod: PaymentMethodStat[] = Array.from(methodTotals.entries())
    .map(([method, stat]) => ({
      method,
      total: stat.total,
      count: stat.count,
      sharePercent:
        totalCollected > 0 ? Math.round((stat.total / totalCollected) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total || a.method.localeCompare(b.method));

  const granularity = getChartGranularity(period.current);
  const chartBuckets = buildChartBuckets(
    period.current,
    granularity,
    periodPayments
  );

  return {
    period,
    totalCollected,
    paymentCount,
    averagePayment,
    previousTotalCollected,
    previousPaymentCount,
    deltaAmount,
    deltaPercent,
    currentReceivableBalance,
    unpaidOrdersCount,
    byMethod,
    ordersCreatedCount,
    ordersCurrentlyDeliveredCount,
    granularity,
    chartBuckets,
    periodPayments,
  };
}

export function filterEnrichedPayments(
  items: EnrichedPayment[],
  query: string
): EnrichedPayment[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) =>
      item.clientName.toLowerCase().includes(q) ||
      item.orderItems.toLowerCase().includes(q) ||
      (item.payment.pm || '').toLowerCase().includes(q)
  );
}
