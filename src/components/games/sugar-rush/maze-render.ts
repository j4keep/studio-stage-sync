/**
 * YAJ Sugar Rush maze renderer — original hand-drawn 2D canvas art (no external assets):
 * candy-street floors, frosting walls, gummy bridges, chocolate tunnels, lollipop gates,
 * syrup puddles, a donut-corner shop plaza, and simple original shapes for every
 * collectible/hazard/power-up. Nothing here is modeled on any existing maze game's art.
 */

import { CandyCityMap } from "@/lib/sugar-rush-map";
import { SugarRushMazeState, cartWorldPos } from "@/lib/sugar-rush-maze";
import { CANDY_SPRITES } from "./assets";

const candyImages: HTMLImageElement[] = typeof Image === "undefined" ? [] : CANDY_SPRITES.map((src) => {
  const img = new Image();
  img.src = src;
  return img;
});

const candyImageFor = (id: string) => candyImages.length ? candyImages[Math.abs(Array.from(id).reduce((n, ch) => n + ch.charCodeAt(0), 0)) % candyImages.length] : undefined;

export type Camera = { x: number; y: number; scale: number };

// Slightly wider view than the original so intersections and incoming hazards are readable.
const VIEW_CELLS_H = 10.2;

export function makeCamera(target: { x: number; y: number }, map: CandyCityMap, w: number, h: number, prev?: Camera): Camera {
  const vh = VIEW_CELLS_H * map.cellSize;
  const mapW = map.cols * map.cellSize;
  const mapH = map.rows * map.cellSize;
  // Landscape/fullscreen fix: never let the maze become a narrow strip with empty side gutters.
  // The normal vertical scale preserves gameplay framing; the width scale only zooms in when the
  // entire map would otherwise be narrower than the available viewport.
  const scale = Math.max(h / vh, w / (mapW + map.cellSize * 1.4));
  const vw = w / scale;
  // IMPORTANT: when landscape width determines the scale, the *actual* visible
  // world-height is smaller than `vh`. Camera edge clamping must use this
  // real viewport height or the first maze row can be pushed behind Safari chrome.
  const visibleWorldH = h / scale;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  // Dead-zone camera: the actor can move naturally around the middle of the screen without
  // constant camera jitter, but can never drift into the HUD/screen edge.
  const clampX = (x: number) => mapW <= vw ? mapW / 2 : clamp(x, vw / 2, mapW - vw / 2);

  // Landscape Safari/browser chrome can visually cover the very top of a fullscreen canvas.
  // Reserve a real screen-space safe zone so the TOP frosting wall, its openings, and an actor
  // travelling through the first row always remain visible below the browser/game controls.
  // This is intentionally asymmetric: we need much more room at the top than at the bottom.
  const landscape = w > h;
  const topSafePx = landscape ? Math.min(96, h * 0.16) : Math.min(76, h * 0.11);
  const topEdgePad = Math.max(map.cellSize * 0.42, topSafePx / scale);
  const bottomEdgePad = map.cellSize * 0.28;

  // Use the REAL visible world height here. In landscape, `scale` is often set
  // by width (`w / mapW`), so using the fixed 8.65-cell `vh` incorrectly pushes
  // the camera downward and clips the top frosting border + actors in row 1.
  const topCenter = visibleWorldH / 2 - topEdgePad;
  const bottomCenter = mapH - visibleWorldH / 2 + bottomEdgePad;
  const clampY = (y: number) =>
    mapH <= visibleWorldH
      ? mapH / 2
      : clamp(y, topCenter, bottomCenter);
  if (!prev) return { x: clampX(target.x), y: clampY(target.y), scale };

  let tx = prev.x;
  let ty = prev.y;
  const dx = target.x - prev.x;
  const dy = target.y - prev.y;
  const safeX = vw * 0.17;
  const safeTop = visibleWorldH * 0.15;
  const safeBottom = visibleWorldH * 0.19;
  if (dx > safeX) tx = target.x - safeX;
  else if (dx < -safeX) tx = target.x + safeX;
  if (dy > safeBottom) ty = target.y - safeBottom;
  else if (dy < -safeTop) ty = target.y + safeTop;

  tx = clampX(tx);
  ty = clampY(ty);
  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
  return { x: lerp(prev.x, tx, 0.22), y: lerp(prev.y, ty, 0.22), scale };
}

function star(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, r2: number) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r2;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
}

export function drawCandyCity(g: CanvasRenderingContext2D, st: SugarRushMazeState, cam: Camera, w: number, h: number) {
  const map = st.map;
  const palette = st.stage === 2 ? {floor:["#c6a282","#d9b397"], plaza:"#d5a36e", wall:["#56321d","#9b633d","#d59a64","#ffe3b3"]} : st.stage === 3 ? {floor:["#a9a1cd","#bbb4df"],plaza:"#8e87b8",wall:["#443468","#7959a7","#b09bdc","#f0e4ff"]} : {floor:["#edb9b5","#f2c4bc"],plaza:"#bb86b9",wall:["#8f345c","#e4779d","#ffd4df","#fff4ed"]};
  const CELL = map.cellSize;
  g.save();
  g.clearRect(0, 0, w, h);

  const bg = g.createLinearGradient(0, 0, 0, h);
  if (st.rushActive) {
    bg.addColorStop(0, "#3a0f52");
    bg.addColorStop(1, "#1c0630");
  } else {
    bg.addColorStop(0, "#32175a");
    bg.addColorStop(1, "#1d0c36");
  }
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  const toScreenX = (x: number) => (x - cam.x) * cam.scale + w / 2;
  const toScreenY = (y: number) => (y - cam.y) * cam.scale + h / 2;

  const vw = w / cam.scale;
  const vh = h / cam.scale;
  const c0 = Math.max(0, Math.floor((cam.x - vw / 2) / CELL) - 1);
  const c1 = Math.min(map.cols - 1, Math.ceil((cam.x + vw / 2) / CELL) + 1);
  const r0 = Math.max(0, Math.floor((cam.y - vh / 2) / CELL) - 1);
  const r1 = Math.min(map.rows - 1, Math.ceil((cam.y + vh / 2) / CELL) + 1);

  const inPlaza = (c: number, r: number) => map.shopPlaza.some((p) => p.c === c && p.r === r);

  // ── Floors ─────────────────────────────────────────────────────────────────
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const x = toScreenX(c * CELL);
      const y = toScreenY(r * CELL);
      const s = CELL * cam.scale;
      const checker = (c + r) % 2 === 0;
      g.fillStyle = inPlaza(c, r) ? palette.plaza : palette.floor[checker ? 1 : 0];
      g.fillRect(x, y, s + 1, s + 1);
      g.fillStyle = "rgba(255,255,255,.18)";
      g.fillRect(x+2,y+2,s-3,Math.max(1,s*.035));
      g.fillStyle = "rgba(111,48,82,.08)";
      g.fillRect(x,y+s-2,s,2);
      // Small baked-in sugar flecks: no random flicker or image loading per frame.
      for(let k=0;k<3;k++){
        const fx=((c*17+r*31+k*23)%73+10)/100;
        const fy=((c*29+r*13+k*37)%73+10)/100;
        g.fillStyle=k%2?"rgba(255,255,255,.42)":"rgba(166,69,104,.14)";
        g.beginPath();g.arc(x+s*fx,y+s*fy,Math.max(.6,s*.013),0,Math.PI*2);g.fill();
      }
    }
  }

  // Syrup puddles
  for (const h2 of map.hazards) {
    if (h2.kind !== "syrup") continue;
    for (const cell of h2.cells) {
      const cx = toScreenX(cell.c * CELL + CELL / 2);
      const cy = toScreenY(cell.r * CELL + CELL / 2);
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, (CELL / 2) * cam.scale);
      grad.addColorStop(0, "rgba(255,150,40,.55)");
      grad.addColorStop(1, "rgba(255,150,40,0)");
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cy, (CELL / 2) * cam.scale, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Sour patch tint
  for (const h2 of map.hazards) {
    if (h2.kind !== "sourPatch") continue;
    for (const cell of h2.cells) {
      const cx = toScreenX(cell.c * CELL + CELL / 2);
      const cy = toScreenY(cell.r * CELL + CELL / 2);
      g.fillStyle = "rgba(150,255,90,.28)";
      g.beginPath();
      g.arc(cx, cy, (CELL / 2.4) * cam.scale, 0, Math.PI * 2);
      g.fill();
    }
  }

  // ── Walls ("frosting") ────────────────────────────────────────────────────
  g.fillStyle = "#ffe6f4";
  g.strokeStyle = "#ff9bd1";
  const wallT = Math.max(5, CELL * 0.19 * cam.scale);
  const drawWallSeg = (x1: number, y1: number, x2: number, y2: number) => {
    const stroke = (color:string,width:number,offset:number) => {
      g.beginPath();g.lineCap="round";g.lineWidth=width;g.strokeStyle=color;
      g.moveTo(x1,y1+offset);g.lineTo(x2,y2+offset);g.stroke();
    };
    stroke("rgba(76,30,61,.25)",wallT*1.25,wallT*.55);
    stroke(palette.wall[0],wallT,wallT*.18);
    stroke(palette.wall[1],wallT*.90,-wallT*.12);
    stroke(palette.wall[2],wallT*.58,-wallT*.20);
    stroke(palette.wall[3],wallT*.16,-wallT*.39);
  };
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cell = map.cells[r * map.cols + c];
      const x = toScreenX(c * CELL);
      const y = toScreenY(r * CELL);
      const s = CELL * cam.scale;
      if (!cell.open.n) drawWallSeg(x, y, x + s, y);
      if (!cell.open.w) drawWallSeg(x, y, x, y + s);
      if (r === map.rows - 1 && !cell.open.s) drawWallSeg(x, y + s, x + s, y + s);
      if (c === map.cols - 1 && !cell.open.e) drawWallSeg(x + s, y, x + s, y + s);
    }
  }

  // Chocolate block gates (toggling)
  for (const hz of map.hazards) {
    if (hz.kind !== "chocolateBlock") continue;
    const open = st.chocolateBlockOpen[hz.id];
    const midX = toScreenX(((hz.a.c + hz.b.c) / 2 + 0.5) * CELL);
    const midY = toScreenY(((hz.a.r + hz.b.r) / 2 + 0.5) * CELL);
    if (!open) {
      g.fillStyle = "#5a3420";
      g.strokeStyle = "#8a5a34";
      g.lineWidth = Math.max(2, CELL * 0.08 * cam.scale);
      const barLen = CELL * 0.7 * cam.scale;
      const vertical = hz.a.c === hz.b.c;
      g.beginPath();
      if (vertical) {
        g.moveTo(midX - barLen / 2, midY);
        g.lineTo(midX + barLen / 2, midY);
      } else {
        g.moveTo(midX, midY - barLen / 2);
        g.lineTo(midX, midY + barLen / 2);
      }
      g.lineWidth = Math.max(4, CELL * 0.22 * cam.scale);
      g.strokeStyle = "#6b3d22";
      g.stroke();
      g.lineWidth = Math.max(2, CELL * 0.1 * cam.scale);
      g.strokeStyle = "#a9713f";
      g.stroke();
    }
  }

  // Tunnels
  for (const tp of map.tunnels) {
    for (const end of [tp.a, tp.b]) {
      const cx = toScreenX(end.c * CELL + CELL / 2);
      const cy = toScreenY(end.r * CELL + CELL / 2);
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, (CELL / 2.2) * cam.scale);
      grad.addColorStop(0, "#3d2210");
      grad.addColorStop(0.7, "#6b3d1f");
      grad.addColorStop(1, "rgba(107,61,31,0)");
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cy, (CELL / 2.2) * cam.scale, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Shop plaza landmark
  if (map.shopPlaza.length) {
    const cx = toScreenX(map.shopPlaza[Math.floor(map.shopPlaza.length / 2)].c * CELL + CELL / 2);
    const cy = toScreenY(map.shopPlaza[Math.floor(map.shopPlaza.length / 2)].r * CELL + CELL / 2);
    g.fillStyle = "#ffd166";
    g.font = `${Math.max(10, 22 * cam.scale)}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.fillText("Candy Shop", cx, cy - CELL * 0.7 * cam.scale);
  }

  // Exit gate
  {
    const cx = toScreenX(map.exit.c * CELL + CELL / 2);
    const cy = toScreenY(map.exit.r * CELL + CELL / 2);
    const s = (CELL / 2) * cam.scale;
    g.save();
    g.translate(cx, cy);
    g.fillStyle = st.exitUnlocked ? "#7CFFB2" : "#5a5a72";
    g.strokeStyle = st.exitUnlocked ? "#c9ffe0" : "#8888a0";
    g.lineWidth = Math.max(2, 3 * cam.scale);
    if (st.exitUnlocked) {
      g.shadowColor = "#7CFFB2";
      g.shadowBlur = 18 * cam.scale;
    }
    g.beginPath();
    g.roundRect(-s * 0.7, -s * 0.9, s * 1.4, s * 1.8, 6 * cam.scale);
    g.fill();
    g.stroke();
    g.shadowBlur=0;
    g.fillStyle="#fff";g.font=`bold ${Math.max(8,s*.35)}px system-ui`;g.textAlign="center";g.fillText(st.exitUnlocked?"EXIT":"LOCKED",0,s*1.22);
    g.restore();
  }

  // Checkpoint candy flags
  for(const cp of map.checkpoints){
    const x=toScreenX((cp.c+.5)*CELL),y=toScreenY((cp.r+.5)*CELL),z=CELL*cam.scale;
    g.fillStyle=cp.index<=st.checkpoint?"#168c69":"#a66a35";g.beginPath();g.ellipse(x,y,z*.28,z*.19,0,0,Math.PI*2);g.fill();
    g.fillStyle="#fff";g.font=`bold ${Math.max(9,z*.18)}px system-ui`;g.textAlign="center";g.fillText("✓",x,y+z*.06);
  }

  // Moving candy cart
  {
    const pos = cartWorldPos(st);
    const cx = toScreenX(pos.x);
    const cy = toScreenY(pos.y);
    const s = CELL * 0.36 * cam.scale;
    g.fillStyle = "#ff6b6b";
    g.beginPath();
    g.roundRect(cx - s, cy - s * 0.6, s * 2, s * 1.2, s * 0.3);
    g.fill();
    g.fillStyle = "#3a2160";
    g.beginPath();
    g.arc(cx - s * 0.55, cy + s * 0.55, s * 0.3, 0, Math.PI * 2);
    g.arc(cx + s * 0.55, cy + s * 0.55, s * 0.3, 0, Math.PI * 2);
    g.fill();
  }

  // ── Collectibles — use Sugar Rush's illustrated candy assets rather than placeholder dots.
  const bob = Math.sin(st.t * 4) * 2 * cam.scale;
  for (const item of map.collectibles) {
    if (st.taken[item.id]) continue;
    const cx = toScreenX(item.c * CELL + CELL / 2);
    const cy = toScreenY(item.r * CELL + CELL / 2) + bob;
    if (cx < -24 || cx > w + 24 || cy < -24 || cy > h + 24) continue;
    const rr = CELL * 0.19 * cam.scale;
    g.fillStyle="rgba(91,40,70,.19)";g.beginPath();g.ellipse(cx,cy+rr*.85,rr*1.15,rr*.34,0,0,Math.PI*2);g.fill();

    if (item.kind === "sugarStar") {
      g.save();
      g.shadowColor = "#ffe066";
      g.shadowBlur = 9 * cam.scale;
      g.fillStyle = "#ffe066";
      star(g, cx, cy, rr * 1.35, rr * 0.58);
      g.fill();
      g.restore();
      continue;
    }
    if (item.kind === "frostingGem") {
      g.save();
      g.translate(cx, cy);
      g.rotate(Math.PI / 4);
      const grad = g.createLinearGradient(-rr, -rr, rr, rr);
      grad.addColorStop(0, "#efffff");
      grad.addColorStop(.45, "#8ef4ff");
      grad.addColorStop(1, "#83a8ff");
      g.fillStyle = grad;
      g.shadowColor = "#8ef4ff";
      g.shadowBlur = 10 * cam.scale;
      g.fillRect(-rr * 0.82, -rr * 0.82, rr * 1.64, rr * 1.64);
      g.restore();
      continue;
    }

    const img = candyImageFor(item.id);
    if (img?.complete && img.naturalWidth) {
      const size = item.kind === "donutToken" ? rr * 2.65 : rr * 2.35;
      g.save();
      g.shadowColor = "rgba(255,120,220,.45)";
      g.shadowBlur = 7 * cam.scale;
      g.drawImage(img, cx - size / 2, cy - size / 2, size, size);
      g.restore();
    } else {
      // Tiny polished fallback while the image cache finishes loading.
      const grad = g.createRadialGradient(cx - rr * .3, cy - rr * .35, rr * .15, cx, cy, rr);
      grad.addColorStop(0, "#fff4fb");
      grad.addColorStop(.3, "#ff87c7");
      grad.addColorStop(1, "#d94091");
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cy, rr, 0, Math.PI * 2);
      g.fill();
    }
  }

  for (const pu of map.powerups) {
    if (st.taken[pu.id]) continue;
    const cx = toScreenX(pu.c * CELL + CELL / 2);
    const cy = toScreenY(pu.r * CELL + CELL / 2) + bob * 1.3;
    if (cx < -20 || cx > w + 20 || cy < -20 || cy > h + 20) continue;
    const rr = CELL * 0.22 * cam.scale;
    const colors: Record<string, string> = { speed: "#ffb347", shield: "#7cc6ff", magnet: "#ff77e0", freeze: "#9fe8ff" };
    g.fillStyle = colors[pu.kind] ?? "#fff";
    g.strokeStyle = "rgba(255,255,255,.85)";
    g.lineWidth = Math.max(1.5, 2 * cam.scale);
    g.beginPath();
    g.roundRect(cx - rr, cy - rr, rr * 2, rr * 2, rr * 0.4);
    g.fill();
    g.stroke();
    g.fillStyle="#182c49";g.font=`bold ${Math.max(10,rr*1.05)}px system-ui`;g.textAlign="center";g.textBaseline="middle";g.fillText(({speed:"↗",shield:"◆",magnet:"U",freeze:"❄"} as Record<string,string>)[pu.kind]||"+",cx,cy);g.textBaseline="alphabetic";
  }

  // Lightweight edge accent instead of a full-screen animated radial blend.
  if (st.rushActive) {
    g.strokeStyle = "rgba(255,215,90,.65)";
    g.lineWidth = 3;
    g.strokeRect(2,2,Math.max(0,w-4),Math.max(0,h-4));
  }

  g.restore();
}

/** Screen-space player/Cavity positions for the 3D overlay Canvas to read each frame. */
export function toScreenPos(worldX: number, worldY: number, cam: Camera, w: number, h: number) {
  return { x: (worldX - cam.x) * cam.scale + w / 2, y: (worldY - cam.y) * cam.scale + h / 2 };
}
