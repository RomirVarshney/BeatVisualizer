import { clamp, lerp } from "../math";
import { KIND_COLOR, KIND_ORDER } from "../theme";
import type { DrumKind, Hit } from "../types";

export const VIEW_W = 540;
export const VIEW_H = 960;

interface RenderOptions {
  showHud: boolean;
  duration: number;
}

const ROAD_L = 86;
const ROAD_R = 454;
const LANE_COUNT = 4;
const LANE_W = (ROAD_R - ROAD_L) / LANE_COUNT;
const PLAYER_Y = 700;
const BASE_SPEED = 340;
const BOOST_LANE = 1;
const SLIDE = 300;
const CLEAR = 78;
const STEER_SPEED = 640;

interface Marker {
  hit: Hit;
  road: number;
  laneA: number;
  laneB: number;
}

let steerX = (ROAD_L + ROAD_R) / 2;
let seenTime = -1;
let roster = "";
let shakeAmp = 0;
let lift = 0;
const collected = new Set<string>();
const takenAt = new Map<string, number>();

function laneCenter(lane: number): number {
  return ROAD_L + (lane + 0.5) * LANE_W;
}

function hexAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function recentAmount(hits: Hit[], time: number, kind: DrumKind, decay: number): number {
  let amount = 0;
  for (let i = hits.length - 1; i >= 0; i--) {
    const age = time - hits[i].time;
    if (age < 0) continue;
    if (age > decay) break;
    if (hits[i].kind === kind) amount = Math.max(amount, 1 - age / decay);
  }
  return amount;
}

function wrap(value: number, period: number): number {
  const mod = value % period;
  return mod < 0 ? mod + period : mod;
}

function shares(markers: Marker[], self: Marker, lane: number): boolean {
  for (const other of markers) {
    if (other === self || other.laneB < 0) continue;
    if (Math.abs(other.road - self.road) >= CLEAR) continue;
    if (other.laneA === lane || other.laneB === lane) return true;
  }
  return false;
}

function assignSlide(marker: Marker, preferred: number, dir: number, markers: Marker[]): void {
  let laneB = preferred;
  if (shares(markers, marker, laneB)) {
    for (let step = 1; step < LANE_COUNT; step++) {
      const next = (preferred + step * dir + LANE_COUNT * 2) % LANE_COUNT;
      if (!shares(markers, marker, next)) {
        laneB = next;
        break;
      }
    }
  }
  let laneA = laneB - dir;
  if (laneA < 0 || laneA >= LANE_COUNT) laneA = laneB + dir;
  if (laneA < 0 || laneA >= LANE_COUNT || laneA === laneB) laneA = laneB === 0 ? 1 : laneB - 1;
  if (shares(markers, marker, laneA)) {
    const flip = laneB + (laneB - laneA);
    if (flip >= 0 && flip < LANE_COUNT && flip !== laneB && !shares(markers, marker, flip)) laneA = flip;
  }
  marker.laneA = laneA;
  marker.laneB = laneB;
}

function assignCut(marker: Marker, index: number, markers: Marker[]): void {
  const laneA = index % 2 === 0 ? 0 : 1;
  const options = [laneA + 2, laneA + 1, 3, 2, 1, 0];
  let laneB = laneA + 2;
  for (const lane of options) {
    if (lane < 0 || lane >= LANE_COUNT || lane === laneA) continue;
    if (!shares(markers, marker, lane)) {
      laneB = lane;
      break;
    }
  }
  marker.laneA = laneA;
  marker.laneB = laneB;
}

function placeMarkers(hits: Hit[]): Marker[] {
  const markers: Marker[] = hits.map((hit) => ({ hit, road: hit.time * BASE_SPEED, laneA: -1, laneB: -1 }));
  let hat = 0;
  let kick = 0;
  let snare = 0;
  for (const marker of markers) {
    if (marker.hit.kind === "hat") assignSlide(marker, hat++ % LANE_COUNT, -1, markers);
  }
  for (const marker of markers) {
    if (marker.hit.kind === "kick") assignSlide(marker, (LANE_COUNT - 1 - (kick++ % LANE_COUNT) + LANE_COUNT) % LANE_COUNT, 1, markers);
  }
  for (const marker of markers) {
    if (marker.hit.kind === "snare") assignCut(marker, snare++, markers);
  }
  return markers;
}

function laneAt(marker: Marker, delta: number): number {
  const t = clamp((SLIDE - delta) / SLIDE, 0, 1);
  const s = t * t * (3 - 2 * t);
  return lerp(marker.laneA, marker.laneB, s);
}

function markerX(marker: Marker, delta: number): number {
  return laneCenter(0) + laneAt(marker, delta) * LANE_W;
}

function halfWidth(kind: DrumKind): number {
  return kind === "kick" ? (LANE_W - 16) / 2 : 15;
}

function coversLane(x: number, half: number, lane: number): boolean {
  const left = ROAD_L + lane * LANE_W;
  return x + half > left + 6 && x - half < left + LANE_W - 6;
}

function laneBlocked(markers: Marker[], playerRoad: number, lane: number): boolean {
  for (const marker of markers) {
    if (marker.hit.kind !== "kick" && marker.hit.kind !== "snare") continue;
    const delta = marker.road - playerRoad;
    if (delta < -28 || delta > 130) continue;
    if (coversLane(markerX(marker, delta), halfWidth(marker.hit.kind), lane)) return true;
  }
  return false;
}

function openLane(markers: Marker[], playerRoad: number, preferred: number): number {
  if (!laneBlocked(markers, playerRoad, preferred)) return preferred;
  let best = preferred;
  let bestDist = 99;
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    if (laneBlocked(markers, playerRoad, lane)) continue;
    const dist = Math.abs(lane - preferred);
    if (dist < bestDist) {
      best = lane;
      bestDist = dist;
    }
  }
  return best;
}

function nearestBill(markers: Marker[], playerRoad: number): Marker | undefined {
  let best: Marker | undefined;
  let bestDelta = Infinity;
  for (const marker of markers) {
    if (marker.hit.kind !== "hat" || collected.has(marker.hit.id)) continue;
    const delta = marker.road - playerRoad;
    if (delta < -28 || delta >= bestDelta) continue;
    best = marker;
    bestDelta = delta;
  }
  return best;
}

function laneIndexAt(x: number): number {
  return clamp(Math.round((x - ROAD_L) / LANE_W - 0.5), 0, LANE_COUNT - 1);
}

function drive(markers: Marker[], playerRoad: number, time: number): number {
  const here = laneIndexAt(steerX);
  const bill = nearestBill(markers, playerRoad);
  let target = laneCenter(here);
  if (laneBlocked(markers, playerRoad, here)) {
    target = laneCenter(openLane(markers, playerRoad, here));
  } else if (bill) {
    const delta = bill.road - playerRoad;
    const live = Math.round(laneAt(bill, delta));
    const billX = markerX(bill, delta);
    if (!laneBlocked(markers, playerRoad, live) || Math.abs(steerX - billX) < 36) target = billX;
    else target = laneCenter(openLane(markers, playerRoad, live));
  }
  const dt = seenTime < 0 ? 0 : time - seenTime;
  if (seenTime < 0 || dt < -0.05 || dt > 0.25) steerX = target;
  else {
    const budget = STEER_SPEED * Math.min(Math.max(dt, 0), 0.05);
    steerX += clamp(target - steerX, -budget, budget);
  }
  seenTime = time;
  return steerX;
}

function syncRun(hits: Hit[], time: number): void {
  const next = hits.length === 0 ? "" : `${hits[0].id}:${hits.length}:${hits[hits.length - 1].id}`;
  if (next !== roster) {
    roster = next;
    collected.clear();
    takenAt.clear();
    seenTime = -1;
    shakeAmp = 0;
    lift = 0;
    return;
  }
  if (seenTime < 0 || time >= seenTime) return;
  for (const [id, at] of takenAt) {
    if (at > time) {
      takenAt.delete(id);
      collected.delete(id);
    }
  }
}

function takeCash(markers: Marker[], playerRoad: number, playerX: number, time: number): void {
  for (const marker of markers) {
    if (marker.hit.kind !== "hat" || collected.has(marker.hit.id)) continue;
    const delta = marker.road - playerRoad;
    const x = markerX(marker, delta);
    if (Math.abs(delta) < 52 && Math.abs(playerX - x) < 40) {
      collected.add(marker.hit.id);
      takenAt.set(marker.hit.id, time);
    }
  }
}

function drawNight(ctx: CanvasRenderingContext2D): void {
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, "#070b16");
  sky.addColorStop(1, "#10182a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}

function drawSidewalk(ctx: CanvasRenderingContext2D, road: number, time: number, glowAmount: number): void {
  ctx.fillStyle = "#1c263b";
  ctx.fillRect(18, 108, ROAD_L - 18, 760);
  ctx.fillRect(ROAD_R, 108, VIEW_W - ROAD_R - 18, 760);

  const tile = 46;
  const shift = wrap(road, tile);
  ctx.fillStyle = "rgba(255,255,255,0.04)";
  for (let y = 108 - tile + shift; y < 870; y += tile) {
    ctx.fillRect(36, y, ROAD_L - 52, 2);
    ctx.fillRect(ROAD_R + 12, y, VIEW_W - ROAD_R - 52, 2);
  }

  const lampSpan = 168;
  const lampShift = wrap(road, lampSpan);
  for (let i = -1; i < 7; i++) {
    const y = 130 + i * lampSpan + lampShift;
    if (y < 100 || y > 880) continue;
    const glow = 0.35 + 0.65 * Math.max(glowAmount, 0.25 + 0.2 * Math.sin(time * 3 + i));
    drawLamp(ctx, 48, y, glow);
    drawLamp(ctx, 492, y, glow * 0.9);
    drawBush(ctx, 68, y + 54, i);
    drawBush(ctx, 472, y + 78, i + 3);
    if (i % 2 === 0) {
      ctx.fillStyle = "rgba(120, 170, 230, 0.28)";
      ctx.fillRect(24, y + 28, 16, 12);
      ctx.fillRect(500, y + 36, 16, 12);
    }
  }
}

function drawLamp(ctx: CanvasRenderingContext2D, x: number, y: number, glow: number): void {
  const light = ctx.createRadialGradient(x, y, 2, x, y, 36);
  light.addColorStop(0, `rgba(255, 214, 140, ${0.35 * glow})`);
  light.addColorStop(1, "rgba(255, 214, 140, 0)");
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(x, y, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c8d0de";
  ctx.fillRect(x - 2, y, 4, 28);
  ctx.fillStyle = glow > 0.7 ? "#ffe3a8" : "#f0c36a";
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fill();
}

function drawBush(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number): void {
  if (y < 110 || y > 860) return;
  ctx.fillStyle = seed % 2 === 0 ? "#2f8f62" : "#247a52";
  ctx.beginPath();
  ctx.arc(x, y, 9, 0, Math.PI * 2);
  ctx.arc(x + 7, y + 2, 7, 0, Math.PI * 2);
  ctx.fill();
}

function drawRoad(ctx: CanvasRenderingContext2D, road: number): void {
  ctx.fillStyle = "#12182b";
  ctx.fillRect(ROAD_L, 108, ROAD_R - ROAD_L, 760);

  ctx.strokeStyle = "rgba(214, 224, 240, 0.85)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(ROAD_L + 2, 112);
  ctx.lineTo(ROAD_L + 2, 860);
  ctx.moveTo(ROAD_R - 2, 112);
  ctx.lineTo(ROAD_R - 2, 860);
  ctx.stroke();

  const period = 46;
  const shift = wrap(road, period);
  ctx.fillStyle = "rgba(232, 238, 248, 0.92)";
  for (let lane = 1; lane < LANE_COUNT; lane++) {
    const x = ROAD_L + lane * LANE_W;
    for (let y = 108 - period + shift; y < 868; y += period) {
      ctx.fillRect(x - 2, y, 4, 22);
    }
  }

  const crossPeriod = 980;
  const cross = wrap(road, crossPeriod) + 40;
  if (cross > 100 && cross < 860) {
    ctx.fillStyle = "rgba(244, 247, 252, 0.88)";
    for (let i = 0; i < 10; i++) {
      ctx.fillRect(ROAD_L + 10 + i * 36, cross, 18, 8);
    }
  }

  for (let lane = 0; lane < LANE_COUNT; lane++) {
    ctx.fillStyle = lane === BOOST_LANE ? KIND_COLOR.eightoh : "rgba(232, 238, 248, 0.4)";
    ctx.fillRect(ROAD_L + lane * LANE_W + 10, 114, LANE_W - 20, 4);
  }
}

function drawBoost(ctx: CanvasRenderingContext2D, road: number, amount: number): void {
  const x0 = ROAD_L + BOOST_LANE * LANE_W;
  ctx.fillStyle = hexAlpha(KIND_COLOR.eightoh, 0.04 + amount * 0.34);
  ctx.fillRect(x0 + 8, 116, LANE_W - 16, 744);
  if (amount < 0.08) return;
  const period = 58;
  const shift = wrap(road, period);
  ctx.fillStyle = hexAlpha("#f4e9ff", 0.15 + amount * 0.6);
  const mid = x0 + LANE_W / 2;
  for (let y = 120 - period + shift; y < 860; y += period) {
    ctx.beginPath();
    ctx.moveTo(mid, y);
    ctx.lineTo(mid - 16, y + 16);
    ctx.lineTo(mid + 16, y + 16);
    ctx.closePath();
    ctx.fill();
  }
}

function round(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  length: number,
  flash: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(0, length * 0.15, 16, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = flash > 0.4 ? "#f7fbff" : color;
  round(ctx, -15, -length / 2, 30, length, 6);
  ctx.fill();

  ctx.fillStyle = "#e7eef8";
  round(ctx, -11, -length * 0.18, 22, length * 0.38, 4);
  ctx.fill();
  ctx.fillStyle = "#243044";
  ctx.fillRect(-9, -length / 2 + 7, 18, 7);
  ctx.fillRect(-9, length * 0.08, 18, 6);

  ctx.fillStyle = "#fff4d2";
  ctx.fillRect(-12, -length / 2, 6, 4);
  ctx.fillRect(6, -length / 2, 6, 4);
  ctx.fillStyle = "#ff5d6e";
  ctx.fillRect(-12, length / 2 - 5, 6, 4);
  ctx.fillRect(6, length / 2 - 5, 6, 4);
  ctx.restore();
}

function drawBarricade(ctx: CanvasRenderingContext2D, x: number, y: number, flash: number): void {
  const length = 78;
  const width = LANE_W - 16;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "rgba(0,0,0,0.38)";
  ctx.beginPath();
  ctx.ellipse(4, 10, width * 0.4, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = flash > 0.4 ? "#fff1e4" : "#6e221c";
  round(ctx, -width / 2, -length / 2, width, length, 5);
  ctx.fill();
  ctx.fillStyle = flash > 0.4 ? "#fff" : "#ff5a3c";
  round(ctx, -width / 2 + 5, -length / 2 + 6, width - 10, 18, 3);
  ctx.fill();
  ctx.fillStyle = "#f6f1e4";
  for (let i = 0; i < 3; i++) ctx.fillRect(-width / 2 + 7, -4 + i * 14, width - 14, 5);
  ctx.fillStyle = "#ffd36a";
  ctx.fillRect(-width / 2 + 6, length / 2 - 10, 8, 5);
  ctx.fillRect(width / 2 - 14, length / 2 - 10, 8, 5);
  ctx.restore();
}

function drawSparks(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = "#fff6ea";
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    ctx.fillRect(x + Math.cos(angle) * 22 - 1.5, y + Math.sin(angle) * 16 - 1.5, 3, 3);
  }
}

function drawBill(ctx: CanvasRenderingContext2D, x: number, y: number, time: number, taken: number | undefined): void {
  let alpha = 1;
  let rise = 0;
  let scale = 1;
  if (taken !== undefined && time >= taken) {
    const age = time - taken;
    if (age > 0.32) return;
    const t = age / 0.32;
    alpha = 1 - t;
    rise = t * 36;
    scale = 1 + t * 0.55;
  }
  ctx.save();
  ctx.translate(x, y - rise);
  ctx.rotate(Math.sin(x * 0.07) * 0.18);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#147a62";
  round(ctx, -15, -9, 30, 18, 3);
  ctx.fill();
  ctx.strokeStyle = "#d8fff2";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "#f3fff9";
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHeadlights(ctx: CanvasRenderingContext2D, x: number, y: number, intensity: number): void {
  const beam = ctx.createLinearGradient(x, y - 40, x, y - 280);
  beam.addColorStop(0, `rgba(255, 236, 170, ${0.55 + intensity * 0.4})`);
  beam.addColorStop(0.35, "rgba(255, 226, 150, 0.22)");
  beam.addColorStop(1, "rgba(255, 226, 150, 0)");
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(x - 16, y - 36);
  ctx.lineTo(x + 16, y - 36);
  ctx.lineTo(x + 48, y - 230);
  ctx.lineTo(x - 48, y - 230);
  ctx.closePath();
  ctx.fill();
}

function touching(marker: Marker, delta: number, playerX: number): boolean {
  const x = markerX(marker, delta);
  const vert = marker.hit.kind === "kick" ? 68 : 52;
  return Math.abs(playerX - x) < 15 + halfWidth(marker.hit.kind) && Math.abs(delta) < vert;
}

function anyContact(markers: Marker[], playerRoad: number, playerX: number): boolean {
  for (const marker of markers) {
    if (marker.hit.kind !== "kick" && marker.hit.kind !== "snare") continue;
    if (touching(marker, marker.road - playerRoad, playerX)) return true;
  }
  return false;
}

function drawObstacles(ctx: CanvasRenderingContext2D, markers: Marker[], playerRoad: number, playerX: number): void {
  for (const marker of markers) {
    if (marker.hit.kind !== "kick" && marker.hit.kind !== "snare") continue;
    const delta = marker.road - playerRoad;
    const y = PLAYER_Y - delta;
    if (y < 90 || y > 900) continue;
    const x = markerX(marker, delta);
    const contact = touching(marker, delta, playerX);
    const reachX = 15 + halfWidth(marker.hit.kind);
    const reachY = marker.hit.kind === "kick" ? 68 : 52;
    const strength = contact
      ? clamp(Math.min(reachX - Math.abs(playerX - x), reachY - Math.abs(delta)) / 24, 0, 1)
      : 0;
    const dir = x <= playerX ? -1 : 1;
    const drawnX = x + dir * strength * 22;
    if (marker.hit.kind === "kick") drawBarricade(ctx, drawnX, y, strength);
    else drawCar(ctx, drawnX, y, KIND_COLOR.snare, 48, strength);
    if (strength > 0.2) drawSparks(ctx, drawnX, y);
  }
}

function drawMoney(ctx: CanvasRenderingContext2D, markers: Marker[], playerRoad: number, time: number): void {
  for (const marker of markers) {
    if (marker.hit.kind !== "hat") continue;
    const taken = takenAt.get(marker.hit.id);
    const delta = marker.road - playerRoad;
    const y = PLAYER_Y - delta;
    if ((taken === undefined || time < taken) && (y < 120 || y > 860)) continue;
    if (taken !== undefined && time >= taken && (y < 40 || y > 920)) continue;
    drawBill(ctx, markerX(marker, delta), y, time, taken);
  }
}

function drawPlayer(ctx: CanvasRenderingContext2D, x: number, boosting: boolean, ramming: boolean): void {
  drawCar(ctx, x, PLAYER_Y, ramming ? "#f7fbff" : boosting ? "#efe6ff" : "#d5deea", 58, ramming ? 1 : 0);
  ctx.fillStyle = boosting ? "#e4ccff" : "#9fd0ff";
  ctx.fillRect(x - 14, PLAYER_Y - 22, 28, 8);
  if (lift < 0.08) return;
  ctx.strokeStyle = hexAlpha(KIND_COLOR.eightoh, 0.35 + lift * 0.6);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - 10, PLAYER_Y + 34);
  ctx.lineTo(x - 10, PLAYER_Y + 34 + 28 * lift);
  ctx.moveTo(x + 10, PLAYER_Y + 34);
  ctx.lineTo(x + 10, PLAYER_Y + 40 + 28 * lift);
  ctx.stroke();
}

function drawWaveform(ctx: CanvasRenderingContext2D, hits: Hit[], time: number, showTitle: boolean): void {
  ctx.fillStyle = "rgba(8, 12, 24, 0.92)";
  ctx.fillRect(36, 28, VIEW_W - 72, 64);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(36.5, 28.5, VIEW_W - 73, 63);

  const window = 2.4;
  for (const hit of hits) {
    const delta = hit.time - time;
    if (delta < -window || delta > window) continue;
    const x = VIEW_W / 2 + (delta / window) * ((VIEW_W - 120) / 2);
    const height = hit.kind === "hat" ? 10 : hit.kind === "snare" ? 18 : hit.kind === "eightoh" ? 26 : 22;
    ctx.fillStyle = KIND_COLOR[hit.kind];
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x, 60 - height / 2, hit.kind === "hat" ? 2 : 3, height);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.beginPath();
  ctx.moveTo(VIEW_W / 2, 34);
  ctx.lineTo(VIEW_W / 2, 84);
  ctx.stroke();

  if (!showTitle) return;
  ctx.fillStyle = "rgba(8, 12, 24, 0.78)";
  ctx.fillRect(VIEW_W / 2 - 78, 44, 156, 28);
  ctx.fillStyle = "#f4f7fb";
  ctx.font = "800 16px Syne, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("NIGHT RUN", VIEW_W / 2, 64);
}

function drawCash(ctx: CanvasRenderingContext2D, count: number): void {
  const x = 392;
  const y = 40;
  ctx.fillStyle = "rgba(8, 28, 24, 0.92)";
  round(ctx, x, y, 92, 32, 8);
  ctx.fill();
  ctx.fillStyle = "#147a62";
  round(ctx, x + 8, y + 8, 18, 12, 2);
  ctx.fill();
  ctx.strokeStyle = "#d8fff2";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#f3fff9";
  ctx.font = "700 16px Outfit, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(String(count), x + 82, y + 22);
  ctx.textAlign = "left";
}

function drawKey(ctx: CanvasRenderingContext2D, hits: Hit[], time: number): void {
  const width = 108;
  const gap = 8;
  const total = KIND_ORDER.length * width + (KIND_ORDER.length - 1) * gap;
  let x = (VIEW_W - total) / 2;
  for (const kind of KIND_ORDER) {
    const amount = recentAmount(hits, time, kind, 0.18);
    ctx.fillStyle = hexAlpha(KIND_COLOR[kind], 0.28 + amount * 0.72);
    ctx.fillRect(x, 888, width, 42);
    ctx.strokeStyle = KIND_COLOR[kind];
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, 889.5, width - 3, 39);
    ctx.fillStyle = "#f7fbff";
    ctx.font = "700 16px Outfit, sans-serif";
    ctx.textAlign = "center";
    const label = kind === "eightoh" ? "808" : kind === "hat" ? "HATS" : kind.toUpperCase();
    ctx.letterSpacing = kind === "eightoh" ? "0.12em" : "0px";
    ctx.fillText(label, x + width / 2, 915);
    ctx.letterSpacing = "0px";
    x += width + gap;
  }
  ctx.textAlign = "left";
}

function drawProgress(ctx: CanvasRenderingContext2D, time: number, duration: number): void {
  if (duration <= 0) return;
  const width = (VIEW_W - 72) * clamp(time / duration, 0, 1);
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.fillRect(36, 872, VIEW_W - 72, 3);
  ctx.fillStyle = "#f4f7fb";
  ctx.fillRect(36, 872, width, 3);
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  time: number,
  hits: Hit[],
  options: RenderOptions,
): void {
  syncRun(hits, time);
  const dt = seenTime < 0 ? 0 : time - seenTime;
  const hat = recentAmount(hits, time, "hat", 0.16);
  const eightoh = recentAmount(hits, time, "eightoh", 0.85);
  const markers = placeMarkers(hits);
  const playerRoad = time * BASE_SPEED;
  const playerX = drive(markers, playerRoad, time);
  takeCash(markers, playerRoad, playerX, time);
  const contact = anyContact(markers, playerRoad, playerX);
  const align = clamp(1 - Math.abs(playerX - laneCenter(BOOST_LANE)) / 40, 0, 1);
  const ease = 1 - Math.exp(-Math.min(Math.max(dt, 0), 0.05) * 10);
  lift += (align * eightoh - lift) * (dt === 0 ? 1 : ease);
  shakeAmp += ((contact ? 5 : 0) - shakeAmp) * (dt === 0 ? 1 : ease);

  drawNight(ctx);
  ctx.save();
  ctx.translate(Math.sin(time * 28) * shakeAmp, Math.cos(time * 22) * shakeAmp * 0.4);

  drawSidewalk(ctx, playerRoad, time, Math.max(hat, eightoh));
  drawRoad(ctx, playerRoad);
  drawBoost(ctx, playerRoad, eightoh);
  drawHeadlights(ctx, playerX, PLAYER_Y, contact ? 1 : 0.25 + lift * 0.6);
  drawObstacles(ctx, markers, playerRoad, playerX);
  drawMoney(ctx, markers, playerRoad, time);
  drawPlayer(ctx, playerX, lift > 0.22, contact);
  if (contact) {
    ctx.fillStyle = "rgba(255, 246, 234, 0.16)";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
  ctx.restore();

  drawWaveform(ctx, hits, time, true);
  if (options.showHud) {
    drawCash(ctx, collected.size);
    drawProgress(ctx, time, options.duration);
  }
  drawKey(ctx, hits, time);
}
