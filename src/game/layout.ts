// Screen layout in px (CLAUDE.md §3).
export const LAYOUT = {
  width: 1280,
  height: 720,
  topBarH: 56,
  beltX: 600,
  beltW: 40,
  slotY0: 72,
  slotH: 24,
  vault: { x: 560, y: 656, w: 120, h: 60 },
  miner: { x: 520, w: 70 },
  tray: { x: 660, w: 100 },
  pad: { w: 52, h: 22 },
  shop: { x: 960, w: 320 },
  testPanel: { x: 0, w: 280 },
};

export const slotTop = (i: number) => LAYOUT.slotY0 + LAYOUT.slotH * i;

export const TIER_COLORS = [0x9aa3ad, 0xd9824a, 0xf2c94c, 0x3ecf8e, 0x7fd8f7];
