import type { DrumKind } from "./types";

export const KIND_COLOR: Record<DrumKind, string> = {
  kick: "#ff5a3c",
  snare: "#ffc857",
  hat: "#3ee0c5",
  eightoh: "#c084fc",
};

export const KIND_META: Record<DrumKind, { label: string; verb: string; blurb: string }> = {
  kick: { label: "Kick", verb: "Lance", blurb: "A heavy bolt shatters the shard." },
  eightoh: { label: "808", verb: "Shockwave", blurb: "A long low hit throws a wide ring." },
  snare: { label: "Snare", verb: "Slash", blurb: "A crack splits the lane." },
  hat: { label: "Hat", verb: "Sparks", blurb: "Short ticks spray sparks." },
};

export const KIND_ORDER: DrumKind[] = ["kick", "eightoh", "snare", "hat"];
