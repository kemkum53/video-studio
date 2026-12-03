<p align="center">
  <img src="web/public/favicon.svg" width="76" alt="" />
</p>

<h1 align="center">Video Studio</h1>

<p align="center">
  A local editor for videos made with code (HyperFrames and Remotion).<br />
  You mark what should change; Claude changes the source, renders and checks the result.
</p>

<p align="center">
  <a href="https://github.com/kemkum53/video-studio/actions/workflows/ci.yml"><img src="https://github.com/kemkum53/video-studio/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" />
  <img src="https://img.shields.io/badge/node-%E2%89%A522.12-3c873a" alt="Node 22.12 or newer" />
  <img src="https://img.shields.io/badge/MCP-server-7aa2ff" alt="MCP server" />
  <a href="https://m8ven.ai/mcp/kemkum53-video-studio-s3xpuz?s=readme"><img src="https://m8ven.ai/badge/mcp/kemkum53-video-studio-s3xpuz?v=236fe566df25399a474a56b800fa2f5a" alt="M8ven Score" /></a>
</p>

<p align="center">
  <a href="docs/media/video-studio.mp4"><img src="docs/media/demo.gif" width="400" alt="Marks on the timeline, Claude's report, and the two versions side by side" /></a><br />
  <a href="docs/media/video-studio.mp4"><b>Watch the full video with sound (51 s)</b></a><br />
  <sub>Claude made this video in Video Studio, through its MCP server.</sub>
</p>

## How it works

1. **Mark** what should change while you watch a render: a range, a marker, a cut, a trim or a note.
2. **Send** the marks to Claude. Each one goes with the frame it points at.
3. **Claude** changes the source, renders a new version, looks at its frames and reports which
   marks it carried out.
4. **Compare** the two versions side by side and keep going.

![The editor: numbered marks on the timeline, the edit list, and Claude's report in the side panel](docs/media/editor.jpg)

<p align="center"><img src="docs/media/compare.jpg" width="700" alt="Two versions side by side: the title turned yellow, as mark #1 asked" /></p>

## Features

- Frame-accurate player with timecode, scene jumps and loop, keyboard control
- Timeline with scenes, filmstrip, voice-over lines with their text, sound effects and waveforms
- Numbered review marks: in/out ranges, markers, cuts, trims and notes. Drag them on the
  timeline; each one is open, sent or done
- Claude in a side panel (Claude Agent SDK): it gets the open marks together with their frames
  as images, edits the project, renders a new version, looks at the result and marks what it
  carried out as done
- Render queue with progress and cancel, draft or final quality
- Exports for Reels/TikTok/Shorts, YouTube and WhatsApp with loudness normalization
- Version history: what each render came from, the marks done in it, its exports
- Side-by-side compare of two versions, kept in sync
- Direct edits: change a text clip, ask for new timing from the inspector or drag a clip
- 38 styles to start a project from, your own templates and projects as styles, and 210 ready-made scenes
- Upload images, sound and video into the project
- Cost of every agent turn and the total per project
- Every agent message can be undone: the project's sources are copied before each turn
- Usable from Claude Code, Claude Desktop or any MCP client: create, change, render and show videos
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
Another port: `STUDIO_PORT=8500 docker compose up -d --build`. The image (about 2.5 GB) already
holds the HyperFrames CLI and its headless Chrome, so the first render does not download them.

## Projects

Each project is a folder inside `projects/`. New projects come from a template:

- Remotion: a small starter with a composition, caption lines and the timeline export already wired
- HyperFrames: the official `hyperframes init`, so its agent notes stay current

"Open the sample project" (in the new project dialog) creates a short HyperFrames video with
three marks to try the whole loop on.

Existing folders can be imported. By default they are copied into `projects/`; "Link in place"
reads a folder where it is, which suits large projects. Linked projects are listed in
`data/registry.json`.

Studio data about a project (marks, chat, caches, source copies) lives in `data/`, never in the
project folder.

### Styles

A new project can start from a style: a finished video whose look and motion Claude keeps
while it replaces the demo brand, copy, screens and images with yours. The project gets a
`STYLE.md` that tells Claude what the style is and what to change. The studio comes with 38:

- 30 templates from [opus-5-5-video-templates](https://github.com/lumian2015/opus-5-5-video-templates) (MIT)
- 8 HyperFrames examples (Apache-2.0); four of them (Play Mode, Swiss Grid, Vignelli, Warm Grain)
  are built around your own video: pick one, choose the video in the dialog, and it takes the
  demo's place

![The new project dialog with the bundled styles](docs/media/styles.jpg)

"Add style" takes a folder on this computer or a github.com address, of a repository or a
folder in it. A folder holding several HyperFrames or Remotion projects adds each one. A
project of yours becomes a style with "Save as style" in its `⋯` menu. Your styles are kept in
`data/styles/`.

Bundled styles are downloaded from pinned commits by `node scripts/vendor-styles.mjs`, which
also makes their posters; their licences are in `templates/styles/_licenses/`.

### Scenes

The Scenes tab of a HyperFrames project lists the 210 ready-made blocks of the HyperFrames
catalog (logo outros, lower thirds, charts, transitions, backgrounds, UI mockups), with
previews. "Add at" installs one and puts a note mark at the playhead asking Claude to place
it; most blocks are made for 1920x1080, so Claude fits them to the video.

![The Scenes tab with a large preview of a chart block](docs/media/scenes.jpg)

A project is deleted from its card menu (right click or the `⋯` button) or from the `⋯` next
to its name in the editor. A project inside `projects/` is deleted with its folder; a linked
one only leaves the list and its folder stays. Either way its marks, chat and source copies in
`data/` go too. Deleting waits until Claude and the project's renders have stopped.

## Working with Claude

1. Mark what should change: I and O set a range, M a marker, C a cut, X a trim, N a note.
2. In the Claude panel, keep "Attach N edits" on and say what you want. Only open marks are
   attached; once sent they are marked sent.
3. Claude reads the edit list and the frames of each mark, changes the source and calls the
   studio's render tool. It then looks at frames of the new render and marks the edits it
   carried out as done. The new version opens when it is done.
4. "Restore previous state" under a message puts the sources back as they were before it.

The studio gives the agent these tools: `render`, `look` (frames of a render as images),
`edits` (the marks with their status), `mark_edits_done` and `export`. It exports only when
you ask for it.

The agent may change files only inside the project folder. Shell commands run without asking
only when every part is read-only or an engine check (`ls`, `grep`, `git status`,
`npm run check`, `npx hyperframes check`, ...) and stays inside the project. Anything else shows a
request in the chat: allow once, always allow that command for the project, or deny.

Providers are set in Settings: an Anthropic API key, or any Anthropic-compatible endpoint with a
base URL and token. Each provider has its own model. Secrets stay in `data/settings.json`; the
interface only sees their last characters. Auth variables from the environment are not passed to
the agent, only the active provider is used. On first start a provider is created from
`ANTHROPIC_API_KEY`, or from `ANTHROPIC_BASE_URL` with `ANTHROPIC_AUTH_TOKEN`, when set.

## Use from other apps (MCP)

The studio is also an MCP server, so Claude in another app can make and change videos with it:
for example Claude Code working in your product's repository can create a project, add the
logo from that repository, render, look at the frames and open the result for you in the
studio. The studio must be running; both commands are in Settings, ready to copy.

Claude Code:

```
claude mcp add --transport http video-studio http://127.0.0.1:8420/mcp
```

Claude Desktop, in `claude_desktop_config.json` (a small bridge in this repository, since
Desktop starts local servers over stdio):

```json
{
  "mcpServers": {
    "video-studio": {
      "command": "node",
      "args": ["<path to video-studio>/server/mcp-stdio.mjs", "http://127.0.0.1:8420/mcp"]
    }
  }
}
```

| Tool | Does |
|---|---|
| `list_projects`, `project_info` | projects; folder, format, renders, marks and the engine guide of one |
| `list_styles`, `import_style`, `save_as_style` | looks to start from; a template the user brings; a project kept as a style |
| `create_project`, `create_sample_project`, `import_project` | a new project, blank or from a style (with the user's video for footage styles), the sample, or an existing folder |
| `list_files`, `read_file`, `write_file`, `edit_file` | the project's source; writes keep a source copy first |
| `add_asset` | copies an image, sound, video or font into the project |
| `render`, `jobs` | renders a version and waits, with progress; the queue |
| `look` | frames of a render as images |
| `edits`, `mark_edits_done` | the review marks placed in the studio |
| `find_blocks`, `add_block` | the HyperFrames scene catalog, with preview images; install one into a project |
| `export` | platform export, only when asked |
| `show` | moves an open studio tab to a project, version and moment; opens the browser when no tab is open |

Clients on the same computer can also edit the folder `project_info` names with their own file
tools. Requests from web pages of other sites are refused. In Docker the browser cannot be
opened from inside the container: `show` then returns the address, and `STUDIO_PUBLIC_URL`
sets it when the published port differs.

## Exports

Export in the top bar re-encodes a finished render into `exports/` inside the project:

| Preset | Picture | Loudness |
|---|---|---|
| Reels · TikTok · Shorts | 1080×1920, other shapes fit with black bars | -14 LUFS, -1 dBTP |
| YouTube | size of the render | -14 LUFS, -1 dBTP |
| WhatsApp | longer side at most 1280 px, about 2.5 Mbit/s | -16 LUFS, -1.5 dBTP |

Loudness is measured first and normalized in a second pass (ffmpeg `loudnorm`). The dialog
shows the render's loudness and, when done, that of the export.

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
| Esc | clear selection, then in/out (in a note: leave the note) |
| ? | all shortcuts (also in Settings) |

Drag a mark to move it, the edge of a range to change it. Dragging a clip does not change the
source; it adds a note for Claude with the new timing.

## Development

```
npm run dev:server   # API on http://127.0.0.1:8420 (restarts on change)
npm run dev:web      # UI on http://127.0.0.1:5180 with hot reload
npm run typecheck
npm test             # unit tests
npm run e2e          # UI tests with Playwright (needs ffmpeg; npx playwright install chromium)
```

The UI tests start their own studio with fresh data and projects folders under `e2e/.run`, a
demo project made with ffmpeg and a stand-in for the model API (`e2e/mock-anthropic.mjs`), so
they need no key and no network.

```
shared/contract.ts        types shared by server and UI
server/src/engines/       one adapter per engine: detect, renders, timeline, assets, render plan
server/src/projects.ts    adapters to the contract, render timeline files, scenes
server/src/render.ts      render and export queue
server/src/exporter.ts    export presets, loudness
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
