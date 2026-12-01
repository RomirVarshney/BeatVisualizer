import { makeHit, type Hit } from "../types";

export interface DemoOptions {
  bpm?: number;
  bars?: number;
  /** Soft sub notes between the drums, used by the detector stress test. */
  bass?: boolean;
}

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designHighpass(sampleRate: number, freq: number, q: number): Biquad {
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const b0 = (1 + cos) / 2;
  const b1 = -(1 + cos);
  const b2 = (1 + cos) / 2;
  const a0 = 1 + alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function designBandpass(sampleRate: number, freq: number, q: number): Biquad {
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * Math.cos(w0)) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(input: Float32Array, coeffs: Biquad): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = coeffs.b0 * x0 + coeffs.b1 * x1 + coeffs.b2 * x2 - coeffs.a1 * y1 - coeffs.a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function noise(length: number, seed: number): Float32Array {
  let state = seed >>> 0;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state / 4294967296 * 2 - 1;
  }
  return out;
}

function longEnvelope(t: number): number {
  const slow = Math.exp(-t * 2.5);
  const fast = Math.exp(-0.75) * Math.exp(-(t - 0.3) * 12);
  if (t < 0.26) return slow;
  if (t > 0.42) return Math.max(0, fast);
  const x = (t - 0.26) / 0.16;
  const weight = x * x * (3 - 2 * x);
  return slow * (1 - weight) + fast * weight;
}

function addSweep(
  dest: Float32Array,
  sampleRate: number,
  start: number,
  f0: number,
  f1: number,
  decay: number,
  amp: number,
  click: boolean,
): void {
  const duration = click ? 0.32 : 1.15;
  const startSample = Math.floor(start * sampleRate);
  const count = Math.floor(duration * sampleRate);
  let phase = 0;
  for (let i = 0; i < count; i++) {
    const index = startSample + i;
    if (index >= dest.length) break;
    const t = i / sampleRate;
    const env = click ? Math.exp(-t * decay) : longEnvelope(t);
    const freq = f1 + (f0 - f1) * Math.exp(-t * (click ? 22 : 8));
    phase += (2 * Math.PI * freq) / sampleRate;
    let sample = Math.sin(phase) * env * amp;
    if (click) sample += Math.sin((2 * Math.PI * 110 * t)) * Math.exp(-t * 90) * amp * 0.22;
    dest[index] += sample;
  }
}

function addTone(
  dest: Float32Array,
  sampleRate: number,
  start: number,
  freq: number,
  duration: number,
  decay: number,
  amp: number,
): void {
  const startSample = Math.floor(start * sampleRate);
  const count = Math.floor(duration * sampleRate);
  for (let i = 0; i < count; i++) {
    const index = startSample + i;
    if (index >= dest.length) break;
    const t = i / sampleRate;
    dest[index] += Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * decay) * amp;
  }
}

function addPluck(
  dest: Float32Array,
  sampleRate: number,
  start: number,
  freq: number,
  duration: number,
  decay: number,
  amp: number,
): void {
  const startSample = Math.floor(start * sampleRate);
  const count = Math.floor(duration * sampleRate);
  const attack = 0.012;
  for (let i = 0; i < count; i++) {
    const index = startSample + i;
    if (index >= dest.length) break;
    const t = i / sampleRate;
    const fadeIn = Math.min(1, t / attack);
    dest[index] += Math.sin(2 * Math.PI * freq * t) * fadeIn * Math.exp(-t * decay) * amp;
  }
}

function addBurst(
  dest: Float32Array,
  sampleRate: number,
  start: number,
  burst: Float32Array,
  decay: number,
  amp: number,
): void {
  const startSample = Math.floor(start * sampleRate);
  for (let i = 0; i < burst.length; i++) {
    const index = startSample + i;
    if (index >= dest.length) break;
    dest[index] += burst[i] * Math.exp((-i / sampleRate) * decay) * amp;
  }
}

export interface DemoBeat {
  samples: Float32Array;
  sampleRate: number;
  truth: Hit[];
}

const PREROLL = 0.25;

/** A dry drum-machine beat with known hit times, so detection can be scored. */
export function makeDemoBeat(sampleRate: number, options: DemoOptions = {}): DemoBeat {
  const bpm = options.bpm ?? 100;
  const bars = options.bars ?? 8;
  const beat = 60 / bpm;
  const duration = PREROLL + bars * 4 * beat + 1;
  const samples = new Float32Array(Math.ceil(duration * sampleRate));
  const truth: Hit[] = [];

  const hatBurst = applyBiquad(
    applyBiquad(noise(Math.floor(0.045 * sampleRate), 0x51f00d), designHighpass(sampleRate, 7200, 0.7)),
    designHighpass(sampleRate, 7200, 0.7),
  );
  const snareBurst = applyBiquad(
    noise(Math.floor(0.18 * sampleRate), 0xc0ffee),
    designBandpass(sampleRate, 2400, 0.85),
  );

  for (let bar = 0; bar < bars; bar++) {
    for (let step = 0; step < 4; step++) {
      const time = PREROLL + (bar * 4 + step) * beat;
      if (step % 2 === 0) {
        const eightOh = step === 2 && bar % 2 === 1;
        if (eightOh) {
          addSweep(samples, sampleRate, time, 78, 42, 2.6, 0.9, false);
          truth.push(makeHit({ time, kind: "eightoh", strength: 1 }));
        } else {
          addSweep(samples, sampleRate, time, 150, 48, 16, 0.86, true);
          truth.push(makeHit({ time, kind: "kick", strength: 1 }));
        }
      } else {
        addTone(samples, sampleRate, time, 196, 0.12, 28, 0.22);
        addBurst(samples, sampleRate, time, snareBurst, 18, 0.62);
        truth.push(makeHit({ time, kind: "snare", strength: 1 }));
      }
      addBurst(samples, sampleRate, time, hatBurst, 70, 0.34);
      addBurst(samples, sampleRate, time + beat / 2, hatBurst, 55, 0.42);
      truth.push(makeHit({ time, kind: "hat", strength: 0.8 }));
      truth.push(makeHit({ time: time + beat / 2, kind: "hat", strength: 1 }));

      if (options.bass) {
        const bassTime = time + beat * 0.5;
        addPluck(samples, sampleRate, bassTime, 55, 0.2, 10, 0.48);
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak > 0) {
    const gain = 0.92 / peak;
    for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  }

  truth.sort((a, b) => a.time - b.time);
  return { samples, sampleRate, truth };
}
