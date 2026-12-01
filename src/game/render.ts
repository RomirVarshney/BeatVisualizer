import { hash, lerp } from "../math";
import { KIND_COLOR } from "../theme";
import type { DrumKind, Hit } from "../types";

export const VIEW_W = 540;
export const VIEW_H = 960;

const COURIER_X = 270;
const COURIER_Y = 748;

interface RenderOptions {
  showHud: boolean;
  duration: number;
}

function hexAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function lowerBound(hits: Hit[], time: number): number {
  let lo = 0;
  let hi = hits.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (hits[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function leadFor(kind: DrumKind): number {
  if (kind === "hat") return 0.26;
  if (kind === "snare") return 0.4;
  return 0.5;
}

function laneFor(hit: Hit): number {
  const spread = hit.kind === "kick" || hit.kind === "eightoh" ? 0.42 : 1;
  const sign = hit.kind === "snare" ? 2.4 : hit.kind === "hat" ? 5.1 : 1.3;
  return (hash(hit.time * 10 + sign) * 2 - 1) * spread;
}

function courierY(time: number): number {
  return COURIER_Y + Math.sin(time * 2.4) * 7;
}

function approachOf(hit: Hit, time: number): { x: number; y: number; scale: number; p: number } | null {
  const lead = leadFor(hit.kind);
  const spawn = hit.time - lead;
  if (time < spawn || time > hit.time + 0.62) return null;
  const p = Math.max(0, Math.min(1, (time - spawn) / lead));
  const along = Math.pow(p, 0.82);
  const y = lerp(360, courierY(hit.time) - 36, along);
  const x = lerp(COURIER_X, COURIER_X + laneFor(hit) * 168, along);
  const scale = lerp(hit.kind === "hat" ? 0.28 : 0.2, hit.kind === "hat" ? 0.62 : 1, along);
  return { x, y, scale, p };
}

function drawBackground(ctx: CanvasRenderingContext2D, time: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, "#161226");
  sky.addColorStop(0.42, "#0d0b16");
  sky.addColorStop(1, "#07060c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  const glow = ctx.createRadialGradient(COURIER_X, 430, 10, COURIER_X, 430, 240);
  glow.addColorStop(0, "rgba(143, 134, 232, 0.22)");
  glow.addColorStop(1, "rgba(143, 134, 232, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 180, VIEW_W, 420);

  ctx.fillStyle = "#f3f0ff";
  for (let i = 0; i < 40; i++) {
    const x = hash(i * 4.1) * VIEW_W;
    const y = hash(i * 8.2) * 340;
    const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(time * 1.7 + i));
    ctx.globalAlpha = twinkle * 0.55;
    ctx.fillRect(x, y, i % 5 === 0 ? 2 : 1.2, i % 5 === 0 ? 2 : 1.2);
  }
  ctx.globalAlpha = 1;

  const horizon = 430;
  const shift = (time * 0.42) % 1;
  ctx.lineWidth = 1.25;
  for (let i = 0; i < 9; i++) {
    const z = (i / 9 + shift) % 1;
    const y = horizon + Math.pow(z, 1.35) * (VIEW_H - horizon);
    const half = 24 + Math.pow(z, 1.12) * 250;
    ctx.strokeStyle = `rgba(236, 234, 246, ${0.035 + z * 0.09})`;
    ctx.beginPath();
    ctx.moveTo(COURIER_X - half, y);
    ctx.lineTo(COURIER_X + half, y);
    ctx.stroke();
  }
  for (const lane of [-1, -0.5, 0, 0.5, 1]) {
    const z0 = 0.02;
    const y0 = horizon + Math.pow(z0, 1.35) * (VIEW_H - horizon);
    const y1 = VIEW_H;
    const x0 = COURIER_X + lane * (24 + Math.pow(z0, 1.12) * 250);
    const x1 = COURIER_X + lane * (24 + 250);
    ctx.strokeStyle = "rgba(236, 234, 246, 0.06)";
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
}

function drawPolygon(ctx: CanvasRenderingContext2D, sides: number, radius: number, rotation: number): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = rotation + (i / sides) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawShard(ctx: CanvasRenderingContext2D, hit: Hit, x: number, y: number, scale: number, time: number): void {
  const color = KIND_COLOR[hit.kind];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(time * (hit.kind === "hat" ? 2.4 : 0.8) + hit.time);
  ctx.scale(scale, scale);
  ctx.fillStyle = hexAlpha(color, 0.16);
  ctx.strokeStyle = color;
  ctx.lineWidth = hit.kind === "hat" ? 2.4 : 3;
  if (hit.kind === "kick") drawPolygon(ctx, 6, 26, 0);
  else if (hit.kind === "eightoh") drawPolygon(ctx, 8, 30, Math.PI / 8);
  else if (hit.kind === "snare") drawPolygon(ctx, 4, 24, Math.PI / 4);
  else drawPolygon(ctx, 3, 16, -Math.PI / 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawBolt(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  color: string,
  width: number,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.stroke();
  ctx.restore();
}

function drawBurst(ctx: CanvasRenderingContext2D, hit: Hit, x: number, y: number, age: number): void {
  const color = KIND_COLOR[hit.kind];
  const life = hit.kind === "eightoh" ? 0.58 : 0.36;
  if (age < 0 || age > life) return;
  const t = age / life;
  const count = hit.kind === "hat" ? 6 : 11;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const angle = hash(hit.time * 100 + i * 17) * Math.PI * 2;
    const speed = 36 + hash(hit.time * 40 + i * 9) * (hit.kind === "kick" ? 150 : 90);
    const dist = speed * t;
    ctx.globalAlpha = 1 - t;
    ctx.fillStyle = color;
    const size = hit.kind === "hat" ? 2.2 : 3.4;
    ctx.fillRect(x + Math.cos(angle) * dist - size / 2, y + Math.sin(angle) * dist - size / 2, size, size);
  }
  if (hit.kind === "kick" || hit.kind === "eightoh") {
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.strokeStyle = color;
    ctx.lineWidth = hit.kind === "eightoh" ? 4 : 2.5;
    ctx.beginPath();
    ctx.arc(x, y, 16 + age * (hit.kind === "eightoh" ? 210 : 120), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (hit.kind === "snare") {
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    const reach = 18 + age * 120;
    ctx.beginPath();
    ctx.moveTo(x - reach, y - reach * 0.35);
    ctx.lineTo(x + reach, y + reach * 0.35);
    ctx.moveTo(x - reach, y + reach * 0.35);
    ctx.lineTo(x + reach, y - reach * 0.35);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCourier(
  ctx: CanvasRenderingContext2D,
  time: number,
  flashColor: string,
  flash: number,
  snare: number,
): void {
  const y = courierY(time);
  ctx.save();
  ctx.translate(COURIER_X, y);
  ctx.rotate(Math.sin(time * 1.3) * 0.06 + snare * 0.08);

  const trail = ctx.createLinearGradient(0, 8, 0, 86);
  trail.addColorStop(0, hexAlpha(flashColor, 0.55));
  trail.addColorStop(1, hexAlpha(flashColor, 0));
  ctx.fillStyle = trail;
  ctx.beginPath();
  ctx.moveTo(-8, 10);
  ctx.lineTo(0, 84);
  ctx.lineTo(8, 10);
  ctx.fill();

  for (let i = 0; i < 4; i++) {
    const phase = (time * 2.8 + i * 0.2) % 1;
    ctx.globalAlpha = 1 - phase;
    ctx.fillStyle = flashColor;
    ctx.fillRect(-1.6, 18 + phase * 62, 3.2, 7);
  }
  ctx.globalAlpha = 1;

  if (snare > 0.05) {
    ctx.strokeStyle = KIND_COLOR.snare;
    ctx.globalAlpha = snare;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-18, 0);
    ctx.lineTo(-52 - snare * 20, -8);
    ctx.moveTo(18, 0);
    ctx.lineTo(52 + snare * 20, -8);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.beginPath();
  ctx.moveTo(0, -36);
  ctx.lineTo(24, 2);
  ctx.lineTo(0, 24);
  ctx.lineTo(-24, 2);
  ctx.closePath();
  ctx.fillStyle = "#f4f1ff";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = flash > 0.15 ? flashColor : "#8f86e8";
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(9, 2);
  ctx.lineTo(0, 12);
  ctx.lineTo(-9, 2);
  ctx.closePath();
  ctx.fillStyle = "#1a1730";
  ctx.fill();
  ctx.restore();
}

function recentAmount(hits: Hit[], time: number, kind: DrumKind, decay: number): number {
  let amount = 0;
  for (let i = hits.length - 1; i >= 0; i--) {
    const age = time - hits[i].time;
    if (age < 0) continue;
    if (age > decay) break;
    if (hits[i].kind !== kind) continue;
    amount = Math.max(amount, 1 - age / decay);
  }
  return amount;
}

function shakeOffset(hits: Hit[], time: number): { x: number; y: number } {
  let amp = 0;
  for (let i = hits.length - 1; i >= 0; i--) {
    const age = time - hits[i].time;
    if (age < 0) continue;
    if (age > 0.28) break;
    const kind = hits[i].kind;
    if (kind === "kick") amp = Math.max(amp, (1 - age / 0.18) * 8);
    else if (kind === "eightoh") amp = Math.max(amp, (1 - age / 0.26) * 5);
    else if (kind === "snare") amp = Math.max(amp, (1 - age / 0.12) * 3.2);
  }
  return { x: Math.sin(time * 92) * amp, y: Math.cos(time * 74) * amp * 0.65 };
}

function drawHud(ctx: CanvasRenderingContext2D, time: number, hits: Hit[], duration: number): void {
  let score = 0;
  let combo = 0;
  let previous = -Infinity;
  for (const hit of hits) {
    if (hit.time > time) break;
    combo = hit.time - previous < 0.55 ? combo + 1 : 1;
    const base = hit.kind === "hat" ? 25 : hit.kind === "snare" ? 80 : hit.kind === "eightoh" ? 150 : 100;
    score += base * (1 + Math.floor((combo - 1) / 4));
    previous = hit.time;
  }
  const distance = Math.max(0, Math.floor(time * 23));

  ctx.fillStyle = "rgba(243, 240, 255, 0.92)";
  ctx.font = "800 18px Syne, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("SIGNAL COURIER", 28, 48);
  ctx.font = "500 13px Outfit, sans-serif";
  ctx.fillStyle = "rgba(243, 240, 255, 0.62)";
  ctx.fillText(`${distance}m`, 28, 70);

  ctx.textAlign = "right";
  ctx.font = "700 22px Outfit, sans-serif";
  ctx.fillStyle = combo >= 8 ? "#ffc857" : "#f4f1ff";
  ctx.fillText(String(score).padStart(6, "0"), VIEW_W - 28, 48);
  if (combo > 1) {
    ctx.font = "700 13px Outfit, sans-serif";
    ctx.fillStyle = "#ffc857";
    ctx.fillText(`${combo} combo`, VIEW_W - 28, 70);
  }

  if (duration > 0) {
    const y = VIEW_H - 28;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(28, y, VIEW_W - 56, 3);
    ctx.fillStyle = "#f4f1ff";
    ctx.fillRect(28, y, (VIEW_W - 56) * Math.max(0, Math.min(1, time / duration)), 3);
  }
  ctx.textAlign = "left";
}

function drawSpeedLines(ctx: CanvasRenderingContext2D, time: number, combo: number): void {
  if (combo < 8) return;
  ctx.save();
  ctx.strokeStyle = "rgba(243, 240, 255, 0.16)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) {
    const y = ((hash(i + 2) * 220 + time * (280 + combo * 8)) % (VIEW_H + 30)) - 15;
    const x = 40 + hash(i + 9) * (VIEW_W - 80);
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 26 + (combo % 5) * 4, y + 18);
    ctx.stroke();
  }
  ctx.restore();
}

function comboAt(hits: Hit[], time: number): number {
  let combo = 0;
  let previous = -Infinity;
  for (const hit of hits) {
    if (hit.time > time) break;
    combo = hit.time - previous < 0.55 ? combo + 1 : 1;
    previous = hit.time;
  }
  return combo;
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  time: number,
  hits: Hit[],
  options: RenderOptions,
): void {
  drawBackground(ctx, time);
  const shake = shakeOffset(hits, time);
  const combo = options.showHud ? comboAt(hits, time) : 0;

  ctx.save();
  ctx.translate(shake.x, shake.y);
  drawSpeedLines(ctx, time, combo);

  const courierTime = time;
  const flashKind = latestKind(hits, time, 0.22);
  const flashColor = flashKind ? KIND_COLOR[flashKind] : "#8f86e8";
  const flash = flashKind ? recentAmount(hits, time, flashKind, 0.22) : 0;
  const snare = recentAmount(hits, time, "snare", 0.16);

  const upcoming: { hit: Hit; x: number; y: number; scale: number }[] = [];
  const impacts: { hit: Hit; x: number; y: number; age: number }[] = [];
  const start = lowerBound(hits, time - 0.65);
  for (let i = start; i < hits.length; i++) {
    const hit = hits[i];
    if (hit.time > time + 0.55) break;
    const pose = approachOf(hit, time);
    if (!pose) continue;
    if (time < hit.time) upcoming.push({ hit, x: pose.x, y: pose.y, scale: pose.scale });
    else impacts.push({ hit, x: pose.x, y: pose.y, age: time - hit.time });
  }

  for (const item of upcoming) {
    drawShard(ctx, item.hit, item.x, item.y, item.scale, time);
    const windup = item.hit.time - time;
    const wind = item.hit.kind === "hat" ? 0.07 : 0.12;
    if (windup < wind && item.hit.kind !== "eightoh") {
      drawBolt(
        ctx,
        COURIER_X,
        courierY(courierTime) - 20,
        item.x,
        item.y,
        KIND_COLOR[item.hit.kind],
        item.hit.kind === "kick" ? 3.5 : 1.6,
        1 - windup / wind,
      );
    }
  }

  drawCourier(ctx, courierTime, flashColor, flash, snare);

  for (const item of impacts) drawBurst(ctx, item.hit, item.x, item.y, item.age);

  if (flash > 0 && flashKind) {
    ctx.fillStyle = hexAlpha(KIND_COLOR[flashKind], flash * 0.13);
    ctx.fillRect(-20, -20, VIEW_W + 40, VIEW_H + 40);
  }
  ctx.restore();

  const vignette = ctx.createRadialGradient(COURIER_X, 520, 180, COURIER_X, 520, 620);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.48)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  if (options.showHud) drawHud(ctx, time, hits, options.duration);
}

function latestKind(hits: Hit[], time: number, windowSec: number): DrumKind | null {
  for (let i = hits.length - 1; i >= 0; i--) {
    const age = time - hits[i].time;
    if (age < 0) continue;
    if (age > windowSec) return null;
    return hits[i].kind;
  }
  return null;
}
