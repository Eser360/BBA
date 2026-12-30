type WakeLockSentinelLike = {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
};

let currentSentinel: WakeLockSentinelLike | null = null;
let wantWakeLock = false;
let visibilityBound = false;

export function isWakeLockSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof (navigator as Navigator & { wakeLock?: { request?: unknown } })
      .wakeLock?.request === 'function'
  );
}

export async function requestScreenWakeLock(): Promise<boolean> {
  wantWakeLock = true;
  if (!isWakeLockSupported()) return false;

  bindVisibilityReacquire();

  if (currentSentinel && !currentSentinel.released) return true;

  try {
    const wl = (
      navigator as Navigator & {
        wakeLock: {
          request: (type: 'screen') => Promise<WakeLockSentinelLike>;
        };
      }
    ).wakeLock;
    currentSentinel = await wl.request('screen');
    currentSentinel.addEventListener('release', () => {
      currentSentinel = null;
    });
    return true;
  } catch {
    return false;
  }
}

export async function releaseScreenWakeLock(): Promise<void> {
  wantWakeLock = false;
  if (currentSentinel) {
    try {
      await currentSentinel.release();
    } catch {
      // yoksay
    }
    currentSentinel = null;
  }
}

export function isWakeLockActive(): boolean {
  return Boolean(currentSentinel && !currentSentinel.released);
}

function bindVisibilityReacquire(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wantWakeLock) {
      void requestScreenWakeLock();
    }
  });
}
