// lookaheadSpeed.sim.js: the one-turn lookahead fits the "AI is thinking" window
// on a phone (AI Phase 2, Part 3). Plays two full games with the lookahead on,
// times every shipment-and-movement decision, and checks that 95% of them would
// still finish within the budget on a device five times slower than this one.
// Run with: node tests/lookaheadSpeed.sim.js
import fs from 'fs';
import { initializeGame } from '../js/setupEngine.js';
import * as turnEngine from '../js/turnEngine.js';
import * as phaseEngine from '../js/phaseEngine.js';
import { createAI } from '../js/ai/difficulty.js';
import { LOOKAHEAD_DEFAULTS } from '../js/ai/lookahead.js';

const L = p => JSON.parse(fs.readFileSync('./data/' + p, 'utf8'));
const [territories, spiceDeck, treacheryDeck, leaders, rulesConfig] = ['territories.json', 'spiceDeck.json', 'treacheryDeck.json', 'leaders.json', 'rulesConfig.json'].map(L);
const cards = Object.fromEntries(treacheryDeck.cards.map(c => [c.id, c]));
const SLOWDOWN = 5, BUDGET = 1500;

function assert(condition, message) {
  if (!condition) throw new Error('FAILED: ' + message);
  console.log('  ok - ' + message);
}

const times = [];
for (const [seed, ids] of [[61, ['atreides', 'harkonnen', 'emperor', 'fremen', 'guild', 'gesserit']], [62, ['tleilaxu', 'ixians', 'richese', 'choam', 'fremen', 'emperor']]]) {
  const st = initializeGame({ activeFactionIds: ids, playerCircleOrder: ids, rulesConfig, seed, spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
  const ai = createAI('hard', { leadersData: leaders, cardLookup: cards, lookahead: true });
  const choose = ai.chooseShipmentAndMovement;
  ai.chooseShipmentAndMovement = function (s, f) { const t = performance.now(); const d = choose.call(this, s, f); times.push(performance.now() - t); return d; };
  await turnEngine.runSetupDecisions(st, ai); phaseEngine.nextPhase(st);
  let guard = 0;
  while (!st.victory.achieved && guard++ < 300) await turnEngine.stepOnePhase(st, ai, territories, cards);
}
times.sort((a, b) => a - b);
const p95 = times[Math.floor(times.length * 0.95)];
console.log(`Test 1: ${times.length} decisions; median ${times[times.length >> 1].toFixed(1)} ms, 95% within ${p95.toFixed(1)} ms, slowest ${times.at(-1).toFixed(1)} ms (budget ${BUDGET} ms, anytime cap ${LOOKAHEAD_DEFAULTS.budgetMs} ms)`);
assert(p95 * SLOWDOWN <= BUDGET, `95% of decisions within ${BUDGET} ms on a device ${SLOWDOWN}x slower`);
