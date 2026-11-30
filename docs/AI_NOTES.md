# AI Notes

## Difficulty levels (js/ai/difficulty.js), step 8

Easy = Basic AI; Normal = Strategic AI without the battle brain; Hard =
full Strategic AI. One seat at each level against a table of Normal AIs,
25 seeds per seat: Easy 18, Normal 43, Hard 59 wins. Hard >= Normal >= Easy
from every seat (brief section 6 requirement).

## One-turn lookahead (AI Phase 2, Part 3): ADOPTED in Hard

js/ai/lookahead.js plays each candidate shipment and movement to the end of the
turn on an honest copy of the game and keeps the best (details in the file).
Head to head, Hard with the lookahead against Hard without, 172 random
six-faction tables (1,032 seats):

| Faction | Seats | Without | With lookahead |
|---|---|---|---|
| CHOAM | 103 | 16 | 28 |
| Fremen | 106 | 22.5 | 31.5 |
| Tleilaxu | 110 | 12 | 17 |
| Richese | 104 | 3.5 | 7.5 |
| Emperor | 109 | 19 | 22.5 |
| Harkonnen | 116 | 25 | 27 |
| Guild | 95 | 24 | 25.5 |
| Ixians | 82 | 17 | 18.5 |
| Atreides | 115 | 21.5 | 22.5 |
| Bene Gesserit | 92 | 4.5 | 2.5 |
| **Total** | 1,032 | **165** | **202.5** |

+23% wins overall, better from nine seats of ten. Bene Gesserit is 2 wins
worse on very small numbers (they rarely win either way); worth watching, not a
clear loss. Puzzles 5 of 5 (tests/aiPuzzles.sim.js); median 16 ms a decision,
run in a Web Worker in the browser.

## Bidding brain v2 (AI Phase 2, Part 2): NOT adopted

createBiddingBrainV2 in js/ai/biddingBrain.js (opt-in: biddingBrain: 'v2').
Per-faction card valuation (Harkonnen value volume and the bonus card;
Atreides and Ixians value the card they can see; the Emperor pushes a rich
rival's price; Fremen and Guild bid sparingly; Bene Gesserit and CHOAM value
worthless cards), the public spice books to spot bargains, and denial scaled
by how close the high bidder is to winning.

Head to head, Hard with v2 against Hard with no bidding brain, 145 random
six-faction tables (870 seats, 79 to 106 per faction; run with
H2H_MODE=bidding2 node tests/headToHead.mjs). Wins, without v2 then with:

| Faction | Seats | Without | With v2 |
|---|---|---|---|
| Atreides | 103 | 17 | 23.5 |
| Emperor | 83 | 10.5 | 16.5 |
| Harkonnen | 106 | 17 | 19.5 |
| Bene Gesserit | 87 | 0 | 2 |
| Tleilaxu | 83 | 9.5 | 9.5 |
| Ixians | 79 | 20 | 19 |
| Richese | 79 | 5 | 4 |
| CHOAM | 82 | 14 | 12.5 |
| Guild | 79 | 18.5 | 12 |
| Fremen | 89 | 24.5 | 15 |
| **Total** | 870 | **136** | **133.5** |

(Half wins are shared alliance victories.) It fails both tests: it loses
narrowly overall and clearly from two seats, Fremen and Guild. Those are
exactly the two profiles told to bid sparingly, so the "cards matter less to
them" assumption looks wrong: the plain bidder, which buys a few cheap cards
for everyone, serves them better. The gains for Atreides (seeing the card),
Emperor (price pushing) and Harkonnen (volume) look real but could partly be
noise at 80 to 100 seats. Next attempt: drop the sparing profiles (Fremen and
Guild bid like the default) and re-test; consider per-faction adoption only
with a fresh confirming run, never on these numbers alone.

The run also found an engine crash (fixed): when Richese's face-down No-Field
token was revealed in the territory its ally was landing in with another
token, the ally's landing became illegal mid-shipment. The landing is now
called off instead.

## Bidding brain (js/ai/biddingBrain.js), step 4: NOT adopted yet

Values cards by what they add to the hand (a first weapon far more than a
third), averages over the unknown pool, adds denial value and faction
economics. Head to head it lost narrowly (43 vs 45 wins, 30 seeds per
seat) and badly for Harkonnen (3 vs 8): Harkonnen thrive on card VOLUME
(bluffs, several battles, bonus draws), which diminishing returns per
weapon undervalue. Kept opt-in (biddingBrain: true). Next attempt:
faction-specific valuation and 100+ seeds per seat to beat the noise.

## Battle brain (js/ai/battleBrain.js), step 3 of AI_PLAN.md

Samples 150 plausible opponent hands and battle plans from honest knowledge
(own hand, discard pile, publicly known cards, hand sizes, Prescience and
Voice), scores every sensible plan of its own across all of them, and plays
the best on average, discounting leaders by estimated traitor risk.

Head to head (30 seeds per seat, identical decks and dice, one seat with
the brain vs without):

- Game wins 80 vs 53 (+51%), better from all six seats: Emperor 15 vs 8,
  Fremen 16 vs 7, Harkonnen 10 vs 7, Bene Gesserit 10 vs 6, Guild 23 vs 20,
  Atreides 6 vs 5.
- It wins FEWER battles (44% vs 48%) but far more games: it throws battles
  that don't matter with zero forces and saves strength for decisive ones.
  Emerged from the scoring, not programmed in (brief section 18).
- 2.2 ms per decision on a server.

## Diplomacy and betrayal

Strategic AI forms alliances at each Nexus and now betrays for the classic
reason: alone it needs 3 strongholds, allied 4. Over 60 games: 179
alliances formed, 53 broken, 28 offers rejected; allies never fought each
other. Win methods became far more varied: alliance 29, solo 19, Guild
special 5 (was 20), Fremen special 3, Bene Gesserit prediction 4.

## Strategic AI (js/ai/strategicAI.js), step 2 of AI_PLAN.md

Wraps the Basic AI with a strategic layer: victory proximity from public
information, threat ranking, and two goals for shipment and movement,
DENY (break a leader's weakest stronghold, block a live Fremen special
win) and CLOSE OUT (take the third stronghold).

Tournament (tests/tournament.sim.js, 60 seeds per seat, fully seeded so
both arms see identical decks and dice):

- Same seat head to head: Strategic 70 wins vs Basic 60 (+17%). Emperor
  4 vs 0, Harkonnen 11 vs 6, Guild 34 vs 30, Fremen 20 vs 20.
- All-Strategic tables: stronghold wins 62 vs 21 for all-Basic; Fremen
  special 6 vs 27.

Lessons learned building it:

- Denial is a public good: the blocker pays and everyone else benefits.
  A naive "always block" version won fewer games from a single seat. Now it
  blocks only on the last chance or when among the two best-placed factions.
- Never strip a held stronghold to act elsewhere. An early version did and
  handed rivals their third stronghold (Guild seat fell from 22 to 12 wins).
- Guild wins ~60% of all-Strategic games, now often by strongholds too.
  Cause to investigate next (cheap shipping plus collecting everyone's
  shipping fees), not to be fixed by weakening the Guild.

## Reproducibility

All engine and AI randomness goes through js/random.js, seeded once per
game. tests/determinism.sim.js proves a seed replays a game exactly. The
game log shows each game's seed; add ?seed=N to the address to replay it.

## Basic AI (js/ai/basicAI.js)

Plays every phase legally with simple sense: bids to a small valuation,
ships and moves towards strongholds and spice, revives when funded, fights
with its strongest leader and whatever weapon and defence it holds. No
threat assessment, bluffing, alliances or forward planning; that is the
strategic layer (brief Phase 4), built on the same decision-provider
interface.

It reads only public state plus its own private state. It never reads
another faction's spice, hand, traitors or battle plan.

## Latest simulation (150 games, Basic AI x6)

- 0 failures, with invariants now also proving every faction's total forces
  and starred forces are conserved across reserve, board and tanks
- Winners: Guild 86, Fremen 32, Harkonnen 22, Atreides 8, Bene Gesserit 2
  (Prediction now works), Emperor 0
- Emperor remains the outlier. Starred-unit bugs (below) were one cause;
  the rest is the Basic AI's naive shipping. Revisit with the strategic AI.

## Earlier simulation (100 games, before the starred-unit fixes)

- 0 failures; invariants checked after every phase (whole-number spice,
  no negative forces or reserves, hand limits, treachery card conservation)
- Average game ends on turn 9.3; ~16 battles, ~24 cards bought, ~34
  shipments per game
- Winners: Guild 47, Fremen 32, Harkonnen 16, Atreides 5, Emperor 0,
  Bene Gesserit 0
- Methods: Guild special 47, Fremen special 30, stronghold solo 23

## Reading the results (causes, not rebalancing)

- **Guild and Fremen special wins dominate.** AI cause: nobody denies them.
  The basic AI never contests Tuek's Sietch or Habbanya Sietch to block the
  Fremen, and never pushes for a third stronghold before the final turn.
  Threat assessment in the strategic layer should change this.
- **Bene Gesserit cannot win.** Engine gap: the Prediction victory is not
  yet checked by victoryEngine.js, and no Prediction is made at setup in
  AI games. Fix before judging BG balance at all.
- **Emperor never wins.** Likely AI cause: it starts with nothing on the
  board and spends heavily shipping into contested strongholds. Worth
  checking once the strategic layer exists.
- **Storm deals no damage yet** (blocked on sector data), which removes a
  major source of attrition and will shift these numbers.

## Bugs found by running full games (all fixed, with regression tests)

- Spice deck reshuffle referenced a discard pile that no longer existed,
  crashing around turn 8 once the deck ran dry
- Guild half-price shipping produced fractional spice (now rounded up)
- Killed leaders paid the battle winner 0 spice instead of their value
- Sardaukar and Fedaykin were never shipped, so never reached a battle
- Starred forces lost in battle, to worms or to the ally penalty returned
  as ordinary forces; the worm also left "ghost" starred forces behind
- Revival could take ordinary forces from tanks holding only starred ones
