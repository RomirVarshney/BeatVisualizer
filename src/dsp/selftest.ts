import { fft } from "./fft";
import { detectDrums } from "./detect";
import { makeDemoBeat } from "./demoBeat";
import { scoreDetection, type MatchReport } from "./score";
import type { DrumKind } from "../types";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function testFft(): void {
  const n = 1024;
  const sampleRate = 44100;
  const freq = 440;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate);
  fft(re, im);
  let maxBin = 0;
  let maxMag = 0;
  for (let bin = 1; bin < n / 2; bin++) {
    const mag = Math.hypot(re[bin], im[bin]);
    if (mag > maxMag) {
      maxMag = mag;
      maxBin = bin;
    }
  }
  const detected = (maxBin * sampleRate) / n;
  assert(Math.abs(detected - freq) < 30, `FFT peak at ${detected.toFixed(1)} Hz, expected ~${freq}`);
}

function recall(report: MatchReport, kind: DrumKind): number {
  const score = report.byKind[kind];
  return score.truth === 0 ? 1 : score.matched / score.truth;
}

function precisionOf(matched: number, detected: number): number {
  return detected === 0 ? 1 : matched / detected;
}

function family(
  report: MatchReport,
  kinds: DrumKind[],
  detectedCount: number,
): { recall: number; precision: number } {
  let truth = 0;
  let matched = 0;
  for (const kind of kinds) {
    truth += report.byKind[kind].truth;
    matched += report.byKind[kind].matched;
  }
  return { recall: truth === 0 ? 1 : matched / truth, precision: precisionOf(matched, detectedCount) };
}

async function testPattern(bpm: number, bars: number, bass: boolean, sampleRate = 44100): Promise<void> {
  const demo = makeDemoBeat(sampleRate, { bpm, bars, bass });
  const started = performance.now();
  const detected = await detectDrums(demo.samples, demo.sampleRate, { sensitivity: 1 });
  const elapsed = performance.now() - started;
  assert(detected !== null, "detection was cancelled");
  const report = scoreDetection(demo.truth, detected);
  const lowDetected = detected.filter((hit) => hit.kind === "kick" || hit.kind === "eightoh").length;
  const snareDetected = detected.filter((hit) => hit.kind === "snare").length;
  const hatDetected = detected.filter((hit) => hit.kind === "hat").length;
  const low = family(report, ["kick", "eightoh"], lowDetected);
  const snareRecall = recall(report, "snare");
  const hatRecall = recall(report, "hat");
  const snarePrecision = precisionOf(report.byKind.snare.matched, snareDetected);
  const hatPrecision = precisionOf(report.byKind.hat.matched, hatDetected);
  const eightExact =
    report.byKind.eightoh.truth === 0
      ? 1
      : report.byKind.eightoh.exact / report.byKind.eightoh.truth;

  console.log(
    [
      `${sampleRate}Hz ${bpm}bpm bars=${bars} bass=${bass} ${elapsed.toFixed(0)}ms`,
      `low recall ${(low.recall * 100).toFixed(0)}% precision ${(low.precision * 100).toFixed(0)}%`,
      `snare recall ${(snareRecall * 100).toFixed(0)}% precision ${(snarePrecision * 100).toFixed(0)}%`,
      `hat recall ${(hatRecall * 100).toFixed(0)}% precision ${(hatPrecision * 100).toFixed(0)}%`,
      `808 exact ${(eightExact * 100).toFixed(0)}%`,
      `timing kick ${report.byKind.kick.meanAbsMs.toFixed(1)}ms snare ${report.byKind.snare.meanAbsMs.toFixed(1)}ms hat ${report.byKind.hat.meanAbsMs.toFixed(1)}ms`,
      `false positives ${report.falsePositives}`,
    ].join("\n"),
  );

  const label = `${sampleRate}Hz ${bpm}bpm${bass ? " + bass" : ""}`;
  if (bass) {
    assert(low.recall >= 0.9, `${label} low recall ${low.recall.toFixed(2)}`);
    assert(snareRecall >= 0.85, `${label} snare recall ${snareRecall.toFixed(2)}`);
    assert(snarePrecision >= 0.8, `${label} snare precision ${snarePrecision.toFixed(2)}`);
    assert(hatRecall >= 0.8, `${label} hat recall ${hatRecall.toFixed(2)}`);
    assert(hatPrecision >= 0.75, `${label} hat precision ${hatPrecision.toFixed(2)}`);
    return;
  }
  assert(low.recall >= 0.9, `${label} low recall ${low.recall.toFixed(2)}`);
  assert(low.precision >= 0.85, `${label} low precision ${low.precision.toFixed(2)}`);
  assert(snareRecall >= 0.9, `${label} snare recall ${snareRecall.toFixed(2)}`);
  assert(snarePrecision >= 0.85, `${label} snare precision ${snarePrecision.toFixed(2)}`);
  assert(hatRecall >= 0.85, `${label} hat recall ${hatRecall.toFixed(2)}`);
  assert(hatPrecision >= 0.8, `${label} hat precision ${hatPrecision.toFixed(2)}`);
  assert(eightExact >= 0.75, `${label} 808 classification ${eightExact.toFixed(2)}`);
  assert(report.byKind.kick.meanAbsMs < 35, `${label} kick timing`);
  assert(report.byKind.snare.meanAbsMs < 35, `${label} snare timing`);
  assert(report.byKind.hat.meanAbsMs < 35, `${label} hat timing`);
}

async function testSilence(): Promise<void> {
  const hits = await detectDrums(new Float32Array(44100 * 2), 44100, { sensitivity: 1.4 });
  assert(hits !== null && hits.length === 0, `silence produced ${hits?.length ?? "null"} hits`);
}

async function main(): Promise<void> {
  testFft();
  await testSilence();
  await testPattern(100, 8, false);
  await testPattern(100, 4, false, 48000);
  await testPattern(140, 4, false);
  await testPattern(100, 4, true);
  console.log("detection self-test passed");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  throw error;
});
