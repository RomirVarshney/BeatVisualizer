import { useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { KIND_COLOR } from "../theme";
import type { DrumKind, Hit } from "../types";

interface TimelineProps {
  hits: Hit[];
  peaks: Float32Array | null;
  duration: number;
  selectedId: string | null;
  addKind: DrumKind | null;
  getTime: () => number;
  onSeek: (time: number) => void;
  onSelect: (id: string | null) => void;
  onMove: (id: string, time: number) => void;
  onAdd: (kind: DrumKind, time: number) => void;
}

export function Timeline({
  hits,
  peaks,
  duration,
  selectedId,
  addKind,
  getTime,
  onSeek,
  onSelect,
  onMove,
  onAdd,
}: TimelineProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const playedRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: string; moved: boolean } | null>(null);
  const scrubRef = useRef(false);

  useEffect(() => {
    const canvas = waveRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return;

    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(root.clientWidth * dpr));
      const height = Math.max(1, Math.round(root.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      if (!peaks || peaks.length === 0) return;
      ctx.fillStyle = "rgba(236, 234, 246, 0.22)";
      const mid = height / 2;
      const bar = width / peaks.length;
      for (let i = 0; i < peaks.length; i++) {
        const bh = Math.max(dpr, peaks[i] * height * 0.42);
        ctx.fillRect(i * bar, mid - bh, Math.max(dpr, bar - dpr * 0.35), bh * 2);
      }
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(root);
    return () => observer.disconnect();
  }, [peaks]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const span = duration > 0 ? Math.max(0, Math.min(1, getTime() / duration)) : 0;
      const pct = `${span * 100}%`;
      if (playheadRef.current) playheadRef.current.style.left = pct;
      if (playedRef.current) playedRef.current.style.width = pct;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [duration, getTime]);

  function timeAt(clientX: number): number {
    const root = rootRef.current;
    if (!root || duration <= 0) return 0;
    const rect = root.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * duration;
  }

  function markerAt(clientX: number): Hit | null {
    const root = rootRef.current;
    if (!root || duration <= 0) return null;
    const rect = root.getBoundingClientRect();
    let best: Hit | null = null;
    let bestDx = 12;
    for (const hit of hits) {
      const x = rect.left + (hit.time / duration) * rect.width;
      const dx = Math.abs(clientX - x);
      if (dx > 12) continue;
      const priority = hit.kind === "hat" ? 0 : hit.kind === "snare" ? 1 : 3;
      const score = dx - priority;
      if (!best || score < bestDx) {
        bestDx = score;
        best = hit;
      }
    }
    return best;
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (duration <= 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const marker = markerAt(event.clientX);
    if (marker && !addKind) {
      dragRef.current = { id: marker.id, moved: false };
      scrubRef.current = false;
      onSelect(marker.id);
      return;
    }
    dragRef.current = null;
    const time = timeAt(event.clientX);
    if (addKind) {
      scrubRef.current = false;
      onAdd(addKind, time);
      return;
    }
    scrubRef.current = true;
    onSeek(time);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const drag = dragRef.current;
    if (drag) {
      drag.moved = true;
      onMove(drag.id, timeAt(event.clientX));
      return;
    }
    if (scrubRef.current) onSeek(timeAt(event.clientX));
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    scrubRef.current = false;
  }

  return (
    <div
      ref={rootRef}
      className={addKind ? "timeline arm" : "timeline"}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="slider"
      aria-label="Beat timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration * 10) / 10}
      aria-valuenow={duration > 0 ? Math.round(getTime() * 10) / 10 : 0}
    >
      <canvas ref={waveRef} className="wave" />
      <div className="played" ref={playedRef} />
      {duration > 0 &&
        hits.map((hit) => (
          <span
            key={hit.id}
            className={hit.id === selectedId ? "marker selected" : "marker"}
            data-kind={hit.kind}
            style={{
              left: `${(hit.time / duration) * 100}%`,
              background: KIND_COLOR[hit.kind],
            }}
          />
        ))}
      <div className="playhead" ref={playheadRef} />
    </div>
  );
}
