# Downbeat

A local visualizer for your own beats. Drop a WAV, MP3, or M4A and a vertical night drive plays in time with the drums. The picture is 540×960, the shape of a phone story.

Audio stays on this machine. Playback is the full mix. Hit detection uses a drum stem separated locally, so the melody is not mistaken for hats. If the separator is not running, detection falls back to the mix and the page says so.

Video export is not built yet.

## Night Run

The canvas is a top-down four-lane street. The silver car follows the drums.

- **Hats** are bills. They drift across the lanes, and the car picks them up. The count sits in the top bar.
- **Kicks** are barricades that drift the other way. The car steers around one, and rams it when the lane is blocked.
- **Snares** are cars that cut across about two lanes.
- **808s** are not objects. An 808 lights the second lane, and the car gets a short trail while it is in that lane.

The road scrolls at a steady speed with the audio clock. The timeline under the canvas seeks, and you can drag, add, or delete hits.

**Load a demo beat** plays a synthetic kit with known hits, so you can see the drive without a file.

## Run

Python 3.11, ffmpeg, and ffprobe need to be on `PATH`.

```bash
python3.11 -m venv .venv
.venv/bin/pip install -r server/requirements.txt
npm install
npm run dev
```

- App: http://localhost:5173
- Drum separator: http://127.0.0.1:8787

`npm run dev` starts the app and the separator. The first launch downloads the drum model (about 80MB) and warms it up. If `.venv` is missing, only the app starts and the header reads "Stem server offline".

`npm run separate` starts the separator on its own. `npm run test:detect` scores hit detection against the demo beat.

Technical notes for working on the project live in [docs/PROJECT.md](docs/PROJECT.md).
