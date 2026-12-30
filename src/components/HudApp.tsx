import { useEffect, useRef, useState } from 'preact/hooks';
import { withBase } from '../utils/paths.ts';
import {
  isLiquidCategory,
  type FuelItem,
  type GpsStatus,
  type IntakeLog,
  type RidePlan,
  type TrackingMode,
} from '../domain/types.ts';
import {
  evaluateHybridTrigger,
  findNextDueEvent,
} from '../domain/scheduleBuilder.ts';
import {
  getActiveRidePlan,
  getAllFuelItems,
  getAllRidePlans,
  getLogsForRide,
  markIntakeLogUndone,
  saveIntakeLog,
  saveRidePlan,
} from '../services/storage/db.ts';
import { computeRideTotals } from '../services/storage/export.ts';
import {
  playCue,
  speakAnnouncement,
  unlockAudio,
} from '../services/notifications/audioCue.ts';
import {
  isWakeLockSupported,
  releaseScreenWakeLock,
  requestScreenWakeLock,
} from '../services/notifications/wakeLock.ts';
import {
  createGpsTracker,
  type GpsTracker,
} from '../services/gps/gpsTracker.ts';
import { getRidePackEntries } from '../services/storage/ridePack.ts';
import { BottleFillBanner } from './BottleFillBanner.tsx';
import { HudTimerBar } from './HudTimerBar.tsx';
import { QuickLogActions } from './QuickLogActions.tsx';

interface UndoState {
  logId: string;
  label: string;
  expiresAt: number;
  prevBottleMl?: number;
  prevEventId?: string;
}

export function HudApp() {
  const [ride, setRide] = useState<RidePlan | null>(null);
  const [fuelItems, setFuelItems] = useState<FuelItem[]>([]);
  const [logs, setLogs] = useState<IntakeLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [wakeLockOn, setWakeLockOn] = useState(true);
  const [voiceOn, setVoiceOn] = useState(true);
  const [audioOnlyDim, setAudioOnlyDim] = useState(false);
  const [audioReady, setAudioReady] = useState(false);
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [chosenLiquidId, setChosenLiquidId] = useState<string | null>(null);
  const [chosenSolidId, setChosenSolidId] = useState<string | null>(null);

  // Hybrid GPS state
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('hybrid');
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('idle');
  const [gpsDistanceKm, setGpsDistanceKm] = useState(0);
  const [currentSpeedKmh, setCurrentSpeedKmh] = useState(0);
  const [lastAccuracyM, setLastAccuracyM] = useState<number | undefined>();
  const [gpsActiveSeconds, setGpsActiveSeconds] = useState(0);
  const [fallbackSeconds, setFallbackSeconds] = useState(0);

  const lastAlertedEventRef = useRef<string | null>(null);
  const trackerRef = useRef<GpsTracker | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const items = await getAllFuelItems();
      let active = await getActiveRidePlan();
      if (!active) {
        const all = await getAllRidePlans();
        active = all.find((p) => p.status === 'draft') ?? null;
      }
      if (!mounted) return;
      setFuelItems(items);
      if (active) {
        if (active.status === 'draft') {
          const startedAt = Date.now();
          active = {
            ...active,
            status: 'active',
            startedAt,
            nextDueAt: startedAt + 20 * 60 * 1000,
            updatedAt: startedAt,
            trackingMode: active.trackingMode ?? 'hybrid',
          };
          await saveRidePlan(active);
        }
        setRide(active);
        setTrackingMode(active.trackingMode ?? 'hybrid');
        setGpsDistanceKm(active.gpsDistanceKm ?? 0);
        setGpsActiveSeconds(active.gpsActiveSeconds ?? 0);
        setFallbackSeconds(active.fallbackSeconds ?? 0);
        const rideLogs = await getLogsForRide(active.id);
        if (mounted) setLogs(rideLogs);
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Mutlak zaman damgası tabanlı sayaç + GPS/fallback süre birikimi
  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
      if (ride?.status === 'active') {
        if (trackingMode !== 'timer' && gpsStatus === 'active') {
          setGpsActiveSeconds((s) => s + 1);
        } else {
          setFallbackSeconds((s) => s + 1);
        }
      }
    };
    const id = window.setInterval(tick, 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [ride?.status, trackingMode, gpsStatus]);

  // Hibrit GPS tracker yaşam döngüsü
  useEffect(() => {
    if (!ride || ride.status !== 'active' || trackingMode === 'timer') {
      trackerRef.current?.stop();
      setGpsStatus('idle');
      return;
    }

    const tracker = createGpsTracker({
      onSample: (sample, deltaKm) => {
        setLastAccuracyM(sample.accuracyM);
        setCurrentSpeedKmh(sample.speedKmh);
        if (deltaKm > 0) {
          setGpsDistanceKm((d) => d + deltaKm);
        }
      },
      onStatusChange: (status) => {
        setGpsStatus(status);
      },
    });
    trackerRef.current = tracker;
    tracker.start();

    return () => {
      tracker.dispose();
      trackerRef.current = null;
    };
  }, [ride?.id, ride?.status, trackingMode]);

  // Wake Lock yönetimi
  useEffect(() => {
    if (!ride || ride.status !== 'active') return;
    if (wakeLockOn) {
      void requestScreenWakeLock();
    } else {
      void releaseScreenWakeLock();
    }
    return () => {
      void releaseScreenWakeLock();
    };
  }, [wakeLockOn, ride?.id, ride?.status]);

  // Otomatik karartma / sadece ses modu
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('dimmed', audioOnlyDim);
    return () => document.body.classList.remove('dimmed');
  }, [audioOnlyDim]);

  // Undo geri sayım temizliği
  useEffect(() => {
    if (!undoState) return;
    if (now >= undoState.expiresAt) {
      setUndoState(null);
    }
  }, [now, undoState]);

  const completedEventIds = new Set(
    logs.filter((l) => !l.undone && l.scheduleEventId).map((l) => l.scheduleEventId!)
  );

  const startedAt = ride?.startedAt ?? now;
  const elapsedMs = Math.max(0, now - startedAt);
  const elapsedMinutes = Math.floor(elapsedMs / 60000);
  const estimatedKm = ride
    ? Math.min(ride.input.distanceKm, (elapsedMs / 3600000) * ride.input.avgSpeedKmh)
    : 0;

  const useGpsMetrics = trackingMode !== 'timer' && gpsStatus === 'active';
  const activeDistanceKm = useGpsMetrics || gpsDistanceKm > 0 ? Math.max(gpsDistanceKm, estimatedKm * 0.0) : estimatedKm;
  const displayDistanceKm = trackingMode !== 'timer' && gpsDistanceKm > 0 ? gpsDistanceKm : estimatedKm;
  const displaySpeedKmh =
    useGpsMetrics
      ? currentSpeedKmh
      : ride?.input.avgSpeedKmh ?? 0;

  const nextEvent = ride
    ? findNextDueEvent(ride.schedule, elapsedMinutes, completedEventIds)
    : undefined;

  const defaultDueAt = ride
    ? (ride.startedAt ?? now) + (nextEvent?.minuteOffset ?? 20) * 60000
    : now + 20 * 60000;
  const nextDueAt = ride?.nextDueAt ?? defaultDueAt;

  const trigger = evaluateHybridTrigger({
    nextEvent,
    nextDueAt,
    now,
    distanceKm: displayDistanceKm,
    useDistanceTrigger: trackingMode !== 'timer' && gpsStatus === 'active',
  });

  // Vakti gelen olayda tek seferlik sesli bip + anons
  useEffect(() => {
    if (!ride || !nextEvent) return;
    if (trigger.isDue && lastAlertedEventRef.current !== nextEvent.id) {
      lastAlertedEventRef.current = nextEvent.id;
      const cueType =
        nextEvent.kind === 'early_sip'
          ? 'early_sip'
          : nextEvent.kind === 'eat'
            ? 'eat'
            : 'drink';
      playCue(cueType);
      if (voiceOn) {
        speakAnnouncement(`${nextEvent.label}. ${nextEvent.detail}`);
      }
    }
  }, [trigger.isDue, nextEvent?.id, voiceOn, ride?.id]);

  const ridePack =
    ride?.input.ridePack && ride.input.ridePack.length > 0
      ? ride.input.ridePack
      : getRidePackEntries().map((e) => ({ itemId: e.itemId, quantity: e.quantity }));

  const packedCountById = new Map<string, number>();
  for (const p of ridePack) {
    packedCountById.set(p.itemId, (packedCountById.get(p.itemId) ?? 0) + p.quantity);
  }
  const consumedCountById = new Map<string, number>();
  for (const l of logs) {
    if (!l.undone && l.fuelItemId && (l.type === 'solid' || l.type === 'liquid')) {
      consumedCountById.set(l.fuelItemId, (consumedCountById.get(l.fuelItemId) ?? 0) + 1);
    }
  }

  const allLiquids = fuelItems.filter((f) => isLiquidCategory(f.category));
  const packedLiquids = allLiquids.filter((f) => packedCountById.has(f.id));
  const hudLiquidOptions = [
    ...packedLiquids,
    ...allLiquids.filter(
      (f) =>
        !packedCountById.has(f.id) &&
        (f.id === ride?.input.selectedLiquidId || f.id === 'fuel-plain-water' || packedLiquids.length === 0)
    ),
  ];

  const allSolids = fuelItems.filter((f) => !isLiquidCategory(f.category));
  const packedSolids = allSolids.filter((f) => packedCountById.has(f.id));
  const hudSolidOptions = packedSolids.length > 0 ? packedSolids : allSolids.slice(0, 5);

  const selectedLiquid =
    (chosenLiquidId ? fuelItems.find((f) => f.id === chosenLiquidId) : undefined) ??
    fuelItems.find((f) => f.id === ride?.input.selectedLiquidId && isLiquidCategory(f.category)) ??
    hudLiquidOptions[0] ??
    fuelItems.find((f) => isLiquidCategory(f.category));

  const selectedSolid =
    (chosenSolidId ? fuelItems.find((f) => f.id === chosenSolidId) : undefined) ??
    hudSolidOptions[0] ??
    fuelItems.find((f) => !isLiquidCategory(f.category));

  const drinkSipMl = ride
    ? Math.max(120, Math.round(ride.targets.fluidMlPerHour / 3 / 10) * 10)
    : 220;

  const ensureAudio = async () => {
    if (!audioReady) {
      const ok = await unlockAudio();
      setAudioReady(ok);
    }
  };

  const handleToggleTrackingMode = async () => {
    await ensureAudio();
    const nextMode: TrackingMode = trackingMode === 'timer' ? 'hybrid' : 'timer';
    setTrackingMode(nextMode);
    if (ride) {
      const updated: RidePlan = {
        ...ride,
        trackingMode: nextMode,
        gpsDistanceKm: gpsDistanceKm > 0 ? Math.round(gpsDistanceKm * 100) / 100 : undefined,
        updatedAt: Date.now(),
      };
      await saveRidePlan(updated);
      setRide(updated);
    }
  };

  const handleLogLiquid = async () => {
    if (!ride) return;
    await ensureAudio();
    const vol = selectedLiquid?.volumeMl ?? 650;
    const ratio = drinkSipMl / vol;
    const cho = Math.round((selectedLiquid?.choGrams ?? 36) * ratio);
    const sod = Math.round((selectedLiquid?.sodiumMg ?? 450) * ratio);
    const eventId =
      nextEvent && (nextEvent.kind === 'drink' || nextEvent.kind === 'early_sip')
        ? nextEvent.id
        : undefined;

    const log: IntakeLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      rideId: ride.id,
      timestamp: Date.now(),
      elapsedMinutes,
      distanceKmEst: Math.round(displayDistanceKm * 10) / 10,
      distanceKmAtIntake: Math.round(displayDistanceKm * 100) / 100,
      trackingMode,
      type: 'liquid',
      label: `${drinkSipMl} ml ${selectedLiquid?.name ?? 'Sıvı'}`,
      fuelItemId: selectedLiquid?.id,
      fluidMl: drinkSipMl,
      choGrams: cho,
      sodiumMg: sod,
      scheduleEventId: eventId,
    };

    await saveIntakeLog(log);
    const prevBottle = ride.currentBottleRemainingMl;
    const updatedRide: RidePlan = {
      ...ride,
      currentBottleRemainingMl: Math.max(0, prevBottle - drinkSipMl),
      nextDueAt: Date.now() + 20 * 60 * 1000,
      lastActionAt: Date.now(),
      trackingMode,
      gpsDistanceKm: gpsDistanceKm > 0 ? Math.round(gpsDistanceKm * 100) / 100 : undefined,
      gpsActiveSeconds,
      fallbackSeconds,
      updatedAt: Date.now(),
    };
    await saveRidePlan(updatedRide);
    setLogs((prev) => [...prev, log]);
    setRide(updatedRide);
    lastAlertedEventRef.current = null;
    playCue('log');
    setUndoState({
      logId: log.id,
      label: `${drinkSipMl} ml sıvı`,
      expiresAt: Date.now() + 5000,
      prevBottleMl: prevBottle,
      prevEventId: eventId,
    });
  };

  const handleLogSolid = async () => {
    if (!ride) return;
    await ensureAudio();
    const eventItem =
      !chosenSolidId && nextEvent?.suggestedItemId
        ? fuelItems.find((f) => f.id === nextEvent.suggestedItemId && !isLiquidCategory(f.category))
        : undefined;
    const item = eventItem ?? selectedSolid;
    const cho = item?.choGrams ?? 25;
    const sod = item?.sodiumMg ?? 10;
    const eventId = nextEvent?.kind === 'eat' ? nextEvent.id : undefined;

    const log: IntakeLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      rideId: ride.id,
      timestamp: Date.now(),
      elapsedMinutes,
      distanceKmEst: Math.round(displayDistanceKm * 10) / 10,
      distanceKmAtIntake: Math.round(displayDistanceKm * 100) / 100,
      trackingMode,
      type: 'solid',
      label: item?.name ?? 'Katı Yakıt',
      fuelItemId: item?.id,
      choGrams: cho,
      sodiumMg: sod,
      scheduleEventId: eventId,
    };

    await saveIntakeLog(log);
    const updatedRide: RidePlan = {
      ...ride,
      nextDueAt: Math.max(nextDueAt, Date.now() + 15 * 60 * 1000),
      lastActionAt: Date.now(),
      trackingMode,
      gpsDistanceKm: gpsDistanceKm > 0 ? Math.round(gpsDistanceKm * 100) / 100 : undefined,
      gpsActiveSeconds,
      fallbackSeconds,
      updatedAt: Date.now(),
    };
    await saveRidePlan(updatedRide);
    setLogs((prev) => [...prev, log]);
    setRide(updatedRide);
    playCue('log');
    setUndoState({
      logId: log.id,
      label: item?.name ?? 'Katı yakıt',
      expiresAt: Date.now() + 5000,
      prevEventId: eventId,
    });
  };

  const handleSnooze = async () => {
    if (!ride) return;
    await ensureAudio();
    const snoozeMs = 15 * 60 * 1000;
    const base = Math.max(now, nextDueAt);
    const log: IntakeLog = {
      id: `log-${Date.now()}-snooze`,
      rideId: ride.id,
      timestamp: Date.now(),
      elapsedMinutes,
      distanceKmEst: Math.round(displayDistanceKm * 10) / 10,
      distanceKmAtIntake: Math.round(displayDistanceKm * 100) / 100,
      trackingMode,
      type: 'snooze',
      label: '+15 dk Erteleme',
    };
    await saveIntakeLog(log);
    const updatedRide: RidePlan = {
      ...ride,
      nextDueAt: base + snoozeMs,
      snoozedMinutesTotal: (ride.snoozedMinutesTotal ?? 0) + 15,
      updatedAt: Date.now(),
    };
    await saveRidePlan(updatedRide);
    setLogs((prev) => [...prev, log]);
    setRide(updatedRide);
    lastAlertedEventRef.current = null;
    playCue('undo');
  };

  const handleBottleRefilled = async () => {
    if (!ride) return;
    await ensureAudio();
    const log: IntakeLog = {
      id: `log-${Date.now()}-refill`,
      rideId: ride.id,
      timestamp: Date.now(),
      elapsedMinutes,
      distanceKmEst: Math.round(displayDistanceKm * 10) / 10,
      distanceKmAtIntake: Math.round(displayDistanceKm * 100) / 100,
      trackingMode,
      type: 'bottle_refill',
      label: `Matara dolduruldu (${ride.input.bottleCapacityMl} ml)`,
      fluidMl: ride.input.bottleCapacityMl,
    };
    await saveIntakeLog(log);
    const updatedRide: RidePlan = {
      ...ride,
      currentBottleRemainingMl: ride.input.bottleCapacityMl,
      updatedAt: Date.now(),
    };
    await saveRidePlan(updatedRide);
    setLogs((prev) => [...prev, log]);
    setRide(updatedRide);
    playCue('refill');
    if (voiceOn) {
      speakAnnouncement('Matara dolduruldu olarak kaydedildi.');
    }
  };

  const handleUndo = async () => {
    if (!undoState || !ride) return;
    await markIntakeLogUndone(undoState.logId, true);
    setLogs((prev) =>
      prev.map((l) => (l.id === undoState.logId ? { ...l, undone: true } : l))
    );
    if (undoState.prevBottleMl !== undefined) {
      const updatedRide: RidePlan = {
        ...ride,
        currentBottleRemainingMl: undoState.prevBottleMl,
        updatedAt: Date.now(),
      };
      await saveRidePlan(updatedRide);
      setRide(updatedRide);
    }
    setUndoState(null);
    playCue('undo');
  };

  const handleFinishRide = async () => {
    if (!ride) return;
    trackerRef.current?.stop();
    const pastScheduled = ride.schedule.filter(
      (e) =>
        e.kind !== 'bottle_refill' &&
        e.minuteOffset <= elapsedMinutes &&
        !completedEventIds.has(e.id)
    );
    const elapsedHours = Math.max(0.01, elapsedMs / 3600000);
    const actualDist = gpsDistanceKm > 0 ? Math.round(gpsDistanceKm * 100) / 100 : undefined;
    const avgSpeedActual = actualDist ? Math.round((actualDist / elapsedHours) * 10) / 10 : ride.input.avgSpeedKmh;

    const updatedRide: RidePlan = {
      ...ride,
      status: 'completed',
      completedAt: Date.now(),
      missedCount: pastScheduled.length,
      trackingMode,
      gpsDistanceKm: actualDist,
      avgSpeedActualKmh: avgSpeedActual,
      gpsActiveSeconds,
      fallbackSeconds,
      updatedAt: Date.now(),
    };
    await saveRidePlan(updatedRide);
    await releaseScreenWakeLock();
    window.location.href = withBase(`/summary/?rideId=${encodeURIComponent(ride.id)}`);
  };

  if (loading) {
    return (
      <div class="hud-root">
        <div class="card">Sürüş yükleniyor…</div>
      </div>
    );
  }

  if (!ride) {
    return (
      <div class="hud-root">
        <div class="card">
          <h2 class="card-title">Aktif sürüş planı yok</h2>
          <p class="muted" style={{ margin: 0 }}>
            Önce planlama ekranından mesafe, sıcaklık ve matara kapasitenizi girip sürüşü başlatın.
          </p>
          <a href={withBase('/')} class="btn btn-primary">Planlama Ekranına Git</a>
        </div>
      </div>
    );
  }

  const totals = computeRideTotals(ride, logs);
  const nextRefillKm = ride.targets.bottleRefillKms.find((km) => km > displayDistanceKm - 2);
  const undoSecondsLeft = undoState
    ? Math.max(0, Math.ceil((undoState.expiresAt - now) / 1000))
    : 0;

  return (
    <div class="hud-root" onClick={() => void ensureAudio()}>
      <HudTimerBar
        nextEvent={nextEvent}
        remainingMs={trigger.remainingMs}
        remainingKm={trigger.remainingKm}
        triggerReason={trigger.reason}
        elapsedMinutes={elapsedMinutes}
        distanceKm={activeDistanceKm > 0 ? activeDistanceKm : displayDistanceKm}
        currentSpeedKmh={displaySpeedKmh}
        totalDistanceKm={ride.input.distanceKm}
        intervalMs={20 * 60 * 1000}
        isEarlySip={nextEvent?.kind === 'early_sip'}
        trackingMode={trackingMode}
        gpsStatus={gpsStatus}
        lastAccuracyM={lastAccuracyM}
        onToggleTrackingMode={() => void handleToggleTrackingMode()}
      />

      <BottleFillBanner
        remainingMl={ride.currentBottleRemainingMl}
        capacityMl={ride.input.bottleCapacityMl}
        nextRefillKm={nextRefillKm}
        estimatedKm={displayDistanceKm}
        onRefill={() => void handleBottleRefilled()}
      />

      <div class="grid-3">
        <div class="metric-box">
          <span class="metric-label">Sıvı</span>
          <span class="metric-value" style={{ color: '#38bdf8' }}>%{totals.fluidPct}</span>
          <span class="metric-sub">{totals.fluidMl}/{ride.targets.totalFluidMl} ml</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">CHO</span>
          <span class="metric-value" style={{ color: '#f59e0b' }}>%{totals.choPct}</span>
          <span class="metric-sub">{totals.choGrams}/{ride.targets.totalChoGrams} g</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Sodyum</span>
          <span class="metric-value" style={{ color: '#22c55e' }}>%{totals.sodiumPct}</span>
          <span class="metric-sub">{totals.sodiumMg}/{ride.targets.totalSodiumMg} mg</span>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        <button
          type="button"
          class={`btn btn-sm ${wakeLockOn ? 'btn-primary' : ''}`}
          onClick={() => setWakeLockOn((v) => !v)}
          disabled={!isWakeLockSupported()}
        >
          {wakeLockOn ? '☀️ Ekran Açık' : '🌙 Wake Lock Kapalı'}
        </button>
        <button
          type="button"
          class={`btn btn-sm ${voiceOn ? 'btn-liquid' : ''}`}
          onClick={async () => {
            await ensureAudio();
            setVoiceOn((v) => !v);
          }}
        >
          {voiceOn ? '🔊 Sesli Anons' : '🔇 Sadece Bip'}
        </button>
        <button
          type="button"
          class={`btn btn-sm ${audioOnlyDim ? 'btn-solid' : ''}`}
          onClick={() => setAudioOnlyDim((v) => !v)}
        >
          {audioOnlyDim ? '🕶️ Karartma Açık' : '🔆 Karart / Pil Koru'}
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {hudLiquidOptions.length > 0 && (
          <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px', alignItems: 'center' }}>
            <span class="muted" style={{ fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>💧 Sıvı:</span>
            {hudLiquidOptions.map((item) => {
              const active = selectedLiquid?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  class={`btn btn-sm ${active ? 'btn-liquid' : ''}`}
                  style={{ minHeight: '32px', padding: '4px 10px', fontSize: '0.76rem', whiteSpace: 'nowrap' }}
                  onClick={() => setChosenLiquidId(item.id)}
                >
                  {item.name}
                </button>
              );
            })}
          </div>
        )}
        {hudSolidOptions.length > 0 && (
          <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px', alignItems: 'center' }}>
            <span class="muted" style={{ fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>🎒 Katı:</span>
            {hudSolidOptions.map((item) => {
              const active = selectedSolid?.id === item.id;
              const packedQty = packedCountById.get(item.id);
              const usedQty = consumedCountById.get(item.id) ?? 0;
              const leftQty = packedQty !== undefined ? Math.max(0, packedQty - usedQty) : undefined;
              return (
                <button
                  key={item.id}
                  type="button"
                  class={`btn btn-sm ${active ? 'btn-solid' : ''}`}
                  style={{ minHeight: '32px', padding: '4px 10px', fontSize: '0.76rem', whiteSpace: 'nowrap' }}
                  onClick={() => setChosenSolidId(item.id)}
                >
                  {item.name}{leftQty !== undefined ? ` (${leftQty}/${packedQty})` : ''}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <QuickLogActions
        liquidMlLabel={`+${drinkSipMl} ml · ${selectedLiquid?.name ?? 'Sıvı'}`}
        solidLabel={selectedSolid ? selectedSolid.name : '+25 g CHO'}
        undoBanner={
          undoState
            ? { logId: undoState.logId, label: undoState.label, secondsLeft: undoSecondsLeft }
            : null
        }
        onLogLiquid={() => void handleLogLiquid()}
        onLogSolid={() => void handleLogSolid()}
        onSnooze={() => void handleSnooze()}
        onBottleRefilled={() => void handleBottleRefilled()}
        onUndo={() => void handleUndo()}
      />

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', paddingTop: '4px' }}>
        <a href={withBase('/')} class="btn btn-sm">← Plana Dön</a>
        <button
          type="button"
          class="btn btn-sm btn-danger"
          onClick={() => void handleFinishRide()}
        >
          🏁 Sürüşü Bitir & Özet
        </button>
      </div>
    </div>
  );
}
