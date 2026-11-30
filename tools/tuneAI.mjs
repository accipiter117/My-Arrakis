// tools/tuneAI.mjs: tune one faction's AI numbers by self-play (AI Phase 2, Part 4).
// Node only, never in the browser.
//
// Hill-climbing: nudge one number at a time (js/ai/factionParams.js), play the
// same seeded games with the nudged number for the tuned faction and the current
// Hard AI everywhere else, and keep the nudge only if it clearly does better.
// Every game is paired: incumbent and candidate see identical line-ups, decks and
// dice, so luck cancels out. At the end the tuned set must beat the untuned one
// again on fresh seeds it was never tuned on, or it is thrown away.
//
// Score per game: a win (shared wins split) plus 0.1 per stronghold held at the
// end (partial credit, since wins are rare for some factions).
//
// Usage: node tools/tuneAI.mjs <faction> [games per test=60] [confirm games=100]
import os from 'os';
import fs from 'fs';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { paramsFor } from '../js/ai/factionParams.js';

const ALL = ['atreides', 'harkonnen', 'emperor', 'fremen', 'guild', 'gesserit', 'ixians', 'tleilaxu', 'choam', 'richese'];

if (!isMainThread) {
  // --- A game-playing worker -------------------------------------------------------
  const { initializeGame } = await import('../js/setupEngine.js');
  const turnEngine = await import('../js/turnEngine.js');
  const phaseEngine = await import('../js/phaseEngine.js');
  const { createAI } = await import('../js/ai/difficulty.js');
  const L = p => JSON.parse(fs.readFileSync(new URL('../data/' + p, import.meta.url), 'utf8'));
  const [territories, spiceDeck, treacheryDeck, leaders, rulesConfig] = ['territories.json', 'spiceDeck.json', 'treacheryDeck.json', 'leaders.json', 'rulesConfig.json'].map(L);
  const cards = Object.fromEntries(treacheryDeck.cards.map(c => [c.id, c]));
  const field = createAI('hard', { leadersData: leaders, cardLookup: cards });
  parentPort.on('message', async ({ id, faction, ids, seed, overrides }) => {
    const mine = createAI('hard', { leadersData: leaders, cardLookup: cards, factionParams: overrides });
    const dp = {};
    for (const k of new Set([...Object.keys(field), ...Object.keys(mine)])) {
      dp[k] = typeof field[k] === 'function' ? (...a) => (a[1] === faction ? mine : field)[k](...a) : field[k];
    }
    const st = initializeGame({ activeFactionIds: ids, playerCircleOrder: ids, rulesConfig, seed, spiceDeckData: spiceDeck, territoriesData: territories, treacheryDeckData: treacheryDeck, leadersData: leaders });
    let score = 0;
    try {
      await turnEngine.runSetupDecisions(st, dp); phaseEngine.nextPhase(st);
      let g = 0;
      while (!st.victory.achieved && g++ < 500) await turnEngine.stepOnePhase(st, dp, territories, cards);
      const w = st.victory.winningFactions ?? [];
      const held = Object.keys(st.board.territories).filter(t => st.board.territories[t].type === 'stronghold' && (st.factions[faction].forces.onBoard[t] ?? 0) > 0).length;
      score = (w.includes(faction) ? 1 / w.length : 0) + 0.1 * held;
      parentPort.postMessage({ id, score, win: w.includes(faction) ? 1 / w.length : 0 });
    } catch (err) {
      parentPort.postMessage({ id, score: 0, win: 0, error: String(err.message) });
    }
  });
} else {
  // --- The tuner -----------------------------------------------------------------------
  const faction = process.argv[2];
  const G = Number(process.argv[3] || 60), CONFIRM = Number(process.argv[4] || 100);
  if (!ALL.includes(faction)) { console.log('Usage: node tools/tuneAI.mjs <faction> [games] [confirm games]'); process.exit(1); }

  const pool = Array.from({ length: Math.max(1, Math.min(4, os.cpus().length)) }, () => new Worker(new URL(import.meta.url)));
  let nextId = 1; const waiting = new Map(); const idle = [...pool]; const queue = [];
  for (const w of pool) w.on('message', m => { const r = waiting.get(m.id); waiting.delete(m.id); idle.push(w); pump(); r(m); });
  function pump() { while (idle.length && queue.length) { const w = idle.pop(), job = queue.shift(); waiting.set(job.id, job.resolve); w.postMessage(job.msg); } }
  const play = msg => new Promise(resolve => { const id = nextId++; queue.push({ id, resolve, msg: { ...msg, id } }); pump(); });

  // Fixed line-ups: the tuned faction plus five others, chosen from the seed.
  function lineups(n, base) {
    let s = base; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    return Array.from({ length: n }, (_, i) => {
      const others = ALL.filter(f => f !== faction).sort(() => rnd() - 0.5).slice(0, 5);
      return { seed: base + i, ids: [faction, ...others].sort(() => rnd() - 0.5) };
    });
  }
  async function evaluate(overrides, games) {
    const res = await Promise.all(games.map(g => play({ faction, ids: g.ids, seed: g.seed, overrides })));
    return { score: res.reduce((a, r) => a + r.score, 0), wins: res.reduce((a, r) => a + r.win, 0), errors: res.filter(r => r.error).length };
  }

  // The numbers worth nudging, and by how much.
  const base = paramsFor(faction);
  const knobs = [
    ['margin', 1], ['minLanding', 1], ['needWeight', 0.3], ['spiceBonus', 0.1],
    ['lookahead.stronghold', 2], ['lookahead.rivalOneAway', 3], ['lookahead.onBoard', 0.1],
    ['lookahead.spice', 0.06], ['lookahead.tanks', 0.15], ['lookahead.margin', 1]
  ];
  if (faction === 'gesserit') knobs.push(['predictedPenalty', 4], ['planLeadTurns', 1]);
  if (faction === 'harkonnen') knobs.push(['traitorBonus', 3]);
  const get = (o, k) => k.split('.').reduce((x, p) => x?.[p], o);
  const set = (o, k, v) => { const parts = k.split('.'); const out = structuredClone(o); let x = out; for (const p of parts.slice(0, -1)) x = x[p] ??= {}; x[parts.at(-1)] = v; return out; };
  const round = v => Math.round(v * 100) / 100;

  const t0 = Date.now();
  const games = lineups(G, 700000);
  let tuned = {};                     // overrides for this faction (empty = untuned)
  const wrap = o => ({ [faction]: o });
  let inc = await evaluate(wrap(tuned), games);
  const log = [`Tuning ${faction}: ${G} paired games per test, ${pool.length} at a time.`, `untuned: score ${inc.score.toFixed(1)}, wins ${inc.wins.toFixed(1)}`];
  console.log(log.join('\n'));
  const THRESHOLD = 2.0; // a nudge must add at least this much score over the same games
  for (const [k, step] of knobs) {
    const now = get({ ...base, ...tuned, lookahead: { ...base.lookahead, ...(tuned.lookahead ?? {}) } }, k);
    let best = null;
    for (const v of [round(now - step), round(now + step)]) {
      if (v < 0) continue;
      const cand = set(tuned, k, v);
      const r = await evaluate(wrap(cand), games);
      const line = `  ${k} ${now} -> ${v}: score ${r.score.toFixed(1)} (${(r.score - inc.score >= 0 ? '+' : '') + (r.score - inc.score).toFixed(1)}), wins ${r.wins.toFixed(1)}`;
      console.log(line); log.push(line);
      if (r.score - inc.score >= THRESHOLD && (!best || r.score > best.r.score)) best = { cand, r, v };
    }
    if (best) { tuned = best.cand; inc = best.r; const l = `  KEPT ${k} = ${best.v}`; console.log(l); log.push(l); }
  }

  // Confirm on fresh seeds the tuning never saw.
  const fresh = lineups(CONFIRM, 900000);
  const before = await evaluate(wrap({}), fresh), after = await evaluate(wrap(tuned), fresh);
  const kept = Object.keys(tuned).length > 0 && after.score > before.score && after.wins >= before.wins;
  const summary = [
    `Confirmation on ${CONFIRM} fresh games: untuned score ${before.score.toFixed(1)} (wins ${before.wins.toFixed(1)}), tuned score ${after.score.toFixed(1)} (wins ${after.wins.toFixed(1)}).`,
    kept ? `RESULT: keep ${JSON.stringify(tuned)}` : 'RESULT: no change kept (nothing beat the untuned numbers on fresh games).',
    `${Math.round((Date.now() - t0) / 60000)} minutes.`
  ];
  console.log(summary.join('\n')); log.push(...summary);
  fs.writeFileSync(new URL(`./tuneAI-${faction}.log`, import.meta.url), log.join('\n') + '\n');
  fs.writeFileSync(new URL(`./tuneAI-${faction}.json`, import.meta.url), JSON.stringify({ faction, kept, tuned, before, after }, null, 2));
  for (const w of pool) w.terminate();
}
