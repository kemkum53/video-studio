# video-studio

Local video studio: projects, a frame-accurate player, scenes and a multi-track
timeline in the browser. Video engines (HyperFrames, Remotion, ...) sit behind
adapters; the web UI only knows the engine-neutral contract in `shared/contract.ts`.

## Run

```
npm install
npm run dev:server   # API on http://127.0.0.1:8420
npm run dev:web      # UI on http://127.0.0.1:5180
```

Needs Node 22+ and `ffmpeg` / `ffprobe` on PATH.

Import existing project folders (read in place, never written to):

```
python scripts/import.py D:/videos/*
```

## Layout

```
shared/contract.ts        types shared by server and UI
server/src/engines/       one adapter per engine (detect, renders, timeline, assets)
server/src/projects.ts    adapters -> contract, scene manifest, cut detection
server/src/media.ts       ffprobe, frame grabs, waveform peaks, cut detection
web/src/editor/           player, transport, timeline, panels
data/                     registry, cache, overrides (gitignored)
```

## Scenes

Scenes come from, in order:

1. `data/overrides/<project-id>/scenes.json` (studio-side notes on imported projects)
2. `scenes.json` at the project root (written by the engine or the agent)
3. cut detection on the selected render (fallback; weak on soft transitions)

Format: `[{ "id": "door", "label": "Kapı", "start": 0, "end": 4.1, "notes": "..." }]`

## Keys

Space play/pause, ← → one frame, Shift ← → one second, ↑ ↓ previous/next scene,
Home/End, J one second back, K pause, L play (again for 2x, 4x), Ctrl+wheel zooms the timeline.
