import { useEffect, useMemo, useState } from 'react';
import type { Client, Order, Payment } from '../types/tailora';
import {
  computeFinancialStats,
  filterEnrichedPayments,
  type ChartBucket,
  type ChartGranularity,
  type PeriodPreset,
} from '../utils/finance';
import {
  DEFAULT_TIME_ZONE,
  findClientById,
  formatCurrency,
  formatDateTime,
  getInitials,
  getOrderBalance,
  todayIso,
} from '../utils/tailora';
import { HeroHeader } from './HeroHeader';

type FinanceSection = 'overview' | 'history' | 'stats';

interface PaymentsViewProps {
  clients: Client[];
  orders: Order[];
  payments: Payment[];
  onNewPayment: () => void;
  onSelectOrder: (orderId: number) => void;
}

const PERIOD_OPTIONS: Array<{ key: PeriodPreset; label: string }> = [
  { key: 'today', label: "Aujourd'hui" },
  { key: 'week', label: 'Semaine' },
  { key: 'month', label: 'Ce mois' },
  { key: 'prevMonth', label: 'Mois préc.' },
  { key: 'year', label: 'Cette année' },
  { key: 'custom', label: 'Personnalisée' },
];

const GRANULARITY_LABELS: Record<ChartGranularity, string> = {
  day: 'Par jour',
  week: 'Par semaine',
  month: 'Par mois',
};

function formatCompactAmount(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1).replace('.', ',')}M`;
  }
  if (n >= 1_000) {
    const k = Math.round(n / 1_000);
    return `${k}k`;
  }
  return String(Math.round(n));
}

function PaymentsBarChart({
  buckets,
  granularity,
}: {
  buckets: ChartBucket[];
  granularity: ChartGranularity;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    setSelectedKey(null);
  }, [buckets, granularity]);

  const maxTotal = useMemo(
    () => buckets.reduce((max, b) => (b.total > max ? b.total : max), 0),
    [buckets]
  );

  const selectedBucket =
    (selectedKey && buckets.find((b) => b.key === selectedKey)) ||
    buckets.find((b) => b.total > 0) ||
    buckets[buckets.length - 1] ||
    null;

  const svgWidth = 320;
  const svgHeight = 152;
  const padLeft = 36;
  const padRight = 8;
  const padTop = 12;
  const padBottom = 24;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const count = Math.max(1, buckets.length);
  const slotW = plotW / count;
  const barW = Math.min(24, Math.max(4, slotW * 0.62));

  // Evite les chevauchements d'etiquettes sur l'axe X sur 320 px
  const maxLabels = 6;
  const labelStep = count <= maxLabels ? 1 : Math.ceil(count / maxLabels);

  return (
    <div className="card">
      <div className="finance-card-head">
        <b>Évolution des encaissements</b>
        <span className="tag">{GRANULARITY_LABELS[granularity]}</span>
      </div>

      {maxTotal === 0 ? (
        <p className="finance-empty">
          Aucun paiement enregistré sur cette période.
        </p>
      ) : (
        <>
          <div className="finance-chart-wrap">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="finance-chart-svg"
              role="img"
              aria-label="Graphique d'évolution des encaissements"
            >
              <defs>
                <linearGradient id="tlBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0069E0" />
                  <stop offset="100%" stopColor="#023A8F" />
                </linearGradient>
              </defs>

              {[0, 0.5, 1].map((ratio) => {
                const y = padTop + plotH * (1 - ratio);
                const val = maxTotal * ratio;
                return (
                  <g key={ratio}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={svgWidth - padRight}
                      y2={y}
                      stroke="#E1E8F5"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      strokeWidth="1"
                    />
                    <text
                      x={padLeft - 5}
                      y={y + 3}
                      textAnchor="end"
                      fontSize="9"
                      fill="#63739A"
                    >
                      {formatCompactAmount(val)}
                    </text>
                  </g>
                );
              })}

              {buckets.map((b, idx) => {
                const xCenter = padLeft + slotW * idx + slotW / 2;
                const barH =
                  b.total > 0 ? Math.max(4, (b.total / maxTotal) * plotH) : 0;
                const y = padTop + plotH - barH;
                const isSelected = selectedBucket?.key === b.key;
                const showLabel =
                  idx === 0 ||
                  idx === buckets.length - 1 ||
                  idx % labelStep === 0;

                return (
                  <g
                    key={b.key}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedKey(b.key)}
                  >
                    <rect
                      x={padLeft + slotW * idx}
                      y={padTop}
                      width={slotW}
                      height={plotH}
                      fill="transparent"
                    />
                    {barH > 0 ? (
                      <rect
                        x={xCenter - barW / 2}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={Math.min(4, barW / 2)}
                        fill={isSelected ? '#12A150' : 'url(#tlBarGrad)'}
                      />
                    ) : (
                      <rect
                        x={xCenter - barW / 2}
                        y={padTop + plotH - 2}
                        width={barW}
                        height={2}
                        rx={1}
                        fill="#E1E8F5"
                      />
                    )}
                    {showLabel && (
                      <text
                        x={xCenter}
                        y={svgHeight - 6}
                        textAnchor="middle"
                        fontSize="9"
                        fontWeight={isSelected ? '700' : '500'}
                        fill={isSelected ? '#0F1B33' : '#63739A'}
                      >
                        {b.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {selectedBucket && (
            <div className="finance-chart-detail">
              <span>{selectedBucket.fullLabel}</span>
              <b>
                {formatCurrency(selectedBucket.total)} ({selectedBucket.count}{' '}
                paiement{selectedBucket.count > 1 ? 's' : ''})
              </b>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function PaymentsView({
  clients,
  orders,
  payments,
  onNewPayment,
  onSelectOrder,
}: PaymentsViewProps) {
  const defaultToday = useMemo(
    () => todayIso(new Date(), DEFAULT_TIME_ZONE),
    []
  );
  const defaultMonthStart = `${defaultToday.slice(0, 7)}-01`;

  const [section, setSection] = useState<FinanceSection>('overview');
  const [preset, setPreset] = useState<PeriodPreset>('month');
  const [customStart, setCustomStart] = useState(defaultMonthStart);
  const [customEnd, setCustomEnd] = useState(defaultToday);
  const [searchQuery, setSearchQuery] = useState('');

  const stats = useMemo(
    () =>
      computeFinancialStats({
        clients,
        orders,
        payments,
        preset,
        customRange: { start: customStart, end: customEnd },
        timeZone: DEFAULT_TIME_ZONE,
      }),
    [clients, orders, payments, preset, customStart, customEnd]
  );

  const filteredHistory = useMemo(
    () => filterEnrichedPayments(stats.periodPayments, searchQuery),
    [stats.periodPayments, searchQuery]
  );

  const filteredHistoryTotal = useMemo(
    () =>
      filteredHistory.reduce((acc, item) => acc + item.payment.amt, 0),
    [filteredHistory]
  );

  const unpaidOrders = useMemo(() => {
    return orders
      .filter((o) => o.id != null && o.st !== 'Annulée')
      .map((o) => ({
        order: o,
        client: findClientById(clients, o.cid),
        balance: getOrderBalance(o, payments),
      }))
      .filter((x) => x.balance > 0)
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 5);
  }, [clients, orders, payments]);

  return (
    <>
      <HeroHeader>
        <h1>Encaissements</h1>
        <p>
          {stats.period.label} · {formatCurrency(stats.totalCollected)}
        </p>
      </HeroHeader>

      <main>
        <div className="card">
          <button
            type="button"
            className="btn finance-cta-btn"
            onClick={onNewPayment}
          >
            + Enregistrer un paiement
          </button>

          <label style={{ display: 'block', marginTop: '10px', marginBottom: '6px' }}>
            Période d&apos;analyse
          </label>
          <div className="period-grid">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`period-chip ${preset === opt.key ? 'on' : ''}`}
                onClick={() => setPreset(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div style={{ marginTop: '10px' }}>
              <div className="two" style={{ marginBottom: 0 }}>
                <div>
                  <label>Du</label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                  />
                </div>
                <div>
                  <label>Au</label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                  />
                </div>
              </div>
              {stats.period.customError && (
                <small style={{ color: 'var(--ko)', display: 'block', fontWeight: 600 }}>
                  {stats.period.customError}
                </small>
              )}
            </div>
          )}
        </div>

        <div className="cat-tabs" role="tablist" aria-label="Espaces Encaissements">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'overview'}
            className={`cat-tab ${section === 'overview' ? 'on' : ''}`}
            onClick={() => setSection('overview')}
          >
            Vue d&apos;ensemble
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'history'}
            className={`cat-tab ${section === 'history' ? 'on' : ''}`}
            onClick={() => setSection('history')}
          >
            Historique
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'stats'}
            className={`cat-tab ${section === 'stats' ? 'on' : ''}`}
            onClick={() => setSection('stats')}
          >
            Statistiques
          </button>
        </div>

        {section === 'overview' && (
          <>
            <div className="grid">
              <div className="card stat">
                <b>{formatCurrency(stats.totalCollected)}</b>
                <span>Encaissé ({stats.period.label})</span>
              </div>
              <div className="card stat">
                <b>{stats.paymentCount}</b>
                <span>Paiements reçus</span>
              </div>
              <div className="card stat">
                <b>{formatCurrency(stats.averagePayment)}</b>
                <span>Paiement moyen</span>
              </div>
              <div className="card stat">
                <b style={{ color: stats.currentReceivableBalance > 0 ? 'var(--ko)' : 'var(--ok)' }}>
                  {formatCurrency(stats.currentReceivableBalance)}
                </b>
                <span>
                  Solde actuel à recevoir ({stats.unpaidOrdersCount} cmd)
                </span>
              </div>
            </div>

            <PaymentsBarChart
              buckets={stats.chartBuckets}
              granularity={stats.granularity}
            />
          </>
        )}

        {section === 'history' && (
          <>
            <input
              type="search"
              placeholder="Rechercher un client, vêtement ou moyen"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                boxShadow: '0 4px 16px rgba(10,61,145,.08)',
                border: 0,
                padding: '14px',
              }}
            />

            <div className="finance-history-meta">
              <small>
                {stats.period.label} · {filteredHistory.length} paiement
                {filteredHistory.length > 1 ? 's' : ''}
              </small>
              <b>{formatCurrency(filteredHistoryTotal)}</b>
            </div>

            {filteredHistory.length > 0 ? (
              filteredHistory.map((item) => {
                const p = item.payment;
                return (
                  <div
                    key={p.id ?? `${p.oid}-${p.date}-${p.amt}`}
                    className="row"
                    style={{ cursor: item.orderExists ? 'pointer' : 'default' }}
                    onClick={() => {
                      if (item.orderExists) {
                        onSelectOrder(p.oid);
                      }
                    }}
                  >
                    <div className="av">{getInitials(item.clientName)}</div>
                    <div className="grow">
                      <b>{item.clientName}</b>
                      <small>{item.orderItems}</small>
                      <small>
                        {p.pm} · {formatDateTime(p.date, DEFAULT_TIME_ZONE)}
                      </small>
                    </div>
                    <div className="rt">
                      <b style={{ color: 'var(--ok)', whiteSpace: 'nowrap' }}>
                        +{formatCurrency(p.amt)}
                      </b>
                      {item.orderCancelled && (
                        <>
                          <br />
                          <span className="tag r">Annulée</span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="finance-empty">
                Aucun paiement trouvé pour cette période.
              </p>
            )}
          </>
        )}

        {section === 'stats' && (
          <>
            <div className="grid">
              <div className="card stat">
                <b>{formatCurrency(stats.totalCollected)}</b>
                <span>Total encaissé</span>
              </div>
              <div className="card stat">
                <b>{stats.paymentCount}</b>
                <span>Nombre de paiements</span>
              </div>
              <div className="card stat">
                <b>{formatCurrency(stats.averagePayment)}</b>
                <span>Paiement moyen</span>
              </div>
              <div className="card stat">
                <b style={{ color: stats.currentReceivableBalance > 0 ? 'var(--ko)' : 'var(--ok)' }}>
                  {formatCurrency(stats.currentReceivableBalance)}
                </b>
                <span>Solde actuel à recevoir</span>
              </div>
            </div>

            <div className="card">
              <div className="finance-card-head">
                <b>Comparaison période précédente</b>
                {stats.deltaPercent !== null && (
                  <span
                    className={`tag ${
                      stats.deltaAmount > 0
                        ? 'g'
                        : stats.deltaAmount < 0
                          ? 'r'
                          : ''
                    }`}
                  >
                    {stats.deltaAmount > 0 ? '+' : ''}
                    {stats.deltaPercent} %
                  </span>
                )}
              </div>
              <small style={{ display: 'block', marginBottom: '8px' }}>
                Référence : {stats.period.previousLabel} (
                {formatCurrency(stats.previousTotalCollected)} ·{' '}
                {stats.previousPaymentCount} paiement
                {stats.previousPaymentCount > 1 ? 's' : ''})
              </small>
              <div style={{ fontSize: '15px', fontWeight: 700 }}>
                {stats.deltaAmount > 0 && (
                  <span style={{ color: 'var(--ok)' }}>
                    +{formatCurrency(stats.deltaAmount)} par rapport à la période précédente
                  </span>
                )}
                {stats.deltaAmount < 0 && (
                  <span style={{ color: 'var(--ko)' }}>
                    -{formatCurrency(Math.abs(stats.deltaAmount))} par rapport à la période précédente
                  </span>
                )}
                {stats.deltaAmount === 0 && (
                  <span style={{ color: 'var(--m)' }}>
                    Évolution neutre (0 FCFA d&apos;écart)
                  </span>
                )}
              </div>
            </div>

            <div className="card">
              <div className="finance-card-head">
                <b>Encaissements par moyen de paiement</b>
              </div>
              {stats.byMethod.length > 0 ? (
                <div className="finance-method-list">
                  {stats.byMethod.map((entry) => (
                    <div key={entry.method} className="finance-method-item">
                      <div className="finance-method-row">
                        <span>
                          <b>{entry.method}</b>{' '}
                          <small>({entry.count})</small>
                        </span>
                        <b>
                          {formatCurrency(entry.total)} · {entry.sharePercent}%
                        </b>
                      </div>
                      <div className="finance-bar-track">
                        <div
                          className="finance-bar-fill"
                          style={{ width: `${Math.max(4, entry.sharePercent)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <small>Aucun encaissement sur cette période.</small>
              )}
            </div>

            <div className="grid">
              <div className="card stat">
                <b>{stats.ordersCreatedCount}</b>
                <span>Commandes créées ({stats.period.label})</span>
              </div>
              <div className="card stat">
                <b>{stats.ordersCurrentlyDeliveredCount}</b>
                <span>Commandes actuellement livrées (total atelier)</span>
              </div>
            </div>

            <PaymentsBarChart
              buckets={stats.chartBuckets}
              granularity={stats.granularity}
            />

            <div className="card">
              <div className="finance-card-head">
                <b>Soldes actuels à recevoir</b>
                <span className="tag">
                  {stats.unpaidOrdersCount} cmd non soldée
                  {stats.unpaidOrdersCount > 1 ? 's' : ''}
                </span>
              </div>
              <small style={{ display: 'block', marginBottom: '10px' }}>
                Situation actuelle sur les commandes non annulées (indépendante de la période choisie).
              </small>
              {unpaidOrders.length > 0 ? (
                unpaidOrders.map(({ order, client, balance }) => (
                  <div
                    key={order.id}
                    className="finance-unpaid-row"
                    onClick={() => {
                      if (order.id != null) onSelectOrder(order.id);
                    }}
                  >
                    <div className="grow">
                      <b>{client.name}</b>
                      <small>
                        {order.items} · {order.st}
                      </small>
                    </div>
                    <b style={{ color: 'var(--ko)', whiteSpace: 'nowrap' }}>
                      {formatCurrency(balance)}
                    </b>
                  </div>
                ))
              ) : (
                <small style={{ color: 'var(--ok)', fontWeight: 600 }}>
                  Toutes les commandes actives sont soldées.
                </small>
              )}
            </div>
          </>
        )}
      </main>
    </>
  );
}
