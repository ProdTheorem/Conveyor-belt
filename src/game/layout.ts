// Screen layout in px (CLAUDE.md §3; D3 adds lanes; U2 adds the side panel and the world camera).
import type { SimState } from '../sim/sim';
import { laneOffset } from '../sim/sim';

export const LAYOUT = {
  width: 1280,
  height: 720,
  topBarH: 40,
  /** The main lane (lane 0). Other lanes sit lanePitch px apart (settings.lanes.offsets). World px from here down. */
  beltX: 600,
  beltW: 40,
  /** D3: lane to lane, and the gap right of each lane where its machines sit (U2: wider, the camera zooms out). */
  lanePitch: 190,
  slotY0: 52,
  slotH: 24,
  /** The Great Drill's bay (U2): under the feet of every lane, at least minW wide, sidePad past the outer lanes. */
  drill: { y: 632, h: 84, minW: 400, sidePad: 80 },
  /** A machine box, centred in the gap right of its lane: dx from the lane's right rail. */
  machine: { dx: 33, w: 84, h: 22 },
  /** Miners: a small pip on the left rail of their lane, beside their slot (D3). */
  minerPip: { w: 7 },
  /** U2: the side panel (screen px) with its nav tabs (Drill, Machines, Upgrades); content starts at contentY. */
  panel: { w: 320, pad: 16, navY: 48, navH: 30, contentY: 90 },
  /** Machines not placed yet, at the foot of the Machines tab (screen px). */
  tray: { x: 16, y: 440, w: 288, cols: 3, rowH: 28 },
  testPanel: { x: 0, w: 280 },
};

/** U2: the screen area the world camera draws into: right of the side panel, under the top bar. */
export const WORLD_VIEW = {
  x: LAYOUT.panel.w,
  y: LAYOUT.topBarH,
  w: LAYOUT.width - LAYOUT.panel.w,
  h: LAYOUT.height - LAYOUT.topBarH,
};

export const slotTop = (i: number) => LAYOUT.slotY0 + LAYOUT.slotH * i;
export const slotCy = (i: number) => slotTop(i) + LAYOUT.slotH / 2;

/** Left edge of the lane at `offset` pitches from the main lane. */
export const laneLeft = (offset: number) => LAYOUT.beltX + LAYOUT.lanePitch * offset;
export const laneCx = (offset: number) => laneLeft(offset) + LAYOUT.beltW / 2;
/** Centre of the machine box in the gap right of the lane at `offset`. */
export const machineCx = (offset: number) => laneLeft(offset) + LAYOUT.beltW + LAYOUT.machine.dx + LAYOUT.machine.w / 2;

/** The leftmost and rightmost lane offsets owned. The scene eases these, so the Drill and the camera grow smoothly. */
export interface LaneRange { lo: number; hi: number }

export function laneRange(s: SimState): LaneRange {
  const offs = s.lanes.map((_, k) => laneOffset(s, k));
  return { lo: Math.min(0, ...offs), hi: Math.max(0, ...offs) };
}

/** The Drill's bay under a lane range: centred under the lanes, sidePad past the outer rails, at least minW wide. */
export function bayRect(r: LaneRange): { x: number; y: number; w: number; h: number } {
  const d = LAYOUT.drill;
  const x0 = laneLeft(r.lo);
  const x1 = laneLeft(r.hi) + LAYOUT.beltW;
  const w = Math.max(d.minW, x1 - x0 + 2 * d.sidePad);
  return { x: (x0 + x1 - w) / 2, y: d.y, w, h: d.h };
}

/** The world box the camera fits: every lane with its miners and right-hand gap, and the bay. */
export function worldBounds(r: LaneRange): { x: number; y: number; w: number; h: number } {
  const bay = bayRect(r);
  const x0 = Math.min(bay.x, laneLeft(r.lo) - 2 * LAYOUT.minerPip.w - 8);
  const x1 = Math.max(bay.x + bay.w, laneLeft(r.hi) + LAYOUT.lanePitch);
  const y0 = LAYOUT.slotY0 - 8;
  return { x: x0, y: y0, w: x1 - x0, h: bay.y + bay.h + 2 - y0 };
}
