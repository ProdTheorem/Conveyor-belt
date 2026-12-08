// Onboarding guide panel (SPEC_PHASE2 M15): one step at a time, a pulsing outline on what to click, and Skip.
import Phaser from 'phaser';
import type { SimState } from '../sim/sim';
import { TABS, type ShopTab } from '../sim/shop';
import { run } from '../sim/commands';
import { GUIDE_STEPS, GUIDE_TEXT, GuideStep, guideStep, updateGuide } from '../sim/guide';
import { COLOR, CSS, FONT_TEXT } from './palette';
import { WORLD_VIEW } from './layout';

/** Top left of the world view, right of the side panel (U2). */
const BOX = { x: WORLD_VIEW.x + 12, y: 52, w: 218, pad: 12 };

export interface Rect { x: number; y: number; w: number; h: number }

export class GuideUi {
  private root: Phaser.GameObjects.Container;
  private bg: Phaser.GameObjects.Rectangle;
  private title: Phaser.GameObjects.Text;
  private body: Phaser.GameObjects.Text;
  private skip: Phaser.GameObjects.Text;
  private hl: Phaser.GameObjects.Graphics;
  /** Shop tabs opened while the "tabs" step shows (the open tab counts). */
  readonly tabsSeen = new Set<ShopTab>();
  private shown: GuideStep | null = null;

  constructor(
    scene: Phaser.Scene,
    private sim: () => SimState,
    /** Called when the guide moves on or is skipped, so the game saves. */
    private onChange: () => void,
  ) {
    const font = { fontFamily: FONT_TEXT, color: CSS.text };
    this.root = scene.add.container(BOX.x, BOX.y).setDepth(20);
    this.bg = scene.add.rectangle(0, 0, BOX.w, 100, COLOR.rings, 0.95).setOrigin(0).setStrokeStyle(2, COLOR.accent);
    this.title = scene.add.text(BOX.pad, BOX.pad, '', { ...font, fontSize: '14px', fontStyle: '500', color: CSS.accent });
    this.body = scene.add.text(BOX.pad, BOX.pad + 24, '', {
      ...font, fontSize: '14px', lineSpacing: 3, wordWrap: { width: BOX.w - BOX.pad * 2 },
    });
    this.skip = scene.add.text(BOX.w - BOX.pad, 0, 'Skip guide', { ...font, fontSize: '14px', color: CSS.dim })
      .setOrigin(1, 0).setInteractive({ useHandCursor: true })
      .on('pointerover', () => this.skip.setColor(CSS.text))
      .on('pointerout', () => this.skip.setColor(CSS.dim))
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        run(this.sim(), { type: 'skipGuide' });
        console.log('guide: skipped');
        this.onChange();
      });
    this.root.add([this.bg, this.title, this.body, this.skip]);
    this.hl = scene.add.graphics().setDepth(21);
  }

  /** A shop tab was opened. The Seals tab (M16) is not one the guide asks for. */
  tabOpened(tab: string): void {
    if (this.shown === 'tabs' && isShopTab(tab)) this.tabsSeen.add(tab);
  }

  /**
   * Moves the guide on and draws it. `target` gives the screen rectangle to outline for a step (or null),
   * `openTab` is the shop tab showing now. Hidden while `blocked` (an overlay is up).
   */
  update(now: number, target: (step: GuideStep) => Rect | null, openTab: string, blocked: boolean, reduceMotion: boolean): void {
    const s = this.sim();
    if (this.shown === 'tabs' && isShopTab(openTab)) this.tabsSeen.add(openTab);
    if (updateGuide(s, this.tabsSeen)) {
      console.log(`guide: ${guideStep(s) ?? 'done'}`);
      this.onChange();
    }
    const step = guideStep(s);
    if (step !== this.shown) {
      this.shown = step;
      this.tabsSeen.clear();
      if (step === 'tabs' && isShopTab(openTab)) this.tabsSeen.add(openTab);
    }
    const visible = step !== null && !blocked;
    this.root.setVisible(visible);
    this.hl.clear();
    if (!visible || !step) return;
    const k = GUIDE_STEPS.indexOf(step);
    this.title.setText(`Guide ${k + 1}/${GUIDE_STEPS.length}`);
    this.body.setText(GUIDE_TEXT[step]);
    const h = this.body.y + this.body.height + BOX.pad + 24;
    this.bg.setSize(BOX.w, h);
    this.skip.setY(h - BOX.pad - 18);
    const r = target(step);
    if (!r) return;
    const a = reduceMotion ? 0.9 : 0.55 + 0.4 * Math.sin(now / 200);
    this.hl.lineStyle(3, COLOR.accent, a).strokeRoundedRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 6);
  }
}

/** True for the shop tabs the guide knows (not the Seals tab, M16). */
function isShopTab(tab: string): tab is ShopTab {
  return (TABS as readonly string[]).includes(tab);
}
