// F1 test panel (dev builds only): game speed, sliders for every settings key, export, spawn, snapshots, stress fill.
import Phaser from 'phaser';
import type { MainScene } from './MainScene';
import {
  TIER_NAMES, addDebugCoins, beltSpeed, coinsPerSecond, minerRate, minersBlocked, smeltSeconds,
  spawnItem,
} from '../sim/sim';
import {
  defaultValue, exportSettings, getSetting, setSetting, settingPaths, sliderPosition, sliderSpec, sliderValue,
} from '../sim/tuning';
import { snapshot, loadSnapshot } from '../sim/snapshot';
import { formatNumber } from '../sim/format';
import { offlineCapSeconds, offlineCoinRate } from '../sim/offline';
import { burnRate, drillMaxed, drillStarved, gemsEatenPerSecond, metresPerSecond, offlineMetresRate } from '../sim/drill';
import { LAYOUT } from './layout';
import { COLOR, CSS, FONT_NUM, TIER_CSS } from './palette';

const FONT = { fontFamily: FONT_NUM, color: CSS.text };
const DIM = CSS.dim;
const BTN = COLOR.belt;
const BTN_ON = COLOR.accent;
const BTN_ON_ALPHA = 0.45;
const W = LAYOUT.testPanel.w;
const X0 = 12;
const ROW_H = 30;
const LIST_TOP = 418;
const TRACK_W = W - 2 * X0;

interface SliderRow {
  label: Phaser.GameObjects.Text;
  value: Phaser.GameObjects.Text;
  track: Phaser.GameObjects.Rectangle;
  fill: Phaser.GameObjects.Rectangle;
  knob: Phaser.GameObjects.Rectangle;
}

/** fmt for small rates: 3 decimals below 10, the game format above. */
const rate = (x: number) => (x < 10 ? x.toFixed(3) : formatNumber(x));

export class TestPanel {
  readonly root: Phaser.GameObjects.Container;
  private paths: string[];
  private rows: SliderRow[] = [];
  private visibleRows: number;
  private scroll = 0;
  /** Visible row being dragged. */
  private active: number | null = null;
  private lastChange: { path: string; value: number; tick: number } | null = null;
  private speedButtons: { speed: number; bg: Phaser.GameObjects.Rectangle }[] = [];
  private pauseBg!: Phaser.GameObjects.Rectangle;
  private stressBtn!: { bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text };
  private spawnTier = 0;
  private spawnSlot = 22;
  private spawnTierText!: Phaser.GameObjects.Text;
  private spawnSlotText!: Phaser.GameObjects.Text;
  private status!: Phaser.GameObjects.Text;
  private readout!: Phaser.GameObjects.Text;
  private scrollText!: Phaser.GameObjects.Text;
  private fpsSamples: number[] = [];
  private resetBtn!: { bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text };
  private resetArmed = false;
  private drillBtn!: { bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text };

  constructor(private scene: MainScene) {
    const sc = scene;
    this.paths = settingPaths(sc.sim.settings);
    this.root = sc.add.container(0, LAYOUT.topBarH).setDepth(10).setVisible(false);
    this.root.add(sc.add.rectangle(0, 0, W, LAYOUT.height - LAYOUT.topBarH, COLOR.background, 0.96).setOrigin(0)
      .setInteractive()); // swallow clicks so they don't reach the game underneath
    this.text(X0, 8, 'TEST PANEL (F1)', 13, DIM);

    // Game speed + pause
    sc.sim.settings.debug.gameSpeeds.forEach((speed, i) => {
      const { bg } = this.button(X0 + i * 63, 28, 59, 26, `${speed}x`, () => {
        this.scene.sim.gameSpeed = speed;
        this.scene.paused = false;
      });
      this.speedButtons.push({ speed, bg });
    });
    this.pauseBg = this.button(X0 + 3 * 63, 28, 59, 26, 'Pause', () => (this.scene.paused = !this.scene.paused)).bg;

    // Coins + stress fill
    this.button(X0, 60, 125, 26, `+${formatNumber(sc.sim.settings.debug.addCoins)} coins`, () => addDebugCoins(this.scene.sim));
    this.stressBtn = this.button(X0 + 131, 60, 125, 26, '', () => (this.scene.stressFill = !this.scene.stressFill));

    // Spawn tier X at slot Y
    this.text(X0, 98, 'Spawn', 12);
    this.button(56, 92, 20, 26, '<', () => this.stepTier(-1));
    this.spawnTierText = this.text(106, 105, '', 12).setOrigin(0.5);
    this.button(136, 92, 20, 26, '>', () => this.stepTier(1));
    this.button(162, 92, 20, 26, '<', () => this.stepSlot(-1));
    this.spawnSlotText = this.text(197, 105, '', 12).setOrigin(0.5);
    this.button(212, 92, 20, 26, '>', () => this.stepSlot(1));
    this.button(236, 92, 32, 26, 'Go', () => {
      const s = this.scene.sim;
      if (spawnItem(s, this.spawnTier, this.spawnSlot)) this.say(`Spawned ${TIER_NAMES[this.spawnTier]} at slot ${this.spawnSlot}`);
    });

    // Snapshots
    const slots = sc.sim.settings.debug.snapshotSlots;
    const bw = (TRACK_W - (slots - 1) * 4) / slots;
    for (let n = 1; n <= slots; n++) {
      const x = X0 + (n - 1) * (bw + 4);
      this.button(x, 124, bw, 26, `Save ${n}`, () => void this.saveSnapshot(n));
      this.button(x, 154, bw, 26, `Load ${n}`, () => void this.loadSnapshot(n));
    }

    // Export + defaults + the Drill switch (D1: with the Drill off everything sells, for the coins/s baseline)
    this.button(X0, 186, 104, 26, 'Export', () => void this.exportSettings());
    this.drillBtn = this.button(X0 + 108, 186, 72, 26, '', () => {
      const st = this.scene.sim.settings;
      st.drill.enabled = !st.drill.enabled;
      this.say(`Drill ${st.drill.enabled ? 'on' : 'off: everything sells'}`);
    });
    this.button(X0 + 184, 186, TRACK_W - 184, 26, 'Defaults', () => {
      const s = this.scene.sim;
      for (const p of this.paths) this.apply(p, defaultValue(p));
      this.lastChange = { path: 'all keys', value: NaN, tick: s.ticks };
      this.say('Settings reset to settings.json');
    });
    // Time skip (as if the game was closed that long) + reset (click twice)
    const skips = sc.sim.settings.debug.timeSkipHours;
    const sw = 52;
    skips.forEach((h, i) => {
      const label = h % 24 === 0 ? `+${h / 24}d` : `+${h}h`;
      this.button(X0 + i * (sw + 4), 218, sw, 26, label, () => {
        this.scene.timeSkip(h);
        this.say(`Time skip ${label}: see the return heap by the Drill`);
      });
    });
    const rx = X0 + skips.length * (sw + 4);
    this.resetBtn = this.button(rx, 218, X0 + TRACK_W - rx, 26, 'Reset', () => {
      if (!this.resetArmed) {
        this.resetArmed = true;
        this.resetBtn.text.setText('Sure? Reset');
        return;
      }
      this.resetArmed = false;
      this.resetBtn.text.setText('Reset');
      this.scene.resetGame();
      this.lastChange = null;
      this.say('Reset: new game saved');
    });
    this.status = this.text(X0, 252, '', 11, TIER_CSS[3]);

    // Readout
    this.readout = this.text(X0, 270, '', 11);

    // Settings sliders: a fixed set of rows, scrolled by mapping them to keys.
    this.text(X0, LIST_TOP - 34, 'SETTINGS', 12, DIM);
    this.scrollText = this.text(W - X0, LIST_TOP - 33, '', 11, DIM).setOrigin(1, 0);
    this.text(X0, LIST_TOP - 18, 'wheel = scroll, right-click = default', 10, DIM);
    this.visibleRows = Math.floor((LAYOUT.height - LAYOUT.topBarH - LIST_TOP - 4) / ROW_H);
    for (let r = 0; r < this.visibleRows; r++) {
      const y = LIST_TOP + r * ROW_H;
      const label = this.text(X0, y, '', 11);
      const value = this.text(W - X0, y, '', 11, TIER_CSS[2]).setOrigin(1, 0);
      const track = sc.add.rectangle(X0, y + 19, TRACK_W, 4, BTN).setOrigin(0, 0.5);
      const fill = sc.add.rectangle(X0, y + 19, 0, 4, COLOR.accent).setOrigin(0, 0.5);
      const knob = sc.add.rectangle(X0, y + 19, 8, 14, COLOR.text);
      const zone = sc.add.rectangle(X0 - 4, y + 10, TRACK_W + 8, 18, 0, 0).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          const path = this.paths[this.scroll + r];
          if (!path || sliderSpec(this.scene.sim.settings, path).locked) return;
          if (p.rightButtonDown()) {
            this.apply(path, defaultValue(path));
            return;
          }
          this.active = r;
          this.dragTo(p.x);
        });
      this.root.add([track, fill, knob, zone]);
      this.rows.push({ label, value, track, fill, knob });
    }
    sc.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (this.active !== null && p.isDown) this.dragTo(p.x);
    });
    sc.input.on('pointerup', () => (this.active = null));
    sc.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      if (!this.root.visible || p.x > W || p.y < LAYOUT.topBarH + LIST_TOP - 24) return;
      const maxScroll = Math.max(0, this.paths.length - this.visibleRows);
      this.scroll = Math.min(maxScroll, Math.max(0, this.scroll + Math.sign(dy) * 2));
    });

    sc.input.keyboard!.addCapture('F1');
    sc.input.keyboard!.on('keydown-F1', () => this.root.setVisible(!this.root.visible));
  }

  private text(x: number, y: number, s: string, size: number, color = FONT.color): Phaser.GameObjects.Text {
    const t = this.scene.add.text(x, y, s, { ...FONT, fontSize: `${size}px`, color });
    this.root.add(t);
    return t;
  }

  private button(x: number, y: number, w: number, h: number, label: string, onClick: () => void) {
    const bg = this.scene.add.rectangle(x, y, w, h, BTN).setOrigin(0)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => { if (p.leftButtonDown()) onClick(); });
    const text = this.scene.add.text(x + w / 2, y + h / 2, label, { ...FONT, fontSize: '12px' }).setOrigin(0.5);
    this.root.add([bg, text]);
    return { bg, text };
  }

  private say(msg: string, error = false): void {
    this.status.setText(msg).setColor(error ? CSS.warning : TIER_CSS[3]);
  }

  private stepTier(d: number): void {
    const n = TIER_NAMES.length;
    this.spawnTier = (this.spawnTier + d + n) % n;
  }

  private stepSlot(d: number): void {
    const n = this.scene.sim.settings.slotCount;
    this.spawnSlot = (this.spawnSlot + d + n) % n;
  }

  private dragTo(x: number): void {
    const path = this.paths[this.scroll + (this.active ?? 0)];
    if (!path) return;
    const spec = sliderSpec(this.scene.sim.settings, path);
    this.apply(path, sliderValue(spec, (x - X0) / TRACK_W));
  }

  /** Writes a settings value in place; the sim picks it up on its next tick. */
  private apply(path: string, value: number): void {
    const s = this.scene.sim;
    if (getSetting(s.settings, path) === value) return;
    setSetting(s.settings, path, value);
    this.lastChange = { path, value, tick: s.ticks };
    this.scene.onSettingChanged(path);
  }

  private async exportSettings(): Promise<void> {
    try {
      const res = await fetch('/__dev/export', { method: 'POST', body: exportSettings(this.scene.sim.settings) });
      if (!res.ok) throw new Error(await res.text());
      this.say(`Exported ${await res.text()}`);
    } catch (e) {
      this.say(`Export failed: ${(e as Error).message}`, true);
    }
  }

  private async saveSnapshot(n: number): Promise<void> {
    try {
      const res = await fetch(`/__dev/snapshot/${n}`, { method: 'POST', body: snapshot(this.scene.sim) });
      if (!res.ok) throw new Error(await res.text());
      this.say(`Saved ${await res.text()}`);
    } catch (e) {
      this.say(`Save failed: ${(e as Error).message}`, true);
    }
  }

  /** Loads a snapshot and pauses, so saving it again straight away gives the same JSON. */
  private async loadSnapshot(n: number): Promise<void> {
    try {
      const res = await fetch(`/__dev/snapshot/${n}`);
      if (res.status === 404) return this.say(`Snapshot ${n} is empty`, true);
      if (!res.ok) throw new Error(await res.text());
      this.scene.replaceSim(loadSnapshot(await res.text()));
      this.scene.paused = true;
      this.lastChange = null;
      this.say(`Loaded snapshot ${n} (paused)`);
    } catch (e) {
      this.say(`Load failed: ${(e as Error).message}`, true);
    }
  }

  update(): void {
    const sc = this.scene;
    const s = sc.sim;
    const fps = sc.game.loop.actualFps;
    this.fpsSamples.push(fps);
    const keep = Math.round(s.settings.debug.fpsAverageSeconds * 60);
    while (this.fpsSamples.length > keep) this.fpsSamples.shift();
    if (!this.root.visible) return;

    for (const b of this.speedButtons) { const on = !sc.paused && b.speed === s.gameSpeed; b.bg.setFillStyle(on ? BTN_ON : BTN, on ? BTN_ON_ALPHA : 1); }
    this.pauseBg.setFillStyle(sc.paused ? BTN_ON : BTN, sc.paused ? BTN_ON_ALPHA : 1);
    this.stressBtn.text.setText(`Stress fill ${sc.stressFill ? 'ON' : 'off'}`);
    const drill = s.settings.drill.enabled;
    this.drillBtn.text.setText(`Drill ${drill ? 'ON' : 'off'}`);
    this.drillBtn.bg.setFillStyle(drill ? BTN_ON : BTN, drill ? BTN_ON_ALPHA : 1);
    this.stressBtn.bg.setFillStyle(sc.stressFill ? BTN_ON : BTN, sc.stressFill ? BTN_ON_ALPHA : 1);
    this.spawnTierText.setText(TIER_NAMES[this.spawnTier] ?? `T${this.spawnTier}`);
    this.spawnSlotText.setText(String(this.spawnSlot));

    const items = s.lanes.reduce((n, l) => n + l.slots.filter((x) => x !== null).length, 0);
    const lines = [
      `FPS ${fps.toFixed(0)} (avg ${this.averageFps().toFixed(1)})  Items ${items}`,
      `Tick ${s.ticks}  game time ${(s.time / 60).toFixed(1)} min${sc.paused ? "  PAUSED" : ""}`,
      `Belt ${beltSpeed(s).toFixed(2)}/s  Miner ${minerRate(s).toFixed(2)}/s  Smelt ${smeltSeconds(s).toFixed(2)}s`,
      `Coins/s ${rate(coinsPerSecond(s) * s.gameSpeed)}  Blocked ${Math.round(minersBlocked(s) * 100)}%`,
      `Drill ${s.drill.depth.toFixed(1)} m  ${rate(metresPerSecond(s) * s.gameSpeed)} m/s  eats ${rate(gemsEatenPerSecond(s) * s.gameSpeed)}/${burnRate(s)}`,
      `  starved ${Math.round(drillStarved(s) * 100)}%  maxed ${Math.round(drillMaxed(s) * 100)}%`,
      `Offline 60s avg ${rate(offlineCoinRate(s))}/s ${rate(offlineMetresRate(s))} m/s cap ${offlineCapSeconds(s) / 3600}h`,
    ];
    const c = this.lastChange;
    if (c) {
      const live = s.ticks > c.tick;
      const shown = Number.isNaN(c.value) ? 'defaults' : `${c.path} = ${c.value}`;
      lines.push(`Changed ${shown}`);
      lines.push(`  at tick ${c.tick}, ${live ? `live from tick ${c.tick + 1}` : 'live next tick'}`);
    }
    this.readout.setText(lines);

    const maxScroll = Math.max(0, this.paths.length - this.visibleRows);
    this.scroll = Math.min(this.scroll, maxScroll);
    this.scrollText.setText(`${this.scroll + 1}-${Math.min(this.paths.length, this.scroll + this.visibleRows)} of ${this.paths.length}`);
    this.rows.forEach((row, r) => {
      const path = this.paths[this.scroll + r];
      const on = path !== undefined;
      for (const o of [row.label, row.value, row.track, row.fill, row.knob]) o.setVisible(on);
      if (!on) return;
      const spec = sliderSpec(s.settings, path);
      const v = getSetting(s.settings, path);
      const t = sliderPosition(spec, v);
      const changed = v !== defaultValue(path);
      row.label.setText(path).setColor(spec.locked ? DIM : changed ? TIER_CSS[4] : FONT.color);
      row.value.setText(spec.locked ? `${v} (fixed)` : String(v));
      row.fill.width = TRACK_W * t;
      row.knob.x = X0 + TRACK_W * t;
      row.knob.setVisible(!spec.locked);
    });
  }

  averageFps(): number {
    return this.fpsSamples.reduce((a, b) => a + b, 0) / Math.max(1, this.fpsSamples.length);
  }
}
