import { Composition } from "remotion";
import { SAMPLE, type EditProps } from "./props";
import { Short } from "./Short";

export function Root() {
  return (
    <Composition
      id="Short"
      component={Short}
      defaultProps={SAMPLE}
      calculateMetadata={({ props }: { props: EditProps }) => ({
        width: props.width, height: props.height, fps: props.fps,
        durationInFrames: Math.max(1, Math.round((props.durationMs / 1000) * props.fps)),
      })}
    />
  );
}
