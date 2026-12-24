import { MapControls } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useTown } from "../store";
import { AUDIT, HALL, crowd, townPlan, walkPath, type Vec2 } from "./layout";
import { House, HouseBeacon, VillageFlow, VillageGate, VillageGround, VillageHall, type FlowEdge } from "./village";
import { boardHouse, STATUS_COLOR, useVillageBoard, useVillagePolling } from "./villageBoard";
import { Box, Cars, Island, Lamp, NeonTrim, Roads, Tower, glow, lambert } from "./parts";
import { PixelPass } from "./PixelPass";
import { DEPT_ACCENTS, LabelLayer, LabelProjector, buildingHeight, useLabelSpecs, type LabelSpec } from "./labels";
import { MOOD_COLOR, agentViews, inTown, type AgentView } from "./sim";
import { errandsFrom } from "./errands";


function Pulse({ at, since, color }: { at: Vec2; since: number | undefined; color: string }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const age = since === undefined ? 99 : (performance.now() - since) / 1000;
    m.visible = age < 1.6;
    const s = 2 + age * 8;
    m.scale.set(s, 1, s);
    (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.6 - age * 0.38);
  });
  return (
    <mesh ref={ref} position={[at[0], 0.2, at[1]]} rotation={[-Math.PI / 2, 0, 0]} layers={1}>
      <ringGeometry args={[0.8, 1, 32]} />
      <meshBasicMaterial color={color} transparent toneMapped={false} />
    </mesh>
  );
}

function TownHall({ waiting, onClick }: { waiting: number; onClick: () => void }) {
  return (
    <group>
      <Box size={[12, 1, 12]} pos={[0, 0, 0]} color="#4b4f63" onClick={onClick} />
      <Box size={[9, 6, 9]} pos={[0, 1, 0]} color="#d9cdb4" onClick={onClick} />
      {[-3.4, -1.1, 1.1, 3.4].map((x) => <Box key={x} size={[0.8, 5.5, 0.8]} pos={[x, 1, 4.9]} color="#efe6d2" />)}
      <Box size={[10.5, 0.8, 10.5]} pos={[0, 7, 0]} color="#7d6b55" />
      <Box size={[4, 4, 4]} pos={[0, 7.8, 0]} color="#d9cdb4" onClick={onClick} />
      <Box size={[2.4, 2.4, 0.2]} pos={[0, 8.6, 2.05]} color="#fff5c2" glowing />
      <NeonTrim w={10.5} d={10.5} y={7.9} color={waiting ? "#ffd23f" : "#9fe8ff"} />
    </group>
  );
}

function AuditHall({ onClick }: { onClick: () => void }) {
  return (
    <group position={[AUDIT[0], 0, AUDIT[1]]}>
      <Box size={[9, 0.6, 7]} pos={[0, 0, 0]} color="#3a3d4c" onClick={onClick} />
      <Box size={[7.5, 5, 5.5]} pos={[0, 0.6, 0]} color="#8d96b3" onClick={onClick} />
      <Box size={[3, 3, 3]} pos={[2, 5.6, 0]} color="#8d96b3" onClick={onClick} />
      <Box size={[0.4, 3, 0.4]} pos={[-2.5, 5.6, 0]} color="#22242c" />
      <Box size={[1.2, 0.8, 1.2]} pos={[-2.5, 8.6, 0]} color="#c78bff" glowing />
      <NeonTrim w={7.5} d={5.5} y={5.7} color="#c78bff" />
    </group>
  );
}

/** One agent: a small voxel figure with a status flag. It walks the roads when its place changes. */
function Person({ view, target, halted, calm, onClick }: { view: AgentView; target: Vec2; halted: boolean; calm: boolean; onClick: () => void }) {
  const g = useRef<THREE.Group>(null);
  const legs = useRef<Array<THREE.Mesh | null>>([]);
  const path = useRef<Vec2[]>([]);
  const pos = useRef<Vec2>(target);
  const lastTarget = useRef<Vec2>(target);
  if (lastTarget.current[0] !== target[0] || lastTarget.current[1] !== target[1]) {
    path.current = calm ? [target] : walkPath(pos.current, target);
    lastTarget.current = target;
  }
  const color = MOOD_COLOR[view.mood];
  useFrame((state, dt) => {
    const node = g.current;
    if (!node) return;
    const t = state.clock.elapsedTime;
    let moving = false;
    if (path.current.length && !halted) {
      const next = path.current[0]!;
      const dx = next[0] - pos.current[0], dz = next[1] - pos.current[1];
      const dist = Math.hypot(dx, dz);
      const step = Math.min(dist, 6 * Math.min(dt, 0.05));
      if (dist < 0.05) path.current.shift();
      else {
        pos.current = [pos.current[0] + (dx / dist) * step, pos.current[1] + (dz / dist) * step];
        node.rotation.y = Math.atan2(dx, dz);
        moving = true;
      }
    }
    node.position.set(pos.current[0], moving ? Math.abs(Math.sin(t * 9)) * 0.15 : 0, pos.current[1]);
    const sw = moving && !calm ? Math.sin(t * 9) * 0.6 : 0;
    if (legs.current[0]) legs.current[0].rotation.x = sw;
    if (legs.current[1]) legs.current[1].rotation.x = -sw;
  });
  const body = view.role === "auditor" ? "#c78bff" : view.role === "chief_of_staff" ? "#ffd23f" : "#e6e1d6";
  return (
    <group ref={g} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {[-0.22, 0.22].map((x, i) => (
        <mesh key={x} ref={(el) => { legs.current[i] = el; }} position={[x, 0.55, 0]} material={lambert("#2b2d36")}>
          <boxGeometry args={[0.3, 1.1, 0.3]} />
        </mesh>
      ))}
      <Box size={[0.9, 1.1, 0.55]} pos={[0, 1.05, 0]} color={body} />
      <Box size={[0.65, 0.65, 0.65]} pos={[0, 2.15, 0]} color="#f2c9a0" />
      <Box size={[0.08, 1.2, 0.08]} pos={[0.45, 2.2, 0]} color="#22242c" />
      <mesh position={[0.75, 3.15, 0]} material={glow(color)}><boxGeometry args={[0.6, 0.4, 0.08]} /></mesh>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} layers={1}>
        <circleGeometry args={[0.9, 16]} />
        <meshBasicMaterial color={color} transparent opacity={0.35} toneMapped={false} />
      </mesh>
    </group>
  );
}

function Scene({ calm, labels }: { calm: boolean; labels: LabelSpec[] }) {
  const { departments, agents, tasks, stop, approvals, pulses, select, meetings, events } = useTown();
  const halted = !!stop && (stop.globalStop || stop.stopFile);
  // Errands end on their own, so re-check the clock every second while any is under way.
  const [now, setNow] = useState(() => Date.now());
  const errands = useMemo(() => errandsFrom(events, agents, tasks, now), [events, agents, tasks, now]);
  useEffect(() => {
    if (!errands.size) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [errands.size]);
  useEffect(() => setNow(Date.now()), [events]);
  const views = useMemo(() => agentViews(inTown(agents, departments), tasks, stop, meetings, errands), [agents, departments, tasks, stop, meetings, errands]);
  const plan = useMemo(() => townPlan(departments), [departments]);
  const villageOf = useMemo(() => new Map(plan.villages.map((v) => [v.parentId, v])), [plan]);
  const accentOf = (id: string) => DEPT_ACCENTS[(plan.accentIndex.get(id) ?? 0) % DEPT_ACCENTS.length]!;
  // The Trading village shows its live board: a light per house and the work flowing between them.
  const nameOf = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const tradingVillage = plan.villages.find((v) => v.houses.some((h) => nameOf.get(h.id) === "Trading Lab"));
  useVillagePolling(!!tradingVillage);
  const board = useVillageBoard((s) => s.board);
  const flowEdges = useMemo<FlowEdge[]>(() => {
    if (!board || !tradingVillage) return [];
    const at = new Map<string, readonly [number, number]>(tradingVillage.houses.map((h) => [(nameOf.get(h.id) ?? "").toLowerCase(), h.pos]));
    at.set("paper desk", tradingVillage.center);
    const accent = DEPT_ACCENTS[(plan.accentIndex.get(tradingVillage.parentId) ?? 0) % DEPT_ACCENTS.length]!;
    return board.flow.flatMap((f) => {
      const a = at.get(f.from.toLowerCase());
      const b = at.get(f.to.toLowerCase());
      const from = board.houses.find((h) => h.name === f.from);
      return a && b ? [{ from: a, to: b, color: from?.status === "attention" ? STATUS_COLOR.attention : accent, live: from?.status === "working" }] : [];
    });
  }, [board, tradingVillage, nameOf, plan]);
  const busyOf = (id: string) => {
    const mine = views.filter((v) => v.departmentId === id);
    return { n: mine.length, busy: mine.length ? mine.filter((v) => v.mood === "working" || v.mood === "reviewing").length / mine.length : 0 };
  };

  // Where each agent stands: grouped by place so the crowds do not overlap.
  const placed = useMemo(() => {
    const groups = new Map<string, AgentView[]>();
    for (const v of views) {
      const key = v.place.kind === "home" ? `d:${v.departmentId}` : v.place.kind === "dept" ? `d:${v.place.id}` : v.place.kind;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(v);
    }
    const out: Array<{ view: AgentView; target: Vec2 }> = [];
    for (const [key, list] of groups) {
      list.forEach((v, i) => {
        const homeSpot = plan.home.get(key.startsWith("d:") ? key.slice(2) : "") ?? HALL;
        const center: Vec2 = key === "hall" ? [HALL[0], HALL[1] + 3] : key === "audit" ? AUDIT : homeSpot;
        out.push({ view: v, target: crowd(center, list.length, i) });
      });
    }
    return out;
  }, [views, plan]);

  return (
    <>
      <color attach="background" args={["#0b0d1c"]} />
      <ambientLight intensity={0.55} color="#8da2ff" />
      <directionalLight position={[30, 50, 20]} intensity={1.1} color="#ffe2c4" />
      <LabelProjector specs={labels} />
      <Island />
      <Roads />
      <Cars halted={halted} calm={calm} />
      <TownHall waiting={approvals.length} onClick={() => select({ kind: "hall" })} />
      <AuditHall onClick={() => select({ kind: "audit" })} />
      {plan.spots.map((s) => {
        const accent = accentOf(s.id);
        const village = villageOf.get(s.id);
        if (village) {
          return (
            <group key={s.id}>
              <group position={[s.pos[0], 0, s.pos[1]]}>
                <VillageGate accent={accent} facing={s.facing} onClick={() => select({ kind: "department", id: s.id })} />
              </group>
              <Lamp at={[s.pos[0] + 4.5, s.pos[1] + 4.5]} />
            </group>
          );
        }
        const { n, busy } = busyOf(s.id);
        const h = buildingHeight(n);
        return (
          <group key={s.id}>
            <group position={[s.pos[0], 0, s.pos[1]]} rotation={[0, s.facing, 0]}>
              <Tower w={6} d={6} h={h} busy={busy} seed={(plan.accentIndex.get(s.id) ?? 0) * 97 + 13} accent={halted ? "#ff5470" : accent} onClick={() => select({ kind: "department", id: s.id })} />
              <Box size={[2.2, 3, 0.4]} pos={[0, 0, 3.1]} color={accent} glowing />
            </group>
            <Lamp at={[s.pos[0] + 4.5, s.pos[1] + 4.5]} />
            <Pulse at={s.pos} since={pulses[s.id]} color={accent} />
          </group>
        );
      })}
      {plan.villages.map((v) => {
        const accent = accentOf(v.parentId);
        return (
          <group key={`v:${v.parentId}`}>
            <VillageGround v={v} />
            <group position={[v.center[0], 0, v.center[1]]} rotation={[0, -v.angle - Math.PI / 2, 0]}>
              <VillageHall accent={accent} halted={halted} onClick={() => select({ kind: "department", id: v.parentId })} />
            </group>
            <Pulse at={v.center} since={pulses[v.parentId]} color={accent} />
            {v === tradingVillage ? <VillageFlow edges={flowEdges} /> : null}
            {v.houses.map((hs) => {
              const live = v === tradingVillage ? boardHouse(board, nameOf.get(hs.id)) : undefined;
              return (
              <group key={hs.id}>
                <group position={[hs.pos[0], 0, hs.pos[1]]} rotation={[0, hs.facing, 0]}>
                  <House accent={accent} busy={Math.max(busyOf(hs.id).busy, live?.status === "working" ? 0.6 : 0)} halted={halted} onClick={() => select({ kind: "department", id: hs.id })} />
                  {live ? <HouseBeacon color={halted ? "#ff5470" : STATUS_COLOR[live.status]} working={!halted && live.status === "working"} /> : null}
                </group>
                <Pulse at={hs.pos} since={pulses[hs.id]} color={accent} />
              </group>
              );
            })}
            {[0.6, 2.2, 3.8, 5.4].map((a) => <Lamp key={a} at={[v.center[0] + Math.cos(v.angle + a) * 7.2, v.center[1] + Math.sin(v.angle + a) * 7.2]} />)}
          </group>
        );
      })}
      {placed.map(({ view, target }) => (
        <group key={view.id}>
          <Person view={view} target={target} halted={halted} calm={calm} onClick={() => select({ kind: "agent", id: view.id })} />
          <Pulse at={target} since={pulses[view.id]} color={MOOD_COLOR[view.mood]} />
        </group>
      ))}
    </>
  );
}

export function Town() {
  const stop = useTown((s) => s.stop);
  const halted = !!stop && (stop.globalStop || stop.stopFile);
  const calm = useMemo(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false, []);
  const [pixel, setPixel] = useState(3);
  useEffect(() => {
    const f = () => setPixel(window.innerWidth < 700 ? 2 : Math.max(2.5, window.innerWidth / 480));
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  const labels = useLabelSpecs();
  return (
    <>
    <Canvas
      orthographic
      dpr={1}
      gl={{ antialias: false, powerPreference: "high-performance" }}
      camera={{ position: [70, 70, 70], zoom: 12, near: -500, far: 1000 }}
      onPointerMissed={() => useTown.getState().select(null)}
    >
      <Scene calm={calm} labels={labels} />
      <MapControls enableRotate={false} enableDamping={!calm} minZoom={4} maxZoom={30} screenSpacePanning makeDefault />
      <PixelPass pixelSize={pixel} halted={halted} calm={calm} />
    </Canvas>
    <LabelLayer specs={labels} />
    </>
  );
}
