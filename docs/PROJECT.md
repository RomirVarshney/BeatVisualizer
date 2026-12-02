# Downbeat

Personal beat-to-video tool. Drop a WAV, MP3, or M4A. Drum hits are detected on this machine and drive a vertical game. Playback is always the full mix, so the picture and the audio stay the original beat. The app is for posting the user's own beats. It is not a copy of Latir: do not copy that product's art, characters, names, or sprites.

Video export (MP4) is not built yet.

## Run

```bash
# Python 3.11. ffmpeg and ffprobe must be on PATH.
python3.11 -m venv .venv
.venv/bin/pip install -r server/requirements.txt
npm install
npm run dev
```

- App: http://localhost:5173
- Drum separator: http://127.0.0.1:8787
- `npm run dev` starts both (`scripts/dev.mjs`). If `.venv` is missing, only Vite starts and the header reads "Stem server offline".
- `npm run separate` starts the separator alone.
- `npm run test:detect` scores the detector against the synthetic demo beat.
- `npm run build` is `tsc --noEmit` then Vite. `noUnusedLocals` is on.

First separator launch downloads htdemucs (~80MB) into the PyTorch cache and warms up on MPS, then CPU. Audio never leaves the machine. The browser talks to loopback only. Vite ignores `.venv` so installs do not reload the page.

## Layout

```
README.md                   what the visualizer is and how to run it
src/App.tsx                 transport, file load, hit editor, separator status
src/components/Stage.tsx    540×960 canvas, rAF, calls renderFrame
src/components/Timeline.tsx waveform of the full mix, hit markers
src/game/render.ts          Night Run driving scene
src/theme.ts                drum colors and the "how a hit fires" copy
src/dsp/detect.ts           drum hit detector
src/dsp/fft.ts              in-place radix-2 FFT
src/dsp/demoBeat.ts         synthetic beat with ground-truth hits
src/dsp/score.ts            match detected hits to truth
src/dsp/bpm.ts              BPM from low hits
src/dsp/selftest.ts         npm run test:detect
src/audio/separate.ts       client for the local separator
src/audio/buffer.ts         mix to mono, buffer from samples
server/separate.py          HTTP on 127.0.0.1:8787
server/drums.py             Demucs htdemucs, drums source only
scripts/dev.mjs             Vite + separator
```

`Hit` lives in `src/types.ts`: `id`, `time` (seconds), `kind` (`kick | snare | hat | eightoh`), `strength`, optional `edited`. Hits stay sorted by time.

## Load path

1. `loadFile` decodes the file for playback and keeps that buffer.
2. It POSTs the original bytes to `/separate`.
3. The returned drum WAV is decoded. `samplesRef` / `sampleRateRef` become the mono drum stem. The timeline waveform stays the full mix.
4. `detectDrums` runs on the stem. Re-detect and the sensitivity slider reuse that stem. They do not call Demucs again.
5. If the separator is down or separation throws, the mix is detected instead and a note says melody can still look like hats.
6. The demo beat skips separation. It is already drums and has ground truth, shown as a score line.
7. A newer load or Clear bumps `loadGenRef` so an in-flight separate is dropped.

Hit times are in seconds, so a 44.1 kHz stem still lines up with a 48 kHz mix.

## Separator

`GET /health` → `{ ready, device, model, error }`. `POST /separate` with the raw file and `X-Filename` (percent-encoded). Max 80MB. Response is a WAV of the drums stem.

`server/drums.py` loads `htdemucs` (override with `DEMUCS_MODEL`, device with `DEMUCS_DEVICE`). It reads stream 0 via `AudioFile.read(streams=0, ...)`, because the default slice return is `(streams, channels, time)` and `apply_model` needs `(batch, channels, time)`. Inference uses `shifts=1`, `split=True`, `overlap=0.25`. A GPU `RuntimeError` retries once on CPU. Numpy must be installed. Demucs does not pull it in on its own.

## Detector

`src/dsp/detect.ts`. FFT 2048, hop 512, Hann window. Bands: kick 40–140 Hz, snare body 180–420 plus noise 1400–4500, hats 7000–16000. Half-wave log-energy flux, then a peak picker. Onset time is `frame * hop / sr + 0.78 * window / sr` (the window center was early).

A kick is kept when its flux beats the snare bands. A snare is kept when its noise beats the kick and the hat. A low onset that keeps ringing (~0.12–0.30s, ratio > 0.38) is an 808. Weak hats within 30ms of a louder snare are dropped. Minimum gaps are about 70ms kick, 80ms snare, 42ms hat. Sensitivity scales the peak floor.

The detector was tuned on `makeDemoBeat` until that beat scores clean (kicks 12/12, 808s 4/4, snares 16/16, hats 64/64 at 100 BPM). Do not regress `npm run test:detect`. The bass stress case is allowed to have extra low onsets. It checks recall and snare precision, not kick precision.

## Night Run

`renderFrame(ctx, timeSeconds, hits, { showHud, duration })` draws a 540×960 top-down road. `Stage` scales the canvas to the phone and passes the audio clock. With no track loaded, `time` is a slow idle clock and `showHud` is false.

The road scrolls at a constant `BASE_SPEED` of 340 px per second of audio. A hit's road position is `time * BASE_SPEED`. Scroll speed does not jump to separate objects. Sidewalks, dashes, the crosswalk, and the 808 chevrons all use that same road phase. The chevron phase is not multiplied by the 808 envelope.

Hats, kicks, and snares each slide from a start lane into a landing lane over the last 300px of approach. Hats walk through the four lanes and drift one lane as they arrive. Kicks are barricades and drift the other way. Snares cut across about two lanes. An 808 is not an object. It lights the second lane for a bit under a second. If the car is in that lane, a trail eases in behind it. The car itself does not jump forward.

Lanes are chosen in road order: all bills first, then barricades, then snare cuts. Two objects within 78px of road do not share either end of their slide, so a bill and a barricade do not land on the same spot. The later object yields.

The silver car steers toward the lane the nearest uncollected bill is in right now, and toward that bill's x when the lane is open. A lane counts as closed only when a barricade or snare sprite is actually in it, within about 130px ahead. The car will not cut through a closed lane to reach a bill. If the lane it is in is closed, it takes the nearest open one. Lateral speed is capped at 640 px/s, so a lane change takes about a sixth of a second. `steerX` snaps only when the clock jumps by more than a quarter second, or backward by more than 50ms.

The car collects a bill by overlapping it, in whichever lane the bill is in. The count in the top bar is how many bills have been taken. Any backward seek drops bills collected after the new time. A new track resets the count. Overlapping a barricade or a snare shoves that sprite away from the car, flashes the player, and shakes the road. The title, cash count, and drum keys stay still.

The top bar is a hit waveform titled "NIGHT RUN", with the cash count on the right once a track is loaded. The bottom row is the four drum keys. A thin progress line is the playhead. The purple tick at the top of the second lane marks the 808 boost. The other lane ticks are neutral, because cash and barricades are not pinned to one lane.

## Editor

The timeline seeks, selects, drags, and inserts hits. Add-kind arms a click on the timeline. Delete and drag mark the track dirty and clear the demo score. Re-detect discards edits and runs the detector again on the current analysis buffer.

## Constraints for later work

- Keep audio on this machine. Do not send the beat to a remote separator.
- Playback stays the full mix. Detection stays on the drum stem when one exists.
- Visuals are original. The road is a top-down night street inspired by that genre, not Latir's sprites or copy.
- Verify UI changes in the browser: load the demo, press play, and check the canvas, not just a still of the page.
- Update this file in the same change when behavior, ports, commands, or file responsibilities change.
