// Starter composition. Scenes and caption lines are plain data, so the same numbers drive
// both the picture and the timeline the studio shows (see mainTimeline below).
import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from "remotion";
import { lineTrack, sceneList, type StudioTimeline } from "./timeline";

export const FPS = 30;
const fr = (s: number) => Math.round(s * FPS);

const SCENES = [
  { label: "Intro", seconds: 3, title: "__NAME__", tint: "#1d4ed8" },
  { label: "Middle", seconds: 3, title: "Second scene", tint: "#0f766e" },
  { label: "Outro", seconds: 3, title: "The end", tint: "#9333ea" },
];

// Words on screen, in seconds from the start.
const LINES = [
  { text: "This is the first caption.", start: 0.4, end: 2.6 },
  { text: "Edit Main.tsx or ask Claude in the studio.", start: 3.4, end: 5.8 },
  { text: "Every render gets a timeline file.", start: 6.4, end: 8.6 },
];

const STARTS = SCENES.reduce<number[]>((acc, s, i) => [...acc, i === 0 ? 0 : acc[i - 1] + SCENES[i - 1].seconds], []);
export const MAIN_FRAMES = fr(SCENES.reduce((t, s) => t + s.seconds, 0));

const Title: React.FC<{ text: string; tint: string }> = ({ text, tint }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, 12], [0, 1], { extrapolateRight: "clamp" });
  const y = interpolate(f, [0, 12], [24, 0], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ background: tint, alignItems: "center", justifyContent: "center" }}>
      <h1
        style={{
          margin: 0,
          color: "white",
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: 96,
          fontWeight: 700,
          opacity,
          transform: `translateY(${y}px)`,
        }}
      >
        {text}
      </h1>
    </AbsoluteFill>
  );
};

const Captions: React.FC = () => {
  const t = useCurrentFrame() / FPS;
  const line = LINES.find((l) => t >= l.start && t < l.end);
  if (!line) return null;
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: 160 }}>
      <div
        style={{
          padding: "14px 28px",
          borderRadius: 16,
          background: "rgba(0,0,0,0.55)",
          color: "white",
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: 44,
        }}
      >
        {line.text}
      </div>
    </AbsoluteFill>
  );
};

export const Main: React.FC = () => (
  <AbsoluteFill>
    {SCENES.map((s, i) => (
      <Sequence key={s.label} from={fr(STARTS[i])} durationInFrames={fr(s.seconds)}>
        <Title text={s.title} tint={s.tint} />
      </Sequence>
    ))}
    <Captions />
  </AbsoluteFill>
);

export const mainTimeline = (): StudioTimeline => ({
  version: 1,
  fps: FPS,
  duration: MAIN_FRAMES / FPS,
  scenes: sceneList(
    SCENES.map((s, i) => [fr(STARTS[i]), fr(STARTS[i] + s.seconds), s.label]),
    FPS,
  ),
  tracks: [lineTrack(LINES)],
});
