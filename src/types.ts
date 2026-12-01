export type DrumKind = "kick" | "snare" | "hat" | "eightoh";

export interface Hit {
  id: string;
  time: number;
  kind: DrumKind;
  strength: number;
  edited?: boolean;
}

let seq = 1;

export function makeHit(partial: Omit<Hit, "id"> & { id?: string }): Hit {
  return {
    id: partial.id ?? `h${seq++}`,
    time: partial.time,
    kind: partial.kind,
    strength: partial.strength,
    edited: partial.edited,
  };
}
