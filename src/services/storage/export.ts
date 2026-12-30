import type {
  AppExportBundle,
  IntakeLog,
  RidePlan,
} from '../../domain/types.ts';

export interface RideTotals {
  fluidMl: number;
  choGrams: number;
  sodiumMg: number;
  liquidCount: number;
  solidCount: number;
  refillCount: number;
  snoozeCount: number;
  missedCount: number;
  fluidPct: number;
  choPct: number;
  sodiumPct: number;
}

export function computeRideTotals(ride: RidePlan, logs: IntakeLog[]): RideTotals {
  const activeLogs = logs.filter((l) => !l.undone);
  let fluidMl = 0;
  let choGrams = 0;
  let sodiumMg = 0;
  let liquidCount = 0;
  let solidCount = 0;
  let refillCount = 0;
  let snoozeCount = 0;
  let missedCount = ride.missedCount ?? 0;

  for (const log of activeLogs) {
    if (log.type === 'liquid') {
      liquidCount++;
      fluidMl += log.fluidMl ?? 0;
      choGrams += log.choGrams ?? 0;
      sodiumMg += log.sodiumMg ?? 0;
    } else if (log.type === 'solid') {
      solidCount++;
      choGrams += log.choGrams ?? 0;
      sodiumMg += log.sodiumMg ?? 0;
    } else if (log.type === 'bottle_refill') {
      refillCount++;
    } else if (log.type === 'snooze') {
      snoozeCount++;
    } else if (log.type === 'missed') {
      missedCount++;
    }
  }

  const pct = (actual: number, target: number) =>
    target > 0 ? Math.round((actual / target) * 100) : 0;

  return {
    fluidMl: Math.round(fluidMl),
    choGrams: Math.round(choGrams),
    sodiumMg: Math.round(sodiumMg),
    liquidCount,
    solidCount,
    refillCount,
    snoozeCount,
    missedCount,
    fluidPct: pct(fluidMl, ride.targets.totalFluidMl),
    choPct: pct(choGrams, ride.targets.totalChoGrams),
    sodiumPct: pct(sodiumMg, ride.targets.totalSodiumMg),
  };
}

export function buildRideSummaryMarkdown(ride: RidePlan, logs: IntakeLog[]): string {
  const t = computeRideTotals(ride, logs);
  const dateStr = new Date(ride.completedAt ?? ride.updatedAt).toLocaleDateString('tr-TR');
  const feedbackLabel =
    ride.calibrationFeedback === 'low' || ride.calibrationFeedback === 'under'
      ? 'Az kaldı (sonraki benzer sürüşte +%8)'
      : ride.calibrationFeedback === 'high' || ride.calibrationFeedback === 'over'
        ? 'Fazla geldi (sonraki benzer sürüşte -%7)'
        : ride.calibrationFeedback === 'ok' || ride.calibrationFeedback === 'just_right'
          ? 'Tam yetti'
          : 'Belirtilmedi';

  const bottleGapLine =
    ride.targets.bottleGapMg > 0
      ? `- **Matara Sodyum Açığı (bottleGapMg):** ${ride.targets.bottleGapMg} mg / matara (ek elektrolit/tuz önerilir)`
      : `- **Matara Sodyum Açığı (bottleGapMg):** 0 mg (mevcut tarif yeterli)`;

  const gpsSec = ride.gpsActiveSeconds ?? 0;
  const fbSec = ride.fallbackSeconds ?? 0;
  const totalSec = gpsSec + fbSec;
  const gpsPct = totalSec > 0 ? Math.round((gpsSec / totalSec) * 100) : 0;
  const fbPct = totalSec > 0 ? 100 - gpsPct : 0;
  const actualDistText =
    ride.gpsDistanceKm !== undefined && ride.gpsDistanceKm > 0
      ? `${ride.gpsDistanceKm.toFixed(1)} km (GPS)`
      : `${ride.input.distanceKm} km (planlanan)`;
  const avgSpeedText =
    ride.avgSpeedActualKmh !== undefined && ride.avgSpeedActualKmh > 0
      ? `${ride.avgSpeedActualKmh.toFixed(1)} km/s`
      : `${ride.input.avgSpeedKmh} km/s (hedef)`;
  const telemetryLine = `- **İzleme / Telemetri:** ${ride.trackingMode ?? 'timer'} · ${actualDistText} · Ort. Hız: ${avgSpeedText}${totalSec > 0 ? ` · GPS %${gpsPct} / Fallback %${fbPct}` : ''}`;

  return [
    `# 🚴 Sürüş Beslenme Özeti — ${ride.input.title || 'Uzun Sürüş'}`,
    `- **Tarih:** ${dateStr}`,
    `- **Rota:** ${ride.input.distanceKm} km · +${ride.input.elevationGainM} m tırmanış · ${ride.input.temperatureC}°C`,
    telemetryLine,
    `- **Süre (tahmini):** ${ride.targets.durationMinutes} dk (${ride.input.avgSpeedKmh} km/s)`,
    `- **Saatlik Sodyum Hedefi:** ${ride.targets.sodiumMgPerHour} mg/saat`,
    bottleGapLine,
    '',
    '## Hedef vs. Gerçekleşen',
    '| Kalem | Gerçekleşen | Hedef | Uyum |',
    '| --- | ---: | ---: | ---: |',
    `| Sıvı | ${t.fluidMl} ml | ${ride.targets.totalFluidMl} ml | %${t.fluidPct} |`,
    `| Karbonhidrat | ${t.choGrams} g | ${ride.targets.totalChoGrams} g | %${t.choPct} |`,
    `| Sodyum | ${t.sodiumMg} mg | ${ride.targets.totalSodiumMg} mg | %${t.sodiumPct} |`,
    '',
    `- **Kayıtlar:** ${t.liquidCount} sıvı, ${t.solidCount} katı, ${t.refillCount} matara dolumu`,
    `- **Kaçırılan / Erteleme:** ${t.missedCount} kaçırılan, ${t.snoozeCount} erteleme`,
    `- **Kalibrasyon:** ${feedbackLabel}`,
  ].join('\n');
}

export function buildJsonExport(bundle: AppExportBundle): string {
  return JSON.stringify(bundle, null, 2);
}

export function buildIntakeLogsCsv(logs: IntakeLog[]): string {
  const header = [
    'id',
    'rideId',
    'timestamp',
    'elapsedMinutes',
    'distanceKmEst',
    'type',
    'label',
    'fluidMl',
    'choGrams',
    'sodiumMg',
    'undone',
    'trackingMode',
    'distanceKmAtIntake',
  ].join(',');

  const escapeCsv = (val: unknown) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = logs.map((l) =>
    [
      l.id,
      l.rideId,
      new Date(l.timestamp).toISOString(),
      l.elapsedMinutes,
      l.distanceKmEst,
      l.type,
      l.label,
      l.fluidMl ?? 0,
      l.choGrams ?? 0,
      l.sodiumMg ?? 0,
      l.undone ? 'true' : 'false',
      l.trackingMode ?? '',
      l.distanceKmAtIntake ?? '',
    ]
      .map(escapeCsv)
      .join(',')
  );

  // UTF-8 BOM for Excel Turkish character compatibility
  return `\uFEFF${header}\n${rows.join('\n')}`;
}

export function parseCsvLogs(csvText: string): IntakeLog[] {
  const clean = csvText.replace(/^\uFEFF/, '').trim();
  const lines = clean.split(/\r?\n/);
  if (lines.length < 2) return [];

  const logs: IntakeLog[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    if (cols.length < 11) continue;

    const ts = Date.parse(cols[2]);
    logs.push({
      id: cols[0],
      rideId: cols[1],
      timestamp: Number.isFinite(ts) ? ts : Date.now(),
      elapsedMinutes: Number(cols[3]) || 0,
      distanceKmEst: Number(cols[4]) || 0,
      type: (cols[5] as IntakeLog['type']) || 'liquid',
      label: cols[6] || 'Kayıt',
      fluidMl: Number(cols[7]) || 0,
      choGrams: Number(cols[8]) || 0,
      sodiumMg: Number(cols[9]) || 0,
      undone: cols[10] === 'true',
      trackingMode: (cols[11] as IntakeLog['trackingMode']) || undefined,
      distanceKmAtIntake: cols[12] ? Number(cols[12]) : undefined,
    });
  }
  return logs;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
