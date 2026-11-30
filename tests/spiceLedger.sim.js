// spiceLedger.sim.js: does the AI's spice ledger (js/ai/spiceLedger.js) know what
// everyone holds, from public information only? (AI Phase 2, Part 1.)
// Plays 50 seeded AI games across base and expansion line-ups. At the end of every
// turn, each faction's real spice is compared with what a rival's books say.
// Targets: real spice inside [low, high] at least 95% of the time, and an average
// error under 3 spice, for every faction.
// Run with: node tests/spiceLedger.sim.js [games]
import fs from 'fs';
import { initializeGame } from '../js/setupEngine.js';
import * as turnEngine from '../js/turnEngine.js';
import * as phaseEngine from '../js/phaseEngine.js';
import { createAI } from '../js/ai/difficulty.js';
import { spiceEstimate, spiceLedger } from '../js/ai/spiceLedger.js';

const L = p => JSON.parse(fs.readFileSync('./data/' + p, 'utf8'));
const [territories, spiceDeck, treacheryDeck, leaders, rulesConfig] = ['territories.json', 'spiceDeck.json', 'treacheryDeck.json', 'leaders.json', 'rulesConfig.json'].map(L);
const cardLookup = Object.fromEntries(treacheryDeck.cards.map(c => [c.id, c]));
const ALL = ['atreides', 'harkonnen', 'emperor', 'fremen', 'guild', 'gesserit', 'ixians', 'tleilaxu', 'choam', 'richese'];
const GAMES = Number(process.argv[2] || 50);

function assert(condition, message) {
  if (!condition) throw new Error('FAILED: ' + message);
  console.log('  ok - ' + message);
}

let seed = 31337;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const stats = {}; // faction -> { n, inside, err }

for (let g = 0; g < GAMES; g++) {
  const ids = g % 5 === 0 ? ALL.slice(0, 6) : ALL.slice().sort(() => rnd() - 0.5).slice(0, 6);
  const state = initializeGame({ activeFactionIds: ids, playerCircleOrder: ids, rulesConfig, seed: 5000 + g,
    spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
  const dp = createAI(g % 2 ? 'hard' : 'normal', { leadersData: leaders, cardLookup });
  await turnEngine.runSetupDecisions(state, dp);
  phaseEngine.nextPhase(state);
  let guard = 0;
  while (!state.victory.achieved && guard++ < 40) {
    await turnEngine.runFullTurn(state, dp, territories, cardLookup);
    for (const f of ids) {
      const viewer = ids.find(x => x !== f); // a rival's view
      const { estimate, low, high } = spiceEstimate(state, viewer, f);
      const real = state.factions[f].spice;
      const s = (stats[f] ??= { n: 0, inside: 0, err: 0 });
      s.n++; s.inside += real >= low && real <= high ? 1 : 0; s.err += Math.abs(real - estimate);
    }
  }
}

console.log(`Test 1: the books match the real spice (${GAMES} games, checked at the end of every turn)`);
for (const [f, s] of Object.entries(stats).sort()) {
  const inside = (100 * s.inside / s.n), err = s.err / s.n;
  console.log(`    ${f.padEnd(10)} ${String(s.n).padStart(4)} checks   inside range ${inside.toFixed(1)}%   average error ${err.toFixed(2)} spice`);
}
for (const [f, s] of Object.entries(stats)) {
  assert(s.inside / s.n >= 0.95, `${f}: real spice inside the range at least 95% of the time`);
  assert(s.err / s.n < 3, `${f}: average error under 3 spice`);
}

console.log('\nTest 2: my own spice is exact; a game without a public log falls back to a wide guess');
{
  const ids = ALL.slice(0, 6);
  const state = initializeGame({ activeFactionIds: ids, playerCircleOrder: ids, rulesConfig, seed: 1,
    spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
  const mine = spiceEstimate(state, 'atreides', 'atreides');
  assert(mine.low === state.factions.atreides.spice && mine.high === mine.low, 'own spice is known exactly');
  delete state.meta.publicLog; // an old save, from before the log
  const old = spiceLedger(state, 'atreides').harkonnen;
  assert(old.low === 0 && old.high >= 30, 'no log: a wide, honest guess rather than the real figure');
}
