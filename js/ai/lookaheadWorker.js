// js/ai/lookaheadWorker.js
//
// Runs the one-turn lookahead (js/ai/lookahead.js) in a Web Worker, so the page
// stays responsive on a phone while the AI thinks. The page sends the game data
// once ('init'), then one message per decision ('choose') with the position and
// the candidate plans; the worker answers with the index of the best plan.
// Same code, same private random stream: the answer matches the one the page
// would have worked out itself.

import { createLookahead } from './lookahead.js';
import { createStrategicAI } from './strategicAI.js';

let look = null;

self.onmessage = e => {
  const msg = e.data;
  if (msg.type === 'init') {
    const { leadersData, cardLookup, options, factionParams } = msg;
    look = createLookahead({
      cardLookup, leadersData, options: options ?? {}, factionParams,
      makeRolloutAI: rng => createStrategicAI({ leadersData, cardLookup, rng, battleBrain: false, factionParams })
    });
    return;
  }
  if (msg.type === 'choose') {
    try {
      const info = look.choose(msg.state, msg.me, msg.decisions.map(decision => ({ decision })));
      self.postMessage({ id: msg.id, info });
    } catch (err) {
      self.postMessage({ id: msg.id, error: String(err?.message ?? err) });
    }
  }
};
