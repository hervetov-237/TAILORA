import { useEffect, useRef, useState } from 'react';
import { LS, LT, LW, TP } from '../assets/tailoraAssets';
import { hashPin, lsGet, lsSet, PIN_STORAGE_KEY } from '../db/indexedDb';

export type PinMode = 'check' | 'set1' | 'set2';

interface SplashAndPinGateProps {
  mode: 'splash' | 'pin' | null;
  pinMode: PinMode;
  pinMessage?: string;
  onSplashFinish: () => void;
  onPinModeChange: (mode: PinMode, message?: string) => void;
  onGateClose: () => void;
  onPinSaved: () => void;
  onPinForgot: () => Promise<void>;
  onStorageError: () => void;
}

const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'] as const;

export function SplashAndPinGate({
  mode,
  pinMode,
  pinMessage,
  onSplashFinish,
  onPinModeChange,
  onGateClose,
  onPinSaved,
  onPinForgot,
  onStorageError,
}: SplashAndPinGateProps) {
  const [buf, setBuf] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const submitTimerRef = useRef<number | null>(null);

  const clearPendingSubmit = () => {
    if (submitTimerRef.current !== null) {
      window.clearTimeout(submitTimerRef.current);
      submitTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearPendingSubmit();
    setBuf('');
    return () => clearPendingSubmit();
  }, [mode, pinMode, pinMessage]);

  useEffect(() => {
    if (mode !== 'splash') return;
    const timer = window.setTimeout(onSplashFinish, 2600);
    return () => window.clearTimeout(timer);
  }, [mode, onSplashFinish]);

  if (!mode) return null;

  if (mode === 'splash') {
    return (
      <div id="gate" className="gate sp" onClick={onSplashFinish}>
        <div className="gc sp">
          <img src={LT} style={{ width: 'min(34vw, 150px)' }} alt="" />
          <img src={LW} style={{ width: 'min(70vw, 300px)' }} alt="Tailora" />
          <img
            src={LS}
            style={{ width: 'min(58vw, 250px)' }}
            alt="Votre atelier, sous contrôle."
          />
        </div>
        <img className="tp" src={TP} alt="" />
        <div className="tg">Gérez • Créez • Réussissez</div>
        <div className="pg">
          <i />
          <i />
          <i className="a" />
        </div>
      </div>
    );
  }

  const defaultTitle = {
    check: 'Entrez votre code',
    set1: 'Choisissez un code à 4 chiffres',
    set2: 'Confirmez le code',
  }[pinMode];

  const handlePinComplete = (code: string) => {
    if (pinMode === 'check') {
      if (hashPin(code) === lsGet(PIN_STORAGE_KEY)) {
        onGateClose();
      } else {
        onPinModeChange('check', 'Code incorrect, réessayez');
      }
    } else if (pinMode === 'set1') {
      setFirstPin(code);
      onPinModeChange('set2');
    } else if (code === firstPin) {
      lsSet(PIN_STORAGE_KEY, hashPin(code), onStorageError);
      onGateClose();
      onPinSaved();
    } else {
      onPinModeChange('set1', 'Les codes ne correspondent pas');
    }
  };

  const handleKey = (k: string) => {
    let next = buf;
    if (k === '⌫') {
      clearPendingSubmit();
      next = buf.slice(0, -1);
      setBuf(next);
      return;
    }
    if (buf.length < 4) {
      next = buf + k;
      setBuf(next);
      if (next.length === 4) {
        clearPendingSubmit();
        submitTimerRef.current = window.setTimeout(() => {
          submitTimerRef.current = null;
          handlePinComplete(next);
        }, 150);
      }
    }
  };

  return (
    <div id="gate" className="gate">
      <div className="gc">
        <img src={LT} width={64} alt="Tailora" />
        <h3>{pinMessage || defaultTitle}</h3>
        <div className="dots">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className={i < buf.length ? 'on' : ''} />
          ))}
        </div>
        <div className="pad">
          {PAD_KEYS.map((k, idx) =>
            k === '' ? (
              <span key={idx} />
            ) : (
              <button key={idx} type="button" onClick={() => handleKey(k)}>
                {k}
              </button>
            )
          )}
        </div>
        {pinMode === 'check' ? (
          <a onClick={() => void onPinForgot()}>Code oublié ?</a>
        ) : (
          <a onClick={onGateClose}>Annuler</a>
        )}
      </div>
    </div>
  );
}
