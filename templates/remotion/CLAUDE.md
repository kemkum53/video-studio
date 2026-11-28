# Remotion project

This video is a Remotion project opened in Video Studio.

## Layout

- `src/Root.tsx` registers compositions. The starter has one: `Main`.
- `src/Main.tsx` is the video. Scenes and caption lines are plain arrays at the top.
- `src/timeline.ts` and `src/compositions.ts` describe the video for the studio timeline.
- `public/` holds media; reference files with `staticFile("name.ext")`.
- `out/` holds renders. The studio lists every `out/*.mp4`.

## Rules

- Keep timings as data (arrays of seconds or frames) and build both the picture and
  `mainTimeline()` from the same data, so the studio timeline matches the render.
- When you add a composition, add its timeline export to `src/compositions.ts`.
- Do not overwrite or delete files in `out/`. Each render is a new file.
- After a render, write its timeline: `npm run timeline -- Main out/<file>.mp4`.
  When the studio renders for you, it does this step itself.
