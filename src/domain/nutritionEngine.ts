import type {
  CalibrationBucket,
  CalibrationFeedback,
  CalibrationState,
  ClimbSegment,
  FuelItem,
  GpxPoint,
  RidePlanInput,
  RideTargets,
  SodiumTargetInput,
  SodiumTargetResult,
  SweatCalibrationInput,
  SweatCalibrationResult,
  SweatLevel,
} from './types.ts';
import { DEFAULT_CALIBRATION_STATE } from './seedData.ts';

const SWEAT_BASE_ML_PER_HOUR: Record<SweatLevel, number> = {
  low: 500,
  moderate: 700,
  high: 920,
};

const SWEAT_SODIUM_MG_PER_LITER: Record<SweatLevel, number> = {
  low: 500,
  moderate: 780,
  high: 1100,
};

const BASELINE_SWEAT_RATE_ML_H = 700;
const MIN_MULTIPLIER = 0.65;
const MAX_MULTIPLIER = 1.5;
const DEFAULT_GI_INTAKE_CAP_ML_H = 1050;

export function getTemperatureBucket(temperatureC: number): CalibrationBucket {
  if (temperatureC < 14) return 'cool';
  if (temperatureC < 22) return 'mild';
  if (temperatureC < 29) return 'warm';
  return 'hot';
}

export function normalizeFeedback(
  feedback: CalibrationFeedback
): 'low' | 'ok' | 'high' {
  if (feedback === 'low' || feedback === 'under') return 'low';
  if (feedback === 'high' || feedback === 'over') return 'high';
  return 'ok';
}

/**
 * Tartı testi verisinden ter hızı (ml/saat), vücut kütlesi kaybı (%),
 * mide toleransı üst içim tavanı ve yumuşak harmanlanmış çarpan üretir.
 */
export function calibrateSweatRate(
  input: SweatCalibrationInput
): SweatCalibrationResult {
  if (!Number.isFinite(input.durationMinutes) || input.durationMinutes <= 0) {
    throw new Error('Test süresi (durationMinutes) 0’dan büyük olmalıdır.');
  }
  if (!Number.isFinite(input.preWeightKg) || input.preWeightKg <= 0) {
    throw new Error('Sürüş öncesi ağırlık (preWeightKg) 0’dan büyük olmalıdır.');
  }

  const urineMl = Math.max(0, input.urineOutputMl ?? 0);
  const consumedMl = Math.max(0, input.fluidConsumedMl);
  const weightDiffKg = input.preWeightKg - input.postWeightKg;
  const bodyMassLossPct = round2((weightDiffKg / input.preWeightKg) * 100);

  // Negatif ter kaybı fiziksel olarak anlamsızdır -> 0'a kırpılır
  const rawSweatLossMl = weightDiffKg * 1000 + consumedMl - urineMl;
  const netSweatLossMl = Math.round(Math.max(0, rawSweatLossMl));

  const durationHours = input.durationMinutes / 60;
  const sweatRateMlPerHour = Math.round(netSweatLossMl / durationHours);

  // Mide toleransı üst içim tavanı: ter hızının %85'i, 450–1100 ml/sa aralığı
  const recommendedIntakeCapMlPerHour = roundTo(
    clamp(sweatRateMlPerHour * 0.85, 450, 1100),
    25
  );

  // Yumuşak harmanlanmış çarpan ([0.65, 1.5])
  const currentMult = clamp(
    input.currentMultiplier ?? 1.0,
    MIN_MULTIPLIER,
    MAX_MULTIPLIER
  );
  const rawRatio = sweatRateMlPerHour / BASELINE_SWEAT_RATE_ML_H;
  const blended = currentMult * 0.4 + rawRatio * 0.6;
  const suggestedMultiplier = round2(
    clamp(blended, MIN_MULTIPLIER, MAX_MULTIPLIER)
  );

  const dehydrationWarning = bodyMassLossPct >= 2.0;
  const warningMessage = dehydrationWarning
    ? `Vücut kütlesi kaybı %${bodyMassLossPct.toFixed(1)} (≥ %2). Performans düşüşünü önlemek için saatlik sıvı alımını artırın.`
    : undefined;

  return {
    sweatRateMlPerHour,
    netSweatLossMl,
    bodyMassLossPct,
    dehydrationWarning,
    recommendedIntakeCapMlPerHour,
    suggestedMultiplier,
    warningMessage,
  };
}

/**
 * Ter hızı, ortam sıcaklığı, terleme seviyesi ve opsiyonel matara bilgisine göre
 * saatlik ve toplam sodyum hedefi ile matara başı sodyum açığını (bottleGapMg) hesaplar.
 */
export function calculateHourlySodiumTarget(
  input: SodiumTargetInput
): SodiumTargetResult {
  const safeSweatRate = Math.max(0, input.sweatRateMlPerHour);
  const safeDurationHours = Math.max(0.1, input.durationHours);
  const level: SweatLevel = SWEAT_SODIUM_MG_PER_LITER[input.sweatLevel]
    ? input.sweatLevel
    : 'moderate';

  const baseConcentration = SWEAT_SODIUM_MG_PER_LITER[level];
  const tempMultiplier =
    input.tempC >= 28 ? 1.15 : input.tempC <= 12 ? 0.9 : 1.0;

  const concentrationMgPerLiter = Math.round(
    baseConcentration * tempMultiplier
  );

  const sodiumMgPerHour = roundTo(
    clamp((safeSweatRate / 1000) * concentrationMgPerLiter, 250, 1400),
    25
  );
  const totalSodiumMg = roundTo(sodiumMgPerHour * safeDurationHours, 50);

  let bottleGapMg = 0;
  if (
    input.bottleVolumeMl !== undefined &&
    input.bottleVolumeMl > 0 &&
    input.bottleSodiumMg !== undefined
  ) {
    const targetPerBottle =
      (input.bottleVolumeMl / 1000) * concentrationMgPerLiter;
    bottleGapMg = Math.max(0, Math.round(targetPerBottle - input.bottleSodiumMg));
  }

  return {
    sodiumMgPerHour,
    totalSodiumMg,
    concentrationMgPerLiter,
    bottleGapMg,
  };
}

export function getCalibrationCoefficient(
  calibration: CalibrationState | undefined,
  temperatureC: number
): number {
  const bucket = getTemperatureBucket(temperatureC);
  const bucketCoeff = calibration?.buckets?.[bucket];
  const fluidMult = calibration?.fluidMultiplier;

  const resolved =
    bucketCoeff !== undefined && bucketCoeff !== 1.0
      ? bucketCoeff
      : (fluidMult ?? bucketCoeff ?? 1.0);

  return clamp(resolved, MIN_MULTIPLIER, MAX_MULTIPLIER);
}

/**
 * Tek soruluk sürüş sonu kalibrasyonu:
 * "Az kaldı" ('low') -> +%8, "Tam yetti" ('ok') -> 0%, "Fazla geldi" ('high') -> -%7
 */
export function applyCalibrationFeedback(
  current: CalibrationState | undefined,
  rideId: string,
  temperatureC: number,
  feedback: CalibrationFeedback,
  timestamp = Date.now()
): CalibrationState {
  const norm = normalizeFeedback(feedback);
  const base: CalibrationState = current
    ? {
        ...current,
        fluidMultiplier: current.fluidMultiplier ?? 1.0,
        buckets: { ...current.buckets },
        history: [...current.history],
      }
    : {
        fluidMultiplier: DEFAULT_CALIBRATION_STATE.fluidMultiplier,
        buckets: { ...DEFAULT_CALIBRATION_STATE.buckets },
        history: [],
      };

  const bucket = getTemperatureBucket(temperatureC);
  const oldCoeff = clamp(
    base.buckets[bucket] ?? base.fluidMultiplier ?? 1.0,
    MIN_MULTIPLIER,
    MAX_MULTIPLIER
  );
  const delta = norm === 'low' ? 0.08 : norm === 'high' ? -0.07 : 0;
  const newCoeff = round2(clamp(oldCoeff + delta, MIN_MULTIPLIER, MAX_MULTIPLIER));

  const oldGlobal = clamp(base.fluidMultiplier ?? 1.0, MIN_MULTIPLIER, MAX_MULTIPLIER);
  const newGlobal = round2(clamp(oldGlobal + delta, MIN_MULTIPLIER, MAX_MULTIPLIER));

  base.buckets[bucket] = newCoeff;
  base.fluidMultiplier = newGlobal;
  base.lastFeedback = norm;
  base.lastCalibratedAt = timestamp;
  base.history.push({
    rideId,
    temperatureC,
    bucket,
    feedback: norm,
    oldCoeff,
    newCoeff,
    timestamp,
  });

  if (base.history.length > 40) {
    base.history = base.history.slice(-40);
  }
  return base;
}

export function calculateRideDurationHours(
  distanceKm: number,
  elevationGainM: number,
  avgSpeedKmh: number
): number {
  const safeDist = Math.max(5, distanceKm);
  const safeSpeed = Math.max(8, avgSpeedKmh);
  const climbPenaltyHours = Math.max(0, elevationGainM) / 5000;
  return safeDist / safeSpeed + climbPenaltyHours;
}

export function calculateRideTargets(
  input: RidePlanInput,
  calibration?: CalibrationState,
  selectedLiquid?: FuelItem
): RideTargets {
  const distanceKm = Math.max(5, input.distanceKm);
  const elevationGainM = Math.max(0, input.elevationGainM);
  const avgSpeedKmh = Math.max(8, input.avgSpeedKmh);
  const bottleCapacityMl = Math.max(300, input.bottleCapacityMl);
  const riderWeightKg = Math.max(40, Math.min(140, input.riderWeightKg));

  const durationHours = calculateRideDurationHours(
    distanceKm,
    elevationGainM,
    avgSpeedKmh
  );
  const durationMinutes = Math.round(durationHours * 60);

  // Sıcaklık çarpanı
  let tempFactor = 1.0;
  if (input.temperatureC >= 32) tempFactor = 1.32;
  else if (input.temperatureC >= 27) tempFactor = 1.18;
  else if (input.temperatureC >= 22) tempFactor = 1.06;
  else if (input.temperatureC <= 12) tempFactor = 0.85;
  else if (input.temperatureC <= 16) tempFactor = 0.92;

  const weightFactor = clamp(riderWeightKg / 75, 0.85, 1.25);

  const climbMetersPer100Km = (elevationGainM / distanceKm) * 100;
  const climbingFactor =
    climbMetersPer100Km >= 1500
      ? 1.15
      : climbMetersPer100Km >= 900
        ? 1.08
        : 1.0;

  const calibrationBucket = getTemperatureBucket(input.temperatureC);
  const hydrationCoefficient = getCalibrationCoefficient(
    calibration,
    input.temperatureC
  );

  // Kalibre edilmiş ter hızı varsa üst içim tavanını ondan türet
  const calibratedSweatRate = calibration?.sweatRateMlPerHour;
  const recommendedIntakeCapMlPerHour =
    calibratedSweatRate && calibratedSweatRate > 0
      ? roundTo(clamp(calibratedSweatRate * 0.85, 450, 1100), 25)
      : DEFAULT_GI_INTAKE_CAP_ML_H;

  const baseFluid = SWEAT_BASE_ML_PER_HOUR[input.sweatLevel] ?? 700;
  const rawFluidPerHour =
    baseFluid *
    tempFactor *
    (0.65 + 0.35 * weightFactor) *
    climbingFactor *
    hydrationCoefficient;

  const fluidMlPerHour = roundTo(
    clamp(rawFluidPerHour, 400, recommendedIntakeCapMlPerHour),
    25
  );
  const totalFluidMl = roundTo(fluidMlPerHour * durationHours, 50);

  // Sodyum hedefi (calculateHourlySodiumTarget üzerinden)
  const effectiveSweatRate =
    calibratedSweatRate && calibratedSweatRate > 0
      ? Math.max(fluidMlPerHour, calibratedSweatRate)
      : fluidMlPerHour;

  const liquidVol = selectedLiquid?.volumeMl ?? 650;
  const liquidSodium = selectedLiquid?.sodiumMg ?? 450;

  const sodiumResult = calculateHourlySodiumTarget({
    sweatRateMlPerHour: effectiveSweatRate,
    tempC: input.temperatureC,
    sweatLevel: calibration?.sodiumLevel ?? input.sweatLevel,
    durationHours,
    bottleVolumeMl: liquidVol,
    bottleSodiumMg: liquidSodium,
  });

  // Karbonhidrat hedefi (45-75 g/sa)
  let baseChoPerHour = 45;
  if (durationHours >= 3.5) baseChoPerHour = 65;
  else if (durationHours >= 2.2) baseChoPerHour = 58;
  else if (durationHours >= 1.5) baseChoPerHour = 50;

  const choGramsPerHour = roundTo(
    clamp(baseChoPerHour * climbingFactor, 40, 80),
    5
  );
  const totalChoGrams = roundTo(choGramsPerHour * durationHours, 5);

  // Matara dolum noktaları
  const refillCount = Math.max(0, Math.ceil(totalFluidMl / bottleCapacityMl) - 1);
  const bottleRefillKms: number[] = [];
  if (refillCount > 0) {
    const kmPerFullLoad = (bottleCapacityMl / totalFluidMl) * distanceKm;
    for (let i = 1; i <= refillCount; i++) {
      const refillKm = Math.round(kmPerFullLoad * i * 0.92);
      if (refillKm > 5 && refillKm < distanceKm - 3) {
        bottleRefillKms.push(refillKm);
      }
    }
  }

  // Paketleme özeti
  const liquidChoPerServing = selectedLiquid?.choGrams ?? 36;
  const totalLiquidServings = Math.max(1, Math.round(totalFluidMl / liquidVol));
  const liquidChoGrams = Math.min(
    Math.round(totalChoGrams * 0.55),
    Math.round(totalLiquidServings * liquidChoPerServing * 0.75)
  );
  const solidChoGrams = Math.max(0, totalChoGrams - liquidChoGrams);
  const estimatedSolidServings = Math.max(0, Math.ceil(solidChoGrams / 26));

  const electrolyteNote =
    sodiumResult.bottleGapMg > 0
      ? `Matara başı ~${sodiumResult.bottleGapMg} mg sodyum açığı var (~${(sodiumResult.bottleGapMg / 388).toFixed(2)} g ek sofra tuzu veya 1 elektrolit tablet önerilir).`
      : undefined;

  return {
    durationMinutes,
    durationHours: round2(durationHours),
    fluidMlPerHour,
    totalFluidMl,
    recommendedIntakeCapMlPerHour,
    choGramsPerHour,
    totalChoGrams,
    sodiumMgPerHour: sodiumResult.sodiumMgPerHour,
    totalSodiumMg: sodiumResult.totalSodiumMg,
    sodiumConcentrationMgPerLiter: sodiumResult.concentrationMgPerLiter,
    bottleGapMg: sodiumResult.bottleGapMg,
    bottleRefillCount: bottleRefillKms.length,
    bottleRefillKms,
    hydrationCoefficient,
    calibrationBucket,
    climbingFactor,
    packingSummary: {
      startingBottlesMl: Math.min(bottleCapacityMl, totalFluidMl),
      refillCount: bottleRefillKms.length,
      estimatedSolidServings,
      recommendedDrinkServings: totalLiquidServings,
      liquidChoGrams,
      solidChoGrams,
      bottleGapMg: sodiumResult.bottleGapMg,
      electrolyteNote,
    },
  };
}

export function parseGpxClimbs(gpxText: string): {
  totalDistanceKm: number;
  totalElevationGainM: number;
  climbs: ClimbSegment[];
} {
  const trkptRegex =
    /<trkpt[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"[^>]*>([\s\S]*?)<\/trkpt>/gi;
  const rawPoints: Array<{ lat: number; lon: number; ele: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = trkptRegex.exec(gpxText)) !== null) {
    const lat = Number.parseFloat(match[1]);
    const lon = Number.parseFloat(match[2]);
    const eleMatch = /<ele>([^<]+)<\/ele>/i.exec(match[3]);
    const ele = eleMatch ? Number.parseFloat(eleMatch[1]) : 0;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      rawPoints.push({ lat, lon, ele: Number.isFinite(ele) ? ele : 0 });
    }
  }

  if (rawPoints.length < 2) {
    return { totalDistanceKm: 0, totalElevationGainM: 0, climbs: [] };
  }

  const profile: GpxPoint[] = [{ distanceKm: 0, elevationM: rawPoints[0].ele }];
  let totalDistKm = 0;
  let totalGainM = 0;

  for (let i = 1; i < rawPoints.length; i++) {
    const prev = rawPoints[i - 1];
    const curr = rawPoints[i];
    const dKm = haversineKm(prev.lat, prev.lon, curr.lat, curr.lon);
    totalDistKm += dKm;
    const dEle = curr.ele - prev.ele;
    if (dEle > 0.5) totalGainM += dEle;
    profile.push({ distanceKm: totalDistKm, elevationM: curr.ele });
  }

  const climbs = detectClimbSegments(profile);
  return {
    totalDistanceKm: round2(totalDistKm),
    totalElevationGainM: Math.round(totalGainM),
    climbs,
  };
}

export function detectClimbSegments(points: GpxPoint[]): ClimbSegment[] {
  if (points.length < 2) return [];
  const climbs: ClimbSegment[] = [];
  const windowKm = 0.5;
  let inClimb = false;
  let climbStartIdx = 0;
  let climbGain = 0;

  for (let i = 1; i < points.length; i++) {
    let backIdx = i - 1;
    while (backIdx > 0 && points[i].distanceKm - points[backIdx].distanceKm < windowKm) {
      backIdx--;
    }
    const distDiffM = (points[i].distanceKm - points[backIdx].distanceKm) * 1000;
    const eleDiffM = points[i].elevationM - points[backIdx].elevationM;
    const gradePct = distDiffM > 20 ? (eleDiffM / distDiffM) * 100 : 0;

    if (!inClimb && gradePct >= 4.0) {
      inClimb = true;
      climbStartIdx = backIdx;
      climbGain = Math.max(0, points[i].elevationM - points[backIdx].elevationM);
    } else if (inClimb) {
      const stepGain = points[i].elevationM - points[i - 1].elevationM;
      if (stepGain > 0) climbGain += stepGain;

      if (gradePct < 2.0 || i === points.length - 1) {
        const startKm = points[climbStartIdx].distanceKm;
        const endKm = points[i].distanceKm;
        const lengthKm = endKm - startKm;
        const avgGradePct =
          lengthKm > 0.05 ? (climbGain / (lengthKm * 1000)) * 100 : 0;

        if (lengthKm >= 0.6 && climbGain >= 60 && avgGradePct >= 3.5) {
          climbs.push({
            startKm: round2(startKm),
            endKm: round2(endKm),
            elevationGainM: Math.round(climbGain),
            avgGradePct: round2(avgGradePct),
            lengthKm: round2(lengthKm),
          });
        }
        inClimb = false;
        climbGain = 0;
      }
    }
  }

  return climbs;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function roundTo(val: number, step: number): number {
  return Math.round(val / step) * step;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}
