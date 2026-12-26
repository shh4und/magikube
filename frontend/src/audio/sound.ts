/**
 * Audio engine for Cubo Diário.
 * - Synthesizes tactile speedcube mechanics, UI feedback, face-completion chimes,
 *   and victory fanfare via Web Audio API (zero external asset failures).
 * - Unlocks cleanly on first user gesture (Telegram / iOS / Android WebViews).
 * - Persists mute preference in localStorage and notifies subscribed UI toggles.
 */

const STORAGE_KEY = 'magic_cube_sound_muted';

export type SoundName =
  | 'uiClick'
  | 'uiToggle'
  | 'uiBack'
  | 'uiError'
  | 'cubeTurn'
  | 'cubeUndo'
  | 'cubeScramble'
  | 'cubeCamera'
  | 'faceComplete'
  | 'cubeSolved';

export interface PlaySoundOptions {
  volume?: number;
  level?: number;
  isDouble?: boolean;
  isWide?: boolean;
  cubeSize?: 2 | 3;
}

type MuteListener = (muted: boolean) => void;

let audioCtx: AudioContext | null = null;
let muted = readMutedPref();
let initialized = false;
let noiseBuffer: AudioBuffer | null = null;
const listeners = new Set<MuteListener>();

function readMutedPref(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveMutedPref(val: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, val ? 'true' : 'false');
  } catch {
    // ignore storage errors in restricted WebViews
  }
}

function getAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    audioCtx = new Ctx();
  } catch {
    return null;
  }
  return audioCtx;
}

function ensureUnlocked(): AudioContext | null {
  const ctx = getAudioContext();
  if (!ctx) return null;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.5);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

export function initSound(): void {
  if (initialized) return;
  initialized = true;

  const onFirstGesture = () => {
    ensureUnlocked();
    window.removeEventListener('pointerdown', onFirstGesture);
    window.removeEventListener('keydown', onFirstGesture);
  };
  window.addEventListener('pointerdown', onFirstGesture, { passive: true });
  window.addEventListener('keydown', onFirstGesture, { passive: true });
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(next: boolean): boolean {
  muted = Boolean(next);
  saveMutedPref(muted);
  if (!muted) ensureUnlocked();
  for (const fn of listeners) fn(muted);
  return muted;
}

export function toggleMute(): boolean {
  const next = setMuted(!muted);
  if (!next) playSound('uiToggle');
  return next;
}

export function onMuteChange(listener: MuteListener): () => void {
  listeners.add(listener);
  listener(muted);
  return () => listeners.delete(listener);
}

interface ToneSpec {
  type?: OscillatorType;
  freq: number;
  endFreq?: number;
  startOffset?: number;
  duration?: number;
  volume?: number;
  attack?: number;
}

function playTone(ctx: AudioContext, spec: ToneSpec): void {
  const {
    type = 'sine',
    freq,
    endFreq,
    startOffset = 0,
    duration = 0.12,
    volume = 0.12,
    attack = Math.min(0.01, duration * 0.22),
  } = spec;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), now);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, volume), now + Math.max(0.002, attack));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.015);
}

interface NoiseSpec {
  filterType?: BiquadFilterType;
  freq?: number;
  endFreq?: number;
  q?: number;
  startOffset?: number;
  duration?: number;
  volume?: number;
}

function playNoise(ctx: AudioContext, spec: NoiseSpec): void {
  const {
    filterType = 'bandpass',
    freq = 1000,
    endFreq = freq,
    q = 1.4,
    startOffset = 0,
    duration = 0.06,
    volume = 0.06,
  } = spec;
  const now = ctx.currentTime + startOffset;
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(Math.max(40, freq), now);
  if (endFreq !== freq) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
  }
  filter.Q.value = q;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, volume), now + Math.min(0.008, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + duration + 0.015);
}

function playCubeStep(ctx: AudioContext, pitch: number, startOffset: number, volScale: number): void {
  // Hollow plastic shell thump
  playTone(ctx, {
    type: 'triangle',
    freq: 185 * pitch,
    endFreq: 88 * pitch,
    startOffset,
    duration: 0.052,
    volume: 0.11 * volScale,
    attack: 0.004,
  });
  // Soft polymer slide friction
  playNoise(ctx, {
    filterType: 'bandpass',
    freq: 1150 * pitch,
    endFreq: 1850 * pitch,
    q: 1.5,
    startOffset: startOffset + 0.005,
    duration: 0.058,
    volume: 0.045 * volScale,
  });
  // Crisp magnetic corner-cutting snap settle
  playTone(ctx, {
    type: 'sine',
    freq: 620 * pitch,
    endFreq: 410 * pitch,
    startOffset: startOffset + 0.058,
    duration: 0.028,
    volume: 0.055 * volScale,
    attack: 0.002,
  });
  playNoise(ctx, {
    filterType: 'highpass',
    freq: 2200 * pitch,
    q: 0.9,
    startOffset: startOffset + 0.056,
    duration: 0.018,
    volume: 0.032 * volScale,
  });
}

export function playSound(name: SoundName, opts: PlaySoundOptions = {}): void {
  if (muted) return;
  const ctx = ensureUnlocked();
  if (!ctx) return;

  const vol = opts.volume ?? 1;

  switch (name) {
    case 'uiClick': {
      const jitter = 0.98 + Math.random() * 0.04;
      playTone(ctx, { type: 'sine', freq: 520 * jitter, endFreq: 640 * jitter, duration: 0.042, volume: 0.065 * vol });
      playTone(ctx, { type: 'triangle', freq: 260 * jitter, endFreq: 210 * jitter, duration: 0.035, volume: 0.032 * vol });
      playNoise(ctx, { filterType: 'lowpass', freq: 1100, q: 0.8, duration: 0.018, volume: 0.02 * vol });
      break;
    }

    case 'uiToggle': {
      const jitter = 0.98 + Math.random() * 0.04;
      playTone(ctx, { type: 'sine', freq: 660 * jitter, endFreq: 780 * jitter, duration: 0.036, volume: 0.055 * vol });
      playTone(ctx, { type: 'sine', freq: 330 * jitter, endFreq: 360 * jitter, duration: 0.028, volume: 0.024 * vol });
      break;
    }

    case 'uiBack': {
      playTone(ctx, { type: 'sine', freq: 440, endFreq: 300, duration: 0.062, volume: 0.055 * vol });
      playNoise(ctx, { filterType: 'lowpass', freq: 720, q: 0.7, duration: 0.024, volume: 0.016 * vol });
      break;
    }

    case 'uiError': {
      playTone(ctx, { type: 'triangle', freq: 250, endFreq: 190, startOffset: 0, duration: 0.08, volume: 0.08 * vol });
      playTone(ctx, { type: 'triangle', freq: 195, endFreq: 140, startOffset: 0.085, duration: 0.11, volume: 0.08 * vol });
      break;
    }

    case 'cubeTurn': {
      const sizePitch = opts.cubeSize === 2 ? 1.13 : 1.0;
      const widePitch = opts.isWide ? 0.88 : 1.0;
      const jitter = 0.95 + Math.random() * 0.1;
      const pitch = sizePitch * widePitch * jitter;
      playCubeStep(ctx, pitch, 0, vol);
      if (opts.isDouble) {
        playCubeStep(ctx, pitch * 1.04, 0.088, vol * 0.88);
      }
      break;
    }

    case 'cubeUndo': {
      const pitch = (opts.cubeSize === 2 ? 1.1 : 1.0) * (0.97 + Math.random() * 0.06);
      playTone(ctx, { type: 'triangle', freq: 240 * pitch, endFreq: 135 * pitch, duration: 0.055, volume: 0.085 * vol });
      playNoise(ctx, { filterType: 'bandpass', freq: 1650 * pitch, endFreq: 880 * pitch, q: 1.6, duration: 0.048, volume: 0.036 * vol });
      playTone(ctx, { type: 'sine', freq: 520 * pitch, endFreq: 360 * pitch, startOffset: 0.04, duration: 0.035, volume: 0.04 * vol });
      break;
    }

    case 'cubeScramble': {
      const count = 5;
      for (let i = 0; i < count; i++) {
        const pitch = (opts.cubeSize === 2 ? 1.12 : 1.0) * (0.92 + i * 0.045 + Math.random() * 0.04);
        playCubeStep(ctx, pitch, i * 0.042, 0.58 * vol);
      }
      break;
    }

    case 'cubeCamera': {
      playNoise(ctx, { filterType: 'bandpass', freq: 440, endFreq: 1080, q: 1.1, duration: 0.11, volume: 0.03 * vol });
      playTone(ctx, { type: 'sine', freq: 340, endFreq: 510, duration: 0.1, volume: 0.042 * vol });
      break;
    }

    case 'faceComplete': {
      // Crystalline harmonic shimmer that climbs gently with number of completed faces (1..5)
      const level = Math.max(1, Math.min(6, opts.level ?? 1));
      const semitoneBoost = [0, 2, 4, 7, 9, 12][level - 1] ?? 0;
      const rootScale = Math.pow(2, semitoneBoost / 12);
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, idx) => {
        playTone(ctx, {
          type: idx === 0 ? 'triangle' : 'sine',
          freq: f * rootScale,
          startOffset: idx * 0.048,
          duration: 0.34 + idx * 0.05,
          volume: (0.088 - idx * 0.01) * vol,
          attack: 0.008,
        });
      });
      // Subtle high sparkle overtone
      playTone(ctx, {
        type: 'sine',
        freq: 1567.98 * rootScale,
        startOffset: 0.14,
        duration: 0.38,
        volume: 0.035 * vol,
        attack: 0.012,
      });
      break;
    }

    case 'cubeSolved': {
      // Celebratory neon-arcade victory fanfare
      const arp = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.51, 1567.98];
      arp.forEach((f, idx) => {
        playTone(ctx, {
          type: idx < 3 ? 'triangle' : 'sine',
          freq: f,
          startOffset: idx * 0.062,
          duration: 0.42 + idx * 0.04,
          volume: (0.095 - idx * 0.006) * vol,
          attack: 0.008,
        });
      });
      // Warm glowing bass root
      playTone(ctx, {
        type: 'triangle',
        freq: 261.63,
        startOffset: 0.04,
        duration: 0.72,
        volume: 0.09 * vol,
        attack: 0.02,
      });
      break;
    }
  }
}
