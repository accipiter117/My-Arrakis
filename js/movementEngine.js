// movementEngine.js
//
// Phase 6: Shipment and Movement. Same discipline as biddingEngine.js:
// every action goes through a canX() validator before an executeX() mutator,
// and the AI calls the identical functions a human action would.
//
// Storm-sector blocking (no ship/move into, out of, or through a storm
// sector) is deliberately stubbed via an injected callback rather than
// hardcoded, since sector data isn't finalized yet. Once it is, wiring in
// a real isSectorInStorm(territoryId, sector) implementation is a one-line
// change at each of the two TODO markers below, not a redesign.

import { fighters, isAdvisorTerritory, afterMove } from './advisors.js';
import { noteRicheseMove } from './noField.js';
import { recordTrigger } from './techTokens.js';
import { balisetBlocks } from './choam.js';
import { promiseBlocksEntry } from './negotiation.js';
import { spendingPower, paySpice } from './allySupport.js';
import { logSpice } from './publicLog.js';
const ORNITHOPTER_STRONGHOLDS = ['arrakeen', 'carthag'];

// --- Shared helpers --------------------------------------------------------

function hasOrnithopterAccess(state, factionId) {
  return ORNITHOPTER_STRONGHOLDS.some(strongholdId => fighters(state, factionId, strongholdId) > 0); // advisors give no ornithopters
}

function moveRangeFor(state, factionId, cyborgsMoving = 0) {
  const hasOrnithopters = hasOrnithopterAccess(state, factionId);
  const isFremen = factionId === 'fremen';

  // CHOAM's Kulon: one extra territory this turn.
  const kulon = factionId === 'choam' && state.choamEffects?.kulon ? 1 : 0;
  // Richese Ornithopter card: this move may go up to 3 territories.
  if (state.meta?.ornithopterFar === factionId && !hasOrnithopters) return Math.max(3, 1 + kulon);
  if (hasOrnithopters) return 3 + kulon;
  if (kulon) return 1 + kulon;
  // Ixians: Cyborgs move 2, and Suboids move 2 when accompanied by a Cyborg.
  // Karama against Cyborg and Suboid movement: 1 territory this turn.
  if (factionId === 'ixians') return cyborgsMoving > 0 && !state.meta?.ixianMoveLimited ? 2 : 1; // capped at 3 even for Fremen; desert knowledge doesn't make the 'thopter fly faster, confirmed ruling
  if (isFremen) return 2;
  return 1;
}

function allyOf(state, factionId) {
  return (state.alliances ?? []).find(a => a.factions.includes(factionId))?.factions.find(f => f !== factionId) ?? null;
}

// Allies may never share a territory, except the Polar Sink.
function allyOccupies(state, factionId, territoryId) {
  if (territoryId === 'polarSink') return false;
  const ally = allyOf(state, factionId);
  return Boolean(ally && (state.factions[ally]?.forces.onBoard[territoryId] ?? 0) > 0);
}

function isStrongholdBlocked(state, territoryId, movingFactionId) {
  const territoryType = state.board.territories[territoryId]?.type;
  if (territoryType !== 'stronghold') return false;

  // Bene Gesserit advisors never count towards the two-faction limit.
  const occupants = Object.keys(state.factions).filter(fid =>
    fid !== movingFactionId && fighters(state, fid, territoryId) > 0
  );
  return occupants.length >= 2;
}

// Returns every territory reachable within `maxHops` adjacency steps,
// respecting the stronghold-block rule at each step. Sector/storm blocking
// is NOT yet applied here, see isSectorInStormCheck TODO below.
// The storm (project owner's sector rule: each territory lies mostly in one sector,
// its stormSector). No forces may ship into, move into, out of or through a
// territory whose sector the storm is in, whatever its terrain; the Polar Sink is
// never in storm, and the HMS travels above it.
function territoryInStorm(state, territoryId) {
  if (territoryId === 'polarSink' || territoryId === 'hms') return false;
  const pos = state.board?.stormPosition;
  const sector = state.board?.territories?.[territoryId]?.stormSector;
  return pos != null && sector != null && sector === pos;
}

function reachableTerritories(state, factionId, fromTerritoryId, maxHops) {
  const territories = state.board.territories;
  const visited = new Set([fromTerritoryId]);
  let frontier = [fromTerritoryId];

  for (let hop = 0; hop < maxHops; hop++) {
    const nextFrontier = [];
    for (const current of frontier) {
      const neighbors = territories[current]?.adjacentDraft ?? [];
      for (const neighbor of neighbors) {
        if (visited.has(neighbor)) continue;
        if (isStrongholdBlocked(state, neighbor, factionId)) continue;
        if (territoryInStorm(state, neighbor)) continue; // never into or through the storm
        visited.add(neighbor);
        nextFrontier.push(neighbor);
      }
    }
    frontier = nextFrontier;
  }

  visited.delete(fromTerritoryId);
  return Array.from(visited);
}

// --- Shipment ---------------------------------------------------------

function shipmentCostPerForce(state, factionId, destinationTerritoryId) {
  const isStronghold = state.board.territories[destinationTerritoryId]?.type === 'stronghold';
  const baseCost = isStronghold
    ? state.rulesConfig.official.shippingCostPerForce.toStronghold
    : state.rulesConfig.official.shippingCostPerForce.toOtherTerritory;

  // The Guild ships at half price, and so does the Guild's ally (alliance advantage),
  // and anyone paying with a Karama card for this shipment.
  if (factionId === 'guild' || allyOf(state, factionId) === 'guild' || state.meta?.karamaHalfPrice === factionId) {
    return baseCost * state.rulesConfig.official.guildShippingDiscount;
  }

  // Fremen ship free onto the Great Flat or within two territories of it,
  // per their faction ability. Exact-range check needs the territory graph
  // distance from 'theGreatFlat', using the same reachableTerritories() BFS
  // at radius 2 rather than a hardcoded list.
  if (factionId === 'fremen') {
    const freeZone = new Set([
      'theGreatFlat',
      ...reachableTerritories(state, factionId, 'theGreatFlat', 2)
    ]);
    if (freeZone.has(destinationTerritoryId)) return 0;
  }

  return baseCost;
}

function canShip(state, factionId, destinationTerritoryId, amount) {
  if (amount <= 0) return { ok: false, reason: 'Shipment amount must be positive.' };
  if ((state.factions[factionId].forces.reserve ?? 0) < amount) {
    return { ok: false, reason: 'Not enough forces in reserve.' };
  }
  if (isStrongholdBlocked(state, destinationTerritoryId, factionId)) {
    return { ok: false, reason: 'Stronghold already occupied by two other factions.' };
  }
  if (promiseBlocksEntry(state, factionId, destinationTerritoryId)) return { ok: false, reason: promiseBlocksEntry(state, factionId, destinationTerritoryId) };
  if (destinationTerritoryId === 'hms' && (factionId !== 'ixians' || !state.board.hms?.placed)) {
    return { ok: false, reason: 'Only the Ixians may ship straight into the Hidden Mobile Stronghold; others enter from the territory it is over.' };
  }
  if (allyOccupies(state, factionId, destinationTerritoryId)) {
    return { ok: false, reason: 'Your ally already has forces there; allies may only share the Polar Sink.' };
  }
  if (territoryInStorm(state, destinationTerritoryId)) {
    return { ok: false, reason: 'That territory is in the storm: nothing can be shipped there.' };
  }

  const costPerForce = shipmentCostPerForce(state, factionId, destinationTerritoryId);
  // Guild ships at half price, rounded up (rulebook), which is the only
  // way a fractional per-force rate appears. Rounding the TOTAL keeps
  // spice a whole number; without it the Guild accumulated half-spice.
  const totalCost = Math.ceil(costPerForce * amount);
  if (totalCost > spendingPower(state, factionId)) {
    return { ok: false, reason: 'Not enough spice for this shipment.' };
  }
  return { ok: true, totalCost };
}

// Starred forces (Sardaukar, Fedaykin) ship first unless the caller asks
// for fewer: they are the strongest units, and an earlier version never
// shipped them at all, leaving them stranded in reserve all game.
function executeShipment(state, factionId, destinationTerritoryId, amount, starredRequested) {
  const check = canShip(state, factionId, destinationTerritoryId, amount);
  if (!check.ok) throw new Error(check.reason);

  const forces = state.factions[factionId].forces;
  const starred = Math.min(amount, forces.starredReserve ?? 0, starredRequested ?? amount);
  paySpice(state, factionId, check.totalCost, 'ship'); // own spice first, then any ally pledge
  forces.reserve -= amount;
  forces.onBoard[destinationTerritoryId] = (forces.onBoard[destinationTerritoryId] ?? 0) + amount;
  if (starred > 0) {
    forces.starredReserve -= starred;
    forces.starredOnBoard[destinationTerritoryId] = (forces.starredOnBoard[destinationTerritoryId] ?? 0) + starred;
  }

  // Guild collects payment directly rather than the bank, per their ability.
  if (factionId !== 'guild' && state.factions.guild && check.totalCost > 0) {
    // Only applies if Guild is actually the one shipping the player in,
    // i.e. always true for any off-planet shipment while Guild is in the game.
    state.factions.guild.spice += check.totalCost;
    logSpice(state, 'guild', check.totalCost, 'shipIncome');
  } else {
    state.spiceBank.totalInCirculation -= check.totalCost;
  }

  // Tech Tokens: a shipment from off-planet triggers Heighliners. Fremen
  // forces come from the deep desert, not off-planet, so theirs does not
  // (the same reading as Bene Gesserit Spiritual Advisors).
  if (factionId !== 'fremen') recordTrigger(state, 'heighliner', factionId);

  // Bene Gesserit: free 1-force shipment into the Polar Sink whenever any
  // OTHER faction ships from off-planet. Reactive trigger, not yet auto-fired
  // here since it needs a "does BG want to use it" decision point for the
  // AI/human layer, flagged rather than silently applied.
  // TODO: expose this as a triggered opportunity after executeShipment
  // resolves, when state.factions.gesserit exists and factionId !== 'gesserit'.

  return state;
}

// --- Movement -----------------------------------------------------------

function canMove(state, factionId, fromTerritoryId, toTerritoryId, amount, starredRequested) {
  if (amount <= 0) return { ok: false, reason: 'Move amount must be positive.' };
  if ((state.factions[factionId].forces.onBoard[fromTerritoryId] ?? 0) < amount) {
    return { ok: false, reason: 'Not enough forces in the origin territory.' };
  }
  if (state.factions[factionId].hasMovedThisTurn) {
    return { ok: false, reason: 'Only one force move is allowed per faction per turn.' };
  }
  if (territoryInStorm(state, fromTerritoryId)) {
    return { ok: false, reason: 'Those forces are in the storm: they cannot move out this turn.' };
  }

  // Elite forces in the group (default: as many as possible, as executeMove does).
  const eliteHere = state.factions[factionId].forces.starredOnBoard?.[fromTerritoryId] ?? 0;
  const range = moveRangeFor(state, factionId, starredRequested ?? Math.min(amount, eliteHere));
  const reachable = reachableTerritories(state, factionId, fromTerritoryId, range);
  if (!reachable.includes(toTerritoryId)) {
    return { ok: false, reason: `${toTerritoryId} is not reachable within this faction's movement range.` };
  }
  if (promiseBlocksEntry(state, factionId, toTerritoryId)) return { ok: false, reason: promiseBlocksEntry(state, factionId, toTerritoryId) };
  if (balisetBlocks(state, factionId, toTerritoryId)) {
    return { ok: false, reason: 'CHOAM played Baliset: you may not move into that territory this turn (you may still ship in).' };
  }

  // Allies may not enter any territory (except the Polar Sink) in which
  // their ally already has a force, per the rulebook's alliance constraint.
  if (toTerritoryId !== 'polarSink') {
    const alliance = (state.alliances ?? []).find(a => a.factions.includes(factionId));
    if (alliance) {
      const allyId = alliance.factions.find(id => id !== factionId);
      if ((state.factions[allyId]?.forces.onBoard[toTerritoryId] ?? 0) > 0) {
        return { ok: false, reason: `Cannot move into ${toTerritoryId}, ally ${allyId} already has forces there.` };
      }
    }
  }

  return { ok: true };
}

function executeMove(state, factionId, fromTerritoryId, toTerritoryId, amount, starredRequested) {
  const check = canMove(state, factionId, fromTerritoryId, toTerritoryId, amount);
  if (!check.ok) throw new Error(check.reason);

  // Starred forces travel with the group (starred first by default), and
  // never more starred can stay behind than the forces that remain.
  const forces = state.factions[factionId].forces;
  // Bene Gesserit: remember the types at both ends before the move (advisors).
  const bgMove = factionId === 'gesserit' ? { destHadBg: (forces.onBoard[toTerritoryId] ?? 0) > 0, destWasAdvisor: isAdvisorTerritory(state, toTerritoryId),
    movingWereAdvisors: isAdvisorTerritory(state, fromTerritoryId), wantAdvisors: state.meta?.bgMoveAsAdvisors } : null;
  if (factionId === 'richese') noteRicheseMove(state, fromTerritoryId, toTerritoryId, amount, forces.onBoard[fromTerritoryId]);
  const starredHere = forces.starredOnBoard?.[fromTerritoryId] ?? 0;
  const remaining = forces.onBoard[fromTerritoryId] - amount;
  const starred = Math.max(starredHere - remaining, Math.min(amount, starredHere, starredRequested ?? amount));
  if (starred > 0) {
    forces.starredOnBoard[fromTerritoryId] -= starred;
    if (forces.starredOnBoard[fromTerritoryId] <= 0) delete forces.starredOnBoard[fromTerritoryId];
    forces.starredOnBoard[toTerritoryId] = (forces.starredOnBoard[toTerritoryId] ?? 0) + starred;
  }

  state.factions[factionId].forces.onBoard[fromTerritoryId] -= amount;
  if (state.factions[factionId].forces.onBoard[fromTerritoryId] === 0) {
    delete state.factions[factionId].forces.onBoard[fromTerritoryId];
  }
  state.factions[factionId].forces.onBoard[toTerritoryId] =
    (state.factions[factionId].forces.onBoard[toTerritoryId] ?? 0) + amount;
  state.factions[factionId].hasMovedThisTurn = true;
  if (bgMove) afterMove(state, fromTerritoryId, toTerritoryId, bgMove);

  return state;
}

// --- Fremen worm riding ------------------------------------------------------
// After a Nexus, Fremen forces where a worm appeared may ride it to any one
// territory, subject to storm and occupancy. It happens in the Spice Blow
// phase and does not count as the Fremen's movement for the turn.

function canRideWorm(state, fromTerritoryId, toTerritoryId) {
  const fremen = state.factions.fremen;
  if (!fremen || !(fremen.forces.onBoard[fromTerritoryId] > 0)) return { ok: false, reason: 'No Fremen forces there to ride.' };
  if (!state.board.territories[toTerritoryId]) return { ok: false, reason: 'Unknown territory.' };
  // The Hidden Mobile Stronghold only exists once the Ixians have placed it.
  if (toTerritoryId === 'hms' && !state.board.hms?.placed) return { ok: false, reason: 'There is no Hidden Mobile Stronghold in this game.' };
  if (toTerritoryId === fromTerritoryId) return { ok: false, reason: 'Already there.' };
  if (promiseBlocksEntry(state, 'fremen', toTerritoryId)) return { ok: false, reason: promiseBlocksEntry(state, 'fremen', toTerritoryId) };
  if (isStrongholdBlocked(state, toTerritoryId, 'fremen')) return { ok: false, reason: 'That stronghold already holds two other factions.' };
  if (allyOccupies(state, 'fremen', toTerritoryId)) return { ok: false, reason: 'Your ally already has forces there.' };
  if (territoryInStorm(state, fromTerritoryId) || territoryInStorm(state, toTerritoryId)) return { ok: false, reason: 'Riders may not leave or enter a territory in storm.' };
  return { ok: true };
}

function rideWorm(state, fromTerritoryId, toTerritoryId) {
  const check = canRideWorm(state, fromTerritoryId, toTerritoryId);
  if (!check.ok) throw new Error(check.reason);
  const forces = state.factions.fremen.forces;
  const amount = forces.onBoard[fromTerritoryId];
  const starred = forces.starredOnBoard?.[fromTerritoryId] ?? 0;
  delete forces.onBoard[fromTerritoryId];
  forces.onBoard[toTerritoryId] = (forces.onBoard[toTerritoryId] ?? 0) + amount;
  if (starred) {
    delete forces.starredOnBoard[fromTerritoryId];
    forces.starredOnBoard[toTerritoryId] = (forces.starredOnBoard[toTerritoryId] ?? 0) + starred;
  }
  return { from: fromTerritoryId, to: toTerritoryId, amount };
}

function resetTurnMovementFlags(state) {
  for (const factionId of Object.keys(state.factions)) {
    state.factions[factionId].hasMovedThisTurn = false;
  }
  return state;
}

// --- Spacing Guild, advanced: cross-ship and ship back to reserves --------------
// Instead of shipping from reserves, the Guild may ship forces from one
// territory to another (the normal Guild rate for the destination), or from a
// territory back to reserves at 1 spice per 2 forces (rounded up).
function canCrossShip(state, factionId, from, to, amount) {
  if (factionId !== 'guild') return { ok: false, reason: 'Only the Spacing Guild can ship across the planet.' };
  const here = state.factions.guild.forces.onBoard[from] ?? 0;
  if (amount < 1 || amount > here) return { ok: false, reason: 'Not that many Guild forces there.' };
  if (from === to || !state.board.territories[to]) return { ok: false, reason: 'Choose a different territory.' };
  if (isStrongholdBlocked(state, to, 'guild')) return { ok: false, reason: 'Stronghold already occupied by two other factions.' };
  if (promiseBlocksEntry(state, 'guild', to)) return { ok: false, reason: promiseBlocksEntry(state, 'guild', to) };
  if (allyOccupies(state, 'guild', to)) return { ok: false, reason: 'Your ally already has forces there.' };
  if (territoryInStorm(state, from) || territoryInStorm(state, to)) return { ok: false, reason: 'The storm is over one of those territories.' };
  const totalCost = Math.ceil(shipmentCostPerForce(state, 'guild', to) * amount);
  if (totalCost > spendingPower(state, 'guild')) return { ok: false, reason: 'Not enough spice.' };
  return { ok: true, totalCost };
}

function executeCrossShip(state, factionId, from, to, amount) {
  const check = canCrossShip(state, factionId, from, to, amount);
  if (!check.ok) throw new Error(check.reason);
  paySpice(state, 'guild', check.totalCost, 'ship');
  state.spiceBank.totalInCirculation -= check.totalCost; // the Guild's own fare goes to the bank
  const forces = state.factions.guild.forces;
  forces.onBoard[from] -= amount;
  if (forces.onBoard[from] <= 0) delete forces.onBoard[from];
  forces.onBoard[to] = (forces.onBoard[to] ?? 0) + amount;
  return { from, to, amount, cost: check.totalCost };
}

function canRetreatToReserves(state, factionId, from, amount) {
  if (factionId !== 'guild') return { ok: false, reason: 'Only the Spacing Guild can ship back to reserves.' };
  const here = state.factions.guild.forces.onBoard[from] ?? 0;
  if (amount < 1 || amount > here) return { ok: false, reason: 'Not that many Guild forces there.' };
  const totalCost = Math.ceil(amount / 2);
  if (totalCost > spendingPower(state, 'guild')) return { ok: false, reason: 'Not enough spice.' };
  return { ok: true, totalCost };
}

function executeRetreatToReserves(state, factionId, from, amount) {
  const check = canRetreatToReserves(state, factionId, from, amount);
  if (!check.ok) throw new Error(check.reason);
  paySpice(state, 'guild', check.totalCost, 'ship');
  state.spiceBank.totalInCirculation -= check.totalCost;
  const forces = state.factions.guild.forces;
  forces.onBoard[from] -= amount;
  if (forces.onBoard[from] <= 0) delete forces.onBoard[from];
  forces.reserve += amount;
  return { from, amount, cost: check.totalCost };
}

export {
  territoryInStorm,
  canCrossShip,
  executeCrossShip,
  canRetreatToReserves,
  executeRetreatToReserves,
  canRideWorm,
  rideWorm,
  hasOrnithopterAccess,
  moveRangeFor,
  isStrongholdBlocked,
  reachableTerritories,
  shipmentCostPerForce,
  canShip,
  executeShipment,
  canMove,
  executeMove,
  resetTurnMovementFlags
};
