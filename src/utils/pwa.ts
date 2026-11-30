import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaStatus {
  needRefresh: boolean;
  offlineReady: boolean;
  errorMessage: string | null;
  isUpdating: boolean;
  applyUpdate: () => Promise<boolean>;
  dismissUpdateNotice: () => void;
  updateDismissed: boolean;
}

export function usePWAUpdate(): PwaStatus {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const updateFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD) {
      return;
    }

    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      setErrorMessage(
        "Le démarrage hors connexion n'est pas pris en charge par ce navigateur. Vos données restent enregistrées localement."
      );
      return;
    }

    let active = true;
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          if (!active) return;
          setNeedRefresh(true);
          setUpdateDismissed(false);
        },
        onOfflineReady() {
          if (!active) return;
          setOfflineReady(true);
          setErrorMessage(null);
        },
        onRegisteredSW(_swUrl, registration) {
          if (!active || !registration) return;
          // Vérification douce si le navigateur retrouve Internet
          const onOnline = () => {
            void registration.update().catch(() => {
              // Ignore les échecs réseau ponctuels lors de la vérification en arrière-plan
            });
          };
          window.addEventListener('online', onOnline);
        },
        onRegisterError() {
          if (!active) return;
          setErrorMessage(
            "Le mode hors connexion complet n'a pas pu être préparé. Rechargez la page avec Internet pour réessayer."
          );
        },
      });
      updateFnRef.current = updateSW;
    } catch {
      if (active) {
        setErrorMessage(
          "Le mode hors connexion complet n'a pas pu être activé sur cet appareil."
        );
      }
    }

    return () => {
      active = false;
    };
  }, []);

  const applyUpdate = useCallback(async (): Promise<boolean> => {
    if (!updateFnRef.current) return false;
    setIsUpdating(true);
    try {
      await updateFnRef.current(true);
      return true;
    } catch {
      setIsUpdating(false);
      setErrorMessage(
        "Impossible d'installer la mise à jour pour le moment. Réessayez lorsque votre connexion est stable."
      );
      return false;
    }
  }, []);

  const dismissUpdateNotice = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  return {
    needRefresh,
    offlineReady,
    errorMessage,
    isUpdating,
    applyUpdate,
    dismissUpdateNotice,
    updateDismissed,
  };
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone ===
        true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
