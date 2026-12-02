import type { DrumKind } from "./types";

export const KIND_COLOR: Record<DrumKind, string> = {
  kick: "#ff5a3c",
  snare: "#ffc857",
  hat: "#3ee0c5",
  eightoh: "#c084fc",
};

export const KIND_META: Record<DrumKind, { label: string; verb: string; blurb: string }> = {
  kick: { label: "Kick", verb: "Barricade", blurb: "Kicks are barricades that drift across the lanes. The car rams one when it is in the way." },
  eightoh: { label: "808", verb: "Boost", blurb: "An 808 lights the second lane and pushes the car while the note holds." },
  snare: { label: "Snare", verb: "Cut", blurb: "Snares cut across two lanes. The car slips into a lane they are not in." },
  hat: { label: "Hat", verb: "Cash", blurb: "Hats are bills that drift across the lanes. The car picks them up." },
};

export const KIND_ORDER: DrumKind[] = ["kick", "eightoh", "snare", "hat"];
