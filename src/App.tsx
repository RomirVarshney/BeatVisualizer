import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bufferFromSamples, mixToMono } from "./audio/buffer";
import { separateDrums, separatorStatus, waitForSeparator } from "./audio/separate";
import { Stage } from "./components/Stage";
import { Timeline } from "./components/Timeline";
import { estimateBpm } from "./dsp/bpm";
import { makeDemoBeat } from "./dsp/demoBeat";
import { detectDrums } from "./dsp/detect";
import { formatReport, scoreDetection } from "./dsp/score";
import { waveformPeaks } from "./dsp/waveform";
import { formatTime } from "./format";
import { clamp } from "./math";
import { KIND_COLOR, KIND_META, KIND_ORDER } from "./theme";
import { makeHit, type DrumKind, type Hit } from "./types";

interface Clock {
  ctx: AudioContext | null;
  startedAt: number;
  offset: number;
  playing: boolean;
  pausedAt: number;
  duration: number;
}

const MAX_BYTES = 80 * 1024 * 1024;

type AnalysisSource = "drums" | "mix" | "demo";

export function App() {
  const [trackName, setTrackName] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [hits, setHits] = useState<Hit[]>([]);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [separating, setSeparating] = useState(false);
  const [separator, setSeparator] = useState<"offline" | "loading" | "ready">("loading");
  const [analysisSource, setAnalysisSource] = useState<AnalysisSource | null>(null);
  const [stemNote, setStemNote] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sensitivity, setSensitivity] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addKind, setAddKind] = useState<DrumKind | null>(null);
  const [hasTrack, setHasTrack] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [trackGen, setTrackGen] = useState(0);
  const [redetectNonce, setRedetectNonce] = useState(0);

  const bufferRef = useRef<AudioBuffer | null>(null);
  const samplesRef = useRef<Float32Array | null>(null);
  const sampleRateRef = useRef(0);
  const gainRef = useRef<GainNode | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const tokenRef = useRef(0);
  const detectGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const previewPendingRef = useRef(false);
  const truthRef = useRef<{ time: number; kind: DrumKind }[] | null>(null);
  const volumeRef = useRef(volume);
  const durationRef = useRef(duration);
  const dragDepth = useRef(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const clockEl = useRef<HTMLSpanElement | null>(null);
  const lastLoad = useRef<{ name: string; size: number; at: number } | null>(null);
  const clockRef = useRef<Clock>({
    ctx: null,
    startedAt: 0,
    offset: 0,
    playing: false,
    pausedAt: 0,
    duration: 0,
  });

  volumeRef.current = volume;
  durationRef.current = duration;

  const getTime = useCallback(() => {
    const clock = clockRef.current;
    if (!clock.playing || !clock.ctx) return clock.pausedAt;
    const now = clock.ctx.currentTime - clock.startedAt + clock.offset;
    return Math.min(clock.duration, Math.max(0, now));
  }, []);

  const ensureCtx = useCallback(() => {
    const existing = clockRef.current.ctx;
    if (existing) return existing;
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.gain.value = volumeRef.current;
    gain.connect(ctx.destination);
    gainRef.current = gain;
    clockRef.current.ctx = ctx;
    return ctx;
  }, []);

  const stopSource = useCallback(() => {
    tokenRef.current += 1;
    const source = sourceRef.current;
    sourceRef.current = null;
    if (!source) return;
    try {
      source.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const startAt = useCallback(
    (offset: number) => {
      const buffer = bufferRef.current;
      const gain = gainRef.current;
      const ctx = clockRef.current.ctx;
      if (!buffer || !gain || !ctx) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      const token = ++tokenRef.current;
      source.onended = () => {
        if (tokenRef.current !== token) return;
        clockRef.current.playing = false;
        clockRef.current.pausedAt = clockRef.current.duration;
        setPlaying(false);
      };
      const off = Math.max(0, Math.min(offset, Math.max(0, buffer.duration - 0.02)));
      const now = ctx.currentTime;
      source.start(now, off);
      sourceRef.current = source;
      clockRef.current.startedAt = now;
      clockRef.current.offset = off;
      clockRef.current.pausedAt = off;
      clockRef.current.playing = true;
      setPlaying(true);
    },
    [],
  );

  const seek = useCallback(
    (time: number) => {
      if (!bufferRef.current) return;
      previewPendingRef.current = false;
      const next = clamp(time, 0, durationRef.current);
      const wasPlaying = clockRef.current.playing;
      clockRef.current.playing = false;
      clockRef.current.pausedAt = next;
      stopSource();
      if (wasPlaying) startAt(next);
    },
    [startAt, stopSource],
  );

  const togglePlay = useCallback(async () => {
    if (!bufferRef.current) return;
    previewPendingRef.current = false;
    const ctx = ensureCtx();
    await ctx.resume();
    if (!bufferRef.current) return;
    if (clockRef.current.playing) {
      clockRef.current.pausedAt = getTime();
      clockRef.current.playing = false;
      stopSource();
      setPlaying(false);
      return;
    }
    let start = clockRef.current.pausedAt;
    if (start >= clockRef.current.duration - 0.05) start = 0;
    startAt(start);
  }, [ensureCtx, getTime, startAt, stopSource]);

  const toggleRef = useRef(togglePlay);
  const seekRef = useRef(seek);
  const deleteRef = useRef<() => void>(() => {});
  toggleRef.current = togglePlay;
  seekRef.current = seek;

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (clockEl.current) clockEl.current.textContent = formatTime(getTime());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getTime]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const status = await separatorStatus();
      if (!alive) return;
      if (!status) setSeparator("offline");
      else if (status.ready) setSeparator("ready");
      else setSeparator("loading");
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (trackGen === 0) return;
    if (dirty) {
      setDetecting(false);
      return;
    }
    const samples = samplesRef.current;
    const sampleRate = sampleRateRef.current;
    if (!samples || !sampleRate) return;

    const gen = ++detectGenRef.current;
    const preview = previewPendingRef.current;
    const truth = truthRef.current;
    setDetecting(true);
    setProgress(0);
    setError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await detectDrums(
            samples,
            sampleRate,
            { sensitivity },
            (ratio) => {
              if (detectGenRef.current === gen) setProgress(ratio);
            },
            () => detectGenRef.current !== gen,
          );
          if (!next || detectGenRef.current !== gen) return;
          setHits(next);
          setSelectedId(null);
          setReport(truth ? formatReport(scoreDetection(truth, next)) : null);
          if (preview && next[0] && !clockRef.current.playing) {
            clockRef.current.pausedAt = Math.max(0, next[0].time - 0.28);
          }
          previewPendingRef.current = false;
        } catch (err) {
          if (detectGenRef.current !== gen) return;
          setError(err instanceof Error ? err.message : "Detection failed");
        } finally {
          if (detectGenRef.current === gen) setDetecting(false);
        }
      })();
    }, 80);

    return () => {
      window.clearTimeout(timer);
      detectGenRef.current += 1;
    };
  }, [trackGen, sensitivity, dirty, redetectNonce]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (event.code === "Space") {
        event.preventDefault();
        void toggleRef.current();
      } else if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
        if (!bufferRef.current) return;
        event.preventDefault();
        const step = event.shiftKey ? 5 : 1;
        const dir = event.code === "ArrowLeft" ? -1 : 1;
        seekRef.current(getTime() + dir * step);
      } else if (event.code === "Backspace" || event.code === "Delete") {
        deleteRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [getTime]);

  function beginTrack(
    buffer: AudioBuffer,
    name: string,
    truth: { time: number; kind: DrumKind }[] | null,
    source: AnalysisSource,
    analysisSamples?: Float32Array,
    analysisRate?: number,
    note: string | null = null,
  ) {
    stopSource();
    clockRef.current.playing = false;
    clockRef.current.pausedAt = 0;
    clockRef.current.offset = 0;
    clockRef.current.duration = buffer.duration;
    setPlaying(false);
    bufferRef.current = buffer;
    const playback = mixToMono(buffer);
    samplesRef.current = analysisSamples ?? playback;
    sampleRateRef.current = analysisRate ?? buffer.sampleRate;
    truthRef.current = truth;
    previewPendingRef.current = true;
    setHasTrack(true);
    setTrackName(name);
    setDuration(buffer.duration);
    setPeaks(waveformPeaks(playback, 520));
    setHits([]);
    setReport(null);
    setDirty(false);
    setSelectedId(null);
    setAddKind(null);
    setError(null);
    setStemNote(note);
    setAnalysisSource(source);
    setTrackGen((n) => n + 1);
  }

  async function loadFile(file: File) {
    const now = performance.now();
    const previous = lastLoad.current;
    if (previous && previous.name === file.name && previous.size === file.size && now - previous.at < 600) {
      return;
    }
    lastLoad.current = { name: file.name, size: file.size, at: now };
    if (fileRef.current) fileRef.current.value = "";
    if (file.size > MAX_BYTES) {
      setError("That file is over 80MB. Export a shorter mix and try again.");
      return;
    }
    const my = ++loadGenRef.current;
    setError(null);
    setStemNote(null);
    setSeparating(true);
    const ctx = ensureCtx();
    let audio: AudioBuffer | null = null;
    try {
      await ctx.resume();
      try {
        const bytes = await file.arrayBuffer();
        audio = await ctx.decodeAudioData(bytes.slice(0));
      } catch {
        if (loadGenRef.current === my) setError("Couldn't read that file. Use WAV, MP3, or M4A.");
        return;
      }
      if (loadGenRef.current !== my) return;
      const stem = await isolateDrums(file);
      if (loadGenRef.current !== my) return;
      if (!stem) {
        beginTrack(
          audio,
          file.name,
          null,
          "mix",
          undefined,
          undefined,
          "Drum separation isn't running, so the melody can still look like hats.",
        );
        return;
      }
      const drums = await ctx.decodeAudioData(stem);
      if (loadGenRef.current !== my) return;
      beginTrack(audio, file.name, null, "drums", mixToMono(drums), drums.sampleRate);
    } catch (err) {
      if (loadGenRef.current !== my) return;
      const message = err instanceof Error ? err.message : "Drum separation failed";
      if (audio) beginTrack(audio, file.name, null, "mix", undefined, undefined, message);
      else setError(message);
    } finally {
      if (loadGenRef.current === my) setSeparating(false);
    }
  }

  async function isolateDrums(file: File): Promise<ArrayBuffer | null> {
    const current = await separatorStatus();
    if (current?.error) throw new Error(current.error);
    const ready = current?.ready ? current : await waitForSeparator(current ? 180000 : 2000);
    if (!ready?.ready) return null;
    return separateDrums(file);
  }

  async function loadDemo() {
    loadGenRef.current += 1;
    setSeparating(false);
    setError(null);
    const ctx = ensureCtx();
    await ctx.resume();
    const demo = makeDemoBeat(ctx.sampleRate, { bpm: 100, bars: 8 });
    beginTrack(bufferFromSamples(ctx, demo.samples, ctx.sampleRate), "Demo beat", demo.truth, "demo");
  }

  function clearTrack() {
    loadGenRef.current += 1;
    stopSource();
    detectGenRef.current += 1;
    bufferRef.current = null;
    samplesRef.current = null;
    truthRef.current = null;
    clockRef.current.playing = false;
    clockRef.current.pausedAt = 0;
    clockRef.current.duration = 0;
    setPlaying(false);
    setHasTrack(false);
    setTrackName(null);
    setDuration(0);
    setHits([]);
    setPeaks(null);
    setReport(null);
    setDirty(false);
    setSelectedId(null);
    setAddKind(null);
    setDetecting(false);
    setSeparating(false);
    setAnalysisSource(null);
    setStemNote(null);
    setError(null);
  }

  function deleteSelected() {
    if (!selectedId) return;
    setHits((prev) => prev.filter((hit) => hit.id !== selectedId));
    setSelectedId(null);
    setDirty(true);
    setReport(null);
  }
  deleteRef.current = deleteSelected;

  function moveHit(id: string, time: number) {
    setHits((prev) => {
      const next = prev.map((hit) =>
        hit.id === id ? { ...hit, time: clamp(time, 0, durationRef.current), edited: true } : hit,
      );
      next.sort((a, b) => a.time - b.time);
      return next;
    });
    setDirty(true);
    setReport(null);
  }

  function addHit(kind: DrumKind, time: number) {
    const hit = makeHit({
      kind,
      time: clamp(time, 0, durationRef.current),
      strength: 0.85,
      edited: true,
    });
    setHits((prev) => [...prev, hit].sort((a, b) => a.time - b.time));
    setSelectedId(hit.id);
    setDirty(true);
    setReport(null);
  }

  function onVolume(value: number) {
    volumeRef.current = value;
    setVolume(value);
    if (gainRef.current) gainRef.current.gain.value = value;
  }

  const counts = useMemo(() => {
    const tally = { kick: 0, snare: 0, hat: 0, eightoh: 0 };
    for (const hit of hits) tally[hit.kind] += 1;
    return tally;
  }, [hits]);
  const bpm = useMemo(() => estimateBpm(hits), [hits]);
  const busy = separating || detecting;
  const status = error ? "error" : separating ? "separating" : detecting ? "detecting" : hasTrack ? "ready" : "idle";
  const separatorLabel =
    separator === "ready" ? "Drum stem on this Mac" : separator === "loading" ? "Loading drum model" : "Stem server offline";

  let overlay: { title: string; detail?: string; progress?: number; busy?: boolean } | null = null;
  if (separating) {
    overlay = {
      title: "Pulling the drums out",
      detail: "The melody stays in the audio. Only the kit is scanned.",
      busy: true,
    };
  } else if (detecting) {
    overlay = {
      title: "Finding the hits",
      detail: analysisSource === "drums" ? "Reading the drum stem." : "Listening to the mix.",
      progress,
    };
  } else if (!hasTrack) {
    overlay = { title: "Drop a beat", detail: "Hats are cash that drifts across the lanes. Kicks are barricades." };
  }

  return (
    <div
      className={dragOver ? "app over" : "app"}
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepth.current += 1;
        setDragOver(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        const file = event.dataTransfer.files?.[0];
        if (file) void loadFile(file);
      }}
    >
      <p className="status" role="status" data-status={status}>
        {error ??
          (separating ? "Pulling the drums out" : detecting ? "Finding the hits" : hasTrack ? "Ready" : "Waiting for a beat")}
      </p>
      <header className="header">
        <div className="header-inner">
          <div className="brand">
            <span className="mark" aria-hidden="true" />
            <div>
              <h1>Downbeat</h1>
              <p className="tag">Drop a beat. Cash and barricades drift across the lanes.</p>
            </div>
          </div>
          <p className="private">{separatorLabel}</p>
        </div>
      </header>
      <main className="workspace">
        <section className="panel">
          <label className={dragOver ? "drop over" : "drop"}>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,.wav,.mp3,.mpeg,.mp4,.m4a,.aac,.ogg,.flac"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void loadFile(file);
              }}
            />
            <span className="drop-title">Drop a beat, or click to browse</span>
            <span className="drop-sub">WAV, MP3, or M4A. The drum stem is separated on this Mac.</span>
          </label>
          <div className="row">
            <button className="primary" type="button" onClick={() => void loadDemo()}>
              Load a demo beat
            </button>
            {hasTrack && (
              <button type="button" onClick={clearTrack}>
                Clear
              </button>
            )}
          </div>
          {trackName && (
            <p className="track">
              {trackName}
              {dirty ? " · edited" : ""}
            </p>
          )}
          {analysisSource === "drums" && !dirty && (
            <p className="report">Hits come from the drum stem. Playback is the full beat.</p>
          )}
          {stemNote && <p className="error">{stemNote}</p>}
          {error && <p className="error">{error}</p>}

          <p className="label">Playback</p>
          <div className="transport">
            <button type="button" className="primary" disabled={!hasTrack || busy} onClick={() => void togglePlay()}>
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              disabled={!hasTrack}
              onClick={() => {
                clockRef.current.playing = false;
                clockRef.current.pausedAt = 0;
                previewPendingRef.current = false;
                stopSource();
                setPlaying(false);
              }}
            >
              Stop
            </button>
            <span className="clock">
              <b ref={clockEl} /> / {formatTime(duration)}
            </span>
          </div>
          <label className="slider">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              aria-label="Volume"
              onChange={(event) => onVolume(Number(event.target.value))}
            />
            <span>{Math.round(volume * 100)}%</span>
          </label>

          <p className="label">Detection</p>
          <label className="slider">
            <input
              type="range"
              min={0.6}
              max={1.8}
              step={0.05}
              value={sensitivity}
              disabled={busy}
              aria-label="Detection sensitivity"
              onChange={(event) => setSensitivity(Number(event.target.value))}
            />
            <span>{sensitivity.toFixed(2)}</span>
          </label>
          <div className="row">
            <button
              type="button"
              disabled={!hasTrack || busy}
              onClick={() => {
                setDirty(false);
                setRedetectNonce((n) => n + 1);
              }}
            >
              {dirty ? "Re-detect and discard edits" : "Re-detect"}
            </button>
          </div>
          <ul className="stats">
            {KIND_ORDER.map((kind) => (
              <li key={kind} data-kind={kind} data-count={counts[kind]}>
                <i className="swatch" style={{ background: KIND_COLOR[kind] }} aria-hidden="true" />
                <span>{KIND_META[kind].label}</span>
                <b>{counts[kind]}</b>
              </li>
            ))}
          </ul>
          {bpm !== null && <p className="bpm">About {bpm} BPM from the low hits</p>}
          {report && <p className="report">{report}</p>}

          <p className="label">Hit editor</p>
          <div className="kinds">
            {KIND_ORDER.map((kind) => (
              <button
                key={kind}
                type="button"
                className="kind"
                style={{ ["--kind" as string]: KIND_COLOR[kind] }}
                aria-pressed={addKind === kind}
                disabled={!hasTrack || busy}
                onClick={() => setAddKind((current) => (current === kind ? null : kind))}
              >
                Add {KIND_META[kind].label}
              </button>
            ))}
            <button type="button" disabled={!selectedId} onClick={deleteSelected}>
              Delete
            </button>
          </div>
          <p className="hint">
            {addKind
              ? `Click the timeline to place a ${KIND_META[addKind].label.toLowerCase()}.`
              : "Drag a marker to move it. Delete removes the selected hit. Space plays."}
          </p>

          <p className="label">How a hit fires</p>
          <ul className="legend">
            {KIND_ORDER.map((kind) => (
              <li key={kind}>
                <i className="swatch" style={{ background: KIND_COLOR[kind] }} aria-hidden="true" />
                <div>
                  <strong>
                    {KIND_META[kind].label} · {KIND_META[kind].verb}
                  </strong>
                  <p>{KIND_META[kind].blurb}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="stage-col">
          <Stage hits={hits} hasTrack={hasTrack} duration={duration} getTime={getTime} overlay={overlay} />
          <Timeline
            hits={hits}
            peaks={peaks}
            duration={duration}
            selectedId={selectedId}
            addKind={addKind}
            getTime={getTime}
            onSeek={seek}
            onSelect={setSelectedId}
            onMove={moveHit}
            onAdd={addHit}
          />
        </section>
      </main>
    </div>
  );
}
