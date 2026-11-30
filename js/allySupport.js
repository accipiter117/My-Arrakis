// js/allySupport.js
//
// Alliance advantage: allies may help pay for each other's treachery cards
// and shipments. At the start of each Bidding phase, a faction may pledge
// spice to its ally for that turn; the ally's spending power is its own
// spice plus what remains of the pledge. Own spice is spent first.

import { logSpice } from './publicLog.js';

export function allyOf(state, factionId) {
  return (state.alliances ?? []).find(a => a.factions.includes(factionId))?.factions.find(f => f !== factionId) ?? null;
}

// Spice pledged TO this faction by its ally and still usable this turn.
export function pledgeFor(state, factionId) {
  const ally = allyOf(state, factionId);
  if (!ally) return 0;
  const pledged = state.meta.allyPledges?.[factionId] ?? 0;
  return Math.max(0, Math.min(pledged, state.factions[ally].spice));
}

export function spendingPower(state, factionId) {
  return state.factions[factionId].spice + pledgeFor(state, factionId);
}

// Deducts a payment: own spice first, then the ally's pledge.
export function paySpice(state, factionId, amount, kind = 'pay') {
  const faction = state.factions[factionId];
  const own = Math.min(faction.spice, amount);
  const fromAlly = amount - own;
  if (fromAlly > pledgeFor(state, factionId)) throw new Error('Not enough spice, even with the ally pledge.');
  faction.spice -= own;
  logSpice(state, factionId, -own, kind);
  if (fromAlly) {
    state.factions[allyOf(state, factionId)].spice -= fromAlly;
    logSpice(state, allyOf(state, factionId), -fromAlly, `${kind}ForAlly`);
    state.meta.allyPledges[factionId] -= fromAlly;
  }
  return { own, fromAlly };
}

export function setPledge(state, giverId, amount) {
  const ally = allyOf(state, giverId);
  if (!ally) return 0;
  const pledge = Math.max(0, Math.min(Math.floor(amount), state.factions[giverId].spice));
  state.meta.allyPledges = { ...(state.meta.allyPledges ?? {}), [ally]: pledge };
  return pledge;
}

export function clearPledges(state) {
  state.meta.allyPledges = {};
}

// CHOAM alliance: CHOAM may pay for some or all of its ally's forces in a
// battle. The amount CHOAM offers for the current battle is recorded on
// state.meta.currentBattle.support; it is spent before the ally's own spice.
export function battleSupportFor(state, factionId) {
  const offered = state.meta?.currentBattle?.support?.[factionId] ?? 0;
  if (!offered || allyOf(state, factionId) !== 'choam') return 0;
  return Math.max(0, Math.min(offered, state.factions.choam.spice));
}

export function battleSpice(state, factionId) {
  return state.factions[factionId].spice + battleSupportFor(state, factionId);
}
