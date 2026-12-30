import { withBase } from '../../utils/paths';

let waitingWorker: ServiceWorker | null = null;
let pendingUpdate = false;

export function isRideCurrentlyActive(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem('activeRideStatus') === 'active';
}

export function hasPendingSwUpdate(): boolean {
  return pendingUpdate;
}

/**
 * Yeni sürüm hazır olduğunda:
 * - Aktif sürüş (`status === 'active'`) sürerken ASLA arayüzü yenilemez.
 * - Sürüş bitene kadar güncellemeyi bekletir ve `pwa-update-pending` olayı yayar.
 */
export function applyPendingSwUpdate(): void {
  if (!waitingWorker) return;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}

export function registerAppServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(withBase('/sw.js'))
      .then((reg) => {
        if (reg.waiting) {
          handleWaitingWorker(reg.waiting);
        }

        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (
              newWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              handleWaitingWorker(newWorker);
            }
          });
        });
      })
      .catch(() => {
        // Offline / localhost sertifika kısıtı varsa sessizce devam et
      });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      // Güvenlik ağı: aktif sürüş sırasında otomatik reload engellenir
      if (isRideCurrentlyActive()) {
        pendingUpdate = true;
        window.dispatchEvent(
          new CustomEvent('pwa-update-deferred', {
            detail: { reason: 'active-ride' },
          })
        );
        return;
      }
      refreshing = true;
      window.location.reload();
    });
  });
}

function handleWaitingWorker(worker: ServiceWorker): void {
  waitingWorker = worker;
  pendingUpdate = true;

  const isActive = isRideCurrentlyActive();
  window.dispatchEvent(
    new CustomEvent('pwa-update-available', {
      detail: { deferredForRide: isActive },
    })
  );
}
