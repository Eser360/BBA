export type SweatLevel = 'low' | 'moderate' | 'high';
export type FuelCategory =
  | 'homemade_drink'
  | 'natural_food'
  | 'commercial_drink'
  | 'commercial_food'
  | 'liquid'
  | 'solid'
  | 'gel';
export type RidePlanStatus = 'draft' | 'active' | 'completed';
export type ScheduledEventKind = 'early_sip' | 'drink' | 'eat' | 'bottle_refill';
export type IntakeLogType = 'liquid' | 'solid' | 'bottle_refill' | 'snooze' | 'missed';
export type CalibrationFeedback = 'low' | 'ok' | 'high' | 'under' | 'just_right' | 'over';
export type CalibrationBucket = 'cool' | 'mild' | 'warm' | 'hot';

export type TrackingMode = 'hybrid' | 'gps' | 'timer';
export type GpsStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'fallback'
  | 'denied'
  | 'unsupported';

export interface GpsSample {
  lat: number;
  lon: number;
  accuracyM: number;
  speedKmh: number;
  timestampMs: number;
}

export interface RideTelemetryState {
  mode: TrackingMode;
  gpsStatus: GpsStatus;
  distanceKm: number;
  currentSpeedKmh: number;
  avgSpeedKmh: number;
  lastAccuracyM?: number;
  lastSampleAt?: number;
  fallbackReason?: string;
  gpsActiveSeconds: number;
  fallbackSeconds: number;
}

export interface SweatCalibrationInput {
  preWeightKg: number;
  postWeightKg: number;
  fluidConsumedMl: number;
  durationMinutes: number;
  urineOutputMl?: number;
  currentMultiplier?: number;
}

export interface SweatCalibrationResult {
  sweatRateMlPerHour: number;
  netSweatLossMl: number;
  bodyMassLossPct: number;
  dehydrationWarning: boolean;
  recommendedIntakeCapMlPerHour: number;
  suggestedMultiplier: number;
  warningMessage?: string;
}

export interface SodiumTargetInput {
  sweatRateMlPerHour: number;
  tempC: number;
  sweatLevel: SweatLevel;
  durationHours: number;
  bottleVolumeMl?: number;
  bottleSodiumMg?: number;
}

export interface SodiumTargetResult {
  sodiumMgPerHour: number;
  totalSodiumMg: number;
  concentrationMgPerLiter: number;
  bottleGapMg: number;
}

export interface FuelItem {
  id: string;
  name: string;
  category: FuelCategory;
  unitLabel: string;
  volumeMl?: number;
  servingGrams?: number;
  calories?: number;
  choGrams: number;
  sodiumMg: number;
  potassiumMg?: number;
  proteinGrams?: number;
  fatGrams?: number;
  caffeineMg?: number;
  recipeNote?: string;
  notes?: string;
  isDefault?: boolean;
}

export function isLiquidCategory(category: FuelCategory): boolean {
  return (
    category === 'liquid' ||
    category === 'homemade_drink' ||
    category === 'commercial_drink'
  );
}

export interface GpxPoint {
  distanceKm: number;
  elevationM: number;
}

export interface ClimbSegment {
  startKm: number;
  endKm: number;
  elevationGainM: number;
  avgGradePct: number;
  lengthKm: number;
}

export interface RidePlanInput {
  title?: string;
  distanceKm: number;
  elevationGainM: number;
  avgSpeedKmh: number;
  temperatureC: number;
  bottleCapacityMl: number;
  riderWeightKg: number;
  sweatLevel: SweatLevel;
  climbs?: ClimbSegment[];
  selectedLiquidId?: string;
  selectedSolidIds?: string[];
  ridePack?: Array<{ itemId: string; quantity: number }>;
}

export interface RideTargets {
  durationMinutes: number;
  durationHours: number;
  fluidMlPerHour: number;
  totalFluidMl: number;
  recommendedIntakeCapMlPerHour: number;
  choGramsPerHour: number;
  totalChoGrams: number;
  sodiumMgPerHour: number;
  totalSodiumMg: number;
  sodiumConcentrationMgPerLiter: number;
  bottleGapMg: number;
  bottleRefillCount: number;
  bottleRefillKms: number[];
  hydrationCoefficient: number;
  calibrationBucket: CalibrationBucket;
  climbingFactor: number;
  packingSummary: {
    startingBottlesMl: number;
    refillCount: number;
    estimatedSolidServings: number;
    recommendedDrinkServings: number;
    liquidChoGrams: number;
    solidChoGrams: number;
    bottleGapMg: number;
    electrolyteNote?: string;
  };
}

export interface ScheduledEvent {
  id: string;
  kind: ScheduledEventKind;
  minuteOffset: number;
  distanceKm: number;
  label: string;
  detail: string;
  fluidMl?: number;
  choGrams?: number;
  sodiumMg?: number;
  shiftedForClimb?: boolean;
  originalMinuteOffset?: number;
  suggestedItemId?: string;
}

export interface RidePlan {
  id: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  status: RidePlanStatus;
  input: RidePlanInput;
  targets: RideTargets;
  schedule: ScheduledEvent[];
  currentBottleRemainingMl: number;
  nextDueAt?: number;
  activeEventIndex: number;
  snoozedMinutesTotal: number;
  missedCount: number;
  calibrationApplied: number;
  calibrationFeedback?: CalibrationFeedback;
  trackingMode?: TrackingMode;
  gpsDistanceKm?: number;
  avgSpeedActualKmh?: number;
  gpsActiveSeconds?: number;
  fallbackSeconds?: number;
}

export interface IntakeLog {
  id: string;
  rideId: string;
  timestamp: number;
  elapsedMinutes: number;
  distanceKmEst: number;
  type: IntakeLogType;
  label: string;
  fuelItemId?: string;
  fluidMl?: number;
  choGrams?: number;
  sodiumMg?: number;
  scheduleEventId?: string;
  undone?: boolean;
  trackingMode?: TrackingMode;
  distanceKmAtIntake?: number;
}

export interface CalibrationHistoryEntry {
  rideId: string;
  temperatureC: number;
  bucket: CalibrationBucket;
  feedback: 'low' | 'ok' | 'high';
  oldCoeff: number;
  newCoeff: number;
  timestamp: number;
}

export interface CalibrationState {
  fluidMultiplier: number;
  sweatRateMlPerHour?: number;
  sodiumLevel?: SweatLevel;
  lastCalibratedAt?: number;
  lastFeedback?: 'low' | 'ok' | 'high';
  buckets: Record<CalibrationBucket, number>;
  history: CalibrationHistoryEntry[];
}

export interface AppExportBundle {
  version: 1;
  exportedAt: string;
  fuelItems: FuelItem[];
  ridePlans: RidePlan[];
  intakeLogs: IntakeLog[];
  calibration: CalibrationState;
}
