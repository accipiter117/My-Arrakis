# My Arrakis: AI Phase 2 handover

For the Claude Code build chat. Repo: github.com/accipiter117/My-Arrakis

## Context

The Strategic AI, faction strategies (js/ai/factionStrategy.js), battle brain (js/ai/battleBrain.js), diplomacy and difficulty levels are built and working. This phase finishes the outstanding steps in docs/AI_PLAN.md (steps 1 remainder, 4, 5 and 6) so the AI can read the table's economy, bid well, plan a turn ahead and tune itself.

Ground rules (unchanged from AI_PLAN.md and the brief):
- Honest AI only. No peeking at hidden hands, spice, traitors or predictions. No extra resources at any difficulty.
- Every new brain plugs into the existing decision-provider interface. Engine, UI and human play stay untouched.
- Every change is proven head to head (tests/headToHead.mjs) with fixed seeds before it is switched on by default. Keep anything that does not win as opt-in, as was done with the bidding brain.
- Balance problems are investigated, never "fixed" by nerfing a faction.
- **Before any long simulation or tuning run, say in one or two plain lines what it is and roughly how long it will take, then wait for Matthew to confirm.** Keep progress updates short and plain.

Work in the order below. Each part ends in a checkpoint: run `npm test`, report results in plain language, then move on.

---

## Part 0: Housekeeping (quick)

docs/FACTION_AUDIT.md is out of date. It lists Bene Gesserit advisors, Weather Control and Family Atomics as NOT YET, but js/advisors.js, js/stormEngine.js and js/cardEffects.js implement them.
- Check each NOT YET line against the code and update it to LIVE where built, with a one-line note.
- The only advanced-rules gap expected to remain is each faction's once-per-game advanced Karama power. Confirm that.
- Update the Progress section of docs/AI_PLAN.md as each part below lands.

---

## Part 1: Public event log and spice ledger (foundation)

**Why:** The AI reads the board well but cannot tell who can afford to strike next. Spice sits behind a player shield in the board game, so the AI must estimate it the way a sharp human does: by watching every public payment and income.

**Build:**
1. **Public event log** on `state.meta.publicLog` (check js/recorder.js first and reuse it if it already captures this). Append-only entries for every publicly visible event: bids won and the price, shipments and their cost, revivals paid for, spice collected per territory, CHOAM Charity, bribes and negotiation payments that are public, Karama plays, battle spice dialled, and card reveals. Each entry has turn, phase, faction and amount. No hidden information is ever written to it.
2. **Spice ledger** (new js/ai/spiceLedger.js). For each faction it builds an estimate from the log: starting spice plus public income minus public spend. Output per faction: `{ estimate, low, high }`. The range widens wherever something hidden could move spice (private deals, Bene Gesserit and Fremen specifics, faction-specific income). Each AI only adds what it privately knows (its own deals) on top of the public picture.
3. **Use it.** Wire the ledger into:
   - threat assessment in strategicAI.js (a rich rival one stronghold from winning is a bigger threat than a broke one)
   - diplomacy.js alliance scoring (replace any read of real rival spice with the ledger estimate; flag and fix any place that currently reads true hidden spice)
   - battle brain sampling (the spice an opponent can dial to back forces should come from the ledger range, not the true value)

**Tests:**
- Ledger accuracy sim: across 50 seeded AI games, the true spice falls inside `[low, high]` at least 95% of the time and the average error per faction stays under 3 spice. Report per faction.
- An honesty test: grep or instrument so no AI module reads `state.factions[other].spice` directly. Add this as a permanent test.
- The existing suite still passes, and the determinism test confirms the log does not change game outcomes.

**Checkpoint:** a plain summary of accuracy and of any place the AI was found reading hidden spice.

---

## Part 2: Bidding brain v2 (AI_PLAN step 4)

**Why:** v1 (js/ai/biddingBrain.js) is opt-in because it lost narrowly overall (43 vs 45) and badly for Harkonnen (3 vs 8). Its per-weapon diminishing returns undervalue Harkonnen, who thrive on card volume (bluffs, several battles, bonus draws).

**Build:**
1. **Faction-specific valuation.** Add a per-faction profile to the card-value function:
   - Harkonnen: value hand size and volume; weaker diminishing returns; account for the bonus draw and the hand limit of 8.
   - Atreides: they see the card, so value the actual card, not the average.
   - Emperor: bids are paid to the Emperor when others win, so factor in the money flow when deciding to drive prices up.
   - Fremen: cards matter less (full-strength fighting, free revival rules); bid sparingly.
   - Guild and Bene Gesserit: tune for their win plans (Guild stalls; Bene Gesserit worthless cards count as Karama).
   - Expansion factions: a sensible default, plus Richese and CHOAM hooks where their rules affect bidding.
2. **Ledger-aware bidding.** Use Part 1 to estimate what rivals can pay, so the AI knows when it can win a card cheaply and when it would only be driving up a rival's price.
3. **Denial value** stays, but scaled by the threat ranking from Part 1.

**Tests:**
- Head to head, v2 against "no bidding brain", 100+ seeds per seat (at least twice the v1 sample, to beat the noise). **Long run: confirm with Matthew first.**
- v2 is switched on by default only if it wins overall AND does not lose from any single seat by a clear margin. Report seat by seat.
- If it passes, add it to Hard difficulty. If it fails, keep it opt-in and write up why in docs/AI_NOTES.md.

**Checkpoint:** a seat-by-seat result in plain language.

---

## Part 3: Shipment and movement with one-turn lookahead (AI_PLAN step 5)

**Why:** Today shipping and movement pick from intent ladders (deny, close out, muster, faction plan) using scoring rules. The AI does not check what the board looks like after the rest of the turn plays out, so it can walk into storms, leave a stronghold thin just before an attack, or miss a cheap win.

**Build:**
1. **Candidate generation.** Keep the existing ladders in strategicAI.js and factionStrategy.js, but have each intent return its top 3 to 5 candidate actions (a ship/move pair) instead of one answer.
2. **One-step lookahead.** For each candidate, copy the game state (about 0.17 ms per copy), apply the action, then roll the rest of the turn forward with the other factions played by the Normal AI and hidden information sampled honestly (cards from the battle brain's sampler, spice from the ledger range). Run several samples per candidate.
3. **Evaluation.** Score the resulting position: strongholds held and how safe they are, victory proximity for me and for rivals, spice, forces on the board versus in the tanks, and storm exposure next turn (where the Fremen have previewed it).
4. **Time budget.** Run inside a Web Worker with an anytime budget (best answer so far when time runs out), within the 0.3 to 1.5 second "AI is thinking" window. Make sure it stays responsive on a phone.
5. **Logging.** Each choice writes one plain line to the game log explaining why, e.g. "Emperor ships 6 Sardaukar into Carthag. Harkonnen was one stronghold from victory."

**Tests:**
- Scenario puzzles in a new tests/aiPuzzles.sim.js, each a fixed position with a correct answer. At minimum:
  - turn 10, Fremen one move from their special win: at least one AI ships into Habbanya Sietch
  - Harkonnen holding a traitor for the leader defending a stronghold: Harkonnen seeks that battle
  - storm about to sweep a sector: the AI does not park its main stack there
  - the AI can win this turn by taking a lightly held stronghold: it does
  - Bene Gesserit on their predicted turn: they do not block the predicted faction
- Head to head, lookahead against current Hard, 50+ seeds per seat. **Long run: confirm first.**
- A performance check: 95% of decisions finish within budget on a 5x slowdown.

**Checkpoint:** puzzle pass rate, win-rate change and decision speed, in plain language.

---

## Part 4: Self-tuning (AI_PLAN step 6)

**Why:** Each faction's behaviour runs on hand-picked numbers (landing margins, target bonuses, spice reserves, bid caps, betrayal thresholds). Tuning them by self-play makes every faction play closer to its best.

**Build:**
1. **Pull the parameters out** into one file, js/ai/factionParams.json: the margins and bonuses in factionStrategy.js, the muster thresholds, bidding profile weights, betrayal thresholds, and lookahead weights. The code reads from this file. Behaviour must be identical before any tuning (prove it with the determinism test).
2. **Tuner** (new tools/tuneAI.mjs, runs in Node, never in the browser). Simple hill-climbing per faction: nudge one parameter at a time and keep the change if win rate improves against a fixed field of current Hard AIs over enough seeds to be meaningful. Log every accepted change.
3. **Health checks** after tuning, from AI_PLAN.md section 6:
   - no faction above 30% or below 8% win rate among equal AIs
   - stronghold wins common (track against the earlier 20% baseline)
   - average game 7 to 9 turns
   - the leader gets attacked when one stronghold from winning
4. **Expert difficulty.** If the tuned set beats untuned Hard from every seat, add it as a new Expert level in js/ai/difficulty.js (tuned parameters, more battle samples, lookahead on). Hard keeps the untuned defaults so the step between levels stays clear.

**Tests:**
- Difficulty ladder: Expert beats Hard beats Normal beats Easy from every seat.
- A balance report written to docs/AI_NOTES.md, with a win-rate table per faction before and after tuning.
- **Tuning is the longest job in this phase. Before starting, estimate the run time, explain it in two plain lines and wait for confirmation.** If it is very long, propose a smaller first pass (for example two factions) to check the approach works.

**Checkpoint:** a plain summary of what changed per faction and the new difficulty ladder results.

---

## Done when

- docs/FACTION_AUDIT.md and docs/AI_PLAN.md are accurate
- The spice ledger is live, accurate and honest, with a permanent no-peeking test
- Bidding brain v2 is either on in Hard (proven) or documented as not adopted
- Lookahead is live in Hard and Expert, passes the puzzles and runs within budget on mobile
- Faction parameters are tuned, the health checks pass, and Expert is available in the difficulty menu
- `npm test` is green and the live GitHub Pages build works on mobile
