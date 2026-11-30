// js/ai/factionParams.js
//
// Every hand-picked number behind the AI's shipping, movement and lookahead, in
// one place (AI Phase 2, Part 4), so they can be tuned by self-play
// (tools/tuneAI.mjs) instead of by guesswork. A plain module rather than a .json
// file, so it loads on every phone without waiting.
//
//   default       applies to every faction
//   <faction>     overrides for that faction only
//
// paramsFor(faction, overrides) merges default, faction and any overrides (the
// tuner passes candidate values this way; a tuned set is just another override).

export const FACTION_PARAMS = {
  default: {
    margin: 2,          // extra forces to land above what the defenders need
    minLanding: 4,      // never land a faction plan with fewer than this
    needWeight: 0.8,    // how much a stronghold's defenders put the faction off it
    spiceBonus: 0.15,   // how much spice on a stronghold draws the faction to it
    weakForces: 8,      // below this many forces (board + reserve) a faction musters
    weakSpice: 3,       // ...or below this much spice
    lookahead: {        // js/ai/lookahead.js: what a position is worth a turn ahead
      win: 60, stronghold: 7, rivalStronghold: 1.5, rivalTanks: 0.15, rivalOneAway: 6, rivalWealth: 0.2,
      onBoard: 0.3, reserve: 0.1, tanks: 0.25, spice: 0.12, storm: 0.9,
      margin: 1.5       // another plan must beat the ladder's choice by this much
    }
  },
  atreides: { homeBonus: 2 },
  harkonnen: { traitorBonus: 6 },
  emperor: { margin: 3, minLanding: 5 },
  fremen: { sietchBonus: 5 },
  guild: { margin: 3 },
  gesserit: { predictedPenalty: 8, planLeadTurns: 1 },
  ixians: { hmsBonus: 3, maxNeed: 1 },
  tleilaxu: { faceDancerBonus: 3 },
  choam: { margin: 3 },
  richese: {}
};

export function paramsFor(faction, overrides = null) {
  const d = FACTION_PARAMS.default, f = FACTION_PARAMS[faction] ?? {}, o = overrides?.[faction] ?? {};
  return { ...d, ...f, ...o, lookahead: { ...d.lookahead, ...(f.lookahead ?? {}), ...(o.lookahead ?? {}) } };
}
