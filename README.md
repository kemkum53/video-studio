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

Import existing project folders (the studio itself never writes into them; the agent
changes their sources when asked, see below):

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
server/src/agent.ts       Claude agent per project (Claude Agent SDK), chat log, stop
server/src/settings.ts    model providers (data/settings.json)
server/src/snapshots.ts   copies of project sources before each agent turn
data/                     registry, cache, overrides, settings, chats, snapshots (gitignored)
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

## Agent

Settings (top right) hold the model providers; one is active at a time:

- Anthropic API: API key
- Compatible endpoint: base URL and token of any Anthropic-compatible proxy or gateway
- Claude login on this machine: the existing Claude Code login (optional config folder)

Each provider has its own model (default `claude-opus-5-5`). Secrets stay in
`data/settings.json`; the UI only sees the last four characters. Environment
variables such as `ANTHROPIC_BASE_URL` are not passed to the agent: only the active
provider decides where requests go. On first start a provider is created from the
environment, if one is set there.

The agent works in the project folder. It may change files only inside it; Bash is
allowed because rendering needs it. Before every message the studio copies the
project's text sources (html, js, json, md, py, ...; no renders or media) to
`data/snapshots/<project>/`, and "Bu mesajdan önceki hale dön" writes them back.
