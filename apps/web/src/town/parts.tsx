import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { AVENUES, ISLAND_RADIUS, RING_RADII, avenueAngle, type Vec2 } from "./layout";

/** Shared, cached materials so the town stays cheap to draw on joe's GTX 960. */
const mats = new Map<string, THREE.Material>();
export function lambert(color: string): THREE.Material {
  const k = `l${color}`;
  if (!mats.has(k)) mats.set(k, new THREE.MeshLambertMaterial({ color }));
  return mats.get(k)!;
}
export function glow(color: string): THREE.Material {
  const k = `g${color}`;
  if (!mats.has(k)) mats.set(k, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  return mats.get(k)!;
}

function windowTexture(lit: number, seed: number): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 32; c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1d2233"; g.fillRect(0, 0, 32, 64);
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let y = 2; y < 62; y += 6) for (let x = 2; x < 30; x += 6) {
    g.fillStyle = rnd() < lit ? (rnd() < 0.5 ? "#ffe9a8" : "#9fe8ff") : "#2b3147";
    g.fillRect(x, y, 4, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function Box({ size, pos, color, glowing, mat, onClick }: { size: [number, number, number]; pos: [number, number, number]; color?: string; glowing?: boolean; mat?: THREE.Material; onClick?: () => void }) {
  return (
    <mesh position={[pos[0], pos[1] + size[1] / 2, pos[2]]} material={mat ?? (glowing ? glow(color!) : lambert(color!))} onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined}>
      <boxGeometry args={size} />
    </mesh>
  );
}

/** A glowing rectangle of LED trim around a roof edge. */
export function NeonTrim({ w, d, y, color }: { w: number; d: number; y: number; color: string }) {
  const m = glow(color);
  return (
    <group position={[0, y, 0]}>
      <mesh material={m} position={[0, 0, d / 2 + 0.05]}><boxGeometry args={[w + 0.3, 0.25, 0.25]} /></mesh>
      <mesh material={m} position={[0, 0, -d / 2 - 0.05]}><boxGeometry args={[w + 0.3, 0.25, 0.25]} /></mesh>
      <mesh material={m} position={[w / 2 + 0.05, 0, 0]}><boxGeometry args={[0.25, 0.25, d + 0.3]} /></mesh>
      <mesh material={m} position={[-w / 2 - 0.05, 0, 0]}><boxGeometry args={[0.25, 0.25, d + 0.3]} /></mesh>
    </group>
  );
}

/** A tower whose lit windows show how busy it is (share of its agents that are working). */
export function Tower({ w, d, h, busy, seed, accent, onClick, children }: { w: number; d: number; h: number; busy: number; seed: number; accent: string; onClick?: () => void; children?: ReactNode }) {
  const tex = useMemo(() => windowTexture(0.15 + busy * 0.7, seed), [busy, seed]);
  const mat = useMemo(() => {
    const t = tex.clone();
    t.repeat.set(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 4)));
    t.needsUpdate = true;
    return new THREE.MeshLambertMaterial({ map: t, emissive: new THREE.Color("#ffffff"), emissiveMap: t, emissiveIntensity: 0.55 });
  }, [tex, w, h]);
  return (
    <group>
      <mesh position={[0, h / 2, 0]} material={mat} onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined}>
        <boxGeometry args={[w, h, d]} />
      </mesh>
      <Box size={[w + 0.6, 0.5, d + 0.6]} pos={[0, h, 0]} color="#2a2f42" />
      <NeonTrim w={w + 0.6} d={d + 0.6} y={h + 0.55} color={accent} />
      {children}
    </group>
  );
}

export function Island() {
  return (
    <group>
      <mesh position={[0, -3, 0]} material={lambert("#2c2a3a")}><cylinderGeometry args={[ISLAND_RADIUS, ISLAND_RADIUS - 6, 6, 48]} /></mesh>
      <mesh position={[0, -7.5, 0]} material={lambert("#1f1d29")}><cylinderGeometry args={[ISLAND_RADIUS - 6, 8, 9, 48]} /></mesh>
      <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} material={lambert("#1b2a24")}><circleGeometry args={[ISLAND_RADIUS - 0.3, 64]} /></mesh>
    </group>
  );
}

export function Roads() {
  const road = lambert("#2b2d36"), line = lambert("#8a7a4a");
  return (
    <group position={[0, 0.03, 0]}>
      {[...Array(AVENUES).keys()].map((i) => {
        const a = avenueAngle(i), len = ISLAND_RADIUS - 6;
        return (
          <group key={i} rotation={[0, -a, 0]}>
            <mesh position={[len / 2 + 3, 0, 0]} material={road}><boxGeometry args={[len - 6, 0.06, 4]} /></mesh>
            {[...Array(Math.floor(len / 4)).keys()].map((k) => (
              <mesh key={k} position={[6 + k * 4, 0.05, 0]} material={line}><boxGeometry args={[1.4, 0.04, 0.18]} /></mesh>
            ))}
          </group>
        );
      })}
      {RING_RADII.map((r) => (
        <mesh key={r} rotation={[-Math.PI / 2, 0, 0]} material={road}><ringGeometry args={[r - 2, r + 2, 96]} /></mesh>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]} material={lambert("#3a3d4c")}><circleGeometry args={[9, 48]} /></mesh>
    </group>
  );
}

export function Lamp({ at, color = "#fff0b3" }: { at: Vec2; color?: string }) {
  return (
    <group position={[at[0], 0, at[1]]}>
      <Box size={[0.3, 3.8, 0.3]} pos={[0, 0, 0]} color="#22242c" />
      <Box size={[0.6, 0.5, 0.6]} pos={[0, 3.6, 0]} color={color} glowing />
    </group>
  );
}

/** Cars loop the ring roads. They freeze while the emergency stop is on. */
export function Cars({ halted, calm }: { halted: boolean; calm: boolean }) {
  const cars = useMemo(() => {
    const colors = ["#ff5470", "#5cc8ff", "#ffd23f", "#7cff9b", "#c78bff", "#ff9f43"];
    return [...Array(10).keys()].map((i) => ({ ring: RING_RADII[i % 2]!, lane: i % 2 ? 1 : -1, phase: (i / 10) * Math.PI * 2, speed: 0.08 + (i % 3) * 0.02, color: colors[i % colors.length]! }));
  }, []);
  const refs = useRef<Array<THREE.Group | null>>([]);
  const t = useRef(0);
  useFrame((_, dt) => {
    if (!halted && !calm) t.current += Math.min(dt, 0.05);
    cars.forEach((c, i) => {
      const g = refs.current[i];
      if (!g) return;
      const a = c.phase + t.current * c.speed * c.lane;
      const r = c.ring + c.lane * 1;
      g.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      g.rotation.y = -a + (c.lane > 0 ? 0 : Math.PI);
    });
  });
  return (
    <group>
      {cars.map((c, i) => (
        <group key={i} ref={(el) => { refs.current[i] = el; }}>
          <Box size={[1.2, 0.7, 2.2]} pos={[0, 0.15, 0]} color={c.color} />
          <Box size={[1, 0.5, 1.1]} pos={[0, 0.85, -0.1]} color="#cfe8ff" />
          <Box size={[0.9, 0.15, 0.1]} pos={[0, 0.4, 1.12]} color="#fff5c2" glowing />
        </group>
      ))}
    </group>
  );
}
