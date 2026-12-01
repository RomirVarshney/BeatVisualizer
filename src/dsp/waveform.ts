export function waveformPeaks(samples: Float32Array, buckets: number): Float32Array {
  const out = new Float32Array(buckets);
  if (samples.length === 0 || buckets <= 0) return out;
  const size = samples.length / buckets;
  for (let i = 0; i < buckets; i++) {
    const start = Math.floor(i * size);
    const end = Math.max(start + 1, Math.floor((i + 1) * size));
    const step = Math.max(1, Math.floor((end - start) / 48));
    let peak = 0;
    for (let j = start; j < end && j < samples.length; j += step) {
      const value = Math.abs(samples[j]);
      if (value > peak) peak = value;
    }
    out[i] = peak;
  }
  return out;
}
