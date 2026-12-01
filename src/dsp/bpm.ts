import type { Hit } from "../types";

/** Rough tempo from the spacing of low-end hits. */
export function estimateBpm(hits: Hit[]): number | null {
  const lows = hits.filter((hit) => hit.kind === "kick" || hit.kind === "eightoh");
  if (lows.length < 4) return null;
  const intervals: number[] = [];
  for (let i = 1; i < lows.length; i++) {
    const dt = lows[i].time - lows[i - 1].time;
    if (dt >= 0.22 && dt <= 1.4) intervals.push(dt);
  }
  if (intervals.length < 3) return null;
  intervals.sort((a, b) => a - b);
  const median = intervals[intervals.length >> 1];
  let bpm = 60 / median;
  while (bpm < 72) bpm *= 2;
  while (bpm > 185) bpm /= 2;
  return Math.round(bpm);
}
