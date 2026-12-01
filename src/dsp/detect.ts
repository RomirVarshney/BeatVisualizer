import { clamp } from "../math";
import { makeHit, type DrumKind, type Hit } from "../types";
import { fft } from "./fft";

export interface DetectOptions {
  /** Higher keeps quieter, closer hits. 1 is the default. */
  sensitivity?: number;
  debug?: boolean;
}

const FFT_SIZE = 2048;
const HOP = 512;

interface Peak {
  frame: number;
  value: number;
  strength: number;
}

function makeHann(n: number): Float64Array {
  const window = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  return window;
}

function bandRange(lowHz: number, highHz: number, sampleRate: number): [number, number] {
  const hzPerBin = sampleRate / FFT_SIZE;
  const low = Math.max(1, Math.round(lowHz / hzPerBin));
  const high = Math.min(FFT_SIZE / 2 - 1, Math.round(highHz / hzPerBin));
  return [Math.min(low, high), Math.max(low, high)];
}

function sumMagnitude(re: Float64Array, im: Float64Array, low: number, high: number): number {
  let sum = 0;
  for (let bin = low; bin <= high; bin++) sum += Math.hypot(re[bin], im[bin]);
  return sum;
}

function enforceGap(peaks: Peak[], minFrames: number): Peak[] {
  const kept: Peak[] = [];
  for (const peak of peaks) {
    while (kept.length && peak.frame - kept[kept.length - 1].frame < minFrames) {
      if (peak.value > kept[kept.length - 1].value) kept.pop();
      else break;
    }
    if (!kept.length || peak.frame - kept[kept.length - 1].frame >= minFrames) kept.push(peak);
  }
  return kept;
}

function pickPeaks(
  flux: Float64Array,
  hopSec: number,
  minGapSec: number,
  windowFrames: number,
  sensitivity: number,
): Peak[] {
  const n = flux.length;
  if (n < 3) return [];
  const sorted = Float64Array.from(flux);
  sorted.sort();
  const max = sorted[n - 1] ?? 0;
  if (max <= 1e-6) return [];
  const floor = (max * 0.045) / sensitivity;
  const peaks: Peak[] = [];

  for (let i = 1; i < n - 1; i++) {
    const value = flux[i];
    if (value < flux[i - 1] || value <= flux[i + 1]) continue;
    if (value < floor) continue;

    let sum = 0;
    let sum2 = 0;
    let count = 0;
    const start = Math.max(0, i - windowFrames);
    const end = Math.min(n - 1, i + windowFrames);
    for (let j = start; j <= end; j++) {
      if (j === i) continue;
      const sample = flux[j];
      sum += sample;
      sum2 += sample * sample;
      count++;
    }
    const mean = count ? sum / count : 0;
    const variance = count ? Math.max(0, sum2 / count - mean * mean) : 0;
    const std = Math.sqrt(variance);
    const threshold =
      mean * (1.02 + 0.22 / sensitivity) + std * (1.15 / sensitivity) + floor * 0.25;
    if (value < threshold) continue;
    const strength = clamp((value / threshold - 1) / 2.2 + 0.42, 0.35, 1);
    peaks.push({ frame: i, value, strength });
  }

  return enforceGap(peaks, Math.max(1, Math.round(minGapSec / hopSec)));
}

/** The flux peak leads the audible attack by most of the analysis window. */
function onsetTime(frame: number, sampleRate: number): number {
  return (frame * HOP) / sampleRate + (FFT_SIZE / sampleRate) * 0.78;
}

function risingFlux(energy: Float64Array): Float64Array {
  const flux = new Float64Array(energy.length);
  let previous = 0;
  for (let i = 0; i < energy.length; i++) {
    const logEnergy = Math.log1p(energy[i]);
    flux[i] = Math.max(0, logEnergy - previous);
    previous = logEnergy;
  }
  return flux;
}

/**
 * Band energy flux: how much low, mid, and high energy rose since the previous frame.
 * A low onset that keeps ringing is an 808; a low onset that dies is a kick.
 * Returns null when a newer analysis has taken over.
 */
export async function detectDrums(
  samples: Float32Array,
  sampleRate: number,
  options: DetectOptions = {},
  onProgress?: (ratio: number) => void,
  shouldCancel?: () => boolean,
): Promise<Hit[] | null> {
  const sensitivity = clamp(options.sensitivity ?? 1, 0.45, 2.4);
  if (samples.length < FFT_SIZE) return [];

  const frameCount = Math.floor((samples.length - FFT_SIZE) / HOP) + 1;
  const kickEnergy = new Float64Array(frameCount);
  const snareBodyEnergy = new Float64Array(frameCount);
  const snareNoiseEnergy = new Float64Array(frameCount);
  const hatEnergy = new Float64Array(frameCount);

  const kickBand = bandRange(40, 140, sampleRate);
  const snareBodyBand = bandRange(180, 420, sampleRate);
  const snareNoiseBand = bandRange(1400, 4500, sampleRate);
  const hatBand = bandRange(7000, Math.min(16000, sampleRate * 0.45), sampleRate);

  const hann = makeHann(FFT_SIZE);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);

  for (let frame = 0; frame < frameCount; frame++) {
    const offset = frame * HOP;
    im.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) re[i] = samples[offset + i] * hann[i];
    fft(re, im);
    kickEnergy[frame] = sumMagnitude(re, im, kickBand[0], kickBand[1]);
    snareBodyEnergy[frame] = sumMagnitude(re, im, snareBodyBand[0], snareBodyBand[1]);
    snareNoiseEnergy[frame] = sumMagnitude(re, im, snareNoiseBand[0], snareNoiseBand[1]);
    hatEnergy[frame] = sumMagnitude(re, im, hatBand[0], hatBand[1]);

    if (frame % 480 === 0) {
      onProgress?.(frame / frameCount);
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (shouldCancel?.()) return null;
    }
  }

  if (shouldCancel?.()) return null;
  onProgress?.(1);

  const kickFlux = risingFlux(kickEnergy);
  const snareBodyFlux = risingFlux(snareBodyEnergy);
  const snareNoiseFlux = risingFlux(snareNoiseEnergy);
  const hatFluxRaw = risingFlux(hatEnergy);
  const snareFlux = new Float64Array(frameCount);
  const hatFlux = new Float64Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    const body = snareBodyFlux[i];
    const noise = snareNoiseFlux[i];
    // A snare moves the mid body. High noise alone is a hat, not a backbeat.
    snareFlux[i] = body < noise * 0.28 ? body * 0.35 : body * 0.62 + noise * 0.38;
    hatFlux[i] = Math.max(0, hatFluxRaw[i] - body * 0.45);
  }

  const hopSec = HOP / sampleRate;
  const kickPeaks = pickPeaks(kickFlux, hopSec, 0.07, 16, sensitivity).filter((peak) => {
    const mid = snareBodyFlux[peak.frame] + snareNoiseFlux[peak.frame];
    return peak.value > mid * 0.55;
  });
  const snarePeaks = pickPeaks(snareFlux, hopSec, 0.08, 14, sensitivity).filter((peak) => {
    const noise = snareNoiseFlux[peak.frame];
    return noise > kickFlux[peak.frame] * 0.72 && noise > hatFluxRaw[peak.frame] * 0.7;
  });
  const hatPeaks = pickPeaks(hatFlux, hopSec, 0.042, 6, sensitivity);

  if (options.debug) {
    console.log(
      `frames ${frameCount}  low ${kickPeaks.length}  snare ${snarePeaks.length}  hat ${hatPeaks.length}`,
    );
  }

  const eightOhStart = Math.round(0.12 / hopSec);
  const eightOhEnd = Math.round(0.3 / hopSec);
  const hits: Hit[] = [];

  for (const peak of kickPeaks) {
    let attack = 0;
    for (let k = peak.frame; k <= peak.frame + 2 && k < kickEnergy.length; k++) {
      attack = Math.max(attack, kickEnergy[k]);
    }
    let sustainSum = 0;
    let sustainCount = 0;
    for (let k = peak.frame + eightOhStart; k <= peak.frame + eightOhEnd && k < kickEnergy.length; k++) {
      sustainSum += kickEnergy[k];
      sustainCount++;
    }
    const sustain = sustainCount ? sustainSum / sustainCount : 0;
    const ratio = attack > 0 ? sustain / attack : 0;
    const kind: DrumKind = ratio > 0.38 && sustainCount >= 4 ? "eightoh" : "kick";
    hits.push(makeHit({ time: onsetTime(peak.frame, sampleRate), kind, strength: peak.strength }));
  }

  for (const peak of snarePeaks) {
    hits.push(makeHit({ time: onsetTime(peak.frame, sampleRate), kind: "snare", strength: peak.strength }));
  }
  for (const peak of hatPeaks) {
    hits.push(makeHit({ time: onsetTime(peak.frame, sampleRate), kind: "hat", strength: peak.strength }));
  }

  hits.sort((a, b) => a.time - b.time);
  return dropBleed(hits);
}

/** Drop a weak hat that is really the brightness of a snare a few milliseconds away. */
function dropBleed(hits: Hit[]): Hit[] {
  return hits.filter((hit) => {
    if (hit.kind !== "hat") return true;
    const snare = hits.find(
      (other) => other.kind === "snare" && Math.abs(other.time - hit.time) < 0.03,
    );
    if (!snare) return true;
    return hit.strength > snare.strength * 0.72;
  });
}
