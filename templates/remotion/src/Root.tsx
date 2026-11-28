import { Composition } from "remotion";
import { FPS, Main, MAIN_FRAMES } from "./Main";

export const Root = () => (
  <Composition id="Main" component={Main} durationInFrames={MAIN_FRAMES} fps={FPS} width={__WIDTH__} height={__HEIGHT__} />
);
