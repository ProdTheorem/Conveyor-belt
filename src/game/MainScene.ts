import Phaser from 'phaser';
import { defaultSettings } from '../sim/settings';
import {
  SimState, createState, advance, buyMiner, canBuyMiner, minerCost, coinsPerSecond, addDebugCoins,
  buyPad, canBuyPad, padCost, placePad, removePad, canPlacePad,
} from '../sim/sim';
import { formatNumber } from '../sim/format';
import { LAYOUT, slotTop, TIER_COLORS } from './layout';

const PAD_COLOR = 0xb48cff;
const FONT = { fontFamily: 'Menlo, monospace', color: '#e8ecf1' };

export class MainScene extends Phaser.Scene {
  sim!: SimState;
  private gfx!: Phaser.GameObjects.Graphics;
  private itemGfx!: Phaser.GameObjects.Graphics;
  private padBuyBg!: Phaser.GameObjects.Rectangle;
  private padBuyText!: Phaser.GameObjects.Text;
  private trayText!: Phaser.GameObjects.Text;
  /** One rectangle per owned pad, same index as sim.pads. */
  private padObjs: Phaser.GameObjects.Rectangle[] = [];
  private dragging: { index: number; origin: number | null } | null = null;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  /** Real-time ms when each slot last received a merge (squash-and-pop). */
  private popStart: number[] = [];
  private popChain = 0;
  private lastPopMs = -Infinity;
  private coinsText!: Phaser.GameObjects.Text;
  private rateText!: Phaser.GameObjects.Text;
  private buyBg!: Phaser.GameObjects.Rectangle;
  private buyText!: Phaser.GameObjects.Text;
  private panel?: Phaser.GameObjects.Container;
  private fpsText?: Phaser.GameObjects.Text;
  private speedButtons: { speed: number; bg: Phaser.GameObjects.Rectangle }[] = [];
  private fpsSamples: number[] = [];
  /** Dev FPS test only: refill empty slots each frame so all 24 are drawn. */
  private stressFill = false;

  constructor() {
    super('main');
  }

  create(): void {
    this.sim = createState(defaultSettings());
    this.gfx = this.add.graphics();
    this.itemGfx = this.add.graphics().setDepth(3);
    this.popStart = new Array(this.sim.slots.length).fill(-Infinity);
    this.input.mouse!.disableContextMenu();
    this.input.dragDistanceThreshold = 3;

    // Sparks
    const sg = this.make.graphics({}, false);
    sg.fillStyle(0xffffff).fillRect(0, 0, 4, 4);
    sg.generateTexture('spark', 4, 4);
    sg.destroy();
    const j = this.sim.settings.juice;
    this.sparks = this.add.particles(0, 0, 'spark', {
      speed: { min: j.sparkSpeed * 0.4, max: j.sparkSpeed },
      angle: { min: 0, max: 360 },
      lifespan: j.sparkLifeMs,
      scale: { start: 1, end: 0 },
      emitting: false,
    }).setDepth(4);

    // Pad tray
    const t = LAYOUT.tray;
    this.add.text(t.x + t.w / 2, 72, 'PADS', { ...FONT, fontSize: '13px', color: '#9aa3ad' }).setOrigin(0.5, 0);
    this.trayText = this.add.text(t.x + t.w / 2, 90, '', { ...FONT, fontSize: '11px', color: '#9aa3ad' }).setOrigin(0.5, 0);

    // Top bar
    this.add.rectangle(0, 0, LAYOUT.width, LAYOUT.topBarH, 0x161a22).setOrigin(0);
    this.coinsText = this.add.text(LAYOUT.width / 2, 10, '', { ...FONT, fontSize: '22px' }).setOrigin(0.5, 0);
    this.rateText = this.add.text(LAYOUT.width / 2, 36, '', { ...FONT, fontSize: '13px', color: '#9aa3ad' }).setOrigin(0.5, 0);

    // Vault label
    const v = LAYOUT.vault;
    this.add.text(v.x + v.w / 2, v.y + v.h / 2, 'VAULT', { ...FONT, fontSize: '14px', color: '#0d0f14' }).setOrigin(0.5).setDepth(1);

    // Shop: Buy miner
    const sx = LAYOUT.shop.x + 20;
    this.add.text(sx, 72, 'SHOP', { ...FONT, fontSize: '16px', color: '#9aa3ad' });
    this.buyBg = this.add.rectangle(sx, 100, LAYOUT.shop.w - 40, 48, 0x2a3140).setOrigin(0)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => buyMiner(this.sim));
    this.buyText = this.add.text(sx + 12, 108, '', { ...FONT, fontSize: '14px' });
    this.padBuyBg = this.add.rectangle(sx, 160, LAYOUT.shop.w - 40, 48, 0x2a3140).setOrigin(0)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => { if (p.leftButtonDown()) buyPad(this.sim); });
    this.padBuyText = this.add.text(sx + 12, 168, '', { ...FONT, fontSize: '14px' });
    this.add.text(sx, 220, 'Drag pads from the tray onto the belt.\nRight-click a pad to put it back.', {
      ...FONT, fontSize: '12px', color: '#9aa3ad',
    });

    if (import.meta.env.DEV) {
      this.createTestPanel();
      if (new URLSearchParams(location.search).has('fpstest')) this.runFpsTest();
    }
    (window as unknown as { __scene: MainScene }).__scene = this;
  }

  private createTestPanel(): void {
    const p = this.add.container(0, LAYOUT.topBarH).setDepth(10).setVisible(false);
    p.add(this.add.rectangle(0, 0, LAYOUT.testPanel.w, LAYOUT.height - LAYOUT.topBarH, 0x10131a, 0.95).setOrigin(0));
    p.add(this.add.text(16, 12, 'TEST PANEL (F1)', { ...FONT, fontSize: '14px', color: '#9aa3ad' }));
    p.add(this.add.text(16, 44, 'Game speed', { ...FONT, fontSize: '13px' }));
    this.sim.settings.debug.gameSpeeds.forEach((speed, i) => {
      const bg = this.add.rectangle(16 + i * 82, 66, 74, 32, 0x2a3140).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => { this.sim.gameSpeed = speed; });
      p.add(bg);
      p.add(this.add.text(16 + i * 82 + 37, 82, `${speed}x`, { ...FONT, fontSize: '14px' }).setOrigin(0.5));
      this.speedButtons.push({ speed, bg });
    });
    const add = this.sim.settings.debug.addCoins;
    p.add(this.add.rectangle(16, 116, 238, 32, 0x2a3140).setOrigin(0)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => addDebugCoins(this.sim)));
    p.add(this.add.text(16 + 119, 132, `+${formatNumber(add)} coins`, { ...FONT, fontSize: '14px' }).setOrigin(0.5));
    this.fpsText = this.add.text(16, 168, '', { ...FONT, fontSize: '13px' });
    p.add(this.fpsText);
    this.panel = p;

    this.input.keyboard!.addCapture('F1');
    this.input.keyboard!.on('keydown-F1', () => p.setVisible(!p.visible));
  }

  private makePadObj(index: number): Phaser.GameObjects.Rectangle {
    const r = this.add.rectangle(0, 0, LAYOUT.pad.w, LAYOUT.pad.h, PAD_COLOR, 0.18)
      .setStrokeStyle(2, PAD_COLOR).setDepth(2)
      .setInteractive({ useHandCursor: true, draggable: true });
    r.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.rightButtonDown() && this.sim.pads[index].slot !== null) removePad(this.sim, index);
    });
    r.on('dragstart', (p: Phaser.Input.Pointer) => {
      if (p.rightButtonDown()) return;
      const origin = this.sim.pads[index].slot;
      removePad(this.sim, index); // dragging a pad away releases its item
      this.dragging = { index, origin };
      r.setDepth(5);
    });
    r.on('drag', (_p: Phaser.Input.Pointer, x: number, y: number) => {
      if (this.dragging?.index === index) r.setPosition(x, y);
    });
    r.on('dragend', (p: Phaser.Input.Pointer) => {
      if (this.dragging?.index !== index) return;
      const { origin } = this.dragging;
      this.dragging = null;
      r.setDepth(2);
      const slot = this.slotUnder(p.x, p.y);
      const t = LAYOUT.tray;
      if (slot !== null && canPlacePad(this.sim, index, slot)) placePad(this.sim, index, slot);
      else if (p.x >= t.x && p.x <= t.x + t.w) return; // dropped in the tray: stays there
      else if (origin !== null) placePad(this.sim, index, origin); // invalid drop: snap back
    });
    return r;
  }

  /** The belt slot under a point (with some slack either side of the belt), or null. */
  private slotUnder(x: number, y: number): number | null {
    const slack = 24;
    if (x < LAYOUT.beltX - slack || x > LAYOUT.beltX + LAYOUT.beltW + slack) return null;
    const i = Math.floor((y - LAYOUT.slotY0) / LAYOUT.slotH);
    return i >= 0 && i < this.sim.slots.length ? i : null;
  }

  private syncPads(): void {
    const s = this.sim;
    while (this.padObjs.length < s.pads.length) this.padObjs.push(this.makePadObj(this.padObjs.length));
    const t = LAYOUT.tray;
    let k = 0;
    s.pads.forEach((pad, i) => {
      const r = this.padObjs[i];
      if (this.dragging?.index === i) return;
      if (pad.slot !== null) r.setPosition(LAYOUT.beltX + LAYOUT.beltW / 2, slotTop(pad.slot) + LAYOUT.slotH / 2);
      else r.setPosition(t.x + t.w / 2, 120 + k++ * (LAYOUT.pad.h + 8));
    });
    this.trayText.setText(`${k} in tray`);
  }

  /** Sound, pitch chain, sparks and squash for the merges since last frame. */
  private playPops(): void {
    const s = this.sim;
    const j = s.settings.juice;
    const now = this.time.now;
    for (let e = 0; e < s.popEvents.length; e++) {
      const ev = s.popEvents[e];
      const realNow = performance.now();
      this.popChain = realNow - this.lastPopMs > j.pitchResetMs ? 0 : this.popChain + 1;
      this.lastPopMs = realNow;
      const semis = Math.min(this.popChain * j.semitonesPerMerge, j.maxSemitones);
      this.popStart[ev.slot] = now;
      this.sparks.particleTint = TIER_COLORS[ev.tier];
      this.sparks.explode(j.sparks[Math.min(ev.tier - 1, j.sparks.length - 1)], LAYOUT.beltX + LAYOUT.beltW / 2,
        slotTop(ev.slot) + LAYOUT.slotH / 2);
      const hz = j.popBaseHz * Math.pow(2, semis / 12);
      // At high game speed many merges land in one frame: only the last few make a sound.
      const audible = s.popEvents.length - e <= j.maxSoundsPerFrame;
      console.log(`pop: chain ${this.popChain}, +${semis} semitones, ${hz.toFixed(1)} Hz${audible ? '' : ' (muted, same frame)'}`);
      if (audible) this.popSound(hz);
    }
    s.popEvents.length = 0;
  }

  private popSound(hz: number): void {
    const ctx = (this.sound as Phaser.Sound.WebAudioSoundManager).context;
    if (!ctx || ctx.state !== 'running') return;
    const j = this.sim.settings.juice;
    const t0 = ctx.currentTime;
    const dur = j.popSoundMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * 1.5, t0);
    osc.frequency.exponentialRampToValueAtTime(hz, t0 + dur * 0.4);
    gain.gain.setValueAtTime(j.popVolume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  }

  update(_time: number, deltaMs: number): void {
    const s = this.sim;
    advance(s, deltaMs / 1000);
    if (this.stressFill) for (let i = 0; i < s.slots.length; i++) if (s.slots[i] === null) s.slots[i] = 0;
    this.playPops();
    this.syncPads();
    this.draw();

    this.coinsText.setText(`${formatNumber(s.coins)} coins`);
    this.rateText.setText(`${formatNumber(coinsPerSecond(s) * s.gameSpeed)} coins/s`);

    const maxed = s.miners.length >= s.settings.minerCountMax;
    this.buyText.setText(maxed
      ? `Buy miner   ${s.miners.length}/${s.settings.minerCountMax}\nMAX`
      : `Buy miner   ${s.miners.length}/${s.settings.minerCountMax}\nCost ${formatNumber(minerCost(s))}`);
    const ok = canBuyMiner(s);
    this.buyBg.setFillStyle(ok ? 0x2f6b4a : 0x2a3140);
    this.buyBg.setAlpha(ok ? 1 : 0.6);

    const padsMaxed = s.pads.length >= s.settings.padsMax;
    this.padBuyText.setText(`Buy pad   ${s.pads.length}/${s.settings.padsMax}\n${padsMaxed ? 'MAX' : `Cost ${formatNumber(padCost(s))}`}`);
    const padOk = canBuyPad(s);
    this.padBuyBg.setFillStyle(padOk ? 0x2f6b4a : 0x2a3140);
    this.padBuyBg.setAlpha(padOk ? 1 : 0.6);

    if (this.panel) {
      this.fpsSamples.push(this.game.loop.actualFps);
      const keep = Math.round(s.settings.debug.fpsAverageSeconds * 60);
      if (this.fpsSamples.length > keep) this.fpsSamples.shift();
      const avg = this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length;
      const items = s.slots.filter((x) => x !== null).length;
      this.fpsText!.setText(
        `FPS ${this.game.loop.actualFps.toFixed(0)}  (avg ${avg.toFixed(1)})\nItems on belt ${items}\nTicks ${s.ticks}`,
      );
      for (const b of this.speedButtons) b.bg.setFillStyle(b.speed === s.gameSpeed ? 0x2f6b4a : 0x2a3140);
    }
  }

  /** Dev only: fill the belt with 6 miners, then log the 10 s FPS average and item count. */
  private runFpsTest(): void {
    const s = this.sim;
    s.coins = Number.MAX_SAFE_INTEGER;
    while (buyMiner(s));
    s.coins = 0;
    this.stressFill = true;
    const warmMs = 20000;
    const measureMs = s.settings.debug.fpsAverageSeconds * 1000;
    this.time.delayedCall(warmMs, () => {
      let frames = 0;
      let minItems = Infinity;
      const t0 = performance.now();
      const onFrame = () => {
        frames++;
        minItems = Math.min(minItems, s.slots.filter((x) => x !== null).length);
      };
      this.events.on('postupdate', onFrame);
      this.time.delayedCall(measureMs, () => {
        this.events.off('postupdate', onFrame);
        const secs = (performance.now() - t0) / 1000;
        console.log(`FPSTEST avgFps=${(frames / secs).toFixed(1)} seconds=${secs.toFixed(1)} minItems=${minItems}`);
      });
    });
  }

  /** Average of actualFps over the last fpsAverageSeconds (dev/testing). */
  averageFps(): number {
    return this.fpsSamples.reduce((a, b) => a + b, 0) / Math.max(1, this.fpsSamples.length);
  }

  private draw(): void {
    const g = this.gfx;
    const s = this.sim;
    const n = s.slots.length;
    g.clear();

    // Belt
    g.fillStyle(0x1f2430);
    g.fillRect(LAYOUT.beltX, slotTop(0), LAYOUT.beltW, slotTop(n) - slotTop(0));
    g.lineStyle(1, 0x2c3342);
    for (let i = 0; i <= n; i++) g.lineBetween(LAYOUT.beltX, slotTop(i), LAYOUT.beltX + LAYOUT.beltW, slotTop(i));

    // Vault
    const v = LAYOUT.vault;
    g.fillStyle(0xc9a227);
    g.fillRect(v.x, v.y, v.w, v.h);

    // Miners: body + progress bar; brighter when holding an item.
    for (const m of s.miners) {
      const y = slotTop(m.slot);
      const holding = m.progress >= 1;
      g.fillStyle(holding ? 0x5b6b85 : 0x3a4458);
      g.fillRect(LAYOUT.miner.x, y, LAYOUT.miner.w, LAYOUT.slotH);
      g.fillStyle(0x9aa3ad);
      g.fillRect(LAYOUT.miner.x + 4, y + LAYOUT.slotH - 6, (LAYOUT.miner.w - 8) * Math.min(1, m.progress), 3);
    }

    // Tray background
    const tr = LAYOUT.tray;
    g.fillStyle(0x161a22);
    g.fillRect(tr.x, slotTop(0), tr.w, 200);

    // Items, sliding from the slot above when they moved last tick; squash-and-pop after a merge.
    const ig = this.itemGfx;
    ig.clear();
    const j = s.settings.juice;
    const now = this.time.now;
    const frac = Math.min(1, Math.max(0, s.acc));
    const size = 18;
    for (let i = 0; i < n; i++) {
      const t = s.slots[i];
      if (t === null) continue;
      const offset = s.moved[i] ? (frac - 1) * LAYOUT.slotH : 0;
      const age = (now - this.popStart[i]) / j.popMs;
      const k = age >= 0 && age < 1 ? Math.sin(Math.PI * age) * (j.popScale - 1) : 0;
      const w = size * (1 + k);
      const h = size * (1 + k * 0.5);
      const cx = LAYOUT.beltX + LAYOUT.beltW / 2;
      const cy = slotTop(i) + LAYOUT.slotH / 2 + offset;
      ig.fillStyle(TIER_COLORS[t]);
      ig.fillRect(cx - w / 2, cy - h / 2, w, h);
    }

    // Pad timers: a thin bar right of the belt.
    for (const p of s.pads) {
      if (p.slot === null || p.timer <= 0) continue;
      const frac2 = p.timer / s.settings.padHoldTicks;
      ig.fillStyle(PAD_COLOR);
      ig.fillRect(LAYOUT.beltX + LAYOUT.beltW + 8, slotTop(p.slot) + 2 + (LAYOUT.slotH - 4) * (1 - frac2), 3,
        (LAYOUT.slotH - 4) * frac2);
    }
  }
}
