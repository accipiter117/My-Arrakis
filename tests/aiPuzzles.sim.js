// aiPuzzles.sim.js: fixed positions with a right answer, for the one-turn
// lookahead (AI Phase 2, Part 3). Each puzzle sets up a board and asks the Hard AI
// with the lookahead on for its shipment and movement. The same question is put to
// the AI without the lookahead, for comparison (reported, not required).
// Run with: node tests/aiPuzzles.sim.js
import fs from 'fs';
import { initializeGame } from '../js/setupEngine.js';
import { createAI } from '../js/ai/difficulty.js';
import { logSpice } from '../js/publicLog.js';
import { territoriesInPath } from '../js/stormEngine.js';

const L = p => JSON.parse(fs.readFileSync('./data/' + p, 'utf8'));
const [territories, spiceDeck, treacheryDeck, leaders, rulesConfig] = ['territories.json', 'spiceDeck.json', 'treacheryDeck.json', 'leaders.json', 'rulesConfig.json'].map(L);
const cardLookup = Object.fromEntries(treacheryDeck.cards.map(c => [c.id, c]));
const SIX = ['atreides', 'harkonnen', 'emperor', 'fremen', 'guild', 'gesserit'];

let passed = 0, failed = 0;
function check(condition, message) {
  if (condition) { passed++; console.log('  ok - ' + message); } else { failed++; console.log('  NOT OK - ' + message); }
}

// A clean board: everyone in reserve, spice set in the open (the public log).
function position({ turn = 3, spice = 15 } = {}) {
  const s = initializeGame({ activeFactionIds: SIX, playerCircleOrder: SIX, rulesConfig, seed: 9000 + turn,
    spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
  s.meta.turn = turn; s.meta.phase = 'shipment';
  s.board.spiceBlowMarkers = [];
  for (const f of SIX) {
    const x = s.factions[f];
    x.forces.reserve += Object.values(x.forces.onBoard).reduce((a, b) => a + b, 0);
    x.forces.onBoard = {}; x.forces.starredOnBoard = {};
    logSpice(s, f, spice - x.spice, 'test'); x.spice = spice;
  }
  return s;
}
function place(s, f, t, n) {
  const x = s.factions[f];
  x.forces.reserve -= n;
  x.forces.onBoard[t] = (x.forces.onBoard[t] ?? 0) + n;
}
const lookAI = createAI('hard', { leadersData: leaders, cardLookup, lookahead: true });
const plainAI = createAI('hard', { leadersData: leaders, cardLookup });
const into = d => [d?.shipment?.territoryId, d?.movement?.to].filter(Boolean);
const ask = (ai, s, f) => ai.chooseShipmentAndMovement(structuredClone(s), f);
const say = (label, d) => console.log(`    ${label}: ${d?.aiLine ?? (into(d).join(', ') || 'no landing')}`);

console.log('Puzzle 1: turn 10, the Fremen hold both sietches; someone must break Habbanya Sietch');
{
  const s = position({ turn: rulesConfig.victoryVariants.maxTurns });
  place(s, 'fremen', 'sietchTabr', 6); place(s, 'fremen', 'habbanyaSietch', 3);
  place(s, 'atreides', 'arrakeen', 5); place(s, 'harkonnen', 'carthag', 5);
  const look = ['atreides', 'harkonnen', 'emperor', 'guild', 'gesserit'].map(f => ask(lookAI, s, f));
  const plain = ['atreides', 'harkonnen', 'emperor', 'guild', 'gesserit'].map(f => ask(plainAI, s, f));
  look.forEach(d => say('lookahead', d));
  check(look.some(d => into(d).includes('habbanyaSietch')), 'at least one AI ships into Habbanya Sietch');
  console.log(`    (without the lookahead: ${plain.filter(d => into(d).includes('habbanyaSietch')).length} of 5 go to Habbanya Sietch)`);
}

console.log('\nPuzzle 2: Harkonnen hold a traitor for the only leader defending Arrakeen (and move last)');
{
  const s = position();
  // Moving last, nobody can pile in afterwards: the traitor battle is theirs to take.
  // (With factions still to move, the lookahead may prefer an empty sietch they
  // cannot all attack at once; that is a judgement, not a blunder.)
  s.meta.turnOrder = ['atreides', 'emperor', 'fremen', 'guild', 'gesserit', 'harkonnen'];
  const atrLeaders = s.factions.atreides.leaders;
  const defender = atrLeaders.available[0];
  atrLeaders.killed.push(...atrLeaders.available.slice(1)); atrLeaders.available = [defender];
  s.factions.harkonnen.traitorHand = [defender];
  place(s, 'atreides', 'arrakeen', 7);
  place(s, 'harkonnen', 'carthag', 4);
  const d = ask(lookAI, s, 'harkonnen'); say('lookahead', d);
  check(into(d).includes('arrakeen'), 'Harkonnen seek the battle at Arrakeen');
  console.log(`    (without the lookahead: ${into(ask(plainAI, s, 'harkonnen')).join(', ') || 'no landing'})`);
}

console.log('\nPuzzle 3: the storm is one sector away from the richest spice field');
{
  const s = position();
  s.board.stormPosition = 0;
  const doomed = territoriesInPath(s, 0, 1).filter(t => s.board.territories[t].spiceBlow);
  const safe = Object.keys(s.board.territories).filter(t => s.board.territories[t].spiceBlow && !territoriesInPath(s, 0, 6).includes(t));
  s.board.spiceBlowMarkers = [{ territoryId: doomed[0], amount: 20, pile: 'A', turn: 3 }];
  // Everyone already holds a stronghold, so the spice is the obvious draw.
  place(s, 'emperor', 'arrakeen', 3); place(s, 'harkonnen', 'carthag', 3); place(s, 'atreides', 'sietchTabr', 3); place(s, 'guild', 'tueksSietch', 3);
  const sure = territoriesInPath(s, 0, 1);
  const results = ['emperor', 'harkonnen', 'atreides', 'guild'].map(f => [f, ask(lookAI, s, f), ask(plainAI, s, f)]);
  for (const [f, d] of results) say(f, d);
  // A main stack: at least half of everything the faction has on the board and in reserve.
  const total = f => s.factions[f].forces.reserve + Object.values(s.factions[f].forces.onBoard).reduce((a, b) => a + b, 0);
  const parks = (f, d) => Boolean(d?.shipment && sure.includes(d.shipment.territoryId) && d.shipment.amount * 2 >= total(f));
  check(results.every(([f, d]) => !parks(f, d)), `no AI parks its main stack in ${s.board.territories[doomed[0]].name} (the storm sweeps it for certain)`);
  console.log(`    (smaller raids for the spice are allowed: ${results.filter(([, d]) => d?.shipment && sure.includes(d.shipment.territoryId)).length} of 4 send some forces; without the lookahead ${results.filter(([f, , p]) => parks(f, p)).length} of 4 park a main stack)`);
}

console.log('\nPuzzle 4: the Emperor holds two strongholds, a third is lightly held, and nobody moves after them');
{
  const s = position();
  s.meta.turnOrder = ['atreides', 'harkonnen', 'fremen', 'guild', 'gesserit', 'emperor'];
  place(s, 'emperor', 'arrakeen', 6); place(s, 'emperor', 'carthag', 6);
  place(s, 'guild', 'tueksSietch', 1);
  place(s, 'fremen', 'sietchTabr', 8); place(s, 'atreides', 'habbanyaSietch', 8);
  const d = ask(lookAI, s, 'emperor'); say('lookahead', d);
  check(into(d).includes('tueksSietch'), 'the Emperor takes Tuek\'s Sietch to win this turn');
}

console.log('\nPuzzle 5: Bene Gesserit on their predicted turn do not block the predicted faction');
{
  const s = position({ turn: 5 });
  s.factions.gesserit.specialFactionState.prediction = { factionId: 'harkonnen', turn: 5 };
  s.meta.turnOrder = ['atreides', 'emperor', 'fremen', 'guild', 'gesserit', 'harkonnen']; // Harkonnen still to move
  place(s, 'harkonnen', 'carthag', 8); place(s, 'harkonnen', 'arrakeen', 8);
  place(s, 'gesserit', 'imperialBasin', 6);
  const d = ask(lookAI, s, 'gesserit'); say('lookahead', d);
  check(!into(d).some(t => ['carthag', 'arrakeen'].includes(t)), 'Bene Gesserit leave Harkonnen\'s strongholds alone');
}

console.log(`\n${passed} of ${passed + failed} puzzles solved.`);
if (failed) process.exit(1);
