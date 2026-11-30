// aiHonesty.sim.js: the AI never looks behind a rival's shield (AI Phase 2, Part 1).
// Spice is secret. While the AI is deciding for one faction, any read of another
// faction's real spice total from AI code (directly, or through an engine helper
// the AI calls) is a peek. This plays full AI games with every faction's spice
// watched and fails on any peek, naming the line that made it.
// Run with: node tests/aiHonesty.sim.js
import fs from 'fs';
import { initializeGame } from '../js/setupEngine.js';
import * as turnEngine from '../js/turnEngine.js';
import * as phaseEngine from '../js/phaseEngine.js';
import { createAI } from '../js/ai/difficulty.js';
import { allyOf } from '../js/allySupport.js';

const L = p => JSON.parse(fs.readFileSync('./data/' + p, 'utf8'));
const [territories, spiceDeck, treacheryDeck, leaders, rulesConfig] = ['territories.json', 'spiceDeck.json', 'treacheryDeck.json', 'leaders.json', 'rulesConfig.json'].map(L);
const cardLookup = Object.fromEntries(treacheryDeck.cards.map(c => [c.id, c]));
const LINEUPS = [
  ['atreides', 'harkonnen', 'emperor', 'fremen', 'guild', 'gesserit'],
  ['tleilaxu', 'ixians', 'richese', 'choam', 'atreides', 'harkonnen'],
  ['choam', 'richese', 'emperor', 'guild', 'tleilaxu', 'fremen']
];

function assert(condition, message) {
  if (!condition) throw new Error('FAILED: ' + message);
  console.log('  ok - ' + message);
}

const peeks = new Map(); // "line -> faction read" -> count
let decider = null;      // the faction the AI is deciding for right now

// Calls into the AI name the deciding faction as their second argument.
function watched(provider, state) {
  const out = {};
  for (const [k, fn] of Object.entries(provider)) {
    if (typeof fn !== 'function') { out[k] = fn; continue; }
    out[k] = (...args) => {
      const before = decider;
      decider = typeof args[1] === 'string' && state.factions[args[1]] ? args[1] : null;
      const done = () => { decider = before; };
      try {
        const r = fn.apply(provider, args);
        if (r && typeof r.then === 'function') return r.finally(done);
        done(); return r;
      } catch (e) { done(); throw e; }
    };
  }
  return out;
}

function watchSpice(state) {
  for (const [f, o] of Object.entries(state.factions)) {
    let v = o.spice;
    Object.defineProperty(o, 'spice', {
      enumerable: true, configurable: true,
      get() {
        if (decider !== f) {
          const stack = new Error().stack.split('\n').slice(2);
          // An ally's pledge or CHOAM's battle support: the ally offered it, so its cap is shared.
          if (allyOf(state, decider) === f && stack.some(l => l.includes('/js/allySupport.js'))) return v;
          // The lookahead copies the whole game, then replaces every rival's spice with a
          // guess from the public books before anything reads it (honestCopy in lookahead.js;
          // Test 2 below checks the replacement).
          if (stack[0]?.includes('honestCopy') || (stack[0]?.includes('structuredClone') && stack[1]?.includes('honestCopy'))) return v;
          const ai = stack.find(l => l.includes('/js/ai/'));
          if (ai) {
            const key = `${ai.trim().replace(/^at /, '').replace(/.*\/js\//, 'js/').replace(/\)$/, '')} reads ${decider ? 'a rival' : 'someone'}'s spice`;
            peeks.set(key, (peeks.get(key) ?? 0) + 1);
          }
        }
        return v;
      },
      set(x) { v = x; }
    });
  }
}

for (let i = 0; i < LINEUPS.length; i++) {
  const ids = LINEUPS[i];
  const state = initializeGame({ activeFactionIds: ids, playerCircleOrder: ids, rulesConfig, seed: 700 + i,
    spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
  watchSpice(state);
  const dp = watched(createAI('hard', { leadersData: leaders, cardLookup, lookahead: i === 0 }), state); // game 1 thinks a turn ahead
  await turnEngine.runSetupDecisions(state, dp);
  phaseEngine.nextPhase(state);
  let guard = 0;
  while (!state.victory.achieved && guard++ < 500) await turnEngine.stepOnePhase(state, dp, territories, cardLookup);
}

console.log('Test 1: no AI decision reads another faction\'s real spice');
for (const [k, n] of peeks) console.log(`    ${n}x ${k}`);
assert(peeks.size === 0, `no peeks behind a rival's shield in ${LINEUPS.length} full games`);

console.log('\nTest 2: the lookahead\'s copy of the game holds guesses, not rivals\' real spice and cards');
{
  const { createLookahead } = await import('../js/ai/lookahead.js');
  const { createStrategicAI } = await import('../js/ai/strategicAI.js');
  const ids = LINEUPS[0];
  const state = initializeGame({ activeFactionIds: ids, playerCircleOrder: ids, rulesConfig, seed: 77,
    spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
  // A secret windfall nobody saw: the copy must not know about it.
  state.factions.harkonnen.spice += 25;
  const look = createLookahead({ cardLookup, leadersData: leaders, makeRolloutAI: rng => createStrategicAI({ leadersData: leaders, cardLookup, rng, battleBrain: false }) });
  const copy = look.honestCopy(state, 'atreides');
  assert(copy.factions.harkonnen.spice === state.factions.harkonnen.spice - 25, 'a rival\'s spice in the copy comes from the public books');
  assert(copy.factions.atreides.spice === state.factions.atreides.spice, 'my own spice in the copy is exact');
  const sameHands = ids.filter(f => f !== 'atreides' && state.factions[f].treacheryHand.length && JSON.stringify(copy.factions[f].treacheryHand) === JSON.stringify(state.factions[f].treacheryHand)).length;
  assert(sameHands < 3, `rivals' cards are re-dealt from the unknown pool (${sameHands} of 5 hands happened to match)`);
}
