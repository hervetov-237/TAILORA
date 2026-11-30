import type { Client, Order, Payment } from '../types/tailora';
import { isOrderLive, ORDER_STATUSES } from '../utils/tailora';
import { HeroHeader } from './HeroHeader';
import { OrderRow } from './OrderRow';

interface OrdersViewProps {
  clients: Client[];
  orders: Order[];
  payments: Payment[];
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  onSelectOrder: (orderId: number) => void;
  onNewOrder: () => void;
}

export function OrdersView({
  clients,
  orders,
  payments,
  statusFilter,
  onStatusFilterChange,
  onSelectOrder,
  onNewOrder,
}: OrdersViewProps) {
  const list = orders
    .filter((o) => !statusFilter || o.st === statusFilter)
    .sort(
      (a, b) =>
        Number(isOrderLive(b)) - Number(isOrderLive(a)) ||
        (a.due || '9').localeCompare(b.due || '9')
    );

  const liveCount = orders.filter(isOrderLive).length;

  return (
    <>
      <HeroHeader>
        <h1>Commandes</h1>
        <p>{liveCount} en cours</p>
      </HeroHeader>

      <main>
        <select
          value={statusFilter}
          onChange={(e) => onStatusFilterChange(e.target.value)}
          style={{
            border: 0,
            padding: '15px',
            boxShadow: '0 6px 22px rgba(10,61,145,.1)',
          }}
        >
          <option value="">Tous les statuts</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        {list.length > 0 ? (
          list.map((o) => (
            <OrderRow
              key={o.id}
              order={o}
              clients={clients}
              payments={payments}
              onSelect={onSelectOrder}
            />
          ))
        ) : (
          <p
            style={{
              textAlign: 'center',
              color: 'var(--m)',
              padding: '28px 10px',
            }}
          >
            Rien à afficher pour le moment.
          </p>
        )}
      </main>

      <button
        type="button"
        className="fab"
        aria-label="Nouvelle commande"
        onClick={onNewOrder}
      >
        +
      </button>
    </>
  );
}
