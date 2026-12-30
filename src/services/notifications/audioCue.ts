export type AudioCueType =
  | 'early_sip'
  | 'drink'
  | 'eat'
  | 'refill'
  | 'log'
  | 'undo';

let audioCtx: AudioContext | null = null;
let audioUnlocked = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  return audioCtx;
}

/**
 * iOS Safari ve Android Chrome'da ilk kullanıcı etkileşimi sonrası
 * Web Audio + speechSynthesis kilidini açmak için çağrılır.
 */
export async function unlockAudio(): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume();
    }
    audioUnlocked = true;
    return true;
  } catch {
    return false;
  }
}

export function isAudioUnlocked(): boolean {
  return audioUnlocked;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  volume = 0.22
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffsetSec);

  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffsetSec);
  gain.gain.exponentialRampToValueAtTime(
    volume,
    ctx.currentTime + startOffsetSec + 0.02
  );
  gain.gain.exponentialRampToValueAtTime(
    0.0001,
    ctx.currentTime + startOffsetSec + durationSec
  );

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffsetSec);
  osc.stop(ctx.currentTime + startOffsetSec + durationSec + 0.02);
}

export function playCue(type: AudioCueType): void {
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  switch (type) {
    case 'early_sip':
      playTone(ctx, 660, 0, 0.14);
      playTone(ctx, 880, 0.18, 0.18);
      break;
    case 'drink':
      playTone(ctx, 587, 0, 0.14);
      playTone(ctx, 784, 0.16, 0.18);
      break;
    case 'eat':
      playTone(ctx, 523, 0, 0.15);
      playTone(ctx, 659, 0.18, 0.15);
      playTone(ctx, 784, 0.36, 0.22);
      break;
    case 'refill':
      playTone(ctx, 880, 0, 0.14, 0.28);
      playTone(ctx, 880, 0.2, 0.14, 0.28);
      playTone(ctx, 1046, 0.4, 0.26, 0.28);
      break;
    case 'log':
      playTone(ctx, 740, 0, 0.08, 0.14);
      break;
    case 'undo':
      playTone(ctx, 420, 0, 0.1, 0.14);
      break;
  }

  // Titreşim desteği (Android)
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      if (type === 'log' || type === 'undo') navigator.vibrate(40);
      else if (type === 'refill') navigator.vibrate([120, 80, 120]);
      else navigator.vibrate([80, 60, 80]);
    } catch {
      // Sessizce geç
    }
  }
}

export function speakAnnouncement(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'tr-TR';
    utterance.rate = 1.0;
    utterance.volume = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ses sentezi kullanılamıyorsa sessizce geç
  }
}
