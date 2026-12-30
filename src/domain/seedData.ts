import type { CalibrationState, FuelItem, RidePlanInput } from './types.ts';
import { DEFAULT_FUEL_CATALOG } from '../data/fuelCatalog.ts';

export const DEFAULT_FUEL_ITEMS: FuelItem[] = DEFAULT_FUEL_CATALOG;

export const DEFAULT_RIDE_INPUT: RidePlanInput = {
  title: 'Uzun Yol Sürüşü',
  distanceKm: 80,
  elevationGainM: 850,
  avgSpeedKmh: 26,
  temperatureC: 24,
  bottleCapacityMl: 1300,
  riderWeightKg: 75,
  sweatLevel: 'moderate',
  selectedLiquidId: 'fuel-plain-water',
  selectedSolidIds: ['fuel-banana', 'fuel-dates', 'fuel-cevizli-sucuk'],
};

export const DEFAULT_CALIBRATION_STATE: CalibrationState = {
  fluidMultiplier: 1.0,
  buckets: {
    cool: 1.0,
    mild: 1.0,
    warm: 1.0,
    hot: 1.0,
  },
  history: [],
};
