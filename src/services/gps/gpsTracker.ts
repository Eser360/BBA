import type { GpsSample, GpsStatus } from '../../domain/types.ts';

export const DEFAULT_MAX_ACCURACY_M = 25;
export const DEFAULT_MIN_SPEED_KMH = 1.5;
export const DEFAULT_MIN_STEP_M = 3;
export const DEFAULT_MAX_SPEED_JUMP_KMH = 95;
export const DEFAULT_STALE_TIMEOUT_MS = 15000;

export interface GpsTrackerCallbacks {
  onSample: (sample: GpsSample, deltaKm: number) => void;
  onStatusChange: (status: GpsStatus, reason?: string) => void;
  onRejected?: (reason: string, accuracyM?: number) => void;
}

export interface GeolocationLike {
  watchPosition: (
    success: PositionCallback,
    error?: PositionErrorCallback | null,
    options?: PositionOptions
  ) => number;
  clearWatch: (watchId: number) => void;
}

export interface GpsTrackerOptions {
  geolocation?: GeolocationLike | null;
  maxAccuracyM?: number;
  minSpeedKmh?: number;
  minStepM?: number;
  maxSpeedJumpKmh?: number;
  staleTimeoutMs?: number;
  now?: () => number;
}

export interface GpsFilterResult {
  accepted: boolean;
  deltaKm: number;
  speedKmh: number;
  reason?: 'low_accuracy' | 'speed_jump' | 'stationary_noise' | 'invalid_coords';
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * GPS gürültü ve sıçrama filtresi:
 * - accuracy > maxAccuracyM (25m) ise örneği tamamen reddeder.
 * - Mantıksız hız sıçramasını (> 95 km/s) reddeder.
 * - Hız < 1.5 km/s veya adım < 3m (düşük doğrulukta) ise mesafeyi artırmaz (deltaKm = 0).
 */
export function evaluateGpsSample(
  prev: GpsSample | null,
  raw: {
    lat: number;
    lon: number;
    accuracyM: number;
    rawSpeedMs: number | null;
    timestampMs: number;
  },
  opts: {
    maxAccuracyM?: number;
    minSpeedKmh?: number;
    minStepM?: number;
    maxSpeedJumpKmh?: number;
  } = {}
): GpsFilterResult {
  const maxAccuracyM = opts.maxAccuracyM ?? DEFAULT_MAX_ACCURACY_M;
  const minSpeedKmh = opts.minSpeedKmh ?? DEFAULT_MIN_SPEED_KMH;
  const minStepM = opts.minStepM ?? DEFAULT_MIN_STEP_M;
  const maxSpeedJumpKmh = opts.maxSpeedJumpKmh ?? DEFAULT_MAX_SPEED_JUMP_KMH;

  if (!Number.isFinite(raw.lat) || !Number.isFinite(raw.lon)) {
    return { accepted: false, deltaKm: 0, speedKmh: 0, reason: 'invalid_coords' };
  }

  if (!Number.isFinite(raw.accuracyM) || raw.accuracyM > maxAccuracyM) {
    return { accepted: false, deltaKm: 0, speedKmh: 0, reason: 'low_accuracy' };
  }

  let derivedSpeedKmh =
    raw.rawSpeedMs !== null && Number.isFinite(raw.rawSpeedMs) && raw.rawSpeedMs >= 0
      ? raw.rawSpeedMs * 3.6
      : -1;

  if (!prev) {
    return {
      accepted: true,
      deltaKm: 0,
      speedKmh: derivedSpeedKmh >= 0 ? round1(derivedSpeedKmh) : 0,
    };
  }

  const deltaKm = haversineDistanceKm(prev.lat, prev.lon, raw.lat, raw.lon);
  const deltaM = deltaKm * 1000;
  const dtSec = (raw.timestampMs - prev.timestampMs) / 1000;

  if (derivedSpeedKmh < 0) {
    derivedSpeedKmh = dtSec > 0 ? (deltaKm / dtSec) * 3600 : 0;
  }

  if (dtSec > 0 && derivedSpeedKmh > maxSpeedJumpKmh) {
    return { accepted: false, deltaKm: 0, speedKmh: 0, reason: 'speed_jump' };
  }

  // Duruş / kırmızı ışık kayma filtresi
  const isSmallStep = deltaM < minStepM && raw.accuracyM > 10;
  if (derivedSpeedKmh < minSpeedKmh || isSmallStep) {
    return {
      accepted: true,
      deltaKm: 0,
      speedKmh: 0,
      reason: 'stationary_noise',
    };
  }

  return {
    accepted: true,
    deltaKm,
    speedKmh: round1(derivedSpeedKmh),
  };
}

export interface GpsTracker {
  start: () => void;
  stop: () => void;
  dispose: () => void;
  getStatus: () => GpsStatus;
}

export function createGpsTracker(
  callbacks: GpsTrackerCallbacks,
  options: GpsTrackerOptions = {}
): GpsTracker {
  const geo: GeolocationLike | null =
    options.geolocation !== undefined
      ? options.geolocation
      : typeof navigator !== 'undefined' && navigator.geolocation
        ? navigator.geolocation
        : null;
  const nowFn = options.now ?? (() => Date.now());
  const staleTimeoutMs = options.staleTimeoutMs ?? DEFAULT_STALE_TIMEOUT_MS;

  let watchId: number | null = null;
  let staleTimer: ReturnType<typeof setInterval> | null = null;
  let status: GpsStatus = 'idle';
  let lastAccepted: GpsSample | null = null;
  let lastValidAt = 0;

  const setStatus = (next: GpsStatus, reason?: string) => {
    if (status === next && !reason) return;
    status = next;
    callbacks.onStatusChange(next, reason);
  };

  const clearTimers = () => {
    if (staleTimer !== null) {
      clearInterval(staleTimer);
      staleTimer = null;
    }
  };

  const stop = () => {
    clearTimers();
    if (watchId !== null && geo) {
      geo.clearWatch(watchId);
      watchId = null;
    }
    if (status !== 'denied' && status !== 'unsupported') {
      setStatus('idle');
    }
  };

  const start = () => {
    if (!geo) {
      setStatus('unsupported', 'Geolocation API bu tarayıcıda desteklenmiyor.');
      return;
    }

    stop();
    lastValidAt = nowFn();
    setStatus('requesting');

    watchId = geo.watchPosition(
      (pos) => {
        const ts = Number.isFinite(pos.timestamp) ? pos.timestamp : nowFn();
        const result = evaluateGpsSample(
          lastAccepted,
          {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
            rawSpeedMs: pos.coords.speed,
            timestampMs: ts,
          },
          {
            maxAccuracyM: options.maxAccuracyM,
            minSpeedKmh: options.minSpeedKmh,
            minStepM: options.minStepM,
            maxSpeedJumpKmh: options.maxSpeedJumpKmh,
          }
        );

        if (!result.accepted) {
          callbacks.onRejected?.(result.reason ?? 'rejected', pos.coords.accuracy);
          if (result.reason === 'low_accuracy' && status === 'active') {
            setStatus('fallback', `Düşük GPS doğruluğu (±${Math.round(pos.coords.accuracy)}m)`);
          }
          return;
        }

        const sample: GpsSample = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
          speedKmh: result.speedKmh,
          timestampMs: ts,
        };
        lastAccepted = sample;
        lastValidAt = nowFn();
        setStatus('active');
        callbacks.onSample(sample, result.deltaKm);
      },
      (err) => {
        // code 1 === PERMISSION_DENIED
        if (err && err.code === 1) {
          clearTimers();
          setStatus('denied', 'GPS izni reddedildi; zamanlayıcı moduna geçildi.');
        } else {
          setStatus(
            'fallback',
            err?.message || 'GPS sinyali alınamadı; zamanlayıcı moduna geçildi.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 10000,
      }
    );

    staleTimer = setInterval(() => {
      if (status === 'active' || status === 'requesting') {
        if (nowFn() - lastValidAt > staleTimeoutMs) {
          setStatus('fallback', 'GPS sinyali 15 sn yenilenmedi; zamanlayıcı aktif.');
        }
      }
    }, 3000);
  };

  const dispose = () => {
    stop();
    lastAccepted = null;
  };

  return {
    start,
    stop,
    dispose,
    getStatus: () => status,
  };
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}
