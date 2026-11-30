import { useState, type ChangeEvent, type FormEvent } from 'react';
import type { AtelierProfile } from '../types/tailora';
import { BottomSheet } from './BottomSheet';
import { AvatarInner } from './HomeView';

interface ProfileSheetProps {
  profile: AtelierProfile;
  isBusy?: boolean;
  onClose: () => void;
  onSave: (profile: AtelierProfile) => void;
  onToast: (message: string) => void;
}

export function ProfileSheet({
  profile,
  isBusy = false,
  onClose,
  onSave,
  onToast,
}: ProfileSheetProps) {
  const [atelier, setAtelier] = useState(profile.atelier || '');
  const [name, setName] = useState(profile.name || '');
  const [photo, setPhoto] = useState(profile.photo || '');

  const handlePickPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 320 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * k);
        canvas.height = Math.round(img.height * k);
        canvas
          .getContext('2d')
          ?.drawImage(img, 0, 0, canvas.width, canvas.height);
        setPhoto(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () =>
        onToast('Image illisible : choisissez une photo ou un logo.');
      img.src = String(reader.result || '');
    };
    reader.onerror = () =>
      onToast("Impossible de lire l'image sélectionnée.");
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSave({
      atelier: atelier.trim(),
      name: name.trim(),
      photo,
    });
  };

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy}>
      <h2 style={{ marginTop: 0 }}>Mon atelier</h2>
      <form onSubmit={handleSubmit}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            marginBottom: '14px',
          }}
        >
          <div id="pv" className="pav" style={{ width: '76px', height: '76px' }}>
            <AvatarInner photo={photo} name={photo ? atelier || name : ''} />
          </div>
          <div style={{ flex: 1 }}>
            <label
              className="btn s"
              style={{ margin: '0 0 6px', fontSize: '14px', padding: '10px' }}
            >
              Choisir une photo ou un logo
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={handlePickPhoto}
              />
            </label>
            <button
              type="button"
              className="btn d"
              style={{ padding: '9px', fontSize: '14px' }}
              onClick={() => setPhoto('')}
            >
              Retirer la photo
            </button>
          </div>
        </div>

        <label>Nom de l&apos;atelier</label>
        <input
          name="atelier"
          type="text"
          value={atelier}
          onChange={(e) => setAtelier(e.target.value)}
          placeholder="Ex : Atelier Mballa Couture"
        />

        <label>Votre nom</label>
        <input
          name="name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />

        <button type="submit" className="btn">
          Enregistrer
        </button>
      </form>
    </BottomSheet>
  );
}
