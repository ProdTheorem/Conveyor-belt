import Phaser from 'phaser';
import { defaultSettings } from '../sim/settings';
import {
  SimState, createState, advance, buyMiner, canBuyMiner, minerCost, coinsPerSecond, addDebugCoins,
} from '../sim/sim';
import { formatNumber } from '../sim/format';
import { LAYOUT, slotTop, TIER_COLORS } from './layout';

const FONT = { fontFamily: 'Menlo, monospace', color: '#e8ecf1' };

export class MainScene extends Phaser.Scene {
  sim!: SimState;
  private gfx!: Phaser.GameObjects.Graphics;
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

  update(_time: number, deltaMs: number): void {
    const s = this.sim;
    advance(s, deltaMs / 1000);
    if (this.stressFill) for (let i = 0; i < s.slots.length; i++) if (s.slots[i] === null) s.slots[i] = 0;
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

    // Items, sliding from the slot above when they moved last tick.
    const frac = Math.min(1, Math.max(0, s.acc));
    const size = 18;
    for (let i = 0; i < n; i++) {
      const t = s.slots[i];
      if (t === null) continue;
      const offset = s.moved[i] ? (frac - 1) * LAYOUT.slotH : 0;
      const y = slotTop(i) + (LAYOUT.slotH - size) / 2 + offset;
      g.fillStyle(TIER_COLORS[t]);
      g.fillRect(LAYOUT.beltX + (LAYOUT.beltW - size) / 2, y, size, size);
    }
  }
}
