import { AbsoluteFill } from "remotion";
import { Character, POSES } from "./Character";

/** All poses side by side, for checking the rig (Remotion Studio, or a still). */
export function RigSheet() {
  const names = Object.keys(POSES);
  return (
    <AbsoluteFill style={{ backgroundColor: "#8fb8ff" }}>
      <svg viewBox={`0 0 ${names.length * 500} 1100`} width="100%" height="100%">
        {names.map((n, i) => (
          <g key={n} transform={`translate(${i * 500 + 250} 1000)`}>
            <Character pose={POSES[n]!} talk={i % 2 ? 0.7 : 0} blink={0} hoodie="#6b5cff" accent="#ffd36b" />
            <text x={0} y={70} textAnchor="middle" fontSize={50} fontFamily="sans-serif">{n}</text>
          </g>
        ))}
      </svg>
    </AbsoluteFill>
  );
}
