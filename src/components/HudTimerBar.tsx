import type { GpsStatus, ScheduledEvent, TrackingMode } from '../domain/types.ts';

interface Props {
  nextEvent: ScheduledEvent | undefined;
  remainingMs: number;
  remainingKm?: number;
  triggerReason?: 'time' | 'distance' | 'none';
  elapsedMinutes: number;
  distanceKm: number;
  currentSpeedKmh: number;
  totalDistanceKm: number;
  intervalMs: number;
  isEarlySip: boolean;
  trackingMode: TrackingMode;
  gpsStatus: GpsStatus;
  lastAccuracyM?: number;
  onToggleTrackingMode: () => void;
}

function formatCountdown(ms: number): string {
  const isOverdue = ms < 0;
  const absSec = Math.floor(Math.abs(ms) / 1000);
  const mins = Math.floor(absSec / 60);
  const secs = absSec % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return isOverdue ? `+${formatted}` : formatted;
}

function getGpsBadgeText(
  mode: TrackingMode,
  status: GpsStatus,
  accuracyM?: number
): string {
  if (mode === 'timer') return '⏱️ Zamanlayıcı Modu';
  switch (status) {
    case 'active':
      return `🛰️ GPS Aktif · ±${accuracyM ? Math.round(accuracyM) : '?'}m`;
    case 'requesting':
      return '🛰️ GPS Aranıyor…';
    case 'denied':
      return '🚫 İzin Yok (Zamanlayıcı)';
    case 'unsupported':
      return '⚠️ GPS Desteklenmiyor';
    case 'fallback':
      return '🔄 Fallback: Zamanlayıcı';
    default:
      return '🛰️ Hibrit GPS Hazır';
  }
}

export function HudTimerBar({
  nextEvent,
  remainingMs,
  remainingKm,
  triggerReason = 'none',
  elapsedMinutes,
  distanceKm,
  currentSpeedKmh,
  totalDistanceKm,
  intervalMs,
  isEarlySip,
  trackingMode,
  gpsStatus,
  lastAccuracyM,
  onToggleTrackingMode,
}: Props) {
  const isDue = triggerReason !== 'none' || remainingMs <= 0;
  const progressPct =
    intervalMs > 0
      ? Math.max(0, Math.min(100, ((intervalMs - Math.max(0, remainingMs)) / intervalMs) * 100))
      : 100;

  return (
    <section
      class={`hud-timer-bar ${isDue ? 'due' : ''} ${isEarlySip ? 'early-sip' : ''}`}
      aria-live="polite"
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <span class="badge" style={{ fontSize: '0.75rem' }}>
            {isDue
              ? triggerReason === 'distance'
                ? '📍 MESAFE GELDİ'
                : '⏰ ZAMANI GELDİ'
              : isEarlySip
                ? '💧 İLK 20. DK ERKEN YUDUM'
                : 'SIRADAKİ ALIM'}
          </span>
          {nextEvent?.shiftedForClimb && (
            <span class="badge badge-climb">⛰️ Tırmanış Öncesi</span>
          )}
        </div>
        <button
          type="button"
          class={`btn btn-sm ${trackingMode !== 'timer' && gpsStatus === 'active' ? 'btn-primary' : ''}`}
          style={{ minHeight: '30px', padding: '3px 10px', fontSize: '0.74rem' }}
          onClick={onToggleTrackingMode}
          title="Hibrit GPS ve Sadece Zamanlayıcı arasında geçiş yap"
        >
          {getGpsBadgeText(trackingMode, gpsStatus, lastAccuracyM)}
        </button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}>
        <div class="hud-countdown" style={{ color: isDue ? '#f59e0b' : isEarlySip ? '#38bdf8' : '#f8fafc' }}>
          {formatCountdown(remainingMs)}
        </div>
        <div style={{ textAlign: 'right', flex: 1, minWidth: '140px' }}>
          <div style={{ fontSize: '1.08rem', fontWeight: 800 }}>
            {nextEvent?.label ?? 'Sürüş Planı Tamamlandı'}
          </div>
          <div class="muted" style={{ fontSize: '0.84rem' }}>
            {nextEvent?.detail ?? 'Kayıt almaya devam edebilir veya sürüşü bitirebilirsiniz.'}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', gap: '8px', flexWrap: 'wrap' }}>
        <span>{elapsedMinutes} dk · {distanceKm.toFixed(1)}/{totalDistanceKm} km</span>
        <span>Hız: {currentSpeedKmh.toFixed(1)} km/s</span>
        {remainingKm !== undefined && (
          <span style={{ color: remainingKm <= 0 ? '#f59e0b' : '#94a3b8' }}>
            Alıma kalan: {remainingKm <= 0 ? '0.0' : remainingKm.toFixed(1)} km
          </span>
        )}
      </div>

      <div class="hud-progress-track" aria-hidden="true">
        <div
          class="hud-progress-fill"
          style={{
            width: `${progressPct}%`,
            background: isDue
              ? '#f59e0b'
              : 'linear-gradient(90deg, #38bdf8, #22c55e)',
          }}
        />
      </div>
    </section>
  );
}
