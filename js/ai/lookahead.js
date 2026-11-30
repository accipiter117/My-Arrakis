// js/ai/lookahead.js
//
// One-turn lookahead for shipment and movement (AI Phase 2, Part 3; step 5 of
// docs/AI_PLAN.md). The strategic ladders (deny, close out, faction plans,
// muster) each propose a plan. Instead of trusting the first one, the AI plays
// each candidate forward to the end of the turn and keeps the one that leaves it
// best placed:
//
//   1. Copy the game. Hidden information is replaced by an honest guess first:
//      rivals' cards are dealt from the cards I cannot account for, their
//      traitors and spice come from what I could know (spice from the public
//      books, js/ai/spiceLedger.js), the Bene Gesserit prediction, the next storm
//      card, a face-down No-Field token and Face Dancers are guessed.
//   2. Apply my candidate, then let every faction after me in the order make its
//      move with the Normal AI, on the guessed copy.
//   3. Settle each battle by a quick estimate (forces, best leader, a traitor I
//      really hold, a little luck), collect spice with the real collection rules,
//      check victory exactly as the Mentat Pause does, and score the position.
//   4. Several guesses per candidate; the best average wins. Anytime: when the
//      time budget runs out, the best plan so far is used.
//
// Randomness comes from a private stream seeded by the game seed, turn and
// faction, so a decision never disturbs the game's own random stream and the
// same position always gets the same answer (on a server, in a Web Worker or on
// a phone), unless the time budget cuts the search short.

import { seededRandom } from '../random.js';
import * as movementEngine from '../movementEngine.js';
import * as victoryEngine from '../victoryEngine.js';
import { territoriesInPath, TOTAL_SECTORS } from '../stormEngine.js';
import { privatelyKnownCards } from '../negotiation.js';
import { fighters } from '../advisors.js';
import { collectAllSpiceBlows, collectIncreasedSpiceFlow } from '../spiceCollectionEngine.js';
import { spiceEstimate } from './spiceLedger.js';
import { FACTION_PARAMS, paramsFor } from './factionParams.js';

export const LOOKAHEAD_DEFAULTS = {
  samples: 6,            // guesses of hidden information per candidate
  budgetMs: 1200,        // anytime cap (the 0.3 to 1.5 s "AI is thinking" window)
  // What a position is worth, and the margin a different plan must win by: per
  // faction, from js/ai/factionParams.js.
  weights: FACTION_PARAMS.default.lookahead
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const sum = o => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const allyOf = (state, f) => (state.alliances ?? []).find(a => a.factions.includes(f))?.factions.find(x => x !== f) ?? null;

function hashSeed(...parts) {
  let h = 2166136261;
  for (const c of parts.join('|')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function createLookahead({ cardLookup, leadersData, makeRolloutAI, options = {}, factionParams = null }) {
  const cfg = { ...LOOKAHEAD_DEFAULTS, ...options };
  const weightsFor = me => ({ ...paramsFor(me, factionParams).lookahead, ...(options.weights ?? {}) });
  // One private random stream, re-seeded per decision, shared with the rollout AI.
  let source = seededRandom(1);
  const rng = () => source();
  const rolloutAI = makeRolloutAI(rng);

  const leaderFaction = {}, leaderValue = {};
  for (const [f, list] of Object.entries(leadersData ?? {})) if (Array.isArray(list)) for (const l of list) { leaderFaction[l.id] = f; leaderValue[l.id] = l.fightingValue; }
  const pick = a => a[Math.floor(rng() * a.length)];

  // --- 1. An honest copy -----------------------------------------------------------
  function honestCopy(state, me) {
    const log = state.meta.publicLog;
    state.meta.publicLog = undefined;
    const c = structuredClone(state);
    state.meta.publicLog = log;
    c.meta.publicLog = (log ?? []).slice(); // shared entries, own list: rollouts append to the copy only

    const known = new Set([...c.factions[me].treacheryHand, ...c.decks.treacheryDiscard, ...Object.keys(c.meta.knownCards ?? {}), ...Object.keys(privatelyKnownCards(state, me))]);
    const bag = Object.keys(cardLookup).filter(id => !known.has(id));
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    const ally = allyOf(state, me);
    for (const [f, x] of Object.entries(c.factions)) {
      if (f === me) continue;
      // Cards: keep the ones known to be theirs, fill the rest from the unaccounted pool.
      const keep = x.treacheryHand.filter(id => c.meta.knownCards?.[id] === f || privatelyKnownCards(state, me)[id] === f);
      x.treacheryHand = [...keep, ...bag.splice(0, x.treacheryHand.length - keep.length)];
      // Spice: a guess within the public books.
      const b = spiceEstimate(state, me, f);
      x.spice = b.high > b.low ? b.low + Math.floor(rng() * (b.high - b.low + 1)) : b.estimate;
      // Traitors: any leader not their own.
      if (x.traitorHand?.length && f !== ally) {
        const pool = Object.keys(leaderFaction).filter(l => leaderFaction[l] !== f);
        x.traitorHand = x.traitorHand.map(() => pick(pool));
      }
    }
    const bg = c.factions.gesserit?.specialFactionState;
    if (bg?.prediction && me !== 'gesserit') {
      const turns = c.rulesConfig.victoryVariants.maxTurns;
      bg.prediction = { factionId: pick(Object.keys(c.factions).filter(f => f !== 'gesserit')), turn: 1 + Math.floor(rng() * turns) };
    }
    if (c.board.nextStormCard != null && me !== 'fremen' && !knowsStorm(state, me)) c.board.nextStormCard = 1 + Math.floor(rng() * 6);
    const nf = c.factions.richese?.noField?.onPlanet;
    if (nf && me !== 'richese' && 'value' in nf) nf.value = pick([0, 3, 5]);
    if (c.factions.tleilaxu?.faceDancers && me !== 'tleilaxu') {
      const pool = Object.keys(leaderFaction);
      for (const fd of c.factions.tleilaxu.faceDancers) if (!fd.revealed) fd.leaderId = pick(pool);
    }
    return c;
  }

  const knowsStorm = (state, me) => (state.negotiation?.knowledge?.[me] ?? []).some(k => k.kind === 'stormCard' && k.turn === state.meta.turn);

  // --- 2. Play the rest of the turn ------------------------------------------------
  function apply(c, f, d) {
    if (!d) return;
    const ship = d.shipment;
    if (ship?.territoryId && Number.isInteger(ship.amount) && ship.amount > 0 && movementEngine.canShip(c, f, ship.territoryId, ship.amount).ok) {
      movementEngine.executeShipment(c, f, ship.territoryId, ship.amount, ship.starred);
    }
    const mv = d.movement;
    if (mv?.from && mv?.to && movementEngine.canMove(c, f, mv.from, mv.to, mv.amount, mv.starred).ok) {
      movementEngine.executeMove(c, f, mv.from, mv.to, mv.amount, mv.starred);
    }
  }

  function playRest(c, me, decision) {
    apply(c, me, decision);
    const order = c.meta.turnOrder ?? Object.keys(c.factions);
    for (const f of order.slice(order.indexOf(me) + 1)) {
      if (!c.factions[f]) continue;
      let d = null;
      try { d = rolloutAI.chooseShipmentAndMovement(c, f); } catch { d = null; }
      try { apply(c, f, d); } catch { /* an illegal guess: they stay put */ }
    }
  }

  // --- 3. Battles, victory, score ------------------------------------------------------
  function bestLeader(c, f) {
    const avail = c.factions[f].leaders.available;
    return avail.reduce((b, l) => ((leaderValue[l] ?? 0) > (leaderValue[b] ?? -1) ? l : b), null);
  }

  function fight(c, me, t, a, b) {
    const n = f => fighters(c, f, t);
    const strength = f => {
      const lead = bestLeader(c, f);
      return n(f) * 0.75 + (lead ? (leaderValue[lead] ?? 0) * 0.6 : 0) + rng() * 4;
    };
    let aWins = strength(a) >= strength(b), betrayed = null;
    // My own traitors are my private knowledge: a traitor for their likely leader wins it.
    for (const [mine, theirs] of [[a, b], [b, a]]) {
      if (mine !== me) continue;
      const traitors = c.factions[me].traitorHand ?? [];
      const lead = bestLeader(c, theirs);
      const p = lead && traitors.includes(lead) ? 0.85 : c.factions[theirs].leaders.available.some(l => traitors.includes(l)) ? 0.3 : 0;
      if (p && rng() < p) { aWins = mine === a; betrayed = traitors.includes(lead) ? lead : c.factions[theirs].leaders.available.find(l => traitors.includes(l)); }
    }
    const [w, l] = aWins ? [a, b] : [b, a];
    const lost = n(l);
    const toTanks = (f, k) => {
      const x = c.factions[f];
      const have = x.forces.onBoard[t] ?? 0, cut = Math.min(have, k);
      x.forces.onBoard[t] = have - cut;
      if (!x.forces.onBoard[t]) delete x.forces.onBoard[t];
      x.revivalTanks = (x.revivalTanks ?? 0) + cut;
    };
    toTanks(l, lost);
    // A traitor wins outright: the winner loses nothing and is paid the leader's value.
    if (betrayed) c.factions[w].spice += leaderValue[betrayed] ?? 0;
    else toTanks(w, Math.round(Math.min(n(w), lost + 2) * 0.5));
  }

  function battles(c, me) {
    for (const t of Object.keys(c.board.territories)) {
      if (t === 'polarSink') continue;
      for (let guard = 0; guard < 6; guard++) {
        const here = Object.keys(c.factions).filter(f => fighters(c, f, t) > 0);
        const pair = here.flatMap((a, i) => here.slice(i + 1).map(b => [a, b])).find(([a, b]) => allyOf(c, a) !== b);
        if (!pair) break;
        fight(c, me, t, ...pair);
      }
    }
  }

  // Chance the storm sweeps a territory next turn: certain if I know the card,
  // otherwise each card from 1 to 6 is equally likely.
  function stormRisk(state, me) {
    const pos = state.board.stormPosition;
    if (pos == null) return {};
    const risk = {};
    const known = me === 'fremen' || knowsStorm(state, me) ? state.board.nextStormCard : null;
    for (let k = 1; k <= 6; k++) {
      const p = known != null ? (k <= known ? 1 : 0) : (7 - k) / 6;
      for (const t of territoriesInPath(state, pos, Math.min(k, TOTAL_SECTORS))) risk[t] = Math.max(risk[t] ?? 0, p);
    }
    return risk;
  }

  function score(c, me, risk) {
    const w = weightsFor(me);
    const out = victoryEngine.resolveMentatPause(c, { territories: c.board.territories });
    const ally = allyOf(c, me);
    let s = 0;
    if (out.gameOver) s += out.winners.includes(me) ? w.win : -w.win;
    const strongholds = Object.keys(c.board.territories).filter(t => c.board.territories[t].type === 'stronghold' && (t !== 'hms' || c.board.hms?.placed));
    const held = group => strongholds.filter(t => group.some(f => fighters(c, f, t) > 0)).length;
    const v = c.rulesConfig.victoryVariants;
    s += w.stronghold * held(ally ? [me, ally] : [me]);
    // The Bene Gesserit on their predicted turn want the predicted faction to win (their own secret).
    const pred = me === 'gesserit' ? c.factions.gesserit.specialFactionState?.prediction : null;
    const predicted = pred && pred.turn === c.meta.turn ? pred.factionId : null;
    const seen = new Set([me, ally]);
    for (const f of Object.keys(c.factions)) {
      if (seen.has(f)) continue;
      const fa = allyOf(c, f), group = fa ? [f, fa] : [f];
      group.forEach(x => seen.add(x));
      const h = held(group), missing = (fa ? v.allianceStrongholdCount : v.soloStrongholdCount) - h;
      if (predicted && group.includes(predicted)) { if (missing <= 1) s += w.rivalOneAway; continue; }
      s -= w.rivalStronghold * h;
      s += w.rivalTanks * group.reduce((n, x) => n + (c.factions[x].revivalTanks ?? 0), 0); // a rival's army in the tanks costs them spice to revive
      if (missing === 1) s -= w.rivalOneAway + w.rivalWealth * group.reduce((n, x) => n + c.factions[x].spice, 0);
    }
    const x = c.factions[me];
    const board = sum(x.forces.onBoard);
    const exposed = Object.entries(x.forces.onBoard).reduce((n, [t, k]) => n + k * (risk[t] ?? 0), 0);
    s += w.onBoard * board + w.reserve * (x.forces.reserve ?? 0) - w.tanks * (x.revivalTanks ?? 0) + w.spice * x.spice - w.storm * exposed;
    return { s, out };
  }

  // --- 4. Choose ------------------------------------------------------------------------
  // candidates: [{ decision, reason }], the ladder's own choice first.
  function choose(state, me, candidates, { budgetMs = cfg.budgetMs, samples = cfg.samples } = {}) {
    const start = now();
    source = seededRandom(hashSeed(state.meta.seed ?? 0, state.meta.turn, me, 'lookahead'));
    const risk = stormRisk(state, me);
    const tally = candidates.map(() => ({ total: 0, n: 0, rivalWins: 0, myWins: 0 }));
    let cut = false;
    for (let k = 0; k < samples && !cut; k++) {
      for (let i = 0; i < candidates.length; i++) {
        if (k > 0 && now() - start > budgetMs) { cut = true; break; }
        const c = honestCopy(state, me);
        playRest(c, me, candidates[i].decision);
        battles(c, me);
        try { collectAllSpiceBlows(c, c.meta.turnOrder ?? Object.keys(c.factions)); collectIncreasedSpiceFlow(c); } catch { /* collection is a bonus */ }
        const { s, out } = score(c, me, risk);
        const t = tally[i];
        t.total += s; t.n++;
        if (out.gameOver) { if (out.winners.includes(me)) t.myWins++; else t.rivalWins++; }
      }
    }
    const avg = tally.map(t => (t.n ? t.total / t.n : -Infinity));
    let best = 0;
    const margin = weightsFor(me).margin;
    for (let i = 1; i < candidates.length; i++) if (avg[i] > avg[best] + (best === 0 ? margin : 0)) best = i;
    return { index: best, scores: avg, tally, ms: now() - start, cut };
  }

  return { choose, honestCopy, config: cfg };
}
