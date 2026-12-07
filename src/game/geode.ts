// Geode look (M12): the ring background and the gem silhouettes, as plain geometry (no Phaser, so tests can read it).
import type { Settings } from '../sim/settings';
import { COLOR, RING_HUES } from './palette';

export interface Pt { x: number; y: number }

export interface Ring {
  /** Faceted outline, outermost ring first. */
  points: Pt[];
  fill: number;
  /** Hue of a Smelt Down ring, or null for a plain one. */
  hue: number | null;
}

/** Stable 0..1 hash, so the crystal facets never move between frames. */
const hash01 = (n: number) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };

/**
 * The geode's concentric crystal rings around (cx, cy): `base` plain rings, then one ring per Smelt Down in a new
 * hue, each further in. Past `maxHued` only the newest Smelt Down rings are drawn, so the rings still change.
 */
export function geodeRings(settings: Settings, smelts: number, cx: number, cy: number): Ring[] {
  const r = settings.look.rings;
  const hued = Math.min(smelts, r.maxHued);
  const rings: Ring[] = [];
  const total = r.base + hued;
  for (let k = 0; k < total; k++) {
    const radius = r.outerRadius - k * r.step;
    const points: Pt[] = [];
    for (let f = 0; f < r.facets; f++) {
      const a = (f / r.facets) * Math.PI * 2 + k * 0.37;
      const rr = radius * (1 + (hash01(k * 101 + f) - 0.5) * 2 * r.jitter);
      points.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
    }
    // Smelt Down number of this ring (1-based): the oldest drawn one first.
    const smelt = k >= r.base ? smelts - hued + (k - r.base) + 1 : 0;
    rings.push({
      points,
      fill: k % 2 === 0 ? COLOR.rings : COLOR.background,
      hue: smelt > 0 ? RING_HUES[(smelt - 1) % RING_HUES.length] : null,
    });
  }
  // The hollow core inside the last ring, so every ring is a band and not a filled disc.
  const core = rings[rings.length - 1].points.map((p) => ({
    x: cx + (p.x - cx) * (1 - r.step / (r.outerRadius - (total - 1) * r.step)),
    y: cy + (p.y - cy) * (1 - r.step / (r.outerRadius - (total - 1) * r.step)),
  }));
  rings.push({ points: core, fill: COLOR.background, hue: null });
  return rings;
}

/**
 * Unit silhouette per tier (M9 shapes), scaled so its size is 1: iron a rough square, copper a circle, gold a
 * hexagon, emerald an octagon, diamond a faceted kite; D3 crafted parts: Gear a cog, Piston a capsule, Lens an ellipse, Core a square on its corner.
 */
export const TIER_SHAPES: Pt[][] = [
  // Iron: rough square
  [{ x: -0.5, y: -0.46 }, { x: 0.06, y: -0.5 }, { x: 0.5, y: -0.44 }, { x: 0.47, y: 0.08 }, { x: 0.5, y: 0.5 },
    { x: -0.04, y: 0.46 }, { x: -0.48, y: 0.5 }, { x: -0.5, y: 0.02 }],
  // Copper: circle
  regular(20, 0),
  // Gold: hexagon (point up)
  regular(6, -Math.PI / 2),
  // Emerald: octagon
  regular(8, Math.PI / 8),
  // Diamond: kite, wide top, long point down
  [{ x: 0, y: -0.5 }, { x: 0.42, y: -0.18 }, { x: 0, y: 0.5 }, { x: -0.42, y: -0.18 }],
  // D3 crafted parts. Gear: a cog.
  star(8, 0.5, 0.36),
  // Piston: a tall capsule
  [{ x: -0.26, y: -0.5 }, { x: 0.26, y: -0.5 }, { x: 0.3, y: -0.3 }, { x: 0.3, y: 0.5 }, { x: -0.3, y: 0.5 }, { x: -0.3, y: -0.3 }],
  // Lens: a flat ellipse
  regular(14, 0).map((p) => ({ x: p.x, y: p.y * 0.6 })),
  // Core: a square on its corner
  regular(4, -Math.PI / 2),
];

/** Facet lines inside the diamond kite (pairs of points). */
export const DIAMOND_FACETS: [Pt, Pt][] = [
  [{ x: -0.42, y: -0.18 }, { x: 0.42, y: -0.18 }],
  [{ x: -0.16, y: -0.18 }, { x: 0, y: 0.5 }],
  [{ x: 0.16, y: -0.18 }, { x: 0, y: 0.5 }],
  [{ x: 0, y: -0.5 }, { x: -0.16, y: -0.18 }],
  [{ x: 0, y: -0.5 }, { x: 0.16, y: -0.18 }],
];

function star(points: number, outer: number, inner: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? outer : inner;
    out.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return out;
}

function regular(n: number, start: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = start + (i / n) * Math.PI * 2;
    out.push({ x: Math.cos(a) * 0.5, y: Math.sin(a) * 0.5 });
  }
  return out;
}

/** A tier's silhouette centred on (cx, cy), `w` wide and `h` tall. */
export function shapeAt(tier: number, cx: number, cy: number, w: number, h: number): Pt[] {
  return TIER_SHAPES[Math.min(tier, TIER_SHAPES.length - 1)].map((p) => ({ x: cx + p.x * w, y: cy + p.y * h }));
}

