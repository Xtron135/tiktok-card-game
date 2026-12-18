/**
 * Sound effects made on the fly with WebAudio (no audio files, so nothing to license and nothing to download).
 * Browsers only allow sound after the page got a click/key, so the first pointer/key press unlocks it.
 * Music is out of scope on purpose (owner: SFX only; play music from your own player).
 */
export type SfxName =
  | 'card' | 'hit' | 'bigHit' | 'block' | 'blockHit' | 'heal' | 'buff' | 'debuff' | 'die' | 'bossDie' | 'turn' | 'enemyTurn'
  | 'gift' | 'super' | 'victory' | 'defeat' | 'coin' | 'miss' | 'click' | 'spawn';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let volume = 0.6;
let enabled = true;
let last = new Map<SfxName, number>();

export function setSfx(o: { enabled: boolean; volume: number }): void {
  enabled = o.enabled;
  volume = Math.max(0, Math.min(1, o.volume / 100));
  if (master) master.gain.value = volume;
}

function ac(): AudioContext | null {
  if (ctx) return ctx;
  const C = (window as any).AudioContext ?? (window as any).webkitAudioContext;
  if (!C) return null;
  ctx = new C() as AudioContext;
  master = ctx.createGain();
  master.gain.value = volume;
  // gentle limiter so 10 hits in a row do not clip
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.ratio.value = 6;
  master.connect(comp).connect(ctx.destination);
  return ctx;
}

/** Call once per page: unlock audio on the first user gesture. */
export function unlockOnGesture(): void {
  const go = () => { const c = ac(); if (c && c.state === 'suspended') void c.resume(); };
  window.addEventListener('pointerdown', go, { capture: true });
  window.addEventListener('keydown', go, { capture: true });
}

type Env = { a?: number; d: number; peak?: number };
function tone(c: AudioContext, at: number, type: OscillatorType, f0: number, f1: number, env: Env, out: AudioNode): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + env.d);
  const a = env.a ?? 0.005;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(env.peak ?? 0.5, at + a);
  g.gain.exponentialRampToValueAtTime(0.0001, at + a + env.d);
  o.connect(g).connect(out);
  o.start(at); o.stop(at + a + env.d + 0.05);
}

let noiseBuf: AudioBuffer | null = null;
function noise(c: AudioContext, at: number, dur: number, filter: BiquadFilterType, f0: number, f1: number, peak: number, out: AudioNode): void {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = c.createBufferSource(); s.buffer = noiseBuf;
  const f = c.createBiquadFilter(); f.type = filter; f.Q.value = 1.2;
  f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(peak, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(g).connect(out);
  s.start(at); s.stop(at + dur + 0.05);
}

const notes = (c: AudioContext, at: number, type: OscillatorType, fs: number[], step: number, d: number, peak: number, out: AudioNode) =>
  fs.forEach((f, i) => tone(c, at + i * step, type, f, f, { d, peak }, out));

/** Play one effect. `intensity` 0..1 scales some sounds (bigger hits sound heavier). */
export function sfx(name: SfxName, intensity = 0.5): void {
  if (!enabled || volume <= 0) return;
  const c = ac();
  if (!c || !master || c.state !== 'running') return;
  // the same sound more than ~25/s is just noise
  const nowMs = performance.now();
  if (nowMs - (last.get(name) ?? 0) < 40) return;
  last.set(name, nowMs);
  const t = c.currentTime + 0.01;
  const out = master;
  const k = Math.max(0, Math.min(1, intensity));
  switch (name) {
    case 'card': noise(c, t, 0.18, 'bandpass', 900, 3200, 0.35, out); break;
    case 'hit':
      tone(c, t, 'sine', 180 - k * 60, 50, { d: 0.16, peak: 0.7 }, out);
      noise(c, t, 0.09, 'lowpass', 2500, 400, 0.4, out); break;
    case 'bigHit':
      tone(c, t, 'sine', 120, 35, { d: 0.35, peak: 0.9 }, out);
      tone(c, t, 'square', 90, 40, { d: 0.2, peak: 0.15 }, out);
      noise(c, t, 0.25, 'lowpass', 1800, 200, 0.6, out); break;
    case 'block': tone(c, t, 'triangle', 660, 600, { d: 0.22, peak: 0.35 }, out); tone(c, t + 0.03, 'triangle', 990, 900, { d: 0.18, peak: 0.2 }, out); break;
    case 'blockHit': tone(c, t, 'square', 420, 300, { d: 0.08, peak: 0.12 }, out); noise(c, t, 0.12, 'highpass', 3000, 1500, 0.25, out); break;
    case 'heal': notes(c, t, 'sine', [523, 659, 784], 0.07, 0.2, 0.3, out); break;
    case 'buff': tone(c, t, 'triangle', 400, 900, { d: 0.2, peak: 0.3 }, out); break;
    case 'debuff': tone(c, t, 'sawtooth', 500, 160, { d: 0.25, peak: 0.12 }, out); break;
    case 'die': tone(c, t, 'sawtooth', 300, 40, { d: 0.6, peak: 0.18 }, out); noise(c, t, 0.5, 'lowpass', 1200, 100, 0.35, out); break;
    case 'bossDie':
      tone(c, t, 'sawtooth', 200, 25, { d: 1.4, peak: 0.25 }, out); noise(c, t, 1.2, 'lowpass', 2000, 60, 0.6, out);
      notes(c, t + 0.6, 'triangle', [392, 523, 659, 784], 0.12, 0.4, 0.25, out); break;
    case 'turn': notes(c, t, 'sine', [660, 880], 0.09, 0.25, 0.22, out); break;
    case 'enemyTurn': notes(c, t, 'triangle', [220, 165], 0.12, 0.3, 0.25, out); break;
    case 'gift': notes(c, t, 'sine', [1047, 1319, 1568, 2093], 0.05, 0.18, 0.2, out); noise(c, t, 0.3, 'highpass', 6000, 9000, 0.08, out); break;
    case 'super':
      noise(c, t, 0.9, 'bandpass', 200, 6000, 0.35, out);
      tone(c, t, 'sawtooth', 110, 880, { a: 0.6, d: 0.3, peak: 0.2 }, out);
      tone(c, t + 0.85, 'sine', 90, 30, { d: 0.6, peak: 1 }, out);
      noise(c, t + 0.85, 0.5, 'lowpass', 3000, 100, 0.7, out); break;
    case 'victory': notes(c, t, 'triangle', [523, 659, 784, 1047], 0.11, 0.35, 0.3, out); tone(c, t + 0.44, 'sine', 1047, 1047, { d: 0.8, peak: 0.25 }, out); break;
    case 'defeat': notes(c, t, 'sawtooth', [392, 330, 262, 196], 0.22, 0.4, 0.12, out); break;
    case 'coin': notes(c, t, 'square', [988, 1319], 0.07, 0.12, 0.08, out); break;
    case 'miss': noise(c, t, 0.2, 'bandpass', 3000, 600, 0.25, out); break;
    case 'click': tone(c, t, 'sine', 900, 700, { d: 0.04, peak: 0.15 }, out); break;
    case 'spawn': tone(c, t, 'triangle', 200, 500, { d: 0.3, peak: 0.25 }, out); noise(c, t, 0.3, 'bandpass', 400, 1600, 0.15, out); break;
  }
}
