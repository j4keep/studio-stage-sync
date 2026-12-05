import { useEffect, useRef, useState } from "react";
import { ArrowLeft, HelpCircle, LogOut, Volume2, VolumeX } from "lucide-react";
import GameMenu from "@/components/games/GameMenu";
import { confirmQuitGame } from "@/components/games/QuitGameButton";
import { ROUND_SECONDS, pointsForStreak } from "@/lib/knock-hockey-run";
import type { RoundResult } from "@/lib/knock-hockey-run";
import { knockHockeySfx } from "@/lib/knock-hockey-sfx";

// Portrait canvas — a hockey table is taller than it is wide, and this game plays in the
// phone's natural orientation (no rotate prompt) so there's real room to maneuver.
const VIEW_W = 480;
const VIEW_H = 940;
const RINK_X0 = 30;
const RINK_X1 = 450;
const RINK_CX = (RINK_X0 + RINK_X1) / 2;
const WALL_TOP = 80;
const WALL_BOTTOM = 860;
const GOAL_HALF_W = 105;
const GOALIE_Y = 160;
const GOALIE_R = 24;
/** How far the AI goalie's crease reaches (only used while it's defending the human's shot). */
const GOALIE_AI_HALF_RANGE = 46;
/** How far the human-controlled goalie can roam (defending the computer's shot) — full width. */
const GOALIE_ZONE_Y_MIN = WALL_TOP + 15;
const GOALIE_ZONE_Y_MAX = 420;
const CENTER_LINE_Y = 460;
const PADDLE_R = 30;
const PUCK_R = 15;
const PLAYER_MIN_Y = 490;
const PLAYER_MAX_Y = 820;
const FRICTION = 0.982;
const MAX_PUCK_SPEED = 1900;
const WALL_DAMPING = 0.82;
const SETTLE_SPEED = 55;
const TICK_MS = 16;

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

const PUCK_START = { x: RINK_CX, y: 600 };
const PADDLE_REST = { x: RINK_CX, y: 780 };

type Body = { x: number; y: number; vx: number; vy: number };

/**
 * Circle-vs-circle bounce, shared by both the paddle and the goalie. The bounce direction
 * follows the *striker's own velocity* (not the geometric contact normal) whenever the striker
 * is genuinely moving — the normal is only reliable for a slow/gentle touch. At drag speeds
 * fast enough to matter, a striker can remain "overlapping" the puck across two or three
 * consecutive samples while its position relative to the puck flips (effectively sweeping past
 * it), which made the normal-based direction unreliable and occasionally fired the puck
 * backwards. Following the striker's travel direction instead matches what the player actually
 * did (dragged this way, so the puck should go this way) regardless of exactly which sample
 * caught the contact.
 *
 * Called from both the 16ms physics tick *and* directly from the pointer-drag handlers — a
 * fast drag can move the paddle/goalie further in one pointermove than the physics tick's own
 * per-frame step, so checking only once per tick let quick strikes tunnel straight past the
 * puck without ever registering contact.
 */
function resolveStrikerHit(puck: Body, striker: Body, strikerR: number, minBounce: number): boolean {
  const dx = puck.x - striker.x;
  const dy = puck.y - striker.y;
  const dist = Math.hypot(dx, dy) || 0.001;
  if (dist >= strikerR + PUCK_R) return false;
  const nx = dx / dist;
  const ny = dy / dist;
  const strikerSpeed = Math.hypot(striker.vx, striker.vy);
  const puckSpeed = Math.hypot(puck.vx, puck.vy);
  let hit = false;
  if (strikerSpeed > 30) {
    // Pure velocity direction — no blending with the contact normal. Even a small normal
    // contribution can flip the sign of an axis where the normal and the velocity disagree
    // (e.g. the striker grazes the puck mostly from the side while travelling mostly
    // vertically), which sent pucks flying in a different direction than the player dragged.
    const dirx = striker.vx / strikerSpeed;
    const diry = striker.vy / strikerSpeed;
    const bounceSpeed = Math.max(strikerSpeed, minBounce) * 1.05;
    puck.vx = dirx * bounceSpeed;
    puck.vy = diry * bounceSpeed;
    hit = true;
  } else if (puckSpeed > minBounce) {
    // Striker is essentially still — a moving puck bounces off it along the contact normal.
    const bounceSpeed = Math.max(puckSpeed * 0.8, minBounce);
    puck.vx = nx * bounceSpeed;
    puck.vy = ny * bounceSpeed;
    hit = true;
  }
  const overlap = strikerR + PUCK_R - dist;
  puck.x += nx * overlap;
  puck.y += ny * overlap;
  return hit;
}

/** The goalie's block always repels on contact (never just rests against the puck), unlike the
 *  paddle, but otherwise follows the same "trust the striker's own direction" logic above. */
function resolveGoalieBlock(puck: Body, goalie: Body): boolean {
  const dx = puck.x - goalie.x;
  const dy = puck.y - goalie.y;
  const dist = Math.hypot(dx, dy) || 0.001;
  if (dist >= GOALIE_R + PUCK_R) return false;
  const nx = dx / dist;
  const ny = dy / dist;
  const goalieSpeed = Math.hypot(goalie.vx, goalie.vy);
  const puckSpeed = Math.hypot(puck.vx, puck.vy);
  const baseSpeed = Math.max(goalieSpeed, puckSpeed * 0.6, 180);
  if (goalieSpeed > 30) {
    // Pure velocity direction, same reasoning as resolveStrikerHit — blending in the contact
    // normal can flip the sign of an axis where the two disagree. The block always keeps a
    // downward push (below) so the puck can never continue straight through the goalie.
    const dirx = goalie.vx / goalieSpeed;
    const diry = goalie.vy / goalieSpeed;
    puck.vx = dirx * baseSpeed;
    puck.vy = Math.abs(diry * baseSpeed) + 60;
  } else {
    puck.vx = nx * baseSpeed;
    puck.vy = Math.abs(ny * baseSpeed) + 60;
  }
  const overlap = GOALIE_R + PUCK_R - dist;
  puck.x += nx * overlap;
  puck.y += ny * overlap;
  return true;
}

type Popup = { id: number; text: string; x: number; y: number };

export default function KnockHockeyRink({
  active,
  auto = false,
  continuous = false,
  onMatchComplete,
  skill = 0.65,
  myScore,
  oppScore,
  roundLabel,
  muted,
  onToggleMute,
  onBack,
  onQuit,
  howToPlay,
  onComplete,
}: {
  active: boolean;
  auto?: boolean;
  continuous?: boolean;
  onMatchComplete?: (scores: [number, number]) => void;
  skill?: number;
  myScore: number;
  oppScore: number;
  roundLabel: string;
  muted: boolean;
  onToggleMute: () => void;
  onBack: () => void;
  onQuit?: () => void;
  howToPlay: string[];
  onComplete: (result: RoundResult) => void;
}) {
  const [, force] = useState(0);
  const bump = () => force((n) => n + 1);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [onFire, setOnFire] = useState(false);
  const [timeLeft, setTimeLeft] = useState(ROUND_SECONDS);
  const [buzzer, setBuzzer] = useState(false);
  const [help, setHelp] = useState(false);
  const [flash, setFlash] = useState(false);
  const [roundPoints, setRoundPoints] = useState(0);
  const [matchScores, setMatchScores] = useState<[number, number]>([myScore, oppScore]);
  const matchScoreRef = useRef<[number, number]>([myScore, oppScore]);
  const matchCompleteRef = useRef(onMatchComplete);
  matchCompleteRef.current = onMatchComplete;
  const serveUntil = useRef(0);
  const stallAnchor = useRef({ x: RINK_CX, y: CENTER_LINE_Y, since: 0 });
  const targetRef = useRef<{x:number;y:number} | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pointerRef = useRef<number | null>(null);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  const puckRef = useRef({ x: PUCK_START.x, y: PUCK_START.y, vx: 0, vy: 0 });
  const paddleRef = useRef({ x: PADDLE_REST.x, y: PADDLE_REST.y, vx: 0, vy: 0 });
  const goalieRef = useRef({ x: RINK_CX, y: GOALIE_Y, vx: 0, vy: 0, targetX: RINK_CX });
  const draggingRef = useRef(false);
  const idleTicksRef = useRef(0);
  const streakRef = useRef(0);
  const bestStreakRef = useRef(0);
  const pointsRef = useRef(0);
  const goalsRef = useRef(0);
  const attemptsRef = useRef(0);
  const popupIdRef = useRef(0);
  const timeLeftRef = useRef(ROUND_SECONDS);
  const endedRef = useRef(false);
  const hitCooldownRef = useRef(0);
  /** Short debounce so a striker sweeping through the puck across several drag samples doesn't
   *  re-resolve the collision (and flip the bounce direction) multiple times in a row. */
  const resolveCooldownRef = useRef(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const goalieReactionRef = useRef(0);
  const aimBiasRef = useRef<1 | -1>(1);
  /** Who the human is dragging this round: the attacking paddle, or the defending goalie. */
  const autoRef = useRef(auto);
  autoRef.current = auto;

  useEffect(() => {
    if (!active) return;
    puckRef.current = { x: PUCK_START.x, y: PUCK_START.y, vx: 0, vy: 0 };
    paddleRef.current = { x: PADDLE_REST.x, y: PADDLE_REST.y, vx: 0, vy: 0 };
    goalieRef.current = { x: RINK_CX, y: GOALIE_Y, vx: 0, vy: 0, targetX: RINK_CX };
    draggingRef.current = false;
    idleTicksRef.current = 0;
    hitCooldownRef.current = 0;
    resolveCooldownRef.current = 0;
    aimBiasRef.current = Math.random() < 0.5 ? 1 : -1;
    streakRef.current = 0;
    bestStreakRef.current = 0;
    pointsRef.current = 0;
    goalsRef.current = 0;
    attemptsRef.current = 0;
    timeLeftRef.current = ROUND_SECONDS;
    endedRef.current = false;
    setTimeLeft(ROUND_SECONDS);
    setRoundPoints(0);
    matchScoreRef.current = [myScore, oppScore];
    setMatchScores([myScore, oppScore]);
    targetRef.current = null;
    pointerRef.current = null;
    serveUntil.current = performance.now() + 700;
    stallAnchor.current = { x: PUCK_START.x, y: PUCK_START.y, since: performance.now() };
    let completionTimer: number | undefined;
    setOnFire(false);
    setPopups([]);
    setBuzzer(false);
    bump();

    const finishRound = () => {
      if (endedRef.current) return;
      endedRef.current = true;
      knockHockeySfx.buzzer();
      setBuzzer(true);
      completionTimer = window.setTimeout(() => {
        completeRef.current({
          points: pointsRef.current,
          goals: goalsRef.current,
          attempts: attemptsRef.current,
          bestStreak: bestStreakRef.current,
        });
      }, 900);
    };

    const spawnPopup = (text: string, x: number, y: number) => {
      popupIdRef.current += 1;
      const p = { id: popupIdRef.current, text, x, y };
      setPopups((cur) => [...cur, p]);
      window.setTimeout(() => setPopups((cur) => cur.filter((q) => q.id !== p.id)), 850);
    };

    const resetPuck = () => {
      puckRef.current = { x: PUCK_START.x, y: PUCK_START.y, vx: 0, vy: 0 };
      idleTicksRef.current = 0;
      aimBiasRef.current = Math.random() < 0.5 ? 1 : -1;
    };

    const registerMiss = () => {
      streakRef.current = 0;
      setOnFire(false);
    };

    const registerGoal = () => {
      goalsRef.current += 1;
      const pts = pointsForStreak(streakRef.current);
      pointsRef.current += pts;
      setRoundPoints(pointsRef.current);
      streakRef.current += 1;
      bestStreakRef.current = Math.max(bestStreakRef.current, streakRef.current);
      const hot = streakRef.current >= 3;
      if (hot && streakRef.current === 3) {
        setOnFire(true);
        knockHockeySfx.onFire();
      }
      knockHockeySfx.goal();
      spawnPopup(hot ? `+${pts} ON FIRE!` : `+${pts} GOAL!`, RINK_CX, WALL_TOP + 90);
      setFlash(true);
      window.setTimeout(() => setFlash(false), 260);
    };

    // Countdown timer.
    const deadline = performance.now() + ROUND_SECONDS * 1000;
    const timerId = window.setInterval(() => {
      if (endedRef.current || continuous) return;
      timeLeftRef.current = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setTimeLeft(timeLeftRef.current);
      if (timeLeftRef.current <= 0) finishRound();
    }, 100);

    // Physics/game loop.
    const loop = window.setInterval(() => {
      if (endedRef.current) return;
      const dt = TICK_MS / 1000;
      const puck = puckRef.current;
      const paddle = paddleRef.current;
      const goalie = goalieRef.current;
      if (hitCooldownRef.current > 0) hitCooldownRef.current -= 1;
      if (resolveCooldownRef.current > 0) resolveCooldownRef.current -= 1;

      if (continuous) {
        if (performance.now() < serveUntil.current) return;
        const moveBody = (body: Body, x: number, y: number, maxSpeed: number) => {
          const dx = x - body.x, dy = y - body.y;
          const distance = Math.hypot(dx, dy);
          const fraction = distance > 0 ? Math.min(1, maxSpeed * dt / distance) : 0;
          body.vx = dx * fraction / dt; body.vy = dy * fraction / dt;
          body.x += dx * fraction; body.y += dy * fraction;
        };
        const target = targetRef.current;
        if (target) moveBody(paddle, target.x, target.y, 1500);
        else { paddle.vx = 0; paddle.vy = 0; }
        // Opponent attacks only when the puck is reachable; otherwise defends its own goal.
        const attacking = puck.y < CENTER_LINE_Y - 10;
        // Do not chase the puck from an impossible position behind the end rail.
        // Near a wall, approach from the open side instead of continually pinning it.
        const nearTop = puck.y < WALL_TOP + GOALIE_R + PUCK_R + 12;
        const nearSide = puck.x < RINK_X0 + GOALIE_R + PUCK_R + 12 || puck.x > RINK_X1 - GOALIE_R - PUCK_R - 12;
        const sideOffset = nearSide ? (puck.x < RINK_CX ? 48 : -48) : (puck.x < RINK_CX ? -12 : 12);
        const tx = clamp(attacking ? puck.x + sideOffset : puck.x, RINK_X0+GOALIE_R, RINK_X1-GOALIE_R);
        const ty = attacking ? clamp(puck.y + (nearTop ? 48 : -38), WALL_TOP+GOALIE_R, CENTER_LINE_Y-GOALIE_R) : GOALIE_Y;
        moveBody(goalie, tx, ty, 380 + skill * 330);
        const score = (side: 0 | 1) => {
          const next: [number, number] = [...matchScoreRef.current];
          next[side] += 1; matchScoreRef.current = next; setMatchScores(next);
          knockHockeySfx.goal();
          spawnPopup(side === 0 ? "GOAL!" : "RIVAL SCORES", RINK_CX, CENTER_LINE_Y);
          if (next[side] >= 7) {
            endedRef.current = true;
            completionTimer = window.setTimeout(() => matchCompleteRef.current?.(next), 600);
          } else {
            puckRef.current = {x:RINK_CX,y:CENTER_LINE_Y + (side===0?-65:65),vx:0,vy:0};
            paddleRef.current = {x:RINK_CX,y:PADDLE_REST.y,vx:0,vy:0};
            goalieRef.current = {x:RINK_CX,y:GOALIE_Y,vx:0,vy:0,targetX:RINK_CX};
            targetRef.current = null;
            serveUntil.current = performance.now() + 650;
            stallAnchor.current = {x: puckRef.current.x, y: puckRef.current.y, since: performance.now()};
            idleTicksRef.current = 0;
          }
        };
        // Small substeps prevent fast pucks passing through either paddle.
        for (let i=0;i<4;i++) {
          for (const [body,radius] of [[paddle,PADDLE_R],[goalie,GOALIE_R]] as [Body,number][]) {
            const dx=puck.x-body.x,dy=puck.y-body.y,dist=Math.hypot(dx,dy);
            if (dist < radius+PUCK_R) {
              const nx=dist>.001?dx/dist:0, ny=dist>.001?dy/dist:(body===paddle?-1:1);
              const relative=(puck.vx-body.vx)*nx+(puck.vy-body.vy)*ny;
              puck.x=body.x+nx*(radius+PUCK_R+.1); puck.y=body.y+ny*(radius+PUCK_R+.1);
              if(relative<0) { puck.vx-=1.9*relative*nx; puck.vy-=1.9*relative*ny; knockHockeySfx.paddleHit(Math.min(1,Math.abs(relative)/900)); }
            }
          }
          const speed=Math.hypot(puck.vx,puck.vy);
          if(speed>MAX_PUCK_SPEED){puck.vx*=MAX_PUCK_SPEED/speed;puck.vy*=MAX_PUCK_SPEED/speed;}
          puck.x+=puck.vx*dt/4; puck.y+=puck.vy*dt/4;
          if(puck.x<RINK_X0+PUCK_R){puck.x=RINK_X0+PUCK_R;puck.vx=Math.abs(puck.vx)*.92;}
          if(puck.x>RINK_X1-PUCK_R){puck.x=RINK_X1-PUCK_R;puck.vx=-Math.abs(puck.vx)*.92;}
          const mouth=Math.abs(puck.x-RINK_CX)<GOAL_HALF_W-PUCK_R;
          if(puck.y<WALL_TOP+PUCK_R){if(mouth&&puck.vy<0){score(0);break;}puck.y=WALL_TOP+PUCK_R;puck.vy=Math.abs(puck.vy)*.92;}
          if(puck.y>WALL_BOTTOM-PUCK_R){if(mouth&&puck.vy>0){score(1);break;}puck.y=WALL_BOTTOM-PUCK_R;puck.vy=-Math.abs(puck.vy)*.92;}
        }
        // A goal may have replaced the puck or ended the match during a substep.
        // Never apply recovery to that previous puck.
        if (endedRef.current || puckRef.current !== puck) { bump(); return; }
        puck.vx*=.993; puck.vy*=.993;
        // Use actual displacement, not velocity alone: repeated rail collisions can
        // produce nonzero velocity forever while the puck remains in one corner.
        const now = performance.now();
        const anchor = stallAnchor.current;
        if (Math.hypot(puck.x-anchor.x,puck.y-anchor.y)>PUCK_R*1.5) {
          stallAnchor.current = {x:puck.x,y:puck.y,since:now};
        } else if (now-anchor.since>=2200) {
          // Neutral face-off on the side where the puck stalled. Move both paddles
          // clear, preserve scores, and give control back without awarding a goal.
          const upper = puck.y < CENTER_LINE_Y;
          puck.x=RINK_CX;
          puck.y=CENTER_LINE_Y+(upper?-105:105);
          puck.vx=0; puck.vy=0;
          paddle.x=RINK_CX; paddle.y=PADDLE_REST.y; paddle.vx=0; paddle.vy=0;
          goalie.x=RINK_CX; goalie.y=GOALIE_Y; goalie.vx=0; goalie.vy=0;
          targetRef.current=null;
          stallAnchor.current={x:puck.x,y:puck.y,since:now};
          serveUntil.current=now+500;
          spawnPopup("PUCK RESET",RINK_CX,CENTER_LINE_Y);
        }
        bump(); return;
      }

      // Computer auto-play: paddle visually chases the puck. The actual shot (below) is aimed
      // deterministically at a goal corner rather than relying on emergent collision angles —
      // the same "closed-form aim, not physics-derived" approach used for Pop Shot's computer.
      // While the computer attacks, the human drags the goalie below to defend live.
      if (autoRef.current) {
        const followSpeed = 780 * skill;
        const targetX = clamp(puck.x, RINK_X0 + PADDLE_R, RINK_X1 - PADDLE_R);
        const targetY = clamp(puck.y + 50, PLAYER_MIN_Y, PLAYER_MAX_Y);
        const dx = targetX - paddle.x;
        const dy = targetY - paddle.y;
        const dist = Math.hypot(dx, dy) || 1;
        const step = Math.min(dist, followSpeed * dt);
        paddle.vx = (dx / dist) * step / dt;
        paddle.vy = (dy / dist) * step / dt;
        paddle.x += (dx / dist) * step;
        paddle.y += (dy / dist) * step;

        const puckSpeed = Math.hypot(puck.vx, puck.vy);
        const canStrike = Math.hypot(puck.x - paddle.x, puck.y - paddle.y) < PADDLE_R + PUCK_R + 12;
        if (canStrike && puckSpeed < 40 && hitCooldownRef.current <= 0) {
          const precision = 0.35 + skill * 0.55; // how close to the true corner the aim lands
          const targetGoalX = RINK_CX + aimBiasRef.current * (GOAL_HALF_W - 10) * precision;
          const ddx = targetGoalX - puck.x;
          const ddy = WALL_TOP + 6 - puck.y;
          const ddist = Math.hypot(ddx, ddy) || 1;
          const shotSpeed = 1500 + skill * 500;
          puck.vx = (ddx / ddist) * shotSpeed;
          puck.vy = (ddy / ddist) * shotSpeed;
          attemptsRef.current += 1;
          hitCooldownRef.current = 40;
          knockHockeySfx.paddleHit(0.7);
        }

        // Goalie AI is dormant — the human drags it live during the computer's round.
        goalie.vx = 0;
      } else {
        // Goalie AI: tracks the puck's x with a reaction lag, confined to its crease.
        // Higher skill = shorter reaction lag and a faster crease slide.
        const goalieReactionLag = 0.22 - skill * 0.14;
        const goalieMaxSpeed = 200 + skill * 200;
        goalieReactionRef.current += dt;
        if (goalieReactionRef.current > goalieReactionLag) {
          goalieReactionRef.current = 0;
          goalie.targetX = clamp(puck.x, RINK_CX - GOALIE_AI_HALF_RANGE, RINK_CX + GOALIE_AI_HALF_RANGE);
        }
        const maxStep = goalieMaxSpeed * dt;
        const gdx = clamp(goalie.targetX - goalie.x, -maxStep, maxStep);
        goalie.x += gdx;
        goalie.y = GOALIE_Y;
      }

      // Paddle-puck collision (human control only — auto's shot is fired deterministically
      // above). Also checked live from the drag handlers themselves; this tick-based check
      // catches the other case, a fast puck falling back into a now-stationary paddle.
      if (!autoRef.current && resolveCooldownRef.current <= 0) {
        const hit = resolveStrikerHit(puck, paddle, PADDLE_R, 60);
        if (hit) {
          resolveCooldownRef.current = 6;
          knockHockeySfx.paddleHit(Math.min(1, Math.hypot(puck.vx, puck.vy) / 900));
          if (hitCooldownRef.current <= 0) {
            attemptsRef.current += 1;
            hitCooldownRef.current = 15;
          }
        }
      }

      // Goalie-puck collision (block) — always repels on contact. Also checked live from the
      // drag handler while the human is defending, for the same reason as the paddle above.
      if (resolveCooldownRef.current <= 0 && resolveGoalieBlock(puck, goalie)) {
        resolveCooldownRef.current = 6;
        knockHockeySfx.block();
      }

      // Integrate puck motion + friction.
      const speed = Math.hypot(puck.vx, puck.vy);
      if (speed > MAX_PUCK_SPEED) { puck.vx *= MAX_PUCK_SPEED / speed; puck.vy *= MAX_PUCK_SPEED / speed; }
      puck.x += puck.vx * dt;
      puck.y += puck.vy * dt;
      puck.vx *= FRICTION;
      puck.vy *= FRICTION;

      // Side walls.
      if (puck.x - PUCK_R < RINK_X0) {
        puck.x = RINK_X0 + PUCK_R;
        puck.vx = Math.abs(puck.vx) * WALL_DAMPING;
        if (Math.hypot(puck.vx, puck.vy) > 40) knockHockeySfx.wallBounce();
      } else if (puck.x + PUCK_R > RINK_X1) {
        puck.x = RINK_X1 - PUCK_R;
        puck.vx = -Math.abs(puck.vx) * WALL_DAMPING;
        if (Math.hypot(puck.vx, puck.vy) > 40) knockHockeySfx.wallBounce();
      }

      // Top: goal check or wall bounce.
      if (puck.y - PUCK_R < WALL_TOP) {
        const inGoalMouth = Math.abs(puck.x - RINK_CX) < GOAL_HALF_W - PUCK_R * 0.5;
        if (inGoalMouth && puck.vy < 0) {
          registerGoal();
          resetPuck();
        } else {
          puck.y = WALL_TOP + PUCK_R;
          puck.vy = Math.abs(puck.vy) * WALL_DAMPING;
          if (Math.hypot(puck.vx, puck.vy) > 40) knockHockeySfx.wallBounce();
        }
      }

      // Own goal ends the attempt; the rest of the end rail rebounds the puck.
      if (puck.y + PUCK_R > WALL_BOTTOM) {
        const inGoal = Math.abs(puck.x - RINK_CX) < GOAL_HALF_W - PUCK_R * .5;
        if (inGoal && puck.vy > 0) {
          registerMiss();
          spawnPopup("OWN GOAL · MISS", RINK_CX, WALL_BOTTOM - 90);
          resetPuck();
        } else {
          puck.y = WALL_BOTTOM - PUCK_R;
          puck.vy = -Math.abs(puck.vy) * WALL_DAMPING;
        }
      }

      // Settle detection — a dead/slow puck sitting still gets nudged back to center.
      if (Math.hypot(puck.vx, puck.vy) < SETTLE_SPEED) {
        idleTicksRef.current += 1;
        if (idleTicksRef.current > 30) resetPuck();
      } else {
        idleTicksRef.current = 0;
      }

      bump();
    }, TICK_MS);

    return () => {
      window.clearInterval(loop);
      window.clearInterval(timerId);
      if (completionTimer !== undefined) window.clearTimeout(completionTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const canvasToView = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(matrix.inverse());
    return { x: local.x, y: local.y };
  };

  const movePaddleTo = (x: number, y: number) => {
    const p = paddleRef.current;
    const nx = clamp(x, RINK_X0 + PADDLE_R, RINK_X1 - PADDLE_R);
    const ny = clamp(y, PLAYER_MIN_Y, PLAYER_MAX_Y);
    p.vx = (nx - p.x) / (TICK_MS / 1000);
    p.vy = (ny - p.y) / (TICK_MS / 1000);
    p.x = nx;
    p.y = ny;
    // Checked here too, not just once per physics tick — a fast drag can otherwise move the
    // paddle clean past the puck between two pointermove events without ever overlapping it
    // at a tick boundary. Gated by the same short debounce as the tick check so a striker
    // sweeping through the puck across several drag samples resolves the hit exactly once.
    if (resolveCooldownRef.current <= 0 && resolveStrikerHit(puckRef.current, p, PADDLE_R, 60)) {
      resolveCooldownRef.current = 6;
      knockHockeySfx.paddleHit(Math.min(1, Math.hypot(puckRef.current.vx, puckRef.current.vy) / 900));
      if (hitCooldownRef.current <= 0) {
        attemptsRef.current += 1;
        hitCooldownRef.current = 15;
      }
    }
  };

  const moveGoalieTo = (x: number, y: number) => {
    const g = goalieRef.current;
    const nx = clamp(x, RINK_X0 + GOALIE_R, RINK_X1 - GOALIE_R);
    const ny = clamp(y, GOALIE_ZONE_Y_MIN, GOALIE_ZONE_Y_MAX);
    g.vx = (nx - g.x) / (TICK_MS / 1000);
    g.vy = (ny - g.y) / (TICK_MS / 1000);
    g.x = nx;
    g.y = ny;
    if (resolveCooldownRef.current <= 0 && resolveGoalieBlock(puckRef.current, g)) {
      resolveCooldownRef.current = 6;
      knockHockeySfx.block();
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!active || endedRef.current || pointerRef.current !== null) return;
    const pt = canvasToView(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    pointerRef.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    draggingRef.current = true;
    if (continuous) targetRef.current = {x:clamp(pt.x,RINK_X0+PADDLE_R,RINK_X1-PADDLE_R),y:clamp(pt.y,CENTER_LINE_Y+PADDLE_R,WALL_BOTTOM-PADDLE_R)};
    else if (auto) moveGoalieTo(pt.x, pt.y);
    else movePaddleTo(pt.x, pt.y);
    bump();
  };
  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current || endedRef.current || pointerRef.current !== e.pointerId) return;
    const pt = canvasToView(e.clientX, e.clientY);
    if (!pt) return;
    if (continuous) targetRef.current = {x:clamp(pt.x,RINK_X0+PADDLE_R,RINK_X1-PADDLE_R),y:clamp(pt.y,CENTER_LINE_Y+PADDLE_R,WALL_BOTTOM-PADDLE_R)};
    else if (auto) moveGoalieTo(pt.x, pt.y);
    else movePaddleTo(pt.x, pt.y);
  };
  const handlePointerUp = (e: React.PointerEvent) => {
    if (pointerRef.current !== e.pointerId) return;
    pointerRef.current = null;
    targetRef.current = null;
    draggingRef.current = false;
    if (auto) {
      goalieRef.current.vx = 0;
      goalieRef.current.vy = 0;
    } else {
      paddleRef.current.vx = 0;
      paddleRef.current.vy = 0;
    }
  };

  if (!active) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[hsl(210,45%,8%)] text-white">
        <p className="text-sm font-black uppercase tracking-wide text-white/60">{roundLabel}</p>
        <p className="text-xs text-white/40">Waiting for the other round to finish…</p>
      </div>
    );
  }

  const puck = puckRef.current;
  const paddle = paddleRef.current;
  const goalie = goalieRef.current;
  const urgent = timeLeft <= 5;

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        background: "linear-gradient(180deg, hsl(210 50% 16%) 0%, hsl(212 50% 9%) 45%, hsl(214 50% 6%) 100%)",
      }}
    >
      <style>{`
        @keyframes kh-pop { 0% { transform: translateY(0) scale(0.6); opacity: 0; } 25% { transform: translateY(-6px) scale(1.2); opacity: 1; } 100% { transform: translateY(-50px) scale(1); opacity: 0; } }
        @keyframes kh-buzzer { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
        .kh-pop { animation: kh-pop 850ms ease-out forwards; }
        .kh-buzzer { animation: kh-buzzer 0.4s ease-in-out 2; }
      `}</style>

      {/* Rink area — starts below the scoreboard so the goal is never hidden behind it. */}
      <div
        ref={containerRef}
        className="absolute inset-x-0 bottom-8 touch-none select-none"
        style={{ top: "calc(5.4rem + env(safe-area-inset-top))", touchAction: "none" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
      >
        <svg ref={svgRef} viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="xMidYMid meet" className="block h-full w-full">
          <defs>
            <linearGradient id="kh-ice" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f0f9ff" />
              <stop offset="100%" stopColor="#b5d9e9" />
            </linearGradient>
            <linearGradient id="kh-rail" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#526878"/><stop offset=".5" stopColor="#172737"/><stop offset="1" stopColor="#405464"/></linearGradient>
            <radialGradient id="kh-blue" cx=".32" cy=".24" r=".85"><stop stopColor="#83c8ff"/><stop offset=".5" stopColor="#2778ce"/><stop offset="1" stopColor="#102b60"/></radialGradient>
            <radialGradient id="kh-red" cx=".32" cy=".24" r=".85"><stop stopColor="#ffb6a4"/><stop offset=".5" stopColor="#d44343"/><stop offset="1" stopColor="#681b24"/></radialGradient>
            <radialGradient id="kh-puck" cx=".3" cy=".2"><stop stopColor="#606b77"/><stop offset=".7" stopColor="#20252b"/><stop offset="1" stopColor="#080a0d"/></radialGradient>
            <pattern id="kh-net" width="15" height="13" patternUnits="userSpaceOnUse"><path d="M0 0H15V13" fill="none" stroke="#a4b5c4" strokeWidth="1" opacity=".65"/></pattern>
            <pattern id="kh-perf" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r=".65" fill="#315a73" opacity=".13"/></pattern>
          </defs>

          {/* Continuous table frame and two open goal mouths. */}
          <rect x={RINK_X0-13} y={WALL_TOP-13} width={RINK_X1-RINK_X0+26} height={WALL_BOTTOM-WALL_TOP+26} rx="18" fill="url(#kh-rail)" stroke="#708596" strokeWidth="2"/>
          <rect x={RINK_X0} y={WALL_TOP} width={RINK_X1-RINK_X0} height={WALL_BOTTOM-WALL_TOP} rx="4" fill="url(#kh-ice)" />
          <rect x={RINK_X0} y={WALL_TOP} width={RINK_X1-RINK_X0} height={WALL_BOTTOM-WALL_TOP} fill="url(#kh-perf)"/>
          <path d={`M${RINK_CX-GOAL_HALF_W} ${WALL_TOP} H${RINK_X0} V${WALL_BOTTOM} H${RINK_CX-GOAL_HALF_W} M${RINK_CX+GOAL_HALF_W} ${WALL_TOP} H${RINK_X1} V${WALL_BOTTOM} H${RINK_CX+GOAL_HALF_W}`} fill="none" stroke="#122536" strokeWidth="5"/>
          <line x1={RINK_X0} y1={CENTER_LINE_Y} x2={RINK_X1} y2={CENTER_LINE_Y} stroke="#c95562" strokeWidth="3" opacity=".7"/>
          <circle cx={RINK_CX} cy={CENTER_LINE_Y} r="62" fill="none" stroke="#427da8" strokeWidth="3" opacity=".6"/>
          <circle cx={RINK_CX} cy={CENTER_LINE_Y} r="5" fill="#427da8"/>
          <text x={RINK_CX} y={CENTER_LINE_Y-80} textAnchor="middle" fill="#315f80" opacity=".4" fontSize="18" fontWeight="900" letterSpacing="3">YAJ HOCKEY</text>
          {[WALL_TOP,WALL_BOTTOM].map((y,i)=><g key={y}>
            <path d={`M${RINK_CX-72} ${y} A72 72 0 0 ${i===0?0:1} ${RINK_CX+72} ${y}`} fill={i===0?"#e6a5ac":"#8fc5ed"} fillOpacity=".25" stroke={i===0?"#be5260":"#3d83c0"} strokeWidth="2"/>
            <rect x={RINK_CX-GOAL_HALF_W} y={i===0?y-48:y} width={GOAL_HALF_W*2} height="48" rx="6" fill="#16232e"/>
            <rect x={RINK_CX-GOAL_HALF_W} y={i===0?y-48:y} width={GOAL_HALF_W*2} height="48" rx="6" fill="url(#kh-net)"/>
            <path d={`M${RINK_CX-GOAL_HALF_W} ${y} V${i===0?y-48:y+48} H${RINK_CX+GOAL_HALF_W} V${y}`} stroke={i===0?"#e35a62":"#459cf2"} strokeWidth="5" strokeLinejoin="round" fill="none"/>
            <line x1={RINK_CX-GOAL_HALF_W} y1={y} x2={RINK_CX+GOAL_HALF_W} y2={y} stroke={i===0?"#e35a62":"#459cf2"} strokeDasharray="6 6" strokeWidth="2"/>
          </g>)}
          <line x1={RINK_X0} y1={auto?GOALIE_ZONE_Y_MAX:PLAYER_MIN_Y} x2={RINK_X1} y2={auto?GOALIE_ZONE_Y_MAX:PLAYER_MIN_Y} stroke={auto?"#be5260":"#438cc7"} strokeWidth="2" strokeDasharray="8 8" opacity=".35"/>

          {/* Goalie */}
          <g transform={`translate(${goalie.x} ${goalie.y})`}>
            <ellipse cx="0" cy="8" rx={GOALIE_R * 0.9} ry="7" fill="rgba(0,0,0,0.2)" />
            <circle r={GOALIE_R} fill="url(#kh-red)" stroke="#7a1614" strokeWidth="2.5" />
            <circle r={GOALIE_R * 0.5} fill="#f8f6f0" />
          </g>

          {/* Player paddle */}
          <g transform={`translate(${paddle.x} ${paddle.y})`}>
            <ellipse cx="0" cy="8" rx={PADDLE_R * 0.9} ry="7" fill="rgba(0,0,0,0.25)" />
            <circle r={PADDLE_R} fill="url(#kh-blue)" stroke="#12275c" strokeWidth="3" />
            <circle r={PADDLE_R * 0.5} fill="#f8f6f0" />
          </g>

          {/* Puck */}
          <g transform={`translate(${puck.x} ${puck.y})`}>
            <circle r={PUCK_R} fill="url(#kh-puck)" stroke="#000" strokeWidth="1.6" />
            <circle r={PUCK_R * 0.4} fill="#333" />
          </g>
        </svg>

        {flash && <div className="pointer-events-none absolute inset-0 bg-white/25" />}

        {popups.map((p) => (
          <span
            key={p.id}
            className="kh-pop pointer-events-none absolute -translate-x-1/2 rounded-full bg-[#f0d84c] px-2.5 py-1 text-[12px] font-black text-black"
            style={{ left: `${(p.x / VIEW_W) * 100}%`, top: `${(p.y / VIEW_H) * 100}%` }}
          >
            {p.text}
          </span>
        ))}

        {onFire && (
          <span className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-gradient-to-r from-orange-500 to-red-600 px-3 py-1 text-[11px] font-black uppercase tracking-wide text-white shadow-lg animate-pulse">
            🔥 On Fire!
          </span>
        )}

        {buzzer && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="kh-buzzer rounded-xl border-2 border-[#f0d84c] bg-black/70 px-5 py-2 text-2xl font-black uppercase tracking-widest text-[#f0d84c]">
              Time!
            </span>
          </div>
        )}

        {help ? (
          <ul className="absolute inset-x-6 top-16 z-30 space-y-1 rounded-xl bg-black/85 p-3 text-[11px] text-white/80 animate-fade-in">
            {howToPlay.map((line) => (
              <li key={line}>• {line}</li>
            ))}
          </ul>
        ) : null}

        {!help && (
          <p className="pointer-events-none absolute -bottom-6 inset-x-2 text-center text-[10px] font-semibold text-white/65">
            {continuous ? "Drag your blue paddle — attack and defend" : auto ? "Drag your red goalie to block their shot" : "Drag your blue paddle to knock the puck into the goal"}
          </p>
        )}
      </div>

      {/* Scoreboard HUD */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between px-2 pt-2">
                <div
          className="flex items-center rounded-2xl border-2 px-1 py-1"
          style={{ borderColor: "rgba(240,216,76,0.35)", background: "rgba(10,6,4,0.88)", boxShadow: "0 4px 14px rgba(0,0,0,0.5)" }}
        >
          <div className="flex flex-col items-center px-2.5">
            <span className="text-[8px] font-black uppercase tracking-wide text-blue-300">You</span>
            <span className="text-xl font-black leading-none text-blue-300" style={{ textShadow: "0 0 8px rgba(96,165,250,0.85)" }}>
              {continuous ? matchScores[0] : myScore + (auto ? 0 : roundPoints)}
            </span>
          </div>
          <div className="flex flex-col items-center border-x border-white/15 px-3">
            <span
              className={`font-mono text-[26px] font-black leading-none tabular-nums text-red-500 ${urgent ? "animate-pulse" : ""}`}
              style={{ textShadow: "0 0 10px rgba(239,68,68,0.9)" }}
            >
              {continuous ? "7" : "0:" + String(timeLeft).padStart(2, "0")}
            </span>
            <span className="text-[7px] font-bold uppercase tracking-widest text-white/40">{continuous ? "First to" : "Round Clock"}</span>
          </div>
          <div className="flex flex-col items-center px-2.5">
            <span className="text-[8px] font-black uppercase tracking-wide text-red-300">Rival</span>
            <span className="text-xl font-black leading-none text-red-300" style={{ textShadow: "0 0 8px rgba(248,113,113,0.85)" }}>
              {continuous ? matchScores[1] : oppScore + (auto ? roundPoints : 0)}
            </span>
          </div>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          <GameMenu
            triggerClassName="flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1.5 text-white active:scale-95"
            actions={[
              { key: "help", label: "How to Play", icon: HelpCircle, onClick: () => setHelp((v) => !v) },
              { key: "mute", label: muted ? "Unmute" : "Mute", icon: muted ? VolumeX : Volume2, onClick: onToggleMute, active: muted },
              { key: "back", label: "Back to Games", icon: ArrowLeft, onClick: onBack },
              ...(onQuit ? [{ key: "quit", label: "Quit Game", icon: LogOut, onClick: () => confirmQuitGame(onQuit), destructive: true }] : []),
            ]}
          />
        </div>
      </div>
      <p className="pointer-events-none absolute inset-x-0 top-[4.1rem] z-30 text-center text-[10px] font-bold text-white/65">{roundLabel}</p>
    </div>
  );
}
