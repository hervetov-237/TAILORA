import type { Client, Order, Payment } from '../types/tailora';
import {
  DEFAULT_TIME_ZONE,
  findClientById,
  formatCurrency,
  formatDateShort,
  getInitials,
  getOrderBalance,
  isOrderLate,
} from '../utils/tailora';

interface OrderRowProps {
  order: Order;
  clients: Client[];
  payments: Payment[];
  onSelect: (orderId: number) => void;
}

export function OrderRow({
  order,
  clients,
  payments,
  onSelect,
}: OrderRowProps) {
  const client = findClientById(clients, order.cid);
  const balance = getOrderBalance(order, payments);
  const late = isOrderLate(order, new Date(), DEFAULT_TIME_ZONE);
  const tagClass = late ? 'r' : balance <= 0 ? 'g' : '';

  return (
    <div
      className="row"
      onClick={() => {
        if (order.id != null) {
          onSelect(order.id);
        }
      }}
    >
      <div className="av">{getInitials(client.name)}</div>
      <div className="grow">
        <b>{client.name}</b>
        <small>
          {order.items} · {formatDateShort(order.due)}
        </small>
      </div>
      <div className="rt">
        <span className={`tag ${tagClass}`}>
          {late ? 'En retard' : order.st}
        </span>
        <br />
        <small>{formatCurrency(balance)}</small>
      </div>
    </div>
  );
}
