# Phase 2 build spec (M9 to M16)

Read CLAUDE.md first; everything there still applies unless this file changes it. Build only the milestone you are asked for. Every new number goes in `settings.json`. Starting values below are placeholders to tune in the test panel. If a checkbox can't be met or a rule is unclear, stop and ask Oscar. Report each checkbox as pass or fail. (T) = automated test on the headless sim.

## M9: UI basics (M)
- Hover tooltip on every shop row, machine and tier: what it does, current value, next value, next cost.
- "+N" floater over the Vault for each sale, grouped when more than 5 per second (shows the sum).
- Each tier has its own shape and size: iron rough square 14 px with dark outline, copper circle 15 px, gold hexagon 16 px, emerald octagon 18 px, diamond faceted kite 20 px.
- Pad red dot: a steady red dot on any pad with no merge in the last 30 s. Hover shows merges per minute.
- Heat view: hover a slot to tint it blue (item moved in the last 10 s) or red (blocked over 50% of the last 10 s). A small 5-minute coins/s graph under the coin counter.
- [ ] All 5 tiers can be told apart in a greyscale screenshot (Oscar checks with one new tester).
- [ ] (T) Grouped floater shows the exact sum of the sales it groups.
- [ ] (T) A pad with no merge for 30 s reports `idle = true`; one merge resets it.
- [ ] No text under 14 px.

## M10: Economy and cards (M)
- Cores boost diamond output: each Core adds +1 belt speed cap (max 40) and +10% miner rate.
- Deep Drill: new uncapped upgrade, +5% miner rate per level. Cost = 1,000 x 1.18^level x (1 + Depth).
- Depth 3: unlocked by the 3rd Smelt Down; miners drop emerald.
- Card thresholds grow x3 after 1M (`milestoneGrowth` = 3).
- Iron card becomes "base ore value x2" (works at every Depth).
- Factory Level (cards picked) is kept through Smelt Down.
- Blueprint: after Smelt Down, a "Restore last layout" button re-places your pads, skipping blocked slots, paying normal costs.
- Only real diamonds sold count toward 1M.
- [ ] (T) Bot sim reaches 1M diamonds in 14 to 21 days of simulated play, with 70% offline.
- [ ] (T) In that run, the bot makes a new kind of purchase or choice at least every 2 days.
- [ ] (T) Deep Drill always raises coins/s in a scenario where miners are not blocked.
- [ ] (T) Blueprint restores the same pad slots, minus blocked ones.

## M11: Diamond Moment (S)
- Fires on the session's first diamond and when diamonds sold passes 1K, 10K, 100K and 1M.
- 1.2 s visual slow motion (the simulation keeps its speed), an expanding light ring, a jump of +5 semitones on the pop sound.
- Return heap: the offline pile is a heap on the floor beside the Vault whose size grows with hours away; one click sweeps it in.
- [ ] (T) The moment triggers exactly at those thresholds and never twice for one threshold.
- [ ] Turned off by the reduce-motion setting (only the sound plays).

## M12: The look (M)
- Theme: inside a giant geode. Background of concentric crystal rings; each Smelt Down adds a ring in a new hue.
- Palette tokens (all colours come from here): background #120F1A, rings #1F1A2E, belt #2A2F3D, rails #3B4456, accent #9D7CFF, text #EEF0F5, dim text #8E93A6, warning #FF5C6C. Tiers: iron #C3CAD6, copper #E07A3F, gold #F5C542, emerald #2ECC71, diamond #8BEAFF.
- Glowing gems with a soft bloom (glow grows by tier: 0, 2, 4, 6, 10 px). A distinct silhouette per tier (from M9).
- Particles on every pop in the tier colour (4, 8, 14, 20, 30 sparks).
- Camera zooms out slightly with Depth (100%, 95%, 90%, 85%) so the world feels bigger.
- Fonts: Rubik for text, JetBrains Mono for numbers, both OFL; bundle `OFL.txt`.
- Tier mastery: each tier counts merges; at 1K, 10K, 100K it gets a new cosmetic outline.
- In-game name stays "Motherlode Express" until Oscar picks a new one.
- [ ] Every colour in the code comes from the palette tokens.
- [ ] 55 FPS or more with bloom on and a full belt on Oscar's Mac.
- [ ] Rings change after a Smelt Down.

## M13: Rocks and pad filters (M)
- 5 seeded rock slots per run (seed saved), at least 1 in slots 16 to 22. Rocks block pads and miners but items pass over them.
- Pad tier filter: each pad can be set to "any" or one tier; it only holds items of that tier.
- Vein choice after Smelt Down: pick 1 of 3 veins: Rich (7 rocks, +25% item value), Wide (0 rocks), Strange (2 random cards).
- Rush mode: above 20 pops per second, gems render as a glowing stream with chained sparks. Respects reduce-motion and the FPS cap.
- [ ] (T) Same seed, same rocks. At least 1 rock in slots 16 to 22.
- [ ] (T) In 3 seeded runs, the bot's best pad layout is different each time.
- [ ] (T) A filtered pad never holds an item of another tier.

## M14: Above diamond (M)
- Two new tiers: Prism (3 diamonds, value 1,024) and Starstone (3 Prisms, value 4,096). Unlocks cost 2M and 50M coins (tune).
- Goal: the 1M counter counts diamonds sold plus 3 per Prism and 9 per Starstone, because those are real diamonds merged.
- New shapes: Prism = triangle 22 px, Starstone = 8-point star 24 px, with their own colours added to the palette.
- [ ] (T) Selling 1 Prism adds exactly 3 to the diamond counter.
- [ ] (T) Bot reaches the first Prism within 3 days of simulated play.

## M14b: Prism Charge + juice (S)
- Prism Charge: a pad charges while it holds a diamond or better (waiting for a merge), filling in `prismCharge.chargeTicks` ticks. A Prism or better made on a pad charges it at once. A charged pad has `prismCharge.boosts` (5) boosts.
- Each item that moves onto a charged pad uses 1 boost and pays +50% of its value on the spot (`prismCharge.bonus`), with a pink coin burst at the pad. When the boosts run out, the pad can charge again.
- Juice: pop sparks in the tier's own shape; a coin fountain from the Vault on each sale, bigger for higher tiers (a Starstone sets off a small firework); charged pads have pink motes orbiting them (one per boost left) and a charge ring while filling; chained merges send out sparkle rings that grow with each step; a shimmer runs down the rails when the belt is busy. Reduce motion turns off the rings, the shimmer and the fountain.
- Every number in `settings.json`.
- [ ] (T) Holding a diamond for `chargeTicks` ticks charges the pad. A Prism made on a pad charges it at once.
- [ ] (T) An item moving onto a charged pad pays exactly +50% of its value; the 6th item after charging pays nothing extra.
- [ ] (T) Charges and boosts survive save and load.
- [ ] 55 FPS or more with every effect on and a full belt (measured in the browser preview; Oscar checks on his Mac).

## M15: Onboarding, Nugget and Charms (M)
- 5-step guide on a new save: watch a pop, place a pad, buy a miner, buy belt speed, open the shop tabs. Skippable.
- Geode Nugget: about every 4 minutes a nugget lands in the Vault slot and waits 10 s. Click: 60 s of double miner rate. Ignore: it sells normally.
- Crystal Charms: 3 slots, each holding a charm that changes a rule (e.g. "pops on pads pay x2", "copper counts as iron for pops", "miners drop in pairs at half rate"). Swap charms only at milestones. They replace any rule cards.
- [ ] 4 of 5 new testers get their first copper within 60 s without help (Oscar checks).
- [ ] (T) The nugget is clickable for exactly 10 s and never lost at any belt speed.

## M16: Orders (M)
- 3 order cards beside the Vault, each a tier mix (e.g. "15 copper + 4 emerald"). Arriving items fill open orders first.
- A filled order pays 3x those items' coin value plus 1 Seal. Reroll an order for 5% of current coins.
- Seals survive Smelt Down and buy: +1 pad max, +5 pad hold, +1 order slot, +10% miner rate.
- Foreman (Seal upgrade): auto-buys the cheapest pad-hold level; order auto-reroll is a switch, off by default.
- [ ] (T) A bot that fills orders earns at least 25% more than one that only ships diamonds.

## Not now
Refinery (second belt), the Lift, Desk mode, Geode Album, Steam achievements, physics jar, splitter, music, real art beyond code and SVG.

## M17: Arms and Smelters (replaces pads) (L)
Oscar (Dec 7): stopping items on the belt is not fun; use Factorio-style arms that feed smelters instead. Items never stop on the belt now. Where this section and the pad rules in CLAUDE.md or M9–M16 differ, this section wins.
- **Smelter:** a furnace beside the belt (x 656–740) with an arm over its slot. Recipe: `smelter.batch` (3) items of tier T make 1 item of T+1. Click a smelter to cycle its recipe (the Depth ore tier up to cap − 1); changing it empties the bin and furnace but keeps finished items. Placement, drag, right-click refund and rocks work as pads did. 1 free, 25 × 3, max `smelter.max` (8).
- **Tick:** Move → Grab → Drop → Pop → Smelt. Grab: an arm takes an item of its recipe tier off its slot when the bin has room (`smelter.bin`, 3). Drop: Compactors emit, then smelters, then miners. A smelter sets its oldest finished item (queue of `smelter.ready`, 3) into its slot when the slot is empty; a grab then an emit in one tick is a swap. Smelt: a full bin starts the furnace, which takes `smelter.smeltSeconds` (1 s) × `timePerLevel` (0.85)^level of game time.
- **Belt pops:** 3 in a row still merge on the belt as a rare bonus.
- **Renames:** Pad hold → Smelter speed (cost 40 × 1.6, 15 levels). Card Pad hold → Hot Furnace (10% faster). Card +1 free pad → Spare Smelter. Charm Pad Pops → Hot Smelt (each smelt pays its output's value). Seals Pad max → Smelter max, Pad hold → Smelter speed (5% faster per level). Prism Charge: a smelter charges while smelting diamond or better, at once when it outputs a Prism or better; items passing its slot that it does not grab use its boosts.
- **Orders:** may also ask for the tier that brings the most value, however slowly it arrives (a smelter chain turns most ore into a few top-tier items).
- **Save v12:** each pad becomes an empty smelter on the same slot; pad hold levels become Smelter speed levels (max 15); the blueprint keeps slots and recipes.
- [x] (T) Every older test passes with smelters in place of pads (153 tests).
- [x] (T) Free smelter, 1 miner: first copper within 15 s.
- [x] (T) Bot reaches 1M diamonds in 14 to 21 days with 70% offline (15.0 days).
- [x] (T) A bot that fills orders earns at least 25% more than one that only ships (x1.58).
- [ ] Oscar plays it and says whether the arms feel better than pads.
