import type { ReactNode } from "react";
import type { Face, Pose } from "../cartoon/Character";

/**
 * Shared bones for the heroes. Every hero has the same skeleton as Rowjow (shoulders at x ±118,
 * y -560, upper arm 112 long, forearm to the hand at 126), so every pose works on every hero.
 * Each hero only draws its own parts on top.
 */

export const INK = "#14121f";

export interface HeroProps { pose: Pose; talk: number; blink: number; accent: string; look?: number; face: Face; frame: number }

/** A darker (k < 1) or lighter (k > 1) copy of a #rrggbb colour. */
export function tone(hex: string, k: number): string {
  const n = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16);
    const out = k <= 1 ? v * k : v + (255 - v) * (k - 1);
    return Math.max(0, Math.min(255, Math.round(out))).toString(16).padStart(2, "0");
  };
  return `#${n(1)}${n(3)}${n(5)}`;
}

/** One arm: the upper part, an elbow, the forearm and the hand, each drawn by the hero. */
export function Limb({ x, y, side, arm, elbow, upper, lower, hand }: {
  x: number; y: number; side: 1 | -1; arm: number; elbow: number;
  upper: ReactNode; lower: ReactNode; hand: ReactNode;
}) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${-side * arm})`}>
      {upper}
      <g transform={`translate(0 112) rotate(${-side * elbow})`}>
        {lower}
        <g transform="translate(0 126)">{hand}</g>
      </g>
    </g>
  );
}

/** Pupils and gaze: where the eyes look, from the face turn, the darting gaze and the camera side. */
export function gaze(face: Face, look = 0) {
  return { x: (face.gazeX + look * 0.8) * 11, y: face.gazeY * 8, fx: Math.max(-1, Math.min(1, face.turn)) * 26 };
}

/** The squash-and-stretch wrapper with the floor shadow, shared by all heroes. */
export function Body({ face, children, shadow = 1 }: { face: Face; children: ReactNode; shadow?: number }) {
  return (
    <g transform={`scale(${1 / Math.sqrt(face.squash)} ${face.squash})`}>
      <ellipse cx={0} cy={6} rx={210 * shadow} ry={28 * shadow} fill="#000" opacity={0.35} />
      {children}
    </g>
  );
}
