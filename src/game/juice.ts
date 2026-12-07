// Juice (SPEC_PHASE2 M14b): shaped pop sparks, chain rings, the coin fountain at each lane's foot, and the rail
// shimmer. Drawing only: everything it shows comes from the sim's events and state.
import Phaser from 'phaser';
import type { SaleEvent, SimState, Tier } from '../sim/sim';
import { laneOffset } from '../sim/sim';
import { COLOR, TIER_COLORS } from './palette';
import { TIER_SHAPES } from './geode';
import { LAYOUT, laneCx, laneLeft, slotCy, slotTop } from './layout';

type Wrap = <T extends Phaser.GameObjects.GameObject>(o: T) => T;

interface Ring { x: number; y: number; start: number; radius: number; color: number }

export class Juice {
  /** One emitter per tier, each spark in that tier's silhouette. */
  private shaped: Phaser.GameObjects.Particles.ParticleEmitter[] = [];
  /** Coins thrown up where an item sells, falling back under gravity. */
  private coins: Phaser.GameObjects.Particles.ParticleEmitter;
  private gfx: Phaser.GameObjects.Graphics;
  private rings: Ring[] = [];
  /** Smoothed share of slots holding an item (drives the shimmer). */
  private busy = 0;

  /** The scene keeps this pointed at the live sim's settings (a load may swap them). */
  constructor(scene: Phaser.Scene, world: Wrap, public settings: SimState['settings']) {
    const j = settings.juice;
    const px = j.shapeSparkPx;
    TIER_SHAPES.forEach((shape, t) => {
      const key = `spark-shape-${t}`;
      if (!scene.textures.exists(key)) {
        const g = scene.make.graphics({}, false);
        g.fillStyle(COLOR.text).fillPoints(shape.map((p) => ({ x: px / 2 + p.x * px, y: px / 2 + p.y * px })), true);
        g.generateTexture(key, px, px);
        g.destroy();
      }
      this.shaped.push(world(scene.add.particles(0, 0, key, {
        speed: { min: j.sparkSpeed * 0.4, max: j.sparkSpeed },
        angle: { min: 0, max: 360 },
        rotate: { min: 0, max: 360 },
        lifespan: j.sparkLifeMs,
        scale: { start: 1, end: 0.2 },
        alpha: { start: 1, end: 0 },
        tint: TIER_COLORS[t],
        emitting: false,
        blendMode: Phaser.BlendModes.ADD,
      }).setDepth(4)));
    });
    const f = j.fountain;
    if (!scene.textures.exists('coin')) {
      const g = scene.make.graphics({}, false);
      g.fillStyle(COLOR.text).fillCircle(3, 3, 3);
      g.generateTexture('coin', 6, 6);
      g.destroy();
    }
    this.coins = world(scene.add.particles(0, 0, 'coin', {
      speed: { min: f.speed * 0.6, max: f.speed },
      angle: { min: 245, max: 295 },
      gravityY: f.gravity,
      lifespan: f.lifeMs,
      scale: { start: 1, end: 0.5 },
      alpha: { start: 1, end: 0 },
      tint: TIER_COLORS[2],
      emitting: false,
    }).setDepth(4));
    this.gfx = world(scene.add.graphics().setDepth(4).setBlendMode(Phaser.BlendModes.ADD));
  }

  /** Slows the particles with the visual clock. */
  set timeScale(v: number) {
    for (const e of this.shaped) e.timeScale = v;
    this.coins.timeScale = v;
  }

  /** A pop on lane offset `off`: sparks in the new tier's shape. */
  popBurst(off: number, slot: number, tier: Tier): void {
    const sparks = this.settings.juice.sparks;
    this.shaped[tier]?.explode(sparks[Math.max(0, Math.min(tier - 1, sparks.length - 1))], laneCx(off), slotCy(slot));
  }

  /** A chained merge: a sparkle ring that grows with each step of the chain. */
  chainRing(off: number, slot: number, tier: Tier, step: number, now: number): void {
    const r = this.settings.juice.rings;
    if (this.rings.length >= r.max) this.rings.shift();
    this.rings.push({ x: laneCx(off), y: slotCy(slot), start: now, radius: r.radius + r.step * step, color: TIER_COLORS[tier] });
  }

  /** Sales since last frame: a coin fountain at the foot of the lane that sold each item. */
  sales(s: SimState, events: SaleEvent[]): void {
    const f = this.settings.juice.fountain;
    let budget = f.maxPerFrame;
    for (const e of events) {
      const n = Math.min(budget, f.coins[Math.min(e.tier, f.coins.length - 1)]);
      if (n > 0) this.coins.explode(n, laneCx(laneOffset(s, e.lane)), e.lane === 0 ? LAYOUT.drill.y + 4 : slotTop(s.settings.slotCount) + 4);
      budget -= n;
    }
  }

  /** Per frame: chain rings and the rail shimmer. Reduce motion: no rings or shimmer. */
  draw(s: SimState, now: number, reduceMotion: boolean): void {
    const g = this.gfx;
    const j = s.settings.juice;
    g.clear();

    // Chain rings
    if (reduceMotion) this.rings.length = 0;
    this.rings = this.rings.filter((r) => now - r.start < j.rings.ms);
    for (const r of this.rings) {
      const p = (now - r.start) / j.rings.ms;
      g.lineStyle(j.rings.width, r.color, 1 - p).strokeCircle(r.x, r.y, r.radius * (0.4 + 0.6 * p));
    }

    // Rail shimmer: a bright band runs down the rails of every lane while the belts are busy.
    const sh = j.shimmer;
    let items = 0;
    for (const l of s.lanes) for (const t of l.slots) if (t !== null) items++;
    const full = items / (s.lanes.length * s.settings.slotCount);
    this.busy += (full - this.busy) * 0.05;
    if (!reduceMotion && this.busy > sh.minBusy) {
      const a = sh.alpha * Math.min(1, (this.busy - sh.minBusy) / (1 - sh.minBusy));
      const top = slotTop(0);
      const h = slotTop(s.settings.slotCount) - top;
      const y = top - sh.bandPx + ((now % sh.periodMs) / sh.periodMs) * (h + sh.bandPx);
      const y0 = Math.max(top, y);
      const y1 = Math.min(top + h, y + sh.bandPx);
      if (y1 > y0) {
        g.lineStyle(3, COLOR.accent, a);
        for (let k = 0; k < s.lanes.length; k++) {
          const x = laneLeft(laneOffset(s, k));
          g.lineBetween(x - 1, y0, x - 1, y1);
          g.lineBetween(x + LAYOUT.beltW + 1, y0, x + LAYOUT.beltW + 1, y1);
        }
      }
    }
  }
}
