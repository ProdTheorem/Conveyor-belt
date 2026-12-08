// Player input as commands. Scenes never change SimState themselves: they build a Command and pass it to run().
// Each command is a plain object, so input can be logged, replayed in a test, or sent from another front end.
import {
  SimState, MachineKind, CardId, OfflineReward, BlueprintEntry, canPlace, place, removeMachine, cycleSmelterTier,
  cycleArmFilter, cycleAssemblerRecipe,
} from './sim';
import { BuyMode, UpgradeId, buy } from './shop';
import { pickCard } from './cards';
import { collectOffline, goOffline } from './offline';
import { breakthrough, restoreBlueprint } from './breakthrough';
import { PartId, PartSlot, cancelBuild, equipPart, startBuild, unequip } from './drill';
import { skipGuide } from './guide';

/** Every command, keyed by type: its fields, then what run() returns for it. */
interface Commands {
  /** Buys levels of a shop upgrade. Returns the levels bought. */
  buy: [{ id: UpgradeId; mode: BuyMode }, number];
  /** Puts a machine on a lane slot. Returns false (and changes nothing) if the spot is not allowed. */
  place: [{ kind: MachineKind; index: number; lane: number; slot: number }, boolean];
  /** Takes a machine off the belt, back to the tray. */
  remove: [{ kind: MachineKind; index: number }, void];
  /** Cycles a machine's setting: a smelter's tier, an arm's filter, an Assembler's recipe. Returns true if it changed. */
  cycle: [{ kind: MachineKind; index: number }, boolean];
  /** Picks card `index` of the open offer. Returns the card, or null if no offer is open. */
  pickCard: [{ index: number }, CardId | null];
  /** Sweeps the welcome-back pile in. Returns what it paid, or null if there was none. */
  collectOffline: [object, OfflineReward | null];
  /** Test panel: adds `seconds` of offline time to the pile. */
  timeSkip: [{ seconds: number }, OfflineReward | null];
  /** Breaks through into the next geode. Returns false if it isn't open yet. */
  breakthrough: [object, boolean];
  /** Rebuilds the last layout after a Breakthrough. Returns the machines placed. */
  restoreBlueprint: [object, BlueprintEntry[]];
  /** Starts building a Drill part, or cancels it if it is the one being built. */
  toggleBuild: [{ id: PartId }, 'started' | 'cancelled' | null];
  /** Equips a built Drill part. */
  equip: [{ id: PartId }, boolean];
  /** Empties a Drill slot. */
  unequip: [{ slot: PartSlot }, void];
  skipGuide: [object, void];
}

export type CommandType = keyof Commands;
export type Command = { [K in CommandType]: { type: K } & Commands[K][0] }[CommandType];
export type CommandResult<C extends Command> = Commands[C['type']][1];

const CYCLE: Record<MachineKind, (s: SimState, index: number) => boolean> = {
  smelter: cycleSmelterTier,
  arm: cycleArmFilter,
  assembler: cycleAssemblerRecipe,
};

/** Applies one command to the state. The only way the game's front end changes the sim. */
export function run<C extends Command>(s: SimState, cmd: C): CommandResult<C>;
export function run(s: SimState, cmd: Command): CommandResult<Command> {
  switch (cmd.type) {
    case 'buy': return buy(s, cmd.id, cmd.mode);
    case 'place':
      if (!canPlace(s, cmd.kind, cmd.index, cmd.lane, cmd.slot)) return false;
      return place(s, cmd.kind, cmd.index, cmd.lane, cmd.slot);
    case 'remove': return removeMachine(s, cmd.kind, cmd.index);
    case 'cycle': return CYCLE[cmd.kind](s, cmd.index);
    case 'pickCard': return pickCard(s, cmd.index);
    case 'collectOffline': return collectOffline(s);
    case 'timeSkip': return goOffline(s, cmd.seconds);
    case 'breakthrough': return breakthrough(s);
    case 'restoreBlueprint': return restoreBlueprint(s);
    case 'toggleBuild':
      if (s.drill.building === cmd.id) {
        cancelBuild(s);
        return 'cancelled';
      }
      return startBuild(s, cmd.id) ? 'started' : null;
    case 'equip': return equipPart(s, cmd.id);
    case 'unequip': return unequip(s, cmd.slot);
    case 'skipGuide': return skipGuide(s);
  }
}
