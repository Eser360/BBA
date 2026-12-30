import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGpsTracker,
  evaluateGpsSample,
  haversineDistanceKm,
  type GeolocationLike,
} from '../../services/gps/gpsTracker.ts';
import { evaluateHybridTrigger } from '../scheduleBuilder.ts';
import type { GpsSample, GpsStatus, ScheduledEvent } from '../types.ts';

test('haversineDistanceKm calculates known distance accurately', () => {
  // Taksim Meydanı -> Kadıköy İskele (~6.0 - 6.3 km)
  const d = haversineDistanceKm(41.037, 28.985, 40.992, 29.023);
  assert.ok(d > 5.5 && d < 6.5, `Expected ~5.9km, got ${d}`);

  // Identical coordinates -> 0 km
  assert.equal(haversineDistanceKm(41.0, 29.0, 41.0, 29.0), 0);
});

test('evaluateGpsSample rejects samples with accuracy > 25m', () => {
  const res = evaluateGpsSample(null, {
    lat: 41.0,
    lon: 29.0,
    accuracyM: 42,
    rawSpeedMs: 7,
    timestampMs: 1000,
  });
  assert.equal(res.accepted, false);
  assert.equal(res.reason, 'low_accuracy');
  assert.equal(res.deltaKm, 0);
});

test('evaluateGpsSample filters stationary/light-stop drift noise', () => {
  const prev: GpsSample = {
    lat: 41.0,
    lon: 29.0,
    accuracyM: 12,
    speedKmh: 0,
    timestampMs: 1000,
  };

  // Çok düşük hız (< 1.5 km/s) -> deltaKm = 0
  const lowSpeed = evaluateGpsSample(prev, {
    lat: 41.00001,
    lon: 29.00001,
    accuracyM: 14,
    rawSpeedMs: 0.2, // 0.72 km/s
    timestampMs: 5000,
  });
  assert.equal(lowSpeed.accepted, true);
  assert.equal(lowSpeed.deltaKm, 0);
  assert.equal(lowSpeed.reason, 'stationary_noise');

  // Normal sürüş (~25 km/s) -> mesafe eklenir
  const moving = evaluateGpsSample(prev, {
    lat: 41.00063,
    lon: 29.0,
    accuracyM: 6,
    rawSpeedMs: 7.0, // 25.2 km/s
    timestampMs: 11000,
  });
  assert.equal(moving.accepted, true);
  assert.ok(moving.deltaKm > 0.05);
  assert.equal(moving.speedKmh, 25.2);
});

test('evaluateGpsSample derives speed from last two samples when rawSpeed is null and rejects jumps', () => {
  const prev: GpsSample = {
    lat: 41.0,
    lon: 29.0,
    accuracyM: 5,
    speedKmh: 20,
    timestampMs: 0,
  };

  // 10 saniyede ~70m -> ~25 km/s
  const normal = evaluateGpsSample(prev, {
    lat: 41.00063,
    lon: 29.0,
    accuracyM: 5,
    rawSpeedMs: null,
    timestampMs: 10000,
  });
  assert.equal(normal.accepted, true);
  assert.ok(normal.speedKmh > 20 && normal.speedKmh < 30);

  // 1 saniyede ~1 km -> mantıksız hız sıçraması
  const jump = evaluateGpsSample(prev, {
    lat: 41.01,
    lon: 29.0,
    accuracyM: 5,
    rawSpeedMs: null,
    timestampMs: 1000,
  });
  assert.equal(jump.accepted, false);
  assert.equal(jump.reason, 'speed_jump');
});

test('createGpsTracker transitions to denied or fallback on geolocation errors', () => {
  const statuses: GpsStatus[] = [];
  let triggerErr: PositionErrorCallback | null | undefined;

  const mockGeo: GeolocationLike = {
    watchPosition: (_ok, err) => {
      triggerErr = err;
      return 1;
    },
    clearWatch: () => {},
  };

  const tracker = createGpsTracker(
    {
      onSample: () => {},
      onStatusChange: (status) => statuses.push(status),
    },
    { geolocation: mockGeo }
  );

  tracker.start();
  assert.ok(statuses.includes('requesting'));

  // code 1 = PERMISSION_DENIED
  triggerErr?.({
    code: 1,
    message: 'User denied Geolocation',
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError);
  assert.equal(tracker.getStatus(), 'denied');

  // code 2 = POSITION_UNAVAILABLE -> fallback
  tracker.start();
  triggerErr?.({
    code: 2,
    message: 'Position unavailable',
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError);
  assert.equal(tracker.getStatus(), 'fallback');

  tracker.dispose();
});

test('evaluateHybridTrigger fires on whichever condition arrives first', () => {
  const event: ScheduledEvent = {
    id: 'evt-drink-20',
    kind: 'early_sip',
    minuteOffset: 20,
    distanceKm: 8.5,
    label: 'Erken Yudum',
    detail: '220 ml',
  };

  const byTime = evaluateHybridTrigger({
    nextEvent: event,
    nextDueAt: 1000,
    now: 1500,
    distanceKm: 5.0,
    useDistanceTrigger: true,
  });
  assert.equal(byTime.isDue, true);
  assert.equal(byTime.reason, 'time');

  const byDist = evaluateHybridTrigger({
    nextEvent: event,
    nextDueAt: 60000,
    now: 1500,
    distanceKm: 8.6,
    useDistanceTrigger: true,
  });
  assert.equal(byDist.isDue, true);
  assert.equal(byDist.reason, 'distance');

  const notDue = evaluateHybridTrigger({
    nextEvent: event,
    nextDueAt: 60000,
    now: 1500,
    distanceKm: 8.6,
    useDistanceTrigger: false, // Sadece zamanlayıcı
  });
  assert.equal(notDue.isDue, false);
  assert.equal(notDue.reason, 'none');
});
