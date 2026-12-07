// Palette tokens (SPEC_PHASE2 M12). Every colour in the game comes from here; no other file may hold a colour literal
// (tests/m12.test.ts checks). No Phaser import, so the tests can read it.

/** The tokens, as CSS hex strings. */
export const PALETTE = {
  background: '#120F1A',
  rings: '#1F1A2E',
  belt: '#2A2F3D',
  rails: '#3B4456',
  accent: '#9D7CFF',
  text: '#EEF0F5',
  dim: '#8E93A6',
  warning: '#FF5C6C',
  /** Drill layers (D1): Topsoil, Granite, Crystal Seam (named in settings.drill.layers). */
  soil: '#7A5235',
  granite: '#6E7486',
  crystal: '#5FD3C4',
  /** Ember Geode layers (D2): Basalt, Magma Vein, Obsidian. */
  basalt: '#4A4F5C',
  magma: '#C9502E',
  obsidian: '#3A2D52',
  /** Iron, copper, gold, emerald, diamond; then the crafted parts (D3): Gear, Piston, Lens, Core. */
  tiers: ['#C3CAD6', '#E07A3F', '#F5C542', '#2ECC71', '#8BEAFF', '#C99A6B', '#D8B25A', '#7FE0A8', '#B6F0FF'],
} as const;

type Name = Exclude<keyof typeof PALETTE, 'tiers'>;

const toNum = (hex: string) => parseInt(hex.slice(1), 16);

/** The tokens as numbers, for Phaser fills and strokes. */
export const COLOR = Object.fromEntries(
  Object.entries(PALETTE).filter(([k]) => k !== 'tiers').map(([k, v]) => [k, toNum(v as string)]),
) as Record<Name, number>;

/** The tokens as CSS strings, for Phaser text. */
export const CSS = Object.fromEntries(
  Object.entries(PALETTE).filter(([k]) => k !== 'tiers'),
) as Record<Name, string>;

export const TIER_COLORS: number[] = PALETTE.tiers.map(toNum);
export const TIER_CSS: string[] = [...PALETTE.tiers];

/** Geode ring hues, one per Smelt Down in turn: the accent, then the tier colours. */
export const RING_HUES: number[] = [COLOR.accent, TIER_COLORS[3], TIER_COLORS[1], TIER_COLORS[4], TIER_COLORS[2], COLOR.warning];

/** Fonts (M12): Rubik for text, JetBrains Mono for numbers. Both OFL, bundled from @fontsource (see OFL.txt). */
export const FONT_TEXT = 'Rubik, Helvetica, Arial, sans-serif';
export const FONT_NUM = '"JetBrains Mono", Menlo, monospace';
