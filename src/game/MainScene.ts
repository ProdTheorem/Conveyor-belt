import Phaser from 'phaser';
import { defaultSettings } from '../sim/settings';
import {
  SimState, createState, advance, coinsPerSecond, placeSmelter, removeSmelter, canPlaceSmelter, minersBlocked,
  fillEmpty, TIER_NAMES, beltCap, canPlaceCompactor, placeCompactor, removeCompactor, cycleCompactorTier, compactorNeed,
  compactorOutput, masteryLevel, Tier, cycleSmelterTier, smelterOutput, VEIN_IDS, VeinId, CHARM_IDS, cycleCharm, canSwapCharms,
  Smelter,
} from '../sim/sim';
import { CHARM_TEXT, charmSlotOpensAt } from '../sim/charms';
import { GuideStep, startNewGame } from '../sim/guide';
import { GuideUi, Rect } from './guideUi';
import { NuggetUi } from './nuggetUi';
import { VEIN_TEXT, pickVein, veinRocks } from '../sim/veins';
import {
  BuyMode, ShopTab, TABS, UPGRADES, UpgradeId, buy, buyMiner, quote, isMaxed, level, maxLevel, describe,
} from '../sim/shop';
import { formatNumber, goalText, withCommas } from '../sim/format';
import { LAYOUT, slotTop } from './layout';
import { COLOR, CSS, FONT_NUM, FONT_TEXT, TIER_COLORS, TIER_CSS } from './palette';
import { DIAMOND_FACETS, depthZoom, geodeRings, shapeAt } from './geode';
import { Juice } from './juice';
import { TestPanel } from './TestPanel';
import { Prefs, defaultPrefs, loadGame, saveJson } from '../sim/save';
import { collectOffline, formatDuration, goOffline, heapNuggets, offlineCapSeconds, resumeAfterGap } from '../sim/offline';
import { keepCorruptSave, readBackup, readSave, storageName, writeSave, writeSaveSync } from './storage';
import { CARD_TEXT, currentOffer, factoryLevel, milestoneProgress, pickCard } from '../sim/cards';
import { blueprintMissing, canSmelt, restoreBlueprint, smeltDown, smeltPreview, smeltThreshold } from '../sim/smelt';
import { SEAL_UPGRADES, SealUpgradeId, buySeal, canBuySeal, describeSeal, sealCost, sealLevel, sealMaxLevel, sealMaxed, setAutoReroll } from '../sim/seals';
import { OrdersUi } from './ordersUi';
import { DrillUi, layerColor, layerCss } from './drillUi';
import { currentLayer, layerProgress, layerStart } from '../sim/drill';

const SMELTER_COLOR = COLOR.accent;
/** Furnace glow while a batch smelts. */
const FURNACE = TIER_COLORS[1];
const COMP_COLOR = COLOR.dim;
/** Tray rows: smelters from y 100, one every TRAY_STEP px; the Compactor section starts at COMP_TRAY_Y (below 12). */
const TRAY_STEP = 26;
const COMP_TRAY_Y = 440;
const FONT = { fontFamily: FONT_TEXT, color: CSS.text };
/** Numbers use JetBrains Mono (M12). */
const NUM = { fontFamily: FONT_NUM, color: CSS.text };
const GLOW = COLOR.accent;
const BTN = COLOR.belt;
const BTN_ON = COLOR.accent;
/** Fill alpha of a selected button (accent). */
const BTN_ON_ALPHA = 0.45;
/** Return heap: the floor right of the Drill's bay (D1), left of the shop. */
const HEAP = { x: 846, y: 600, w: 108, floorY: 716 };
const NUGGET = TIER_COLORS[2];
/** Golden-ratio hash in 0..1 for a stable, irregular heap. */
const hash01 = (n: number) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };

/** Centre of the geode rings and of the camera zoom: the middle of the belt and Vault. */
const GEODE = { x: LAYOUT.beltX + LAYOUT.beltW / 2, y: (LAYOUT.slotY0 + LAYOUT.vault.y + LAYOUT.vault.h) / 2 };

/** Card progress bar in the top bar. */
const PROG = { x: 780, w: 170 };
/** Depth readout and layer bar in the top bar (D1, where the diamond counter was). */
const DEPTH = { x: 300, w: 220 };

/** Shop tabs on screen: the upgrade tabs, then the Seals tab (M16), paid in Seals. */
type UiTab = ShopTab | 'Seals';
const UI_TABS: UiTab[] = [...TABS, 'Seals'];
/** Shop row height and step. */
const ROW_H = 64;
const ROW_STEP = 76;

interface SealRow {
  id: SealUpgradeId;
  box: Phaser.GameObjects.Container;
  glow: Phaser.GameObjects.Graphics;
  title: Phaser.GameObjects.Text;
  detail: Phaser.GameObjects.Text;
  price: Phaser.GameObjects.Text;
}

interface ShopRow {
  id: UpgradeId;
  tab: ShopTab;
  box: Phaser.GameObjects.Container;
  glow: Phaser.GameObjects.Graphics;
  title: Phaser.GameObjects.Text;
  detail: Phaser.GameObjects.Text;
  price: Phaser.GameObjects.Text;
}

/** Width of one shop tab button: the tabs share the row, 4 px apart. */
function tabWidth(w: number, n: number): number {
  return (w - 4 * (n - 1)) / n;
}

export class MainScene extends Phaser.Scene {
  sim!: SimState;
  private gfx!: Phaser.GameObjects.Graphics;
  private itemGfx!: Phaser.GameObjects.Graphics;
  /** Smelter contents and arms (M17), above the smelter boxes. */
  private smelterGfx!: Phaser.GameObjects.Graphics;
  /** Gem bloom, drawn additively under the gems. */
  private glowGfx!: Phaser.GameObjects.Graphics;
  /** Geode rings, and the Smelt Down count they were drawn for. */
  private bgGfx!: Phaser.GameObjects.Graphics;
  private ringsDrawn = -1;
  /** The UI camera (zoom 1). The main camera shows the world and zooms out with Depth. */
  private uiCam!: Phaser.Cameras.Scene2D.Camera;
  /** Objects drawn by the world camera; everything else is UI. */
  private worldObjs = new Set<Phaser.GameObjects.GameObject>();
  private trayText!: Phaser.GameObjects.Text;
  /** One box per owned smelter, same index as sim.smelters (M17). Its contents and arm are drawn in draw(). */
  private smelterObjs: Phaser.GameObjects.Rectangle[] = [];
  /** Real-time ms (visual clock) of each slot's last arm move and its kind; and of each slot's last finished smelt. */
  private armStart = new Map<number, { at: number; kind: 'in' | 'out'; tier: Tier }>();
  private smeltStart = new Map<number, number>();
  private dragging: { index: number; origin: number | null } | null = null;
  /** One box + label per owned Compactor, same index as sim.compactors. */
  private compObjs: { box: Phaser.GameObjects.Rectangle; label: Phaser.GameObjects.Text; dragged: boolean }[] = [];
  private compDragging: { index: number; origin: number | null } | null = null;
  private goalTextObj!: Phaser.GameObjects.Text;
  private compTitle!: Phaser.GameObjects.Text;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  /** M14b: shaped sparks, chain rings, coin fountain, Prism Charge and rail shimmer. */
  private juice!: Juice;
  /** Real-time ms when each slot last received a merge (squash-and-pop). */
  private popStart: number[] = [];
  private popChain = 0;
  private lastPopMs = -Infinity;
  private coinsText!: Phaser.GameObjects.Text;
  private rateText!: Phaser.GameObjects.Text;
  private shopTab: UiTab = 'Miners';
  private buyMode: BuyMode = 1;
  private shopRows: ShopRow[] = [];
  private tabButtons: { tab: UiTab; bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text }[] = [];
  /** M16: Seals tab rows, the Foreman's auto-reroll switch, the order cards, and the texts the Seals tab hides. */
  private sealRows: SealRow[] = [];
  private rerollSwitch!: Phaser.GameObjects.Text;
  private sealNote!: Phaser.GameObjects.Text;
  private helpText!: Phaser.GameObjects.Text;
  /** Hidden in D1 (legacy.orders / legacy.nugget off): not built at all. */
  private ordersUi?: OrdersUi;
  /** Shop tabs shown: the Seals tab only with legacy.seals. */
  private tabs: UiTab[] = [...TABS];
  /** The Great Drill (D1), its top-bar depth readout, and the slow motion of a part landing. */
  private drillUi!: DrillUi;
  private depthText!: Phaser.GameObjects.Text;
  private depthBar!: Phaser.GameObjects.Graphics;
  private layerText!: Phaser.GameObjects.Text;
  private coinIcon!: Phaser.GameObjects.Graphics;
  private drillSlowUntil = 0;
  private modeButtons: { mode: BuyMode; bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text }[] = [];
  private blockedText!: Phaser.GameObjects.Text;
  private panel?: TestPanel;
  /** Test panel: refill empty slots each frame (also used by the FPS test). */
  stressFill = false;
  /** FPS test: stress fill with every tier instead of iron. */
  private stressTiers = false;
  /** Test panel: the sim doesn't advance (set after loading a snapshot). */
  paused = false;
  prefs!: Prefs;
  /** Off for the FPS test, so it never touches the real save. */
  private saving = true;
  private autosaveMs = 0;
  private lastWallMs = Date.now();
  private saveNotice: Phaser.GameObjects.Text | null = null;
  private saveNoticeText = '';
  private loadedSave = false;
  private heap!: { zone: Phaser.GameObjects.Zone; gfx: Phaser.GameObjects.Graphics; label: Phaser.GameObjects.Text };
  /** Nuggets flying into the Vault after a sweep (real-time ms start). */
  private sweep: { start: number; from: { x: number; y: number; diamond: boolean }[] } | null = null;
  private muteText!: Phaser.GameObjects.Text;
  private motionText!: Phaser.GameObjects.Text;
  /** Diamond Moment now playing (real-time ms start), its ring and banner. */
  private moment: { start: number; text: string } | null = null;
  private momentGfx!: Phaser.GameObjects.Graphics;
  private momentText!: Phaser.GameObjects.Text;
  /** Visual clock: runs slow during a Diamond Moment while the sim keeps its speed. */
  private visualNow = 0;
  private progress!: { bar: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text };
  private cardUi!: {
    root: Phaser.GameObjects.Container;
    title: Phaser.GameObjects.Text;
    cards: { bg: Phaser.GameObjects.Rectangle; name: Phaser.GameObjects.Text; text: Phaser.GameObjects.Text; level: Phaser.GameObjects.Text }[];
    /** Crystal Charm slots (M15): click to cycle, only while this overlay is up. */
    charms: { bg: Phaser.GameObjects.Rectangle; name: Phaser.GameObjects.Text; text: Phaser.GameObjects.Text }[];
  };
  /** M15: onboarding guide, Geode Nugget, and the charms line in the shop column. */
  private guide!: GuideUi;
  private nuggetUi?: NuggetUi;
  private charmLine!: Phaser.GameObjects.Text;

  private smeltBtn!: { box: Phaser.GameObjects.Container; glow: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text };
  private smeltUi!: { root: Phaser.GameObjects.Container; body: Phaser.GameObjects.Text };
  private smeltOpen = false;
  private blueprintBtn!: { box: Phaser.GameObjects.Container; text: Phaser.GameObjects.Text };
  /** Vein choice overlay (M13), shown after a Smelt Down. */
  private veinUi!: { root: Phaser.GameObjects.Container; previews: Phaser.GameObjects.Graphics[] };
  /** Rush mode (M13): real-time ms of recent pops, and whether the rush look is on now. */
  private popTimes: number[] = [];
  private rush = false;
  /** Smelters clicked (not dragged): a click cycles the recipe. */
  private smelterDragged: boolean[] = [];

  constructor() {
    super('main');
  }

  create(): void {
    this.sim = createState(defaultSettings());
    this.prefs = defaultPrefs(this.sim.settings);
    this.saving = !new URLSearchParams(location.search).has('fpstest');
    if (this.saving) this.loadSave();
    // M15: a new save starts with the free smelter beside the belt and the guide on step 1.
    if (!this.loadedSave && this.saving) startNewGame(this.sim);
    // A new game follows the OS reduce-motion setting; a save keeps the player's choice.
    if (!this.loadedSave) this.prefs.reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.bgGfx = this.world(this.add.graphics().setDepth(-10));
    this.gfx = this.world(this.add.graphics());
    this.glowGfx = this.world(this.add.graphics().setDepth(3).setBlendMode(Phaser.BlendModes.ADD));
    this.itemGfx = this.world(this.add.graphics().setDepth(3));
    this.smelterGfx = this.world(this.add.graphics().setDepth(6));
    this.popStart = new Array(this.sim.slots.length).fill(-Infinity);
    this.input.mouse!.disableContextMenu();
    this.input.dragDistanceThreshold = 3;

    // Sparks
    const sg = this.make.graphics({}, false);
    // A soft round spark, tinted per tier and added on top (glow).
    for (let r = 4; r >= 1; r--) sg.fillStyle(COLOR.text, 0.3).fillCircle(4, 4, r);
    sg.generateTexture('spark', 8, 8);
    sg.destroy();
    const j = this.sim.settings.juice;
    this.sparks = this.world(this.add.particles(0, 0, 'spark', {
      speed: { min: j.sparkSpeed * 0.4, max: j.sparkSpeed },
      angle: { min: 0, max: 360 },
      lifespan: j.sparkLifeMs,
      scale: { start: 1, end: 0 },
      emitting: false,
      blendMode: Phaser.BlendModes.ADD,
    }).setDepth(4));
    this.juice = new Juice(this, (o) => this.world(o), this.sim.settings);

    // Smelter tray
    const t = LAYOUT.tray;
    this.world(this.add.text(t.x + t.w / 2, 54, 'SMELTERS', { ...FONT, fontSize: '13px', color: CSS.dim }).setOrigin(0.5, 0));
    this.trayText = this.world(this.add.text(t.x + t.w / 2, 70, '', { ...FONT, fontSize: '11px', color: CSS.dim }).setOrigin(0.5, 0));
    this.compTitle = this.world(this.add.text(t.x + t.w / 2, COMP_TRAY_Y, 'COMPACTOR', { ...FONT, fontSize: '12px', color: CSS.dim })
      .setOrigin(0.5, 0).setVisible(false));

    // Top bar: one slim row (40 px). Name, depth with the layer bar, coins and coins/s, card progress, toggles.
    const bar = this.add.graphics();
    bar.fillStyle(COLOR.rings).fillRect(0, 0, LAYOUT.width, LAYOUT.topBarH);
    bar.fillStyle(COLOR.background, 0.35).fillRect(0, LAYOUT.topBarH / 2, LAYOUT.width, LAYOUT.topBarH / 2);
    bar.lineStyle(1, COLOR.rails, 0.8).lineBetween(0, LAYOUT.topBarH - 0.5, LAYOUT.width, LAYOUT.topBarH - 0.5);
    // Coins: a gold coin, the amount, then the rate in a quieter colour.
    this.coinIcon = this.add.graphics();
    this.coinsText = this.add.text(LAYOUT.width / 2, LAYOUT.topBarH / 2, '', { ...NUM, fontSize: '18px', fontStyle: '600' })
      .setOrigin(0.5);
    this.rateText = this.add.text(0, LAYOUT.topBarH / 2 + 1, '', { ...NUM, fontSize: '12px', color: CSS.dim }).setOrigin(0, 0.5);
    // Goal counter (left of the coins, clear of the test panel). D1 hides it (legacy.goalCounter) for the Drill's depth.
    this.goalTextObj = this.add.text(300, 12, '', { ...NUM, fontSize: '15px', color: TIER_CSS[4] })
      .setVisible(this.sim.settings.legacy.goalCounter);
    this.depthText = this.add.text(DEPTH.x, 5, '', { ...NUM, fontSize: '14px', fontStyle: '600' })
      .setVisible(!this.sim.settings.legacy.goalCounter);
    this.layerText = this.add.text(DEPTH.x + DEPTH.w, 6, '', { ...FONT, fontSize: '12px', color: CSS.dim }).setOrigin(1, 0)
      .setVisible(!this.sim.settings.legacy.goalCounter);
    this.depthBar = this.add.graphics();
    // In-game name (stays until Oscar picks a new one)
    this.add.text(16, LAYOUT.topBarH / 2, 'Motherlode Express', { ...FONT, fontSize: '16px', fontStyle: '500', color: CSS.accent })
      .setOrigin(0, 0.5);

    // The Great Drill (D1) replaces the Vault at the foot of the belt.
    this.drillUi = new DrillUi(this, (o) => this.world(o), () => this.sim, {
      save: () => void this.save(),
      sparks: (x, y, tier, n) => {
        this.sparks.particleTint = TIER_COLORS[tier];
        this.sparks.emitParticleAt(x, y, n);
      },
      clank: () => this.clankSound(),
      slowMo: (ms) => { this.drillSlowUntil = performance.now() + ms; },
      reduceMotion: () => this.prefs.reduceMotion,
    });

    // Card progress (top bar, right of the coins)
    this.progress = {
      bar: this.add.graphics(),
      text: this.add.text(PROG.x, 5, '', { ...NUM, fontSize: '11px', color: CSS.dim }),
    };

    this.createShop();
    this.createHeap();
    this.momentGfx = this.world(this.add.graphics().setDepth(6));
    this.momentText = this.world(this.add.text(LAYOUT.beltX + LAYOUT.beltW / 2, 300, '', {
      ...FONT, fontSize: '28px', color: TIER_CSS[4], stroke: CSS.background, strokeThickness: 5,
    }).setOrigin(0.5).setDepth(7).setVisible(false));
    this.createCards();
    this.createSmelt();
    this.createVeins();
    this.guide = new GuideUi(this, () => this.sim, () => void this.save());
    if (this.sim.settings.legacy.nugget) this.nuggetUi = new NuggetUi(this, (o) => this.world(o), () => this.sim, (x, y) => {
      this.sparks.particleTint = TIER_COLORS[2];
      this.sparks.emitParticleAt(x, y, this.sim.settings.juice.sparks[2]);
      void this.save();
    });
    // M16: order cards beside the Vault (UI camera: they don't zoom with Depth). Hidden in D1.
    if (this.sim.settings.legacy.orders) this.ordersUi = new OrdersUi(this, () => this.sim, (x, y, tier) => {
      // Sparks live in the world (zoomed) camera; the cards are on the UI camera.
      const at = this.toWorld(x, y);
      this.sparks.particleTint = TIER_COLORS[tier];
      this.sparks.emitParticleAt(at.x, at.y, this.sim.settings.juice.sparks[Math.min(tier, this.sim.settings.juice.sparks.length - 1)]);
    }, () => void this.save());

    // Mute
    this.muteText = this.add.text(LAYOUT.width - 112, LAYOUT.topBarH / 2, '', { ...FONT, fontSize: '12px', color: CSS.dim })
      .setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        this.prefs.muted = !this.prefs.muted;
        void this.save();
      });
    // Reduce motion: Diamond Moments play only their sound; the heap sweeps in at once.
    this.motionText = this.add.text(LAYOUT.width - 16, LAYOUT.topBarH / 2, '', { ...FONT, fontSize: '12px', color: CSS.dim })
      .setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        this.prefs.reduceMotion = !this.prefs.reduceMotion;
        if (this.prefs.reduceMotion) this.endMoment();
        console.log(`reduce motion: ${this.prefs.reduceMotion ? 'on' : 'off'}`);
        void this.save();
      });

    // A save that couldn't be read: say so until the player clicks the notice away.
    if (this.saveNoticeText) {
      this.saveNotice = this.add.text(LAYOUT.width / 2, LAYOUT.topBarH + 8, `${this.saveNoticeText}  (click to close)`, {
        ...FONT, fontSize: '14px', color: CSS.text, backgroundColor: CSS.warning, padding: { x: 10, y: 6 },
      }).setOrigin(0.5, 0).setDepth(40).setInteractive({ useHandCursor: true })
        .on('pointerdown', () => this.saveNotice?.destroy());
    }

    // Save on quit (closing the Electron window or the browser tab).
    window.addEventListener('beforeunload', () => this.saveSync());

    if (import.meta.env.DEV) {
      this.panel = new TestPanel(this);
      if (new URLSearchParams(location.search).has('fpstest')) this.runFpsTest();
    }

    // Two cameras (M12): the world zooms out with Depth around the geode centre; the UI never zooms.
    const cam = this.cameras.main;
    cam.setBackgroundColor(COLOR.background);
    cam.setOrigin(GEODE.x / LAYOUT.width, GEODE.y / LAYOUT.height);
    cam.setZoom(depthZoom(this.sim.settings, this.sim.depth));
    this.uiCam = this.cameras.add(0, 0, LAYOUT.width, LAYOUT.height);
    for (const o of this.children.list) {
      if (this.worldObjs.has(o)) this.uiCam.ignore(o);
      else cam.ignore(o);
    }
    (window as unknown as { __scene: MainScene }).__scene = this;
  }

  /** Marks an object as part of the world (zoomed camera). Call before the cameras are split in create(). */
  private world<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.worldObjs.add(o);
    this.uiCam?.ignore(o);
    return o;
  }

  private createShop(): void {
    const x0 = LAYOUT.shop.x + 16;
    const w = LAYOUT.shop.w - 32;
    this.add.rectangle(LAYOUT.shop.x, LAYOUT.topBarH, LAYOUT.shop.w, LAYOUT.height - LAYOUT.topBarH, COLOR.background, 0.92).setOrigin(0);
    this.add.text(x0, 54, 'SHOP', { ...FONT, fontSize: '16px', color: CSS.dim });

    // Buy amount: x1 / x10 / Max
    const modes: { mode: BuyMode; label: string }[] = [
      { mode: 1, label: 'x1' },
      { mode: 'bulk', label: `x${this.sim.settings.shop.bulkAmount}` },
      { mode: 'max', label: 'Max' },
    ];
    modes.forEach(({ mode, label }, i) => {
      const bx = x0 + w - (modes.length - i) * 52 + 4;
      const bg = this.add.rectangle(bx, 50, 48, 26, BTN).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => { if (p.leftButtonDown()) this.buyMode = mode; });
      const text = this.add.text(bx + 24, 63, label, { ...FONT, fontSize: '13px' }).setOrigin(0.5);
      this.modeButtons.push({ mode, bg, text });
    });

    // Tabs
    this.tabs = this.sim.settings.legacy.seals ? [...UI_TABS] : [...TABS];
    const tw = tabWidth(w, this.tabs.length);
    this.tabs.forEach((tab, i) => {
      const bx = x0 + i * (tw + 4);
      const bg = this.add.rectangle(bx, 86, tw, 30, BTN).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown()) return;
          this.shopTab = tab;
          this.guide.tabOpened(tab);
        });
      const text = this.add.text(bx + tw / 2, 101, tab, { ...FONT, fontSize: '13px' }).setOrigin(0.5);
      this.tabButtons.push({ tab, bg, text });
    });

    // Rows: each tab lays out its own rows from the top.
    const perTab = new Map<ShopTab, number>();
    for (const u of UPGRADES) {
      const k = perTab.get(u.tab) ?? 0;
      perTab.set(u.tab, k + 1);
      const h = ROW_H;
      const box = this.add.container(x0, 132 + k * ROW_STEP);
      const glow = this.add.graphics();
      const bg = this.add.rectangle(0, 0, w, h, COLOR.rings).setOrigin(0).setStrokeStyle(1, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (p.leftButtonDown() && buy(this.sim, u.id, this.buyMode) > 0) void this.save();
        });
      const title = this.add.text(12, 9, '', { ...FONT, fontSize: '14px' });
      const detail = this.add.text(12, 34, '', { ...FONT, fontSize: '12px', color: CSS.dim });
      const price = this.add.text(w - 12, 9, '', { ...NUM, fontSize: '14px', color: TIER_CSS[2], align: 'right' }).setOrigin(1, 0);
      box.add([glow, bg, title, detail, price]);
      this.shopRows.push({ id: u.id, tab: u.tab, box, glow, title, detail, price });
    }

    // Seals tab (M16): Seal upgrades, bought with Seals from filled orders.
    SEAL_UPGRADES.forEach((u, k) => {
      const box = this.add.container(x0, 132 + k * ROW_STEP);
      const glow = this.add.graphics();
      const bg = this.add.rectangle(0, 0, w, ROW_H, COLOR.rings).setOrigin(0).setStrokeStyle(1, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown() || !buySeal(this.sim, u.id)) return;
          console.log(`seals: bought ${u.name} (${this.sim.seals} Seals left)`);
          void this.save();
        });
      const title = this.add.text(12, 9, '', { ...FONT, fontSize: '14px' });
      const detail = this.add.text(12, 34, '', { ...FONT, fontSize: '12px', color: CSS.dim });
      const price = this.add.text(w - 12, 9, '', { ...NUM, fontSize: '14px', color: CSS.accent, align: 'right' }).setOrigin(1, 0);
      box.add([glow, bg, title, detail, price]);
      this.sealRows.push({ id: u.id, box, glow, title, detail, price });
    });
    const swY = 132 + SEAL_UPGRADES.length * ROW_STEP;
    this.rerollSwitch = this.add.text(x0, swY, '', { ...FONT, fontSize: '14px', color: CSS.text, backgroundColor: CSS.belt, padding: { x: 8, y: 5 } })
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown() || !setAutoReroll(this.sim, !this.sim.autoReroll)) return;
        console.log(`foreman auto-reroll: ${this.sim.autoReroll ? 'on' : 'off'}`);
        void this.save();
      });
    this.sealNote = this.add.text(x0, swY + 36, '', { ...FONT, fontSize: '12px', color: CSS.dim, wordWrap: { width: w } });

    this.blockedText = this.add.text(x0, 400, '', { ...FONT, fontSize: '13px' });
    this.helpText = this.add.text(x0, 430, this.sim.settings.legacy.compactor
      ? 'Drag smelters beside the belt and Compactors onto it (not at rocks). Right-click one to put it back. ' +
        'Click a smelter to change what it smelts; click a Compactor to change its tier.'
      : 'Drag smelters beside the belt. Right-click one to put it back. Click a smelter to change what it smelts. ' +
        'Gems reaching the Drill dig; what it can\'t eat sells for coins.', {
      ...FONT, fontSize: '12px', color: CSS.dim, wordWrap: { width: w },
    });
    // Crystal Charms (M15): what each slot holds. Swaps happen on the card overlay.
    this.charmLine = this.add.text(x0, 508, '', { ...FONT, fontSize: '14px', color: CSS.dim, wordWrap: { width: w }, lineSpacing: 3 });
  }

  /** Charms line in the shop column: the open slots' charms, and when the next slot opens. */
  private updateCharmLine(): void {
    const s = this.sim;
    const parts: string[] = [];
    for (let k = 0; k < s.charms.length; k++) {
      if (k < s.charmSlotsOpen) parts.push(s.charms[k] ? CHARM_TEXT[s.charms[k]!].name : 'empty');
    }
    const next = s.charmSlotsOpen < s.charms.length ? `next slot at ${formatNumber(charmSlotOpensAt(s, s.charmSlotsOpen))} coins` : '';
    this.charmLine.setText(`Charms: ${parts.length > 0 ? parts.join(' · ') : 'none yet'}\n${next ? `${next}. ` : ''}Swap them when you pick a card.`);
  }

  /** Screen rectangle the guide outlines for a step. The world camera is at zoom 1 on a new save (Depth 0). */
  private guideTarget(step: GuideStep): Rect | null {
    const s = this.sim;
    const x0 = LAYOUT.shop.x + 16;
    const w = LAYOUT.shop.w - 32;
    const tw = tabWidth(w, this.tabs.length);
    const tab = (t: ShopTab): Rect => ({ x: x0 + this.tabs.indexOf(t) * (tw + 4), y: 104, w: tw, h: 30 });
    const row = (id: UpgradeId): Rect => {
      const u = UPGRADES.find((x) => x.id === id)!;
      const k = UPGRADES.filter((x) => x.tab === u.tab).indexOf(u);
      return { x: x0, y: 132 + k * ROW_STEP, w, h: ROW_H };
    };
    const inShop = (t: ShopTab, id: UpgradeId) => (this.shopTab === t ? row(id) : tab(t));
    switch (step) {
      case 'smelt': {
        const m = s.smelters.find((x) => x.slot !== null);
        if (!m) return null;
        return { x: LAYOUT.beltX - 8, y: slotTop(m.slot!) - 4, w: LAYOUT.smelter.x + LAYOUT.smelter.w + 8 - LAYOUT.beltX, h: LAYOUT.slotH + 8 };
      }
      case 'smelter': {
        const k = s.smelters.findIndex((x) => x.slot === null);
        if (k < 0) return inShop('Machines', 'smelters');
        const t = LAYOUT.tray;
        const sm = LAYOUT.smelter;
        return { x: t.x + (t.w - sm.w) / 2, y: 120 - sm.h / 2, w: sm.w, h: sm.h };
      }
      case 'miner': return inShop('Miners', 'miners');
      case 'belt': return inShop('Belt', 'beltSpeed');
      case 'tabs': {
        const t = TABS.find((x) => !this.guide.tabsSeen.has(x));
        return t ? tab(t) : null;
      }
    }
  }

  private updateShop(): void {
    const s = this.sim;
    const w = LAYOUT.shop.w - 32;
    const h = ROW_H;
    const pulse = 0.25 + 0.15 * Math.sin(this.time.now / 250);
    for (const b of this.tabButtons) {
      b.bg.setFillStyle(b.tab === this.shopTab ? BTN_ON : BTN, b.tab === this.shopTab ? BTN_ON_ALPHA : 1);
      // Seals tab: a dot when a Seal upgrade is affordable.
      if (b.tab === 'Seals') b.text.setText(SEAL_UPGRADES.some((u) => canBuySeal(s, u.id)) ? 'Seals •' : 'Seals');
    }
    const seals = this.shopTab === 'Seals';
    for (const m of this.modeButtons) { m.bg.setVisible(!seals); m.text.setVisible(!seals); }
    this.blockedText.setVisible(!seals);
    this.helpText.setVisible(!seals);
    this.charmLine.setVisible(!seals && s.settings.legacy.charms);
    this.rerollSwitch.setVisible(seals);
    this.sealNote.setVisible(seals);
    for (const r of this.sealRows) {
      r.box.setVisible(seals);
      if (!seals) continue;
      const u = SEAL_UPGRADES.find((x) => x.id === r.id)!;
      const max = sealMaxLevel(s, r.id);
      const maxed = sealMaxed(s, r.id);
      const ok = canBuySeal(s, r.id);
      r.title.setText(r.id === 'foreman' ? u.name : `${u.name}  ${Number.isFinite(max) ? `Lv ${sealLevel(s, r.id)}/${max}` : `Lv ${sealLevel(s, r.id)}`}`);
      r.detail.setText(describeSeal(s, r.id));
      const cost = sealCost(s, r.id);
      r.price.setText(maxed ? (r.id === 'foreman' ? 'OWNED' : 'MAX') : `${cost} Seal${cost === 1 ? '' : 's'}`);
      r.box.setAlpha(ok || maxed ? 1 : 0.4);
      r.glow.clear();
      if (ok) {
        r.glow.lineStyle(8, GLOW, pulse).strokeRoundedRect(-3, -3, w + 6, h + 6, 6);
        r.glow.lineStyle(2, GLOW, 1).strokeRect(0, 0, w, h);
      }
    }
    if (seals) {
      this.rerollSwitch.setText(s.foreman ? `Foreman auto-reroll: ${s.autoReroll ? 'On' : 'Off'}` : 'Auto-reroll: buy the Foreman first');
      this.rerollSwitch.setAlpha(s.foreman ? 1 : 0.4);
      this.sealNote.setText(`${formatNumber(s.seals)} Seals. Each filled order gives ${s.settings.seals.perOrder}. ` +
        `Seals and these upgrades survive Smelt Down. Auto-reroll swaps an order no item has gone into for ` +
        `${s.settings.orders.staleSeconds} s once its tier stops arriving (${Math.round(s.settings.orders.rerollCost * 100)}% of coins each).`);
    }
    for (const b of this.modeButtons) {
      b.bg.setFillStyle(b.mode === this.buyMode ? BTN_ON : BTN, b.mode === this.buyMode ? BTN_ON_ALPHA : 1);
      if (b.mode === 'bulk') b.text.setText(`x${s.settings.shop.bulkAmount}`);
    }
    for (const r of this.shopRows) {
      const show = r.tab === this.shopTab && (r.id !== 'compactors' || s.settings.legacy.compactor);
      r.box.setVisible(show);
      if (!show) continue;
      const name = UPGRADES.find((u) => u.id === r.id)!.name;
      const maxed = isMaxed(s, r.id);
      const lv = level(s, r.id);
      const max = maxLevel(s, r.id);
      r.title.setText(`${name}  ${Number.isFinite(max) ? `Lv ${lv}/${max}` : `Lv ${lv}`}`);
      r.detail.setText(describe(s, r.id));
      const q = quote(s, r.id, this.buyMode);
      const ok = q.count > 0;
      if (maxed) r.price.setText('MAX');
      else if (this.buyMode === 'max') r.price.setText(`${ok ? `+${q.count}  ` : ''}${formatNumber(q.cost)}`);
      else {
        const want = Math.min(this.buyMode === 'bulk' ? s.settings.shop.bulkAmount : 1, max - lv);
        r.price.setText(`${want > 1 ? `+${want}  ` : ''}${formatNumber(q.cost)}`);
      }
      r.box.setAlpha(ok ? 1 : 0.4);
      r.glow.clear();
      if (ok) {
        r.glow.lineStyle(8, GLOW, pulse).strokeRoundedRect(-3, -3, w + 6, h + 6, 6);
        r.glow.lineStyle(2, GLOW, 1).strokeRect(0, 0, w, h);
      }
    }
    this.blockedText.setText(`Miners blocked ${Math.round(minersBlocked(s) * 100)}%`);
  }

  /**
   * Reads the save (if any): migrate, apply the offline rule, restore.
   * A file that can't be read is kept as a copy, the backup is tried, and the player is told.
   */
  private loadSave(): void {
    let json: string | null = null;
    try {
      json = readSave();
    } catch (e) {
      console.error('save: could not read', e);
    }
    if (!json) return;
    if (this.tryLoad(json, storageName)) return;
    const kept = keepCorruptSave(json);
    const bak = readBackup();
    if (bak && this.tryLoad(bak, 'backup')) {
      this.saveNoticeText = `Save couldn't be read (kept as ${kept}). Restored the backup.`;
    } else {
      this.saveNoticeText = `Save couldn't be read (kept as ${kept}). Started a new game.`;
    }
  }

  private tryLoad(json: string, from: string): boolean {
    try {
      const { state, prefs, reward, savedAt } = loadGame(this.sim.settings, json, Date.now());
      this.sim = state;
      this.prefs = prefs;
      this.loadedSave = true;
      console.log(`save: loaded from ${from} (saved ${new Date(savedAt).toISOString()})` +
        (reward ? `, away ${formatDuration(reward.awaySeconds)}` : ', no offline reward'));
      return true;
    } catch (e) {
      console.error(`save: could not load ${from}`, e);
      return false;
    }
  }

  saveJson(): string {
    return saveJson(this.sim, this.prefs, Date.now());
  }

  /** Writes the save now (autosave, after a purchase, Collect, reset). */
  async save(): Promise<void> {
    if (!this.saving) return;
    this.autosaveMs = 0;
    try {
      await writeSave(this.saveJson());
    } catch (e) {
      console.error('save: write failed', e);
    }
  }

  private saveSync(): void {
    if (this.saving) writeSaveSync(this.saveJson());
  }

  /** Test panel time skip: as if the game had been closed for `hours`. */
  timeSkip(hours: number): void {
    const r = goOffline(this.sim, hours * 3600);
    console.log(`time skip +${hours}h: ${r ? `pile now ${formatNumber(r.coins)} coins` : 'no reward'}`);
  }

  /** Test panel reset: a new game with the current settings, saved over the old one. */
  resetGame(): void {
    this.replaceSim(createState(this.sim.settings));
    startNewGame(this.sim);
    this.paused = false;
    this.saving = true;
    void this.save();
  }

  /** Return heap (M11): the offline pile lies on the floor beside the Vault. One click sweeps it in. */
  private createHeap(): void {
    const gfx = this.world(this.add.graphics().setDepth(2));
    const label = this.world(this.add.text(HEAP.x + HEAP.w / 2, HEAP.y - 8, '', {
      ...FONT, fontSize: '12px', align: 'center', lineSpacing: 2, wordWrap: { width: HEAP.w + 4 },
    }).setOrigin(0.5, 1).setDepth(2).setVisible(false));
    const zone = this.world(this.add.zone(HEAP.x, HEAP.y - 150, HEAP.w, HEAP.floorY - HEAP.y + 150).setOrigin(0)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown() || !this.sim.pendingOffline) return;
        const from = this.heapNuggets();
        const r = collectOffline(this.sim);
        if (r) console.log(`sweep: +${formatNumber(r.coins)} coins, Drill +${r.metres.toFixed(1)} m (depth ${this.sim.drill.depth.toFixed(1)} m)`);
        if (!this.prefs.reduceMotion) this.sweep = { start: this.time.now, from };
        void this.save();
      }));
    zone.input!.enabled = false;
    this.heap = { zone, gfx, label };
  }

  /** Nugget positions for the pile now waiting: a mound that grows with hours away. Diamond-blue ones on top. */
  private heapNuggets(): { x: number; y: number; diamond: boolean }[] {
    const r = this.sim.pendingOffline;
    if (!r) return [];
    const n = heapNuggets(this.sim, r.awaySeconds);
    const diamonds = Math.min(n, Math.ceil(r.diamonds > 0 ? Math.max(1, n * 0.15) : 0));
    const out = [];
    // Rows of a mound: each row a little narrower and higher than the one below.
    const size = 10;
    const cx = HEAP.x + HEAP.w / 2;
    let row = 0;
    let k = 0;
    while (k < n) {
      const perRow = Math.max(1, Math.round(Math.sqrt(n) * 2) - row * 2);
      for (let i = 0; i < perRow && k < n; i++, k++) {
        const x = cx + (i - (perRow - 1) / 2) * size + (hash01(k) - 0.5) * 4;
        const y = HEAP.floorY - size / 2 - row * (size - 3) - hash01(k + 99) * 2;
        out.push({ x, y, diamond: k >= n - diamonds });
      }
      row++;
    }
    return out;
  }

  private drawNugget(g: Phaser.GameObjects.Graphics, x: number, y: number, diamond: boolean, alpha = 1): void {
    g.fillStyle(diamond ? TIER_COLORS[4] : NUGGET, alpha);
    g.fillPoints([
      { x, y: y - 5 }, { x: x + 5, y: y - 1 }, { x: x + 3, y: y + 5 }, { x: x - 4, y: y + 4 }, { x: x - 5, y: y - 2 },
    ], true);
  }

  private updateHeap(): void {
    const r = this.sim.pendingOffline;
    const g = this.heap.gfx;
    g.clear();
    this.heap.zone.input!.enabled = r !== null;
    this.heap.label.setVisible(r !== null);
    if (r) {
      const capped = r.paidSeconds < r.awaySeconds;
      const s = this.sim;
      const layer = currentLayer(s);
      const pctNow = Math.round(layerProgress(s) * 100);
      const floor = layer.end;
      const start = layerStart(s);
      const after = Math.min(floor, s.drill.depth + r.metres);
      const pctAfter = Math.round(((after - start) / Math.max(1e-9, floor - start)) * 100);
      this.heap.label.setText([
        `Away ${formatDuration(r.awaySeconds)}${capped ? ` (paid ${formatDuration(r.paidSeconds)}, cap ${formatDuration(offlineCapSeconds(s))})` : ''}`,
        `+${formatNumber(r.coins)} coins`,
        `Your Drill dug ${r.metres.toFixed(1)} m deeper`,
        `${layer.name} ${pctNow}% → ${pctAfter}%${after >= floor ? ' (at the floor: the next gem breaks it)' : ''}`,
        'Click to sweep it in',
      ]);
      const glow = this.prefs.reduceMotion ? 0.35 : 0.25 + 0.15 * Math.sin(this.time.now / 250);
      g.fillStyle(NUGGET, glow * 0.4).fillEllipse(HEAP.x + HEAP.w / 2, HEAP.floorY - 4, HEAP.w * 0.8, 14);
      for (const nug of this.heapNuggets()) this.drawNugget(g, nug.x, nug.y, nug.diamond);
    }
    // Sweep: the nuggets slide into the Vault and fade.
    if (this.sweep) {
      const p = (this.time.now - this.sweep.start) / this.sim.settings.heap.sweepMs;
      if (p >= 1) this.sweep = null;
      else {
        const v = LAYOUT.drill;
        const tx = LAYOUT.beltX + LAYOUT.beltW / 2;
        const ty = v.y + 8;
        this.sweep.from.forEach((f, i) => {
          const q = Math.min(1, Math.max(0, p * 1.4 - (i / this.sweep!.from.length) * 0.4));
          const e = q * q;
          this.drawNugget(g, f.x + (tx - f.x) * e, f.y + (ty - f.y) * e - Math.sin(Math.PI * q) * 30, f.diamond, 1 - q * 0.6);
        });
      }
    }
  }

  private createCards(): void {
    const cw = 220;
    const ch = 240;
    const gap = 24;
    const y = (LAYOUT.height - ch) / 2 + 20;
    const root = this.add.container(0, 0).setDepth(30).setVisible(false);
    const dim = this.add.rectangle(0, 0, LAYOUT.width, LAYOUT.height, COLOR.background, 0.8).setOrigin(0).setInteractive();
    const title = this.add.text(LAYOUT.width / 2, y - 70, '', { ...FONT, fontSize: '24px', align: 'center' }).setOrigin(0.5, 0);
    root.add([dim, title]);
    const cards = [];
    const n = 3;
    const x0 = (LAYOUT.width - (n * cw + (n - 1) * gap)) / 2;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * (cw + gap);
      const bg = this.add.rectangle(x, y, cw, ch, COLOR.rings).setOrigin(0).setStrokeStyle(2, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerover', () => bg.setStrokeStyle(3, GLOW))
        .on('pointerout', () => bg.setStrokeStyle(2, COLOR.rails))
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown()) return;
          const id = pickCard(this.sim, i);
          if (!id) return;
          bg.setStrokeStyle(2, COLOR.rails);
          console.log(`card: picked ${id} (Factory Level ${factoryLevel(this.sim)})`);
          void this.save();
        });
      const name = this.add.text(x + cw / 2, y + 28, '', { ...FONT, fontSize: '18px', color: TIER_CSS[2] }).setOrigin(0.5, 0);
      const text = this.add.text(x + cw / 2, y + 90, '', {
        ...FONT, fontSize: '15px', align: 'center', wordWrap: { width: cw - 32 },
      }).setOrigin(0.5, 0);
      const level = this.add.text(x + cw / 2, y + ch - 36, '', { ...FONT, fontSize: '12px', color: CSS.dim }).setOrigin(0.5, 0);
      root.add([bg, name, text, level]);
      cards.push({ bg, name, text, level });
    }
    // Crystal Charms (M15): 3 slots under the cards. Click a slot to cycle its charm (only now, at a milestone).
    const cy = y + ch + 34;
    const charmTitle = this.add.text(LAYOUT.width / 2, y + ch + 10, 'Charms: click a slot to swap (only at a milestone)', {
      ...FONT, fontSize: '14px', color: CSS.dim,
    }).setOrigin(0.5, 0);
    root.add(charmTitle);
    // D1 hides the charms (legacy.charms).
    const showCharms = this.sim.settings.legacy.charms;
    charmTitle.setVisible(showCharms);
    const charms = [];
    for (let i = 0; i < n; i++) {
      const x = x0 + i * (cw + gap);
      const chh = 100;
      const bg = this.add.rectangle(x, cy, cw, chh, COLOR.rings).setOrigin(0).setStrokeStyle(2, COLOR.accent, 0.6)
        .setInteractive({ useHandCursor: true })
        .on('pointerover', () => bg.setStrokeStyle(3, GLOW))
        .on('pointerout', () => bg.setStrokeStyle(2, COLOR.accent, 0.6))
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown() || !cycleCharm(this.sim, i)) return;
          console.log(`charm slot ${i + 1}: ${this.sim.charms[i] ?? 'empty'}`);
          void this.save();
        });
      const name = this.add.text(x + cw / 2, cy + 8, '', { ...FONT, fontSize: '15px', color: CSS.accent }).setOrigin(0.5, 0);
      const text = this.add.text(x + cw / 2, cy + 30, '', {
        ...FONT, fontSize: '13px', align: 'center', wordWrap: { width: cw - 20 }, color: CSS.text,
      }).setOrigin(0.5, 0);
      root.add([bg, name, text]);
      for (const o of [bg, name, text]) o.setVisible(showCharms);
      charms.push({ bg, name, text });
    }
    this.cardUi = { root, title, cards, charms };
  }

  /** Shows the card overlay (after the return heap is swept in). Returns true while it is up. */
  private updateCards(): boolean {
    const s = this.sim;
    // Cards wait until the heap is swept in and the vein is picked.
    const offer = s.pendingOffline || s.veinPending ? null : currentOffer(s);
    this.cardUi.root.setVisible(offer !== null);
    if (!offer) return false;
    const more = s.pendingOverlays - 1;
    this.cardUi.title.setText(`Pick a card${more > 0 ? `  (${more} more waiting)` : ''}`);
    this.cardUi.cards.forEach((c, i) => {
      const id = offer[i];
      for (const o of [c.bg, c.name, c.text, c.level]) o.setVisible(id !== undefined);
      if (!id) return;
      const lv = s.cardsPicked.filter((x) => x === id).length;
      c.name.setText(CARD_TEXT[id].name);
      c.text.setText(CARD_TEXT[id].text(s));
      c.level.setText(`Owned ${lv}/${s.settings.cards[id].max}`);
    });
    const swap = canSwapCharms(s);
    if (s.settings.legacy.charms) this.cardUi.charms.forEach((c, k) => {
      const open = k < s.charmSlotsOpen;
      c.bg.input!.enabled = open && swap;
      c.bg.setAlpha(open ? 1 : 0.4);
      const id = s.charms[k];
      if (!open) {
        c.name.setText(`Slot ${k + 1}: locked`).setColor(CSS.dim);
        c.text.setText(`Opens at ${formatNumber(charmSlotOpensAt(s, k))} coins`);
      } else if (!id) {
        c.name.setText(`Slot ${k + 1}: empty`).setColor(CSS.dim);
        c.text.setText(`Click to pick one of ${CHARM_IDS.length} charms`);
      } else {
        c.name.setText(CHARM_TEXT[id].name).setColor(CSS.accent);
        c.text.setText(CHARM_TEXT[id].text(s));
      }
    });
    return true;
  }

  private createSmelt(): void {
    // Button: bottom of the shop column.
    const x0 = LAYOUT.shop.x + 16;
    const w = LAYOUT.shop.w - 32;
    const h = 56;
    const box = this.add.container(x0, LAYOUT.height - h - 16);
    const glow = this.add.graphics();
    const bg = this.add.rectangle(0, 0, w, h, COLOR.rings).setOrigin(0).setStrokeStyle(2, TIER_COLORS[1])
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (p.leftButtonDown() && canSmelt(this.sim)) this.smeltOpen = true;
      });
    const text = this.add.text(w / 2, h / 2, '', { ...FONT, fontSize: '14px', align: 'center' }).setOrigin(0.5);
    box.add([glow, bg, text]);
    this.smeltBtn = { box, glow, text };

    // Blueprint: "Restore last layout", just above the Smelt Down button, after a Smelt Down.
    const bh = 46;
    const bpBox = this.add.container(x0, LAYOUT.height - h - 16 - bh - 10).setVisible(false);
    const bpBg = this.add.rectangle(0, 0, w, bh, COLOR.rings).setOrigin(0).setStrokeStyle(2, SMELTER_COLOR)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        const placed = restoreBlueprint(this.sim);
        if (placed.length === 0) return;
        console.log(`blueprint: restored smelters on slots ${placed.join(', ')}`);
        void this.save();
      });
    const bpText = this.add.text(w / 2, bh / 2, '', { ...FONT, fontSize: '14px', align: 'center' }).setOrigin(0.5);
    bpBox.add([bpBg, bpText]);
    this.blueprintBtn = { box: bpBox, text: bpText };

    // Confirm dialog
    const dw = 480;
    const dh = 360;
    const x = (LAYOUT.width - dw) / 2;
    const y = (LAYOUT.height - dh) / 2;
    const root = this.add.container(0, 0).setDepth(30).setVisible(false);
    const dim = this.add.rectangle(0, 0, LAYOUT.width, LAYOUT.height, COLOR.background, 0.8).setOrigin(0).setInteractive();
    const panel = this.add.rectangle(x, y, dw, dh, COLOR.rings).setOrigin(0).setStrokeStyle(2, TIER_COLORS[1]);
    const title = this.add.text(LAYOUT.width / 2, y + 20, 'Smelt Down?', { ...FONT, fontSize: '22px', color: TIER_CSS[1] }).setOrigin(0.5, 0);
    const body = this.add.text(x + 28, y + 62, '', { ...FONT, fontSize: '14px', lineSpacing: 5 });
    const bw = 170;
    const mkBtn = (bx: number, label: string, color: number, onClick: () => void) => {
      const r = this.add.rectangle(bx, y + dh - 60, bw, 40, color).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => { if (p.leftButtonDown()) onClick(); });
      const l = this.add.text(bx + bw / 2, y + dh - 40, label, { ...FONT, fontSize: '16px' }).setOrigin(0.5);
      return [r, l];
    };
    const cancel = mkBtn(LAYOUT.width / 2 - bw - 10, 'Cancel', BTN, () => { this.smeltOpen = false; });
    const confirm = mkBtn(LAYOUT.width / 2 + 10, 'Smelt Down', TIER_COLORS[1], () => {
      this.smeltOpen = false;
      if (!smeltDown(this.sim)) return;
      this.replaceSim(this.sim); // rebuild smelter and Compactor objects for the reset machines
      const s = this.sim;
      console.log(`smelt down: Cores ${s.cores}, Depth ${s.depth}, belt cap ${beltCap(s)}, diamonds sold ${s.diamondsSold}`);
      void this.save();
    });
    root.add([dim, panel, title, body, ...cancel, ...confirm]);
    this.smeltUi = { root, body };
  }

  /** Smelt Down button and confirm dialog. Returns true while the dialog is up (the game pauses). */
  private updateSmelt(): boolean {
    const s = this.sim;
    // D1 hides Smelt Down and its blueprint button (legacy.smeltDown).
    const shown = s.settings.legacy.smeltDown;
    this.smeltBtn.box.setVisible(shown);
    if (!shown) {
      this.blueprintBtn.box.setVisible(false);
      this.smeltOpen = false;
      this.smeltUi.root.setVisible(false);
      return false;
    }
    const ok = canSmelt(s);
    const need = smeltThreshold(s);
    const w = LAYOUT.shop.w - 32;
    this.smeltBtn.text.setText(`SMELT DOWN\n${formatNumber(s.diamondsSoldRun)} / ${formatNumber(need)} diamonds this run`);
    this.smeltBtn.box.setAlpha(ok ? 1 : 0.4);
    this.smeltBtn.glow.clear();
    if (ok) this.smeltBtn.glow.lineStyle(8, TIER_COLORS[1], 0.25 + 0.15 * Math.sin(this.time.now / 250)).strokeRoundedRect(-3, -3, w + 6, 62, 6);
    if (!ok) this.smeltOpen = false;
    const missing = blueprintMissing(s);
    this.blueprintBtn.box.setVisible(missing.length > 0);
    if (missing.length > 0) {
      const free = s.smelters.filter((m) => m.slot === null).length;
      const buyN = Math.max(0, missing.length - free);
      const cost = buyN > 0 ? quote(s, 'smelters', 1).cost : 0;
      this.blueprintBtn.text.setText(`Restore last layout\n${missing.length} smelter${missing.length > 1 ? 's' : ''}` +
        (buyN > 0 ? `, next smelter ${formatNumber(cost)}` : ''));
      this.blueprintBtn.box.setAlpha(free > 0 || (buyN > 0 && s.coins >= cost && !isMaxed(s, 'smelters')) ? 1 : 0.4);
    }
    this.smeltUi.root.setVisible(this.smeltOpen);
    if (!this.smeltOpen) return false;
    const p = smeltPreview(s);
    const arrow = (a: number, b: number) => (a === b ? `${a} (max)` : `${a} → ${b}`);
    this.smeltUi.body.setText([
      'Resets: coins, upgrades, smelters, Compactors, cards.',
      `Keeps:  diamonds sold (${formatNumber(s.diamondsSold)}), Factory Lv ${factoryLevel(s)},`,
      `        tier unlocks up to ${TIER_NAMES[p.tierCap[1]]}, your smelter layout, charms,`,
      `        Seals (${formatNumber(s.seals)}) and Seal upgrades.`,
      '',
      'Rewards:',
      `  Cores      ${arrow(p.cores[0], p.cores[1])}  (each: Vault +${Math.round(s.settings.coreBonus * 100)}%, miners +${Math.round(s.settings.coreMinerRate * 100)}%)`,
      `  Belt cap   ${arrow(p.beltCap[0], p.beltCap[1])} slots/s`,
      `  Depth      ${arrow(p.depth[0], p.depth[1])}  (miners drop ${TIER_NAMES[p.minerTier[1]]})`,
      '',
      'Then pick a vein for the new run: Rich, Wide or Strange.',
    ]);
    return true;
  }

  private updateProgress(): void {
    const s = this.sim;
    const p = milestoneProgress(s);
    this.progress.text.setText(`Factory Lv ${factoryLevel(s)} · next card ${formatNumber(p.to)}`);
    const g = this.progress.bar;
    g.clear();
    g.fillStyle(COLOR.belt).fillRoundedRect(PROG.x, 24, PROG.w, 6, 3);
    if (p.frac > 0.02) g.fillStyle(TIER_COLORS[2]).fillRoundedRect(PROG.x, 24, Math.max(6, PROG.w * p.frac), 6, 3);
  }

  /** Test panel: swap in a loaded snapshot. Smelter objects are rebuilt to match its smelters. */
  replaceSim(next: SimState): void {
    for (const r of this.smelterObjs) r.destroy();
    this.smelterObjs = [];
    this.smelterDragged = [];
    this.dragging = null;
    this.armStart.clear();
    this.smeltStart.clear();
    for (const o of this.compObjs) { o.box.destroy(); o.label.destroy(); }
    this.compObjs = [];
    this.compDragging = null;
    this.sim = next;
    this.popStart = new Array(next.slots.length).fill(-Infinity);
    this.updateSparkConfig();
  }

  /** Test panel: a settings value changed. The sim reads it on its next tick; only cached visuals need a refresh. */
  onSettingChanged(path: string): void {
    if (path.startsWith('juice.')) this.updateSparkConfig();
  }

  private updateSparkConfig(): void {
    const j = this.sim.settings.juice;
    this.sparks.updateConfig({
      speed: { min: j.sparkSpeed * 0.4, max: j.sparkSpeed },
      angle: { min: 0, max: 360 },
      lifespan: j.sparkLifeMs,
      scale: { start: 1, end: 0 },
      emitting: false,
    });
  }

  private makeSmelterObj(index: number): Phaser.GameObjects.Rectangle {
    const sm = LAYOUT.smelter;
    const r = this.world(this.add.rectangle(0, 0, sm.w, sm.h, SMELTER_COLOR, 0.14)
      .setStrokeStyle(2, SMELTER_COLOR).setDepth(2)
      .setInteractive({ useHandCursor: true, draggable: true }));
    r.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.smelterDragged[index] = false;
      if (p.rightButtonDown() && this.sim.smelters[index].slot !== null) {
        removeSmelter(this.sim, index);
        void this.save();
      }
    });
    // A click (no drag) cycles the recipe: iron, copper, ... up to the tier below the cap.
    r.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (p.button !== 0 || this.smelterDragged[index]) return;
      if (!cycleSmelterTier(this.sim, index)) return;
      const t = this.sim.smelters[index].tier;
      console.log(`smelter ${index}: ${this.sim.settings.smelter.batch} ${TIER_NAMES[t]} → 1 ${TIER_NAMES[smelterOutput(t)]}`);
      void this.save();
    });
    r.on('dragstart', (p: Phaser.Input.Pointer) => {
      if (p.rightButtonDown()) return;
      this.smelterDragged[index] = true;
      const origin = this.sim.smelters[index].slot;
      removeSmelter(this.sim, index);
      this.dragging = { index, origin };
      r.setDepth(5);
    });
    r.on('drag', (p: Phaser.Input.Pointer) => {
      if (this.dragging?.index === index) { const w = this.toWorld(p.x, p.y); r.setPosition(w.x, w.y); }
    });
    r.on('dragend', (p: Phaser.Input.Pointer) => {
      if (this.dragging?.index !== index) return;
      const { origin } = this.dragging;
      this.dragging = null;
      r.setDepth(2);
      const wp = this.toWorld(p.x, p.y);
      const slot = this.slotUnder(wp.x, wp.y);
      const t = LAYOUT.tray;
      if (slot !== null && canPlaceSmelter(this.sim, index, slot)) placeSmelter(this.sim, index, slot);
      else if (wp.x >= t.x && wp.x <= t.x + t.w) { void this.save(); return; } // dropped in the tray: stays there
      else if (origin !== null) placeSmelter(this.sim, index, origin); // invalid drop: snap back
      void this.save();
    });
    return r;
  }

  /** The belt slot under a point: on the belt (with some slack) or in the smelter column right of it; else null. */
  private slotUnder(x: number, y: number): number | null {
    const slack = 24;
    if (x < LAYOUT.beltX - slack || x > LAYOUT.smelter.x + LAYOUT.smelter.w) return null;
    const i = Math.floor((y - LAYOUT.slotY0) / LAYOUT.slotH);
    return i >= 0 && i < this.sim.slots.length ? i : null;
  }

  private syncSmelters(): void {
    const s = this.sim;
    while (this.smelterObjs.length < s.smelters.length) this.smelterObjs.push(this.makeSmelterObj(this.smelterObjs.length));
    while (this.smelterObjs.length > s.smelters.length) this.smelterObjs.pop()!.destroy();
    const t = LAYOUT.tray;
    const sm = LAYOUT.smelter;
    let k = 0;
    s.smelters.forEach((m, i) => {
      const r = this.smelterObjs[i];
      // A busy furnace glows; a smelter whose output tier isn't unlocked yet is dimmed.
      const idle = smelterOutput(m.tier) > s.tierCap;
      const glow = m.busy ? 0.25 + 0.15 * Math.sin(this.visualNow / 90) : 0.14;
      r.setFillStyle(m.busy ? FURNACE : SMELTER_COLOR, glow).setStrokeStyle(2, m.busy ? FURNACE : SMELTER_COLOR)
        .setAlpha(idle ? 0.5 : 1);
      if (this.dragging?.index === i) return;
      if (m.slot !== null) r.setPosition(sm.x + sm.w / 2, slotTop(m.slot) + LAYOUT.slotH / 2);
      else r.setPosition(t.x + t.w / 2, 100 + k++ * TRAY_STEP);
    });
    this.trayText.setText(`${k} in tray`);
  }

  /**
   * A smelter's contents, drawn over its box at (cx, cy): its bin as `batch` pips of the recipe tier (filled for each
   * item loaded), an arrow, the tier it makes (bright when a finished item waits), and the furnace progress under it.
   * Placed smelters also get their arm (M17): from the box's left edge to the belt, reaching out on each grab or
   * set-down and folding back over juice.arm.ms.
   */
  private drawSmelter(g: Phaser.GameObjects.Graphics, m: Smelter, cx: number, cy: number, now: number): void {
    const st = this.sim.settings;
    const a = st.juice.arm;
    const sm = LAYOUT.smelter;
    const t0 = this.smeltStart.get(m.slot ?? -1);
    const age = t0 === undefined ? 1 : (now - t0) / a.squashMs;
    const k = age >= 0 && age < 1 ? 1 + Math.sin(Math.PI * age) * (a.squash - 1) : 1;
    const left = cx - sm.w / 2;
    const n = st.smelter.batch;
    for (let i = 0; i < n; i++) {
      const px = left + 10 + i * (a.pip + 3);
      g.fillStyle(TIER_COLORS[m.tier], i < m.bin ? 1 : 0.22).fillPoints(shapeAt(m.tier, px, cy - 1, a.pip, a.pip), true);
    }
    const ax = left + 12 + n * (a.pip + 3);
    g.lineStyle(1.5, COLOR.dim).lineBetween(ax - 4, cy - 4, ax, cy - 1).lineBetween(ax, cy - 1, ax - 4, cy + 2);
    const out = m.ready[0] ?? smelterOutput(m.tier);
    if (out < TIER_COLORS.length) {
      const ox = ax + 12 + a.out / 2;
      g.fillStyle(TIER_COLORS[out], m.ready.length > 0 ? 1 : 0.35).fillPoints(shapeAt(out, ox, cy - 1, a.out * k, a.out * k), true);
      // More than one finished item waiting: small dots under it.
      for (let i = 1; i < m.ready.length; i++) g.fillStyle(TIER_COLORS[m.ready[i]]).fillCircle(ox + 8 + i * 4, cy + 5, 1.5);
    }
    if (m.busy) g.fillStyle(FURNACE).fillRect(left + 4, cy + sm.h / 2 - 5, (sm.w - 8) * Math.min(1, m.progress), 2);
    if (m.slot === null) return;

    // The arm: shoulder at the box's left edge, gripper over the belt centre at full reach.
    const sx = left;
    const bx = LAYOUT.beltX + LAYOUT.beltW / 2;
    const ev = this.armStart.get(m.slot);
    const p = ev ? (now - ev.at) / a.ms : 1;
    // A grab starts at full reach and folds back; a set-down reaches out and back.
    const reach = ev && p >= 0 && p < 1 ? (ev.kind === 'in' ? 1 - p : Math.sin(Math.PI * p)) : 0;
    const rest = sx - 10;
    const tipX = rest + (bx - rest) * reach;
    const elbowX = (sx + tipX) / 2;
    const elbowY = cy - a.lift * (0.4 + 0.6 * reach);
    g.lineStyle(a.width, COLOR.dim).lineBetween(sx, cy, elbowX, elbowY).lineBetween(elbowX, elbowY, tipX, cy - 2);
    g.fillStyle(COLOR.text).fillCircle(sx, cy, a.joint).fillCircle(elbowX, elbowY, a.joint);
    g.lineStyle(2, COLOR.text).lineBetween(tipX - 3, cy - 6, tipX - 3, cy + 2).lineBetween(tipX + 3, cy - 6, tipX + 3, cy + 2);
    // A grabbed item rides in the gripper on the way back.
    if (ev && ev.kind === 'in' && p >= 0 && p < 1) {
      const size = st.look.tierSizePx[Math.min(ev.tier, st.look.tierSizePx.length - 1)] * (1 - 0.4 * p);
      g.fillStyle(TIER_COLORS[ev.tier]).fillPoints(shapeAt(ev.tier, tipX, cy - 2, size, size), true);
    }
  }

  private makeCompObj(index: number) {
    const box = this.world(this.add.rectangle(0, 0, LAYOUT.machine.w + 20, LAYOUT.machine.h, COMP_COLOR, 0.2)
      .setStrokeStyle(2, COMP_COLOR).setDepth(2)
      .setInteractive({ useHandCursor: true, draggable: true }));
    const label = this.world(this.add.text(0, 0, '', { ...FONT, fontSize: '11px' }).setOrigin(0.5).setDepth(2));
    const obj = { box, label, dragged: false };
    box.on('pointerdown', (p: Phaser.Input.Pointer) => {
      obj.dragged = false;
      if (p.rightButtonDown() && this.sim.compactors[index].slot !== null) {
        removeCompactor(this.sim, index);
        void this.save();
      }
    });
    // A click (no drag) cycles the tier it absorbs.
    box.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (p.button !== 0 || obj.dragged) return;
      if (cycleCompactorTier(this.sim, index)) void this.save();
    });
    box.on('dragstart', (p: Phaser.Input.Pointer) => {
      if (p.rightButtonDown()) return;
      obj.dragged = true;
      const origin = this.sim.compactors[index].slot;
      removeCompactor(this.sim, index);
      this.compDragging = { index, origin };
      box.setDepth(5);
      label.setDepth(5);
    });
    box.on('drag', (p: Phaser.Input.Pointer) => {
      if (this.compDragging?.index === index) { const w = this.toWorld(p.x, p.y); box.setPosition(w.x, w.y); }
    });
    box.on('dragend', (p: Phaser.Input.Pointer) => {
      if (this.compDragging?.index !== index) return;
      const { origin } = this.compDragging;
      this.compDragging = null;
      box.setDepth(2);
      label.setDepth(2);
      const wp = this.toWorld(p.x, p.y);
      const slot = this.slotUnder(wp.x, wp.y);
      const t = LAYOUT.tray;
      if (slot !== null && canPlaceCompactor(this.sim, index, slot)) placeCompactor(this.sim, index, slot);
      else if (wp.x >= t.x && wp.x <= t.x + t.w) return;
      else if (origin !== null) placeCompactor(this.sim, index, origin);
      void this.save();
    });
    return obj;
  }

  private syncCompactors(): void {
    const s = this.sim;
    while (this.compObjs.length < s.compactors.length) this.compObjs.push(this.makeCompObj(this.compObjs.length));
    while (this.compObjs.length > s.compactors.length) {
      const o = this.compObjs.pop()!;
      o.box.destroy();
      o.label.destroy();
    }
    this.compTitle.setVisible(s.compactors.length > 0);
    const t = LAYOUT.tray;
    const need = compactorNeed(s);
    let k = 0;
    s.compactors.forEach((c, i) => {
      const o = this.compObjs[i];
      if (this.compDragging?.index !== i) {
        if (c.slot !== null) o.box.setPosition(LAYOUT.beltX + LAYOUT.beltW / 2, slotTop(c.slot) + LAYOUT.slotH / 2);
        else o.box.setPosition(t.x + t.w / 2, COMP_TRAY_Y + 34 + k++ * (LAYOUT.machine.h + 8));
      }
      const idle = compactorOutput(s, c.tier) > s.tierCap;
      o.box.setAlpha(idle ? 0.5 : 1);
      o.label.setPosition(o.box.x, o.box.y);
      o.label.setText(`${TIER_NAMES[c.tier]} ${c.count}/${need}`);
    });
  }

  /** Sound, pitch chain, sparks and squash for the merges since last frame. */
  private playPops(): void {
    const s = this.sim;
    const j = s.settings.juice;
    const now = this.visualNow;
    this.updateRush(s.popEvents.length + s.smeltEvents.length);
    let chains = 0;
    for (let e = 0; e < s.popEvents.length; e++) {
      const ev = s.popEvents[e];
      // Rush: chained sparks run from the last pop to this one (a few per frame).
      if (this.rush && e > 0 && chains < s.settings.rush.maxChainsPerFrame) {
        chains++;
        this.chainSparks(s.popEvents[e - 1].slot, ev.slot, ev.tier);
      }
      const realNow = performance.now();
      this.popChain = realNow - this.lastPopMs > j.pitchResetMs ? 0 : this.popChain + 1;
      this.lastPopMs = realNow;
      const semis = Math.min(this.popChain * j.semitonesPerMerge, j.maxSemitones);
      this.popStart[ev.slot] = now;
      this.juice.popBurst(ev.slot, ev.tier);
      if (this.popChain > 0 && !this.prefs.reduceMotion) this.juice.chainRing(ev.slot, ev.tier, this.popChain, now);
      const hz = j.popBaseHz * Math.pow(2, semis / 12);
      // At high game speed many merges land in one frame: only the last few make a sound.
      const audible = s.popEvents.length - e <= j.maxSoundsPerFrame;
      console.log(`pop: chain ${this.popChain}, +${semis} semitones, ${hz.toFixed(1)} Hz${audible ? '' : ' (muted, same frame)'}`);
      if (audible) this.popSound(hz);
    }
    s.popEvents.length = 0;
    // Smelters (M17): each finished batch squashes the box, throws sparks of the new tier from it and plays the
    // pop sound on the same rising pitch chain as pops. Arm moves only start the arm animation.
    const a = j.arm;
    for (let e = 0; e < s.smeltEvents.length; e++) {
      const ev = s.smeltEvents[e];
      const realNow = performance.now();
      this.popChain = realNow - this.lastPopMs > j.pitchResetMs ? 0 : this.popChain + 1;
      this.lastPopMs = realNow;
      const semis = Math.min(this.popChain * j.semitonesPerMerge, j.maxSemitones);
      this.smeltStart.set(ev.slot, now);
      const cx = LAYOUT.smelter.x + LAYOUT.smelter.w / 2;
      const cy = slotTop(ev.slot) + LAYOUT.slotH / 2;
      this.sparks.particleTint = TIER_COLORS[ev.tier];
      this.sparks.emitParticleAt(cx, cy, a.sparks + (j.sparks[ev.tier] ?? 0));
      const hz = j.popBaseHz * Math.pow(2, semis / 12);
      if (s.smeltEvents.length - e <= j.maxSoundsPerFrame) this.popSound(hz);
    }
    s.smeltEvents.length = 0;
    for (const ev of s.armEvents) this.armStart.set(ev.slot, { at: now, kind: ev.kind, tier: ev.tier });
    s.armEvents.length = 0;
    // Prism Charge bonuses and Vault sales (M14b). Reduce motion: no fountain.
    for (const ev of s.chargeEvents) this.juice.chargeBurst(ev.slot);
    s.chargeEvents.length = 0;
    if (!this.prefs.reduceMotion) this.juice.sales(s.saleEvents, now);
    s.saleEvents.length = 0;
  }

  /**
   * Rush mode (M13): above rush.popsPerSecond pops per real second, gems render as a glowing stream with
   * chained sparks. Off with reduce motion, and off while the frame rate is below rush.minFps.
   */
  private updateRush(pops: number): void {
    const r = this.sim.settings.rush;
    const now = performance.now();
    for (let k = 0; k < pops; k++) this.popTimes.push(now);
    while (this.popTimes.length > 0 && now - this.popTimes[0] > r.windowMs) this.popTimes.shift();
    const rate = (this.popTimes.length * 1000) / r.windowMs;
    const fpsOk = this.game.loop.actualFps >= r.minFps;
    const on = rate > r.popsPerSecond && !this.prefs.reduceMotion && fpsOk;
    if (on !== this.rush) {
      console.log(`rush: ${on ? 'on' : 'off'} (${rate.toFixed(0)} pops/s, ${this.game.loop.actualFps.toFixed(0)} FPS` +
        `${this.prefs.reduceMotion ? ', reduce motion' : ''})`);
      this.rush = on;
    }
  }

  /** A short line of sparks between two pop slots. */
  private chainSparks(from: number, to: number, tier: Tier): void {
    const n = this.sim.settings.rush.chainSparks;
    const x = LAYOUT.beltX + LAYOUT.beltW / 2;
    const y0 = slotTop(from) + LAYOUT.slotH / 2;
    const y1 = slotTop(to) + LAYOUT.slotH / 2;
    this.sparks.particleTint = TIER_COLORS[tier];
    for (let k = 1; k <= n; k++) this.sparks.emitParticleAt(x, y0 + ((y1 - y0) * k) / (n + 1), 1);
  }

  /**
   * Diamond Moment (M11): the pop sound jumps +5 semitones; unless reduce motion is on, 1.2 s of visual slow
   * motion (the sim keeps its speed) and an expanding light ring from the Vault.
   */
  private playMoments(): void {
    const s = this.sim;
    if (s.diamondMoments.length === 0) return;
    const m = s.diamondMoments[s.diamondMoments.length - 1]; // several in one frame: one moment
    s.diamondMoments.length = 0;
    const j = s.settings.juice;
    const dm = s.settings.diamondMoment;
    const chain = performance.now() - this.lastPopMs > j.pitchResetMs ? 0 : this.popChain;
    const semis = Math.min(chain * j.semitonesPerMerge, j.maxSemitones) + dm.semitones;
    const hz = j.popBaseHz * Math.pow(2, semis / 12);
    const text = m.threshold !== null ? `${withCommas(m.threshold)} diamonds sold!` : 'First diamond!';
    console.log(`diamond moment: ${text} (sold ${m.diamondsSold}), +${semis} semitones, ${hz.toFixed(1)} Hz, ` +
      `${this.prefs.reduceMotion ? 'reduce motion: sound only' : 'slow motion + ring'}`);
    this.popSound(hz);
    if (!this.prefs.reduceMotion) this.moment = { start: performance.now(), text };
  }

  private endMoment(): void {
    this.moment = null;
    this.momentGfx.clear();
    this.momentText.setVisible(false);
    this.sparks.timeScale = 1;
  }

  /** Visual time scale now: slowMoScale through most of the moment, easing back to 1 at its end. */
  private visualScale(): number {
    // D1: a Drill part landing plays in slow motion.
    if (performance.now() < this.drillSlowUntil) return this.sim.settings.drill.look.slowMoScale;
    if (!this.moment) return 1;
    const dm = this.sim.settings.diamondMoment;
    const p = (performance.now() - this.moment.start) / dm.slowMoMs;
    if (p >= 1) return 1;
    const ease = p < 0.7 ? 0 : (p - 0.7) / 0.3;
    return dm.slowMoScale + (1 - dm.slowMoScale) * ease * ease;
  }

  private drawMoment(): void {
    const g = this.momentGfx;
    g.clear();
    if (!this.moment) return;
    const dm = this.sim.settings.diamondMoment;
    const p = (performance.now() - this.moment.start) / dm.slowMoMs;
    if (p >= 1) { this.endMoment(); return; }
    const v = LAYOUT.vault;
    const cx = v.x + v.w / 2;
    const cy = v.y + v.h / 2;
    const r = dm.ringRadius * (1 - Math.pow(1 - p, 3));
    const a = 1 - p;
    // A soft light ring: a wide faint band, then the bright edge.
    g.fillStyle(COLOR.text, 0.12 * a).fillRect(-LAYOUT.width, -LAYOUT.height, LAYOUT.width * 3, LAYOUT.height * 3);
    g.lineStyle(dm.ringWidth * 4, TIER_COLORS[4], 0.18 * a).strokeCircle(cx, cy, r);
    g.lineStyle(dm.ringWidth * 2, TIER_COLORS[4], 0.4 * a).strokeCircle(cx, cy, r);
    g.lineStyle(dm.ringWidth, COLOR.text, 0.9 * a).strokeCircle(cx, cy, r);
    this.momentText.setText(this.moment.text).setVisible(true)
      .setAlpha(Math.min(1, a * 2)).setScale(1 + 0.15 * (1 - Math.pow(1 - p, 2)));
  }

  /** Top bar (D1): "Depth 1,234 m · Granite" and a thin bar for the current layer, in its colour. */
  private updateDepth(): void {
    const s = this.sim;
    const d = s.drill.depth;
    const layer = currentLayer(s);
    this.depthText.setText(`${d < 1000 ? d.toFixed(1) : withCommas(d)} m`);
    this.layerText.setText(layer.name).setColor(layerCss(layer.color));
    const g = this.depthBar;
    g.clear();
    if (s.settings.legacy.goalCounter) return;
    g.fillStyle(COLOR.belt).fillRoundedRect(DEPTH.x, 25, DEPTH.w, 6, 3);
    const w = DEPTH.w * layerProgress(s);
    if (w > 1) g.fillStyle(layerColor(layer.color)).fillRoundedRect(DEPTH.x, 25, Math.max(6, w), 6, 3);
  }

  /** Top bar coins: a gold coin, the amount (centred) and the rate just right of it. */
  private updateCoins(): void {
    const s = this.sim;
    this.coinsText.setText(formatNumber(s.coins));
    const half = this.coinsText.width / 2;
    const cy = LAYOUT.topBarH / 2;
    this.rateText.setText(`+${formatNumber(coinsPerSecond(s) * s.gameSpeed)}/s`).setX(LAYOUT.width / 2 + half + 8);
    const g = this.coinIcon;
    const cx = LAYOUT.width / 2 - half - 14;
    g.clear();
    g.fillStyle(TIER_COLORS[2]).fillCircle(cx, cy, 8);
    g.lineStyle(1.5, FURNACE, 0.9).strokeCircle(cx, cy, 5);
  }

  /** A part lands on the Drill (D1): a low metallic clank, well under the pop. */
  private clankSound(): void {
    const ctx = (this.sound as Phaser.Sound.WebAudioSoundManager).context;
    const l = this.sim.settings.drill.look;
    console.log(`drill: clank ${l.clankHz} Hz`);
    if (!ctx || ctx.state !== 'running' || this.prefs.muted || this.prefs.volume <= 0) return;
    const t0 = ctx.currentTime;
    const dur = l.clankMs / 1000;
    for (const [type, mul, vol] of [['square', 1, 0.12], ['triangle', 2.7, 0.18]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(l.clankHz * mul, t0);
      osc.frequency.exponentialRampToValueAtTime(l.clankHz * mul * 0.6, t0 + dur);
      gain.gain.setValueAtTime(vol * this.prefs.volume, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur);
    }
  }

  private popSound(hz: number): void {
    const ctx = (this.sound as Phaser.Sound.WebAudioSoundManager).context;
    if (!ctx || ctx.state !== 'running' || this.prefs.muted || this.prefs.volume <= 0) return;
    const j = this.sim.settings.juice;
    const t0 = ctx.currentTime;
    const dur = j.popSoundMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * 1.5, t0);
    osc.frequency.exponentialRampToValueAtTime(hz, t0 + dur * 0.4);
    gain.gain.setValueAtTime(j.popVolume * this.prefs.volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  }

  update(_time: number, deltaMs: number): void {
    const s = this.sim;
    // A card overlay pauses the game until a card is picked.
    const picking = this.updateCards();
    const smelting = this.updateSmelt() || this.updateVeins();
    // The Mac slept or the window stalled: pay the gap instead of dropping it.
    const now = Date.now();
    const gap = (now - this.lastWallMs) / 1000;
    this.lastWallMs = now;
    if (gap >= s.settings.offline.gapSeconds && !this.paused) {
      const how = resumeAfterGap(s, gap);
      console.log(`gap: ${formatDuration(gap)} → ${how}`);
      if (how === 'offline') void this.save();
    } else if (!this.paused && !picking && !smelting) advance(s, deltaMs / 1000);
    if (this.stressFill && this.stressTiers) s.slots.forEach((t, i) => { if (t === null) s.slots[i] = (i % s.settings.tierValues.length) as Tier; });
    else if (this.stressFill) fillEmpty(s);
    const scale = this.visualScale();
    this.visualNow += deltaMs * scale;
    this.sparks.timeScale = scale;
    this.juice.settings = s.settings;
    this.juice.timeScale = scale;
    this.playPops();
    this.playMoments();
    this.drawMoment();
    this.syncSmelters();
    this.syncCompactors();
    this.updateZoom();
    this.draw();
    this.juice.draw(s, this.visualNow, this.prefs.reduceMotion);

    this.updateCoins();
    this.goalTextObj.setText(goalText(s.diamondsSold, s.settings.goalDiamonds));
    this.updateDepth();
    this.drillUi.update(this.time.now);

    this.updateShop();
    this.updateHeap();
    this.updateProgress();
    this.updateCharmLine();
    this.nuggetUi?.update(this.time.now, this.prefs.reduceMotion);
    this.ordersUi?.update(this.time.now, this.prefs.reduceMotion);
    this.guide.update(this.time.now, (step) => this.guideTarget(step), this.shopTab, picking || smelting || s.pendingOffline !== null,
      this.prefs.reduceMotion);
    this.muteText.setText(this.prefs.muted ? 'Sound off' : 'Sound on');
    this.motionText.setText(this.prefs.reduceMotion ? 'Motion reduced' : 'Motion on');

    this.autosaveMs += deltaMs;
    if (this.autosaveMs >= s.settings.save.autosaveSeconds * 1000) void this.save();

    this.panel?.update();
  }

  /** Dev only: fill the belt with 6 miners, then log the 10 s FPS average and item count. */
  private runFpsTest(): void {
    const s = this.sim;
    s.coins = Number.MAX_SAFE_INTEGER;
    while (buyMiner(s));
    s.coins = 0;
    this.stressFill = true;
    // Worst case for the look (M12): every tier on the belt with bloom, and the top mastery outline on all.
    s.tierCap = s.settings.tierValues.length - 1;
    s.tierMerges.fill(s.settings.look.masteryThresholds[s.settings.look.masteryThresholds.length - 1]);
    this.stressTiers = true;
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
        console.log(`FPSTEST avgFps=${(frames / secs).toFixed(1)} seconds=${secs.toFixed(1)} minItems=${minItems} ` +
          `bloom=${s.settings.look.bloom > 0 ? 'on' : 'off'} tiers=${new Set(s.slots).size}`);
      });
    });
  }

  /** Average of actualFps over the last fpsAverageSeconds (dev/testing). */
  averageFps(): number {
    return this.panel?.averageFps() ?? 0;
  }

  /** Geode background (M12): redrawn only when the Smelt Down count changes (each one adds a ring). */
  private drawGeode(): void {
    const s = this.sim;
    if (this.ringsDrawn === s.smelts) return;
    this.ringsDrawn = s.smelts;
    const g = this.bgGfx;
    const r = s.settings.look.rings;
    g.clear();
    g.fillStyle(COLOR.background).fillRect(-LAYOUT.width, -LAYOUT.height, LAYOUT.width * 3, LAYOUT.height * 3);
    for (const ring of geodeRings(s.settings, s.smelts, GEODE.x, GEODE.y)) {
      g.fillStyle(ring.fill).fillPoints(ring.points, true);
      if (ring.hue !== null) {
        g.fillStyle(ring.hue, r.hueAlpha).fillPoints(ring.points, true);
        g.lineStyle(2, ring.hue, 0.6).strokePoints(ring.points, true);
      } else {
        g.lineStyle(1, COLOR.rails, 0.35).strokePoints(ring.points, true);
      }
    }
    console.log(`geode: ${s.smelts} Smelt Down ring${s.smelts === 1 ? '' : 's'}`);
  }

  private draw(): void {
    const g = this.gfx;
    const s = this.sim;
    const n = s.slots.length;
    g.clear();
    this.drawGeode();

    // Belt: dark track, slot lines, rails either side.
    const top = slotTop(0);
    const bottom = slotTop(n);
    g.fillStyle(COLOR.belt);
    g.fillRect(LAYOUT.beltX, top, LAYOUT.beltW, bottom - top);
    // Tread marks that roll down with the items (one per slot, shifted by the part of a tick done).
    const tread = Math.min(1, Math.max(0, s.acc)) * LAYOUT.slotH;
    const bx0 = LAYOUT.beltX;
    const bx1 = LAYOUT.beltX + LAYOUT.beltW;
    g.lineStyle(1, COLOR.rails, 0.55);
    for (let i = 0; i < n; i++) {
      const y = slotTop(i) + tread;
      g.lineBetween(bx0 + 3, y, bx0 + LAYOUT.beltW / 2, y + 4);
      g.lineBetween(bx1 - 3, y, bx1 - LAYOUT.beltW / 2, y + 4);
    }
    // Rails with a highlight edge.
    g.lineStyle(4, COLOR.rails);
    g.lineBetween(bx0 - 2, top, bx0 - 2, bottom);
    g.lineBetween(bx1 + 2, top, bx1 + 2, bottom);
    g.lineStyle(1, COLOR.dim, 0.35);
    g.lineBetween(bx0 - 3.5, top, bx0 - 3.5, bottom);
    g.lineBetween(bx1 + 0.5, top, bx1 + 0.5, bottom);

    // The Vault is gone (D1): the Drill's bay is drawn by DrillUi.

    // Miners: body + progress bar; brighter when holding an item.
    for (const m of s.miners) {
      const y = slotTop(m.slot);
      const holding = m.progress >= 1;
      g.fillStyle(holding ? COLOR.rails : COLOR.belt);
      g.fillRect(LAYOUT.miner.x, y, LAYOUT.miner.w, LAYOUT.slotH);
      g.lineStyle(1, COLOR.rails).strokeRect(LAYOUT.miner.x, y, LAYOUT.miner.w, LAYOUT.slotH);
      g.fillStyle(COLOR.dim);
      g.fillRect(LAYOUT.miner.x + 4, y + LAYOUT.slotH - 6, (LAYOUT.miner.w - 8) * Math.min(1, m.progress), 3);
    }

    // Rocks (M13): lumps across the belt. Machines can't go here; items roll over them.
    for (const slot of s.rocks) this.drawRock(g, LAYOUT.beltX + LAYOUT.beltW / 2, slotTop(slot) + LAYOUT.slotH / 2, 1, slot);

    // Tray background
    const tr = LAYOUT.tray;
    g.fillStyle(COLOR.rings, 0.85);
    g.fillRect(tr.x, slotTop(0), tr.w, (s.compactors.length > 0 ? COMP_TRAY_Y + 100 : COMP_TRAY_Y - 10) - slotTop(0));

    // Items, sliding from the slot above when they moved last tick; squash-and-pop after a merge.
    // Each tier has its own silhouette and a soft bloom that grows with the tier (M12).
    const ig = this.itemGfx;
    const gg = this.glowGfx;
    ig.clear();
    gg.clear();
    const j = s.settings.juice;
    const look = s.settings.look;
    const bloom = look.bloom > 0;
    const now = this.visualNow;
    const frac = Math.min(1, Math.max(0, s.acc));
    const mastery = TIER_COLORS.map((_, t) => masteryLevel(s, t));
    // Rush (M13): a glowing stream joins neighbouring gems down the belt.
    if (this.rush) {
      const r = s.settings.rush;
      const cx = LAYOUT.beltX + LAYOUT.beltW / 2;
      const yAt = (i: number) => slotTop(i) + LAYOUT.slotH / 2 + (s.moved[i] ? (frac - 1) * LAYOUT.slotH : 0);
      for (let i = 0; i < n - 1; i++) {
        const a = s.slots[i];
        const b = s.slots[i + 1];
        if (a === null || b === null) continue;
        gg.lineStyle(r.streamWidth, TIER_COLORS[Math.max(a, b)], r.streamAlpha).lineBetween(cx, yAt(i), cx, yAt(i + 1));
      }
    }
    const outline = [COLOR.dim, COLOR.text, COLOR.accent];
    for (let i = 0; i < n; i++) {
      const t = s.slots[i];
      if (t === null) continue;
      const size = look.tierSizePx[Math.min(t, look.tierSizePx.length - 1)];
      const offset = s.moved[i] ? (frac - 1) * LAYOUT.slotH : 0;
      const age = (now - this.popStart[i]) / j.popMs;
      const k = age >= 0 && age < 1 ? Math.sin(Math.PI * age) * (j.popScale - 1) : 0;
      const w = size * (1 + k);
      const h = size * (1 + k * 0.5);
      const cx = LAYOUT.beltX + LAYOUT.beltW / 2;
      const cy = slotTop(i) + LAYOUT.slotH / 2 + offset;
      const color = TIER_COLORS[t];
      const glow = look.glowPx[Math.min(t, look.glowPx.length - 1)];
      if (bloom && glow > 0) {
        for (let L = look.glowLayers; L >= 1; L--) {
          const grow = (2 * glow * L) / look.glowLayers;
          gg.fillStyle(color, look.glowAlpha).fillPoints(shapeAt(t, cx, cy, w + grow, h + grow), true);
        }
      }
      const pts = shapeAt(t, cx, cy, w, h);
      ig.fillStyle(color).fillPoints(pts, true);
      if (t === 0) ig.lineStyle(2, COLOR.background).strokePoints(pts, true); // iron: dark outline
      if (t === 4) {
        ig.lineStyle(1, COLOR.background, 0.45);
        for (const [a, b] of DIAMOND_FACETS) ig.lineBetween(cx + a.x * w, cy + a.y * h, cx + b.x * w, cy + b.y * h);
      }
      // Tier mastery: a new outline at 1K, 10K and 100K merges of this tier.
      const lv = mastery[t];
      if (lv > 0) {
        const px = look.masteryOutlinePx[lv - 1];
        ig.lineStyle(px, outline[lv - 1]).strokePoints(shapeAt(t, cx, cy, w + 2 + px * 2, h + 2 + px * 2), true);
        if (lv >= 3) ig.lineStyle(1, COLOR.accent, 0.45).strokePoints(shapeAt(t, cx, cy, w + 10, h + 10), true);
      }
    }

    // Smelters (M17): contents and arms, drawn where each box is now (tray, belt side or mid-drag).
    this.smelterGfx.clear();
    s.smelters.forEach((m, i) => {
      const r = this.smelterObjs[i];
      if (r) this.drawSmelter(this.smelterGfx, m, r.x, r.y, now);
    });
  }

  /** A rock: an irregular lump a little wider than the belt, stable per slot. */
  private drawRock(g: Phaser.GameObjects.Graphics, cx: number, cy: number, scale: number, seed: number): void {
    const pts = [];
    const k = 8;
    for (let i = 0; i < k; i++) {
      const a = (i / k) * Math.PI * 2;
      const r = (0.8 + 0.25 * hash01(seed * 13 + i)) * scale;
      pts.push({ x: cx + Math.cos(a) * 26 * r, y: cy + Math.sin(a) * 10 * r });
    }
    g.fillStyle(COLOR.rails).fillPoints(pts, true);
    g.lineStyle(1.5, COLOR.dim, 0.8).strokePoints(pts, true);
    g.fillStyle(COLOR.dim, 0.35).fillEllipse(cx - 6 * scale, cy - 3 * scale, 12 * scale, 4 * scale);
  }

  /** Vein choice (M13): after a Smelt Down, pick Rich, Wide or Strange. Each shows its rocks for this run. */
  private createVeins(): void {
    const cw = 240;
    const ch = 330;
    const gap = 24;
    const y = (LAYOUT.height - ch) / 2 + 20;
    const root = this.add.container(0, 0).setDepth(30).setVisible(false);
    const dim = this.add.rectangle(0, 0, LAYOUT.width, LAYOUT.height, COLOR.background, 0.85).setOrigin(0).setInteractive();
    const title = this.add.text(LAYOUT.width / 2, y - 60, 'Pick a vein for the new run', { ...FONT, fontSize: '24px' }).setOrigin(0.5, 0);
    root.add([dim, title]);
    const previews: Phaser.GameObjects.Graphics[] = [];
    const x0 = (LAYOUT.width - (VEIN_IDS.length * cw + (VEIN_IDS.length - 1) * gap)) / 2;
    VEIN_IDS.forEach((id, i) => {
      const x = x0 + i * (cw + gap);
      const bg = this.add.rectangle(x, y, cw, ch, COLOR.rings).setOrigin(0).setStrokeStyle(2, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerover', () => bg.setStrokeStyle(3, GLOW))
        .on('pointerout', () => bg.setStrokeStyle(2, COLOR.rails))
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown()) return;
          const cards = pickVein(this.sim, id as VeinId);
          if (!cards) return;
          bg.setStrokeStyle(2, COLOR.rails);
          console.log(`vein: ${id}, rocks ${this.sim.rocks.join(', ') || 'none'}` +
            (cards.length ? `, free cards ${cards.map((c) => CARD_TEXT[c].name).join(', ')}` : ''));
          void this.save();
        });
      const name = this.add.text(x + cw / 2, y + 22, VEIN_TEXT[id as VeinId].name, { ...FONT, fontSize: '20px', color: TIER_CSS[2] }).setOrigin(0.5, 0);
      const text = this.add.text(x + cw / 2, y + 62, VEIN_TEXT[id as VeinId].text(this.sim), {
        ...FONT, fontSize: '15px', align: 'center', wordWrap: { width: cw - 32 },
      }).setOrigin(0.5, 0);
      text.setData('vein', id);
      const g = this.add.graphics();
      previews.push(g);
      root.add([bg, name, text, g]);
    });
    this.veinUi = { root, previews };
  }

  /** Shows the vein overlay while a vein choice waits. Returns true while it is up (the game pauses). */
  private updateVeins(): boolean {
    const s = this.sim;
    const show = s.veinPending && !this.smeltOpen;
    if (show !== this.veinUi.root.visible) {
      this.veinUi.root.setVisible(show);
      if (show) this.drawVeinPreviews();
    }
    return show;
  }

  /** A small belt per vein with its rocks for this run (the run's rock seed is fixed, so it is exact). */
  private drawVeinPreviews(): void {
    const s = this.sim;
    const cw = 240;
    const gap = 24;
    const ch = 330;
    const y = (LAYOUT.height - ch) / 2 + 20 + 120;
    const x0 = (LAYOUT.width - (VEIN_IDS.length * cw + (VEIN_IDS.length - 1) * gap)) / 2;
    const slotH = 8;
    VEIN_IDS.forEach((id, i) => {
      const g = this.veinUi.previews[i];
      g.clear();
      const cx = x0 + i * (cw + gap) + cw / 2;
      const rocks = new Set(veinRocks(s, id as VeinId));
      g.fillStyle(COLOR.belt).fillRect(cx - 8, y, 16, slotH * s.slots.length);
      g.lineStyle(1, COLOR.rails).strokeRect(cx - 8, y, 16, slotH * s.slots.length);
      for (let k = 0; k < s.slots.length; k++) {
        if (s.settings.minerSlots.includes(k)) g.fillStyle(COLOR.dim, 0.5).fillRect(cx - 22, y + k * slotH + 1, 10, slotH - 2);
        if (rocks.has(k)) this.drawRock(g, cx, y + k * slotH + slotH / 2, 0.42, k);
      }
    });
  }

  /** Camera zoom (M12): the world zooms out a little with each Depth; the UI stays put. */
  private updateZoom(): void {
    const cam = this.cameras.main;
    const target = depthZoom(this.sim.settings, this.sim.depth);
    const z = this.prefs.reduceMotion || Math.abs(cam.zoom - target) < 0.001
      ? target : cam.zoom + (target - cam.zoom) * this.sim.settings.look.zoomLerp;
    if (z !== cam.zoom) cam.setZoom(z);
  }

  /** The world point under a screen point (the world camera is zoomed). */
  private toWorld(x: number, y: number): { x: number; y: number } {
    const p = this.cameras.main.getWorldPoint(x, y);
    return { x: p.x, y: p.y };
  }
}
