import type { Client, Order } from '../types/tailora';
import { getInitials } from '../utils/tailora';
import { HeroHeader } from './HeroHeader';

interface ClientsViewProps {
  clients: Client[];
  orders: Order[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectClient: (clientId: number) => void;
  onNewClient: () => void;
}

export function ClientsView({
  clients,
  orders,
  searchQuery,
  onSearchChange,
  onSelectClient,
  onNewClient,
}: ClientsViewProps) {
  const q = searchQuery.trim().toLowerCase();
  const filtered = clients
    .filter((c) => (c.name + (c.tel || '')).toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <HeroHeader>
        <h1>Clients</h1>
        <p>
          {clients.length} enregistré{clients.length > 1 ? 's' : ''}
        </p>
      </HeroHeader>

      <main>
        <input
          id="q"
          placeholder="Rechercher un nom ou un téléphone"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          style={{
            boxShadow: '0 6px 22px rgba(10,61,145,.1)',
            border: 0,
            padding: '15px',
          }}
        />
        <div id="cl">
          {filtered.length > 0 ? (
            filtered.map((c) => {
              const cmdCount = orders.filter((o) => o.cid == c.id).length;
              return (
                <div
                  key={c.id}
                  className="row"
                  onClick={() => {
                    if (c.id != null) onSelectClient(c.id);
                  }}
                >
                  <div className="av">{getInitials(c.name)}</div>
                  <div className="grow">
                    <b>{c.name}</b>
                    <small>{c.tel || 'Sans téléphone'}</small>
                  </div>
                  <span className="tag">{cmdCount} cmd</span>
                </div>
              );
            })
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
        </div>
      </main>

      <button
        type="button"
        className="fab"
        aria-label="Nouveau client"
        onClick={onNewClient}
      >
        +
      </button>
    </>
  );
}
