# Phase 3 build spec: the Great Drill (D1 to D5)

Read this file first. It sets the new direction (Oscar, Dec 7). CLAUDE.md and SPEC_PHASE2.md still describe the current game and its rules; where they differ from this file, this file wins. Build only the milestone you are asked for. Every new number goes in `settings.json` under `drill` (or the key named below).

Full design reasoning: the Claude Doc "End game and core loop rethink" (four role agents and a critic, Dec 7). Agent notes are in the project files under `endgame-review/`.

## The pitch
You run a small mining factory inside a giant geode, and everything it makes feeds one machine: your Drill. Quarries drop ore onto belts, smelters with arms turn 3 gems into 1 better gem, and the belts carry them down into the Drill, which digs deeper with every gem. You bolt parts onto the Drill (a crusher bit, flame thrusters, a second intake). Each part makes it look cooler and dig faster, and each one changes what your factory should make. Every layer you break through opens something new for the factory. At the bottom of a geode you break through to the next one: the factory starts over, but the Drill keeps every part and grows. After about 3 weeks you reach the Motherlode at the centre: the ending.

**One rule a player can say aloud: gems dig, delivered gems build Drill parts, coins build the factory.**

## Design rules (keep these in every milestone)
1. The Drill never digs on its own. Depth comes only from gems it eats. "Faster" = more metres per gem or more gems eaten per second.
2. Every part changes how the Drill looks AND what it eats, how much, or from where. No part has plain "+X%" levels. At most 3 tiers per part, each a new look and a new behaviour.
3. Parts are paid with gems delivered to the Drill, never with coins. Coins only buy factory things.
4. Unlocked parts stay unlocked. Swapping parts is free and instant.
5. A gem the Drill eats does not sell. Coins/s must stay at least 40% of a no-Drill baseline (checked by hand in D1, see Testing).
6. The Drill spans every lane (U2, replaces "a fixed bay"): one hatch per lane, an open hatch feeds the Drill, a closed one sells. The world camera zooms out to fit the lanes; the UI never zooms.
7. Nothing ever requires waiting (unchanged). Offline digging is a bonus and stops at the next layer floor, so the player is there when a layer breaks.
8. Placeholder shapes only. The Drill is drawn from simple rectangles and triangles that visibly change per part.

## Testing policy (replaces the old "every checkbox is a (T) test" habit)
- The old 153 tests and the balance bot cover systems this phase hides or cuts. In D1, move every old test file to `tests/legacy/` and exclude that folder from `npm test` (vitest `exclude`). Do not update them. Do not run or extend `src/sim/bot.ts`.
- Write a small core suite instead: about 10 to 15 tests in total, only for rules that break silently and are hard to see by playing (each milestone lists its (T) checks; keep each to 1–3 tests).
- Keep the existing format and smelter tests if they still pass unchanged; copy them into the core suite rather than rewriting them.
- Balance is checked by hand with the F1 test panel (game speed, +coins, time skip). Report the numbers you measured.
- A simpler pacing bot comes back only when Oscar says the design is settled.
- `tsc` and `npm run build` must stay clean.

## D1: The Drill (single belt) — the fun test
Goal: find out whether feeding and upgrading a Drill is fun, on today's single belt, before building lanes or prestige.

**Hide, don't delete** (a `legacy` block in `settings.json`, all false): Crystal Charms, Seals and the Seals tab, Foreman, Orders, Geode Nugget, Compactor, rocks and vein choice (`rocks.count` 0), Prism and Starstone tiers and Prism Charge, Smelt Down, the "Diamonds X / 1,000,000" counter, Diamond Moment thresholds tied to 1M. Their code stays for now. Keep: belt, miners, smelters with arms, belt pops, shop, tier unlocks, cards, offline pile, save, juice, F1 test panel, onboarding guide (update its text for the Drill if a step mentions a hidden system; otherwise hide it).

**The Drill**
- Replaces the Vault. Bay x 440–840, y 650–716 (placeholder: a body rectangle, a bit triangle pointing down, mounts for parts). It starts at about 40% of the bay width and gains visible pieces as parts are added.
- When an item leaves slot 23 it reaches the Drill. In order:
  1. **Part hopper:** if a part is being built and the item's tier is the one it needs, it goes into the hopper.
  2. **Eat:** else if the current bit eats that tier and the burn timer is ready, the Drill eats it: depth += `drill.metresPerTier[tier]` × the bit's multiplier for the current layer's hardness. The burn timer resets to 1 / burn rate seconds of game time.
  3. **Sell:** otherwise it sells for coins exactly as the Vault did.
- Burn rate (gems per second the Drill can eat) starts at `drill.burnRate` (0.5). Everything over it sells. Show two small stats under the Drill: **Drill starved X%** (burn timer ready but nothing edible arrived, last 10 s) and **Drill maxed X%** (edible gems that sold because the timer wasn't ready).

**Layers** (`drill.layers`, 3 in D1). Each has a name, hardness (soft or hard), a colour and the depth where it ends. Start: Topsoil, soft, to 100 m; Granite, hard, to 400 m; Crystal Seam, soft, to 1,200 m. Breaking a layer: a short shake, a flash in the next layer's colour, and that layer's reward (below). At the floor of layer 3 the Drill stops eating (everything sells) and shows "Geode floor reached. Breakthrough comes next (D2)."

**Parts** (2 slots in D1: Bit and Thrusters)

| Part | Slot | Look | Effect | Unlocked by | Costs |
|---|---|---|---|---|---|
| Spiral Bit | Bit | long thin cone | eats any tier; ×1 soft, ×0.4 hard | start | free |
| Crusher Bit | Bit | wide toothed drum | eats copper and up only; ×0.5 soft, ×1.5 hard | breaking Topsoil | 30 copper |
| (none) | Thrusters | — | burn rate 0.5/s | start | — |
| Ember Thrusters | Thrusters | two orange flame jets | burn rate 1.0/s; eats copper and up only (iron sells) | breaking Granite | 15 gold |

All numbers in `settings.json`. Note the trade-offs: Crusher and Ember both refuse iron, so the player must smelt iron up to feed them, which is the "the Drill decides what the factory makes" loop.

**Building a part:** click an unlocked part on the Drill panel, then "Build". A ghost outline of the part appears on the Drill and fills in as the needed gems arrive (e.g. "Crusher Bit 12 / 30 copper"). Only one part builds at a time; cancelling keeps the progress. When it completes: about 1 s of slow motion (visual only), the part drops onto the Drill, a clank sound (lower than the pop) and a screen shake, then it is equipped. Swapping between built parts is a click, free and instant.

**Top bar:** replace the diamond counter with `Depth 1,234 m · Granite` and a thin bar for the current layer.

**Offline:** depth earned while away = 0.70 × the last 60 s average metres/s × min(time away, cap), stopping at the current layer's floor. Coins as today. The welcome-back pile shows "Your Drill dug X m deeper" and the current layer's progress.

**Save:** bump `SAVE_VERSION`, add depth, layer, built parts, equipped parts, the part being built and its hopper count, burn timer. Migrate older saves step by step: they start the Drill at 0 m with the Spiral Bit.

**Checks**
Burn rates (Oscar, Dec 7): the 0.5/s and 1.0/s above made the Drill eat nearly every gem (smelters turn 3 gems into 1), so a new game earned 0 coins/s. They are now 0.2/s base and 0.4/s Ember (still ×2). Metres per gem: 0.06 × 4^tier (iron 0.06, copper 0.24, gold 0.96, ...).

- [x] (T) The Drill eats only tiers its bit and thrusters allow; everything else sells.
- [x] (T) With no items reaching the Drill for 10 game minutes, depth does not change.
- [x] (T) Over 60 s with a full belt, the Drill eats at most burnRate × 60 + 1 gems; the rest sell.
- [x] (T) Crusher in a hard layer gives ×1.5 / ×0.4 = 3.75× the metres per gem of Spiral.
- [x] (T) Building the Crusher takes exactly 30 copper from the hopper, then it can be equipped.
- [x] (T) Offline digging never passes the current layer's floor.
- [x] (T) Save → load → save gives identical JSON, apart from `savedAt`.
- [x] (T) All old tests are in `tests/legacy/` and excluded; `npm test` runs only the core suite and passes (12 tests).
- [x] First part built within 15 to 20 minutes of a new game at 1x: 16.5–16.7 min (scripted greedy player in a throwaway script, 3 seeds; not hand-played).
- [x] Coins/s with Spiral + Ember is at least 40% of coins/s with the Drill off: 3.20 vs 8.00, 5.00 vs 12.50, 4.00 vs 10.00 (exactly 40% on 3 seeds, same scripted player: no margin).
- [x] Browser check: no console errors; Vault, diamond counter, Seals tab, charms, orders, nugget, Compactor, rocks, Smelt Down and Prism/Starstone unlocks don't appear.
- [ ] Oscar plays it and says whether choosing parts feels fun. (He judges; you only report the other checks.)

## D2: Breakthrough (built Dec 7, before D1 was playtested; the open choices below are defaults to confirm)
- **Geodes** live in `drill.geodes` (name, `oreTier`, twist text, layers). Depth counts per geode; `drill.pastDepth` adds up the floors behind you.
  - Amethyst Geode: the D1 layers (Topsoil soft 100 m, Granite hard 400 m, Crystal Seam soft 1,200 m). Miners drop iron.
  - Ember Geode: Basalt hard 400 m, Magma Vein soft 1,500 m, Obsidian hard 4,000 m. **Twist: miners drop copper.**
- **Breakthrough** button (bottom of the shop column, where Smelt Down was) appears at the geode floor; a confirm dialog lists what resets and what is kept. It resets coins, upgrades, smelters, tier unlocks (the new ore's next tier stays open), cards and card milestones. It keeps the whole Drill (parts built and equipped, hopper counts), Factory Level, the guide and the offline pile. Placed smelters become the blueprint: "Rebuild last layout" re-places them at normal prices.
- **Frame:** one size per Breakthrough (`drill.frameGrowth` px wider, a pair of landing legs; a light bar from Frame 3). Frame 2 opens the **Booster** slot (`drill.boosterFromGeode` 1).
- **Boosters** (unlocked in the Ember Geode):

| Part | Look | Effect | Unlocked by | Costs |
|---|---|---|---|---|
| Scrap Scoop | bucket arm, low left | eats 1 tier below what the other parts allow; those gems dig ×0.5 | entering the Ember Geode | 60 copper |
| Pile Driver | two pistons beside the bit | eats gold and up only; ×2 metres per gem | breaking Basalt | 40 gold |

- Smelt Down code (`src/sim/smelt.ts`) and the balance bot (`src/sim/bot.ts`, built on Smelt Down) are removed. Save version 14 (older saves start in the first geode, no booster).
- **Checks:** (T) Breakthrough is refused before the floor; (T) it resets the factory, keeps every part, moves to geode 2 with copper ore, and the blueprint rebuilds; (T) Scoop and Pile Driver eat rules. The core suite is now 15 tests.
- **Open choices (defaults used, Oscar to confirm):** 1. Depth counts per geode (the top bar shows this geode's metres). 2. Tier unlocks reset. 3. The booster parts and their numbers above. 4. Geode 2's layer depths and the copper twist; first Breakthrough "around day 5" is not measured (no bot). 5. At the last geode's floor nothing more happens until D5 adds geodes.

## D3: Lanes (built Dec 7, before D1 and D2 were playtested; the open choices below are defaults to confirm)
- **Lanes:** 1 to `lanes.max` (6) parallel belts, all at the one belt speed. Lane 0 is the **main lane** (the old belt, over the Drill); "New lane" in the Belt tab buys the next one (`cost.lane` 1,000 × 5^n). Lanes are placed by `lanes.offsets` (in lane pitches from the main lane: left, right, left, ...).
- **Quarries:** each lane has its own miners (small pips on its left rail, on the usual miner slots). The Miners row adds one miner to **every** lane (same price as before); a new lane comes with as many miners as the others. The supply cap is per lane.
- **Feet:** only the main lane feeds the Drill. Every other lane sells at its foot (a coin grate), unless the Twin Intake is on.
- **Gap machines:** each lane has a gap on its right, one machine per slot. Smelters work the lane left of their gap (as before). Two new machines work both lanes of a gap and need a lane on each side:
  - **Transfer arm** (`cost.transferArm` 300 × 2.5, max 8): each tick moves the item on its slot of the outer lane to the same slot of the inner lane (the one nearer the main lane) when that slot is empty and the item passes its filter. Click cycles the filter: any, each gem tier up to the cap, each crafted part.
  - **Assembler** (`cost.assembler` 1,500 × 3, max 4): recipe k takes one gem of tier k and one of tier k+1 from either lane (inputs one tier apart) and makes a crafted part in `assembler.seconds` (2 s), set on the inner lane. Recipes: Gear (iron + copper), Piston (copper + gold), Lens (gold + emerald), Core (emerald + diamond); a recipe opens when both gems are unlocked. A part never pops, smelts or gets eaten; it sells for `assembler.valueMul` (1.5) × its two gems, or goes into a Drill part's hopper.
- **Twin Intake** (new Intake slot, always open): unlocked when Topsoil breaks, costs 12 Gears. The two lanes beside the main lane feed the Drill too, through a second intake with its own burn timer. Look: two funnels on the body's top corners with chutes from those lanes.
- **Legacy systems deleted:** Crystal Charms, Seals, Foreman, Orders, Geode Nugget, Compactor, rocks and veins, Prism and Starstone (tiers stop at diamond), Prism Charge, Smelt Down leftovers (Cores, Depth, camera zoom), the diamond counter and Diamond Moments. Their settings, code and UI are gone; `tests/legacy/` stays parked (it no longer compiles against the sim and is excluded from `tsc` and `npm test`).
- **Layout:** the Drill panel and a machine tray moved to the left column; machine boxes are narrower (58 px) to fit the 70 px gaps.
- **Save v15:** the belt becomes lane 0 with its miners, smelters sit right of lane 0, legacy fields are dropped, any Prism/Starstone item or recipe becomes a diamond, the Drill gets an empty intake and a second burn timer. The blueprint now stores each machine's kind, lane, slot and setting; "Rebuild last layout" re-places them on the lanes you own again.
- **Checks**
  - [x] (T) A new lane comes with a quarry as big as the others; only the main lane feeds the Drill, a side lane sells.
  - [x] (T) A transfer arm moves a matching item to the inner lane only when that slot is empty.
  - [x] (T) An Assembler joins an iron and a copper from two lanes into a Gear on the inner lane; 12 Gears build the Twin Intake, after which a side lane feeds the Drill on its own timer.
  - [x] (T) Save → load → save is identical with lanes, arms and Assemblers; a v14 save loads as lane 0. The core suite is now 18 tests.
  - [x] `tsc` and `npm run build` clean; browser check: no console errors, drag from the tray into a gap and click-to-cycle work.
  - [ ] Oscar plays it and says whether lanes feel like growing the factory.
- **Open choices (defaults used, Oscar to confirm):** 1. Only the main lane feeds the Drill; side lanes are mainly for coins until the Twin Intake. 2. The Miners row adds a miner to every lane at the old price (so lanes are what multiply output). 3. Transfer arms only move toward the main lane. 4. Lanes, arms and Assemblers reset at a Breakthrough (the blueprint brings the machines back, not the lanes). 5. Crafted parts only build the Twin Intake for now; Pistons, Lenses and Cores have no Drill part yet (they sell). 6. All prices above are guesses; nothing was paced by a bot.

## U2: Fit the factory (Dec 8, from the playtest review `playtest-review/2026-12-08_lanes-drill.md`)
- **Side panel:** one left panel (320 px) with tabs Drill, Machines and Upgrades; the shop moved in, so the lanes keep the rest of the screen. Drill: the readout (m/s, gems/s, what it eats, starved, maxed), the parts, and the Breakthrough and blueprint buttons. Machines: the machine rows and the tray of machines to place. Upgrades: Miners and Belt rows. The Drill tab glows while a Breakthrough waits.
- **Drill across every lane:** the bay and the body grow to reach under every lane, with a hatch per lane (`hatchIntake` in `src/sim/sim.ts`). The main lane's hatch is open; the Twin Intake opens the two beside it; a closed hatch (gold coin slots) sells.
- **Zoom:** the world camera fills the area right of the panel and fits the lanes and the Drill, easing as lanes are added (`look.zoomLerp`), never past 1 and never below `look.zoomMin` (0.65). Lanes are 190 px apart with 84 px machines. The top bar, panel, guide, banner, cards and welcome-back pile stay at UI size. Machines in the tray or mid-drag are drawn by the UI camera.
- **Saves:** no new fields; old saves load unchanged.
- **Checks**
  - [x] (T) Every lane ends at a hatch: closed by default, the Twin Intake opens the two beside the main lane, the rest stay closed. The core suite is now 22 tests.
  - [x] `tsc` and `npm run build` clean; browser check with 1, 3 and 6 lanes: no console errors, drag from the tray into a gap and back works at zoom 0.76.
  - [ ] Oscar plays it.

## Later milestones (outline only; detailed spec written after D1 is played)
- **D2: Breakthrough (original outline).** At the geode floor the player chooses when to break into the next geode. Factory, coins and cards reset; a one-click blueprint rebuilds the old layout at normal prices. The Drill keeps every part and gains a bigger Frame and one new slot. Each geode has its own layer hardness mix and one new ore or recipe twist. First Breakthrough around day 5. Smelt Down code is removed here.
- **D3: Lanes.** 2 to 6 parallel lanes, each with its own quarry; machines sit in the gaps between lanes; a two-input Assembler for 4 or 5 crafted parts (inputs at most one tier apart) that the Drill's later parts need. Twin Intake part. Hidden legacy systems are deleted here.
- **D4: Welcome-back plan.** "You can now build X" with a button that goes there, the worst bottleneck highlighted, a days-played count that only goes up. Cards reworked to about 6 that grant things (a part, a recipe, a lane), not percentages.
- **D5: The Motherlode.** About 3 geodes plus the finale over about 3 weeks, the ending, endless geodes after it, "deepest ever", Drill naming and free cosmetics, a Drill card image. A simple pacing bot returns here to check the length.

## Open questions (defaults assumed until Oscar says otherwise)
1. The Drill digs only from delivered gems, never on its own. (Assumed: yes.)
2. Drill parts are paid with delivered gems; coins only buy factory things. (Assumed: yes.)
3. "Different options" = 2–3 parts per slot, free swaps, up to 3 tiers each with a new look. (Assumed.)
4. "Improving each stage" = both the Drill and the factory, linked: each layer opens one factory piece and one Drill part. (Assumed.)
5. Prestige = Breakthrough at the geode floor, player picks when, the Drill is kept. (Assumed.)
6. Ending = the Motherlode after about 3 weeks; "1,000,000 m" can be a post-game brag line. (Assumed.)
