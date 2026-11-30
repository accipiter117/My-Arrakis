// js/ai/biddingBrain.js
//
// Step 4 of docs/AI_PLAN.md: bidding. A card's worth is what it adds to MY
// hand (a first weapon matters far more than a third), averaged over every
// card it could be when face down (only Atreides sees it), adjusted for
// faction economics, plus denial value when the leader is bidding for it.
// Honest knowledge only: own hand, discard pile, publicly known cards, the
// public board, and the current high bidder.

import { random } from '../random.js';
import { privatelyKnownCards } from '../negotiation.js';

import { WEAPONS, DEFENSES } from '../battleEngine.js';
import { spiceOf } from './spiceLedger.js';
import { spendingPower } from '../allySupport.js';
import { handLimitFor } from '../biddingEngine.js';

export function createBiddingBrain({ cardLookup, rng = random }) {
  const cat = id => cardLookup[id]?.category;

  // Value of adding one card to this hand, in rough "spice" units.
  function cardValue(state, me, id) {
    const faction = state.factions[me];
    const held = faction.treacheryHand.map(cat);
    const c = cat(id);
    const count = x => held.filter(h => h === x).length;
    if (c === 'worthless') return -0.5;
    if (WEAPONS.includes(c)) {
      const base = c === 'specialWeapon' ? 6 : 4.5;
      return base / (1 + held.filter(h => WEAPONS.includes(h)).length) + (count(c) ? -0.5 : 0);
    }
    if (DEFENSES.includes(c)) {
      return 4 / (1 + held.filter(h => DEFENSES.includes(h)).length) + (count(c) ? -0.5 : 0);
    }
    if (c === 'specialLeaderSubstitute') return faction.leaders.available.length <= 2 ? 4 : 2;
    if (id === 'ghola') return faction.leaders.killed.length ? 4 : 2.5;
    if (id === 'hajr') return 2;
    if (id.startsWith('karama')) return 2;
    if (id.startsWith('truthtrance')) return 1;
    return 0.8; // storm cards whose effects aren't in the game yet
  }

  // Everything the face-down card could be.
  function unknownPool(state, me) {
    const known = new Set([...state.factions[me].treacheryHand, ...state.decks.treacheryDiscard, ...Object.keys(state.meta.knownCards ?? {}), ...Object.keys(privatelyKnownCards(state, me))]);
    return Object.keys(cardLookup).filter(id => !known.has(id));
  }

  const strongholdsHeld = (state, f) => Object.keys(state.board.territories)
    .filter(t => state.board.territories[t].type === 'stronghold' && (state.factions[f]?.forces.onBoard[t] ?? 0) > 0).length;

  return {
    chooseBid(state, me, cardId, currentBid) {
      const faction = state.factions[me];
      const limit = me === 'harkonnen' ? 8 : 4;
      if (faction.treacheryHand.length >= limit) return null;

      let value;
      if (me === 'atreides' && cardId) {
        value = cardValue(state, me, cardId); // Prescience: Atreides sees the card
      } else {
        const pool = unknownPool(state, me);
        value = pool.length ? pool.reduce((sum, id) => sum + cardValue(state, me, id), 0) / pool.length : 1;
      }

      // Harkonnen draw a free card with every purchase; it's a random draw,
      // usually worth less than the card bid on, so a modest bonus.
      if (me === 'harkonnen') value *= 1.2;
      // A nearly full hand makes each card worth less.
      if (faction.treacheryHand.length >= limit - 1) value *= 0.6;

      // Denial: the leading faction is the high bidder, so outbidding them matters.
      const bidder = state.bidding?.currentBidder;
      const ally = (state.alliances ?? []).find(a => a.factions.includes(me))?.factions.find(f => f !== me);
      if (bidder && bidder !== me && bidder !== ally) {
        const lead = strongholdsHeld(state, bidder);
        if (lead >= 2) value += 1.5 * (lead - 1);
      }

      // Paying feeds the Emperor (unless we are the Emperor or allied to them).
      const feedsEmperor = state.factions.emperor && me !== 'emperor' && ally !== 'emperor';
      const spiceWorth = feedsEmperor ? 0.8 : 1;

      // Keep spice to ship troops still off the board and to back forces in
      // battle (each spice makes a dialed force count fully).
      const onBoard = Object.values(faction.forces.onBoard).reduce((a, b) => a + b, 0);
      const keep = Math.min(faction.spice, 3 + (faction.forces.reserve > 4 ? 4 : 0) + Math.min(4, Math.floor(onBoard / 4)));
      // Card value in spice terms, tempered: spice has many other uses.
      // A faction sitting on a fortune (the Guild's shipping fees) should spend it on cards.
      const flush = Math.max(faction.spice >= 40 ? 1.6 : faction.spice >= 25 ? 1.25 : 1, me === 'harkonnen' && faction.spice >= 6 ? 1.3 : 1); // Harkonnen live on cards
      const maxBid = Math.floor(value * 0.8 * spiceWorth * flush + rng() * 1.2);
      const next = currentBid + 1;
      if (next > maxBid || next > faction.spice - keep) return null;
      return next;
    }
  };
}

// --- Bidding brain v2 (AI Phase 2, Part 2) ---------------------------------------
//
// v1 lost narrowly overall and badly for Harkonnen: diminishing returns per
// weapon undervalue a faction that lives on card volume. v2 keeps the idea of
// "what this card adds to my hand" but gives each faction its own view of cards,
// reads the public spice books (js/ai/spiceLedger.js) to see who can still pay,
// and scales denial by how close the high bidder is to winning.
//
// Faction profiles:
//   Harkonnen  volume: weak diminishing returns, a bonus card with every buy,
//              hand limit 8 (bluffs and several battles a turn)
//   Atreides, Ixians  see the card: value the actual card, not the average
//   Emperor    other factions' payments come to the Emperor: content to let a
//              rich rival pay a high price, and pushes the price up when safe
//   Fremen     fight at full strength and revive cheaply: cards matter less
//   Guild      stalls for its turn-limit win: defences first, spends its fees
//   Bene Gesserit  worthless cards count as Karama for them
//   CHOAM      sells worthless and duplicate cards back for spice
//   Richese, Tleilaxu  the sensible default
// Honest knowledge only: my own hand and spice, the discard pile, publicly known
// cards, the public board, the public spice books and the current high bid.


const PROFILES = {
  harkonnen: { weaponFalloff: 0.35, defenseFalloff: 0.5, scale: 1.1, volume: 1.6 },
  atreides:  { seesCard: true },
  ixians:    { seesCard: true },
  emperor:   { scale: 1.0, priceDriver: true },
  fremen:    { scale: 0.6 },
  guild:     { defenseBoost: 1.3, scale: 0.9 },
  gesserit:  { worthless: 1.5, karama: 3 },
  choam:     { worthless: 1.2 },
  richese:   {},
  tleilaxu:  {}
};
const DEFAULT_PROFILE = { weaponFalloff: 1, defenseFalloff: 1, scale: 1, volume: 0, worthless: -0.5, karama: 2, defenseBoost: 1 };

export function createBiddingBrainV2({ cardLookup, rng = random }) {
  const cat = id => cardLookup[id]?.category;
  const profileOf = me => ({ ...DEFAULT_PROFILE, ...(PROFILES[me] ?? {}) });

  function cardValue(state, me, id, p) {
    const faction = state.factions[me];
    const held = faction.treacheryHand.map(cat);
    const c = cat(id);
    const same = held.filter(h => h === c).length ? -0.5 : 0;
    if (c === 'worthless') return p.worthless;
    if (WEAPONS.includes(c)) {
      const base = c === 'specialWeapon' ? 6 : 4.5;
      return base / (1 + p.weaponFalloff * held.filter(h => WEAPONS.includes(h)).length) + same;
    }
    if (DEFENSES.includes(c)) {
      return p.defenseBoost * 4 / (1 + p.defenseFalloff * held.filter(h => DEFENSES.includes(h)).length) + same;
    }
    if (c === 'specialLeaderSubstitute') return faction.leaders.available.length <= 2 ? 4 : 2;
    if (id === 'ghola') return faction.leaders.killed.length ? 4 : 2.5;
    if (id === 'hajr') return 2;
    if (id.startsWith('karama')) return p.karama;
    if (id.startsWith('truthtrance')) return 1;
    return 0.8;
  }

  function unknownPool(state, me) {
    const known = new Set([...state.factions[me].treacheryHand, ...state.decks.treacheryDiscard, ...Object.keys(state.meta.knownCards ?? {}), ...Object.keys(privatelyKnownCards(state, me))]);
    return Object.keys(cardLookup).filter(id => !known.has(id));
  }

  const allyOf = (state, f) => (state.alliances ?? []).find(a => a.factions.includes(f))?.factions.find(x => x !== f) ?? null;
  const strongholds = state => Object.keys(state.board.territories).filter(t => state.board.territories[t].type === 'stronghold');
  // How many strongholds a faction's side still lacks for victory (public board).
  function missing(state, f) {
    const ally = allyOf(state, f);
    const group = ally ? [f, ally] : [f];
    const held = strongholds(state).filter(t => group.some(x => (state.factions[x]?.forces.onBoard[t] ?? 0) > 0)).length;
    const v = state.rulesConfig?.victoryVariants ?? {};
    return (ally ? v.allianceStrongholdCount ?? 4 : v.soloStrongholdCount ?? 3) - held;
  }

  return {
    chooseBid(state, me, cardId, currentBid) {
      const faction = state.factions[me];
      const limit = handLimitFor(me);
      if (faction.treacheryHand.length >= limit) return null;
      const p = profileOf(me);
      const ally = allyOf(state, me);

      let value;
      if (p.seesCard && cardId) value = cardValue(state, me, cardId, p);
      else {
        const pool = unknownPool(state, me);
        value = pool.length ? pool.reduce((sum, id) => sum + cardValue(state, me, id, p), 0) / pool.length : 1;
      }
      if (p.seesCard && cardId && value <= 0) return null; // we know it is junk
      value *= p.scale;
      // Harkonnen draw a free card with every purchase: worth an average card.
      if (p.volume) value += p.volume;
      // A nearly full hand makes each card worth less.
      if (faction.treacheryHand.length >= limit - 1) value *= 0.6;
      // An empty hand cannot fight: the first card matters most.
      if (faction.treacheryHand.length === 0) value += 1;

      // Denial, scaled by how close the high bidder's side is to winning.
      const bidder = state.bidding?.currentBidder;
      if (bidder && bidder !== me && bidder !== ally) {
        const m = missing(state, bidder);
        if (m <= 1) value += 3; else if (m === 2) value += 1;
      }

      // Paying feeds the Emperor (unless we are the Emperor or allied to them).
      const feedsEmperor = state.factions.emperor && me !== 'emperor' && ally !== 'emperor';
      const spiceWorth = feedsEmperor ? 0.85 : 1;

      const power = spendingPower(state, me);
      const onBoard = Object.values(faction.forces.onBoard).reduce((a, b) => a + b, 0);
      const keep = Math.min(power, 3 + (faction.forces.reserve > 4 ? 4 : 0) + Math.min(4, Math.floor(onBoard / 4)));
      const flush = power >= 40 ? 1.6 : power >= 25 ? 1.25 : 1;
      let maxBid = Math.floor(value * 0.8 * spiceWorth * flush + rng() * 1.2);

      // The public books: who else could still pay more than this?
      const next = currentBid + 1;
      const rivals = Object.keys(state.factions).filter(f => f !== me && f !== ally && state.factions[f].treacheryHand.length < handLimitFor(f));
      const canTop = rivals.filter(f => spiceOf(state, me, f) >= next + 1);
      // Nobody can top this bid: it is a bargain, stretch a little.
      if (!canTop.length) maxBid += 1;

      // Emperor: every rival's payment comes to us. Push a rich high bidder's
      // price up while we would still be content to win at it.
      if (p.priceDriver && bidder && bidder !== me && bidder !== ally && spiceOf(state, me, bidder) >= next + 3 && next <= maxBid + 2 && rng() < 0.5) maxBid = Math.max(maxBid, next);

      if (next > maxBid || next > power - keep) return null;
      return next;
    }
  };
}
