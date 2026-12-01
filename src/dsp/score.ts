import type { DrumKind } from "../types";

export interface KindScore {
  truth: number;
  matched: number;
  exact: number;
  meanAbsMs: number;
}

export interface MatchReport {
  byKind: Record<DrumKind, KindScore>;
  falsePositives: number;
}

const KINDS: DrumKind[] = ["kick", "snare", "hat", "eightoh"];

function emptyScore(): KindScore {
  return { truth: 0, matched: 0, exact: 0, meanAbsMs: 0 };
}

function compatible(expected: DrumKind, actual: DrumKind): boolean {
  if (expected === actual) return true;
  const low = (kind: DrumKind) => kind === "kick" || kind === "eightoh";
  return low(expected) && low(actual);
}

export function scoreDetection(
  truth: { time: number; kind: DrumKind }[],
  detected: { time: number; kind: DrumKind }[],
  windowSec = 0.05,
): MatchReport {
  const byKind = {
    kick: emptyScore(),
    snare: emptyScore(),
    hat: emptyScore(),
    eightoh: emptyScore(),
  } satisfies Record<DrumKind, KindScore>;
  const used = new Set<number>();

  for (const kind of KINDS) {
    const expected = truth.filter((hit) => hit.kind === kind);
    let absSum = 0;
    for (const hit of expected) {
      let best = -1;
      let bestDt = windowSec + 1e-9;
      for (let i = 0; i < detected.length; i++) {
        if (used.has(i) || !compatible(kind, detected[i].kind)) continue;
        const dt = Math.abs(detected[i].time - hit.time);
        if (dt <= bestDt) {
          bestDt = dt;
          best = i;
        }
      }
      if (best >= 0) {
        used.add(best);
        byKind[kind].matched += 1;
        if (detected[best].kind === kind) byKind[kind].exact += 1;
        absSum += bestDt;
      }
    }
    byKind[kind].truth = expected.length;
    byKind[kind].meanAbsMs = byKind[kind].matched ? (absSum / byKind[kind].matched) * 1000 : 0;
  }

  return { byKind, falsePositives: detected.length - used.size };
}

export function formatReport(report: MatchReport): string {
  const part = (label: string, kind: DrumKind) => {
    const score = report.byKind[kind];
    return `${label} ${score.exact}/${score.truth}`;
  };
  return `Checked against the demo: ${part("kicks", "kick")} · ${part("808s", "eightoh")} · ${part("snares", "snare")} · ${part("hats", "hat")}`;
}
