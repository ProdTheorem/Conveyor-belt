// The Great Drill on screen (SPEC_DRILL.md D1, U2): the bay under the feet of every lane, the Drill drawn from simple
// shapes that change with its parts and span every lane with one hatch per lane, the Drill tab of the side panel
// (stats, build, cancel, equip), and the juice for eating, breaking a layer and finishing a part. Drawing and input
// only: every rule lives in src/sim/drill.ts and src/sim/sim.ts.
import Phaser from 'phaser';
import type { SimState, Tier } from '../sim/sim';
import { TIER_NAMES, hatchIntake, laneOffset } from '../sim/sim';
import {
  PART_SLOTS, PartId, PartSlot, burnRate, geodeLayers, slotOpen, currentGeode, frameLevel, totalDepth, currentLayer, layerProgress, drillMaxed, drillOn, drillStarved, geodeFloor,
  metresPerSecond, edibleFrom, partBuilt, partEquipped, partSpec, partUnlocked, partsFor,
} from '../sim/drill';
import { canBreakthrough } from '../sim/breakthrough';
import { run } from '../sim/commands';
import { LAYOUT, LaneRange, WORLD_VIEW, bayRect, laneCx, laneLeft, slotTop } from './layout';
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
  /** U2: the lane range shown now (eased), which sets the bay's and the body's width. */
  range(): LaneRange;
  /** U2: true while the side panel shows the Drill tab. */
  panelVisible(): boolean;
}

/** A layer's colour: a palette token named in settings.drill.layers. */
export function layerColor(name: string): number {
  return (COLOR as Record<string, number>)[name] ?? COLOR.rails;
}

/** A layer's colour as CSS, for text. */
export function layerCss(name: string): string {
  return (CSS as Record<string, string>)[name] ?? CSS.dim;
}

const FLAME = TIER_COLORS[1];
const FLAME_CORE = TIER_COLORS[2];
/** Shadow lines on the copper Crusher drum. */
const FURNACE_DARK = COLOR.soil;
/** Stable 0..1 hash for strata and pebbles. */
const hash01 = (n: number) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const ROW_H = 22;
/** Hatch on the body under each lane's foot: width and height. */
const HATCH = { w: 34, h: 7 };

type NoneId = 'none-thrusters' | 'none-booster' | 'none-intake';
type RowId = PartId | NoneId;
const isNone = (id: RowId): id is NoneId => id.startsWith('none-');
const noneSlot = (id: NoneId) => id.slice(5) as 'thrusters' | 'booster' | 'intake';
const SLOT_NAME: Record<PartSlot, string> = { bit: 'Bit', thrusters: 'Thrusters', booster: 'Booster', intake: 'Intake' };

interface Row {
  id: RowId;
  slot: PartSlot;
  bg: Phaser.GameObjects.Rectangle;
  name: Phaser.GameObjects.Text;
  status: Phaser.GameObjects.Text;
}

export class DrillUi {
  private gfx: Phaser.GameObjects.Graphics;
  /** The Drill tab's objects (UI camera), shown while that tab is open. */
  private panel: Phaser.GameObjects.Container;
  /** The bay this frame, from the eased lane range. */
  private bay = bayRect({ lo: 0, hi: 0 });
  private stats: Phaser.GameObjects.Text;
  private floorNote: Phaser.GameObjects.Text;
  private buildLine: Phaser.GameObjects.Text;
  private banner: Phaser.GameObjects.Text;
  private bannerAt = -Infinity;
  private rows: Row[] = [];
  private slotLabels: { slot: PartSlot; text: Phaser.GameObjects.Text }[] = [];
  private buildBtn: { bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text };
  private detail: Phaser.GameObjects.Text;
  private selected: PartId | null = null;
  private hovered: RowId | null = null;
  /** Bit spin phase: turns a little with every gem eaten. */
  private spin = 0;
  /** 0..1: rises with each gem eaten and cools over time; drives the bit's spin, the core glow, flames and shake. */
  private heat = 0;
  private lastTier: Tier = 0;
  private lastFrame = 0;
  /** Strata scroll in px, easing toward depth × look.scrollPxPerMetre. */
  private scroll = 0;
  private chunks: { x: number; y: number; vx: number; vy: number; life: number; color: number; size: number }[] = [];
  /** A part just built, dropping onto the Drill (real-time ms start); the clank plays when it lands. */
  private drop: { part: PartId; start: number; clanked: boolean } | null = null;

  constructor(private scene: Phaser.Scene, world: Wrap, private sim: () => SimState, private hooks: DrillHooks) {
    const font = { fontFamily: FONT_TEXT, color: CSS.text };
    this.gfx = world(scene.add.graphics().setDepth(4));
    const p = { x: LAYOUT.panel.pad, y: LAYOUT.panel.contentY, w: LAYOUT.panel.w - 2 * LAYOUT.panel.pad };
    this.panel = scene.add.container(0, 0);
    // U2: the readout heads the Drill tab, where it is easy to find.
    this.stats = scene.add.text(p.x, p.y + 22, '', { fontFamily: FONT_NUM, fontSize: '11px', color: CSS.text, lineSpacing: 3 });
    // Above the Breakthrough button, at the foot of the Drill tab.
    this.floorNote = scene.add.text(p.x + p.w / 2, 536, '', {
      ...font, fontSize: '13px', color: TIER_CSS[4], align: 'center', wordWrap: { width: p.w },
    }).setOrigin(0.5, 0);
    this.buildLine = world(scene.add.text(0, LAYOUT.drill.y + 6, '', {
      fontFamily: FONT_NUM, fontSize: '11px', color: CSS.text, align: 'right', lineSpacing: 2,
    }).setOrigin(1, 0).setDepth(5));
    // The banner sits over the middle of the world view, at the UI's size however far the world zooms out.
    this.banner = scene.add.text(WORLD_VIEW.x + WORLD_VIEW.w / 2, 330, '', {
      ...font, fontSize: '24px', align: 'center', stroke: CSS.background, strokeThickness: 5,
    }).setOrigin(0.5).setDepth(7).setVisible(false);

    // Parts (Drill tab): one row per part under its slot. Click a built part to equip it; click an unlocked one to
    // select it, then Build.
    const title = scene.add.text(p.x, p.y + 4, 'THE DRILL', { ...font, fontSize: '13px', fontStyle: '500', color: CSS.accent });
    this.panel.add([title, this.stats, this.floorNote]);
    let y = p.y + 60;
    const addRow = (id: RowId, slot: PartSlot) => {
      const bg = scene.add.rectangle(p.x, y, p.w, ROW_H - 2, COLOR.rings).setOrigin(0).setStrokeStyle(1, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerover', () => { this.hovered = id; })
        .on('pointerout', () => { if (this.hovered === id) this.hovered = null; })
        .on('pointerdown', (ptr: Phaser.Input.Pointer) => { if (ptr.leftButtonDown()) this.clickRow(id); });
      const name = scene.add.text(p.x + 8, y + 3, '', { ...font, fontSize: '13px' });
      const status = scene.add.text(p.x + p.w - 8, y + 3, '', { ...font, fontSize: '12px', color: CSS.dim }).setOrigin(1, 0);
      this.rows.push({ id, slot, bg, name, status });
      this.panel.add([bg, name, status]);
      y += ROW_H;
    };
    const s = sim();
    for (const slot of PART_SLOTS) {
      const label = scene.add.text(p.x, y + 2, SLOT_NAME[slot], { ...font, fontSize: '12px', color: CSS.dim });
      this.slotLabels.push({ slot, text: label });
      this.panel.add(label);
      y += 18;
      if (slot !== 'bit') addRow(`none-${slot}`, slot);
      for (const id of partsFor(s, slot)) addRow(id, slot);
    }
    y += 4;
    const bbg = scene.add.rectangle(p.x, y, p.w, 26, COLOR.belt).setOrigin(0).setStrokeStyle(2, COLOR.accent)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (ptr: Phaser.Input.Pointer) => { if (ptr.leftButtonDown()) this.clickBuild(); });
    const btext = scene.add.text(p.x + p.w / 2, y + 13, '', { ...font, fontSize: '13px' }).setOrigin(0.5);
    this.buildBtn = { bg: bbg, text: btext };
    this.detail = scene.add.text(p.x, y + 32, '', { ...font, fontSize: '12px', color: CSS.dim, wordWrap: { width: p.w } });
    this.panel.add([bbg, btext, this.detail]);
  }

  private clickRow(id: RowId): void {
    const s = this.sim();
    if (isNone(id)) {
      const slot = noneSlot(id);
      if (!slotOpen(s, slot) || s.drill[slot] === null) return;
      run(s, { type: 'unequip', slot });
      console.log(`drill: ${slot} off`);
      this.hooks.save();
      return;
    }
    if (partBuilt(s, id)) {
      if (partEquipped(s, id)) return;
      run(s, { type: 'equip', id });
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
    const r = run(s, { type: 'toggleBuild', id });
    if (r === 'cancelled') console.log(`drill: cancelled ${partSpec(s, id).name} (kept ${s.drill.hopper[id]})`);
    else if (r === 'started') console.log(`drill: building ${partSpec(s, id).name}`);
    this.hooks.save();
  }

  /** "Eats any tier" / "Eats Copper and up". */
  private describe(id: RowId): string {
    const s = this.sim();
    if (id === 'none-thrusters') return `No thrusters: burns ${s.settings.drill.burnRate} gems/s.`;
    if (id === 'none-booster') {
      return slotOpen(s, 'booster') ? 'No booster.' : 'The booster slot opens with a bigger Frame at your first Breakthrough.';
    }
    if (id === 'none-intake') return 'Only the main lane\'s hatch is open. Every other lane\'s hatch is closed and sells what reaches it.';
    const p = partSpec(s, id);
    const parts: string[] = [];
    if (p.sideIntake > 0) parts.push('Opens the hatches of the two lanes beside the main lane; they feed a second intake with its own burn rate.');
    if (p.reach > 0) parts.push(`Also eats ${p.reach} tier below what the other parts allow; those gems dig ×${p.reachMul}.`);
    if (p.burnRate > 0) parts.push(`Burns ${p.burnRate} gems/s.`);
    parts.push(p.minTier > 0 ? `Eats ${TIER_NAMES[p.minTier]} and up (${TIER_NAMES[p.minTier - 1]} sells).` : 'Eats any tier.');
    if (p.soft !== 1 || p.hard !== 1) parts.push(`Soft rock ×${p.soft}, hard rock ×${p.hard}.`);
    if (!partUnlocked(s, id)) {
      const g = s.settings.drill.geodes[p.unlockGeode];
      parts.push(p.unlockLayer > 0 ? `Unlocks when ${g.layers[p.unlockLayer - 1].name} breaks (${g.name}).` : `Unlocks in the ${g.name}.`);
    }
    else if (!partBuilt(s, id)) {
      parts.push(`Costs ${p.cost} ${TIER_NAMES[p.costTier]} delivered to the Drill.`);
      if (p.costTier >= TIER_NAMES.indexOf('Gear')) parts.push(`Make ${TIER_NAMES[p.costTier]}s in an Assembler and send them down the main lane.`);
    }
    return parts.join(' ');
  }

  /** A Breakthrough just happened: a banner for the new geode, the bay jumps to its first layer. */
  breakthrough(): void {
    const s = this.sim();
    const g = currentGeode(s);
    this.banner.setText([`Broke into the ${g.name}!`, g.twist, `Frame ${frameLevel(s) + 1}${slotOpen(s, 'booster') ? ' · Booster slot open' : ''}`])
      .setVisible(true);
    this.bannerAt = this.scene.time.now;
    this.scroll = 0;
    this.chunks = [];
    if (!this.hooks.reduceMotion()) {
      const l = s.settings.drill.look;
      const c = Phaser.Display.Color.IntegerToColor(layerColor(currentLayer(s).color));
      this.scene.cameras.main.shake(l.shakeMs * 2, l.shakeIntensity * 1.5);
      this.scene.cameras.main.flash(l.flashMs * 2, c.red, c.green, c.blue);
    }
    this.hooks.clank();
  }

  /** Per frame: drain the Drill's events, then draw the bay, the Drill, the stats and the panel. */
  update(now: number): void {
    const s = this.sim();
    this.bay = bayRect(this.hooks.range());
    this.panel.setVisible(this.hooks.panelVisible());
    this.playEvents(now);
    this.animate(now);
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
        this.heat = Math.min(1, this.heat + l.heatPerGem);
        this.lastTier = e.tier;
        if (sparks++ < 2) {
          const cx = this.bay.x + this.bay.w / 2;
          this.hooks.sparks(cx, this.bay.y + this.bay.h - 6, e.tier, l.eatSparks);
          this.debris(cx, this.bay.y + this.bay.h - 8, l.debris);
        }
      } else if (e.kind === 'hopper') {
        if (sparks++ < 2) this.hooks.sparks(this.bay.x + this.bay.w / 2, this.bay.y + 14, e.tier, 3);
      } else if (e.kind === 'break') {
        const layers = geodeLayers(s);
        const broke = layers[e.layer - 1];
        const next = layers[e.layer];
        const unlocked = (Object.keys(s.settings.drill.parts) as PartId[]).filter((id) => partSpec(s, id).unlockGeode === s.drill.geode && partSpec(s, id).unlockLayer === e.layer);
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

  /** Per frame: heat cools, the bit spins faster while the Drill eats, the strata scroll toward the depth, debris falls. */
  private animate(now: number): void {
    const s = this.sim();
    const l = s.settings.drill.look;
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.heat *= Math.exp(-dt * l.heatDecay);
    if (!this.hooks.reduceMotion()) this.spin += dt * (l.spinIdle + l.spinHot * this.heat);
    const target = totalDepth(s) * l.scrollPxPerMetre;
    this.scroll += (target - this.scroll) * Math.min(1, dt * 6);
    if (Math.abs(target - this.scroll) > 500) this.scroll = target;
    for (const c of this.chunks) {
      c.vy += 420 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.life -= dt;
    }
    this.chunks = this.chunks.filter((c) => c.life > 0 && c.y < this.bay.y + this.bay.h);
  }

  /** Rock chips thrown up either side of the bit tip when a gem is eaten. */
  private debris(x: number, y: number, n: number): void {
    if (this.hooks.reduceMotion()) return;
    const rock = layerColor(currentLayer(this.sim()).color);
    for (let k = 0; k < n && this.chunks.length < 40; k++) {
      const side = k % 2 === 0 ? -1 : 1;
      this.chunks.push({
        x, y, vx: side * (40 + Math.random() * 90), vy: -(60 + Math.random() * 90),
        life: 0.5 + Math.random() * 0.4, color: Math.random() < 0.3 ? COLOR.dim : rock, size: 2 + Math.random() * 2.5,
      });
    }
  }

  /**
   * Body width: drill.look.bodyShare of the smallest bay, plus growPerPart for each part built after the first; and
   * always wide enough to reach under every lane (U2), with room for the outer hatches.
   */
  private bodyWidth(s: SimState): number {
    const l = s.settings.drill.look;
    const d = LAYOUT.drill;
    const grow = l.growPerPart * (s.drill.built.length - 1) + s.settings.drill.frameGrowth * frameLevel(s);
    const r = this.hooks.range();
    const lanes = laneLeft(r.hi) - laneLeft(r.lo) + LAYOUT.beltW + 2 * HATCH.w;
    return Math.max(lanes, Math.min(d.minW - 110, d.minW * l.bodyShare + grow));
  }

  /** The bay: the current layer's rock with strata that scroll up as the Drill digs, and the next layer rising near the floor. */
  private drawBay(g: Phaser.GameObjects.Graphics, s: SimState): void {
    const b = this.bay;
    const rock = layerColor(currentLayer(s).color);
    g.fillStyle(COLOR.background).fillRect(b.x, b.y, b.w, b.h);
    g.fillStyle(rock, 0.28).fillRect(b.x, b.y, b.w, b.h);
    // Strata: wavy bands every 14 px, moving up with depth.
    const gap = 14;
    const off = this.scroll % gap;
    const first = Math.floor(this.scroll / gap);
    for (let k = 0; k * gap - off < b.h + gap; k++) {
      const y = b.y + k * gap - off;
      const n = first + k;
      if (y < b.y - 4 || y > b.y + b.h) continue;
      const w = 2 + 3 * hash01(n * 1.7);
      g.lineStyle(1, rock, 0.35 + 0.3 * hash01(n));
      let px = b.x;
      let py = y;
      for (let x = b.x + 20; x <= b.x + b.w; x += 20) {
        const ny = Math.min(b.y + b.h, Math.max(b.y, y + Math.sin(x / 37 + n) * w));
        g.lineBetween(px, Math.min(b.y + b.h, Math.max(b.y, py)), x, ny);
        px = x;
        py = ny;
      }
      // A few pebbles on the band.
      for (let p = 0; p < 3; p++) {
        const px2 = b.x + 10 + hash01(n * 3 + p) * (b.w - 20);
        const py2 = y + 4 + hash01(n * 5 + p) * 6;
        if (py2 > b.y + 2 && py2 < b.y + b.h - 2) g.fillStyle(rock, 0.55).fillCircle(px2, py2, 1 + hash01(n + p * 7) * 1.6);
      }
    }
    // The next layer shows at the floor of the bay as this one runs out.
    const next = geodeLayers(s)[s.drill.layer + 1];
    const near = Math.max(0, (layerProgress(s) - 0.8) / 0.2);
    if (next && near > 0) {
      const h = b.h * 0.45 * near;
      g.fillStyle(layerColor(next.color), 0.35).fillRect(b.x, b.y + b.h - h, b.w, h);
      g.lineStyle(1.5, layerColor(next.color), 0.7).lineBetween(b.x, b.y + b.h - h, b.x + b.w, b.y + b.h - h);
    }
    g.lineStyle(2, COLOR.rails).strokeRect(b.x, b.y, b.w, b.h);
  }

  private drawDrill(now: number): void {
    const s = this.sim();
    const g = this.gfx;
    const b = this.bay;
    const l = s.settings.drill.look;
    g.clear();
    this.drawBay(g, s);

    const reduce = this.hooks.reduceMotion();
    const shake = reduce ? 0 : this.heat;
    const cx = b.x + b.w / 2 + Math.sin(now / 17) * 1.2 * shake;
    const bw = this.bodyWidth(s);
    const top = b.y + 6 + Math.sin(now / 23) * 0.8 * shake;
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

    // The shaft: a dark hole under the bit, where the Drill is going.
    g.fillStyle(COLOR.background, 0.7).fillPoints([
      { x: cx - 26, y: bitY }, { x: cx + 26, y: bitY }, { x: cx + 18, y: b.y + b.h }, { x: cx - 18, y: b.y + b.h },
    ], true);
    // U2: a short chute from the foot of every lane down to its hatch on the body, behind everything.
    for (let k = 0; k < s.lanes.length; k++) {
      const lx = laneLeft(laneOffset(s, k));
      g.fillStyle(COLOR.belt).fillRect(lx - 2, slotTop(s.settings.slotCount), LAYOUT.beltW + 4, top - slotTop(s.settings.slotCount) + 2);
    }

    // Frame (D2): landing legs braced on the rock, one more pair per Breakthrough.
    this.drawFrame(g, s, cx, top, bw, bh, off);
    // Booster (D2) behind the body.
    if (s.drill.booster) this.drawBooster(g, s.drill.booster, cx, top, bw, bitY + dropOff(s.drill.booster), now, off, false, 1);
    // Thrusters behind the body.
    if (s.drill.thrusters) this.drawThrusters(g, s.drill.thrusters, cx, top, bw, dropOff(s.drill.thrusters), now, off, false, 1);
    // Bit (under the body, so the body covers its top).
    this.drawBit(g, s.drill.bit, cx, bitY + dropOff(s.drill.bit), off, false, 1);
    // Body: shadow, plate, highlight, shade, hazard band, rivets.
    const x0 = cx - bw / 2;
    g.fillStyle(COLOR.background, 0.5 * off).fillRoundedRect(x0 + 2, top + 3, bw, bh, 6);
    g.fillStyle(COLOR.rails, off).fillRoundedRect(x0, top, bw, bh, 6);
    g.fillStyle(COLOR.dim, 0.35 * off).fillRoundedRect(x0 + 3, top + 2, bw - 6, 4, 2);
    g.fillStyle(COLOR.background, 0.3 * off).fillRect(x0 + 3, top + bh - 8, bw - 6, 5);
    const band = { y: top + bh - 8, h: 5 };
    g.fillStyle(TIER_COLORS[2], 0.55 * off);
    for (let x = x0 + 8; x < x0 + bw - 12; x += 10) {
      g.fillPoints([{ x, y: band.y + band.h }, { x: x + 4, y: band.y }, { x: x + 8, y: band.y }, { x: x + 4, y: band.y + band.h }], true);
    }
    g.lineStyle(2, COLOR.dim, off).strokeRoundedRect(x0, top, bw, bh, 6);
    for (const rx of [x0 + 7, x0 + bw - 7]) {
      g.fillStyle(COLOR.dim, off).fillCircle(rx, top + 7, 2.2).fillCircle(rx, top + bh - 12, 2.2);
    }
    // Side plates: one per part built after the first, so the Drill bulks up as it grows.
    for (let k = 1; k < s.drill.built.length; k++) {
      const px = 14 + (k - 1) * 10;
      g.fillStyle(COLOR.belt, off).fillRect(x0 + px, top + 9, 6, bh - 19).fillRect(x0 + bw - px - 6, top + 9, 6, bh - 19);
    }
    // Core: a round window that glows in the colour of the last gem eaten, brighter while it eats.
    const glow = TIER_COLORS[this.lastTier] ?? COLOR.accent;
    g.fillStyle(COLOR.background, off).fillCircle(cx, top + bh / 2 - 1, 9);
    g.fillStyle(glow, (0.25 + 0.75 * this.heat) * off).fillCircle(cx, top + bh / 2 - 1, 6.5);
    g.fillStyle(COLOR.text, 0.6 * this.heat * off).fillCircle(cx - 2, top + bh / 2 - 3, 2);
    g.lineStyle(2, COLOR.dim, off).strokeCircle(cx, top + bh / 2 - 1, 9);
    // A hatch on top under every lane: open ones feed the Drill, closed ones sell (U2).
    this.drawHatches(g, s, top, off, dropOff(s.drill.intake ?? 'twin'));
    // Ghost of the part being built: an outline that fills in as its gems arrive.
    const id = s.drill.building;
    if (id) {
      const frac = s.drill.hopper[id] / Math.max(1, partSpec(s, id).cost);
      if (partSpec(s, id).slot === 'bit') this.drawBit(g, id, cx, bitY, 1, true, frac);
      else if (partSpec(s, id).slot === 'booster') this.drawBooster(g, id, cx, top, bw, bitY, now, 1, true, frac);
      else if (partSpec(s, id).slot === 'intake') this.drawIntakeGhost(g, s, top, frac);
      else this.drawThrusters(g, id, cx, top, bw, 0, now, 1, true, frac);
    }
    // Rock chips.
    for (const c of this.chunks) g.fillStyle(c.color, Math.min(1, c.life * 2)).fillRect(c.x, c.y, c.size, c.size);
  }

  /**
   * The hatches (U2): one on the body's top under each lane. An open hatch is a dark mouth (the Twin Intake's two get a
   * rim in its colour, dropping in when it is built); a closed hatch is a lid with a row of gold coin slots: it sells.
   */
  private drawHatches(g: Phaser.GameObjects.Graphics, s: SimState, top: number, alpha: number, dy: number): void {
    for (let k = 0; k < s.lanes.length; k++) {
      const x = laneCx(laneOffset(s, k)) - HATCH.w / 2;
      const y = top - 2;
      const intake = hatchIntake(s, k);
      if (intake === null) {
        g.fillStyle(COLOR.rails, alpha).fillRoundedRect(x, y - 1, HATCH.w, HATCH.h + 1, 2);
        g.fillStyle(TIER_COLORS[2], 0.75 * alpha);
        for (let sx = x + 4; sx < x + HATCH.w - 4; sx += 6) g.fillRect(sx, y + 1, 3, HATCH.h - 3);
        g.lineStyle(1, COLOR.dim, alpha).strokeRoundedRect(x, y - 1, HATCH.w, HATCH.h + 1, 2);
        continue;
      }
      g.fillStyle(COLOR.background, alpha).fillRoundedRect(x, y, HATCH.w, HATCH.h - 1, 2);
      if (intake === 1) {
        g.fillStyle(TIER_COLORS[5], alpha).fillRect(x - 3, y - 3 + dy, HATCH.w + 6, 3);
        g.lineStyle(1.5, TIER_COLORS[5], alpha).strokeRoundedRect(x - 2, y - 2 + dy, HATCH.w + 4, HATCH.h + 2, 2);
      }
    }
  }

  /** The Twin Intake being built: the two hatches it will open fill in as its Gears arrive. */
  private drawIntakeGhost(g: Phaser.GameObjects.Graphics, s: SimState, top: number, frac: number): void {
    for (const side of [-1, 1]) {
      if (!s.lanes.some((_, k) => laneOffset(s, k) === side)) continue;
      const x = laneCx(side) - HATCH.w / 2 - 2;
      g.fillStyle(COLOR.accent, 0.1 + 0.6 * frac).fillRect(x, top - 4, HATCH.w + 4, HATCH.h + 2);
      g.lineStyle(2, COLOR.accent, 0.9).strokeRect(x, top - 4, HATCH.w + 4, HATCH.h + 2);
    }
  }

  /** The Frame (D2): angled legs from the body to the bay floor, a pair per Frame level, and a light bar from level 2. */
  private drawFrame(g: Phaser.GameObjects.Graphics, s: SimState, cx: number, top: number, bw: number, bh: number, alpha: number): void {
    const lvl = frameLevel(s);
    if (lvl <= 0) return;
    const floor = this.bay.y + this.bay.h - 2;
    for (let k = 0; k < Math.min(lvl, 3); k++) {
      for (const side of [-1, 1]) {
        const x0 = cx + side * (bw / 2 - 18 - k * 16);
        const x1 = cx + side * (bw / 2 + 14 + k * 6);
        g.lineStyle(5, COLOR.belt, alpha).lineBetween(x0, top + bh - 4, x1, floor - 4);
        g.lineStyle(2, COLOR.dim, alpha).lineBetween(x0, top + bh - 4, x1, floor - 4);
        g.fillStyle(COLOR.rails, alpha).fillRect(x1 - 7, floor - 5, 14, 4);
        g.fillStyle(COLOR.dim, alpha).fillCircle(x0, top + bh - 4, 2.5);
      }
    }
    if (lvl >= 2) {
      g.fillStyle(COLOR.belt, alpha).fillRoundedRect(cx - bw / 2 + 10, top - 5, bw - 20, 5, 2);
      for (let x = cx - bw / 2 + 18; x < cx + bw / 2 - 14; x += 14) g.fillStyle(TIER_COLORS[2], 0.8 * alpha).fillCircle(x, top - 2.5, 1.5);
    }
  }

  /**
   * Boosters (D2). Scrap Scoop: a bucket arm low on the left that rakes in cheap gems. Pile Driver: two pistons beside
   * the bit that pound the rock while the Drill eats.
   */
  private drawBooster(
    g: Phaser.GameObjects.Graphics, id: PartId, cx: number, top: number, bw: number, bitY: number, now: number,
    alpha: number, ghost: boolean, frac: number,
  ): void {
    const fillC = ghost ? COLOR.accent : COLOR.rails;
    const fillA = ghost ? 0.1 + 0.6 * frac : alpha;
    const edge = ghost ? COLOR.accent : COLOR.dim;
    if (id === 'scoop') {
      const ax = cx - bw / 2 + 20;
      const bx = cx - bw / 2 - 30;
      const by = bitY + 22;
      g.lineStyle(5, ghost ? COLOR.accent : COLOR.belt, ghost ? 0.5 : alpha).lineBetween(ax, bitY - 4, bx + 14, by - 4);
      const bucket = [{ x: bx, y: by - 10 }, { x: bx + 30, y: by - 10 }, { x: bx + 24, y: by + 8 }, { x: bx + 4, y: by + 8 }];
      g.fillStyle(fillC, fillA).fillPoints(bucket, true);
      g.lineStyle(1.5, edge, ghost ? 0.9 : alpha).strokePoints(bucket, true);
      if (!ghost) {
        // Teeth on the lip, and a couple of iron chunks riding in the bucket.
        for (let k = 0; k < 4; k++) g.fillStyle(TIER_COLORS[0], alpha).fillTriangle(bx + 2 + k * 7, by + 8, bx + 8 + k * 7, by + 8, bx + 5 + k * 7, by + 12);
        g.fillStyle(TIER_COLORS[0], alpha).fillCircle(bx + 11, by - 9, 3).fillCircle(bx + 19, by - 10, 2.5);
      }
      return;
    }
    // Pile Driver: housings under the body, rods that pump down while hot.
    for (const side of [-1, 1]) {
      const x = cx + side * Math.min(bw / 2 - 22, 52);
      const pump = ghost || this.hooks.reduceMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(now / (60 - 30 * this.heat));
      const len = 8 + 14 * pump * (ghost ? 1 : 0.3 + 0.7 * this.heat);
      g.fillStyle(fillC, fillA).fillRoundedRect(x - 7, bitY - 2, 14, 14, 3);
      g.lineStyle(1.5, edge, ghost ? 0.9 : alpha).strokeRoundedRect(x - 7, bitY - 2, 14, 14, 3);
      g.fillStyle(ghost ? COLOR.accent : COLOR.dim, fillA).fillRect(x - 2.5, bitY + 12, 5, len);
      g.fillStyle(ghost ? COLOR.accent : TIER_COLORS[2], fillA).fillRoundedRect(x - 8, bitY + 12 + len, 16, 6, 2);
    }
  }

  /** A bit under the body. Spiral: a long thin cone with turning grooves. Crusher: a wide toothed drum that rolls. */
  private drawBit(g: Phaser.GameObjects.Graphics, id: PartId, cx: number, y0: number, alpha: number, ghost: boolean, frac: number): void {
    const fill = ghost ? 0.1 + 0.6 * frac : alpha;
    const edge = ghost ? COLOR.accent : COLOR.dim;
    const spin = this.spin;
    const bottom = this.bay.y + this.bay.h - 3;
    if (id === 'spiral') {
      const h = Math.min(44, bottom - y0);
      const hw = 16;
      const tip = { x: cx, y: y0 + h };
      if (ghost) {
        const pts = [{ x: cx - hw, y: y0 }, { x: cx + hw, y: y0 }, tip];
        g.fillStyle(COLOR.accent, fill).fillPoints(pts, true);
        g.lineStyle(2, edge, 0.9).strokePoints(pts, true);
        return;
      }
      // Lit left half, shaded right half.
      g.fillStyle(TIER_COLORS[0], alpha).fillPoints([{ x: cx - hw, y: y0 }, { x: cx, y: y0 }, tip], true);
      g.fillStyle(COLOR.dim, alpha).fillPoints([{ x: cx, y: y0 }, { x: cx + hw, y: y0 }, tip], true);
      // Helical grooves sliding down the cone as it turns.
      g.lineStyle(2, COLOR.rails, alpha);
      const n = 5;
      for (let k = 0; k < n; k++) {
        const t = ((k + (spin % 1)) / n) * 0.92;
        const yy = y0 + t * h;
        const half = hw * (1 - t);
        g.lineBetween(cx - half, yy, cx + half, yy + 4 * (1 - t));
      }
      g.lineStyle(1.5, COLOR.rails, alpha).strokePoints([{ x: cx - hw, y: y0 }, { x: cx + hw, y: y0 }, tip], true);
      return;
    }
    // Crusher drum with teeth.
    const w = 128;
    const dh = 20;
    if (ghost) {
      g.fillStyle(COLOR.accent, fill).fillRect(cx - w / 2, y0 + 2, w, dh);
      g.lineStyle(2, edge, 0.9).strokeRect(cx - w / 2, y0 + 2, w, dh);
      return;
    }
    g.fillStyle(TIER_COLORS[1], alpha).fillRoundedRect(cx - w / 2, y0 + 2, w, dh, 4);
    g.fillStyle(COLOR.text, 0.25 * alpha).fillRect(cx - w / 2 + 4, y0 + 4, w - 8, 3);
    g.fillStyle(COLOR.background, 0.3 * alpha).fillRect(cx - w / 2 + 4, y0 + dh - 3, w - 8, 3);
    // Ribs rolling across the drum.
    const step = 12;
    const shift = (spin * step) % step;
    g.lineStyle(2, FURNACE_DARK, 0.6 * alpha);
    for (let x = cx - w / 2 + shift; x < cx + w / 2; x += step) g.lineBetween(x, y0 + 3, x, y0 + dh + 1);
    for (let x = cx - w / 2 + shift; x + step <= cx + w / 2 + 0.01; x += step) {
      const pts = [{ x, y: y0 + dh + 2 }, { x: x + step, y: y0 + dh + 2 }, { x: x + step / 2, y: Math.min(bottom, y0 + dh + 14) }];
      g.fillStyle(TIER_COLORS[0], alpha).fillPoints(pts, true);
      g.lineStyle(1, COLOR.dim, alpha).strokePoints(pts, true);
    }
    // End caps.
    g.fillStyle(COLOR.rails, alpha).fillRoundedRect(cx - w / 2 - 6, y0, 8, dh + 4, 2).fillRoundedRect(cx + w / 2 - 2, y0, 8, dh + 4, 2);
    g.lineStyle(1.5, COLOR.dim, alpha).strokeRoundedRect(cx - w / 2, y0 + 2, w, dh, 4);
  }

  /** Ember Thrusters: an angled nozzle each side of the body with a layered flame jet that roars while the Drill eats. */
  private drawThrusters(
    g: Phaser.GameObjects.Graphics, _id: PartId, cx: number, top: number, bw: number, dy: number, now: number,
    alpha: number, ghost: boolean, frac: number,
  ): void {
    const y = top + 4 + dy;
    const nw = 18;
    const nh = 20;
    for (const side of [-1, 1]) {
      const nx = side < 0 ? cx - bw / 2 - nw + 2 : cx + bw / 2 - 2;
      if (ghost) {
        g.fillStyle(COLOR.accent, 0.1 + 0.6 * frac).fillRect(nx, y, nw, nh);
        g.lineStyle(2, COLOR.accent, 0.9).strokeRect(nx, y, nw, nh);
        continue;
      }
      // Bracket, nozzle with a bright rim.
      g.fillStyle(COLOR.belt, alpha).fillRect(side < 0 ? nx + nw - 4 : nx, y + 4, 4, nh - 8);
      g.fillStyle(COLOR.rails, alpha).fillRoundedRect(nx, y, nw, nh, 4);
      g.fillStyle(COLOR.dim, 0.4 * alpha).fillRect(nx + 2, y + 2, nw - 4, 3);
      g.lineStyle(1.5, COLOR.dim, alpha).strokeRoundedRect(nx, y, nw, nh, 4);
      const mouthX = side < 0 ? nx : nx + nw;
      g.fillStyle(FLAME, alpha).fillRect(side < 0 ? mouthX - 2 : mouthX, y + 4, 2, nh - 8);
      // Flame: outward and down, three layers, longer while hot.
      const flick = this.hooks.reduceMotion() ? 0 : Math.sin(now / 45 + side) * 4 + Math.sin(now / 23) * 2;
      const len = 22 + 18 * this.heat + flick;
      const my = y + nh / 2;
      const jet = (scale: number, color: number, a: number) => {
        const L = len * scale;
        const half = (nh / 2 - 3) * scale;
        g.fillStyle(color, a * alpha).fillPoints([
          { x: mouthX, y: my - half }, { x: mouthX + side * L * 0.6, y: my - half * 0.6 + L * 0.25 },
          { x: mouthX + side * L, y: my + L * 0.55 }, { x: mouthX + side * L * 0.45, y: my + half + L * 0.2 }, { x: mouthX, y: my + half },
        ], true);
      };
      jet(1, FLAME, 0.85);
      jet(0.65, FLAME_CORE, 0.95);
      jet(0.3, COLOR.text, 0.8);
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
        `${fmt(metresPerSecond(s) * s.gameSpeed)} m/s · ${burnRate(s)} gems/s · eats ${edibleFrom(s) > 0 ? `${TIER_NAMES[edibleFrom(s)]}+` : 'any tier'}`,
        `starved ${pct(drillStarved(s))} · maxed ${pct(drillMaxed(s))}`,
      ]);
    }
    this.floorNote.setText(!geodeFloor(s) ? '' : canBreakthrough(s)
      ? 'Geode floor reached! Break through when you are ready (below).'
      : 'Deepest geode reached. More geodes come in a later milestone.');
    const id = s.drill.building;
    if (id) {
      const p = partSpec(s, id);
      this.buildLine.setText([p.name, `${s.drill.hopper[id]} / ${p.cost} ${TIER_NAMES[p.costTier]}`]).setColor(TIER_CSS[p.costTier])
        .setX(this.bay.x + this.bay.w - 6);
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
      this.selected = s.drill.building ?? PART_SLOTS.flatMap((slot) => partsFor(s, slot))
        .find((id) => partUnlocked(s, id) && !partBuilt(s, id)) ?? null;
    }
    for (const r of this.rows) {
      let name: string;
      let status: string;
      let on = false;
      let dim = false;
      if (isNone(r.id)) {
        name = 'None';
        const slot = noneSlot(r.id);
        on = slotOpen(s, slot) && s.drill[slot] === null;
        dim = !slotOpen(s, slot);
        status = dim ? 'needs a bigger Frame' : on ? 'equipped' : 'click to take off';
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
