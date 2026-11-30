import { LL, LT } from '../assets/tailoraAssets';
import type { AtelierProfile, Client, Order, Payment } from '../types/tailora';
import {
  DEFAULT_TIME_ZONE,
  formatCurrency,
  getInitials,
  getOrderBalance,
  isOrderLate,
  isOrderLive,
} from '../utils/tailora';
import { HeroHeader } from './HeroHeader';
import { OrderRow } from './OrderRow';

interface HomeViewProps {
  profile: AtelierProfile;
  clients: Client[];
  orders: Order[];
  payments: Payment[];
  onOpenProfile: () => void;
  onSelectOrder: (orderId: number) => void;
  onNewOrder: () => void;
}

export function AvatarInner({
  photo,
  name,
}: {
  photo?: string;
  name?: string;
}) {
  if (photo) {
    return <img src={photo} alt="" />;
  }
  if (name) {
    return <>{getInitials(name)}</>;
  }
  return <img className="lg" src={LT} alt="" />;
}

export function HomeView({
  profile,
  clients,
  orders,
  payments,
  onOpenProfile,
  onSelectOrder,
  onNewOrder,
}: HomeViewProps) {
  const activeOrders = orders.filter(isOrderLive);
  const totalPaid = payments.reduce(
    (acc, p) => acc + (Number.isFinite(p.amt) ? p.amt : 0),
    0
  );
  const remainingBalance = orders
    .filter((o) => o.st !== 'Annulée')
    .reduce((acc, o) => acc + Math.max(0, getOrderBalance(o, payments)), 0);

  const nextDeliveries = activeOrders
    .filter((o) => Boolean(o.due))
    .sort((a, b) => (a.due || '').localeCompare(b.due || ''))
    .slice(0, 5);

  const displayName = profile.atelier || profile.name;
  const subtitle =
    profile.atelier && profile.name
      ? `Bonjour, ${profile.name}`
      : displayName
        ? "Profil de l'atelier"
        : 'Ajoutez votre nom et votre photo';

  const stats: Array<[string, string | number]> = [
    ['Clients', clients.length],
    ['Commandes en cours', activeOrders.length],
    ['En retard', activeOrders.filter((o) => isOrderLate(o, new Date(), DEFAULT_TIME_ZONE)).length],
    ['Encaissé', formatCurrency(totalPaid)],
    ['Soldes à percevoir', formatCurrency(remainingBalance)],
  ];

  return (
    <>
      <HeroHeader>
        <img src={LL} style={{ width: 'min(46vw, 170px)' }} alt="Tailora" />
        <div className="me" onClick={onOpenProfile}>
          <div className="pav">
            <AvatarInner photo={profile.photo} name={displayName} />
          </div>
          <div className="grow">
            <b>{displayName || 'Mon atelier'}</b>
            <small>{subtitle}</small>
          </div>
          <span
            className="tag"
            style={{ background: 'rgba(255,255,255,.18)', color: '#fff' }}
          >
            Modifier
          </span>
        </div>
      </HeroHeader>

      <main>
        <div className="grid">
          {stats.map(([label, value]) => (
            <div key={label} className="card stat">
              <b>{value}</b>
              <span>{label}</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          className="btn home-new-order-btn"
          onClick={onNewOrder}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ flexShrink: 0 }}
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="12" y1="18" x2="12" y2="12" />
            <line x1="9" y1="15" x2="15" y2="15" />
          </svg>
          + Nouvelle commande
        </button>

        <h2>Prochaines livraisons</h2>
        {nextDeliveries.length > 0 ? (
          nextDeliveries.map((o) => (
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
    </>
  );
}
