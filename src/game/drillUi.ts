// The Great Drill on screen (SPEC_DRILL.md D1): the bay at the foot of the belt, the Drill drawn from simple shapes
// that change with its parts, its stats, the parts panel (build, cancel, equip), and the juice for eating, breaking a
// layer and finishing a part. Drawing and input only: every rule lives in src/sim/drill.ts.
import Phaser from 'phaser';
import type { SimState, Tier } from '../sim/sim';
import { TIER_NAMES } from '../sim/sim';
import {
  PartId, PartSlot, burnRate, cancelBuild, currentLayer, drillMaxed, drillOn, drillStarved, equipPart, geodeFloor,
  metresPerSecond, minEdibleTier, partBuilt, partEquipped, partSpec, partUnlocked, partsFor, startBuild, unequipThrusters,
} from '../sim/drill';
import { LAYOUT } from './layout';
import { COLOR, CSS, FONT_NUM, FONT_TEXT, TIER_COLORS, TIER_CSS } from './palette';

type Wrap = <T extends Phaser.GameObjects.GameObject>(o: T) => T;

/** What the scene does for the Drill: save, sparks (world), sound and camera effects. */
export interface DrillHooks {
  save(): void;
  sparks(x: number, y: number, tier: Tier, n: number): void;
  clank(): void;
  /** Visual slow motion for `ms` real milliseconds (the sim keeps its speed). */
  slowMo(ms: number): void;
  reduceMotion(): boolean;
}

/** A layer's colour: a palette token named in settings.drill.layers. */
export function layerColor(name: string): number {
  return (COLOR as Record<string, number>)[name] ?? COLOR.rails;
}

/** A layer's colour as CSS, for text. */
export function layerCss(name: string): string {
  return (CSS as Record<string, string>)[name] ?? CSS.dim;
}

const BELT_CX = LAYOUT.beltX + LAYOUT.beltW / 2;
const FLAME = TIER_COLORS[1];
const FLAME_CORE = TIER_COLORS[2];
/** Left of the bay: stats and the geode-floor note, right-aligned to this x. */
const STATS_X = LAYOUT.drill.x - 6;
const ROW_H = 22;

type RowId = PartId | 'none';

interface Row {
  id: RowId;
  slot: PartSlot;
  bg: Phaser.GameObjects.Rectangle;
  name: Phaser.GameObjects.Text;
  status: Phaser.GameObjects.Text;
}

export class DrillUi {
  private gfx: Phaser.GameObjects.Graphics;
  private stats: Phaser.GameObjects.Text;
  private floorNote: Phaser.GameObjects.Text;
  private buildLine: Phaser.GameObjects.Text;
  private banner: Phaser.GameObjects.Text;
  private bannerAt = -Infinity;
  private rows: Row[] = [];
  private buildBtn: { bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text };
  private detail: Phaser.GameObjects.Text;
  private selected: PartId | null = null;
  private hovered: RowId | null = null;
  /** Bit spin phase: turns a little with every gem eaten. */
  private spin = 0;
  /** A part just built, dropping onto the Drill (real-time ms start); the clank plays when it lands. */
  private drop: { part: PartId; start: number; clanked: boolean } | null = null;

  constructor(private scene: Phaser.Scene, world: Wrap, private sim: () => SimState, private hooks: DrillHooks) {
    const font = { fontFamily: FONT_TEXT, color: CSS.text };
    this.gfx = world(scene.add.graphics().setDepth(4));
    this.stats = world(scene.add.text(STATS_X, LAYOUT.drill.y + 4, '', {
      fontFamily: FONT_NUM, fontSize: '11px', color: CSS.dim, align: 'right', lineSpacing: 3,
    }).setOrigin(1, 0).setDepth(4));
    // Right of the bay, above where the return heap lies.
    this.floorNote = world(scene.add.text(900, 470, '', {
      ...font, fontSize: '13px', color: TIER_CSS[4], align: 'center', wordWrap: { width: 108 },
    }).setOrigin(0.5, 0).setDepth(4));
    const b = LAYOUT.drill;
    this.buildLine = world(scene.add.text(b.x + b.w - 6, b.y + 6, '', {
      fontFamily: FONT_NUM, fontSize: '11px', color: CSS.text, align: 'right', lineSpacing: 2,
    }).setOrigin(1, 0).setDepth(5));
    this.banner = world(scene.add.text(BELT_CX, 330, '', {
      ...font, fontSize: '24px', align: 'center', stroke: CSS.background, strokeThickness: 5,
    }).setOrigin(0.5).setDepth(7).setVisible(false));

    // Parts panel (UI camera): Bit and Thrusters, one row per part. Click a built part to equip it; click an
    // unlocked one to select it, then Build.
    const p = LAYOUT.drillPanel;
    // A card behind the panel, like the guide box above it.
    scene.add.rectangle(p.x - 8, p.y - 8, p.w + 16, 226, COLOR.rings, 0.9).setOrigin(0).setStrokeStyle(1, COLOR.rails);
    scene.add.text(p.x, p.y, 'THE DRILL', { ...font, fontSize: '13px', fontStyle: '500', color: CSS.accent });
    let y = p.y + 22;
    const addRow = (id: RowId, slot: PartSlot) => {
      const bg = scene.add.rectangle(p.x, y, p.w, ROW_H - 2, COLOR.rings).setOrigin(0).setStrokeStyle(1, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerover', () => { this.hovered = id; })
        .on('pointerout', () => { if (this.hovered === id) this.hovered = null; })
        .on('pointerdown', (ptr: Phaser.Input.Pointer) => { if (ptr.leftButtonDown()) this.clickRow(id); });
      const name = scene.add.text(p.x + 8, y + 3, '', { ...font, fontSize: '13px' });
      const status = scene.add.text(p.x + p.w - 8, y + 3, '', { ...font, fontSize: '12px', color: CSS.dim }).setOrigin(1, 0);
      this.rows.push({ id, slot, bg, name, status });
      y += ROW_H;
    };
    const s = sim();
    for (const slot of ['bit', 'thrusters'] as PartSlot[]) {
      scene.add.text(p.x, y + 2, slot === 'bit' ? 'Bit' : 'Thrusters', { ...font, fontSize: '12px', color: CSS.dim });
      y += 18;
      if (slot === 'thrusters') addRow('none', slot);
      for (const id of partsFor(s, slot)) addRow(id, slot);
    }
    y += 4;
    const bbg = scene.add.rectangle(p.x, y, p.w, 26, COLOR.belt).setOrigin(0).setStrokeStyle(2, COLOR.accent)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (ptr: Phaser.Input.Pointer) => { if (ptr.leftButtonDown()) this.clickBuild(); });
    const btext = scene.add.text(p.x + p.w / 2, y + 13, '', { ...font, fontSize: '13px' }).setOrigin(0.5);
    this.buildBtn = { bg: bbg, text: btext };
    this.detail = scene.add.text(p.x, y + 32, '', { ...font, fontSize: '12px', color: CSS.dim, wordWrap: { width: p.w } });
  }

  private clickRow(id: RowId): void {
    const s = this.sim();
    if (id === 'none') {
      if (s.drill.thrusters === null) return;
      unequipThrusters(s);
      console.log('drill: thrusters off');
      this.hooks.save();
      return;
    }
    if (partBuilt(s, id)) {
      if (partEquipped(s, id)) return;
      equipPart(s, id);
      console.log(`drill: equipped ${partSpec(s, id).name}`);
      this.hooks.save();
      return;
    }
    this.selected = id;
  }

  private clickBuild(): void {
    const s = this.sim();
    const id = this.selected;
    if (!id || partBuilt(s, id) || !partUnlocked(s, id)) return;
    if (s.drill.building === id) {
      cancelBuild(s);
      console.log(`drill: cancelled ${partSpec(s, id).name} (kept ${s.drill.hopper[id]})`);
    } else {
      startBuild(s, id);
      console.log(`drill: building ${partSpec(s, id).name}`);
    }
    this.hooks.save();
  }

  /** "Eats any tier" / "Eats Copper and up". */
  private describe(id: RowId): string {
    const s = this.sim();
    if (id === 'none') return `No thrusters: burns ${s.settings.drill.burnRate} gems/s.`;
    const p = partSpec(s, id);
    const parts: string[] = [];
    if (p.burnRate > 0) parts.push(`Burns ${p.burnRate} gems/s.`);
    parts.push(p.minTier > 0 ? `Eats ${TIER_NAMES[p.minTier]} and up (${TIER_NAMES[p.minTier - 1]} sells).` : 'Eats any tier.');
    if (p.soft !== 1 || p.hard !== 1) parts.push(`Soft rock ×${p.soft}, hard rock ×${p.hard}.`);
    if (!partUnlocked(s, id)) parts.push(`Unlocks when ${s.settings.drill.layers[p.unlockLayer - 1].name} breaks.`);
    else if (!partBuilt(s, id)) parts.push(`Costs ${p.cost} ${TIER_NAMES[p.costTier]} delivered to the Drill.`);
    return parts.join(' ');
  }

  /** Per frame: drain the Drill's events, then draw the bay, the Drill, the stats and the panel. */
  update(now: number): void {
    const s = this.sim();
    this.playEvents(now);
    this.drawDrill(now);
    this.updateTexts(now);
    this.updatePanel();
    // A drop ends with a clank and a shake once the part lands.
    if (this.drop && !this.drop.clanked && now - this.drop.start >= s.settings.drill.look.dropMs) {
      this.drop.clanked = true;
      this.hooks.clank();
      if (!this.hooks.reduceMotion()) {
        const l = s.settings.drill.look;
        this.scene.cameras.main.shake(l.shakeMs, l.shakeIntensity);
      }
    }
  }

  private playEvents(now: number): void {
    const s = this.sim();
    const l = s.settings.drill.look;
    const reduce = this.hooks.reduceMotion();
    let sparks = 0;
    for (const e of s.drillEvents) {
      if (e.kind === 'eat') {
        this.spin += 1;
        if (sparks++ < 2) this.hooks.sparks(BELT_CX, LAYOUT.drill.y + LAYOUT.drill.h - 4, e.tier, l.eatSparks);
      } else if (e.kind === 'hopper') {
        if (sparks++ < 2) this.hooks.sparks(BELT_CX, LAYOUT.drill.y + 14, e.tier, 3);
      } else if (e.kind === 'break') {
        const layers = s.settings.drill.layers;
        const broke = layers[e.layer - 1];
        const next = layers[e.layer];
        const unlocked = (Object.keys(s.settings.drill.parts) as PartId[]).filter((id) => partSpec(s, id).unlockLayer === e.layer);
        const lines = [`Broke through ${broke.name}!`];
        if (next) lines.push(`${next.name}: ${next.hard ? 'hard' : 'soft'} rock`);
        else lines.push('Geode floor reached');
        if (unlocked.length > 0) lines.push(`${unlocked.map((id) => partSpec(s, id).name).join(', ')} unlocked`);
        this.banner.setText(lines).setVisible(true);
        this.bannerAt = now;
        if (unlocked.length > 0 && !this.selected) this.selected = unlocked[0];
        console.log(`drill: ${lines.join(' · ')} (depth ${s.drill.depth.toFixed(1)} m)`);
        if (!reduce) {
          const c = Phaser.Display.Color.IntegerToColor(layerColor((next ?? broke).color));
          this.scene.cameras.main.shake(l.shakeMs, l.shakeIntensity);
          this.scene.cameras.main.flash(l.flashMs, c.red, c.green, c.blue);
        }
        this.hooks.save();
      } else if (e.kind === 'built') {
        console.log(`drill: built ${partSpec(s, e.part).name}, equipped`);
        this.drop = { part: e.part, start: now, clanked: false };
        if (reduce) this.drop.start = now - l.dropMs;
        else this.hooks.slowMo(l.dropMs);
        if (this.selected === e.part) this.selected = null;
        this.hooks.save();
      }
    }
    s.drillEvents.length = 0;
  }

  /** Body width: drill.look.bodyShare of the bay, plus growPerPart for each part built after the first. */
  private bodyWidth(s: SimState): number {
    const l = s.settings.drill.look;
    return Math.min(LAYOUT.drill.w - 24, LAYOUT.drill.w * l.bodyShare + l.growPerPart * (s.drill.built.length - 1));
  }

  private drawDrill(now: number): void {
    const s = this.sim();
    const g = this.gfx;
    const b = LAYOUT.drill;
    const l = s.settings.drill.look;
    g.clear();
    // The bay: the current layer's rock, with a few strata lines.
    const rock = layerColor(currentLayer(s).color);
    g.fillStyle(COLOR.background).fillRect(b.x, b.y, b.w, b.h);
    g.fillStyle(rock, 0.3).fillRect(b.x, b.y, b.w, b.h);
    g.lineStyle(1, rock, 0.5);
    for (let k = 1; k <= 3; k++) g.lineBetween(b.x, b.y + (b.h * k) / 4 + (k % 2) * 3, b.x + b.w, b.y + (b.h * k) / 4 - (k % 2) * 3);
    g.lineStyle(2, COLOR.rails).strokeRect(b.x, b.y, b.w, b.h);

    const cx = BELT_CX;
    const bw = this.bodyWidth(s);
    const top = b.y + 3;
    const bh = l.bodyH;
    const bitY = top + bh;
    const off = drillOn(s) ? 1 : 0.4;
    // A part dropping: drawn above its place, falling in.
    const dropping = this.drop && now - this.drop.start < l.dropMs ? this.drop : null;
    const dropOff = (id: PartId) => {
      if (!dropping || dropping.part !== id) return 0;
      const q = Math.min(1, (now - dropping.start) / l.dropMs);
      return -(1 - q * q) * 80;
    };

    // Thrusters behind the body.
    if (s.drill.thrusters) this.drawThrusters(g, s.drill.thrusters, cx, top, bw, dropOff(s.drill.thrusters), now, off, false, 1);
    // Body and intake funnel.
    g.fillStyle(COLOR.rails, off).fillRoundedRect(cx - bw / 2, top, bw, bh, 5);
    g.lineStyle(2, COLOR.dim, off).strokeRoundedRect(cx - bw / 2, top, bw, bh, 5);
    g.fillStyle(COLOR.belt).fillPoints([
      { x: cx - 18, y: top }, { x: cx + 18, y: top }, { x: cx + 9, y: top + 12 }, { x: cx - 9, y: top + 12 },
    ], true);
    // Mounts: one bolt per part slot each side, more as parts are built.
    for (let k = 0; k < s.drill.built.length + 1; k++) {
      const mx = 14 + k * 12;
      g.fillStyle(COLOR.dim, off).fillCircle(cx - bw / 2 + mx, top + bh - 7, 2.5).fillCircle(cx + bw / 2 - mx, top + bh - 7, 2.5);
    }
    // Bit.
    this.drawBit(g, s.drill.bit, cx, bitY + dropOff(s.drill.bit), off, false, 1);
    // Ghost of the part being built: an outline that fills in as its gems arrive.
    const id = s.drill.building;
    if (id) {
      const frac = s.drill.hopper[id] / Math.max(1, partSpec(s, id).cost);
      if (partSpec(s, id).slot === 'bit') this.drawBit(g, id, cx, bitY, 1, true, frac);
      else this.drawThrusters(g, id, cx, top, bw, 0, now, 1, true, frac);
    }
  }

  /** A bit under the body. Spiral: a long thin cone. Crusher: a wide toothed drum. */
  private drawBit(g: Phaser.GameObjects.Graphics, id: PartId, cx: number, y0: number, alpha: number, ghost: boolean, frac: number): void {
    const fill = ghost ? 0.1 + 0.6 * frac : alpha;
    const color = ghost ? COLOR.accent : COLOR.text;
    const edge = ghost ? COLOR.accent : COLOR.dim;
    const spin = this.spin;
    if (id === 'spiral') {
      const pts = [{ x: cx - 14, y: y0 }, { x: cx + 14, y: y0 }, { x: cx, y: y0 + 32 }];
      g.fillStyle(ghost ? color : TIER_COLORS[0], fill).fillPoints(pts, true);
      g.lineStyle(ghost ? 2 : 1.5, edge, ghost ? 0.9 : alpha).strokePoints(pts, true);
      if (!ghost) {
        // Spiral grooves, turning as the Drill eats.
        g.lineStyle(1.5, COLOR.rails, alpha);
        for (let k = 0; k < 4; k++) {
          const t = ((k + (spin % 4) / 4) / 4) * 0.9 + 0.05;
          const yy = y0 + t * 32;
          const half = 14 * (1 - t);
          g.lineBetween(cx - half, yy, cx + half, yy + 3);
        }
      }
      return;
    }
    // Crusher drum with teeth.
    const w = 120;
    g.fillStyle(ghost ? color : TIER_COLORS[1], fill).fillRect(cx - w / 2, y0 + 2, w, 18);
    g.lineStyle(ghost ? 2 : 1.5, edge, ghost ? 0.9 : alpha).strokeRect(cx - w / 2, y0 + 2, w, 18);
    const step = 12;
    const shift = ghost ? 0 : (spin * 3) % step;
    for (let x = cx - w / 2 + shift; x + step <= cx + w / 2 + 0.01; x += step) {
      const pts = [{ x, y: y0 + 20 }, { x: x + step, y: y0 + 20 }, { x: x + step / 2, y: y0 + 30 }];
      g.fillStyle(ghost ? color : TIER_COLORS[0], ghost ? fill : alpha).fillPoints(pts, true);
      if (ghost) g.lineStyle(1, edge, 0.9).strokePoints(pts, true);
    }
    if (!ghost) g.lineStyle(2, COLOR.rails, alpha).lineBetween(cx - w / 2, y0 + 11, cx + w / 2, y0 + 11);
  }

  /** Ember Thrusters: a nozzle each side of the body with an orange flame jet. */
  private drawThrusters(
    g: Phaser.GameObjects.Graphics, _id: PartId, cx: number, top: number, bw: number, dy: number, now: number,
    alpha: number, ghost: boolean, frac: number,
  ): void {
    const y = top + 6 + dy;
    for (const side of [-1, 1]) {
      const nx = side < 0 ? cx - bw / 2 - 14 : cx + bw / 2;
      if (ghost) {
        g.fillStyle(COLOR.accent, 0.1 + 0.6 * frac).fillRect(nx, y, 14, 16);
        g.lineStyle(2, COLOR.accent, 0.9).strokeRect(nx, y, 14, 16);
        continue;
      }
      g.fillStyle(COLOR.dim, alpha).fillRect(nx, y, 14, 16);
      g.lineStyle(1, COLOR.rails, alpha).strokeRect(nx, y, 14, 16);
      // Flame: points outward and down, flickering.
      const flick = this.hooks.reduceMotion() ? 0 : Math.sin(now / 45 + side) * 4 + Math.sin(now / 23) * 2;
      const base = side < 0 ? nx : nx + 14;
      const len = 26 + flick;
      const tip = { x: base + side * len, y: y + 20 };
      g.fillStyle(FLAME, alpha * 0.9).fillPoints([{ x: base, y }, { x: base, y: y + 16 }, tip], true);
      g.fillStyle(FLAME_CORE, alpha).fillPoints([{ x: base, y: y + 4 }, { x: base, y: y + 12 }, { x: base + side * len * 0.55, y: y + 13 }], true);
    }
  }

  private updateTexts(now: number): void {
    const s = this.sim();
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    const fmt = (x: number) => (x < 10 ? x.toFixed(2) : x.toFixed(1));
    if (!drillOn(s)) {
      this.stats.setText('Drill off (test panel)');
    } else {
      this.stats.setText([
        `Drill starved ${pct(drillStarved(s))}`,
        `Drill maxed ${pct(drillMaxed(s))}`,
        `${fmt(metresPerSecond(s) * s.gameSpeed)} m/s · ${burnRate(s)} gems/s`,
        `eats ${minEdibleTier(s) > 0 ? `${TIER_NAMES[minEdibleTier(s)]}+` : 'any tier'}`,
      ]);
    }
    this.floorNote.setText(geodeFloor(s) ? 'Geode floor reached. Breakthrough comes next (D2).' : '');
    const id = s.drill.building;
    if (id) {
      const p = partSpec(s, id);
      this.buildLine.setText([p.name, `${s.drill.hopper[id]} / ${p.cost} ${TIER_NAMES[p.costTier]}`]).setColor(TIER_CSS[p.costTier]);
    } else this.buildLine.setText('');
    // The break banner fades after 3 s.
    const age = now - this.bannerAt;
    if (age > 3000) this.banner.setVisible(false);
    else this.banner.setAlpha(Math.min(1, (3000 - age) / 600));
  }

  private updatePanel(): void {
    const s = this.sim();
    // Nothing picked yet: the part being built, else the first one that can be built, so Build is one click away.
    if (!this.selected || partBuilt(s, this.selected)) {
      this.selected = s.drill.building ?? partsFor(s, 'bit').concat(partsFor(s, 'thrusters'))
        .find((id) => partUnlocked(s, id) && !partBuilt(s, id)) ?? null;
    }
    for (const r of this.rows) {
      let name: string;
      let status: string;
      let on = false;
      let dim = false;
      if (r.id === 'none') {
        name = 'None';
        on = s.drill.thrusters === null;
        status = on ? 'equipped' : 'click to take off';
      } else {
        const p = partSpec(s, r.id);
        name = p.name;
        if (partEquipped(s, r.id)) { on = true; status = 'equipped'; }
        else if (partBuilt(s, r.id)) status = 'click to equip';
        else if (!partUnlocked(s, r.id)) { dim = true; status = 'locked'; }
        else if (s.drill.building === r.id) status = `${s.drill.hopper[r.id]}/${p.cost} ${TIER_NAMES[p.costTier]}`;
        else status = `${p.cost} ${TIER_NAMES[p.costTier]}`;
      }
      const sel = r.id === this.selected;
      r.bg.setFillStyle(on ? COLOR.accent : COLOR.rings, on ? 0.35 : 1).setStrokeStyle(sel ? 2 : 1, sel ? COLOR.accent : COLOR.rails);
      r.name.setText(name);
      r.status.setText(status);
      r.bg.setAlpha(dim ? 0.5 : 1);
      r.name.setAlpha(dim ? 0.5 : 1);
      r.status.setAlpha(dim ? 0.6 : 1);
    }
    const id = this.selected;
    const canBuild = id !== null && partUnlocked(s, id) && !partBuilt(s, id);
    this.buildBtn.bg.setVisible(canBuild);
    this.buildBtn.text.setVisible(canBuild);
    if (canBuild) {
      const p = partSpec(s, id!);
      this.buildBtn.text.setText(s.drill.building === id ? `Cancel (keeps ${s.drill.hopper[id!]}/${p.cost})` : `Build ${p.name}`);
    }
    const show = this.hovered ?? this.selected;
    this.detail.setText(show ? this.describe(show) : 'Gems dig, delivered gems build Drill parts, coins build the factory.');
  }
}
