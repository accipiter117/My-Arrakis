// js/publicLog.js
//
// The public record of the table (AI Phase 2, Part 1): everything a sharp player
// sitting at the board could have written down. Spice behind a shield is secret,
// but nearly every payment and income in Dune happens in the open (bids, shipping,
// revival, collection, charity, battle dials, bribes), so a player who watches
// carefully knows roughly what everyone holds. This log is that watching.
//
//   state.meta.publicLog   append-only list of entries:
//     { turn, phase, type: 'spice', faction, amount, kind }   a public spice change
//     { turn, phase, type: <event type>, faction? }            other public events
//
// Rules: the engine writes here, never the AI. Nothing hidden is ever written
// (a hidden spice move would be logged with type 'hiddenSpice' and no amount).
// The log never changes how the game plays out (tests/determinism.sim.js).

export function logPublic(state, entry) {
  if (!state?.meta) return; // a bare test position, not a game
  (state.meta.publicLog ??= []).push({ turn: state.meta.turn ?? 0, phase: state.meta.phase ?? null, ...entry });
}

// A spice change everyone at the table saw: amount is signed (+ income, - spend).
export function logSpice(state, faction, amount, kind) {
  if (!amount || !faction) return;
  logPublic(state, { type: 'spice', faction, amount, kind });
}

// The public events from the engine's event channel worth keeping (who played a
// Karama, who revealed what). Private events (privateTo) are never kept.
const KEPT = new Set(['karama', 'karamaPower', 'battle', 'auctionStart', 'bid', 'deal', 'alliancesCancelled', 'amal', 'familyAtomics', 'weatherControl', 'traitor', 'faceDancer', 'audit', 'noFieldReveal', 'richeseCard']);
export function logEvent(state, event) {
  if (!event || event.privateTo || !KEPT.has(event.type)) return;
  const faction = event.factionId ?? event.faction ?? event.winnerId ?? null;
  logPublic(state, { type: event.type, ...(faction ? { faction } : {}), ...(event.type === 'bid' && Number.isFinite(event.amount) ? { amount: event.amount } : {}) });
}
