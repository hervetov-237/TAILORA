import { useState, type FormEvent } from 'react';
import type { Client, MeasureProfile, Order, Payment } from '../types/tailora';
import {
  buildWhatsappUrl,
  DEFAULT_TIME_ZONE,
  formatDateTime,
  getInitials,
  hasValidPhone,
} from '../utils/tailora';
import { BottomSheet } from './BottomSheet';
import { OrderRow } from './OrderRow';

interface ClientFormSheetProps {
  client?: Client;
  isBusy?: boolean;
  onClose: () => void;
  onSave: (data: { name: string; tel: string; adr: string }, id?: number) => Promise<boolean>;
}

export function ClientFormSheet({
  client,
  isBusy = false,
  onClose,
  onSave,
}: ClientFormSheetProps) {
  const [name, setName] = useState(client?.name || '');
  const [tel, setTel] = useState(client?.tel || '');
  const [adr, setAdr] = useState(client?.adr || '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isBusy) return;
    setIsSubmitting(true);
    try {
      await onSave({ name, tel, adr }, client?.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy || isSubmitting}>
      <h2>{client?.id ? 'Modifier le client' : 'Nouveau client'}</h2>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <label>Nom complet</label>
        <input
          name="name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />

        <label>Téléphone</label>
        <input
          name="tel"
          type="tel"
          inputMode="tel"
          value={tel}
          onChange={(e) => setTel(e.target.value)}
        />

        <label>Adresse (facultatif)</label>
        <input
          name="adr"
          type="text"
          value={adr}
          onChange={(e) => setAdr(e.target.value)}
        />

        <button type="submit" className="btn" disabled={isSubmitting || isBusy}>
          Enregistrer
        </button>
      </form>
    </BottomSheet>
  );
}

interface ClientDetailSheetProps {
  client: Client;
  clients: Client[];
  measures: MeasureProfile[];
  orders: Order[];
  payments: Payment[];
  isBusy?: boolean;
  onClose: () => void;
  onEditClient: (clientId: number) => void;
  onDeleteClient: (clientId: number) => Promise<void>;
  onOpenMeasureForm: (clientId: number, measureId?: number) => void;
  onOpenOrderForm: (clientId: number) => void;
  onOpenOrderDetail: (orderId: number) => void;
}

export function ClientDetailSheet({
  client,
  clients,
  measures,
  orders,
  payments,
  isBusy = false,
  onClose,
  onEditClient,
  onDeleteClient,
  onOpenMeasureForm,
  onOpenOrderForm,
  onOpenOrderDetail,
}: ClientDetailSheetProps) {
  const clientId = client.id!;
  const clientMeasures = measures.filter((m) => m.cid == clientId);
  const clientOrders = orders.filter((o) => o.cid == clientId);
  const canWhatsapp = hasValidPhone(client.tel);

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy}>
      <div className="row" style={{ cursor: 'default' }}>
        <div className="av">{getInitials(client.name)}</div>
        <div className="grow">
          <b>{client.name}</b>
          <small>
            {client.tel || 'Sans téléphone'}
            {client.adr ? ` · ${client.adr}` : ''}
          </small>
        </div>
      </div>

      <div className="two client-actions">
        {canWhatsapp ? (
          <a
            className="btn s"
            href={buildWhatsappUrl(client.tel)}
            target="_blank"
            rel="noopener noreferrer"
          >
            WhatsApp
          </a>
        ) : (
          <button
            type="button"
            className="btn s"
            disabled
            title="Aucun numéro de téléphone"
            style={{ opacity: 0.5, cursor: 'not-allowed' }}
          >
            WhatsApp
          </button>
        )}
        <button
          type="button"
          className="btn s"
          onClick={() => onEditClient(clientId)}
        >
          Modifier
        </button>
        <button
          type="button"
          className="btn d"
          onClick={() => void onDeleteClient(clientId)}
        >
          Supprimer
        </button>
      </div>

      <h2>Mesures</h2>
      {clientMeasures.length > 0 ? (
        clientMeasures.map((m) => (
          <div
            key={m.id}
            className="card"
            style={{ cursor: 'pointer' }}
            onClick={() => onOpenMeasureForm(clientId, m.id)}
          >
            <b>{m.name}</b> <small>· {formatDateTime(m.date, DEFAULT_TIME_ZONE)}</small>
            <br />
            <small>{m.f.map((x) => `${x[0]} ${x[1]}`).join(' · ')}</small>
          </div>
        ))
      ) : (
        <small>Aucun profil de mesures.</small>
      )}
      <button
        type="button"
        className="btn s"
        style={{ marginTop: '8px' }}
        onClick={() => onOpenMeasureForm(clientId)}
      >
        Ajouter un profil de mesures
      </button>

      <h2>Commandes</h2>
      {clientOrders.length > 0 ? (
        clientOrders.map((o) => (
          <OrderRow
            key={o.id}
            order={o}
            clients={clients}
            payments={payments}
            onSelect={onOpenOrderDetail}
          />
        ))
      ) : (
        <small>Aucune commande.</small>
      )}
      <button
        type="button"
        className="btn"
        style={{ marginTop: '8px' }}
        onClick={() => onOpenOrderForm(clientId)}
      >
        Nouvelle commande
      </button>
    </BottomSheet>
  );
}
