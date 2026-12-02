// Orders (SPEC_PHASE2 M16): the order cards beside the Vault. Each shows its tier mix and progress, what it pays,
// and a reroll button (5% of current coins). A card flashes when an item goes in and bursts when it fills.
import Phaser from 'phaser';
import type { SimState } from '../sim/sim';
import { TIER_NAMES, orderPayout, ordersOpen, rerollCost, rerollOrder } from '../sim/sim';
import { formatNumber } from '../sim/format';
import { LAYOUT } from './layout';
import { COLOR, CSS, FONT_NUM, FONT_TEXT, TIER_COLORS, TIER_CSS } from './palette';

/** Left of the Vault, clear of the miners (x 520) and the test panel (x 280). */
const BOX = { x: 296, w: 216, h: 46, gap: 6, bottom: LAYOUT.vault.y + LAYOUT.vault.h };
const BTN = { w: 70, h: 20 };
const FLASH_MS = 350;

interface Card {
  parts: Phaser.GameObjects.Text[];
  pays: Phaser.GameObjects.Text;
  btn: Phaser.GameObjects.Rectangle;
  btnText: Phaser.GameObjects.Text;
  /** Real-time ms of the last item in, and whether it filled the order. */
  flashAt: number;
  filled: boolean;
}

export class OrdersUi {
  private gfx: Phaser.GameObjects.Graphics;
  private header: Phaser.GameObjects.Text;
  private cards: Card[] = [];
  private top: number;

  constructor(
    private scene: Phaser.Scene,
    private sim: () => SimState,
    /** A filled order: burst at (x, y) in the tier colour, and save. */
    private onFilled: (x: number, y: number, tier: number) => void,
    /** A reroll: save. */
    onReroll: () => void,
  ) {
    const st = sim().settings;
    const most = st.orders.slots + st.seals.orderSlot.bonus * Math.max(0, st.seals.orderSlot.max);
    this.top = BOX.bottom - most * (BOX.h + BOX.gap) + BOX.gap;
    this.gfx = scene.add.graphics().setDepth(5);
    this.header = scene.add.text(BOX.x, this.top - 24, '', { fontFamily: FONT_TEXT, fontSize: '14px', color: CSS.dim }).setDepth(5);
    for (let i = 0; i < most; i++) {
      const y = this.cardY(i);
      const parts = [0, 1].map(() => scene.add.text(0, y + 5, '', { fontFamily: FONT_NUM, fontSize: '14px' }).setDepth(5));
      const pays = scene.add.text(BOX.x + 8, y + 25, '', { fontFamily: FONT_NUM, fontSize: '14px', color: CSS.dim }).setDepth(5);
      const bx = BOX.x + BOX.w - BTN.w - 4;
      const btn = scene.add.rectangle(bx, y + BOX.h - BTN.h - 4, BTN.w, BTN.h, COLOR.belt).setOrigin(0).setDepth(5)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown()) return;
          const s = this.sim();
          const cost = rerollCost(s);
          if (!rerollOrder(s, i)) return;
          console.log(`order ${i + 1}: rerolled for ${formatNumber(cost)} coins`);
          onReroll();
        });
      const btnText = scene.add.text(bx + BTN.w / 2, y + BOX.h - BTN.h / 2 - 4, '', {
        fontFamily: FONT_NUM, fontSize: '14px', color: CSS.text,
      }).setOrigin(0.5).setDepth(5);
      this.cards.push({ parts, pays, btn, btnText, flashAt: -Infinity, filled: false });
    }
  }

  private cardY(i: number): number {
    return this.top + i * (BOX.h + BOX.gap);
  }

  /** Objects this UI draws (all on the UI camera). */
  objects(): Phaser.GameObjects.GameObject[] {
    return [this.gfx, this.header, ...this.cards.flatMap((c) => [...c.parts, c.pays, c.btn, c.btnText])];
  }

  update(now: number, reduceMotion: boolean): void {
    const s = this.sim();
    const g = this.gfx;
    g.clear();

    // Items into orders this frame: flash the card; a filled one bursts.
    for (const e of s.orderEvents) {
      const c = this.cards[e.index];
      if (!c) continue;
      c.flashAt = now;
      c.filled = e.done;
      if (e.done) {
        console.log(`order ${e.index + 1}: filled, paid ${formatNumber(e.coins)} coins + ${s.settings.seals.perOrder} Seal (${s.seals} Seals)`);
        if (!reduceMotion) this.onFilled(BOX.x + BOX.w / 2, this.cardY(e.index) + BOX.h / 2, e.tier);
      }
    }
    s.orderEvents.length = 0;

    const open = ordersOpen(s) || s.orders.length > 0;
    if (!s.settings.orders.enabled) this.header.setText('');
    else if (!open) this.header.setText(`Orders open at ${formatNumber(s.settings.orders.unlockCoins)} coins`);
    else this.header.setText(`ORDERS · ${formatNumber(s.seals)} Seals`);

    this.cards.forEach((c, i) => {
      const o = open ? s.orders[i] : undefined;
      const show = o !== undefined;
      for (const t of [...c.parts, c.pays, c.btn, c.btnText]) t.setVisible(show);
      c.btn.input!.enabled = show;
      if (!o) return;
      const y = this.cardY(i);
      g.fillStyle(COLOR.rings, 0.95).fillRoundedRect(BOX.x, y, BOX.w, BOX.h, 5);
      const t = (now - c.flashAt) / FLASH_MS;
      const flash = t >= 0 && t < 1 ? 1 - t : 0;
      g.lineStyle(flash > 0 ? 2 : 1, c.filled && flash > 0 ? TIER_COLORS[2] : flash > 0 ? COLOR.accent : COLOR.rails, flash > 0 ? 0.5 + 0.5 * flash : 1)
        .strokeRoundedRect(BOX.x, y, BOX.w, BOX.h, 5);

      // Parts: "Copper 12/15", in the tier colour; progress bars along the bottom edge.
      let x = BOX.x + 8;
      let need = 0;
      let have = 0;
      c.parts.forEach((txt, k) => {
        const p = o.parts[k];
        txt.setVisible(p !== undefined);
        if (!p) return;
        txt.setText(`${TIER_NAMES[p.tier]} ${p.have}/${p.need}`).setColor(TIER_CSS[p.tier]).setPosition(x, y + 5);
        x += txt.width + 10;
        need += p.need;
        have += p.have;
      });
      const barW = BOX.w - 10;
      g.fillStyle(COLOR.belt).fillRect(BOX.x + 5, y + BOX.h - 3, barW, 2);
      g.fillStyle(COLOR.accent).fillRect(BOX.x + 5, y + BOX.h - 3, barW * (need > 0 ? have / need : 0), 2);

      c.pays.setText(`Pays ${formatNumber(orderPayout(s, o))}`);
      const cost = rerollCost(s);
      c.btnText.setText(`↻ ${formatNumber(cost)}`);
      c.btn.setFillStyle(COLOR.belt);
    });
  }
}
