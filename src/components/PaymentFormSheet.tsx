import { useMemo, useState, type FormEvent } from 'react';
import type { Client, Order, Payment } from '../types/tailora';
import {
  DEFAULT_TIME_ZONE,
  findClientById,
  formatCurrency,
  formatDateShort,
  getOrderBalance,
  getPaidAmount,
  PAYMENT_METHODS,
} from '../utils/tailora';
import { BottomSheet } from './BottomSheet';

interface PaymentFormSheetProps {
  clients: Client[];
  orders: Order[];
  payments: Payment[];
  isBusy?: boolean;
  onClose: () => void;
  onAddPayment: (
    orderId: number,
    amount: string | number,
    pm: string
  ) => Promise<boolean>;
  onOpenNewOrder: () => void;
}

export function PaymentFormSheet({
  clients,
  orders,
  payments,
  isBusy = false,
  onClose,
  onAddPayment,
  onOpenNewOrder,
}: PaymentFormSheetProps) {
  const payableOrders = useMemo(() => {
    return orders
      .filter((o) => o.id != null && o.st !== 'Annulée')
      .map((o) => ({
        order: o,
        client: findClientById(clients, o.cid),
        paid: getPaidAmount(o, payments),
        balance: getOrderBalance(o, payments),
      }))
      .filter((entry) => entry.balance > 0)
      .sort(
        (a, b) =>
          (a.order.due || '9').localeCompare(b.order.due || '9') ||
          (b.order.id ?? 0) - (a.order.id ?? 0)
      );
  }, [clients, orders, payments]);

  const [selectedOrderId, setSelectedOrderId] = useState<number>(
    () => payableOrders[0]?.order.id ?? 0
  );
  const [amt, setAmt] = useState('');
  const [pm, setPm] = useState<string>(PAYMENT_METHODS[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedEntry =
    payableOrders.find((entry) => entry.order.id === selectedOrderId) ??
    payableOrders[0];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isBusy || !selectedEntry?.order.id) return;
    setIsSubmitting(true);
    try {
      const ok = await onAddPayment(selectedEntry.order.id, amt, pm);
      if (ok) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy || isSubmitting}>
      <h2>Enregistrer un paiement</h2>

      {payableOrders.length === 0 ? (
        <div className="card" style={{ marginTop: '8px' }}>
          <p style={{ color: 'var(--m)', marginBottom: '12px', lineHeight: 1.45 }}>
            Aucune commande non soldée disponible pour le moment. Toutes les commandes actives sont déjà réglées ou annulées.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              onOpenNewOrder();
            }}
          >
            + Nouvelle commande
          </button>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)}>
          <label>Commande à encaisser *</label>
          <select
            value={selectedEntry?.order.id ?? ''}
            onChange={(e) => {
              setSelectedOrderId(Number(e.target.value));
              setAmt('');
            }}
            required
          >
            {payableOrders.map(({ order, client, balance }) => (
              <option key={order.id} value={order.id}>
                {client.name} · {order.items} (Reste : {formatCurrency(balance)})
              </option>
            ))}
          </select>

          {selectedEntry && (
            <div className="card" style={{ background: '#F8FAFC', marginBottom: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'baseline' }}>
                <b>{selectedEntry.client.name}</b>
                <small>
                  Livraison {formatDateShort(selectedEntry.order.due, DEFAULT_TIME_ZONE)}
                </small>
              </div>
              <small style={{ display: 'block', marginBottom: '8px' }}>
                {selectedEntry.order.items}
              </small>
              <div className="grid" style={{ gap: '8px' }}>
                <div className="stat">
                  <b style={{ fontSize: '16px' }}>
                    {formatCurrency(selectedEntry.paid)}
                  </b>
                  <span>Déjà payé</span>
                </div>
                <div className="stat">
                  <b style={{ fontSize: '16px', color: 'var(--ko)' }}>
                    {formatCurrency(selectedEntry.balance)}
                  </b>
                  <span>Solde restant</span>
                </div>
              </div>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <label style={{ margin: 0 }}>Montant reçu (FCFA) *</label>
            {selectedEntry && (
              <button
                type="button"
                className="link-btn"
                style={{ fontSize: '12.5px', padding: '2px 4px' }}
                onClick={() => setAmt(String(selectedEntry.balance))}
              >
                Tout solder ({formatCurrency(selectedEntry.balance)})
              </button>
            )}
          </div>
          <input
            name="amt"
            type="number"
            min="1"
            max={selectedEntry?.balance}
            inputMode="numeric"
            placeholder="Ex : 10000"
            value={amt}
            onChange={(e) => setAmt(e.target.value)}
            required
          />

          <label>Moyen de paiement *</label>
          <select value={pm} onChange={(e) => setPm(e.target.value)}>
            {PAYMENT_METHODS.map((method) => (
              <option key={method} value={method}>
                {method}
              </option>
            ))}
          </select>

          <button
            type="submit"
            className="btn"
            style={{ marginTop: '6px' }}
            disabled={isSubmitting || isBusy}
          >
            Enregistrer le paiement
          </button>
        </form>
      )}
    </BottomSheet>
  );
}
