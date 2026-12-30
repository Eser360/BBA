import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyCalibrationFeedback,
  calculateHourlySodiumTarget,
  calculateRideTargets,
  calibrateSweatRate,
} from '../nutritionEngine.ts';
import { DEFAULT_CALIBRATION_STATE, DEFAULT_RIDE_INPUT } from '../seedData.ts';

test('calculateHourlySodiumTarget handles normal and hot (>= 28 C) temperatures', () => {
  const normal = calculateHourlySodiumTarget({
    sweatRateMlPerHour: 750,
    tempC: 22,
    sweatLevel: 'moderate',
    durationHours: 3,
    bottleVolumeMl: 650,
    bottleSodiumMg: 400,
  });

  const hot = calculateHourlySodiumTarget({
    sweatRateMlPerHour: 750,
    tempC: 30,
    sweatLevel: 'moderate',
    durationHours: 3,
    bottleVolumeMl: 650,
    bottleSodiumMg: 400,
  });

  assert.equal(normal.concentrationMgPerLiter, 780);
  assert.ok(hot.concentrationMgPerLiter > normal.concentrationMgPerLiter);
  assert.ok(hot.sodiumMgPerHour >= normal.sodiumMgPerHour);
  assert.ok(hot.totalSodiumMg > normal.totalSodiumMg);
  assert.ok(hot.bottleGapMg > normal.bottleGapMg);
});

test('calculateHourlySodiumTarget returns zero bottleGapMg when bottle already meets target', () => {
  const res = calculateHourlySodiumTarget({
    sweatRateMlPerHour: 600,
    tempC: 20,
    sweatLevel: 'low',
    durationHours: 2,
    bottleVolumeMl: 650,
    bottleSodiumMg: 500,
  });
  assert.equal(res.bottleGapMg, 0);
});

test('calibrateSweatRate throws error when durationMinutes <= 0', () => {
  assert.throws(() =>
    calibrateSweatRate({
      preWeightKg: 75,
      postWeightKg: 74,
      fluidConsumedMl: 500,
      durationMinutes: 0,
    })
  );
  assert.throws(() =>
    calibrateSweatRate({
      preWeightKg: 75,
      postWeightKg: 74,
      fluidConsumedMl: 500,
      durationMinutes: -30,
    })
  );
});

test('calibrateSweatRate clamps negative sweat loss to 0', () => {
  const res = calibrateSweatRate({
    preWeightKg: 70,
    postWeightKg: 71.2,
    fluidConsumedMl: 200,
    durationMinutes: 60,
    urineOutputMl: 100,
  });
  assert.equal(res.netSweatLossMl, 0);
  assert.equal(res.sweatRateMlPerHour, 0);
  assert.ok(res.suggestedMultiplier >= 0.65 && res.suggestedMultiplier <= 1.5);
});

test('calibrateSweatRate flags dehydrationWarning when body mass loss >= 2%', () => {
  const res = calibrateSweatRate({
    preWeightKg: 75,
    postWeightKg: 73.4, // 1.6 kg loss -> 2.13%
    fluidConsumedMl: 500,
    durationMinutes: 90,
  });
  assert.equal(res.dehydrationWarning, true);
  assert.ok(res.bodyMassLossPct >= 2.0);
  assert.ok(res.warningMessage && res.warningMessage.length > 0);
  assert.ok(res.recommendedIntakeCapMlPerHour >= 450 && res.recommendedIntakeCapMlPerHour <= 1100);
});

test('calibrateSweatRate keeps suggestedMultiplier strictly inside [0.65, 1.5]', () => {
  const veryLow = calibrateSweatRate({
    preWeightKg: 75,
    postWeightKg: 75,
    fluidConsumedMl: 0,
    durationMinutes: 60,
    currentMultiplier: 0.65,
  });
  const veryHigh = calibrateSweatRate({
    preWeightKg: 80,
    postWeightKg: 76,
    fluidConsumedMl: 1500,
    durationMinutes: 60,
    currentMultiplier: 1.5,
  });
  assert.equal(veryLow.suggestedMultiplier, 0.65);
  assert.equal(veryHigh.suggestedMultiplier, 1.5);
});

test('calculateRideTargets respects CalibrationState.fluidMultiplier and intake cap', () => {
  const cal = {
    ...DEFAULT_CALIBRATION_STATE,
    fluidMultiplier: 1.25,
    sweatRateMlPerHour: 600, // cap ~ 500 ml/sa
    sodiumLevel: 'high' as const,
  };
  const targets = calculateRideTargets(DEFAULT_RIDE_INPUT, cal);
  assert.ok(targets.fluidMlPerHour <= targets.recommendedIntakeCapMlPerHour);
  assert.equal(targets.recommendedIntakeCapMlPerHour, 500);
  assert.ok(targets.bottleGapMg >= 0);

  const updated = applyCalibrationFeedback(cal, 'ride-x', 24, 'low', 12345);
  assert.equal(updated.lastFeedback, 'low');
  assert.equal(updated.lastCalibratedAt, 12345);
  assert.equal(updated.fluidMultiplier, 1.33);
});
