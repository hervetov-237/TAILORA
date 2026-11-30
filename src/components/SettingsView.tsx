import { useState, type ChangeEvent } from 'react';
import type { AtelierProfile } from '../types/tailora';
import { usePWAInstall } from '../utils/pwa';
import { HeroHeader } from './HeroHeader';
import { AvatarInner } from './HomeView';

interface SettingsViewProps {
  profile: AtelierProfile;
  hasPin: boolean;
  isBackupBusy?: boolean;
  pwaUpdateReady?: boolean;
  pwaIsUpdating?: boolean;
  pwaError?: string | null;
  onApplyPwaUpdate?: () => void;
  onOpenProfile: () => void;
  onExport: () => void;
  onImport: (file: File, resetInput: () => void) => void;
  onSetupPin: () => void;
  onRemovePin: () => void;
}

export function SettingsView({
  profile,
  hasPin,
  isBackupBusy = false,
  pwaUpdateReady = false,
  pwaIsUpdating = false,
  pwaError = null,
  onApplyPwaUpdate,
  onOpenProfile,
  onExport,
  onImport,
  onSetupPin,
  onRemovePin,
}: SettingsViewProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const displayName = profile.atelier || profile.name;
  const subtitle =
    profile.atelier && profile.name
      ? `${profile.name} · Modifier nom et photo`
      : displayName
        ? "Modifier les informations de l'atelier"
        : "Ajoutez le nom et la photo de l'atelier";

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    onImport(file, () => {
      input.value = '';
    });
  };

  return (
    <>
      <HeroHeader>
        <h1>Réglages</h1>
        <p>Atelier, sauvegardes et sécurité</p>
      </HeroHeader>

      <main>
        {/* 1. Profil de l'atelier */}
        <div
          className="setting-card clickable"
          onClick={onOpenProfile}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenProfile();
            }
          }}
        >
          <div className="setting-header">
            <div
              className="pav"
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '15px',
                flex: 'none',
                margin: 0,
              }}
            >
              <AvatarInner photo={profile.photo} name={displayName} />
            </div>
            <div className="grow">
              <b>{displayName || "Profil de l'atelier"}</b>
              <small>{subtitle}</small>
            </div>
            <span
              className="tag"
              style={{ background: '#DDE8F8', color: 'var(--b1)' }}
            >
              Modifier
            </span>
          </div>
        </div>

        {/* 2. Sauvegarde et restauration */}
        <div className="setting-card">
          <div className="setting-header">
            <div className="setting-icon">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            </div>
            <div className="grow">
              <b>Sauvegarde et restauration</b>
              <small>Exportez vos données ou restaurez un fichier précédent</small>
            </div>
          </div>

          <div className="two" style={{ marginTop: '14px', marginBottom: 0 }}>
            <button
              type="button"
              className="btn s"
              disabled={isBackupBusy}
              onClick={onExport}
            >
              Exporter
            </button>
            <label
              className="btn s"
              style={{
                margin: 0,
                fontSize: '15px',
                color: 'var(--b1)',
                opacity: isBackupBusy ? 0.6 : 1,
                pointerEvents: isBackupBusy ? 'none' : 'auto',
              }}
            >
              Restaurer
              <input
                type="file"
                accept=".json"
                hidden
                disabled={isBackupBusy}
                onChange={handleFileChange}
              />
            </label>
          </div>
          <small style={{ display: 'block', marginTop: '10px', lineHeight: '1.4' }}>
            Exportez régulièrement et conservez le fichier sur WhatsApp ou Drive :
            si l&apos;appareil est perdu, vos données le sont aussi.
          </small>
        </div>

        {/* 3. Sécurité et gestion du code PIN */}
        <div className="setting-card">
          <div className="setting-header">
            <div className={`setting-icon ${hasPin ? 'active' : ''}`}>
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <div className="grow">
              <b>Sécurité et code PIN</b>
              <small>
                {hasPin
                  ? 'Verrouillage par code PIN actif'
                  : "Protégez l'accès à l'application avec un code à 4 chiffres"}
              </small>
            </div>
          </div>

          <div className="two" style={{ marginTop: '14px', marginBottom: 0 }}>
            <button type="button" className="btn s" onClick={onSetupPin}>
              {hasPin ? 'Changer le code PIN' : 'Définir un code PIN'}
            </button>
            {hasPin && (
              <button type="button" className="btn d" onClick={onRemovePin}>
                Retirer
              </button>
            )}
          </div>
          <small style={{ display: 'block', marginTop: '10px', lineHeight: '1.4' }}>
            Le code verrouille l&apos;écran de l&apos;application. Il ne chiffre
            pas les données.
          </small>
        </div>

        {/* 4. Installation PWA discrète (uniquement si prise en charge par le navigateur) */}
        {!isInstalled && (isInstallable || isIOS) && (
          <div className="setting-card">
            <div className="setting-header">
              <div className="setting-icon">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                  <line x1="12" y1="18" x2="12.01" y2="18" />
                </svg>
              </div>
              <div className="grow">
                <b>Installer sur l&apos;appareil</b>
                <small>
                  Ajoutez Tailora à votre écran d&apos;accueil pour l&apos;ouvrir
                  sans Internet
                </small>
              </div>
            </div>

            <div style={{ marginTop: '12px' }}>
              {isInstallable ? (
                <button
                  type="button"
                  className="btn s"
                  onClick={() => void install()}
                >
                  Installer Tailora
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn s"
                    onClick={() => setShowIOSGuide((v) => !v)}
                  >
                    {showIOSGuide
                      ? "Masquer l'aide iPhone"
                      : "Installer sur l'écran d'accueil"}
                  </button>
                  {showIOSGuide && (
                    <small
                      style={{
                        display: 'block',
                        marginTop: '10px',
                        lineHeight: '1.45',
                      }}
                    >
                      1. Touchez le bouton <b>Partager</b> dans Safari.
                      <br />
                      2. Choisissez <b>Sur l&apos;écran d&apos;accueil</b>.
                    </small>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* 5. Mise à jour disponible ou avertissement hors connexion */}
        {(pwaUpdateReady || pwaError) && (
          <div className="setting-card">
            {pwaUpdateReady && (
              <div className="setting-header">
                <div className="setting-icon active">
                  <svg
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="23 4 23 10 17 10" />
                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                  </svg>
                </div>
                <div className="grow">
                  <b>Mise à jour disponible</b>
                  <small>
                    Une nouvelle version est prête (vos données sont conservées)
                  </small>
                </div>
                {onApplyPwaUpdate && (
                  <button
                    type="button"
                    className="btn"
                    style={{ width: 'auto', padding: '9px 12px', fontSize: '13px' }}
                    disabled={pwaIsUpdating}
                    onClick={onApplyPwaUpdate}
                  >
                    {pwaIsUpdating ? '...' : 'Installer'}
                  </button>
                )}
              </div>
            )}
            {pwaError && (
              <small
                style={{
                  display: 'block',
                  color: 'var(--ko)',
                  fontWeight: 600,
                  marginTop: pwaUpdateReady ? '10px' : 0,
                  lineHeight: '1.4',
                }}
              >
                {pwaError}
              </small>
            )}
          </div>
        )}

        {/* 6. Information et version */}
        <div className="setting-footer">
          <b>Tailora V1.1</b>
          <span>Application de gestion d&apos;atelier de couture · 100% hors-ligne</span>
        </div>
      </main>
    </>
  );
}

