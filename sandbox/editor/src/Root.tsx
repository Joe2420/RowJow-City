import { Composition } from "remotion";
import { SAMPLE, type EditProps } from "./props";
import { Short } from "./Short";
import { RigSheet } from "./cartoon/RigSheet";

export function Root() {
  return (
    <>
    <Composition id="RigSheet" component={RigSheet} width={2250} height={550} fps={30} durationInFrames={1} />
    <Composition
      id="Short"
      component={Short}
      defaultProps={SAMPLE}
      calculateMetadata={({ props }: { props: EditProps }) => ({
        width: props.width, height: props.height, fps: props.fps,
        durationInFrames: Math.max(1, Math.round((props.durationMs / 1000) * props.fps)),
      })}
    />
    </>
  );
}
