import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type * as THREE from "three";
import { BRIDGE, type Vec2, type Village } from "./layout";
import { Box, NeonTrim, lambert } from "./parts";

/**
 * A village: an islet at the end of its avenue, a bridge back to town, a
 * square with the parent department's hall in the middle and one small house
 * per sub-department around it.
 */
export function VillageGround({ v }: { v: Village }) {
  const len = BRIDGE[1] - BRIDGE[0] + 4;
  const mid = (BRIDGE[0] + BRIDGE[1]) / 2;
  return (
    <group>
      <group position={[v.center[0], 0, v.center[1]]}>
        <mesh position={[0, -2.5, 0]} material={lambert("#2c2a3a")}><cylinderGeometry args={[v.radius, v.radius - 4, 5, 32]} /></mesh>
        <mesh position={[0, -6.5, 0]} material={lambert("#1f1d29")}><cylinderGeometry args={[v.radius - 4, 3, 7, 32]} /></mesh>
        <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} material={lambert("#1b2a24")}><circleGeometry args={[v.radius - 0.3, 40]} /></mesh>
        <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} material={lambert("#3a3d4c")}><circleGeometry args={[6.5, 32]} /></mesh>
      </group>
      {/* Bridge along the avenue */}
      <group rotation={[0, -v.angle, 0]}>
        <mesh position={[mid, -0.3, 0]} material={lambert("#4a3f36")}><boxGeometry args={[len, 0.7, 4]} /></mesh>
        <mesh position={[mid, 0.08, 0]} material={lambert("#2b2d36")}><boxGeometry args={[len, 0.06, 3.4]} /></mesh>
        {[-1.9, 1.9].map((z) => (
          <group key={z}>
            <mesh position={[mid, 0.6, z]} material={lambert("#6b5a48")}><boxGeometry args={[len, 0.25, 0.25]} /></mesh>
            {[...Array(Math.ceil(len / 3)).keys()].map((k) => (
              <mesh key={k} position={[BRIDGE[0] - 2 + k * 3, 0.3, z]} material={lambert("#6b5a48")}><boxGeometry args={[0.25, 0.7, 0.25]} /></mesh>
            ))}
          </group>
        ))}
      </group>
    </group>
  );
}

/** The parent department's hall in the middle of the square. */
export function VillageHall({ accent, halted, onClick }: { accent: string; halted: boolean; onClick: () => void }) {
  const trim = halted ? "#ff5470" : accent;
  return (
    <group>
      <Box size={[7, 0.6, 7]} pos={[0, 0, 0]} color="#4b4f63" onClick={onClick} />
      <Box size={[5.5, 4.5, 5.5]} pos={[0, 0.6, 0]} color="#c9b48f" onClick={onClick} />
      <Box size={[6.3, 0.6, 6.3]} pos={[0, 5.1, 0]} color="#6b4a3a" />
      <Box size={[4.6, 0.6, 4.6]} pos={[0, 5.7, 0]} color="#7a5442" />
      <Box size={[2.8, 0.6, 2.8]} pos={[0, 6.3, 0]} color="#8a5e4a" />
      <Box size={[0.3, 3, 0.3]} pos={[0, 6.9, 0]} color="#22242c" />
      <Box size={[1.4, 0.9, 0.1]} pos={[0.8, 8.9, 0]} color={trim} glowing />
      <NeonTrim w={5.5} d={5.5} y={5.05} color={trim} />
      {[[0, 2.81], [0, -2.81]].map(([x, z]) => <Box key={z} size={[1.4, 2.2, 0.1]} pos={[x!, 0.6, z!]} color="#fff0b3" glowing />)}
    </group>
  );
}

/** One sub-department: a small pixel house with a stepped roof. Lit windows show how busy it is. */
export function House({ accent, busy, halted, onClick }: { accent: string; busy: number; halted: boolean; onClick: () => void }) {
  const lit = busy > 0.5 ? "#ffe9a8" : busy > 0 ? "#9fe8ff" : "#2b3147";
  const trim = halted ? "#ff5470" : accent;
  return (
    <group>
      <Box size={[4.6, 0.4, 4.6]} pos={[0, 0, 0]} color="#3a3d4c" onClick={onClick} />
      <Box size={[4, 3.2, 4]} pos={[0, 0.4, 0]} color="#d9cdb4" onClick={onClick} />
      <Box size={[4.6, 0.5, 4.6]} pos={[0, 3.6, 0]} color="#7a4a3a" onClick={onClick} />
      <Box size={[3.4, 0.5, 3.4]} pos={[0, 4.1, 0]} color="#8a5444" />
      <Box size={[2.2, 0.5, 2.2]} pos={[0, 4.6, 0]} color="#9a5e4c" />
      <Box size={[0.6, 1.6, 0.6]} pos={[1.2, 4.1, -1]} color="#5a5f72" />
      <Box size={[1.1, 1.8, 0.1]} pos={[0, 0.4, 2.02]} color={trim} glowing />
      {[-1.3, 1.3].map((x) => <Box key={x} size={[0.8, 0.8, 0.1]} pos={[x, 1.8, 2.02]} color={lit} glowing={busy > 0} />)}
      {[-1, 1].map((z) => <Box key={z} size={[0.1, 0.8, 0.8]} pos={[2.02, 1.8, z]} color={lit} glowing={busy > 0} />)}
    </group>
  );
}

/** The old plot in town keeps an arch that points down the avenue to the village. */
export function VillageGate({ accent, facing, onClick }: { accent: string; facing: number; onClick: () => void }) {
  return (
    <group rotation={[0, facing, 0]}>
      <Box size={[6, 0.3, 4]} pos={[0, 0, 0]} color="#3a3d4c" onClick={onClick} />
      <Box size={[0.8, 5, 0.8]} pos={[-2.4, 0.3, 0]} color="#c9b48f" onClick={onClick} />
      <Box size={[0.8, 5, 0.8]} pos={[2.4, 0.3, 0]} color="#c9b48f" onClick={onClick} />
      <Box size={[6.2, 1, 1]} pos={[0, 5.3, 0]} color="#7a4a3a" onClick={onClick} />
      <Box size={[4, 0.5, 0.1]} pos={[0, 5.55, 0.52]} color={accent} glowing />
    </group>
  );
}

/** A status light on a house's chimney: green and breathing while it works, amber when it needs a look, dark when idle. */
export function HouseBeacon({ color, working }: { color: string; working: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const k = working ? 1 + Math.sin(clock.elapsedTime * 3) * 0.25 : 1;
    ref.current.scale.setScalar(k);
  });
  return (
    <mesh ref={ref} position={[1.2, 6.3, -1]}>
      <boxGeometry args={[0.7, 0.7, 0.7]} />
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  );
}

export interface FlowEdge { from: Vec2; to: Vec2; color: string; live: boolean }

/**
 * The village's work, drawn on the ground: a glowing path from each house to
 * the one it hands its results to, with light pulses running along it while
 * the sending house is working.
 */
export function VillageFlow({ edges }: { edges: FlowEdge[] }) {
  const pulses = useRef<Array<THREE.Mesh | null>>([]);
  const geo = useMemo(() => edges.map((e) => {
    const dx = e.to[0] - e.from[0];
    const dz = e.to[1] - e.from[1];
    const len = Math.hypot(dx, dz);
    return { len, mid: [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2] as Vec2, angle: Math.atan2(dz, dx) };
  }), [edges]);
  useFrame(({ clock }) => {
    edges.forEach((e, i) => {
      for (let k = 0; k < 3; k++) {
        const m = pulses.current[i * 3 + k];
        if (!m) continue;
        m.visible = e.live;
        if (!e.live) continue;
        // Inset from both ends so the pulses run between the houses' doors.
        const t = 0.15 + (((clock.elapsedTime * 0.25 + k / 3 + i * 0.13) % 1) * 0.7);
        m.position.set(e.from[0] + (e.to[0] - e.from[0]) * t, 0.45, e.from[1] + (e.to[1] - e.from[1]) * t);
      }
    });
  });
  return (
    <group>
      {edges.map((e, i) => (
        <group key={i}>
          <mesh position={[geo[i]!.mid[0], 0.09, geo[i]!.mid[1]]} rotation={[0, -geo[i]!.angle, 0]}>
            <boxGeometry args={[geo[i]!.len * 0.7, 0.05, 0.35]} />
            <meshBasicMaterial color={e.color} transparent opacity={e.live ? 0.55 : 0.18} toneMapped={false} />
          </mesh>
          {[0, 1, 2].map((k) => (
            <mesh key={k} ref={(m) => { pulses.current[i * 3 + k] = m; }}>
              <boxGeometry args={[0.5, 0.5, 0.5]} />
              <meshBasicMaterial color={e.color} toneMapped={false} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}
