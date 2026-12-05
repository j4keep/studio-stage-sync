import { ReactNode, useEffect, useRef, useState } from "react";
import { ArrowLeft, Bot, HelpCircle, LogOut, Volume2, VolumeX } from "lucide-react";
import GameMenu from "@/components/games/GameMenu";
import { confirmQuitGame } from "@/components/games/QuitGameButton";
import {
  BALL_COLORS,
  BALL_R,
  Ball,
  Group,
  MAX_SHOT_SPEED,
  POCKETS,
  ShotSimResult,
  TABLE_H,
  TABLE_W,
  canPlaceCueBall,
  groupBallIds,
  isStripe,
} from "@/lib/pool";
import { poolSfx } from "@/lib/pool-sfx";

const RAIL = 28;
const WORLD_W = TABLE_W + RAIL * 2;
const WORLD_H = TABLE_H + RAIL * 2;
const PLAYBACK_STEPS_PER_TICK = 5;
/** Balls render a bit larger than their true collision radius (BALL_R) purely for visibility —
 *  positions and all physics/aiming math stay on the real radius, only the drawn circle grows. */
const BALL_DRAW_R = BALL_R * 1.2;

type Vec = { x: number; y: number };

type Props = {
  balls: Ball[];
  playback: ShotSimResult | null;
  onPlaybackDone: () => void;
  interactive: boolean;
  ballInHand: boolean;
  onShoot: (angle: number, power: number) => void;
  onPlaceCue: (x: number, y: number) => void;
  myTurn: boolean;
  finished: boolean;
  myName: string;
  myAvatar: string | null;
  myGroup: Group | null;
  oppName: string;
  oppAvatar: string | null;
  oppGroup: Group | null;
  isComputer: boolean;
  turnLabel: string;
  muted: boolean;
  onToggleMute: () => void;
  onBack: () => void;
  onQuit?: () => void;
  howToPlay: string[];
  /** Live controls (go live / talk / viewers / chat) rendered in the side rail, never over the felt. */
  sideDock?: ReactNode;
};

/** Cast the aim ray from the cue ball forward, returning where it first meets a ball or a rail. */
function castAimRay(cue: Vec, angle: number, balls: Ball[]) {
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  let bestT = Infinity;
  let hitBall: Ball | null = null;
  for (const b of balls) {
    if (b.id === 0 || b.potted) continue;
    const ox = b.x - cue.x;
    const oy = b.y - cue.y;
    const proj = ox * dir.x + oy * dir.y;
    if (proj <= 0) continue;
    const closestX = cue.x + dir.x * proj;
    const closestY = cue.y + dir.y * proj;
    const distSq = (b.x - closestX) ** 2 + (b.y - closestY) ** 2;
    const r2 = (BALL_R * 2) ** 2;
    if (distSq < r2) {
      const backoff = Math.sqrt(r2 - distSq);
      const t = proj - backoff;
      if (t > 0 && t < bestT) {
        bestT = t;
        hitBall = b;
      }
    }
  }
  let railT = Infinity;
  if (dir.x > 0) railT = Math.min(railT, (TABLE_W - BALL_R - cue.x) / dir.x);
  if (dir.x < 0) railT = Math.min(railT, (BALL_R - cue.x) / dir.x);
  if (dir.y > 0) railT = Math.min(railT, (TABLE_H - BALL_R - cue.y) / dir.y);
  if (dir.y < 0) railT = Math.min(railT, (BALL_R - cue.y) / dir.y);
  const t = Math.max(0, Math.min(bestT, railT, 900));
  return {
    point: { x: cue.x + dir.x * t, y: cue.y + dir.y * t },
    hitBall: bestT < railT ? hitBall : null,
  };
}

function BallDot({ id, potted }: { id: number; potted: boolean }) {
  const stripe = isStripe(id);
  return (
    <span
      className="relative flex h-[12px] w-[12px] shrink-0 items-center justify-center rounded-full text-[7.5px] font-black transition-opacity"
      style={{
        background: stripe
          ? `linear-gradient(90deg, ${BALL_COLORS[id]} 30%, #f5f2ea 30% 70%, ${BALL_COLORS[id]} 70%)`
          : BALL_COLORS[id],
        color: stripe || id <= 7 ? "#111" : "#f5f2ea",
        opacity: potted ? 0.28 : 1,
        boxShadow: potted ? "none" : "0 1px 2px rgba(0,0,0,0.5)",
      }}
    >
      {id}
      {potted && <span className="absolute inset-0 rounded-full bg-black/55" />}
    </span>
  );
}

/** Stacks the 7 tracked balls in a single vertical column that grows downward off the table's
 *  edge, instead of a wide row that would otherwise bleed across the felt. */
function BallTrackerRow({ group, balls, align }: { group: Group | null; balls: Ball[]; align: "left" | "right" }) {
  if (!group) {
    return <span className="text-[8px] font-bold uppercase tracking-wide text-white/45">Open table</span>;
  }
  const ids = groupBallIds(group);
  return (
    <div
      className="flex flex-col items-center gap-px"
      style={{ justifyItems: align === "right" ? "end" : "start", justifyContent: align === "right" ? "end" : "start" }}
    >
      {ids.map((id) => (
        <BallDot key={id} id={id} potted={Boolean(balls.find((b) => b.id === id)?.potted)} />
      ))}
    </div>
  );
}

function PoolPod({
  name,
  avatarUrl,
  isComputer,
  group,
  balls,
  active,
  align = "left",
  size = "md",
  badge,
}: {
  name: string;
  avatarUrl?: string | null;
  isComputer?: boolean;
  group: Group | null;
  balls: Ball[];
  active: boolean;
  align?: "left" | "right";
  size?: "sm" | "md";
  /** Small glowing status pill shown under the pod instead of ever putting text on the table. */
  badge?: string;
}) {
  const avatarDim = size === "sm" ? "h-7 w-7" : "h-10 w-10";
  const initials = name.trim().split(/[\s-]+/).filter(Boolean).slice(0,2).map(part => part[0].toUpperCase()).join("") || "?";
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-1 text-center">
      <div className="flex w-full min-w-0 flex-col items-center gap-0.5">
        <div className="relative shrink-0">
          <div
            className={`flex items-center justify-center overflow-hidden rounded-full p-[2px] ${avatarDim}`}
            style={{
              background: active ? "hsl(var(--primary))" : "rgba(255,255,255,0.14)",
              boxShadow: active ? "0 0 14px hsl(var(--primary) / 0.6)" : undefined,
            }}
          >
            <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#0c1a12]">
              {avatarUrl ? (
                <img src={avatarUrl} alt={name} className="h-full w-full object-cover" />
              ) : isComputer ? (
                <Bot className="h-4 w-4 text-primary" />
              ) : (
                <span className="text-xs font-black text-primary">{initials}</span>
              )}
            </div>
          </div>
          {active && <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border-2 border-[#0c1a12] bg-primary" />}
        </div>
        <p title={name} aria-label={name} className="max-w-full truncate text-[10px] font-black leading-tight text-white">{isComputer ? "CPU" : initials}</p>
      </div>
      <BallTrackerRow group={group} balls={balls} align={align} />
      {badge && (
        <span
          className="max-w-full rounded-lg px-1 py-0.5 text-[7px] font-black uppercase leading-tight text-primary-foreground"
          style={{ background: "hsl(var(--primary))", boxShadow: "0 0 10px hsl(var(--primary) / 0.7)" }}
        >
          {badge}
        </span>
      )}
    </div>
  );
}

/** Vertical drag-to-charge power control, decoupled from the aim gesture on the table. */
function PowerSlider({
  disabled,
  onChange,
  onRelease,
}: {
  disabled: boolean;
  onChange: (power: number) => void;
  onRelease: (power: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ id: number; startY: number; travel: number } | null>(null);
  const valueRef = useRef(0);
  const callbacks = useRef({ disabled, onChange, onRelease });
  callbacks.current = { disabled, onChange, onRelease };
  const [fill, setFill] = useState(0);

  const reset = () => {
    drag.current = null;
    valueRef.current = 0;
    setFill(0);
    callbacks.current.onChange(0);
  };

  // Keep the whole rail touchable. Use relative movement so the player can
  // grab anywhere on the cue and pull back without hunting for a tiny handle.
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const update = (y: number) => {
      const current = drag.current;
      if (!current || callbacks.current.disabled) return;
      const power = Math.min(1, Math.abs(y - current.startY) / current.travel);
      valueRef.current = power;
      setFill(power);
      callbacks.current.onChange(power);
    };
    const down = (e: PointerEvent) => {
      if (callbacks.current.disabled || drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = { id: e.pointerId, startY: e.clientY, travel: Math.max(40, el.getBoundingClientRect().height * .72) };
      valueRef.current = 0;
      callbacks.current.onChange(0);
    };
    const move = (e: PointerEvent) => {
      if (drag.current?.id !== e.pointerId) return;
      e.preventDefault();
      update(e.clientY);
    };
    const up = (e: PointerEvent) => {
      if (drag.current?.id !== e.pointerId) return;
      e.preventDefault();
      if (e.type === "pointerup") update(e.clientY);
      const power = valueRef.current;
      const shoot = e.type === "pointerup" && !callbacks.current.disabled && power > .05;
      reset();
      if (shoot) callbacks.current.onRelease(power);
    };
    const cancel = () => { if (drag.current) reset(); };
    el.addEventListener("pointerdown", down, { passive: false });
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up, { passive: false });
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", cancel);
    return () => {
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", cancel);
      drag.current = null;
      callbacks.current.onChange(0);
    };
  }, []);
  useEffect(() => { if (disabled) reset(); }, [disabled]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col items-center gap-0.5">
      <span className="shrink-0 text-[8px] font-black uppercase tracking-wide text-white/60">Power</span>
      <div ref={trackRef} aria-label="Drag to charge shot power, release to shoot" aria-disabled={disabled}
        className="relative flex w-full min-h-[54px] flex-1 cursor-grab select-none items-stretch justify-center touch-none active:cursor-grabbing"
        style={{ touchAction: "none", WebkitUserSelect: "none", opacity: disabled ? .45 : 1 }}>
        <div className="pointer-events-none relative w-6 overflow-hidden rounded-full border border-black/40"
          style={{ background: "linear-gradient(180deg, #e8c78a 0%, #c99a5e 35%, #8a5a2b 70%, #5a3a1e 100%)", boxShadow: "inset 0 0 6px rgba(0,0,0,.5)" }}>
          <div className="absolute inset-0 flex flex-col justify-between px-1 py-2 opacity-40">
            {Array.from({ length: 10 }).map((_, i) => <div key={i} className="h-px w-full bg-black/40" />)}
          </div>
          <div className="absolute inset-x-0 bottom-0" style={{ height: `${fill * 100}%`, background: "linear-gradient(0deg,#169fff,#4dd0ff,#ffb020,#ff4d4d)", opacity: .88 }} />
          <div className="absolute inset-x-0 flex h-3 items-center justify-center" style={{ bottom: `calc(${fill * 100}% - ${fill * 12}px)` }}>
            <div className="h-1.5 w-[85%] rounded-full bg-white shadow-[0_0_8px_white]" />
          </div>
        </div>
      </div>
      <span className="shrink-0 text-[9px] font-black text-white/60">{Math.round(fill * 100)}</span>
    </div>
  );
}

export default function PoolTable({
  balls,
  playback,
  onPlaybackDone,
  interactive,
  ballInHand,
  onShoot,
  onPlaceCue,
  myTurn,
  finished,
  myName,
  myAvatar,
  myGroup,
  oppName,
  oppAvatar,
  oppGroup,
  isComputer,
  turnLabel,
  muted,
  onToggleMute,
  onBack,
  onQuit,
  howToPlay,
  sideDock,
}: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [help, setHelp] = useState(false);
  const [scale, setScale] = useState(1);

  // Mutable game-loop state, kept out of React state so the draw loop never re-renders.
  const stateRef = useRef({
    balls,
    playback: null as ShotSimResult | null,
    frameIdx: 0,
    firedIdx: 0,
    aimingDrag: false,
    aimAngle: 0,
    power: 0,
    placing: false,
    placement: null as Vec | null,
    interactive,
    ballInHand,
    finished,
    dots: null as Vec[] | null,
  });

  // Sync latest props into the ref every render.
  stateRef.current.balls = balls;
  stateRef.current.interactive = interactive;
  stateRef.current.ballInHand = ballInHand;
  stateRef.current.finished = finished;

  const onPlaybackDoneRef = useRef(onPlaybackDone);
  onPlaybackDoneRef.current = onPlaybackDone;
  const onShootRef = useRef(onShoot);
  onShootRef.current = onShoot;
  const onPlaceCueRef = useRef(onPlaceCue);
  onPlaceCueRef.current = onPlaceCue;

  // New playback assigned -> (re)start animation from frame 0.
  useEffect(() => {
    stateRef.current.playback = playback;
    stateRef.current.frameIdx = 0;
    stateRef.current.firedIdx = 0;
    if (playback) {
      stateRef.current.aimingDrag = false;
      stateRef.current.power = 0;
      stateRef.current.placing = false;
      const cue0 = playback.frames[0]?.find((b) => b.id === 0);
      if (cue0) {
        const speed = Math.hypot(cue0.vx, cue0.vy);
        poolSfx.strike(speed / MAX_SHOT_SPEED);
      }
      poolSfx.startRoll();
    } else {
      poolSfx.stopRoll();
    }
  }, [playback]);

  // Responsive sizing.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (!w || !h) return;
      const s = Math.min(w / WORLD_W, h / WORLD_H);
      setScale(s);
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  // Canvas backing store + draw loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !scale) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(WORLD_W * scale * dpr);
    canvas.height = Math.round(WORLD_H * scale * dpr);
    canvas.style.width = `${WORLD_W * scale}px`;
    canvas.style.height = `${WORLD_H * scale}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!stateRef.current.dots) {
      const dots: Vec[] = [];
      let seed = 42;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      for (let i = 0; i < 220; i++) dots.push({ x: rand() * TABLE_W, y: rand() * TABLE_H });
      stateRef.current.dots = dots;
    }

    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const st = stateRef.current;

      // Advance playback.
      let displayBalls = st.balls;
      if (st.playback) {
        const pb = st.playback;
        const lastIdx = pb.frames.length - 1;
        const prevIdx = st.frameIdx;
        st.frameIdx = Math.min(prevIdx + PLAYBACK_STEPS_PER_TICK, lastIdx);
        displayBalls = pb.frames[st.frameIdx];

        // Fire any sound events whose frame falls within the range we just advanced through,
        // scaled to how hard the balls actually collided.
        for (const e of pb.hitEvents) if (e.frame > st.firedIdx && e.frame <= st.frameIdx) poolSfx.click(e.speed);
        for (const e of pb.railEvents) if (e.frame > st.firedIdx && e.frame <= st.frameIdx) poolSfx.rail(e.speed);
        for (const f of pb.pocketFrames) if (f > st.firedIdx && f <= st.frameIdx) poolSfx.pocket();
        st.firedIdx = st.frameIdx;

        // Continuous rolling rumble, loudness/brightness tied to how fast the balls are moving.
        let totalSpeed = 0;
        for (const b of displayBalls) if (!b.potted) totalSpeed += Math.hypot(b.vx, b.vy);
        poolSfx.updateRoll(totalSpeed / (MAX_SHOT_SPEED * 2.2));

        if (st.frameIdx >= lastIdx) {
          st.playback = null;
          onPlaybackDoneRef.current();
        }
      } else if (st.placing && st.placement) {
        displayBalls = st.balls.map((b) => (b.id === 0 ? { ...b, x: st.placement!.x, y: st.placement!.y, potted: false } : b));
      }

      const px = scale * dpr;
      ctx.setTransform(px, 0, 0, px, 0, 0);
      ctx.clearRect(0, 0, WORLD_W, WORLD_H);

      // Outer shadow (lifts the table off the background).
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = "#000";
      roundRect(ctx, 0, 0, WORLD_W, WORLD_H, 26);
      ctx.fill();
      ctx.restore();

      // Wood rail — layered gradient for a bevelled, 3D edge.
      const railGrad = ctx.createLinearGradient(0, 0, WORLD_W, WORLD_H);
      railGrad.addColorStop(0, "#6b4526");
      railGrad.addColorStop(0.15, "#4a2c16");
      railGrad.addColorStop(0.5, "#2a180c");
      railGrad.addColorStop(0.85, "#3a2214");
      railGrad.addColorStop(1, "#5a3a1e");
      ctx.fillStyle = railGrad;
      roundRect(ctx, 0, 0, WORLD_W, WORLD_H, 26);
      ctx.fill();
      // Inner bevel highlight/shadow ring.
      ctx.save();
      roundRect(ctx, 3, 3, WORLD_W - 6, WORLD_H - 6, 23);
      ctx.clip();
      const bevel = ctx.createLinearGradient(0, 0, WORLD_W * 0.5, WORLD_H * 0.5);
      bevel.addColorStop(0, "rgba(255,255,255,0.22)");
      bevel.addColorStop(0.4, "rgba(255,255,255,0)");
      ctx.strokeStyle = bevel;
      ctx.lineWidth = 6;
      roundRect(ctx, 4, 4, WORLD_W - 8, WORLD_H - 8, 22);
      ctx.stroke();
      ctx.restore();

      // Cushion nose — the distinct trim band between the wood rail and the felt.
      const cushionInset = 12;
      ctx.save();
      roundRect(ctx, RAIL - cushionInset, RAIL - cushionInset, TABLE_W + cushionInset * 2, TABLE_H + cushionInset * 2, 12);
      ctx.clip();
      const cushionGrad = ctx.createLinearGradient(0, RAIL - cushionInset, 0, RAIL + TABLE_H + cushionInset);
      cushionGrad.addColorStop(0, "#0a4864");
      cushionGrad.addColorStop(0.5, "#083a52");
      cushionGrad.addColorStop(1, "#062c3e");
      ctx.fillStyle = cushionGrad;
      ctx.fillRect(RAIL - cushionInset, RAIL - cushionInset, TABLE_W + cushionInset * 2, TABLE_H + cushionInset * 2);
      ctx.restore();
      ctx.strokeStyle = "hsl(204 90% 62% / 0.5)";
      ctx.lineWidth = 1.5;
      roundRect(ctx, RAIL - cushionInset + 1.5, RAIL - cushionInset + 1.5, TABLE_W + cushionInset * 2 - 3, TABLE_H + cushionInset * 2 - 3, 11);
      ctx.stroke();

      // Felt.
      ctx.save();
      roundRect(ctx, RAIL, RAIL, TABLE_W, TABLE_H, 6);
      ctx.clip();
      const feltGrad = ctx.createRadialGradient(
        RAIL + TABLE_W / 2,
        RAIL + TABLE_H * 0.35,
        40,
        RAIL + TABLE_W / 2,
        RAIL + TABLE_H / 2,
        TABLE_W * 0.75,
      );
      feltGrad.addColorStop(0, "#12648a");
      feltGrad.addColorStop(0.55, "#0b4a68");
      feltGrad.addColorStop(1, "#052738");
      ctx.fillStyle = feltGrad;
      ctx.fillRect(RAIL, RAIL, TABLE_W, TABLE_H);

      // Subtle felt texture.
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      for (const d of st.dots!) {
        ctx.beginPath();
        ctx.arc(RAIL + d.x, RAIL + d.y, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
      // Bright trim line where the felt meets the cushion.
      ctx.strokeStyle = "hsl(204 100% 70% / 0.5)";
      ctx.lineWidth = 1.5;
      roundRect(ctx, RAIL + 3, RAIL + 3, TABLE_W - 6, TABLE_H - 6, 4);
      ctx.stroke();
      // Inner shadow for depth.
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 10;
      roundRect(ctx, RAIL + 5, RAIL + 5, TABLE_W - 10, TABLE_H - 10, 4);
      ctx.stroke();

      // Rail diamonds.
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      for (let i = 1; i < 8; i++) {
        const x = RAIL + (TABLE_W / 8) * i;
        if (Math.abs(x - (RAIL + TABLE_W / 2)) < 2) continue;
        ctx.beginPath();
        ctx.arc(x, RAIL - cushionInset - 10, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, RAIL + TABLE_H + cushionInset + 10, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 1; i < 4; i++) {
        const y = RAIL + (TABLE_H / 4) * i;
        ctx.beginPath();
        ctx.arc(RAIL - cushionInset - 10, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(RAIL + TABLE_W + cushionInset + 10, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Pockets — a leather lip ring around a deep black cup.
      for (const p of POCKETS) {
        const cx = RAIL + p.x;
        const cy = RAIL + p.y;
        ctx.beginPath();
        ctx.arc(cx, cy, p.r * 1.05, 0, Math.PI * 2);
        ctx.fillStyle = "#1c1108";
        ctx.fill();
        const g = ctx.createRadialGradient(cx, cy, p.r * 0.15, cx, cy, p.r * 0.85);
        g.addColorStop(0, "#000000");
        g.addColorStop(0.75, "#080808");
        g.addColorStop(1, "#2a1a0e");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, p.r * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Turn glow border.
      if (st.interactive) {
        ctx.strokeStyle = "hsl(204 100% 55% / 0.55)";
        ctx.lineWidth = 3;
        roundRect(ctx, RAIL - 3, RAIL - 3, TABLE_W + 6, TABLE_H + 6, 10);
        ctx.stroke();
      }

      const cue = displayBalls.find((b) => b.id === 0);

      // Aim guide + cue stick — persistent once it's your turn, not just mid-drag.
      if (st.interactive && !st.playback && !st.ballInHand && cue && !cue.potted) {
        const cuePos = { x: RAIL + cue.x, y: RAIL + cue.y };
        const ray = castAimRay(cue, st.aimAngle, displayBalls);
        ctx.save();
        ctx.setLineDash([6, 7]);
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cuePos.x, cuePos.y);
        ctx.lineTo(RAIL + ray.point.x, RAIL + ray.point.y);
        ctx.stroke();
        ctx.restore();

        if (ray.hitBall) {
          ctx.strokeStyle = "rgba(255,255,255,0.85)";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(RAIL + ray.point.x, RAIL + ray.point.y, BALL_DRAW_R, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Cue stick pulled back opposite the shot direction, charge driven by the side slider.
        const pull = 8 + Math.max(0, Math.min(1, st.power)) * 110;
        const tipGap = BALL_DRAW_R + pull;
        const dx = Math.cos(st.aimAngle);
        const dy = Math.sin(st.aimAngle);
        const tipX = cuePos.x - dx * tipGap;
        const tipY = cuePos.y - dy * tipGap;
        const buttX = cuePos.x - dx * (tipGap + 228);
        const buttY = cuePos.y - dy * (tipGap + 228);
        const midX = cuePos.x - dx * (tipGap + 9);
        const midY = cuePos.y - dy * (tipGap + 9);
        ctx.save();
        ctx.lineCap = "round";
        const stickGrad = ctx.createLinearGradient(buttX, buttY, midX, midY);
        stickGrad.addColorStop(0, "#5a3a1e");
        stickGrad.addColorStop(1, "#c99a5e");
        ctx.strokeStyle = stickGrad;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(buttX, buttY);
        ctx.lineTo(midX, midY);
        ctx.stroke();
        ctx.strokeStyle = "hsl(204 100% 55%)";
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.moveTo(midX, midY);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.restore();
      }

      // Ball-in-hand placement preview.
      if (st.placing && st.placement) {
        const ok = canPlaceCueBall(
          st.balls.filter((b) => b.id !== 0),
          st.placement.x,
          st.placement.y,
        );
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = ok ? "hsl(204 100% 55%)" : "#ff5050";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(RAIL + st.placement.x, RAIL + st.placement.y, BALL_DRAW_R + 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Balls.
      for (const b of displayBalls) {
        if (b.potted) continue;
        drawBall(ctx, RAIL + b.x, RAIL + b.y, b.id);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      poolSfx.stopRoll();
    };
  }, [scale]);

  // Pointer interaction.
  const canvasToTable = (clientX: number, clientY: number): Vec | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * WORLD_W - RAIL;
    const y = ((clientY - rect.top) / rect.height) * WORLD_H - RAIL;
    return { x, y };
  };

  const clampTable = (p: Vec): Vec => ({
    x: Math.max(BALL_R, Math.min(TABLE_W - BALL_R, p.x)),
    y: Math.max(BALL_R, Math.min(TABLE_H - BALL_R, p.y)),
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleDown = (e: PointerEvent) => {
      const st = stateRef.current;
      if (!st.interactive || st.playback || st.finished) return;
      const pt = canvasToTable(e.clientX, e.clientY);
      if (!pt) return;
      e.preventDefault();
      if (st.ballInHand) {
        st.placing = true;
        st.placement = clampTable(pt);
      } else {
        const cue = st.balls.find((b) => b.id === 0);
        if (!cue || cue.potted) return;
        st.aimingDrag = true;
        st.aimAngle = Math.atan2(pt.y - cue.y, pt.x - cue.x);
      }
      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    };

    const handleMove = (e: PointerEvent) => {
      const st = stateRef.current;
      const pt = canvasToTable(e.clientX, e.clientY);
      if (!pt) return;
      e.preventDefault();
      if (st.placing) {
        st.placement = clampTable(pt);
      } else if (st.aimingDrag) {
        const cue = st.balls.find((b) => b.id === 0);
        if (!cue) return;
        st.aimAngle = Math.atan2(pt.y - cue.y, pt.x - cue.x);
      }
    };

    const handleUp = () => {
      const st = stateRef.current;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      if (st.placing) {
        st.placing = false;
        const p = st.placement;
        st.placement = null;
        if (p && canPlaceCueBall(st.balls.filter((b) => b.id !== 0), p.x, p.y)) {
          onPlaceCueRef.current(p.x, p.y);
        }
        return;
      }
      st.aimingDrag = false;
    };

    canvas.addEventListener("pointerdown", handleDown);
    return () => {
      canvas.removeEventListener("pointerdown", handleDown);
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, []);

  const handlePowerChange = (power: number) => {
    stateRef.current.power = power;
  };

  const handlePowerRelease = (power: number) => {
    stateRef.current.power = 0;
    const st = stateRef.current;
    if (!st.interactive || st.playback || st.finished || st.ballInHand) return;
    if (power > 0.05) onShootRef.current(st.aimAngle, power);
  };

  const canShoot = interactive && !playback && !finished && !ballInHand;

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        background: "radial-gradient(90% 80% at 50% 0%, hsl(210 45% 16%) 0%, hsl(220 45% 9%) 45%, hsl(226 45% 5%) 100%)",
        // iPhones show this in landscape with the notch/home-indicator on a side edge —
        // keep every control clear of it instead of letting the rounded corners eat it.
        paddingLeft: "max(2px, env(safe-area-inset-left))",
        paddingRight: "max(2px, env(safe-area-inset-right))",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      {/* Full-height play surface. The opponent HUD and the power slider used to be two
          independently right-anchored elements that could overlap depending on content
          height — they're now one column, stacked top-to-bottom, so that's impossible. */}
      <div className="grid h-full min-h-0 w-full grid-cols-[36px_minmax(0,1fr)_40px] items-stretch gap-1">
        <div className="flex min-w-0 flex-col items-center pt-1"><PoolPod
          name={myName}
          avatarUrl={myAvatar}
          group={myGroup}
          balls={balls}
          active={myTurn && !finished}
          size="sm"
          badge={myTurn && !finished ? (ballInHand ? "Place cue" : "Your turn") : undefined}
        /></div>
        <div ref={wrapRef} className="flex min-h-0 min-w-0 h-full items-center justify-center overflow-hidden">
          <canvas ref={canvasRef} className="touch-none" style={{ touchAction: "none" }} />
        </div>
        <div className="flex h-full min-h-0 min-w-0 flex-col items-center gap-1 py-1">
          <div className="flex shrink-0 items-center gap-1">
            <GameMenu
              triggerClassName="flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-white active:scale-95"
              actions={[
                { key: "help", label: "How to Play", icon: HelpCircle, onClick: () => setHelp((v) => !v) },
                { key: "mute", label: muted ? "Unmute" : "Mute", icon: muted ? VolumeX : Volume2, onClick: onToggleMute, active: muted },
                { key: "back", label: "Back to Games", icon: ArrowLeft, onClick: onBack },
                ...(onQuit ? [{ key: "quit", label: "Quit Game", icon: LogOut, onClick: () => confirmQuitGame(onQuit), destructive: true }] : []),
              ]}
              extra={sideDock}
            />
          </div>
          <PoolPod
            name={oppName}
            avatarUrl={oppAvatar}
            isComputer={isComputer}
            group={oppGroup}
            balls={balls}
            active={!myTurn && !finished}
            align="right"
            size="sm"
            badge={!myTurn && !finished ? "Their turn" : undefined}
          />
          <div className="relative z-10 flex w-full min-h-[76px] flex-1 flex-col items-center pb-1">
            <PowerSlider disabled={!canShoot} onChange={handlePowerChange} onRelease={handlePowerRelease} />
          </div>
        </div>
      </div>

      {help ? (
        <ul className="absolute inset-x-6 top-10 z-30 space-y-1 rounded-xl bg-black/85 p-3 text-[10px] text-white/80 animate-fade-in">
          {howToPlay.map((line) => (
            <li key={line}>• {line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBall(ctx: CanvasRenderingContext2D, cx: number, cy: number, id: number) {
  const r = BALL_DRAW_R;

  // Soft contact shadow so balls read as sitting on the felt, not painted onto it.
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.18, cy + r * 0.32, r * 0.92, r * 0.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.filter = "blur(1.5px)";
  ctx.fill();
  ctx.restore();

  ctx.save();

  if (id === 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = "#f5f2ea";
    ctx.fill();
  } else if (isStripe(id)) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "#f5f2ea";
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = BALL_COLORS[id];
    ctx.fillRect(cx - r, cy - r * 0.42, r * 2, r * 0.84);
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = BALL_COLORS[id] ?? "#f5f2ea";
    ctx.fill();
  }

  // Glossy highlight.
  const gloss = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r * 1.1);
  gloss.addColorStop(0, "rgba(255,255,255,0.75)");
  gloss.addColorStop(0.25, "rgba(255,255,255,0.15)");
  gloss.addColorStop(1, "rgba(0,0,0,0.25)");
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  if (id > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = "#f5f2ea";
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.font = `700 ${Math.round(r * 0.5)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(id), cx, cy + 0.5);
  }
}
