interface UndoBanner {
  logId: string;
  label: string;
  secondsLeft: number;
}

interface Props {
  liquidMlLabel: string;
  solidLabel: string;
  undoBanner: UndoBanner | null;
  onLogLiquid: () => void;
  onLogSolid: () => void;
  onSnooze: () => void;
  onBottleRefilled: () => void;
  onUndo: () => void;
}

export function QuickLogActions({
  liquidMlLabel,
  solidLabel,
  undoBanner,
  onLogLiquid,
  onLogSolid,
  onSnooze,
  onBottleRefilled,
  onUndo,
}: Props) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: 'auto' }}>
      {undoBanner && (
        <div class="undo-toast" role="alert">
          <span>✓ {undoBanner.label} kaydedildi ({undoBanner.secondsLeft} sn)</span>
          <button
            type="button"
            class="btn btn-sm btn-danger"
            onClick={onUndo}
          >
            Geri Al (Undo)
          </button>
        </div>
      )}

      <div class="hud-actions-grid">
        <button
          type="button"
          class="hud-big-btn liquid"
          onClick={onLogLiquid}
          aria-label="Sıvı tüketimini kaydet"
        >
          <span class="big-icon" aria-hidden="true">💧</span>
          <span class="big-label">Sıvı</span>
          <span class="big-meta">{liquidMlLabel}</span>
        </button>

        <button
          type="button"
          class="hud-big-btn solid"
          onClick={onLogSolid}
          aria-label="Katı yakıt tüketimini kaydet"
        >
          <span class="big-icon" aria-hidden="true">🍌</span>
          <span class="big-label">Katı</span>
          <span class="big-meta">{solidLabel}</span>
        </button>
      </div>

      <div class="hud-secondary-row">
        <button type="button" class="btn" onClick={onSnooze}>
          ⏱️ +15 dk Ertele
        </button>
        <button type="button" class="btn btn-liquid" onClick={onBottleRefilled}>
          🔄 Matara Dolduruldu
        </button>
      </div>
    </div>
  );
}
