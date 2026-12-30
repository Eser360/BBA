import {
  isLiquidCategory,
  type ClimbSegment,
  type FuelItem,
  type RidePlanInput,
  type RideTargets,
  type ScheduledEvent,
} from './types.ts';

const EARLY_SIP_MINUTE = 20;
const EAT_INTERVAL_MIN = 40;

/**
 * Sürüş planına göre tüketim zaman çizelgesi oluşturur:
 * - İlk uyarı daima 20. dakikada "erken yudum" (early_sip) olur.
 * - Sonraki sıvı aralıkları `recommendedIntakeCapMlPerHour` ve matara kapasitesine göre segmentlenir.
 * - GPX tırmanış segmenti varsa, tırmanış içine denk gelen katı gıda alımı
 *   tırmanıştan ~6 dk önceki düzlüğe kaydırılır (shiftedForClimb = true).
 */
export function buildSchedule(
  input: RidePlanInput,
  targets: RideTargets,
  fuelItems: FuelItem[]
): ScheduledEvent[] {
  const events: ScheduledEvent[] = [];
  const totalMinutes = targets.durationMinutes;
  const avgSpeedKmh = Math.max(8, input.avgSpeedKmh);
  const climbs: ClimbSegment[] = input.climbs ?? [];

  const liquidItem =
    fuelItems.find((f) => f.id === input.selectedLiquidId && isLiquidCategory(f.category)) ??
    fuelItems.find((f) => isLiquidCategory(f.category));

  const solidPool = (input.selectedSolidIds ?? [])
    .map((id) => fuelItems.find((f) => f.id === id))
    .filter((f): f is FuelItem => Boolean(f));

  const fallbackSolids = fuelItems.filter((f) => !isLiquidCategory(f.category));
  const activeSolids = solidPool.length > 0 ? solidPool : fallbackSolids;

  const minuteToKm = (min: number) =>
    Math.min(input.distanceKm, Math.round((min / 60) * avgSpeedKmh * 10) / 10);

  const kmToMinute = (km: number) =>
    Math.max(1, Math.round((km / avgSpeedKmh) * 60));

  // Mide toleransı tavanına göre saatlik güvenli hız ve aralık seçimi
  const effectiveMlPerHour = Math.min(
    targets.fluidMlPerHour,
    targets.recommendedIntakeCapMlPerHour || targets.fluidMlPerHour
  );
  // Yüksek hızlarda (≥ 750 ml/sa) daha sık (15 dk) segment, normalde 20 dk segment
  const drinkIntervalMin = effectiveMlPerHour >= 750 ? 15 : 20;
  const sipsPerHour = 60 / drinkIntervalMin;
  const fluidPerSip = Math.max(
    120,
    Math.min(
      Math.round(effectiveMlPerHour / sipsPerHour / 10) * 10,
      Math.round(input.bottleCapacityMl * 0.35)
    )
  );
  const sodiumPerSip = Math.round(targets.sodiumMgPerHour / sipsPerHour);

  // İlk uyarı daima 20. dk erken yudum
  const drinkMinutes: number[] = [];
  if (totalMinutes > 10) {
    drinkMinutes.push(EARLY_SIP_MINUTE);
    for (
      let m = EARLY_SIP_MINUTE + drinkIntervalMin;
      m < totalMinutes - 5;
      m += drinkIntervalMin
    ) {
      drinkMinutes.push(m);
    }
  }

  const liquidChoPerSip =
    drinkMinutes.length > 0
      ? Math.round((targets.packingSummary.liquidChoGrams || 0) / drinkMinutes.length)
      : 0;

  drinkMinutes.forEach((m, idx) => {
    const isFirst = idx === 0;
    events.push({
      id: `evt-drink-${m}`,
      kind: isFirst ? 'early_sip' : 'drink',
      minuteOffset: m,
      distanceKm: minuteToKm(m),
      label: isFirst ? 'Erken Yudum' : 'Sıvı Al',
      detail: isFirst
        ? `İlk erken yudum: ${fluidPerSip} ml izotonik (~${sodiumPerSip} mg sodyum)`
        : `${fluidPerSip} ml sıvı iç (~${sodiumPerSip} mg sodyum)`,
      fluidMl: fluidPerSip,
      choGrams: liquidChoPerSip,
      sodiumMg: sodiumPerSip,
      suggestedItemId: liquidItem?.id,
    });
  });

  // Katı gıda planı: 40. dakikadan başlayarak her 40 dk'da bir
  let solidIdx = 0;
  for (let m = EAT_INTERVAL_MIN; m < totalMinutes - 10; m += EAT_INTERVAL_MIN) {
    const estKm = minuteToKm(m);
    const chosen =
      activeSolids.length > 0 ? activeSolids[solidIdx % activeSolids.length] : undefined;
    solidIdx++;

    let finalMinute = m;
    let shiftedForClimb = false;
    let originalMinuteOffset: number | undefined;

    const climb = climbs.find((c) => estKm >= c.startKm && estKm <= c.endKm);
    if (climb) {
      const climbStartMin = kmToMinute(climb.startKm);
      const shiftedMin = Math.max(25, climbStartMin - 6);
      if (shiftedMin < m && shiftedMin >= 20) {
        originalMinuteOffset = m;
        finalMinute = shiftedMin;
        shiftedForClimb = true;
      }
    }

    const finalKm = minuteToKm(finalMinute);
    const cho = chosen?.choGrams ?? Math.round(targets.choGramsPerHour * 0.45);
    const sod = chosen?.sodiumMg ?? 10;
    const itemName = chosen ? `${chosen.name} (${chosen.unitLabel})` : 'Katı Gıda';

    events.push({
      id: `evt-eat-${m}`,
      kind: 'eat',
      minuteOffset: finalMinute,
      distanceKm: finalKm,
      label: shiftedForClimb ? 'Tırmanış Öncesi Yakıt' : 'Katı Yakıt Al',
      detail: shiftedForClimb
        ? `${itemName} — %${climb?.avgGradePct} tırmanış öncesi düzlüğe kaydırıldı (${cho} g CHO)`
        : `${itemName} (~${cho} g CHO)`,
      choGrams: cho,
      sodiumMg: sod,
      shiftedForClimb,
      originalMinuteOffset,
      suggestedItemId: chosen?.id,
    });
  }

  // Matara dolum uyarıları
  for (const refillKm of targets.bottleRefillKms) {
    const minOffset = kmToMinute(refillKm);
    events.push({
      id: `evt-refill-${refillKm}`,
      kind: 'bottle_refill',
      minuteOffset: minOffset,
      distanceKm: refillKm,
      label: 'Matara Doldur',
      detail: `${refillKm}. km civarında mataraları doldur (${input.bottleCapacityMl} ml kapasite)`,
      fluidMl: input.bottleCapacityMl,
    });
  }

  return events.sort((a, b) => {
    if (a.minuteOffset !== b.minuteOffset) return a.minuteOffset - b.minuteOffset;
    const priority: Record<ScheduledEvent['kind'], number> = {
      bottle_refill: 0,
      early_sip: 1,
      eat: 2,
      drink: 3,
    };
    return priority[a.kind] - priority[b.kind];
  });
}

export function findNextDueEvent(
  schedule: ScheduledEvent[],
  elapsedMinutes: number,
  completedEventIds: Set<string>
): ScheduledEvent | undefined {
  return schedule.find(
    (evt) =>
      evt.kind !== 'bottle_refill' &&
      !completedEventIds.has(evt.id) &&
      evt.minuteOffset >= elapsedMinutes - 30
  );
}

export interface HybridTriggerResult {
  isDue: boolean;
  reason: 'time' | 'distance' | 'none';
  remainingMs: number;
  remainingKm?: number;
}

/**
 * Hibrit modda zaman bazlı (`nextDueAt`) ve mesafe bazlı (`nextEvent.distanceKm`)
 * koşullardan hangisi önce gelirse onu tetikler.
 */
export function evaluateHybridTrigger(params: {
  nextEvent?: ScheduledEvent;
  nextDueAt: number;
  now: number;
  distanceKm: number;
  useDistanceTrigger: boolean;
}): HybridTriggerResult {
  const remainingMs = params.nextDueAt - params.now;
  const remainingKm =
    params.nextEvent !== undefined
      ? Math.round((params.nextEvent.distanceKm - params.distanceKm) * 10) / 10
      : undefined;

  if (remainingMs <= 0) {
    return { isDue: true, reason: 'time', remainingMs, remainingKm };
  }

  if (
    params.useDistanceTrigger &&
    remainingKm !== undefined &&
    remainingKm <= 0
  ) {
    return { isDue: true, reason: 'distance', remainingMs, remainingKm };
  }

  return { isDue: false, reason: 'none', remainingMs, remainingKm };
}
