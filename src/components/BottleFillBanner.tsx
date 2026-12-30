interface Props {
  remainingMl: number;
  capacityMl: number;
  nextRefillKm: number | undefined;
  estimatedKm: number;
  onRefill: () => void;
}

export function BottleFillBanner({
  remainingMl,
  capacityMl,
  nextRefillKm,
  estimatedKm,
  onRefill,
}: Props) {
  const ratio = capacityMl > 0 ? remainingMl / capacityMl : 0;
  const isLow = remainingMl <= Math.max(250, capacityMl * 0.22);
  const kmLeftToRefill =
    nextRefillKm !== undefined ? Math.max(0, Math.round(nextRefillKm - estimatedKm)) : undefined;

  return (
    <div class={`bottle-banner ${isLow ? 'warning' : ''}`} role="status">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
        <span style={{ fontSize: '0.96rem' }}>
          {isLow ? '⚠️ Matara Azaldı: ' : '🧴 Matara: '}
          <strong>{Math.max(0, Math.round(remainingMl))} ml</strong> / {capacityMl} ml (%{Math.round(ratio * 100)})
        </span>
        {nextRefillKm !== undefined && (
          <span style={{ fontSize: '0.8rem', opacity: 0.9 }}>
            Planlı dolum: <strong>{nextRefillKm}. km</strong>
            {kmLeftToRefill !== undefined ? ` (~${kmLeftToRefill} km kaldı)` : ''}
          </span>
        )}
      </div>
      <button type="button" class="btn btn-sm btn-liquid" onClick={onRefill}>
        Doldur
      </button>
    </div>
  );
}
