// js/ai/spiceLedger.js
//
// What a sharp player knows about everyone's spice (AI Phase 2, Part 1). Spice
// sits behind each player's shield, so the AI never reads a rival's real total.
// Instead it keeps the books the way a watchful human does: starting spice, plus
// every public income, minus every public payment, all read from the public log
// (state.meta.publicLog, written by the engine in js/publicLog.js).
//
//   spiceLedger(state, viewer)        { [factionId]: { estimate, low, high } } for every faction
//   spiceEstimate(state, viewer, f)   one faction's { estimate, low, high }
//   spiceOf(state, viewer, f)         the single best guess (the viewer's own spice is exact)
//
// In this game almost every spice move is made in the open, so the books are
// usually exact. The range widens only where something hidden could have moved
// spice (a 'hiddenSpice' entry in the log), or when the log began part way
// through a game (a save from before the log existed): then the books are a guess.
//
// The viewer adds only what it privately knows: its own spice, exactly.

const UNKNOWN = { estimate: 10, low: 0, high: 40 }; // no books kept: a typical hand, widely uncertain
const HIDDEN_SWING = 5;                             // how far one hidden move might shift a total

const books = new WeakMap(); // publicLog array -> { n, sums, started, hidden }

function readBooks(state) {
  const log = state.meta?.publicLog ?? [];
  let b = books.get(log);
  if (!b) { b = { n: 0, sums: {}, started: new Set(), hidden: {} }; books.set(log, b); }
  for (; b.n < log.length; b.n++) {
    const e = log[b.n];
    if (e.type === 'spice') {
      b.sums[e.faction] = (b.sums[e.faction] ?? 0) + e.amount;
      if (e.kind === 'start') b.started.add(e.faction);
    } else if (e.type === 'hiddenSpice') {
      b.hidden[e.faction] = (b.hidden[e.faction] ?? 0) + 1;
    }
  }
  return b;
}

export function spiceEstimate(state, viewer, f) {
  if (f === viewer && state.factions[f]) {
    const s = state.factions[f].spice; // my own shield: I know exactly
    return { estimate: s, low: s, high: s };
  }
  const b = readBooks(state);
  if (!b.started.has(f)) return { ...UNKNOWN };
  const est = Math.max(0, b.sums[f] ?? 0);
  const swing = (b.hidden[f] ?? 0) * HIDDEN_SWING;
  return { estimate: est, low: Math.max(0, est - swing), high: est + swing };
}

export function spiceLedger(state, viewer) {
  return Object.fromEntries(Object.keys(state.factions).map(f => [f, spiceEstimate(state, viewer, f)]));
}

export const spiceOf = (state, viewer, f) => spiceEstimate(state, viewer, f).estimate;
