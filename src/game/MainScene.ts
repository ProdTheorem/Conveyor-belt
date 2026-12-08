import Phaser from 'phaser';
import { defaultSettings } from '../sim/settings';
import {
  SimState, createState, advance, coinsPerSecond, minersBlocked, fillEmpty, TIER_NAMES, masteryLevel, Tier, Smelter,
  TransferArm, Assembler, MachineKind, canPlace, machines, laneOffset, gapLanes, smelterOutput, recipeInputs, craftedTier, isGem,
} from '../sim/sim';
import { GuideStep, startNewGame } from '../sim/guide';
import { GuideUi, Rect } from './guideUi';
import {
  BuyMode, ShopTab, TABS, UPGRADES, UpgradeId, fpsTestSetup, quote, isMaxed, level, maxLevel, describe,
} from '../sim/shop';
import { formatNumber, withCommas } from '../sim/format';
import { LAYOUT, LaneRange, WORLD_VIEW, bayRect, laneCx, laneLeft, laneRange, machineCx, slotCy, slotTop, worldBounds } from './layout';
import { COLOR, CSS, FONT_NUM, FONT_TEXT, TIER_COLORS, TIER_CSS } from './palette';
import { DIAMOND_FACETS, geodeRings, shapeAt } from './geode';
import { Juice } from './juice';
import { TestPanel } from './TestPanel';
import { Prefs, defaultPrefs, loadGame, saveJson } from '../sim/save';
import { formatDuration, heapNuggets, offlineCapSeconds, resumeAfterGap } from '../sim/offline';
import { keepCorruptSave, readBackup, readSave, storageName, writeSave, writeSaveSync } from './storage';
import { CARD_TEXT, currentOffer, factoryLevel, milestoneProgress } from '../sim/cards';
import { run } from '../sim/commands';
import { blueprintMissing, canBreakthrough, nextGeode } from '../sim/breakthrough';
import { DrillUi, layerColor, layerCss } from './drillUi';
import { currentGeode, currentLayer, layerProgress, layerStart } from '../sim/drill';

const SMELTER_COLOR = COLOR.accent;
/** Furnace glow while a batch smelts. */
const FURNACE = TIER_COLORS[1];
/** Transfer arms and Assemblers (D3) get their own outline colours. */
const KIND_COLOR: Record<MachineKind, number> = { smelter: SMELTER_COLOR, arm: COLOR.dim, assembler: TIER_COLORS[5] };
const KIND_ORDER: MachineKind[] = ['smelter', 'arm', 'assembler'];
const KIND_NAME: Record<MachineKind, string> = { smelter: 'smelter', arm: 'transfer arm', assembler: 'Assembler' };
const FONT = { fontFamily: FONT_TEXT, color: CSS.text };
/** Numbers use JetBrains Mono (M12). */
const NUM = { fontFamily: FONT_NUM, color: CSS.text };
const GLOW = COLOR.accent;
const BTN = COLOR.belt;
const BTN_ON = COLOR.accent;
/** Fill alpha of a selected button (accent). */
const BTN_ON_ALPHA = 0.45;
/** Return heap (screen px, U2): the bottom right corner of the world view, over the factory while it waits. */
const HEAP = { x: LAYOUT.width - 124, y: 600, w: 108, floorY: 712 };
const NUGGET = TIER_COLORS[2];
/** Golden-ratio hash in 0..1 for a stable, irregular heap. */
const hash01 = (n: number) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };

/** Centre of the geode rings: the middle of the main lane and the Drill. */
const GEODE = { x: LAYOUT.beltX + LAYOUT.beltW / 2, y: (LAYOUT.slotY0 + LAYOUT.drill.y + LAYOUT.drill.h) / 2 };

/** Card progress bar in the top bar. */
const PROG = { x: 780, w: 170 };
/** Depth readout and layer bar in the top bar (D1, where the diamond counter was). */
const DEPTH = { x: 300, w: 220 };
/** Shop row height and step. */
const ROW_H = 64;
const ROW_STEP = 76;

/** U2: the side panel's tabs. Machines holds the Machines shop rows and the tray; Upgrades the Miners and Belt rows. */
type NavTab = 'Drill' | 'Machines' | 'Upgrades';
const NAV_TABS: NavTab[] = ['Drill', 'Machines', 'Upgrades'];
const UPGRADE_TABS: ShopTab[] = ['Miners', 'Belt'];
/** Left edge and width of the panel's contents. */
const PX = LAYOUT.panel.pad;
const PW = LAYOUT.panel.w - 2 * LAYOUT.panel.pad;
/** y of the first shop row: under the buy buttons (Machines), or under the Miners/Belt tabs too (Upgrades). */
const rowsY = (tab: ShopTab) => (tab === 'Machines' ? 124 : 166);
/** The panel tab that holds a shop tab. */
const navOf = (tab: ShopTab): NavTab => (tab === 'Machines' ? 'Machines' : 'Upgrades');

interface ShopRow {
  id: UpgradeId;
  tab: ShopTab;
  box: Phaser.GameObjects.Container;
  glow: Phaser.GameObjects.Graphics;
  title: Phaser.GameObjects.Text;
  detail: Phaser.GameObjects.Text;
  price: Phaser.GameObjects.Text;
}

/** A machine's box on screen (D3: smelters, transfer arms and Assemblers share one kind of box). */
interface MachineObj {
  kind: MachineKind;
  index: number;
  box: Phaser.GameObjects.Rectangle;
  /** Set when a press turned into a drag, so the release doesn't count as a click. */
  dragged: boolean;
}

/** Width of one shop tab button: the tabs share the row, 4 px apart. */
function tabWidth(w: number, n: number): number {
  return (w - 4 * (n - 1)) / n;
}

const spotKey = (lane: number, slot: number) => `${lane}:${slot}`;

export class MainScene extends Phaser.Scene {
  sim!: SimState;
  private gfx!: Phaser.GameObjects.Graphics;
  private itemGfx!: Phaser.GameObjects.Graphics;
  /** Machine contents and arms, above the machine boxes. */
  private smelterGfx!: Phaser.GameObjects.Graphics;
  /** Gem bloom, drawn additively under the gems. */
  private glowGfx!: Phaser.GameObjects.Graphics;
  /** Geode rings, drawn once. */
  private bgGfx!: Phaser.GameObjects.Graphics;
  private ringsDrawn = false;
  /** The UI camera. The main camera shows the world in WORLD_VIEW, zoomed to fit the lanes (U2). */
  private uiCam!: Phaser.Cameras.Scene2D.Camera;
  /** U2: the lane range the camera and the Drill show now, easing toward the lanes owned. */
  private range: LaneRange = { lo: 0, hi: 0 };
  /** U2: the world camera's centre and zoom, set each frame (for screen ↔ world points). */
  private view = { cx: 0, cy: 0, zoom: 1 };
  /** Contents of machines in the tray or mid-drag (UI camera). */
  private trayGfx!: Phaser.GameObjects.Graphics;
  /** Objects drawn by the world camera; everything else is UI. */
  private worldObjs = new Set<Phaser.GameObjects.GameObject>();
  private trayText!: Phaser.GameObjects.Text;
  /** One box per owned machine, by kind, same index as the sim's lists. */
  private machineObjs: Record<MachineKind, MachineObj[]> = { smelter: [], arm: [], assembler: [] };
  /** Visual ms of each machine spot's last arm move and its kind; and of each spot's last finished smelt. */
  private armStart = new Map<string, { at: number; kind: 'in' | 'out' | 'across'; tier: Tier }>();
  private smeltStart = new Map<string, number>();
  private dragging: { kind: MachineKind; index: number; origin: { lane: number; slot: number } | null } | null = null;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  /** M14b: shaped sparks, chain rings, coin fountain and rail shimmer. */
  private juice!: Juice;
  /** Visual ms when each lane slot last received a merge (squash-and-pop), keyed lane:slot. */
  private popStart = new Map<string, number>();
  private popChain = 0;
  private lastPopMs = -Infinity;
  private coinsText!: Phaser.GameObjects.Text;
  private rateText!: Phaser.GameObjects.Text;
  private navTab: NavTab = 'Drill';
  /** The Upgrades tab's open shop tab (Miners or Belt). */
  private upgradesTab: ShopTab = 'Miners';
  private navButtons: { tab: NavTab; bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text }[] = [];
  /** Objects shown only while their panel tab is open (shop rows have their own rule). */
  private tabObjs: { tab: NavTab; obj: Phaser.GameObjects.Components.Visible }[] = [];
  private buyMode: BuyMode = 1;
  private shopRows: ShopRow[] = [];
  private tabButtons: { tab: ShopTab; bg: Phaser.GameObjects.Rectangle; text: Phaser.GameObjects.Text }[] = [];
  private helpText!: Phaser.GameObjects.Text;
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
  /** Nuggets flying into the Drill after a sweep (real-time ms start). */
  private sweep: { start: number; from: { x: number; y: number; diamond: boolean }[] } | null = null;
  private muteText!: Phaser.GameObjects.Text;
  private motionText!: Phaser.GameObjects.Text;
  /** Visual clock: runs slow while a Drill part lands, while the sim keeps its speed. */
  private visualNow = 0;
  private progress!: { bar: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text };
  private cardUi!: {
    root: Phaser.GameObjects.Container;
    title: Phaser.GameObjects.Text;
    cards: { bg: Phaser.GameObjects.Rectangle; name: Phaser.GameObjects.Text; text: Phaser.GameObjects.Text; level: Phaser.GameObjects.Text }[];
  };
  /** M15: onboarding guide. */
  private guide!: GuideUi;

  private smeltBtn!: { box: Phaser.GameObjects.Container; glow: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text };
  private smeltUi!: { root: Phaser.GameObjects.Container; body: Phaser.GameObjects.Text };
  private smeltOpen = false;
  private blueprintBtn!: { box: Phaser.GameObjects.Container; text: Phaser.GameObjects.Text };
  /** Rush mode (M13): real-time ms of recent pops, and whether the rush look is on now. */
  private popTimes: number[] = [];
  private rush = false;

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
    // The side panel's backdrop, under everything else in the UI.
    this.add.rectangle(0, LAYOUT.topBarH, LAYOUT.panel.w, LAYOUT.height - LAYOUT.topBarH, COLOR.background, 0.96).setOrigin(0).setDepth(-1);
    this.add.rectangle(LAYOUT.panel.w - 1, LAYOUT.topBarH, 1, LAYOUT.height - LAYOUT.topBarH, COLOR.rails).setOrigin(0).setDepth(-1);
    this.trayGfx = this.add.graphics().setDepth(6);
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

    // Machine tray (U2: at the foot of the Machines tab).
    const t = LAYOUT.tray;
    this.onTab('Machines', this.add.rectangle(t.x - 8, t.y - 8, t.w + 16, LAYOUT.height - t.y, COLOR.rings, 0.85).setOrigin(0)
      .setStrokeStyle(1, COLOR.rails));
    this.onTab('Machines', this.add.text(t.x, t.y, 'TO PLACE', { ...FONT, fontSize: '13px', color: CSS.dim }));
    this.trayText = this.onTab('Machines', this.add.text(t.x + t.w, t.y + 1, '', { ...FONT, fontSize: '11px', color: CSS.dim }).setOrigin(1, 0));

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
    this.depthText = this.add.text(DEPTH.x, 5, '', { ...NUM, fontSize: '14px', fontStyle: '600' });
    this.layerText = this.add.text(DEPTH.x + DEPTH.w, 6, '', { ...FONT, fontSize: '12px', color: CSS.dim }).setOrigin(1, 0);
    this.depthBar = this.add.graphics();
    // In-game name (stays until Oscar picks a new one)
    this.add.text(16, LAYOUT.topBarH / 2, 'Motherlode Express', { ...FONT, fontSize: '16px', fontStyle: '500', color: CSS.accent })
      .setOrigin(0, 0.5);

    // The Great Drill (D1) at the foot of the main lane.
    this.drillUi = new DrillUi(this, (o) => this.world(o), () => this.sim, {
      range: () => this.range,
      panelVisible: () => this.navTab === 'Drill',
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

    this.createPanel();
    this.createHeap();
    this.createCards();
    this.createSmelt();
    this.guide = new GuideUi(this, () => this.sim, () => void this.save());

    // Mute
    this.muteText = this.add.text(LAYOUT.width - 112, LAYOUT.topBarH / 2, '', { ...FONT, fontSize: '12px', color: CSS.dim })
      .setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        this.prefs.muted = !this.prefs.muted;
        void this.save();
      });
    // Reduce motion: no shakes, flashes or rings; the heap sweeps in at once.
    this.motionText = this.add.text(LAYOUT.width - 16, LAYOUT.topBarH / 2, '', { ...FONT, fontSize: '12px', color: CSS.dim })
      .setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        this.prefs.reduceMotion = !this.prefs.reduceMotion;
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

    // Two cameras (M12): the world camera, zoomed to fit the lanes in WORLD_VIEW (U2), and the UI camera at 1:1.
    const cam = this.cameras.main;
    cam.setViewport(WORLD_VIEW.x, WORLD_VIEW.y, WORLD_VIEW.w, WORLD_VIEW.h);
    cam.setBackgroundColor(COLOR.background);
    this.range = laneRange(this.sim);
    this.updateCamera(0);
    this.uiCam = this.cameras.add(0, 0, LAYOUT.width, LAYOUT.height);
    for (const o of this.children.list) {
      if (this.worldObjs.has(o)) this.uiCam.ignore(o);
      else cam.ignore(o);
    }
    (window as unknown as { __scene: MainScene }).__scene = this;
  }

  /** Shows an object only while its panel tab is open. */
  private onTab<T extends Phaser.GameObjects.Components.Visible>(tab: NavTab, o: T): T {
    this.tabObjs.push({ tab, obj: o });
    return o;
  }

  /** Marks an object as part of the world (zoomed camera). Call before the cameras are split in create(). */
  private world<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.worldObjs.add(o);
    this.uiCam?.ignore(o);
    return o;
  }

  /**
   * The side panel (U2): nav tabs (Drill, Machines, Upgrades) so the lanes always keep the rest of the screen. The
   * Drill tab is DrillUi's; Machines lists the machine rows and the tray; Upgrades the Miners and Belt rows.
   */
  private createPanel(): void {
    const P = LAYOUT.panel;
    const navW = tabWidth(PW, NAV_TABS.length);
    NAV_TABS.forEach((tab, i) => {
      const bx = PX + i * (navW + 4);
      const bg = this.add.rectangle(bx, P.navY, navW, P.navH, BTN).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => { if (p.leftButtonDown()) this.openNav(tab); });
      const text = this.add.text(bx + navW / 2, P.navY + P.navH / 2, tab, { ...FONT, fontSize: '14px', fontStyle: '500' }).setOrigin(0.5);
      this.navButtons.push({ tab, bg, text });
    });
    const y0 = P.contentY;
    this.onTab('Machines', this.add.text(PX, y0 + 4, 'MACHINES', { ...FONT, fontSize: '13px', fontStyle: '500', color: CSS.accent }));
    this.onTab('Upgrades', this.add.text(PX, y0 + 4, 'UPGRADES', { ...FONT, fontSize: '13px', fontStyle: '500', color: CSS.accent }));

    // Buy amount: x1 / x10 / Max (Machines and Upgrades)
    const modes: { mode: BuyMode; label: string }[] = [
      { mode: 1, label: 'x1' },
      { mode: 'bulk', label: `x${this.sim.settings.shop.bulkAmount}` },
      { mode: 'max', label: 'Max' },
    ];
    modes.forEach(({ mode, label }, i) => {
      const bx = PX + PW - (modes.length - i) * 52 + 4;
      const bg = this.add.rectangle(bx, y0, 48, 24, BTN).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => { if (p.leftButtonDown()) this.buyMode = mode; });
      const text = this.add.text(bx + 24, y0 + 12, label, { ...FONT, fontSize: '13px' }).setOrigin(0.5);
      this.modeButtons.push({ mode, bg, text });
    });

    // Upgrades: Miners and Belt tabs
    const tw = tabWidth(PW, UPGRADE_TABS.length);
    UPGRADE_TABS.forEach((tab, i) => {
      const bx = PX + i * (tw + 4);
      const bg = this.onTab('Upgrades', this.add.rectangle(bx, y0 + 34, tw, 28, BTN).setOrigin(0)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (!p.leftButtonDown()) return;
          this.upgradesTab = tab;
          this.guide.tabOpened(tab);
        }));
      const text = this.onTab('Upgrades', this.add.text(bx + tw / 2, y0 + 48, tab, { ...FONT, fontSize: '13px' }).setOrigin(0.5));
      this.tabButtons.push({ tab, bg, text });
    });

    // Rows: each shop tab lays out its own rows from the top.
    const perTab = new Map<ShopTab, number>();
    for (const u of UPGRADES) {
      const k = perTab.get(u.tab) ?? 0;
      perTab.set(u.tab, k + 1);
      const box = this.add.container(PX, rowsY(u.tab) + k * ROW_STEP);
      const glow = this.add.graphics();
      const bg = this.add.rectangle(0, 0, PW, ROW_H, COLOR.rings).setOrigin(0).setStrokeStyle(1, COLOR.rails)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', (p: Phaser.Input.Pointer) => {
          if (p.leftButtonDown() && run(this.sim, { type: 'buy', id: u.id, mode: this.buyMode }) > 0) void this.save();
        });
      const title = this.add.text(12, 9, '', { ...FONT, fontSize: '14px' });
      const detail = this.add.text(12, 34, '', { ...FONT, fontSize: '12px', color: CSS.dim, wordWrap: { width: PW - 24 } });
      const price = this.add.text(PW - 12, 9, '', { ...NUM, fontSize: '14px', color: TIER_CSS[2], align: 'right' }).setOrigin(1, 0);
      box.add([glow, bg, title, detail, price]);
      this.shopRows.push({ id: u.id, tab: u.tab, box, glow, title, detail, price });
    }

    // Under the Upgrades rows (3 per tab).
    const below = rowsY('Miners') + 3 * ROW_STEP;
    this.blockedText = this.onTab('Upgrades', this.add.text(PX, below, '', { ...FONT, fontSize: '13px' }));
    this.helpText = this.onTab('Upgrades', this.add.text(PX, below + 26,
      'Drag machines (Machines tab) into the gap right of a lane. Right-click one to put it back; click it to change its ' +
      'setting. Every lane ends at a hatch on the Drill: open hatches feed it, closed ones sell. Transfer arms swing ' +
      'items toward the main lane.', {
        ...FONT, fontSize: '12px', color: CSS.dim, wordWrap: { width: PW },
      }));
  }

  /** Opens a panel tab; the guide counts the shop tab it shows. */
  private openNav(tab: NavTab): void {
    this.navTab = tab;
    const shop = this.openShopTab();
    if (shop) this.guide.tabOpened(shop);
  }

  /** The shop tab showing now, or null on the Drill tab. */
  private openShopTab(): ShopTab | null {
    if (this.navTab === 'Machines') return 'Machines';
    return this.navTab === 'Upgrades' ? this.upgradesTab : null;
  }

  /** Screen rectangle the guide outlines for a step. */
  private guideTarget(step: GuideStep): Rect | null {
    const s = this.sim;
    const P = LAYOUT.panel;
    const navW = tabWidth(PW, NAV_TABS.length);
    const tw = tabWidth(PW, UPGRADE_TABS.length);
    const nav = (t: NavTab): Rect => ({ x: PX + NAV_TABS.indexOf(t) * (navW + 4), y: P.navY, w: navW, h: P.navH });
    const tab = (t: ShopTab): Rect => {
      if (this.navTab !== navOf(t)) return nav(navOf(t));
      return t === 'Machines' ? nav(t) : { x: PX + UPGRADE_TABS.indexOf(t) * (tw + 4), y: P.contentY + 34, w: tw, h: 28 };
    };
    const row = (id: UpgradeId): Rect => {
      const u = UPGRADES.find((x) => x.id === id)!;
      const k = UPGRADES.filter((x) => x.tab === u.tab).indexOf(u);
      return { x: PX, y: rowsY(u.tab) + k * ROW_STEP, w: PW, h: ROW_H };
    };
    const inShop = (t: ShopTab, id: UpgradeId) => (this.openShopTab() === t ? row(id) : tab(t));
    switch (step) {
      case 'smelt': {
        const m = s.smelters.find((x) => x.slot !== null);
        if (!m) return null;
        const off = laneOffset(s, m.lane);
        const right = machineCx(off) + LAYOUT.machine.w / 2;
        return this.screenRect({ x: laneLeft(off) - 8, y: slotTop(m.slot!) - 4, w: right + 8 - laneLeft(off), h: LAYOUT.slotH + 8 });
      }
      case 'smelter': {
        const k = s.smelters.findIndex((x) => x.slot === null);
        if (k < 0) return inShop('Machines', 'smelters');
        if (this.navTab !== 'Machines') return nav('Machines');
        const o = this.machineObjs.smelter[k];
        if (!o) return null;
        return { x: o.box.x - LAYOUT.machine.w / 2, y: o.box.y - LAYOUT.machine.h / 2, w: LAYOUT.machine.w, h: LAYOUT.machine.h };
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
    const h = ROW_H;
    const open = this.openShopTab();
    const pulse = 0.25 + 0.15 * Math.sin(this.time.now / 250);
    // The Drill tab glows while a Breakthrough waits and another tab is open.
    const drillCalls = this.navTab !== 'Drill' && canBreakthrough(s);
    for (const b of this.navButtons) {
      const on = b.tab === this.navTab;
      b.bg.setFillStyle(on ? BTN_ON : BTN, on ? BTN_ON_ALPHA : 1)
        .setStrokeStyle(2, COLOR.accent, b.tab === 'Drill' && drillCalls ? pulse * 2.5 : 0);
    }
    for (const o of this.tabObjs) o.obj.setVisible(o.tab === this.navTab);
    for (const b of this.tabButtons) b.bg.setFillStyle(b.tab === this.upgradesTab ? BTN_ON : BTN, b.tab === this.upgradesTab ? BTN_ON_ALPHA : 1);
    for (const b of this.modeButtons) {
      b.bg.setVisible(open !== null).setFillStyle(b.mode === this.buyMode ? BTN_ON : BTN, b.mode === this.buyMode ? BTN_ON_ALPHA : 1);
      b.text.setVisible(open !== null);
      if (b.mode === 'bulk') b.text.setText(`x${s.settings.shop.bulkAmount}`);
    }
    for (const r of this.shopRows) {
      const show = r.tab === open;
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
        r.glow.lineStyle(8, GLOW, pulse).strokeRoundedRect(-3, -3, PW + 6, h + 6, 6);
        r.glow.lineStyle(2, GLOW, 1).strokeRect(0, 0, PW, h);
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
    const r = run(this.sim, { type: 'timeSkip', seconds: hours * 3600 });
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

  /** Return heap (M11): the offline pile lies in the corner of the world view. One click sweeps it into the Drill. */
  private createHeap(): void {
    const gfx = this.add.graphics().setDepth(8);
    const label = this.add.text(HEAP.x + HEAP.w / 2, HEAP.y - 8, '', {
      ...FONT, fontSize: '12px', align: 'center', lineSpacing: 2, wordWrap: { width: HEAP.w + 4 },
      stroke: CSS.background, strokeThickness: 4,
    }).setOrigin(0.5, 1).setDepth(8).setVisible(false);
    const zone = this.add.zone(HEAP.x, HEAP.y - 150, HEAP.w, HEAP.floorY - HEAP.y + 150).setOrigin(0)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown() || !this.sim.pendingOffline) return;
        const from = this.heapNuggets();
        const r = run(this.sim, { type: 'collectOffline' });
        if (r) console.log(`sweep: +${formatNumber(r.coins)} coins, Drill +${r.metres.toFixed(1)} m (depth ${this.sim.drill.depth.toFixed(1)} m)`);
        if (!this.prefs.reduceMotion) this.sweep = { start: this.time.now, from };
        void this.save();
      });
    zone.input!.enabled = false;
    this.heap = { zone, gfx, label };
  }

  /** Nugget positions for the pile now waiting: a mound that grows with hours away. Diamond-blue ones on top. */
  private heapNuggets(): { x: number; y: number; diamond: boolean }[] {
    const r = this.sim.pendingOffline;
    if (!r) return [];
    const n = heapNuggets(this.sim, r.awaySeconds);
    const diamonds = Math.min(n, Math.ceil(r.metres > 0 ? Math.max(1, n * 0.15) : 0));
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
    // Sweep: the nuggets slide into the Drill and fade.
    if (this.sweep) {
      const p = (this.time.now - this.sweep.start) / this.sim.settings.heap.sweepMs;
      if (p >= 1) this.sweep = null;
      else {
        const bay = bayRect(this.range);
        const { x: tx, y: ty } = this.toScreen(bay.x + bay.w / 2, bay.y + 8);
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
          const id = run(this.sim, { type: 'pickCard', index: i });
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
    this.cardUi = { root, title, cards };
  }

  /** Shows the card overlay (after the return heap is swept in). Returns true while it is up. */
  private updateCards(): boolean {
    const s = this.sim;
    const offer = s.pendingOffline ? null : currentOffer(s);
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
    return true;
  }

  private createSmelt(): void {
    // Button: bottom of the Drill tab.
    const x0 = PX;
    const w = PW;
    const h = 56;
    const box = this.add.container(x0, LAYOUT.height - h - 16);
    const glow = this.add.graphics();
    const bg = this.add.rectangle(0, 0, w, h, COLOR.rings).setOrigin(0).setStrokeStyle(2, COLOR.accent)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (p.leftButtonDown() && canBreakthrough(this.sim)) this.smeltOpen = true;
      });
    const text = this.add.text(w / 2, h / 2, '', { ...FONT, fontSize: '14px', align: 'center' }).setOrigin(0.5);
    box.add([glow, bg, text]);
    this.smeltBtn = { box, glow, text };

    // Blueprint: "Rebuild last layout", just above the Breakthrough button, after a Breakthrough.
    const bh = 46;
    const bpBox = this.add.container(x0, LAYOUT.height - h - 16 - bh - 10).setVisible(false);
    const bpBg = this.add.rectangle(0, 0, w, bh, COLOR.rings).setOrigin(0).setStrokeStyle(2, SMELTER_COLOR)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        const placed = run(this.sim, { type: 'restoreBlueprint' });
        if (placed.length === 0) return;
        console.log(`blueprint: rebuilt ${placed.map((e) => `${e.kind} ${e.lane}:${e.slot}`).join(', ')}`);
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
    const panel = this.add.rectangle(x, y, dw, dh, COLOR.rings).setOrigin(0).setStrokeStyle(2, COLOR.accent);
    const title = this.add.text(LAYOUT.width / 2, y + 20, 'Breakthrough?', { ...FONT, fontSize: '22px', color: CSS.accent }).setOrigin(0.5, 0);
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
    const confirm = mkBtn(LAYOUT.width / 2 + 10, 'Break through', COLOR.accent, () => {
      this.smeltOpen = false;
      if (!run(this.sim, { type: 'breakthrough' })) return;
      this.replaceSim(this.sim); // rebuild machine objects for the reset factory
      const s = this.sim;
      console.log(`breakthrough: geode ${s.drill.geode + 1}, ${s.drill.pastDepth} m behind, parts ${s.drill.built.join(', ')}`);
      this.drillUi.breakthrough();
      void this.save();
    });
    root.add([dim, panel, title, body, ...cancel, ...confirm]);
    this.smeltUi = { root, body };
  }

  /** Breakthrough button (D2, where Smelt Down was) and its confirm dialog. Returns true while the dialog is up. */
  private updateSmelt(): boolean {
    const s = this.sim;
    const next = nextGeode(s);
    const ok = canBreakthrough(s);
    const drillTab = this.navTab === 'Drill';
    this.smeltBtn.box.setVisible(ok && drillTab);
    const w = PW;
    if (ok && next) this.smeltBtn.text.setText(`BREAKTHROUGH\ninto the ${next.name}`);
    this.smeltBtn.glow.clear();
    if (ok) this.smeltBtn.glow.lineStyle(8, COLOR.accent, 0.25 + 0.15 * Math.sin(this.time.now / 250)).strokeRoundedRect(-3, -3, w + 6, 62, 6);
    if (!ok) this.smeltOpen = false;
    const missing = blueprintMissing(s);
    this.blueprintBtn.box.setVisible(missing.length > 0 && drillTab);
    if (missing.length > 0) {
      const free = missing.filter((e) => machines(s, e.kind).some((m) => m.slot === null)).length;
      const kinds = KIND_ORDER.filter((k) => missing.some((e) => e.kind === k))
        .map((k) => { const n = missing.filter((e) => e.kind === k).length; return `${n} ${KIND_NAME[k]}${n > 1 ? 's' : ''}`; });
      this.blueprintBtn.text.setText(`Rebuild last layout\n${kinds.join(', ')}`);
      const id: Record<MachineKind, UpgradeId> = { smelter: 'smelters', arm: 'arms', assembler: 'assemblers' };
      const canBuyOne = missing.some((e) => quote(s, id[e.kind], 1).count > 0);
      this.blueprintBtn.box.setAlpha(free > 0 || canBuyOne ? 1 : 0.4);
    }
    this.smeltUi.root.setVisible(this.smeltOpen);
    if (!this.smeltOpen || !next) return this.smeltOpen;
    const parts = s.drill.built.map((id) => s.settings.drill.parts[id].name).join(', ');
    this.smeltUi.body.setText([
      `Break into the ${next.name}.`,
      `  ${next.twist}`,
      `  Layers: ${next.layers.map((l) => `${l.name} (${l.hard ? 'hard' : 'soft'})`).join(', ')}`,
      '',
      'Resets: coins, upgrades, lanes, machines, tier unlocks, cards.',
      `Keeps:  your Drill and every part (${parts}),`,
      `        Factory Lv ${factoryLevel(s)}, and your machine layout`,
      '        (one click rebuilds it at normal prices).',
      '',
      s.drill.geode + 1 === s.settings.drill.boosterFromGeode
        ? 'Your Drill gets a bigger Frame and opens a Booster slot.' : 'Your Drill gets a bigger Frame.',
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

  /** Test panel: swap in a loaded snapshot (also a Breakthrough). Machine objects are rebuilt to match. */
  replaceSim(next: SimState): void {
    for (const k of KIND_ORDER) {
      for (const o of this.machineObjs[k]) o.box.destroy();
      this.machineObjs[k] = [];
    }
    this.dragging = null;
    this.armStart.clear();
    this.smeltStart.clear();
    this.popStart.clear();
    this.sim = next;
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

  private makeMachineObj(kind: MachineKind, index: number): MachineObj {
    const m = LAYOUT.machine;
    const color = KIND_COLOR[kind];
    const box = this.world(this.add.rectangle(0, 0, m.w, m.h, color, 0.14)
      .setStrokeStyle(2, color).setDepth(2)
      .setInteractive({ useHandCursor: true, draggable: true }));
    const obj: MachineObj = { kind, index, box, dragged: false };
    box.on('pointerdown', (p: Phaser.Input.Pointer) => {
      obj.dragged = false;
      if (p.rightButtonDown() && machines(this.sim, kind)[index]?.slot !== null) {
        run(this.sim, { type: 'remove', kind, index });
        void this.save();
      }
    });
    // A click (no drag) cycles the setting: a smelter's recipe, an arm's filter, an Assembler's recipe.
    box.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (p.button !== 0 || obj.dragged) return;
      const s = this.sim;
      if (!run(s, { type: 'cycle', kind, index })) return;
      if (kind === 'smelter') {
        const t = s.smelters[index].tier;
        console.log(`smelter ${index}: ${s.settings.smelter.batch} ${TIER_NAMES[t]} → 1 ${TIER_NAMES[smelterOutput(t)]}`);
      } else if (kind === 'arm') {
        const f = s.arms[index].filter;
        console.log(`transfer arm ${index}: moves ${f === null ? 'anything' : TIER_NAMES[f]}`);
      } else {
        const r = s.assemblers[index].recipe;
        const [a, b] = recipeInputs(r);
        console.log(`assembler ${index}: ${TIER_NAMES[a]} + ${TIER_NAMES[b]} → ${TIER_NAMES[craftedTier(r)]}`);
      }
      void this.save();
    });
    box.on('dragstart', (p: Phaser.Input.Pointer) => {
      if (p.rightButtonDown()) return;
      obj.dragged = true;
      const mm = machines(this.sim, kind)[index];
      const origin = mm.slot !== null ? { lane: mm.lane, slot: mm.slot } : null;
      run(this.sim, { type: 'remove', kind, index });
      this.dragging = { kind, index, origin };
      box.setDepth(5);
    });
    box.on('drag', (p: Phaser.Input.Pointer) => {
      if (this.dragging?.kind === kind && this.dragging.index === index) box.setPosition(p.x, p.y);
    });
    box.on('dragend', (p: Phaser.Input.Pointer) => {
      if (this.dragging?.kind !== kind || this.dragging.index !== index) return;
      const { origin } = this.dragging;
      this.dragging = null;
      box.setDepth(2);
      const v = WORLD_VIEW;
      const overWorld = p.x >= v.x && p.y >= v.y;
      const wp = this.toWorld(p.x, p.y);
      const spot = overWorld ? this.spotUnder(wp.x, wp.y) : null;
      const placed = spot !== null && run(this.sim, { type: 'place', kind, index, ...spot });
      // Dropped on the side panel: back to the tray. Anywhere else that isn't a free spot: back where it was.
      const inTray = p.x < LAYOUT.panel.w;
      if (!placed && !inTray && origin) run(this.sim, { type: 'place', kind, index, ...origin }); // invalid drop: snap back
      void this.save();
    });
    return obj;
  }

  /**
   * The machine spot under a point (D3): over a lane's belt or the gap right of it, the lane and slot; else null.
   * The nearest lane wins, so a drop a little left of a gap still counts.
   */
  private spotUnder(x: number, y: number): { lane: number; slot: number } | null {
    const s = this.sim;
    const i = Math.floor((y - LAYOUT.slotY0) / LAYOUT.slotH);
    if (i < 0 || i >= s.settings.slotCount) return null;
    for (let k = 0; k < s.lanes.length; k++) {
      const left = laneLeft(laneOffset(s, k));
      if (x >= left - 6 && x < left + LAYOUT.lanePitch - 6) return { lane: k, slot: i };
    }
    return null;
  }

  /**
   * The box of each machine where it belongs now: beside its slot (world camera), or in the tray or under the pointer
   * (UI camera, so it keeps its size however far the world is zoomed out). The tray shows on the Machines tab.
   */
  private syncMachines(): void {
    const s = this.sim;
    const t = LAYOUT.tray;
    const mw = LAYOUT.machine.w;
    let k = 0;
    for (const kind of KIND_ORDER) {
      const list = machines(s, kind);
      const objs = this.machineObjs[kind];
      while (objs.length < list.length) objs.push(this.makeMachineObj(kind, objs.length));
      while (objs.length > list.length) objs.pop()!.box.destroy();
      list.forEach((m, i) => {
        const o = objs[i];
        const color = KIND_COLOR[kind];
        if (kind === 'smelter') {
          const sm = m as Smelter;
          // A busy furnace glows; a smelter whose output tier isn't unlocked yet is dimmed.
          const glow = sm.busy ? 0.25 + 0.15 * Math.sin(this.visualNow / 90) : 0.14;
          o.box.setFillStyle(sm.busy ? FURNACE : color, glow).setStrokeStyle(2, sm.busy ? FURNACE : color)
            .setAlpha(smelterOutput(sm.tier) > s.tierCap ? 0.5 : 1);
        } else if (kind === 'assembler') {
          const a = m as Assembler;
          o.box.setFillStyle(color, a.busy ? 0.3 + 0.1 * Math.sin(this.visualNow / 90) : 0.14);
        }
        const drag = this.dragging?.kind === kind && this.dragging.index === i;
        o.box.cameraFilter = m.slot !== null && !drag ? this.uiCam.id : this.cameras.main.id;
        o.box.setVisible(m.slot !== null || drag || this.navTab === 'Machines');
        if (drag) return;
        if (m.slot !== null) o.box.setPosition(machineCx(laneOffset(s, m.lane)), slotCy(m.slot));
        else {
          const col = k % t.cols;
          const row = Math.floor(k / t.cols);
          o.box.setPosition(t.x + mw / 2 + col * ((t.w - mw) / (t.cols - 1)), t.y + 34 + row * t.rowH);
          k++;
        }
      });
    }
    this.trayText.setText(k > 0 ? `${k} to place` : 'all placed');
  }

  /** Recent arm motion at a machine spot: 0 at rest, 1 at full reach (a grab folds back, a set-down reaches out and back). */
  private reach(key: string, now: number): { reach: number; ev?: { at: number; kind: 'in' | 'out' | 'across'; tier: Tier }; p: number } {
    const a = this.sim.settings.juice.arm;
    const ev = this.armStart.get(key);
    const p = ev ? (now - ev.at) / a.ms : 1;
    if (!ev || p < 0 || p >= 1) return { reach: 0, p: 1 };
    return { reach: ev.kind === 'in' ? 1 - p : Math.sin(Math.PI * p), ev, p };
  }

  /** An arm from (sx, cy) reaching toward tipTo; returns the tip x. */
  private drawArm(g: Phaser.GameObjects.Graphics, sx: number, cy: number, tipTo: number, reach: number): number {
    const a = this.sim.settings.juice.arm;
    const dir = Math.sign(tipTo - sx) || -1;
    const rest = sx + dir * 10;
    const tipX = rest + (tipTo - rest) * reach;
    const elbowX = (sx + tipX) / 2;
    const elbowY = cy - a.lift * (0.4 + 0.6 * reach);
    g.lineStyle(a.width, COLOR.dim).lineBetween(sx, cy, elbowX, elbowY).lineBetween(elbowX, elbowY, tipX, cy - 2);
    g.fillStyle(COLOR.text).fillCircle(sx, cy, a.joint).fillCircle(elbowX, elbowY, a.joint);
    g.lineStyle(2, COLOR.text).lineBetween(tipX - 3, cy - 6, tipX - 3, cy + 2).lineBetween(tipX + 3, cy - 6, tipX + 3, cy + 2);
    return tipX;
  }

  /** A gem riding in a gripper. */
  private drawCarried(g: Phaser.GameObjects.Graphics, tier: Tier, x: number, y: number, k: number): void {
    const look = this.sim.settings.look;
    const size = look.tierSizePx[Math.min(tier, look.tierSizePx.length - 1)] * k;
    g.fillStyle(TIER_COLORS[tier]).fillPoints(shapeAt(tier, x, y, size, size), true);
  }

  /**
   * A smelter's contents, drawn over its box at (cx, cy): its bin as `batch` pips of the recipe tier (filled for each
   * item loaded), an arrow, the tier it makes (bright when a finished item waits), and the furnace progress under it.
   * Placed smelters also get their arm (M17): from the box's left edge to its lane.
   */
  private drawSmelter(g: Phaser.GameObjects.Graphics, m: Smelter, cx: number, cy: number, now: number): void {
    const st = this.sim.settings;
    const a = st.juice.arm;
    const mw = LAYOUT.machine.w;
    const key = m.slot !== null ? spotKey(m.lane, m.slot) : '';
    const t0 = this.smeltStart.get(key);
    const age = t0 === undefined ? 1 : (now - t0) / a.squashMs;
    const k = age >= 0 && age < 1 ? 1 + Math.sin(Math.PI * age) * (a.squash - 1) : 1;
    const left = cx - mw / 2;
    const n = st.smelter.batch;
    const pip = 6;
    for (let i = 0; i < n; i++) {
      const px = left + 7 + i * (pip + 2);
      g.fillStyle(TIER_COLORS[m.tier], i < m.bin ? 1 : 0.22).fillPoints(shapeAt(m.tier, px, cy - 1, pip, pip), true);
    }
    const ax = left + 8 + n * (pip + 2);
    g.lineStyle(1.5, COLOR.dim).lineBetween(ax - 3, cy - 4, ax, cy - 1).lineBetween(ax, cy - 1, ax - 3, cy + 2);
    const out = m.ready[0] ?? smelterOutput(m.tier);
    if (out < TIER_COLORS.length) {
      const ox = ax + 9 + a.out / 2 - 2;
      g.fillStyle(TIER_COLORS[out], m.ready.length > 0 ? 1 : 0.35).fillPoints(shapeAt(out, ox, cy - 1, (a.out - 2) * k, (a.out - 2) * k), true);
      for (let i = 1; i < m.ready.length; i++) g.fillStyle(TIER_COLORS[m.ready[i]]).fillCircle(ox + 6 + i * 3, cy + 6, 1.5);
    }
    if (m.busy) g.fillStyle(FURNACE).fillRect(left + 4, cy + LAYOUT.machine.h / 2 - 5, (mw - 8) * Math.min(1, m.progress), 2);
    if (m.slot === null) return;
    const r = this.reach(key, now);
    const tipX = this.drawArm(g, left, cy, laneCx(laneOffset(this.sim, m.lane)), r.reach);
    if (r.ev && r.ev.kind === 'in') this.drawCarried(g, r.ev.tier, tipX, cy - 2, 1 - 0.4 * r.p);
  }

  /**
   * A transfer arm (D3): its filter (a tier, or "any") and an arrow toward the main lane in the box; a long arm that
   * swings each item it moves across the gap, from the outer lane to the inner one.
   */
  private drawTransfer(g: Phaser.GameObjects.Graphics, a: TransferArm, cx: number, cy: number, now: number): void {
    const s = this.sim;
    const pair = a.slot !== null ? gapLanes(s, a.lane) : null;
    // Arrow pointing toward the inner lane (right in the tray).
    const dir = pair ? Math.sign(laneOffset(s, pair[1]) - laneOffset(s, pair[0])) : 1;
    g.lineStyle(2, COLOR.dim).lineBetween(cx - 14 * dir, cy, cx + 14 * dir, cy)
      .lineBetween(cx + 14 * dir, cy, cx + 9 * dir, cy - 4).lineBetween(cx + 14 * dir, cy, cx + 9 * dir, cy + 4);
    if (a.filter === null) g.fillStyle(COLOR.text, 0.8).fillCircle(cx, cy - 1, 3);
    else g.fillStyle(TIER_COLORS[a.filter]).fillPoints(shapeAt(a.filter, cx, cy - 1, 9, 9), true);
    if (!pair || a.slot === null) return;
    const r = this.reach(spotKey(a.lane, a.slot), now);
    if (!r.ev) return;
    // The item flies from the outer lane to the inner one along an arc over the gap.
    const x0 = laneCx(laneOffset(s, pair[0]));
    const x1 = laneCx(laneOffset(s, pair[1]));
    const x = x0 + (x1 - x0) * r.p;
    const y = cy - Math.sin(Math.PI * r.p) * 12;
    g.lineStyle(2, COLOR.dim, 0.8).lineBetween(cx, cy, x, y);
    this.drawCarried(g, r.ev.tier, x, y, 0.8);
  }

  /**
   * An Assembler (D3): its two inputs as pips (one per item loaded, lit), a plus, and the part it makes (bright when
   * one waits). Its arms reach both lanes when it grabs, and the inner one when it sets a part down.
   */
  private drawAssembler(g: Phaser.GameObjects.Graphics, a: Assembler, cx: number, cy: number, now: number): void {
    const s = this.sim;
    const [lo, hi] = recipeInputs(a.recipe);
    const left = cx - LAYOUT.machine.w / 2;
    const pip = 7;
    g.fillStyle(TIER_COLORS[lo], a.have[0] > 0 ? 1 : 0.25).fillPoints(shapeAt(lo, left + 8, cy - 1, pip, pip), true);
    g.lineStyle(1.5, COLOR.dim).lineBetween(left + 15, cy - 1, left + 19, cy - 1).lineBetween(left + 17, cy - 3, left + 17, cy + 1);
    g.fillStyle(TIER_COLORS[hi], a.have[1] > 0 ? 1 : 0.25).fillPoints(shapeAt(hi, left + 26, cy - 1, pip, pip), true);
    const out = craftedTier(a.recipe);
    g.fillStyle(TIER_COLORS[out], a.ready.length > 0 ? 1 : 0.35).fillPoints(shapeAt(out, left + 45, cy - 1, 11, 11), true);
    if (a.busy) g.fillStyle(TIER_COLORS[out]).fillRect(left + 4, cy + LAYOUT.machine.h / 2 - 5, (LAYOUT.machine.w - 8) * Math.min(1, a.progress), 2);
    if (a.slot === null) return;
    const pair = gapLanes(s, a.lane);
    if (!pair) return;
    const r = this.reach(spotKey(a.lane, a.slot), now);
    if (!r.ev) return;
    const inner = laneCx(laneOffset(s, pair[1]));
    const outer = laneCx(laneOffset(s, pair[0]));
    if (r.ev.kind === 'out') {
      const edge = inner > cx ? cx + LAYOUT.machine.w / 2 : left;
      this.drawArm(g, edge, cy, inner, r.reach);
    } else {
      // A grab: the item came from whichever lane holds that input; draw it coming in from both sides' grippers.
      const fromX = isGem(r.ev.tier) && r.ev.tier === lo ? outer : inner;
      const edge = fromX > cx ? cx + LAYOUT.machine.w / 2 : left;
      const tipX = this.drawArm(g, edge, cy, fromX, r.reach);
      this.drawCarried(g, r.ev.tier, tipX, cy - 2, 1 - 0.4 * r.p);
    }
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
      const off = laneOffset(s, ev.lane);
      // Rush: chained sparks run from the last pop to this one (a few per frame).
      const prev = s.popEvents[e - 1];
      if (this.rush && prev && prev.lane === ev.lane && chains < s.settings.rush.maxChainsPerFrame) {
        chains++;
        this.chainSparks(off, prev.slot, ev.slot, ev.tier);
      }
      const realNow = performance.now();
      this.popChain = realNow - this.lastPopMs > j.pitchResetMs ? 0 : this.popChain + 1;
      this.lastPopMs = realNow;
      const semis = Math.min(this.popChain * j.semitonesPerMerge, j.maxSemitones);
      this.popStart.set(spotKey(ev.lane, ev.slot), now);
      this.juice.popBurst(off, ev.slot, ev.tier);
      if (this.popChain > 0 && !this.prefs.reduceMotion) this.juice.chainRing(off, ev.slot, ev.tier, this.popChain, now);
      const hz = j.popBaseHz * Math.pow(2, semis / 12);
      // At high game speed many merges land in one frame: only the last few make a sound.
      if (s.popEvents.length - e <= j.maxSoundsPerFrame) this.popSound(hz);
    }
    s.popEvents.length = 0;
    // Smelters and Assemblers: each finished batch squashes the box, throws sparks of the new tier from it and plays
    // the pop sound on the same rising pitch chain as pops. Arm moves only start the arm animation.
    const a = j.arm;
    for (let e = 0; e < s.smeltEvents.length; e++) {
      const ev = s.smeltEvents[e];
      const realNow = performance.now();
      this.popChain = realNow - this.lastPopMs > j.pitchResetMs ? 0 : this.popChain + 1;
      this.lastPopMs = realNow;
      const semis = Math.min(this.popChain * j.semitonesPerMerge, j.maxSemitones);
      this.smeltStart.set(spotKey(ev.lane, ev.slot), now);
      this.sparks.particleTint = TIER_COLORS[ev.tier];
      this.sparks.emitParticleAt(machineCx(laneOffset(s, ev.lane)), slotCy(ev.slot), a.sparks + (j.sparks[ev.tier] ?? 0));
      const hz = j.popBaseHz * Math.pow(2, semis / 12);
      if (s.smeltEvents.length - e <= j.maxSoundsPerFrame) this.popSound(hz);
    }
    s.smeltEvents.length = 0;
    for (const ev of s.armEvents) this.armStart.set(spotKey(ev.lane, ev.slot), { at: now, kind: ev.kind, tier: ev.tier });
    s.armEvents.length = 0;
    if (!this.prefs.reduceMotion) this.juice.sales(s, s.saleEvents);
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

  /** A short line of sparks between two pop slots of one lane. */
  private chainSparks(off: number, from: number, to: number, tier: Tier): void {
    const n = this.sim.settings.rush.chainSparks;
    const x = laneCx(off);
    const y0 = slotCy(from);
    const y1 = slotCy(to);
    this.sparks.particleTint = TIER_COLORS[tier];
    for (let k = 1; k <= n; k++) this.sparks.emitParticleAt(x, y0 + ((y1 - y0) * k) / (n + 1), 1);
  }

  /** Visual time scale now: a Drill part landing plays in slow motion (D1). */
  private visualScale(): number {
    return performance.now() < this.drillSlowUntil ? this.sim.settings.drill.look.slowMoScale : 1;
  }

  /** Top bar (D1): "Depth 1,234 m · Granite" and a thin bar for the current layer, in its colour. */
  private updateDepth(): void {
    const s = this.sim;
    const d = s.drill.depth;
    const layer = currentLayer(s);
    this.depthText.setText(`${d < 1000 ? d.toFixed(1) : withCommas(d)} m`);
    this.layerText.setText(`${currentGeode(s).name.replace(/ Geode$/, '')} · ${layer.name}`).setColor(layerCss(layer.color));
    const g = this.depthBar;
    g.clear();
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
    const smelting = this.updateSmelt();
    // The Mac slept or the window stalled: pay the gap instead of dropping it.
    const now = Date.now();
    const gap = (now - this.lastWallMs) / 1000;
    this.lastWallMs = now;
    if (gap >= s.settings.offline.gapSeconds && !this.paused) {
      const how = resumeAfterGap(s, gap);
      console.log(`gap: ${formatDuration(gap)} → ${how}`);
      if (how === 'offline') void this.save();
    } else if (!this.paused && !picking && !smelting) advance(s, deltaMs / 1000);
    if (this.stressFill) fillEmpty(s, this.stressTiers);
    const scale = this.visualScale();
    this.visualNow += deltaMs * scale;
    this.sparks.timeScale = scale;
    this.juice.settings = s.settings;
    this.juice.timeScale = scale;
    this.playPops();
    this.updateCamera(deltaMs);
    this.syncMachines();
    this.draw();
    this.juice.draw(s, this.visualNow, this.prefs.reduceMotion);

    this.updateCoins();
    this.updateDepth();
    this.drillUi.update(this.time.now);

    this.updateShop();
    this.updateHeap();
    this.updateProgress();
    this.guide.update(this.time.now, (step) => this.guideTarget(step), this.openShopTab() ?? this.navTab, picking || smelting || s.pendingOffline !== null,
      this.prefs.reduceMotion);
    this.muteText.setText(this.prefs.muted ? 'Sound off' : 'Sound on');
    this.motionText.setText(this.prefs.reduceMotion ? 'Motion reduced' : 'Motion on');

    this.autosaveMs += deltaMs;
    if (this.autosaveMs >= s.settings.save.autosaveSeconds * 1000) void this.save();

    this.panel?.update();
  }

  /** Dev only: every lane bought with 6 miners, belts kept full, then log the 10 s FPS average and item count. */
  private runFpsTest(): void {
    const s = this.sim;
    // Worst case for the look (M12): every tier on the belt with bloom, and the top mastery outline on all.
    fpsTestSetup(s);
    this.stressFill = true;
    this.stressTiers = true;
    const items = () => s.lanes.reduce((n, l) => n + l.slots.filter((x) => x !== null).length, 0);
    const warmMs = 20000;
    const measureMs = s.settings.debug.fpsAverageSeconds * 1000;
    this.time.delayedCall(warmMs, () => {
      let frames = 0;
      let minItems = Infinity;
      const t0 = performance.now();
      const onFrame = () => {
        frames++;
        minItems = Math.min(minItems, items());
      };
      this.events.on('postupdate', onFrame);
      this.time.delayedCall(measureMs, () => {
        this.events.off('postupdate', onFrame);
        const secs = (performance.now() - t0) / 1000;
        console.log(`FPSTEST avgFps=${(frames / secs).toFixed(1)} seconds=${secs.toFixed(1)} minItems=${minItems} ` +
          `lanes=${s.lanes.length} bloom=${s.settings.look.bloom > 0 ? 'on' : 'off'}`);
      });
    });
  }

  /** Average of actualFps over the last fpsAverageSeconds (dev/testing). */
  averageFps(): number {
    return this.panel?.averageFps() ?? 0;
  }

  /** Geode background (M12): the rings, drawn once. */
  private drawGeode(): void {
    if (this.ringsDrawn) return;
    this.ringsDrawn = true;
    const s = this.sim;
    const g = this.bgGfx;
    g.clear();
    g.fillStyle(COLOR.background).fillRect(-LAYOUT.width, -LAYOUT.height, LAYOUT.width * 3, LAYOUT.height * 3);
    for (const ring of geodeRings(s.settings, 0, GEODE.x, GEODE.y)) {
      g.fillStyle(ring.fill).fillPoints(ring.points, true);
      g.lineStyle(1, COLOR.rails, 0.35).strokePoints(ring.points, true);
    }
  }

  /** One belt: dark track, treads rolling down with the items, rails either side, its foot. */
  private drawLane(g: Phaser.GameObjects.Graphics, k: number): void {
    const s = this.sim;
    const n = s.settings.slotCount;
    const off = laneOffset(s, k);
    const bx0 = laneLeft(off);
    const bx1 = bx0 + LAYOUT.beltW;
    const top = slotTop(0);
    const bottom = slotTop(n);
    g.fillStyle(COLOR.belt).fillRect(bx0, top, LAYOUT.beltW, bottom - top);
    const tread = Math.min(1, Math.max(0, s.acc)) * LAYOUT.slotH;
    g.lineStyle(1, COLOR.rails, 0.55);
    for (let i = 0; i < n; i++) {
      const y = slotTop(i) + tread;
      g.lineBetween(bx0 + 3, y, bx0 + LAYOUT.beltW / 2, y + 4);
      g.lineBetween(bx1 - 3, y, bx1 - LAYOUT.beltW / 2, y + 4);
    }
    g.lineStyle(4, k === 0 ? COLOR.rails : COLOR.belt);
    g.lineBetween(bx0 - 2, top, bx0 - 2, bottom);
    g.lineBetween(bx1 + 2, top, bx1 + 2, bottom);
    g.lineStyle(1, k === 0 ? COLOR.dim : COLOR.rails, 0.5);
    g.lineBetween(bx0 - 3.5, top, bx0 - 3.5, bottom);
    g.lineBetween(bx1 + 0.5, top, bx1 + 0.5, bottom);
    // Its foot runs into the lane's hatch on the Drill (U2: DrillUi draws the chutes and hatches).
    // Miners: a small pip on the left rail beside its slot, lit as its next drop gets ready.
    const p = LAYOUT.minerPip;
    for (const m of s.lanes[k].miners) {
      const y = slotTop(m.slot) + 2;
      const h = LAYOUT.slotH - 4;
      const x = bx0 - 5 - p.w;
      g.fillStyle(COLOR.belt).fillRect(x, y, p.w, h);
      g.fillStyle(m.progress >= 1 ? COLOR.text : COLOR.dim, m.progress >= 1 ? 0.9 : 0.7).fillRect(x + 1, y + h - (h - 2) * Math.min(1, m.progress) - 1, p.w - 2, (h - 2) * Math.min(1, m.progress));
      g.lineStyle(1, COLOR.rails).strokeRect(x, y, p.w, h);
    }
  }

  private draw(): void {
    const g = this.gfx;
    const s = this.sim;
    const n = s.settings.slotCount;
    g.clear();
    this.drawGeode();

    // Ghost gaps: while dragging a machine, outline every spot it could go.
    if (this.dragging) {
      const d = this.dragging;
      g.lineStyle(1, KIND_COLOR[d.kind], 0.35);
      for (let k = 0; k < s.lanes.length; k++) {
        const cx = machineCx(laneOffset(s, k));
        if (!canPlace(s, d.kind, d.index, k, 0) && !canPlace(s, d.kind, d.index, k, 1)) continue;
        g.strokeRect(cx - LAYOUT.machine.w / 2, slotTop(0), LAYOUT.machine.w, slotTop(n - 1) - slotTop(0));
      }
    }

    for (let k = 0; k < s.lanes.length; k++) this.drawLane(g, k);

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
    const outline = [COLOR.dim, COLOR.text, COLOR.accent];
    s.lanes.forEach((lane, k) => {
      const cx = laneCx(laneOffset(s, k));
      // Rush (M13): a glowing stream joins neighbouring gems down the belt.
      if (this.rush) {
        const r = s.settings.rush;
        const yAt = (i: number) => slotCy(i) + (lane.moved[i] ? (frac - 1) * LAYOUT.slotH : 0);
        for (let i = 0; i < n - 1; i++) {
          const a = lane.slots[i];
          const b = lane.slots[i + 1];
          if (a === null || b === null) continue;
          gg.lineStyle(r.streamWidth, TIER_COLORS[Math.max(a, b)], r.streamAlpha).lineBetween(cx, yAt(i), cx, yAt(i + 1));
        }
      }
      for (let i = 0; i < n; i++) {
        const t = lane.slots[i];
        if (t === null) continue;
        const size = look.tierSizePx[Math.min(t, look.tierSizePx.length - 1)];
        const offset = lane.moved[i] ? (frac - 1) * LAYOUT.slotH : 0;
        const age = (now - (this.popStart.get(spotKey(k, i)) ?? -Infinity)) / j.popMs;
        const kk = age >= 0 && age < 1 ? Math.sin(Math.PI * age) * (j.popScale - 1) : 0;
        const w = size * (1 + kk);
        const h = size * (1 + kk * 0.5);
        const cy = slotCy(i) + offset;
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
        if (t === 0 || !isGem(t)) ig.lineStyle(2, COLOR.background).strokePoints(pts, true); // iron and parts: dark outline
        if (t === 4) {
          ig.lineStyle(1, COLOR.background, 0.45);
          for (const [a, b] of DIAMOND_FACETS) ig.lineBetween(cx + a.x * w, cy + a.y * h, cx + b.x * w, cy + b.y * h);
        }
        // Tier mastery: a new outline at 1K, 10K and 100K merges of this tier.
        const lv = mastery[t] ?? 0;
        if (lv > 0) {
          const px = look.masteryOutlinePx[lv - 1];
          ig.lineStyle(px, outline[lv - 1]).strokePoints(shapeAt(t, cx, cy, w + 2 + px * 2, h + 2 + px * 2), true);
          if (lv >= 3) ig.lineStyle(1, COLOR.accent, 0.45).strokePoints(shapeAt(t, cx, cy, w + 10, h + 10), true);
        }
      }
    });

    // Machines: contents and arms, drawn where each box is now: in the world (a gap), or on the UI (tray, mid-drag).
    this.smelterGfx.clear();
    this.trayGfx.clear();
    const gfxOf = (o: MachineObj | undefined) => (o && o.box.visible ? (o.box.cameraFilter === this.uiCam.id ? this.smelterGfx : this.trayGfx) : null);
    s.smelters.forEach((m, i) => { const o = this.machineObjs.smelter[i]; const mg = gfxOf(o); if (mg) this.drawSmelter(mg, m, o.box.x, o.box.y, now); });
    s.arms.forEach((a, i) => { const o = this.machineObjs.arm[i]; const mg = gfxOf(o); if (mg) this.drawTransfer(mg, a, o.box.x, o.box.y, now); });
    s.assemblers.forEach((a, i) => { const o = this.machineObjs.assembler[i]; const mg = gfxOf(o); if (mg) this.drawAssembler(mg, a, o.box.x, o.box.y, now); });
  }

  /**
   * U2: eases the lane range toward the lanes owned, then fits the world camera to it: as zoomed out as the lanes and
   * the Drill need (down to look.zoomMin), never zoomed in past 1. Reduce motion jumps straight there.
   */
  private updateCamera(deltaMs: number): void {
    const look = this.sim.settings.look;
    const target = laneRange(this.sim);
    const k = this.prefs.reduceMotion ? 1 : 1 - Math.pow(1 - look.zoomLerp, (deltaMs / 1000) * 60);
    this.range.lo += (target.lo - this.range.lo) * k;
    this.range.hi += (target.hi - this.range.hi) * k;
    const b = worldBounds(this.range);
    const v = WORLD_VIEW;
    const fit = Math.min((v.w - 32) / b.w, v.h / b.h);
    const zoom = Math.min(1, Math.max(look.zoomMin, fit));
    this.view = { cx: b.x + b.w / 2, cy: b.y + b.h / 2, zoom };
    this.cameras.main.setZoom(zoom).centerOn(this.view.cx, this.view.cy);
  }

  /** The world point under a screen point (the world camera is zoomed and sits in WORLD_VIEW). */
  private toWorld(x: number, y: number): { x: number; y: number } {
    const v = WORLD_VIEW;
    const { cx, cy, zoom } = this.view;
    return { x: cx + (x - v.x - v.w / 2) / zoom, y: cy + (y - v.y - v.h / 2) / zoom };
  }

  /** The screen point of a world point. */
  private toScreen(x: number, y: number): { x: number; y: number } {
    const v = WORLD_VIEW;
    const { cx, cy, zoom } = this.view;
    return { x: v.x + v.w / 2 + (x - cx) * zoom, y: v.y + v.h / 2 + (y - cy) * zoom };
  }

  /** A world rectangle on screen. */
  private screenRect(r: Rect): Rect {
    const p = this.toScreen(r.x, r.y);
    const z = this.view.zoom;
    return { x: p.x, y: p.y, w: r.w * z, h: r.h * z };
  }}
