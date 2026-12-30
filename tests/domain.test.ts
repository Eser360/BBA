import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyCalibrationFeedback,
  calculateRideTargets,
  getTemperatureBucket,
  parseGpxClimbs,
} from '../src/domain/nutritionEngine.ts';
import { buildSchedule } from '../src/domain/scheduleBuilder.ts';
import { DEFAULT_FUEL_ITEMS, DEFAULT_RIDE_INPUT } from '../src/domain/seedData.ts';
import {
  buildIntakeLogsCsv,
  buildRideSummaryMarkdown,
  parseCsvLogs,
} from '../src/services/storage/export.ts';
import type { IntakeLog, RidePlan } from '../src/domain/types.ts';

test('calculateRideTargets produces realistic targets and refill kms for 80 km ride', () => {
  const targets = calculateRideTargets(DEFAULT_RIDE_INPUT);
  assert.ok(targets.durationHours > 2.8 && targets.durationHours < 3.8);
  assert.ok(targets.totalFluidMl > 1500);
  assert.ok(targets.fluidMlPerHour >= 400 && targets.fluidMlPerHour <= 1250);
  assert.ok(targets.totalChoGrams >= 120);
  assert.ok(targets.totalSodiumMg >= 1000);
  assert.ok(targets.bottleRefillKms.length >= 1, '80km ride with 1300ml should require at least 1 refill');
  assert.ok(targets.bottleRefillKms[0] > 10 && targets.bottleRefillKms[0] < 80);
});

test('hotter temperature and high sweat level increase fluid and sodium targets', () => {
  const coolLow = calculateRideTargets({
    ...DEFAULT_RIDE_INPUT,
    temperatureC: 11,
    sweatLevel: 'low',
  });
  const hotHigh = calculateRideTargets({
    ...DEFAULT_RIDE_INPUT,
    temperatureC: 33,
    sweatLevel: 'high',
  });
  assert.ok(hotHigh.fluidMlPerHour > coolLow.fluidMlPerHour);
  assert.ok(hotHigh.sodiumMgPerHour > coolLow.sodiumMgPerHour);
  assert.ok(hotHigh.totalFluidMl > coolLow.totalFluidMl);
});

test('calibration feedback adjusts temperature bucket coefficient within bounds', () => {
  const s1 = applyCalibrationFeedback(undefined, 'ride-1', 25, 'under', 1000);
  assert.equal(getTemperatureBucket(25), 'warm');
  assert.equal(s1.buckets.warm, 1.08);
  assert.equal(s1.buckets.cool, 1.0);

  const s2 = applyCalibrationFeedback(s1, 'ride-2', 26, 'over', 2000);
  assert.equal(s2.buckets.warm, 1.01);

  const s3 = applyCalibrationFeedback(s2, 'ride-3', 26, 'just_right', 3000);
  assert.equal(s3.buckets.warm, 1.01);

  // Lower/upper clamp check
  let sMax = s3;
  for (let i = 0; i < 10; i++) {
    sMax = applyCalibrationFeedback(sMax, `r-${i}`, 26, 'under');
  }
  assert.equal(sMax.buckets.warm, 1.5);
});

test('buildSchedule always starts with 20th-minute early_sip event', () => {
  const targets = calculateRideTargets(DEFAULT_RIDE_INPUT);
  const schedule = buildSchedule(DEFAULT_RIDE_INPUT, targets, DEFAULT_FUEL_ITEMS);
  const firstDrink = schedule.find((e) => e.kind === 'early_sip');
  assert.ok(firstDrink, 'early_sip event must exist');
  assert.equal(firstDrink.minuteOffset, 20);
});

test('buildSchedule shifts solid fueling before a GPX climb segment', () => {
  // 26 km/h -> 40. dk ~= 17.3 km. Tırmanış 15.0 - 20.0 km arası olsun.
  const input = {
    ...DEFAULT_RIDE_INPUT,
    climbs: [
      {
        startKm: 15.0,
        endKm: 20.0,
        elevationGainM: 320,
        avgGradePct: 6.4,
        lengthKm: 5.0,
      },
    ],
  };
  const targets = calculateRideTargets(input);
  const schedule = buildSchedule(input, targets, DEFAULT_FUEL_ITEMS);
  const shiftedEat = schedule.find((e) => e.kind === 'eat' && e.shiftedForClimb);
  assert.ok(shiftedEat, 'Expected solid fuel event to be shifted before climb');
  assert.ok(shiftedEat.originalMinuteOffset !== undefined);
  assert.ok(shiftedEat.minuteOffset < shiftedEat.originalMinuteOffset);
});

test('parseGpxClimbs extracts distance, gain and climbs from sample GPX XML', () => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1"><trk><trkseg>
    <trkpt lat="41.0000" lon="29.0000"><ele>100</ele></trkpt>
    <trkpt lat="41.0090" lon="29.0000"><ele>105</ele></trkpt>
    <trkpt lat="41.0180" lon="29.0000"><ele>180</ele></trkpt>
    <trkpt lat="41.0270" lon="29.0000"><ele>260</ele></trkpt>
    <trkpt lat="41.0360" lon="29.0000"><ele>262</ele></trkpt>
  </trkseg></trk></gpx>`;
  const res = parseGpxClimbs(gpx);
  assert.ok(res.totalDistanceKm > 3.5);
  assert.ok(res.totalElevationGainM > 150);
  assert.ok(res.climbs.length >= 1, 'Expected at least 1 detected climb');
});

test('export helpers produce valid Markdown summary and round-trip CSV', () => {
  const targets = calculateRideTargets(DEFAULT_RIDE_INPUT);
  const ride: RidePlan = {
    id: 'ride-test',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    completedAt: 1700010000000,
    status: 'completed',
    input: DEFAULT_RIDE_INPUT,
    targets,
    schedule: [],
    currentBottleRemainingMl: 400,
    activeEventIndex: 0,
    snoozedMinutesTotal: 0,
    missedCount: 1,
    calibrationApplied: 1.0,
    calibrationFeedback: 'just_right',
  };
  const logs: IntakeLog[] = [
    {
      id: 'log-1',
      rideId: 'ride-test',
      timestamp: 1700001200000,
      elapsedMinutes: 20,
      distanceKmEst: 8.6,
      type: 'liquid',
      label: '240 ml Ev Yapımı İzotonik',
      fluidMl: 240,
      choGrams: 13,
      sodiumMg: 166,
    },
    {
      id: 'log-2',
      rideId: 'ride-test',
      timestamp: 1700002400000,
      elapsedMinutes: 40,
      distanceKmEst: 17.3,
      type: 'solid',
      label: 'Muz',
      choGrams: 27,
      sodiumMg: 1,
    },
  ];

  const md = buildRideSummaryMarkdown(ride, logs);
  assert.ok(md.includes('Hedef vs. Gerçekleşen'));
  assert.ok(md.includes('240 ml'));

  const csv = buildIntakeLogsCsv(logs);
  const parsed = parseCsvLogs(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].fluidMl, 240);
  assert.equal(parsed[1].choGrams, 27);
});
