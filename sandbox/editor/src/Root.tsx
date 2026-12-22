import { Composition } from "remotion";
import { SAMPLE, type EditProps } from "./props";
import { Short } from "./Short";
import { Motion, MOTION_SAMPLE, type MotionProps } from "./motion/Motion";
import { RigSheet } from "./cartoon/RigSheet";

export function Root() {
  return (
    <>
    <Composition id="RigSheet" component={RigSheet} width={2250} height={550} fps={30} durationInFrames={1} />
    <Composition id="Motion" component={Motion as never} defaultProps={MOTION_SAMPLE as never} calculateMetadata={({ props }) => { const p = props as unknown as MotionProps; return { width: p.width, height: p.height, fps: p.fps, durationInFrames: Math.max(1, p.frames) }; }} />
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
