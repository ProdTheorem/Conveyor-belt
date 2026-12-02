// Geode Nugget (SPEC_PHASE2 M15): lands on the Vault, waits 10 s (a shrinking ring shows the time left).
// Click it for 60 s of double miner rate; ignored, it sells.
import Phaser from 'phaser';
import type { SimState } from '../sim/sim';
import { clickNugget, nuggetClickable } from '../sim/sim';
import { LAYOUT } from './layout';
import { COLOR, CSS, FONT_NUM, TIER_COLORS, TIER_CSS } from './palette';

/** On the Vault, above its label. */
const AT = { x: LAYOUT.vault.x + LAYOUT.vault.w / 2, y: LAYOUT.vault.y + 6 };
const R = 15;

export class NuggetUi {
  private gfx: Phaser.GameObjects.Graphics;
  private zone: Phaser.GameObjects.Zone;
  private boostText: Phaser.GameObjects.Text;

  constructor(
    scene: Phaser.Scene,
    world: <T extends Phaser.GameObjects.GameObject>(o: T) => T,
    private sim: () => SimState,
    /** Called after a click (burst and save). */
    onClick: (x: number, y: number) => void,
  ) {
    this.gfx = world(scene.add.graphics().setDepth(6));
    this.zone = world(scene.add.zone(AT.x, AT.y, R * 4, R * 4).setDepth(6)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown() || !clickNugget(this.sim())) return;
        const s = this.sim();
        console.log(`nugget: clicked, miners ×${s.settings.nugget.boostMultiplier} for ${s.settings.nugget.boostSeconds} s`);
        onClick(AT.x, AT.y);
      }));
    this.zone.input!.enabled = false;
    // Boost readout in the top bar, under the goal counter.
    this.boostText = scene.add.text(300, 38, '', { fontFamily: FONT_NUM, fontSize: '14px', color: TIER_CSS[2] });
  }

  update(now: number, reduceMotion: boolean): void {
    const s = this.sim();
    const g = this.gfx;
    g.clear();
    const live = nuggetClickable(s);
    this.zone.input!.enabled = live;
    if (live && s.nugget) {
      const left = Math.max(0, (s.nugget.expiresAt - s.time) / s.settings.nugget.waitSeconds);
      const bob = reduceMotion ? 0 : Math.sin(now / 180) * 3;
      const y = AT.y + bob;
      const glow = reduceMotion ? 0.3 : 0.22 + 0.12 * Math.sin(now / 120);
      g.fillStyle(TIER_COLORS[2], glow).fillCircle(AT.x, y, R * 1.9);
      // A dark disc behind it, so the gold nugget reads against the gold Vault.
      g.fillStyle(COLOR.background, 0.9).fillCircle(AT.x, y, R + 9);
      // Time left: a ring that empties clockwise.
      g.lineStyle(3, COLOR.rails, 0.9).strokeCircle(AT.x, y, R + 7);
      g.lineStyle(3, TIER_COLORS[2], 1).beginPath()
        .arc(AT.x, y, R + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left, false).strokePath();
      // A rough nugget: an irregular gold pentagon with a light facet.
      const pts = [
        { x: 0, y: -1 }, { x: 0.95, y: -0.25 }, { x: 0.6, y: 0.9 }, { x: -0.75, y: 0.8 }, { x: -1, y: -0.35 },
      ].map((p) => ({ x: AT.x + p.x * R, y: y + p.y * R }));
      g.fillStyle(TIER_COLORS[2], 1).fillPoints(pts, true);
      g.lineStyle(2, COLOR.background, 0.8).strokePoints(pts, true, true);
      g.fillStyle(COLOR.text, 0.55).fillTriangle(AT.x - 4, y - 6, AT.x + 4, y - 4, AT.x - 1, y + 1);
    }
    const boost = s.nuggetBoostUntil - s.time;
    this.boostText.setText(boost > 0 ? `Nugget: miners ×${s.settings.nugget.boostMultiplier}  ${Math.ceil(boost)} s` : '');
    this.boostText.setColor(boost > 0 ? TIER_CSS[2] : CSS.dim);
  }
}
