// Screen layout in px (CLAUDE.md §3; D3 adds lanes).
export const LAYOUT = {
  width: 1280,
  height: 720,
  topBarH: 40,
  /** The main lane (lane 0), over the Drill. Other lanes sit lanePitch px apart (settings.lanes.offsets). */
  beltX: 600,
  beltW: 40,
  /** D3: lane to lane, and the gap right of each lane where its machines sit. */
  lanePitch: 110,
  slotY0: 52,
  slotH: 24,
  /** The Great Drill's bay (D1): at the foot of the main lane. The Drill never grows past it. */
  drill: { x: 440, y: 632, w: 400, h: 84 },
  /** Drill parts panel (D3: moved to the left column to make room for lanes). */
  drillPanel: { x: 24, y: 60, w: 212 },
  /** A machine box in the gap right of its lane: dx from the lane's right rail, w wide (D3: narrower to fit). */
  machine: { dx: 6, w: 58, h: 22 },
  /** Miners: a small pip on the left rail of their lane, beside their slot (D3). */
  minerPip: { w: 7 },
  /** Machines not placed yet, in the left column under the Drill panel. */
  tray: { x: 16, y: 458, w: 228, h: 170, cols: 3, rowH: 28 },
  shop: { x: 960, w: 320 },
  testPanel: { x: 0, w: 280 },
};

export const slotTop = (i: number) => LAYOUT.slotY0 + LAYOUT.slotH * i;
export const slotCy = (i: number) => slotTop(i) + LAYOUT.slotH / 2;

/** Left edge of the lane at `offset` pitches from the main lane. */
export const laneLeft = (offset: number) => LAYOUT.beltX + LAYOUT.lanePitch * offset;
export const laneCx = (offset: number) => laneLeft(offset) + LAYOUT.beltW / 2;
/** Centre of the machine box in the gap right of the lane at `offset`. */
export const machineCx = (offset: number) => laneLeft(offset) + LAYOUT.beltW + LAYOUT.machine.dx + LAYOUT.machine.w / 2;
