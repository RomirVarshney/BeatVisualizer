import { useEffect, useRef } from "react";
import { VIEW_H, VIEW_W, renderFrame } from "../game/render";
import type { Hit } from "../types";

interface Overlay {
  title: string;
  detail?: string;
  progress?: number;
  busy?: boolean;
}

interface StageProps {
  hits: Hit[];
  hasTrack: boolean;
  duration: number;
  getTime: () => number;
  overlay: Overlay | null;
}

export function Stage({ hits, hasTrack, duration, getTime, overlay }: StageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitsRef = useRef(hits);
  const hasTrackRef = useRef(hasTrack);
  const durationRef = useRef(duration);
  const getTimeRef = useRef(getTime);
  hitsRef.current = hits;
  hasTrackRef.current = hasTrack;
  durationRef.current = duration;
  getTimeRef.current = getTime;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let alive = true;
    let raf = 0;

    const frame = () => {
      if (!alive) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (rect.width > 2 && rect.height > 2) {
        ctx.setTransform(width / VIEW_W, 0, 0, height / VIEW_H, 0, 0);
        const time = hasTrackRef.current ? getTimeRef.current() : (performance.now() / 1000) * 0.35;
        renderFrame(ctx, time, hitsRef.current, {
          showHud: hasTrackRef.current,
          duration: durationRef.current,
        });
      }
      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="phone">
      <canvas ref={canvasRef} role="img" aria-label="Night Run, a four-lane night drive. Hat cash and kick barricades drift across the lanes, snares cut across, and the 808 lane gives a push." />
      {overlay && (
        <div className="overlay">
          <div>
            <p className="overlay-title">{overlay.title}</p>
            {overlay.detail && <p className="overlay-detail">{overlay.detail}</p>}
            {overlay.busy ? (
              <div className="meter busy" aria-hidden="true">
                <span />
              </div>
            ) : (
              overlay.progress !== undefined && (
                <div className="meter" aria-hidden="true">
                  <span style={{ width: `${Math.round(overlay.progress * 100)}%` }} />
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
