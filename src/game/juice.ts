// Juice (SPEC_PHASE2 M14b): shaped pop sparks, chain rings, the Vault coin fountain, Prism Charge motes and bursts,
// and the rail shimmer. Drawing only: everything it shows comes from the sim's events and state.
import Phaser from 'phaser';
import type { SimState, Tier } from '../sim/sim';
import { COLOR, TIER_COLORS } from './palette';
import { TIER_SHAPES } from './geode';
import { LAYOUT, slotTop } from './layout';

type Wrap = <T extends Phaser.GameObjects.GameObject>(o: T) => T;

interface Ring { x: number; y: number; start: number; radius: number; color: number }

const BELT_CX = LAYOUT.beltX + LAYOUT.beltW / 2;
/** Centre of a placed smelter's box (M17). */
const SMELTER_CX = LAYOUT.smelter.x + LAYOUT.smelter.w / 2;
const slotCy = (slot: number) => slotTop(slot) + LAYOUT.slotH / 2;

export class Juice {
  /** One emitter per tier, each spark in that tier's silhouette. */
  private shaped: Phaser.GameObjects.Particles.ParticleEmitter[] = [];
  /** Coins thrown up from the Vault, falling back under gravity. */
  private coins: Phaser.GameObjects.Particles.ParticleEmitter;
  private gfx: Phaser.GameObjects.Graphics;
  private rings: Ring[] = [];
  /** Smoothed share of slots holding an item (drives the shimmer). */
  private busy = 0;

  /** The scene keeps this pointed at the live sim's settings (a load or Smelt Down may swap them). */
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

  /** Slows the particles with the Diamond Moment's visual clock. */
  set timeScale(v: number) {
    for (const e of this.shaped) e.timeScale = v;
    this.coins.timeScale = v;
  }

  /** A pop: sparks in the new tier's shape. */
  popBurst(slot: number, tier: Tier): void {
    const sparks = this.settings.juice.sparks;
    this.shaped[tier]?.explode(sparks[Math.min(tier - 1, sparks.length - 1)], BELT_CX, slotCy(slot));
  }

  /** A chained merge: a sparkle ring that grows with each step of the chain. */
  chainRing(slot: number, tier: Tier, step: number, now: number): void {
    const r = this.settings.juice.rings;
    if (this.rings.length >= r.max) this.rings.shift();
    this.rings.push({ x: BELT_CX, y: slotCy(slot), start: now, radius: r.radius + r.step * step, color: TIER_COLORS[tier] });
  }

  /** Sales since last frame: a coin fountain from the Drill's intake (D1: it sells what it doesn't eat), a firework for a Starstone. */
  sales(tiers: Tier[], now: number): void {
    const f = this.settings.juice.fountain;
    const top = this.settings.tierValues.length - 1;
    const vx = BELT_CX;
    const vy = LAYOUT.drill.y + 4;
    let budget = f.maxPerFrame;
    for (const t of tiers) {
      const n = Math.min(budget, f.coins[Math.min(t, f.coins.length - 1)]);
      if (n > 0) this.coins.explode(n, vx, vy);
      budget -= n;
      if (t === top) {
        this.shaped[t].explode(f.fireworkSparks, vx, vy - 40);
        this.rings.push({ x: vx, y: vy - 40, start: now, radius: this.settings.juice.rings.radius * 3, color: TIER_COLORS[t] });
      }
    }
  }

  /** A charged smelter (or Hot Smelt) paid a bonus: a pink burst of Prism sparks over its slot. */
  chargeBurst(slot: number): void {
    const prism = this.settings.diamondTier + 1;
    this.shaped[prism].explode(this.settings.juice.charge.burst, BELT_CX, slotCy(slot));
    this.coins.explode(Math.ceil(this.settings.juice.charge.burst / 4), BELT_CX, slotCy(slot));
  }

  /**
   * Per frame: chain rings, Prism Charge (a charge ring while filling, one orbiting mote per boost left) and the
   * rail shimmer. Reduce motion: no rings or shimmer, and the motes stand still.
   */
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

    // Prism Charge
    const c = j.charge;
    const pink = TIER_COLORS[s.settings.diamondTier + 1];
    for (const m of s.smelters) {
      if (m.slot === null) continue;
      const cy = slotCy(m.slot);
      if (m.charge > 0) {
        const frac = m.charge / s.settings.prismCharge.chargeTicks;
        g.lineStyle(2, pink, 0.4 + 0.5 * frac)
          .beginPath().arc(SMELTER_CX, cy, c.ringRadius, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2).strokePath();
      }
      // The motes orbit the belt slot: boosts pay on items passing it.
      for (let k = 0; k < m.boosts; k++) {
        const a = (reduceMotion ? 0 : (now / c.orbitMs) * Math.PI * 2) + (k / m.boosts) * Math.PI * 2;
        g.fillStyle(pink, 0.9).fillCircle(BELT_CX + Math.cos(a) * c.orbitX, cy + Math.sin(a) * c.orbitY, c.moteRadius);
      }
    }

    // Rail shimmer: a bright band runs down both rails while the belt is busy.
    const sh = j.shimmer;
    const full = s.slots.filter((t) => t !== null).length / s.slots.length;
    this.busy += (full - this.busy) * 0.05;
    if (!reduceMotion && this.busy > sh.minBusy) {
      const a = sh.alpha * Math.min(1, (this.busy - sh.minBusy) / (1 - sh.minBusy));
      const top = slotTop(0);
      const h = slotTop(s.slots.length) - top;
      const y = top - sh.bandPx + ((now % sh.periodMs) / sh.periodMs) * (h + sh.bandPx);
      const y0 = Math.max(top, y);
      const y1 = Math.min(top + h, y + sh.bandPx);
      if (y1 > y0) {
        g.lineStyle(3, COLOR.accent, a);
        g.lineBetween(LAYOUT.beltX - 1, y0, LAYOUT.beltX - 1, y1);
        g.lineBetween(LAYOUT.beltX + LAYOUT.beltW + 1, y0, LAYOUT.beltX + LAYOUT.beltW + 1, y1);
      }
    }
  }
}
