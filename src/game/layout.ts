// Screen layout in px (CLAUDE.md §3).
export const LAYOUT = {
  width: 1280,
  height: 720,
  topBarH: 40,
  beltX: 600,
  beltW: 40,
  slotY0: 52,
  slotH: 24,
  vault: { x: 560, y: 636, w: 120, h: 80 },
  /** The Great Drill's bay (D1): replaces the Vault at the foot of the belt. The Drill never grows past it. */
  drill: { x: 440, y: 632, w: 400, h: 84 },
  /** Drill parts panel (D1), left of the miners and below the guide. */
  drillPanel: { x: 292, y: 244, w: 218 },
  miner: { x: 520, w: 70 },
  /** Placed smelters sit right of the belt; the arm reaches from the box's left edge to the belt (M17). */
  smelter: { x: 656, w: 84, h: 22 },
  tray: { x: 800, w: 100 },
  /** A Compactor box on the belt (it is pad-sized: the old pad box). */
  machine: { w: 52, h: 22 },
  shop: { x: 960, w: 320 },
  testPanel: { x: 0, w: 280 },
};

export const slotTop = (i: number) => LAYOUT.slotY0 + LAYOUT.slotH * i;

