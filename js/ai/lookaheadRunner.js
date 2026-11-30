// js/ai/lookaheadRunner.js
//
// The page's side of the lookahead worker (js/ai/lookaheadWorker.js). Pass the
// returned function to createAI as options.lookaheadRunner. If workers are not
// available, or the worker fails or runs far past its budget, the promise rejects
// and the AI works the answer out on the page instead.

export function createLookaheadRunner({ leadersData, cardLookup, options = {}, factionParams = null, timeoutMs = 4000 }) {
  if (typeof Worker === 'undefined') return null;
  let worker = null, nextId = 1;
  const waiting = new Map();

  function start() {
    worker = new Worker(new URL('./lookaheadWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id); clearTimeout(w.timer);
      if (e.data.error) w.reject(new Error(e.data.error)); else w.resolve(e.data.info);
    };
    worker.onerror = () => { for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error('lookahead worker failed')); } waiting.clear(); worker = null; };
    worker.postMessage({ type: 'init', leadersData, cardLookup, options, factionParams });
  }

  return (state, me, decisions) => new Promise((resolve, reject) => {
    try { if (!worker) start(); } catch (err) { reject(err); return; }
    const id = nextId++;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('lookahead timed out')); }, timeoutMs);
    waiting.set(id, { resolve, reject, timer });
    worker.postMessage({ type: 'choose', id, state, me, decisions });
  });
}
