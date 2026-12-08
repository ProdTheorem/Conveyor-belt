# Motherlode Express (working title)

A simple, original idle factory game inside a giant geode: belts carry ore, smelters with arms turn 3 gems into 1 of the next tier (iron, copper, gold, emerald, diamond), and everything feeds the Great Drill, which digs deeper with every gem and is upgraded with visible parts. The goal is to drill to the Motherlode at the geode's centre (the old 1,000,000 diamonds goal is retired). Built by Oscar with Claude Code. Placeholder art only; game mechanics come first. Mood reference: Nodebuster (inspiration only, never copy).

This file is the build spec. Read it fully before every task. Build only the milestone you are asked for.

**New direction (Dec 7): read `SPEC_DRILL.md` first.** It holds the pitch, the design rules, the testing policy and milestones D1 to D5. Where it differs from this file or SPEC_PHASE2.md, SPEC_DRILL.md wins. Sections 1 to 6 below describe the game as built through M17 and stay the reference for systems that are kept.


Stack: TypeScript + Phaser 3 + Electron, 1280x720. `npm run dev` runs the game; `npm test` runs vitest. Placeholder shapes, one pop sound.
Folders: `src/sim/` (pure simulation, no Phaser), `src/game/` (drawing, input), `tests/`. Every number lives in `settings.json`. Tests marked (T) run on the headless sim. The reference machine is Oscar's Mac (model noted in the README).

## 1. Milestones (one AI session each, each playable)

**M1: Flow.** Belt, 1 miner, Vault, coins, coins/s, "Buy miner" button, `settings.json`, number format, F1 panel (speed 1/10/100x, +1K coins, FPS).
- [ ] (T) 1 miner: items sold per second = 1.0 ±0.05 over 60 s, after a 15 s warm-up.
- [ ] (T) Miners 2–6 go to slots 3, 6, 9, 12, 15. A 7th purchase is refused.
- [ ] (T) At 10x game speed, 60 s gives 10x the coins of 1x (±2%).
- [ ] (T) Format: 999 → "999", 1,234 → "1.23K", 1.5e15 → "1.50Qa".
- [ ] 55 FPS or more, averaged over 10 s with 24 items, on the reference Mac.

**M2: Pops + pads + juice.** Merge rule, copper cap, pad tray (1 free pad, more to buy), right-click to remove, squash-and-pop, rising pitch, sparks.
- [ ] (T) Free pad on slot 22, 1 miner: first copper within 15 s.
- [ ] (T) `pop()` on I,I,I,I in slots 20–23 gives copper in 23 and iron in 20. Six irons give 2 coppers.
- [ ] (T) A pad releases its item when the slot behind holds a different tier.
- [ ] (T) Coins/s with 1 pad is at least 1.2x coins/s with 0 pads.
- [ ] Each chained merge is one semitone higher; the pitch resets after 500 ms (shown in the console log).

**M3: Shop.** Tabs: Miners (count, speed), Belt (speed, tier unlocks), Machines (pads, pad hold). Buttons x1/x10/Max. "Miners blocked X%" stat.
- [ ] (T) Cost of level n = base × growth^n for every upgrade.
- [ ] (T) Max buys the most levels you can afford. Coins never go below 0.
- [ ] (T) 6 miners at rate 10, 4 pads, hold 64: belt speed 5 → 10 raises coins/s by at least 50%.
- [ ] (T) 6 miners, rate 3, speed 10, 4 pads: hold 16 → 64 takes diamonds/s from 0 to above 0.
- [ ] Unaffordable rows show at 40% opacity; affordable rows have a glow outline.

**M4: Test panel.** A live slider for each settings key, export to `settings.export.json`, "spawn tier X at slot Y", 3 snapshots, stress fill, diamonds/s readout.
- [ ] A slider change takes effect on the next tick (shown in the readout).
- [ ] The exported JSON keys match `settings.json`.
- [ ] Load a snapshot, then save it: the JSON is identical.

**M5: Save + offline.** Autosave, load, welcome-back pile, time skip (+1h/+8h/+3d), reset.
- [ ] (T) Save → load → save gives identical JSON, apart from `savedAt`.
- [ ] (T) +1h pays 0.70 × the 60 s average × 3600 (±1%). +3d pays the capped amount.
- [ ] (T) Away for 59 s: no screen, no reward.
- [ ] Collect adds the coins and diamonds. Cards earned appear after Collect.

**M6: Cards.** Progress bar, pick-1-of-3 overlay, 10 cards.
- [ ] (T) Crossing 2 thresholds at once queues 2 overlays.
- [ ] (T) Maxed cards are never offered. The same seed gives the same offers.
- [ ] (T) Each card raises coins/s in its scenario in `tests/cards.test.ts`.

**M7: Compactor + goal.** The Compactor and a "Diamonds X / 1,000,000" counter.
- [ ] (T) A Compactor set to iron absorbs 6 iron and emits 1 gold. In a saturated scenario, coins/s rises by at least 10%.

**M8: Smelt Down.** A button, a confirm dialog, the rewards.
- [ ] (T) Coins and upgrades reset. Diamonds sold, Depth, Cores and belt cap are kept.
- [ ] (T) At Depth 2, miners drop gold.

## 2. Not now
Splitter, placement preview, factory card, Steam, phone, achievements, music, story, a second belt, cloud saves, focus mode, payments, localisation, real art.

## 3. Mechanic rules

**Layout (px):** Top bar y 0–56. Belt x 600–640. Slot i covers y 72+24i to 96+24i, so slots 0–23 end at y 648. Vault x 560–680, y 656–716. Miners x 520–590, beside their slots. Pad tray x 660–760. Shop x 960–1280. Test panel x 0–280.

**Tick:** `beltSpeed` × game speed ticks per second. Fixed step, at most 200 ticks per frame. The order inside a tick:
1. **Move:** From slot 23 up to 0. Slot 23 sells to the Vault. Other items move down 1 slot if it is empty (including one emptied this tick), unless a pad holds them.
2. **Drop:** Miner progress grows by minerRate/beltSpeed per tick, capped at 1. At 1, the miner drops into its slot if it is empty. So a miner drops at most 1 item per tick and holds at most 1.
3. **Pop:** Scan i from 23 down to 2. If slots i, i−1 and i−2 hold the same tier T, and T is below the unlocked cap, slot i becomes T+1 and the other two empty. Continue from i−3 and repeat passes until nothing merges. In a run of 4, the bottom 3 merge.
4. **Timers:** Every pad timer goes down by 1.

**Pad (smart, replaced by smelters in M17; see SPEC_PHASE2.md):** The timer resets to `padHoldTicks` when an item enters the pad or a merge lands on it. The pad holds its item only while the timer is above 0, the item is below the cap, and the slot behind it is empty or holds the same tier. Past a same-tier run behind it, the next item must be empty or a lower tier (lower tiers can still merge up into the third); a higher tier there releases the pad (M10 jam fix). So it never holds a mixed queue or cuts throughput.
- **Merge condition:** A pad merges tier-k items when 2 × beltSpeed / r_k ≤ padHoldTicks. Here r_k is the tier-k arrival rate per second. Pads in a row each climb one tier.
- **Placement:** Any slot 0–22, even an occupied slot or a miner slot. 1 machine per slot. Dragging a pad away releases its item. Right-click refunds 100%.

**Faster belt:** Belt capacity is about beltSpeed items per second. Speed raises income only when miners are blocked; the shop shows "Miners blocked X%". Otherwise the extra speed weakens pads, which the player fixes with more pad hold.

**Tiers:** Iron 1, copper 4, gold 16, emerald 64, diamond 256. Each merge adds 33% value. Copper is unlocked from the start; gold, emerald and diamond are bought in the Belt tab. Nothing merges above the unlocked tier.

**Vault:** Coins += value × Vault multiplier × (1 + 0.25 × Cores). Diamonds sold count toward the goal.

**Compactor:** Set to iron, copper or gold. Items of that tier are absorbed on entering its slot and don't take up the slot. Every 6 absorbed, it emits 1 item two tiers higher into its slot once the slot is empty. Its count is saved.

**Cards:** Trigger at lifetime coins of 100, 1K, 10K, 100K, 1M, then every ×3 (M10). The game pauses. Pick 1 of 3 different cards from a saved, seeded RNG. Cards repeat across offers; maxed cards are skipped. The 10 cards:
- miners +25% rate
- pad hold +8 ticks
- belt +1 level
- free miner
- Vault ×1.25
- base ore value ×2 (the tier miners drop at the current Depth)
- offline cap +2 h
- 5% chance a pop skips a tier (within the cap)
- Compactor needs 5
- +1 free pad

**Offline:** Away 60 s or more: coins = 0.70 × last 60 s average coins/s × min(time away, cap). Diamonds use the same formula. Coins count toward milestones; offline diamonds count toward the next Smelt Down but never toward the 1M goal (only diamonds sold on the belt do). Overlays queue after Collect. Cap = 8 h + 1 h per Factory Level (cards picked, kept through Smelt Down), max 24 h. Away under 60 s, or a clock that went backwards: nothing.

**Smelt Down:** Available at 1,000 diamonds sold this run, then 8,000, then 80,000 × 1.15^n. It resets coins, upgrades, pads and cards. It keeps diamonds sold, Factory Level, and tier unlocks up to the current Depth, and saves the placed pad slots as a blueprint ("Restore last layout" re-places them at normal prices, skipping blocked slots). Each one grants +1 Core, +`beltCapStep` belt speed cap (now 0), and +1 Depth (max 3). Each Core adds +1 belt speed cap (overall max 40), +10% miner rate and +25% Vault value. Miners drop copper at Depth 1, gold at Depth 2 and emerald at Depth 3.

**Deep Drill (M10):** Uncapped upgrade in the Miners tab, +5% miner rate per level. Cost = 1,000 × 1.18^level × (1 + Depth).

**No timers:** Nothing ever requires waiting. Offline is only a bonus.

**Number format:** Below 1,000, whole numbers. From 1,000 up, 3 significant digits with K, M, B, T, Qa, Qi. From 1e21 up, 1.23e21.

**Sanity check (Python sim of the pre-M10 rules; superseded by the M10 bot in `src/sim/bot.ts`, which reaches 1M in about 15.5 days with 70% offline):** First copper at 12.5 s. One belt peaks at 0.15–0.22 diamonds/s, so prestige is needed. Depth 1 gives about 0.75/s; Depth 2 at speed 30 about 1.2/s. That is about 10 days of running time, or roughly 2–3 weeks with 70% offline. First diamond is estimated at 60–90 min of active play, paced by the 50K unlock at about 23 coins/s. Not yet measured: verify it in M5 with time skip.

## 4. Starting numbers (`settings.json`, tune in the test panel)

| Key | Start | Growth / cap |
|---|---|---|
| minerRate (drops/s) | 1.0 | ×1.15 per level; max 1 per tick |
| minerCount | 1 | cost 20 ×4; max 6 |
| cost.minerSpeed | 10 | ×1.25 |
| deepDrill | +5% rate/level | cost 1,000 ×1.18, × (1 + Depth); no max |
| beltSpeed (slots/s) | 2.0 | ×1.2 per level; cap 9, +1 per Core, max 40 |
| cost.beltSpeed | 15 | ×1.3 |
| pads | 1 free | 25 ×3; max 8 |
| padHoldTicks | 8 | +8 per level, max 128; cost 40 ×1.6 |
| tier unlocks | copper free | gold 200, emerald 4,000, diamond 50,000 |
| compactor | 20,000 | ×3; max 2 |
| offline | 0.70 | cap 8 h +1 h per level, max 24 h |
| milestones | 100 … 1M | ×3 after that |
| smeltDown | 1,000 diamonds | 8,000; then 80,000 × 1.15^n |
| juice | pop 125%/120 ms | +1 semitone, 500 ms reset; sparks 4/8/14/20/30 |

## 5. Controls (mouse only)
- **Click:** buy, x1/x10/Max, card, Collect, Smelt Down, gear, mute.
- **Drag:** from the tray onto a slot, or move a placed machine. An invalid drop snaps back.
- **Right-click:** remove a machine for a full refund.
- **Hover:** tooltip with the effect and next cost.
- **F1:** test panel, dev builds only.

## 6. Save rules
- **File:** `save.json` in Electron's app data folder. Write `save.tmp`, then rename it. localStorage only as a browser fallback.
- **Fields:** `version` (1), `savedAt`, coins, lifetime coins, diamonds sold (total and this run), upgrade levels, tier unlocks, slots, machines (type, slot, timer, Compactor count), miner progress, cards picked, RNG state, pending overlays, 60 s averages, Depth, Cores, volume/mute.
- **When:** Every 30 s, after any purchase, card or Smelt Down, and on quit.
- **Load:** Migrate old versions step by step, apply the offline rule, then restore the state exactly.

## 7. AI working rules
1. Build only the current milestone.
2. Every number goes in `settings.json`, starting in M1.
3. The sim never imports Phaser.
4. Done = every checkbox of the current milestone passes. Report each result. From D1 on, follow the testing policy in SPEC_DRILL.md: a small core suite of rule tests (about 10 to 15), no balance bot, old tests parked in `tests/legacy/`. Don't add a (T) test for something the milestone doesn't mark (T).
5. If a criterion can't be met or a rule is unclear, stop and ask Oscar.

## Confirmed decisions (Dec 2)
- Smelt Down prestige in M8 is in scope.
- Tier unlocks cost coins (gold 200, emerald 4,000, diamond 50,000).
- No splitter for now. The Compactor replaces the combining machine.
- The first pad is free.
- M10 (Dec 2): see SPEC_PHASE2.md. Each Core adds +1 belt cap and +10% miner rate; only belt-sold diamonds count toward 1M; only the Factory Level count survives Smelt Down; the pad jam fix above; balance numbers retuned with the bot.
- M13 (Dec 2): rocks never spawn on the 6 miner slots (miners never move); every run has rocks, the first included (older tests switch them off with `rocks.count` 0); Strange = 5 rocks + 2 seeded free cards that count toward Factory Level. Rocks block all machines. The bot picks its pad layout by a short benchmark sim.
- M15 (Dec 2): Crystal Charms are all owned from the start; their 3 slots open at the 1K, 100K and 9M card milestones and stay open through Smelt Down, with the charms; swaps only while a card overlay is open. Lucky Pop and Tight Press left the cards for charms (8 cards remain). The Geode Nugget floats over the Vault (never blocks slot 23); click = 60 s of ×2 miner rate, ignored = sells for 10 × the Depth ore value. A new save starts with the free pad on slot 22 (or the lowest free slot to 16).
- M16 (Dec 3): orders fill from Vault arrivals (taking turns between orders), size from measured arrival rates and open at 100 coins; diamonds into orders count toward 1M. Seal upgrades cost ceil(1.5^level) Seals (pad max ×4, pad hold ×10, order slot ×2, miner rate no max; Foreman 3). Seals and Seal upgrades survive Smelt Down; orders start fresh. Foreman auto-reroll (off by default) rerolls an order idle 60 s whose tier stopped arriving.
- M17 (Dec 7): pads are gone. Arms grab items off the belt into smelters (3 of a tier make 1 of the next), so items never stop on the belt. See SPEC_PHASE2.md M17.
- Great Drill (Dec 7): the end goal is the Great Drill, not 1M diamonds. The Drill digs only from delivered gems, its parts are paid with delivered gems, coins only buy factory things, parts swap freely, and prestige becomes the Breakthrough (factory resets, Drill kept). Charms, Seals, Orders, Nugget, Compactor, rocks, Prism/Starstone and Smelt Down are hidden in D1 and removed later. See SPEC_DRILL.md.
- D1 (Dec 7): the Great Drill replaces the Vault (SPEC_DRILL.md). Burn rate lowered to 0.2/s, Ember 0.4/s, so the Drill doesn't eat every gem. Old tests live in `tests/legacy/` (not run); `npm test` runs the core suite. The Deep Drill upgrade shows as "Sharper Picks".
- D3 (Dec 7): lanes (SPEC_DRILL.md D3). Only the main lane feeds the Drill until the Twin Intake; the Miners row adds a miner to every lane; the hidden legacy systems are deleted (save v15).
- U2 (Dec 8): one tabbed side panel (Drill, Machines, Upgrades) holds the shop; the Drill spans every lane with a hatch per lane (closed hatches sell); the world camera zooms out to fit the lanes (SPEC_DRILL.md U2).
- Supply cap (Dec 2): all miners together drop at most `minerSupplyCap` (0.8, tuned to 0.5 in M10) × belt speed. Miner speed maxes out at the cap until belt speed rises. This keeps pads in a row from jamming a flooded belt.

## Workflow
- Work on a branch per milestone (`m1-flow`, `m2-pops`, ..., `d1-drill`). Commit when the milestone's checkboxes pass, then push and open a pull request when Oscar asks.
- Keep answers and reports short. Report each checkbox as pass or fail.
