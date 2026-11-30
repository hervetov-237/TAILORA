import { useState, useEffect, type FormEvent } from 'react';
import type { Client, Order, OrderPhoto, OrderPhotoCategory, Payment } from '../types/tailora';
import {
  buildWhatsappUrl,
  DEFAULT_TIME_ZONE,
  findClientById,
  formatCurrency,
  formatDateShort,
  formatDateTime,
  getOrderBalance,
  getPaidAmount,
  hasValidPhone,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  compressOrderPhoto,
  validateOrderPhotoAddition,
} from '../utils/tailora';
import {
  getOrderPhotosByOrderId,
  getOrderPhotosStats,
  putRecord,
  deleteRecord,
} from '../db/indexedDb';
import { BottomSheet } from './BottomSheet';

const COMMON_GARMENTS = [
  'Robe',
  'Jupe',
  'Pantalon',
  'Chemise',
  'Kaba / boubou',
  'Costume',
  'Ensemble',
  'Autre',
] as const;

interface OrderFormSheetProps {
  clients: Client[];
  initialClientId?: number;
  isBusy?: boolean;
  onClose: () => void;
  onSave: (payload: {
    cid: number;
    items: string;
    price: string;
    dep: string;
    pm: string;
    due: string;
    note: string;
  }) => Promise<boolean>;
  onOpenClientForm?: () => void;
}

export function OrderFormSheet({
  clients,
  initialClientId,
  isBusy = false,
  onClose,
  onSave,
  onOpenClientForm,
}: OrderFormSheetProps) {
  const defaultCid = initialClientId ?? clients[0]?.id ?? 0;
  const [cid, setCid] = useState<number>(defaultCid);
  const [garmentChoice, setGarmentChoice] = useState<string>(COMMON_GARMENTS[0]);
  const [customGarment, setCustomGarment] = useState('');
  const [price, setPrice] = useState('');
  const [due, setDue] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [dep, setDep] = useState('0');
  const [pm, setPm] = useState<string>(PAYMENT_METHODS[0]);
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const priceNum = Number(price) || 0;
  const depNum = Number(dep) || 0;
  const balance = Math.max(0, priceNum - depNum);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isBusy) return;
    setErrorMsg(null);

    const items = garmentChoice === 'Autre' ? customGarment.trim() : garmentChoice;
    if (!items) {
      setErrorMsg('Veuillez indiquer ou sélectionner le vêtement.');
      return;
    }
    if (depNum < 0) {
      setErrorMsg("L'avance ne peut pas être négative.");
      return;
    }
    if (depNum > priceNum) {
      setErrorMsg("L'avance ne peut pas dépasser le prix convenu.");
      return;
    }

    setIsSubmitting(true);
    try {
      await onSave({
        cid: Number(cid),
        items,
        price,
        dep,
        pm,
        due,
        note,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy || isSubmitting}>
      <h2>Nouvelle commande</h2>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <label style={{ margin: 0 }}>Client *</label>
          {onOpenClientForm && (
            <button
              type="button"
              className="link-btn"
              onClick={onOpenClientForm}
              style={{ fontSize: '12.5px', padding: '2px 4px' }}
            >
              + Nouveau client
            </button>
          )}
        </div>
        <select
          name="cid"
          value={cid}
          onChange={(e) => setCid(Number(e.target.value))}
          required
        >
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} {c.tel ? `· ${c.tel}` : ''}
            </option>
          ))}
        </select>

        <label>Vêtement à confectionner *</label>
        <select
          value={garmentChoice}
          onChange={(e) => setGarmentChoice(e.target.value)}
        >
          {COMMON_GARMENTS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>

        {garmentChoice === 'Autre' && (
          <>
            <label>Préciser le vêtement *</label>
            <input
              type="text"
              value={customGarment}
              onChange={(e) => setCustomGarment(e.target.value)}
              required
              placeholder="Ex : Combinaison sur mesure"
            />
          </>
        )}

        <label>Date de livraison prévue *</label>
        <input
          name="due"
          type="date"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          required
        />

        <label>Prix convenu (FCFA) *</label>
        <input
          name="price"
          type="number"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          required
          min="0"
          inputMode="numeric"
          placeholder="Ex : 25000"
        />

        {errorMsg && (
          <div style={{ color: 'var(--ko)', fontSize: '13px', fontWeight: 600, margin: '4px 0 10px' }}>
            {errorMsg}
          </div>
        )}

        <div style={{ margin: '10px 0 12px' }}>
          <button
            type="button"
            className="link-btn"
            onClick={() => setShowAdvanced(!showAdvanced)}
            style={{ fontWeight: 700, fontSize: '13.5px' }}
          >
            {showAdvanced ? '▾ Masquer les détails (avance, notes...)' : '▸ Ajouter des détails (avance, notes...)'}
          </button>
        </div>

        {showAdvanced && (
          <div className="card" style={{ background: '#F8FAFC', marginBottom: '14px' }}>
            <label>Avance reçue (FCFA)</label>
            <input
              name="dep"
              type="number"
              value={dep}
              onChange={(e) => setDep(e.target.value)}
              min="0"
              max={priceNum}
              inputMode="numeric"
            />
            {depNum > 0 && (
              <>
                <label>Moyen de paiement</label>
                <select name="pm" value={pm} onChange={(e) => setPm(e.target.value)}>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <div style={{ marginTop: '8px', fontSize: '13px' }}>
                  <b>Solde restant calculé :</b> {formatCurrency(balance)}
                </div>
              </>
            )}

            <label style={{ marginTop: '8px', display: 'block' }}>Notes ou remarques</label>
            <textarea
              name="note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Instructions particulières..."
            />
          </div>
        )}

        <button type="submit" className="btn" disabled={isSubmitting || isBusy}>
          Enregistrer la commande
        </button>
      </form>
    </BottomSheet>
  );
}

function PhotoThumb({ photo, onClick }: { photo: OrderPhoto; onClick: () => void }) {
  const [url, setUrl] = useState<string>('');

  useEffect(() => {
    if (!photo.blob) return;
    const u = URL.createObjectURL(photo.blob);
    setUrl(u);
    return () => {
      URL.revokeObjectURL(u);
    };
  }, [photo]);

  if (!url) return <div className="photo-thumb" style={{ background: '#eee' }} />;

  return (
    <div className="photo-thumb" onClick={onClick}>
      <img src={url} alt="Photo commande" />
    </div>
  );
}

function PhotoPreviewModal({
  photo,
  onClose,
  onDelete,
}: {
  photo: OrderPhoto;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [url, setUrl] = useState<string>('');

  useEffect(() => {
    if (!photo.blob) return;
    const u = URL.createObjectURL(photo.blob);
    setUrl(u);
    return () => {
      URL.revokeObjectURL(u);
    };
  }, [photo]);

  return (
    <div className="photo-modal-overlay" onClick={onClose}>
      <div className="photo-modal-container" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="sh-close" onClick={onClose}>
          ×
        </button>
        {url && <img src={url} alt="Agrandissement" className="photo-modal-content" />}
        <button
          type="button"
          className="btn d"
          onClick={() => {
            onDelete();
          }}
        >
          Supprimer cette photo
        </button>
      </div>
    </div>
  );
}

interface OrderDetailSheetProps {
  order: Order;
  clients: Client[];
  payments: Payment[];
  isBusy?: boolean;
  onClose: () => void;
  onStatusChange: (orderId: number, status: string) => Promise<void>;
  onAddPayment: (
    orderId: number,
    amount: string | number,
    pm: string
  ) => Promise<boolean>;
  onDeletePayment: (paymentId: number) => Promise<void>;
  onDeleteOrder: (orderId: number) => Promise<void>;
  onToast?: (message: string) => void;
  onConfirm?: (message: string) => Promise<boolean>;
}

export function OrderDetailSheet({
  order,
  clients,
  payments,
  isBusy = false,
  onClose,
  onStatusChange,
  onAddPayment,
  onDeletePayment,
  onDeleteOrder,
  onToast,
  onConfirm,
}: OrderDetailSheetProps) {
  const orderId = order.id!;
  const client = findClientById(clients, order.cid);
  const orderPayments = payments.filter((p) => p.oid == orderId);
  const paidAmount = getPaidAmount(order, payments);
  const balance = getOrderBalance(order, payments);
  const isCancelled = order.st === 'Annulée';
  const canWhatsapp = hasValidPhone(client.tel);

  const [amt, setAmt] = useState('');
  const [pm, setPm] = useState<string>(PAYMENT_METHODS[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [photos, setPhotos] = useState<OrderPhoto[]>([]);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<OrderPhoto | null>(null);

  useEffect(() => {
    let active = true;
    getOrderPhotosByOrderId(orderId)
      .then((list) => {
        if (active) setPhotos(list);
      })
      .catch(() => {
        if (active) setPhotos([]);
      });
    return () => {
      active = false;
    };
  }, [orderId]);

  const handleAddPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isBusy) return;
    setIsSubmitting(true);
    try {
      const ok = await onAddPayment(orderId, amt, pm);
      if (ok) {
        setAmt('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFilesSelected = async (
    category: OrderPhotoCategory,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fileList = Array.from(files);
    e.target.value = '';

    setIsSubmitting(true);
    try {
      const currentPhotos = await getOrderPhotosByOrderId(orderId);
      const stats = await getOrderPhotosStats();

      let addedCount = 0;
      for (const file of fileList) {
        const orderCatCount =
          currentPhotos.filter((p) => p.category === category).length + addedCount;
        if (orderCatCount >= 3) {
          onToast?.(
            `Maximum de 3 photos de catégorie « ${category === 'modele' ? 'Modèle' : 'Tissu'} » atteint pour cette commande.`
          );
          break;
        }
        if (currentPhotos.length + addedCount >= 6) {
          onToast?.('Maximum de 6 photos par commande atteint.');
          break;
        }
        if (stats.count + addedCount >= 200) {
          onToast?.("Limite globale de 200 photos atteinte dans l'application.");
          break;
        }

        setUploadStatus(
          `Compression de la photo ${addedCount + 1}/${fileList.length}...`
        );

        let compressedBlob: Blob;
        try {
          compressedBlob = await compressOrderPhoto(file);
        } catch (err) {
          onToast?.(
            err instanceof Error ? err.message : 'Échec du traitement de la photo.'
          );
          continue;
        }

        const freshStats = await getOrderPhotosStats();
        const validation = validateOrderPhotoAddition(
          currentPhotos,
          freshStats,
          category,
          compressedBlob.size
        );
        if (!validation.ok) {
          onToast?.(validation.error || 'Photo refusée.');
          continue;
        }

        await putRecord('orderPhotos', {
          oid: orderId,
          category,
          blob: compressedBlob,
          mimeType: 'image/jpeg',
          date: new Date().toISOString(),
        });
        addedCount += 1;
      }

      const updated = await getOrderPhotosByOrderId(orderId);
      setPhotos(updated);
      if (addedCount > 0) {
        onToast?.(`${addedCount} photo(s) ajoutée(s).`);
      }
    } catch {
      onToast?.("Impossible d'ajouter les photos.");
    } finally {
      setUploadStatus(null);
      setIsSubmitting(false);
    }
  };

  const handleDeletePhoto = async (photoId: number) => {
    const confirmed = onConfirm
      ? await onConfirm('Supprimer cette photo ?')
      : window.confirm('Supprimer cette photo ?');
    if (!confirmed) return;

    setIsSubmitting(true);
    try {
      await deleteRecord('orderPhotos', photoId);
      const updated = await getOrderPhotosByOrderId(orderId);
      setPhotos(updated);
      if (previewPhoto?.id === photoId) {
        setPreviewPhoto(null);
      }
      onToast?.('Photo supprimée.');
    } catch {
      onToast?.('Impossible de supprimer la photo.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const whatsappMessage = `Bonjour ${client.name}, votre commande est : ${order.st.toLowerCase()}. Solde restant : ${formatCurrency(balance)}.`;

  const modelPhotos = photos.filter((p) => p.category === 'modele');
  const fabricPhotos = photos.filter((p) => p.category === 'tissu');

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy || isSubmitting}>
      <h2 style={{ marginTop: 0 }}>{client.name}</h2>

      <div className="card">
        <b>{order.items}</b>
        <br />
        <small>
          Créée le {formatDateShort(order.date, DEFAULT_TIME_ZONE)} · Livraison{' '}
          {formatDateShort(order.due, DEFAULT_TIME_ZONE)}
        </small>
        {order.note && (
          <>
            <br />
            <small>{order.note}</small>
          </>
        )}

        <div className="grid" style={{ marginTop: '12px' }}>
          <div className="stat">
            <b>{formatCurrency(order.price)}</b>
            <span>Prix global</span>
          </div>
          <div className="stat">
            <b>{formatCurrency(paidAmount)}</b>
            <span>Déjà payé</span>
          </div>
        </div>

        <div className="stat" style={{ marginTop: '10px' }}>
          <b style={{ color: balance > 0 ? 'var(--ko)' : 'var(--ok)' }}>
            {formatCurrency(balance)}
          </b>
          <span>Solde restant</span>
        </div>
      </div>

      <label>Statut</label>
      <select
        value={order.st}
        onChange={(e) => void onStatusChange(orderId, e.target.value)}
      >
        {ORDER_STATUSES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>

      <h2>Photos du modèle ({modelPhotos.length}/3)</h2>
      <div className="photo-grid">
        {modelPhotos.map((p) => (
          <PhotoThumb key={p.id} photo={p} onClick={() => setPreviewPhoto(p)} />
        ))}
        {modelPhotos.length < 3 && photos.length < 6 && (
          <label className="photo-add-btn" title="Ajouter une photo de modèle">
            +
            <input
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => void handleFilesSelected('modele', e)}
              disabled={isSubmitting || isBusy}
            />
          </label>
        )}
      </div>

      <h2>Photos du tissu ({fabricPhotos.length}/3)</h2>
      <div className="photo-grid">
        {fabricPhotos.map((p) => (
          <PhotoThumb key={p.id} photo={p} onClick={() => setPreviewPhoto(p)} />
        ))}
        {fabricPhotos.length < 3 && photos.length < 6 && (
          <label className="photo-add-btn" title="Ajouter une photo de tissu">
            +
            <input
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => void handleFilesSelected('tissu', e)}
              disabled={isSubmitting || isBusy}
            />
          </label>
        )}
      </div>

      {uploadStatus && (
        <div className="card" style={{ textAlign: 'center', margin: '8px 0' }}>
          <small>{uploadStatus}</small>
        </div>
      )}

      {previewPhoto && (
        <PhotoPreviewModal
          photo={previewPhoto}
          onClose={() => setPreviewPhoto(null)}
          onDelete={() => {
            if (previewPhoto.id != null) {
              void handleDeletePhoto(previewPhoto.id);
            }
          }}
        />
      )}

      <h2>Paiements</h2>
      {orderPayments.length > 0 ? (
        orderPayments.map((p) => (
          <div key={p.id} className="row" style={{ cursor: 'default' }}>
            <div className="grow">
              <b>{formatCurrency(p.amt)}</b>
              <small>
                {p.pm} · {formatDateTime(p.date, DEFAULT_TIME_ZONE)}
              </small>
            </div>
            <button
              type="button"
              className="btn d"
              style={{ width: '44px', padding: '8px' }}
              aria-label="Supprimer le paiement"
              onClick={() => {
                if (p.id != null) void onDeletePayment(p.id);
              }}
            >
              ×
            </button>
          </div>
        ))
      ) : (
        <small>Aucun paiement.</small>
      )}

      {isCancelled ? (
        <div className="card" style={{ marginTop: '8px' }}>
          <small>
            Commande annulée : aucun nouveau paiement ne peut être enregistré.
          </small>
        </div>
      ) : (
        <form
          className="card"
          style={{ marginTop: '8px' }}
          onSubmit={(e) => void handleAddPayment(e)}
        >
          <div className="two">
            <div>
              <label>Montant</label>
              <input
                name="amt"
                type="number"
                value={amt}
                onChange={(e) => setAmt(e.target.value)}
                required
                min="1"
                inputMode="numeric"
              />
            </div>
            <div>
              <label>Moyen</label>
              <select name="pm" value={pm} onChange={(e) => setPm(e.target.value)}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="submit"
            className="btn s"
            disabled={isSubmitting || isBusy}
          >
            Ajouter un paiement
          </button>
        </form>
      )}

      <div className="two">
        {canWhatsapp ? (
          <a
            className="btn s"
            target="_blank"
            rel="noopener noreferrer"
            href={buildWhatsappUrl(client.tel, whatsappMessage)}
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
          className="btn d"
          onClick={() => void onDeleteOrder(orderId)}
        >
          Supprimer
        </button>
      </div>
    </BottomSheet>
  );
}
