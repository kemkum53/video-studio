# Video Studio

A local review and editing studio for videos made with code. Open a HyperFrames or Remotion
project, watch its renders frame by frame, mark what should change, and let Claude change the
source and render the next version. Everything runs on your machine.

- Frame-accurate player with timecode, scene jumps and loop, keyboard control
- Timeline with scenes, filmstrip, voice-over lines with their text, sound effects and waveforms
- Numbered review marks: in/out ranges, markers, cuts, trims and notes
- Claude in a side panel (Claude Agent SDK): it gets your edit list together with the marked
  frames as images, edits the project and renders a new version through the studio
- Render queue with progress and cancel, draft or final quality
- Side-by-side compare of two versions, kept in sync
- Direct edits: change a text clip or ask for new timing from the inspector
- Every agent message can be undone: the project's sources are copied before each turn
- English and Turkish interface

## Requirements

- Node.js 22.12 or newer
- ffmpeg and ffprobe on `PATH` (or set `FFMPEG` / `FFPROBE` to their full paths)
- An Anthropic API key, or the address and token of an Anthropic-compatible endpoint

Remotion and HyperFrames are installed per project by npm/npx; their headless Chrome is
downloaded on the first render.

## Start

```
npm install
npm start
```

Open http://127.0.0.1:8420, then Settings to add a model provider.

### Docker

```
docker compose up -d --build
```

Projects and studio data are kept in `./projects` and `./data` next to the compose file. The
port is published on 127.0.0.1 only: the studio has no login, so do not expose it to a network.

## Projects

Each project is a folder inside `projects/`. New projects come from a template:

- Remotion: a small starter with a composition, caption lines and the timeline export already wired
- HyperFrames: the official `hyperframes init`, so its agent notes stay current

Existing folders can be imported. By default they are copied into `projects/`; "Link in place"
reads a folder where it is, which suits large projects. Linked projects are listed in
`data/registry.json`.

Studio data about a project (marks, chat, caches, source copies) lives in `data/`, never in the
project folder.

## Working with Claude

1. Mark what should change: I and O set a range, M a marker, C a cut, X a trim, N a note.
2. In the Claude panel, keep "Attach N edits" on and say what you want.
3. Claude reads the edit list and the frames of each mark, changes the source and calls the
   studio's render tool. The new version opens when it is done.
4. "Restore previous state" under a message puts the sources back as they were before it.

The agent may change files only inside the project folder. Shell commands run without asking
only when every part is read-only or an engine check (`ls`, `grep`, `git status`,
`npm run check`, `npx hyperframes check`, ...) and stays inside the project. Anything else shows a
request in the chat: allow once, always allow that command for the project, or deny.

Providers are set in Settings: an Anthropic API key, or any Anthropic-compatible endpoint with a
base URL and token. Each provider has its own model. Secrets stay in `data/settings.json`; the
interface only sees their last characters. Auth variables from the environment are not passed to
the agent, only the active provider is used. On first start a provider is created from
`ANTHROPIC_API_KEY`, or from `ANTHROPIC_BASE_URL` with `ANTHROPIC_AUTH_TOKEN`, when set.

## Timeline of a render

A render can carry a `<name>.timeline.json` file next to it. The studio prefers it over what it
reads from the current source, so an old version shows what was in that version.

```json
{
  "version": 1,
  "scenes": [{ "label": "Intro", "start": 0, "end": 3 }],
  "tracks": [
    {
      "id": "voice",
      "kind": "voice",
      "clips": [{ "id": "line-1", "label": "1", "kind": "audio", "start": 0.4, "end": 2.6,
                  "src": "public/vo/01.wav", "text": "First line." }]
    }
  ]
}
```

Times are seconds, `src` is relative to the project folder. Track kinds: `video`, `image`,
`voice`, `music`, `audio`, `caption`. Clip kinds: `audio`, `video`, `image`, `text`.

- Remotion projects write it with `npm run timeline -- <Composition> <render.mp4>` (see
  `templates/remotion/src/timeline.ts`); the studio runs it after each render.
- For HyperFrames the studio reads `index.html` and stores the timeline at render time.

Scenes come from, in order: `data/overrides/<project>/scenes.json`, the render's timeline file,
`scenes.json` in the project, and cut detection on the render as a fallback.

## Keys

| Key | Action |
|---|---|
| Space, K | play/pause, pause |
| J / L | one second back / play faster |
| ← → | one frame (Shift: one second) |
| ↑ ↓ | previous / next scene |
| Home / End | start / end |
| I / O | in / out point |
| M, C, X, N | marker, cut, trim the in-out range, note |
| Del | delete the selected mark |
| Shift+M | mute |
| + / − , Z | zoom the timeline, fit all (Shift+Z: fit the range) |
| Esc | clear selection, then in/out |

## Development

```
npm run dev:server   # API on http://127.0.0.1:8420 (restarts on change)
npm run dev:web      # UI on http://127.0.0.1:5180 with hot reload
npm run typecheck
npm test
```

```
shared/contract.ts        types shared by server and UI
server/src/engines/       one adapter per engine: detect, renders, timeline, assets, render plan
server/src/projects.ts    adapters to the contract, render timeline files, scenes
server/src/render.ts      render queue
server/src/agent.ts       Claude agent per project, studio tools, chat log
server/src/permissions.ts what the agent may run without asking
server/src/media.ts       ffprobe, frames, waveform peaks, cut detection
web/src/editor/           player, transport, timeline, panels, chat
web/src/i18n/             interface text (en.ts is the source of keys)
templates/remotion/       starter for new Remotion projects
```

A new engine is one adapter in `server/src/engines/` (see `types.ts`); the interface does not
change.

## License

MIT, see [LICENSE](LICENSE).
