// turnEngine.js
//
// Orchestrates one full turn by walking phaseEngine.js's PHASE_ORDER and
// calling the real phase engine for each step. Two kinds of phases:
//
//   DETERMINISTIC: Spice Blow, CHOAM Charity eligibility, Spice Collection,
//   Mentat Pause. These have no genuine strategic choice involved (or the
//   "choice" is always correct, like claiming free charity), so they run
//   for real, fully, no stub involved.
//
//   DECISION-DEPENDENT: Storm dial values, Bidding, Revival amounts,
//   Shipment & Movement, Battles, Alliance actions. These need actual
//   strategy, which is the AI layer, explicitly separate, not-yet-built
//   work. This file defines the interface those decisions come through
//   (`decisionProvider`) and calls it, but does NOT implement strategy.
//   `passiveDecisionProvider` below is a minimal, always-legal stub used
//   to prove the turn loop mechanically works, not a real opponent.

import * as phaseEngine from './phaseEngine.js';
import * as stormEngine from './stormEngine.js';
import * as spiceEngine from './spiceEngine.js';
import * as choamCharityEngine from './choamCharityEngine.js';
import * as biddingEngine from './biddingEngine.js';
import * as revivalEngine from './revivalEngine.js';
import * as movementEngine from './movementEngine.js';
import * as battleEngine from './battleEngine.js';
import * as spiceCollectionEngine from './spiceCollectionEngine.js';
import * as victoryEngine from './victoryEngine.js';
import * as allianceEngine from './allianceEngine.js';
import * as traitorDeckEngine from './traitorDeckEngine.js';
import * as setupEngine from './setupEngine.js';
import * as cardEffects from './cardEffects.js';
import { random } from './random.js';
import * as allySupport from './allySupport.js';
import * as hms from './hms.js';
import * as techTokens from './techTokens.js';
import * as choam from './choam.js';
import * as richese from './richese.js';
import * as noField from './noField.js';
import * as rcards from './richeseCards.js';
import * as advisors from './advisors.js';
import * as negotiation from './negotiation.js';
import { logSpice, logEvent } from './publicLog.js';

// --- The decision provider interface --------------------------------
//
// Every method takes (state, ...context) and returns a plain decision
// object. None of them may mutate state directly, the phase runner below
// applies whatever they return through the real engine functions, same
// as a human or AI action would go through canX()/executeX().

const passiveDecisionProvider = {
  // 0 is legal for the first storm (0-20 range), 1 is the minimum legal
  // value for subsequent storms (1-3 range).
  chooseStormDial(state, factionId, isFirstStorm) {
    return isFirstStorm ? 0 : 1;
  },
  // Keeps the first dealt card that isn't one of its own leaders (falls
  // back to the first card if all four are its own).
  chooseTraitor(state, factionId, pendingHand) {
    const opponent = pendingHand.find(c => c.factionId !== factionId);
    return (opponent ?? pendingHand[0]).leaderId;
  },
  // Bene Gesserit only: predicts the first other faction to win on the last turn.
  choosePrediction(state, factionId) {
    const other = Object.keys(state.factions).find(f => f !== factionId);
    return { factionId: other, turn: state.rulesConfig.victoryVariants.maxTurns };
  },
  chooseTruthtrance() { return null; },
  chooseIxianTechnology() { return null; },
  chooseSuboidExchange(state, f, { max }) { return max; },
  chooseEarlyLeaderRevival() { return null; },
  chooseLeaderRevivalPrice() { return null; },
  chooseAcceptLeaderRevivalPrice() { return false; },
  chooseGholaRevival() { return null; },
  chooseIxianStartingCard() { return null; },
  chooseHmsPlacement() { return null; },
  chooseHmsMove() { return null; },
  chooseIxianBury() { return null; },
  chooseIxianAllySwap() { return false; },
  chooseRevealFaceDancer() { return false; },
  chooseFaceDancerToReplace() { return null; },
  chooseIncreaseRevivalLimit() { return false; },
  choosePoisonToothUse() { return true; },
  chooseThumper() { return false; },
  chooseHarvester() { return null; },
  chooseAmal() { return false; },
  chooseAdvisor() { return false; },
  chooseIntrusion() { return false; },
  chooseAdvisorsToFight() { return []; },
  chooseGuildTiming() { return null; }, // null: act last
  chooseFremenPlacement() { return null; }, // null: all 10 in Sietch Tabr
  chooseTechTokenToTake(state, f, options) { return techTokens.defaultTokenChoice(state, f, options); },
  chooseCacheAuction(state, f, { cache }) { return { cardId: cache[0], position: 'first', method: 'onceAround' }; },
  chooseOnceAroundDirection() { return 'cw'; },
  chooseOnceAroundBid() { return null; },
  chooseOnceAroundFinal() { return null; },
  chooseSilentBid() { return 0; },
  chooseFreeOrRemove() { return 'take'; },
  chooseRevealNoField() { return false; },
  chooseWeatherControl() { return null; },
  chooseKaramaBuy() { return false; },
  chooseKaramaPower() { return null; },
  chooseCardsToGiveBack() { return []; },
  chooseFamilyAtomics() { return false; },
  chooseNullentropy() { return null; },
  chooseDistrans() { return null; },
  chooseBlackMarket() { return null; },
  chooseJuiceOfSapho() { return null; },
  chooseAllyNoField() { return false; },
  chooseResidualPoison() { return false; },
  choosePortableSnooper() { return false; },
  chooseStoneBurnerMode() { return 'kill'; },
  chooseSemuta() { return null; },
  chooseGiveCacheCard() { return null; },
  chooseGholaBuyBack() { return null; },
  chooseAcceptGholaBuyBack() { return false; },
  chooseFaceDancerSources(state, f, { count }) { return { reserve: count, from: {} }; },
  chooseChoamDiscards(state, f, { duplicates, worthless }) { return [...new Set([...duplicates, ...worthless])]; },
  chooseChoamEffect() { return null; },
  chooseInflation() { return null; },
  chooseCancelAudit() { return false; },
  chooseChoamAllyTrade() { return null; },
  chooseChoamAllyTradeResponse() { return null; },
  chooseChoamBattleSupport() { return 0; },
  chooseKaramaCancel() { return false; },
  chooseAllyPledge() { return 0; },
  // Negotiation (deals and bribes): no offers, refuses everything.
  chooseNegotiationOffers() { return []; },
  chooseOfferResponse() { return { action: 'refuse' }; },
  chooseEmperorAllyRevival() { return 0; },
  // Keeps every card.
  chooseDiscards() {
    return [];
  },
  // Always reveals a traitor when it can.
  chooseRevealTraitor() {
    return true;
  },
  // No diplomacy.
  chooseBreakAlliance() {
    return false;
  },
  chooseAllianceProposal() {
    return null;
  },
  chooseAllianceResponse() {
    return false;
  },
  // Bene Gesserit only: no Voice.
  chooseVoice() {
    return null;
  },
  // Battle winners keep every card they played.
  chooseCardsToDiscard() {
    return [];
  },
  // Harkonnen always sends a captured leader to the tanks for 2 spice.
  chooseCaptureAction() {
    return 'kill';
  },
  // Fremen never ride worms.
  chooseWormRide() {
    return null;
  },
  // Atreides only: always asks about the weapon.
  choosePrescienceElement() {
    return 'weapon';
  },
  // Never bids, every card goes unsold, ending the Bidding phase
  // immediately per the rulebook's own "no bids at all" rule.
  chooseBid(state, factionId, cardId, currentBid) {
    return null; // null = pass
  },
  // Claims only the free revival allowance, never spends spice on more.
  chooseRevival(state, factionId) {
    const free = revivalEngine.freeRevivalAllowance(factionId);
    const tanked = state.factions[factionId].revivalTanks ?? 0;
    return { forces: Math.min(free, tanked), starred: 0, leaderId: null };
  },
  // Never ships, never moves.
  chooseShipmentAndMovement(state, factionId) {
    return { shipment: null, movement: null };
  },
  // Dials 0 forces, plays the first available leader if one exists (a
  // leader/cheap hero must be played if possible, per the rulebook, so
  // even a passive plan has to satisfy that), no cards, no spice.
  chooseBattlePlan(state, factionId, territoryId, opponentFactionId) {
    const available = state.factions[factionId].leaders.available ?? [];
    return {
      forcesCommitted: 0, starredForcesCommitted: 0, spiceCommitted: 0,
      supportedStarredCount: 0, supportedOrdinaryCount: 0,
      leaderId: available[0] ?? null, leaderFightingValue: 0,
      cheapHeroCardId: null, weaponCardId: null, defenseCardId: null,
      useKwisatzHaderach: false
    };
  }
};

// --- Individual phase runners --------------------------------------------

async function runStormPhase(state, decisionProvider) {
  const isFirstStorm = state.meta.turn === 1;
  // CHOAM's Jubba Cloak: before the storm moves, shelter CHOAM forces in one sand territory.
  if (state.factions.choam) {
    const exposed = Object.keys(state.factions.choam.forces.onBoard).filter(t => state.board.territories[t]?.type === 'sand');
    await choamEffectWindow(state, decisionProvider, 'jubbaCloak', exposed);
  }
  // Ixians: before the storm, the HMS may move up to 3 territories if they occupy it.
  if (!isFirstStorm && state.factions.ixians && state.board.hms?.placed && (state.factions.ixians.forces.onBoard.hms ?? 0) > 0 && decisionProvider.chooseHmsMove) {
    const reachable = hms.hmsReachable(state);
    const dest = Object.keys(reachable).length ? await decisionProvider.chooseHmsMove(state, 'ixians', reachable) : null;
    if (dest && reachable[dest] && !(await karamaStops(state, decisionProvider, 'ixians', 'hmsMove'))) {
      const r = hms.moveHms(state, reachable[dest]);
      await observe(decisionProvider, { type: 'hmsMove', ...r, path: reachable[dest] }, state);
    }
  }
  // Which two factions dial genuinely needs player-circle sector data for
  // the first storm (nearest either side of Storm Start) and is fully
  // derivable for later storms (last two who fought a battle) without any
  // sector data at all, tracked via state.meta.lastBattleParticipants.
  const dialers = isFirstStorm
    ? (state.meta.turnOrder ?? []).slice(0, 2) // placeholder pending player-circle sectors, see docs/STORM_TODO.md
    : (state.meta.lastBattleParticipants ?? (state.meta.turnOrder ?? []).slice(0, 2));

  // How far the storm moves:
  //   First storm: two players dial 0-20 each.
  //   Afterwards, with the Fremen in play (advanced rules): the Storm card
  //   the Fremen secretly previewed last turn is revealed.
  //   Afterwards, without the Fremen: the last two battlers dial 1-3 each.
  const useStormDeck = !isFirstStorm && Boolean(state.factions.fremen);
  let dials = null, stormCard = null, sectorsToMove;
  // Weather Control: at the start of the Storm phase (not the first storm), its
  // holder may move the storm 0 to 10 sectors instead.
  let weather = null;
  if (!isFirstStorm && decisionProvider.chooseWeatherControl) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      if (!state.factions[f]?.treacheryHand.includes('weatherControl')) continue;
      const n = await decisionProvider.chooseWeatherControl(state, f);
      if (Number.isInteger(n) && n >= 0 && n <= 10) {
        state.factions[f].treacheryHand = state.factions[f].treacheryHand.filter(c => c !== 'weatherControl');
        state.decks.treacheryDiscard.push('weatherControl');
        weather = { factionId: f, sectors: n };
        await observe(decisionProvider, { type: 'weatherControl', ...weather }, state);
        break;
      }
    }
  }
  if (weather) {
    sectorsToMove = weather.sectors;
  } else if (useStormDeck) {
    stormCard = state.board.nextStormCard ?? stormEngine.drawStormCard(random);
    sectorsToMove = stormCard;
  } else {
    const dialA = await decisionProvider.chooseStormDial(state, dialers[0], isFirstStorm);
    const dialB = await decisionProvider.chooseStormDial(state, dialers[1], isFirstStorm);
    dials = [dialA, dialB];
    sectorsToMove = isFirstStorm
      ? stormEngine.rollFirstStormMovement(dialA, dialB)
      : stormEngine.rollSubsequentStormMovement(dialA, dialB);
  }

  const previousPosition = state.board.stormPosition ?? 0;
  // Family Atomics: once the storm's movement is known, before it moves.
  if (!isFirstStorm && decisionProvider.chooseFamilyAtomics) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      if (!stormEngine.canUseFamilyAtomics(state, f)) continue;
      if (await decisionProvider.chooseFamilyAtomics(state, f, { from: previousPosition, sectors: sectorsToMove })) {
        const r = stormEngine.useFamilyAtomics(state, f);
        if (r) { await observe(decisionProvider, { type: 'familyAtomics', ...r }, state); break; }
      }
    }
  }
  state.board.stormPosition = stormEngine.advanceStormPosition(previousPosition, sectorsToMove);
  const damage = stormEngine.applyStormDamage(state, previousPosition, sectorsToMove);
  // The Fremen shuffle every Storm card back and secretly preview next turn's.
  if (state.factions.fremen) state.board.nextStormCard = stormEngine.drawStormCard(random);
  for (const r of damage.noFieldRevealed ?? []) await observe(decisionProvider, { type: 'noFieldReveal', cause: 'storm', ...r }, state);
  await observe(decisionProvider, { type: 'storm', from: previousPosition, to: state.board.stormPosition, sectors: sectorsToMove, dials, stormCard, first: isFirstStorm, damage }, state);
  // Ixians: after the first storm, point the HMS at any non-stronghold territory.
  if (state.factions.ixians && !state.board.hms?.placed) {
    const sites = hms.hmsSites(state);
    const pick = decisionProvider.chooseHmsPlacement ? await decisionProvider.chooseHmsPlacement(state, 'ixians', sites) : null;
    hms.placeHms(state, sites.includes(pick) ? pick : (sites.includes('polarSink') ? 'polarSink' : sites[0]));
    await observe(decisionProvider, { type: 'hmsPlaced', territoryId: state.board.hms.territoryId }, state);
  }

  // First Player is genuinely blocked on player-circle sector data (see
  // docs/STORM_TODO.md), but leaving state.meta.firstPlayer as null broke
  // biddingEngine.js downstream (it indexes turnOrder by firstPlayer with
  // no null guard, and JS's negative modulo on array access returns
  // undefined rather than wrapping, so a null firstPlayer crashed rather
  // than degraded). Rotating through turnOrder by turn number as an
  // explicit placeholder is honest about not being the real rule while
  // keeping every downstream phase functional.
  const turnOrder = state.meta.turnOrder ?? [];
  if (turnOrder.length > 0) {
    state.meta.firstPlayer = turnOrder[(state.meta.turn - 1) % turnOrder.length];
  }

  // Tech Tokens: after the first storm, tokens without their default owner
  // go at random to factions without one, in turn order from the First Player.
  if (isFirstStorm && state.techTokens && !state.meta.techTokensAssigned) {
    const start = Math.max(0, turnOrder.indexOf(state.meta.firstPlayer));
    const order = [...turnOrder.slice(start), ...turnOrder.slice(0, start)];
    const dealt = techTokens.assignRemainingTechTokens(state, order, random);
    await observe(decisionProvider, { type: 'techTokensAssigned', dealt,
      owners: Object.fromEntries(techTokens.TECH_TOKENS.map(t => [t, state.techTokens[t].owner])) }, state);
  }

  // Damage and First Player determination are genuinely blocked on sector
  // data, see docs/STORM_TODO.md, not silently skipped, explicitly noted
  // on the result so nothing downstream mistakes this for a complete Storm phase.
  return { sectorsToMove, newPosition: state.board.stormPosition, damage, damageApplied: true, firstPlayerDetermined: false };
}

async function runSpiceBlowPhase(state, decisionProvider) {
  // Thumper: at the start of the Spice Blow, instead of revealing pile A's card,
  // resolve as though Shai-Hulud had appeared (not on turn 1).
  if (state.meta.turn > 1 && decisionProvider.chooseThumper) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      if (!cardEffects.holdsCard(state, f, 'thumper')) continue;
      if (await decisionProvider.chooseThumper(state, f)) {
        cardEffects.discardCard(state, f, 'thumper');
        state.meta.thumperPending = true;
        await observe(decisionProvider, { type: 'thumper', factionId: f }, state);
        break;
      }
    }
  }
  spiceEngine.resolveSpiceBlowPhase(state);
  foreseeSpice(state); // Atreides see the next card as soon as this Spice Blow is over (house rule)
  for (const draw of state.nexus.draws ?? []) await observe(decisionProvider, { type: 'spiceCard', ...draw }, state);
  // Fremen Karama power: place a sandworm in any sand territory (a normal worm: it devours there and a Nexus follows).
  if (state.factions.fremen && state.meta.turn > 1 && cardEffects.holdsKarama(state, 'fremen') && decisionProvider.chooseKaramaPower) {
    const options = Object.entries(state.board.territories).filter(([, t]) => t.type === 'sand').map(([id]) => id);
    const pick = await decisionProvider.chooseKaramaPower(state, 'fremen', { kind: 'placeWorm', options });
    if (pick && options.includes(pick)) {
      cardEffects.playKarama(state, 'fremen', 'placeWorm');
      spiceEngine.devourTerritory(state, pick);
      state.nexus.active = true;
      await observe(decisionProvider, { type: 'karamaPower', factionId: 'fremen', kind: 'placeWorm', territoryId: pick }, state);
    }
  }
  for (const r of state.nexus.noFieldRevealed ?? []) await observe(decisionProvider, { type: 'noFieldReveal', cause: 'worm', ...r }, state);
  if (state.meta.alliancesCancelled) {
    await observe(decisionProvider, { type: 'alliancesCancelled', alliances: state.meta.alliancesCancelled }, state);
    delete state.meta.alliancesCancelled;
  }
  // Harvester: double the spice of a blow just revealed (if still on the board).
  if (decisionProvider.chooseHarvester) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      if (!cardEffects.holdsCard(state, f, 'harvester')) continue;
      const blows = (state.nexus.draws ?? []).filter(d => d.kind === 'territory'
        && state.board.spiceBlowMarkers.some(m => m.territoryId === d.territoryId && m.turn === state.meta.turn));
      if (!blows.length) continue;
      const territoryId = await decisionProvider.chooseHarvester(state, f, blows);
      const marker = territoryId && state.board.spiceBlowMarkers.find(m => m.territoryId === territoryId && m.turn === state.meta.turn);
      if (marker) {
        cardEffects.discardCard(state, f, 'harvester');
        marker.amount *= 2;
        await observe(decisionProvider, { type: 'harvester', factionId: f, territoryId, amount: marker.amount }, state);
      }
    }
  }
  // Snapshot what was placed now, later phases (collection, worms) can
  // remove these markers before anything reads the log.
  const result = {
    placed: state.board.spiceBlowMarkers
      .filter(m => m.turn === state.meta.turn)
      .map(m => ({ territoryId: m.territoryId, amount: m.amount })),
    nexus: Boolean(state.nexus.active),
    rides: []
  };
  if (state.nexus.active) result.diplomacy = await runNexusDiplomacy(state, decisionProvider);
  // Fremen caught by a worm may ride it to any one territory.
  if (state.factions.fremen && decisionProvider.chooseWormRide) {
    for (const from of state.nexus.wormTerritories ?? []) {
      if (!(state.factions.fremen.forces.onBoard[from] > 0)) continue;
      const to = await decisionProvider.chooseWormRide(state, 'fremen', from);
      if (to && movementEngine.canRideWorm(state, from, to).ok) {
        const ride = movementEngine.rideWorm(state, from, to);
        result.rides.push(ride);
        await observe(decisionProvider, { type: 'wormRide', factionId: 'fremen', ...ride }, state);
      }
    }
  }
  return result;
}

function runCharityPhase(state) {
  // Charity is once per turn: clear last turn's claims first. (An earlier
  // version never reset this, so each faction could claim only once per
  // game; Bene Gesserit starved for want of their 2 spice a turn.)
  choamCharityEngine.resetCharityFlags(state);
  // CHOAM's Inflation: Cancel means no charity at all this turn (even for the
  // Bene Gesserit); Double doubles every amount, CHOAM's own collection included.
  const inflation = choam.inflationStatus(state);
  if (inflation === 'cancel') return [{ inflation: 'cancel' }];
  const multiplier = inflation === 'double' ? 2 : 1;
  const results = [];
  // CHOAM collects 2 per faction first (this does not trigger Spice Production).
  const own = state.meta.choamCharityBlocked ? 0 : choam.collectChoamCharity(state);
  if (own) results.push({ factionId: 'choam', choamAdvantage: true, amountReceived: own });
  // No real decision here, claiming charity has no downside, so this runs
  // for real rather than going through the decision provider at all.
  for (const factionId of Object.keys(state.factions)) {
    if (choamCharityEngine.canClaimCharity(state, factionId).ok) {
      results.push(choamCharityEngine.claimCharity(state, factionId, { multiplier, fromChoam: Boolean(state.factions.choam) && !state.meta.choamCharityBlocked }));
    }
  }
  if (multiplier > 1) results.push({ inflation: 'double' });
  return results;
}

async function runBiddingPhase(state, decisionProvider) {
  // Before the auction, anyone holding cards whose effects aren't built yet
  // may discard them (so a full hand of dead cards can bid again).
  if (decisionProvider.chooseDiscards) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      const dead = state.factions[f].treacheryHand.filter(id => cardEffects.UNBUILT_CARDS.includes(id));
      if (!dead.length) continue;
      for (const id of (await decisionProvider.chooseDiscards(state, f, dead)) ?? []) {
        if (cardEffects.canDiscardUnbuilt(state, f, id).ok) cardEffects.discardUnbuilt(state, f, id);
      }
    }
  }
  // Alliance advantage: allies may pledge spice toward each other's cards and
  // shipments for this turn.
  allySupport.clearPledges(state);
  if (decisionProvider.chooseAllyPledge) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      const ally = allySupport.allyOf(state, f);
      if (!ally || state.factions[f].spice < 1) continue;
      const amount = await decisionProvider.chooseAllyPledge(state, f, ally);
      if (amount > 0) {
        const pledged = allySupport.setPledge(state, f, amount);
        await observe(decisionProvider, { type: 'pledge', from: f, to: ally, amount: pledged }, state);
      }
    }
  }
  // Karama powers used at the start of Bidding.
  // Harkonnen: take any number of cards blind from one player, giving back one of theirs for each.
  if (state.factions.harkonnen && cardEffects.holdsKarama(state, 'harkonnen') && decisionProvider.chooseKaramaPower) {
    const targets = Object.keys(state.factions).filter(f => f !== 'harkonnen' && state.factions[f].treacheryHand.length);
    const pick = targets.length ? await decisionProvider.chooseKaramaPower(state, 'harkonnen', { kind: 'takeCards', targets }) : null;
    if (pick?.targetId && targets.includes(pick.targetId)) {
      cardEffects.playKarama(state, 'harkonnen', 'takeCards');
      const H = state.factions.harkonnen, T = state.factions[pick.targetId];
      const n = Math.max(1, Math.min(pick.count ?? T.treacheryHand.length, T.treacheryHand.length, H.treacheryHand.length));
      const taken = [];
      for (let i = 0; i < n; i++) taken.push(T.treacheryHand.splice(Math.floor(random() * T.treacheryHand.length), 1)[0]);
      const give = (await decisionProvider.chooseCardsToGiveBack?.(state, 'harkonnen', { targetId: pick.targetId, count: n })) ?? [];
      const giveBack = give.filter(c => H.treacheryHand.includes(c)).slice(0, n);
      for (const c of H.treacheryHand) { if (giveBack.length >= n) break; if (!giveBack.includes(c)) giveBack.push(c); }
      H.treacheryHand = [...H.treacheryHand.filter(c => !giveBack.includes(c)), ...taken];
      T.treacheryHand.push(...giveBack);
      await observe(decisionProvider, { type: 'karamaPower', factionId: 'harkonnen', kind: 'takeCards', targetId: pick.targetId, count: n }, state);
    }
  }
  // Richese: pay 3 spice to buy a card from the cache.
  if (state.factions.richese?.cache?.length && state.factions.richese.spice >= 3 && cardEffects.holdsKarama(state, 'richese') && decisionProvider.chooseKaramaPower
      && !biddingEngine.isAtHandLimit(state, 'richese')) {
    const pick = await decisionProvider.chooseKaramaPower(state, 'richese', { kind: 'buyCache', cache: state.factions.richese.cache.slice() });
    if (pick && state.factions.richese.cache.includes(pick)) {
      cardEffects.playKarama(state, 'richese', 'buyCache');
      const R = state.factions.richese;
      R.spice -= 3; state.spiceBank.totalInCirculation += 3; logSpice(state, 'richese', -3, 'karama');
      R.cache = R.cache.filter(c => c !== pick);
      R.treacheryHand.push(pick);
      await observe(decisionProvider, { type: 'karamaPower', factionId: 'richese', kind: 'buyCache' }, state);
    }
  }

  // Richese cache cards played between phases: Distrans and the Nullentropy Box (start of Bidding).
  for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
    if (rcards.holds(state, f, 'nullentropyBox') && state.factions[f].spice >= 2 && decisionProvider.chooseNullentropy) {
      const choices = rcards.nullentropyChoices(state);
      const pick = choices.length ? await decisionProvider.chooseNullentropy(state, f, { cards: choices }) : null;
      if (pick && rcards.playNullentropy(state, f, pick, random)) await observe(decisionProvider, { type: 'richeseCard', cardId: 'nullentropyBox', factionId: f }, state);
    }
    if (rcards.holds(state, f, 'distrans') && decisionProvider.chooseDistrans) {
      const targets = Object.keys(state.factions).filter(t => t !== f && state.factions[t].treacheryHand.length < biddingEngine.handLimitFor(t));
      const cards = state.factions[f].treacheryHand.filter(c => c !== 'distrans');
      const pick = targets.length && cards.length ? await decisionProvider.chooseDistrans(state, f, { targets, cards }) : null;
      if (pick && rcards.playDistrans(state, f, pick.targetId, pick.cardId)) await observe(decisionProvider, { type: 'richeseCard', cardId: 'distrans', factionId: f, targetId: pick.targetId, given: pick.cardId }, state);
    }
  }
  // Richese Black Market: offer a card from hand before the round is declared.
  delete state.meta.blackMarketSold;
  if (state.factions.richese?.treacheryHand.length && decisionProvider.chooseBlackMarket) {
    const offer = await decisionProvider.chooseBlackMarket(state, 'richese', { hand: state.factions.richese.treacheryHand.slice() });
    if (offer && !(await karamaStops(state, decisionProvider, 'richese', 'blackMarket'))) {
      const bm = await richese.runBlackMarket(state, decisionProvider, offer, e => observe(decisionProvider, e, state));
      if (bm.sold) state.meta.blackMarketSold = true;
    }
  }
  biddingEngine.startBiddingPhase(state);
  delete state.meta.blackMarketSold;
  // Negotiation window: start of Bidding (the row is dealt, so bid promises can name a card).
  await runNegotiationWindow(state, decisionProvider, { kind: 'bidding', cards: state.bidding.cardsUpForBid.length });
  // A faction that promised not to bid passes in the Richese auctions too.
  const bidGuard = Object.create(decisionProvider);
  const noBid = f => negotiation.bidForbiddenBy(state, f, -1)?.type === 'noBid';
  bidGuard.chooseOnceAroundBid = (st, f, info) => (noBid(f) ? null : decisionProvider.chooseOnceAroundBid?.(st, f, info));
  bidGuard.chooseOnceAroundFinal = (st, f, info) => (noBid(f) ? null : decisionProvider.chooseOnceAroundFinal?.(st, f, info));
  bidGuard.chooseSilentBid = (st, f, info) => (noBid(f) ? 0 : decisionProvider.chooseSilentBid?.(st, f, info));
  // Richese: announce this round's cache auction (card, first or last, method).
  let cacheChoice = null;
  const cacheResults = [];
  if (richese.cacheOf(state).length) {
    const cache = richese.cacheOf(state);
    const c = (decisionProvider.chooseCacheAuction ? await decisionProvider.chooseCacheAuction(state, 'richese', { cache }) : null) ?? {};
    cacheChoice = { cardId: cache.includes(c.cardId) ? c.cardId : cache[0], position: c.position === 'last' ? 'last' : 'first', method: c.method === 'silent' ? 'silent' : 'onceAround' };
    if (await karamaStops(state, decisionProvider, 'richese', 'cacheAuction')) cacheChoice = null; // no cache auction this round
    if (cacheChoice?.position === 'first') cacheResults.push(await richese.runCacheAuction(state, bidGuard, cacheChoice, e => observe(decisionProvider, e, state)));
  }
  // Karama against the Ixian bury: they may not look at the cards and remove one this round.
  if (state.factions.ixians && state.decks.treacheryDeck.length && state.bidding.cardsUpForBid.length
      && !(await karamaStops(state, decisionProvider, 'ixians', 'ixianBury'))) {
    const all = [...state.bidding.cardsUpForBid, state.decks.treacheryDeck.pop()];
    const pick = decisionProvider.chooseIxianBury ? await decisionProvider.chooseIxianBury(state, 'ixians', all) : null;
    const buried = all.includes(pick?.cardId) ? pick.cardId : all[all.length - 1];
    if (pick?.where === 'top') state.decks.treacheryDeck.push(buried); else state.decks.treacheryDeck.unshift(buried);
    state.bidding.cardsUpForBid = shuffleInPlace(all.filter(c => c !== buried));
    state.factions.ixians.specialFactionState = { ...(state.factions.ixians.specialFactionState ?? {}), auctionSeen: [...state.bidding.cardsUpForBid] };
  }
  const results = [];

  while (state.bidding?.active) {
    const cardIndex = state.bidding.currentCardIndex;
    // Ixian Technology (once per round, before the auction and before Atreides looks).
    const ixT = state.factions.ixians;
    if (ixT && !state.bidding.technologyUsed && ixT.treacheryHand.length && decisionProvider.chooseIxianTechnology) {
      const upcoming = state.bidding.cardsUpForBid[cardIndex];
      const give = await decisionProvider.chooseIxianTechnology(state, 'ixians', upcoming);
      if (give && ixT.treacheryHand.includes(give) && !(await karamaStops(state, decisionProvider, 'ixians', 'technology'))) {
        ixT.treacheryHand = [...ixT.treacheryHand.filter(c => c !== give), upcoming];
        state.bidding.cardsUpForBid[cardIndex] = give;
        state.bidding.technologyUsed = true;
        await observe(decisionProvider, { type: 'technology', factionId: 'ixians' }, state);
      }
    }
    const cardId = state.bidding.cardsUpForBid[cardIndex];
    // cardId travels with the event; the UI reveals it only to Atreides.
    await observe(decisionProvider, { type: 'auctionStart', cardId, index: cardIndex, total: state.bidding.cardsUpForBid.length }, state);
    const opener = biddingEngine.determineOpeningBidder(state);
    const order = (state.meta.turnOrder ?? []).filter(id => !biddingEngine.isAtHandLimit(state, id));
    let idx = Math.max(0, order.indexOf(opener));

    // Keep going around the table until only the high bidder (or nobody)
    // is left. Terminates because every bid must strictly exceed the last
    // and spice is finite, and a faction that passes is out for this card.
    let safety = 0;
    while (!biddingEngine.isAuctionResolved(state) && safety++ < 500) {
      const factionId = order[idx % order.length];
      idx++;
      if (state.bidding.passedThisCard.includes(factionId)) continue;
      if (factionId === state.bidding.currentBidder) continue;
      // A binding promise to pass on this card (or not to bid this round).
      if (negotiation.bidForbiddenBy(state, factionId, cardIndex)) {
        biddingEngine.passBid(state, factionId);
        await observe(decisionProvider, { type: 'pass', factionId, promised: true }, state);
        continue;
      }
      // Karama: win this card now, paying nothing (project owner's reading of the card).
      if (cardEffects.holdsKarama(state, factionId) && decisionProvider.chooseKaramaBuy
          && await decisionProvider.chooseKaramaBuy(state, factionId, { cardId, currentBid: state.bidding.currentBid })) {
        cardEffects.playKarama(state, factionId, 'buyCard');
        state.bidding.currentBidder = factionId;
        state.bidding.currentBid = 0;
        await observe(decisionProvider, { type: 'karama', factionId, purpose: 'buyCard' }, state);
        break;
      }
      const bid = await decisionProvider.chooseBid(state, factionId, cardId, state.bidding.currentBid);
      if (bid === 'karama' && cardEffects.holdsKarama(state, factionId)) {
        cardEffects.playKarama(state, factionId, 'buyCard');
        state.bidding.currentBidder = factionId;
        state.bidding.currentBid = 0;
        await observe(decisionProvider, { type: 'karama', factionId, purpose: 'buyCard' }, state);
        break;
      }
      if (bid && biddingEngine.canBid(state, factionId, bid).ok) {
        biddingEngine.placeBid(state, factionId, bid);
        await observe(decisionProvider, { type: 'bid', factionId, amount: bid }, state);
      } else {
        biddingEngine.passBid(state, factionId);
        await observe(decisionProvider, { type: 'pass', factionId }, state);
      }
    }

    const winner = state.bidding.currentBidder;
    const price = state.bidding.currentBid;
    biddingEngine.resolveCurrentCard(state);
    // Ixian alliance: the ally may discard the card just bought and draw the top card instead.
    if (winner && state.factions.ixians && allianceEngine.allyOf(state, winner) === 'ixians' && state.decks.treacheryDeck.length
        && decisionProvider.chooseIxianAllySwap && await decisionProvider.chooseIxianAllySwap(state, winner, cardId)) {
      const hand = state.factions[winner].treacheryHand;
      if (hand.includes(cardId)) {
        state.factions[winner].treacheryHand = hand.filter(c => c !== cardId);
        state.decks.treacheryDiscard.push(cardId);
        state.factions[winner].treacheryHand.push(state.decks.treacheryDeck.pop());
      }
    }
    results.push(winner ? { winner, price } : { unsold: true, cardsReturned: state.bidding.cardsUpForBid.length - cardIndex });
    await observe(decisionProvider, winner ? { type: 'auctionWon', factionId: winner, price, bonus: winner === 'harkonnen' }
      : { type: 'auctionUnsold', returned: state.bidding.cardsUpForBid.length - cardIndex }, state);
  }

  if (cacheChoice?.position === 'last') cacheResults.push(await richese.runCacheAuction(state, bidGuard, cacheChoice, e => observe(decisionProvider, e, state)));
  for (const r of cacheResults) results.push(r.winnerId ? { winner: r.winnerId, price: r.amount, cache: true, cardId: r.cardId } : { cache: true, removed: true, cardId: r.cardId });
  return results;
}

async function runRevivalPhase(state, decisionProvider) {
  const results = [];
  // CHOAM's La La La: one faction may not take free revival this turn.
  if (state.factions.choam) {
    const targets = Object.keys(state.factions).filter(f => f !== 'choam' && (state.factions[f].revivalTanks ?? 0) > 0
      && revivalEngine.freeRevivalAllowance(f, state) > 0);
    await choamEffectWindow(state, decisionProvider, 'laLaLa', targets);
  }
  // Karama against the Tleilaxu revival economy, and against CHOAM's revival terms (this turn).
  if (state.factions.tleilaxu && await karamaStops(state, decisionProvider, 'tleilaxu', 'tleilaxuRevival')) state.meta.tleilaxuRevivalBlocked = true;
  if (state.factions.choam && ((state.factions.choam.revivalTanks ?? 0) > 3) && await karamaStops(state, decisionProvider, 'choam', 'choamRevival')) state.meta.choamRevivalBlocked = true;
  // Tleilaxu Karama power: one faction may not revive at all this turn.
  let noRevival = null;
  if (state.factions.tleilaxu && cardEffects.holdsKarama(state, 'tleilaxu') && decisionProvider.chooseKaramaPower) {
    const targets = Object.keys(state.factions).filter(f => f !== 'tleilaxu' && ((state.factions[f].revivalTanks ?? 0) > 0 || state.factions[f].leaders.killed.length));
    const pick = targets.length ? await decisionProvider.chooseKaramaPower(state, 'tleilaxu', { kind: 'stopRevival', targets }) : null;
    if (pick && targets.includes(pick)) {
      cardEffects.playKarama(state, 'tleilaxu', 'stopRevival');
      noRevival = pick;
      await observe(decisionProvider, { type: 'karamaPower', factionId: 'tleilaxu', kind: 'stopRevival', targetId: pick }, state);
    }
  }
  for (const factionId of Object.keys(state.factions)) {
    if (factionId === noRevival) continue;
    const faction = state.factions[factionId];
    // Emperor Karama power: revive up to 3 forces or 1 leader, free.
    if (factionId === 'emperor' && cardEffects.holdsKarama(state, 'emperor') && decisionProvider.chooseKaramaPower
        && ((faction.revivalTanks ?? 0) > 0 || faction.leaders.killed.length)) {
      const pick = await decisionProvider.chooseKaramaPower(state, 'emperor', { kind: 'freeRevival', tanks: faction.revivalTanks ?? 0, starredTanks: faction.starredRevivalTanks ?? 0, leaders: faction.leaders.killed.slice() });
      if (pick && (pick.leaderId ? faction.leaders.killed.includes(pick.leaderId) : pick.forces > 0)) {
        cardEffects.playKarama(state, 'emperor', 'freeRevival');
        if (pick.leaderId) {
          faction.leaders.killed = faction.leaders.killed.filter(l => l !== pick.leaderId);
          faction.leaders.available.push(pick.leaderId);
        } else {
          const n = Math.min(3, pick.forces, faction.revivalTanks ?? 0);
          const st = Math.min(n, pick.starred ?? 0, faction.starredRevivalTanks ?? 0);
          faction.revivalTanks -= n; faction.forces.reserve += n;
          if (st) { faction.starredRevivalTanks -= st; faction.forces.starredReserve = (faction.forces.starredReserve ?? 0) + st; }
        }
        await observe(decisionProvider, { type: 'karamaPower', factionId: 'emperor', kind: 'freeRevival', ...pick }, state);
      }
    }
    // Only factions with something they could revive take a visible turn.
    const canAct = (faction.revivalTanks ?? 0) > 0 || faction.leaders.killed.length > 0 || faction.treacheryHand.includes('ghola');
    const tanksBefore = faction.revivalTanks ?? 0, deadBefore = faction.leaders.killed.length;
    if (canAct) await observe(decisionProvider, { type: 'turnStart', phase: 'revival', factionId }, state);
    // Tleilaxu may raise this faction's revival limit from 3 to 5 for the turn.
    if (state.factions.tleilaxu && factionId !== 'tleilaxu' && (faction.revivalTanks ?? 0) > 3 && decisionProvider.chooseIncreaseRevivalLimit
        && await decisionProvider.chooseIncreaseRevivalLimit(state, 'tleilaxu', { factionId, tanks: faction.revivalTanks })) {
      state.meta.revivalLimitOverride = { ...(state.meta.revivalLimitOverride ?? {}), [factionId]: 5 };
    }
    const decision = await decisionProvider.chooseRevival(state, factionId);
    if (decision.forces > 0 && revivalEngine.canReviveForces(state, factionId, decision.forces, decision.starred).ok) {
      results.push(revivalEngine.reviveForces(state, factionId, decision.forces, decision.starred));
    }
    // Ghola: free revival of a leader or up to 5 forces, after normal revival.
    if (decision.ghola && cardEffects.canPlayGhola(state, factionId, decision.ghola).ok) {
      cardEffects.playGhola(state, factionId, decision.ghola);
      results.push({ factionId, card: 'ghola', ...decision.ghola });
    }
    if (decision.leaderId) {
      // Caller-supplied fighting value expected on the decision itself,
      // this runner deliberately doesn't reach into leaders.json, same
      // separation of concerns as battleEngine.js's killLeader().
      if (decision.leaderFightingValue !== undefined &&
          revivalEngine.canReviveLeader(state, factionId, decision.leaderId, decision.leaderFightingValue).ok) {
        results.push(revivalEngine.reviveLeader(state, factionId, decision.leaderId, decision.leaderFightingValue));
      }
    }
    // Tleilaxu: another faction may ask for a leader back early, for a price the Tleilaxu set.
    const tlR = state.factions.tleilaxu;
    if (tlR && !state.meta.tleilaxuRevivalBlocked && factionId !== 'tleilaxu' && faction.leaders.killed.length && !revivalEngine.isEligibleForLeaderRevival(state, factionId)
        && !faction.leaderRevivedThisTurn && decisionProvider.chooseEarlyLeaderRevival) {
      const leaderId = await decisionProvider.chooseEarlyLeaderRevival(state, factionId);
      if (leaderId && faction.leaders.killed.includes(leaderId)) {
        const price = await decisionProvider.chooseLeaderRevivalPrice(state, 'tleilaxu', { factionId, leaderId });
        if (price != null && faction.spice >= price && await decisionProvider.chooseAcceptLeaderRevivalPrice(state, factionId, { leaderId, price })) {
          faction.spice -= price; tlR.spice += price; logSpice(state, factionId, -price, 'reviveLeader'); logSpice(state, 'tleilaxu', price, 'revivalIncome');
          faction.leaders.killed = faction.leaders.killed.filter(id => id !== leaderId);
          faction.leaders.available.push(leaderId);
          faction.leaderRevivedThisTurn = true;
          results.push({ factionId, leaderId, earlyRevival: true, price });
          await observe(decisionProvider, { type: 'earlyLeaderRevival', factionId, leaderId, price }, state);
        }
      }
    }
    // Ghola buy-back: a faction may offer to buy its leader back from the Tleilaxu, who may refuse.
    const gholaMap = state.factions.tleilaxu?.specialFactionState?.gholas ?? {};
    for (const [leaderId, owner] of Object.entries(gholaMap)) {
      if (owner !== factionId || !state.factions.tleilaxu.leaders.available.includes(leaderId) || !decisionProvider.chooseGholaBuyBack) continue;
      const price = await decisionProvider.chooseGholaBuyBack(state, factionId, { leaderId });
      if (!Number.isInteger(price) || price < 0 || price > faction.spice) continue;
      if (!(await decisionProvider.chooseAcceptGholaBuyBack(state, 'tleilaxu', { leaderId, owner: factionId, price }))) continue;
      faction.spice -= price; state.factions.tleilaxu.spice += price; logSpice(state, factionId, -price, 'reviveLeader'); logSpice(state, 'tleilaxu', price, 'revivalIncome');
      state.factions.tleilaxu.leaders.available = state.factions.tleilaxu.leaders.available.filter(id => id !== leaderId);
      delete gholaMap[leaderId];
      faction.leaders.available.push(leaderId);
      results.push({ factionId, leaderId, gholaBuyBack: true, price });
      await observe(decisionProvider, { type: 'gholaBuyBack', factionId, leaderId, price }, state);
    }
    // Tleilaxu Gholas: with fewer than five active leaders, revive another faction's dead leader at half value.
    if (factionId === 'tleilaxu' && decisionProvider.chooseGholaRevival && faction.leaders.available.length < 5) {
      const options = Object.entries(state.factions).filter(([f]) => f !== 'tleilaxu')
        .flatMap(([f, x]) => x.leaders.killed.filter(id => id !== 'auditor').map(id => ({ leaderId: id, owner: f, cost: Math.ceil((leaderValueOf(state, id)) / 2) })))
        .filter(o => o.cost <= faction.spice);
      const pick0 = options.length ? await decisionProvider.chooseGholaRevival(state, 'tleilaxu', options) : null;
      const pick = pick0 && await karamaStops(state, decisionProvider, 'tleilaxu', 'ghola', { owner: options.find(x => x.leaderId === pick0)?.owner }) ? null : pick0;
      const o = options.find(x => x.leaderId === pick);
      if (o) {
        faction.spice -= o.cost; state.spiceBank.totalInCirculation += o.cost; logSpice(state, 'tleilaxu', -o.cost, 'reviveLeader');
        state.factions[o.owner].leaders.killed = state.factions[o.owner].leaders.killed.filter(id => id !== o.leaderId);
        faction.leaders.available.push(o.leaderId);
        faction.specialFactionState = { ...(faction.specialFactionState ?? {}), gholas: { ...(faction.specialFactionState?.gholas ?? {}), [o.leaderId]: o.owner } };
        results.push({ factionId, leaderId: o.leaderId, ghola: true, cost: o.cost });
        await observe(decisionProvider, { type: 'ghola', leaderId: o.leaderId, owner: o.owner, cost: o.cost }, state);
      }
    }
    if (canAct) {
      const forces = tanksBefore - (faction.revivalTanks ?? 0), leaders = deadBefore - faction.leaders.killed.length;
      await observe(decisionProvider, { type: 'turnEnd', phase: 'revival', factionId, acted: forces > 0 || leaders > 0, forces, leaders }, state);
    }
  }
  delete state.meta.revivalLimitOverride;
  // Alliance advantage: the Emperor may pay for up to 3 extra forces for their ally.
  const emperorAlly = allySupport.allyOf(state, 'emperor');
  if (emperorAlly && decisionProvider.chooseEmperorAllyRevival) {
    const n = await decisionProvider.chooseEmperorAllyRevival(state, 'emperor', emperorAlly);
    if (n > 0 && revivalEngine.canEmperorReviveForAlly(state, emperorAlly, n).ok) {
      results.push({ ...revivalEngine.emperorRevivesForAlly(state, emperorAlly, n), allyRevival: true });
    }
  }
  revivalEngine.resetRevivalTurnFlags(state);
  return results;
}

async function runShipmentMovementPhase(state, decisionProvider) {
  const results = [];
  // Atreides Prescience: during Shipment and Movement, Atreides may look at
  // the top card of the Spice Deck (the next card drawn). Private knowledge,
  // kept until that card is drawn.
  foreseeSpice(state); // unchanged since the Spice Blow: nothing is drawn in between
  const turnOrder = state.meta.turnOrder ?? Object.keys(state.factions);
  // Negotiation window: start of Shipment and Movement.
  await runNegotiationWindow(state, decisionProvider, { kind: 'shipment' });

  // Spacing Guild (advanced): may take its turn at any point in the order.
  let order = turnOrder;
  if (turnOrder.includes('guild') && decisionProvider.chooseGuildTiming) {
    const others = turnOrder.filter(f => f !== 'guild');
    const pos = await decisionProvider.chooseGuildTiming(state, others);
    const at = Number.isInteger(pos) ? Math.max(0, Math.min(others.length, pos)) : others.length;
    order = [...others.slice(0, at), 'guild', ...others.slice(at)];
  }

  // Bene Gesserit: before any shipment, advisors may become fighters to battle where they stand.
  const advisorSites = (state.factions.gesserit?.forces.advisorTerritories ?? []).filter(t => advisors.othersIn(state, t).length);
  if (advisorSites.length && decisionProvider.chooseAdvisorsToFight) {
    const pick = (await decisionProvider.chooseAdvisorsToFight(state, 'gesserit', { territories: advisorSites })) ?? [];
    for (const t of pick.filter(x => advisorSites.includes(x))) {
      advisors.setAdvisors(state, t, false);
      await observe(decisionProvider, { type: 'advisorFlip', territoryId: t, toAdvisors: false, cause: 'battle' }, state);
    }
  }
  // Juice of Sapho: its holder may go first or last this phase.
  for (const f of order.slice()) {
    if (!rcards.holds(state, f, 'juiceOfSapho') || !decisionProvider.chooseJuiceOfSapho) continue;
    const pick = await decisionProvider.chooseJuiceOfSapho(state, f, { use: 'order' });
    if (pick === 'first' || pick === 'last') {
      rcards.useCard(state, f, 'juiceOfSapho');
      order = pick === 'first' ? [f, ...order.filter(x => x !== f)] : [...order.filter(x => x !== f), f];
      await observe(decisionProvider, { type: 'richeseCard', cardId: 'juiceOfSapho', factionId: f, use: pick }, state);
    }
  }
  // CHOAM's Baliset: a faction may not move into a territory CHOAM occupies this turn.
  if (state.factions.choam) {
    const held = Object.keys(state.factions.choam.forces.onBoard);
    const others = order.filter(f => f !== 'choam' && f !== allianceEngine.allyOf(state, 'choam'));
    await choamEffectWindow(state, decisionProvider, 'baliset', others.flatMap(f => held.map(t => ({ factionId: f, territoryId: t }))));
  }
  delete state.meta.ixianMoveLimited; // a limit only ever lasts one turn
  for (const factionId of order) {
    await observe(decisionProvider, { type: 'turnStart', phase: 'shipment', factionId }, state);
    // CHOAM's Kulon: on its own turn, its forces move one extra territory.
    if (factionId === 'choam' && Object.keys(state.factions.choam.forces.onBoard).length) await choamEffectWindow(state, decisionProvider, 'kulon', [true]);
    // Karama against Cyborg and Suboid movement: the Ixians move only 1 territory this turn.
    if (factionId === 'ixians' && Object.keys(state.factions.ixians.forces.onBoard).some(t => t !== 'hms')
        && await karamaStops(state, decisionProvider, 'ixians', 'ixianMovement')) state.meta.ixianMoveLimited = true;
    // Ixian Karama power: move the HMS up to 2 territories, on top of its usual move.
    if (factionId === 'ixians' && state.board.hms?.placed && cardEffects.holdsKarama(state, 'ixians') && decisionProvider.chooseKaramaPower) {
      const reachable = hms.hmsReachable(state, 2);
      const pick = Object.keys(reachable).length ? await decisionProvider.chooseKaramaPower(state, 'ixians', { kind: 'moveHms', options: Object.keys(reachable) }) : null;
      if (pick && reachable[pick]) {
        cardEffects.playKarama(state, 'ixians', 'moveHms');
        const r = hms.moveHms(state, reachable[pick]);
        await observe(decisionProvider, { type: 'hmsMove', ...r, path: reachable[pick] }, state);
        await observe(decisionProvider, { type: 'karamaPower', factionId: 'ixians', kind: 'moveHms', territoryId: pick }, state);
      }
    }
    const resultsBefore = results.length;
    const decision = await decisionProvider.chooseShipmentAndMovement(state, factionId);
    delete state.meta.karamaHalfPrice;
    // Richese alliance: the ally ships with one of Richese's No-Field tokens, revealed at once.
    const allyNf = decision.shipment?.noField;
    if (factionId !== 'richese' && Number.isInteger(allyNf) && allianceEngine.allyOf(state, factionId) === 'richese'
        && noField.usableNoFields(state).includes(allyNf) && state.factions[factionId].forces.reserve >= 1
        && movementEngine.canShip(state, factionId, decision.shipment.territoryId, 1).ok && decisionProvider.chooseAllyNoField
        && await decisionProvider.chooseAllyNoField(state, 'richese', { allyId: factionId, value: allyNf, territoryId: decision.shipment.territoryId })) {
      const { territoryId } = decision.shipment;
      if (state.factions.richese.noField.onPlanet) {
        const r = noField.revealNoField(state);
        await observe(decisionProvider, { type: 'noFieldReveal', cause: 'newToken', ...r }, state);
      }
      // The revealed token may have put Richese forces right where the ally is landing:
      // allies may not share a territory, so the landing is called off.
      if (movementEngine.canShip(state, factionId, territoryId, 1).ok) {
      movementEngine.executeShipment(state, factionId, territoryId, 1, 0);   // pays for one force (Guild or Bank)
      const fx = state.factions[factionId].forces;
      const more = Math.max(0, Math.min(allyNf - 1, fx.reserve));
      if (more) { fx.reserve -= more; fx.onBoard[territoryId] = (fx.onBoard[territoryId] ?? 0) + more; }
      richese.useNoFieldForAlly(state, allyNf);
      results.push({ factionId, type: 'shipment', territoryId, amount: more + 1, viaNoField: allyNf });
      await observe(decisionProvider, { type: 'shipment', factionId, territoryId, amount: more + 1, viaNoField: allyNf }, state);
      }
      decision.shipment = null;
    }
    // Richese No-Field: pay for one force and place a face-down token instead.
    const nfValue = decision.shipment?.noField;
    if (factionId === 'richese' && decision.shipment && Number.isInteger(nfValue) && noField.usableNoFields(state).includes(nfValue)
        && state.factions.richese.forces.reserve >= 1 && movementEngine.canShip(state, 'richese', decision.shipment.territoryId, 1).ok) {
      const { territoryId } = decision.shipment;
      if (await karamaStops(state, decisionProvider, 'richese', 'noFieldShip', { territoryId })) { /* stopped: no token placed */ } else {
      if (state.factions.richese.noField.onPlanet) {  // only one on the planet: the old one is revealed first
        const r = noField.revealNoField(state);
        await observe(decisionProvider, { type: 'noFieldReveal', cause: 'newToken', ...r }, state);
      }
      if (movementEngine.canShip(state, 'richese', territoryId, 1).ok) {
        movementEngine.executeShipment(state, 'richese', territoryId, 1, 0);
        noField.placeNoField(state, territoryId, nfValue);
        results.push({ factionId, type: 'shipment', territoryId, amount: 1, noField: true });
        await observe(decisionProvider, { type: 'shipment', factionId, territoryId, amount: 1, noField: true }, state);
        await spiritualAdvisor(state, decisionProvider, factionId, territoryId, results);
      }
      }
    } else if (decision.shipment) {
      // starred: how many of the shipped forces are Sardaukar / Fedaykin (default: as many as possible).
      const { territoryId, amount, starred } = decision.shipment;
      // Karama: ship at half price (paid to the Guild as usual).
      const karamaHalf = Boolean(decision.shipment.karama || decision.karamaShip) && cardEffects.holdsKarama(state, factionId);
      if (karamaHalf) state.meta.karamaHalfPrice = factionId;
      // Guild Karama power: stop this off-planet shipment (not the Fremen's, which is not off-planet).
      let stopped = false;
      if (factionId !== 'guild' && factionId !== 'fremen' && state.factions.guild && cardEffects.holdsKarama(state, 'guild') && decisionProvider.chooseKaramaPower
          && movementEngine.canShip(state, factionId, territoryId, amount).ok
          && await decisionProvider.chooseKaramaPower(state, 'guild', { kind: 'stopShipment', factionId, territoryId, amount })) {
        cardEffects.playKarama(state, 'guild', 'stopShipment');
        stopped = true;
        await observe(decisionProvider, { type: 'karamaPower', factionId: 'guild', kind: 'stopShipment', targetId: factionId, territoryId }, state);
      }
      if (!stopped && movementEngine.canShip(state, factionId, territoryId, amount).ok) {
        if (karamaHalf) { cardEffects.playKarama(state, factionId, 'halfPriceShipment'); await observe(decisionProvider, { type: 'karama', factionId, purpose: 'halfPriceShipment' }, state); }
        movementEngine.executeShipment(state, factionId, territoryId, amount, starred);
        results.push({ factionId, type: 'shipment', territoryId, amount });
        await observe(decisionProvider, { type: 'shipment', factionId, territoryId, amount }, state);
        // Bene Gesserit Spiritual Advisors: whenever another faction ships in
        // from off-planet, Bene Gesserit may place 1 force in the Polar Sink free.
        // (Not for the Fremen: their forces come from the deep desert, not off-planet.)
        if (factionId !== 'gesserit' && factionId !== 'fremen') await spiritualAdvisor(state, decisionProvider, factionId, territoryId, results);
        await intrusion(state, decisionProvider, factionId, territoryId);
      }
      delete state.meta.karamaHalfPrice;
    } else if (factionId === 'guild' && decision.crossShip) {
      // Guild (advanced): ship across the planet instead of from reserves.
      const { from, to, amount } = decision.crossShip;
      if (movementEngine.canCrossShip(state, 'guild', from, to, amount).ok) {
        movementEngine.executeCrossShip(state, 'guild', from, to, amount);
        results.push({ factionId, type: 'crossShip', from, to, amount });
        await observe(decisionProvider, { type: 'move', factionId, from, to, amount, crossShip: true }, state);
      }
    } else if (factionId === 'guild' && decision.retreat) {
      // Guild (advanced): ship forces back to reserves, 1 spice per 2 forces.
      const { from, amount } = decision.retreat;
      if (movementEngine.canRetreatToReserves(state, 'guild', from, amount).ok) {
        movementEngine.executeRetreatToReserves(state, 'guild', from, amount);
        results.push({ factionId, type: 'retreat', from, amount });
      }
    }
    // Richese Ornithopter card: this move may go up to 3 territories.
    if (decision.ornithopter === 'far' && decision.movement && rcards.holds(state, factionId, 'ornithopter')) {
      state.meta.ornithopterFar = factionId;
      if (movementEngine.canMove(state, factionId, decision.movement.from, decision.movement.to, decision.movement.amount, decision.movement.starred).ok) {
        rcards.useCard(state, factionId, 'ornithopter');
        await observe(decisionProvider, { type: 'richeseCard', cardId: 'ornithopter', factionId, use: 'far' }, state);
      } else delete state.meta.ornithopterFar;
    }
    if (decision.movement) {
      const { from, to, amount, starred } = decision.movement;
      if (movementEngine.canMove(state, factionId, from, to, amount, starred).ok) {
        // Ornithopter access is decided at the start of the move: leaving
        // Arrakeen or Carthag in this very move still flies.
        const ornithopter = movementEngine.hasOrnithopterAccess(state, factionId);
        if (factionId === 'gesserit') state.meta.bgMoveAsAdvisors = decision.movement.asAdvisors;
        movementEngine.executeMove(state, factionId, from, to, amount, starred);
        delete state.meta.bgMoveAsAdvisors;
        results.push({ factionId, type: 'movement', from, to, amount, ornithopter });
        await observe(decisionProvider, { type: 'move', factionId, from, to, amount, ornithopter }, state);
        if (factionId !== 'gesserit') await intrusion(state, decisionProvider, factionId, to);
      }
    }
    delete state.meta.ornithopterFar;
    // Ornithopter card, second use: move a second group at normal range.
    if (decision.ornithopter && typeof decision.ornithopter === 'object' && rcards.holds(state, factionId, 'ornithopter') && state.factions[factionId].hasMovedThisTurn) {
      const m = decision.ornithopter;
      state.factions[factionId].hasMovedThisTurn = false;
      if (movementEngine.canMove(state, factionId, m.from, m.to, m.amount).ok) {
        movementEngine.executeMove(state, factionId, m.from, m.to, m.amount);
        rcards.useCard(state, factionId, 'ornithopter');
        results.push({ factionId, type: 'movement', from: m.from, to: m.to, amount: m.amount, card: 'ornithopter' });
        await observe(decisionProvider, { type: 'move', factionId, from: m.from, to: m.to, amount: m.amount, card: 'ornithopter' }, state);
      }
      state.factions[factionId].hasMovedThisTurn = true;
    }
    // Hajr: one extra move, played after the normal one.
    if (decision.hajrMove && cardEffects.canPlayHajr(state, factionId, decision.hajrMove).ok) {
      const { from, to, amount } = decision.hajrMove;
      const ornithopter = movementEngine.hasOrnithopterAccess(state, factionId);
      cardEffects.playHajr(state, factionId, decision.hajrMove);
      results.push({ factionId, type: 'movement', from, to, amount, card: 'hajr', ornithopter });
      await observe(decisionProvider, { type: 'move', factionId, from, to, amount, card: 'hajr', ornithopter }, state);
    }
    const acted = results.slice(resultsBefore).some(r => r.factionId === factionId);
    await observe(decisionProvider, { type: 'turnEnd', phase: 'shipment', factionId, acted }, state);
  }

  // Richese may reveal a No-Field token at any time before the Battle phase: offered once, now.
  const nfUp = state.factions.richese?.noField?.onPlanet;
  if (nfUp && decisionProvider.chooseRevealNoField && await decisionProvider.chooseRevealNoField(state, 'richese', { ...nfUp })) {
    const r = noField.revealNoField(state);
    await observe(decisionProvider, { type: 'noFieldReveal', cause: 'choice', ...r }, state);
  }

  // Enforce the alliance overlap penalty (see allianceEngine.js) now that
  // everyone's had their shipment/movement turn.
  for (const violation of allianceEngine.findAllyOverlapViolations(state)) {
    const penalty = allianceEngine.enforceAllyOverlapPenalty(state, turnOrder, violation);
    if (penalty) results.push({ type: 'allyOverlapPenalty', ...penalty });
  }

  movementEngine.resetTurnMovementFlags(state);
  return results;
}

// The single element Atreides asked about. The question and answer are
// spoken aloud at the table, so this is public once revealed.
const PRESCIENCE_ELEMENTS = ['leader', 'weapon', 'defense', 'number'];
function revealPlanElement(plan, element) {
  if (!PRESCIENCE_ELEMENTS.includes(element)) element = 'weapon';
  const value = {
    leader: plan.leaderId ?? (plan.cheapHeroCardId ? 'cheapHero' : null),
    weapon: plan.weaponCardId ?? null,
    defense: plan.defenseCardId ?? null,
    number: plan.forcesCommitted
  }[element];
  return { element, value };
}

// --- Nexus diplomacy -----------------------------------------------------------
// In turn order: allied factions may break away; then each unallied faction
// may propose to one other unallied faction, who accepts or rejects.
async function runNexusDiplomacy(state, decisionProvider) {
  const events = [];
  const order = state.meta.turnOrder ?? Object.keys(state.factions);
  // Negotiation window: the Nexus, before alliances are made or broken.
  await runNegotiationWindow(state, decisionProvider, { kind: 'nexus' });
  const owes = f => negotiation.allianceOwed(state, f);
  for (const f of order) {
    if (!allianceEngine.isFactionAllied(state, f) || !decisionProvider.chooseBreakAlliance) continue;
    const ally = allianceEngine.allyOf(state, f);
    // A binding promise to ally with someone else means leaving this alliance.
    const promised = owes(f) && owes(f) !== ally && !allianceEngine.isFactionAllied(state, owes(f));
    if (promised || await decisionProvider.chooseBreakAlliance(state, f, ally)) {
      allianceEngine.breakAlliance(state, f);
      events.push({ type: 'allianceBroken', by: f, of: ally });
      await observe(decisionProvider, events[events.length - 1], state);
    }
  }
  for (const f of order) {
    if (allianceEngine.isFactionAllied(state, f) || !decisionProvider.chooseAllianceProposal) continue;
    // A binding promise to propose to a particular faction.
    const owed = owes(f) && allianceEngine.canFormAlliance(state, f, owes(f)).ok ? owes(f) : null;
    const target = owed ?? await decisionProvider.chooseAllianceProposal(state, f);
    if (!target || !allianceEngine.canFormAlliance(state, f, target).ok) continue;
    // ...and to accept a proposal from that faction.
    const accepted = owes(target) === f || await decisionProvider.chooseAllianceResponse(state, target, f);
    const event = { type: accepted ? 'allianceFormed' : 'allianceRejected', proposer: f, target };
    if (accepted) allianceEngine.formAlliance(state, f, target);
    events.push(event);
    await observe(decisionProvider, event, state);
  }
  // Alliance promises are settled by this Nexus: honoured whether or not the other side agreed.
  for (const f of order) if (owes(f)) negotiation.closeAlliancePromises(state, f, 'kept');
  return events;
}

// --- Negotiation windows ----------------------------------------------------------
//
// Every faction in turn order may make offers (each faction receives at most
// one new offer per window and two per turn). The receiver accepts, refuses or
// counters once; a counter can only be accepted or refused. Deals are binding
// (see js/negotiation.js). Terms are public; secrets go only to the buyer
// (events carrying them have privateTo set).
async function runNegotiationWindow(state, decisionProvider, ctx) {
  if (!decisionProvider.chooseNegotiationOffers || state.victory?.achieved) return [];
  negotiation.initNegotiation(state);
  if (choam.inflationStatus(state) === 'double') return []; // CHOAM Inflation on Double: no deals at all
  negotiation.openWindow(state, ctx);
  const deals = [];
  const pub = o => ({ offerId: o.id, from: o.from, to: o.to, give: structuredClone(o.give), ask: structuredClone(o.ask), counterOf: o.counterOf, window: ctx.kind, text: negotiation.describeOffer(o) });
  try {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      const proposals = (await decisionProvider.chooseNegotiationOffers(state, f, { ...ctx })) ?? [];
      for (const p of proposals.slice(0, 3)) {
        const made = negotiation.makeOffer(state, { from: f, to: p?.to, give: p?.give, ask: p?.ask });
        if (!made.ok) continue;
        let offer = made.offer;
        await observe(decisionProvider, { type: 'offer', ...pub(offer) }, state);
        let resp = (await decisionProvider.chooseOfferResponse?.(state, offer.to, offer)) ?? { action: 'refuse' };
        if (resp.action === 'counter') {
          const c = resp.counter && negotiation.canCounter(state, offer.id)
            ? negotiation.makeOffer(state, { from: offer.to, to: offer.from, give: resp.counter.give, ask: resp.counter.ask, counterOf: offer.id }) : { ok: false };
          if (c.ok) {
            offer = c.offer;
            await observe(decisionProvider, { type: 'offer', ...pub(offer) }, state);
            resp = (await decisionProvider.chooseOfferResponse?.(state, offer.to, offer)) ?? { action: 'refuse' };
            if (resp.action === 'counter') resp = { action: 'refuse' };
          } else resp = { action: 'refuse' };
        }
        if (resp.action === 'accept') {
          const r = negotiation.acceptOffer(state, offer.id);
          if (r.ok) {
            deals.push(r.deal);
            await observe(decisionProvider, { type: 'deal', ...pub(offer), promises: r.deal.promises.map(x => ({ id: x.id, by: x.by, text: negotiation.describePromise(x) })) }, state);
            for (const [who, list] of Object.entries(r.deal.revealed))
              for (const k of list) await observe(decisionProvider, { type: 'secretLearned', privateTo: who, knowledge: structuredClone(k) }, state);
          } else await observe(decisionProvider, { type: 'dealFailed', offerId: offer.id, from: offer.from, to: offer.to, reason: r.reason }, state);
        } else {
          negotiation.refuseOffer(state, offer.id);
          await observe(decisionProvider, { type: 'offerRefused', offerId: offer.id, from: offer.from, to: offer.to }, state);
        }
      }
    }
  } finally {
    negotiation.closeWindow(state);
  }
  return deals;
}

// Public knowledge of who holds which treachery card (revealed in battle and
// kept). Referee bookkeeping: entries drop once a card leaves that hand,
// which always happens publicly (discarded, played and lost, used up).
function recordKnownCards(state, holder, cardIds) {
  const known = state.meta.knownCards = state.meta.knownCards ?? {};
  for (const id of cardIds) if (id && holder && state.factions[holder].treacheryHand.includes(id)) known[id] = holder;
  for (const [id, f] of Object.entries(known)) {
    if (!state.factions[f]?.treacheryHand.includes(id)) delete known[id];
  }
}

// Atreides Prescience: the top card of the Spice Deck (the next card drawn).
// Officially seen during Shipment and Movement; here from the end of the
// Spice Blow (house rule, data/rulesConfig.json: atreidesForesightTiming).
// The card cannot change in between, since nothing is drawn until the next
// Spice Blow, so only the timing of the knowledge differs.
function foreseeSpice(state) {
  if (!state.factions.atreides) return;
  const top = state.decks.spiceDeck[state.decks.spiceDeck.length - 1];
  state.factions.atreides.specialFactionState.foreseenSpice = top
    ? { type: top.type, territoryId: top.type === 'territory' ? top.id : null, amount: top.maxValue ?? null }
    : { reshuffle: true };
}

// A leader's printed value (Gholas keep their disc value).
let LEADER_VALUES = null;
function leaderValueOf(state, leaderId) {
  if (!LEADER_VALUES) LEADER_VALUES = {};
  return state.meta.leaderValues?.[leaderId] ?? LEADER_VALUES[leaderId] ?? 0;
}

// --- Tleilaxu Face Dancers ------------------------------------------------------------
function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
// All three revealed: they go back into the traitor deck and three new ones are drawn.
function recycleFaceDancers(state) {
  const tl = state.factions.tleilaxu;
  state.decks.traitorDeck.push(...tl.faceDancers.map(({ revealed, ...card }) => card));
  shuffleInPlace(state.decks.traitorDeck);
  tl.faceDancers = state.decks.traitorDeck.splice(0, 3).map(c => ({ ...c, revealed: false }));
}
// Mentat Pause (advanced): the Tleilaxu may swap one unrevealed Face Dancer.
async function faceDancerSwap(state, decisionProvider) {
  const tl = state.factions.tleilaxu;
  if (!tl || !decisionProvider.chooseFaceDancerToReplace) return;
  const unrevealed = (tl.faceDancers ?? []).filter(fd => !fd.revealed);
  if (!unrevealed.length || !state.decks.traitorDeck.length) return;
  const leaderId = await decisionProvider.chooseFaceDancerToReplace(state, 'tleilaxu', unrevealed.map(fd => fd.leaderId));
  const idx = tl.faceDancers.findIndex(fd => !fd.revealed && fd.leaderId === leaderId);
  if (idx < 0) return;
  if (await karamaStops(state, decisionProvider, 'tleilaxu', 'faceDancerSwap')) return;
  const { revealed, ...old } = tl.faceDancers[idx];
  state.decks.traitorDeck.push(old);
  shuffleInPlace(state.decks.traitorDeck);
  tl.faceDancers[idx] = { ...state.decks.traitorDeck.shift(), revealed: false };
}

// Lets the UI present each event as it happens (cards, sweeps, marches).
// Awaited so play only continues once the presentation has finished.
// --- Karama against a faction advantage (outside battle) --------------------
// Offered, in turn order, to every other faction holding a Karama (never the
// owner's ally). The first to play it stops the advantage this once.
async function karamaStops(state, decisionProvider, ownerId, advantage, context = {}) {
  if (!decisionProvider.chooseKaramaCancel) return false;
  for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
    if (f === ownerId || !state.factions[f] || allianceEngine.allyOf(state, f) === ownerId || !cardEffects.holdsKarama(state, f)) continue;
    if (await decisionProvider.chooseKaramaCancel(state, f, advantage, { ...context, ownerId })) {
      cardEffects.playKarama(state, f, advantage);
      await observe(decisionProvider, { type: 'karama', factionId: f, purpose: advantage, targetId: ownerId }, state);
      return true;
    }
  }
  return false;
}

// --- Bene Gesserit advisors (js/advisors.js) --------------------------------
// Spiritual advisor: 1 free force with another faction's off-planet shipment,
// to the Polar Sink or, as an advisor, to that same territory.
async function spiritualAdvisor(state, decisionProvider, shipperId, territoryId, results) {
  if (!(state.factions.gesserit?.forces.reserve > 0) || !decisionProvider.chooseAdvisor) return;
  const pick = await decisionProvider.chooseAdvisor(state, 'gesserit', shipperId, { territoryId });
  const to = pick === true || pick === 'polarSink' ? 'polarSink' : pick === territoryId && territoryId !== 'polarSink' ? territoryId : null;
  if (!to) return;
  if (to === 'polarSink') {
    state.factions.gesserit.forces.reserve -= 1;
    state.factions.gesserit.forces.onBoard.polarSink = (state.factions.gesserit.forces.onBoard.polarSink ?? 0) + 1;
  } else advisors.sendAdvisor(state, to);
  techTokens.recordTrigger(state, 'heighliner', 'gesserit'); // an advisor ships from off-planet too
  results.push({ factionId: 'gesserit', type: 'advisor', territoryId: to, amount: 1 });
  await observe(decisionProvider, { type: 'shipment', factionId: 'gesserit', territoryId: to, amount: 1, advisor: true, asAdvisor: to !== 'polarSink' && advisors.isAdvisorTerritory(state, to) }, state);
}
// Intrusion: a non-allied faction enters where Bene Gesserit have fighters; they may become advisors.
async function intrusion(state, decisionProvider, intruderId, territoryId) {
  if (!state.factions.gesserit || intruderId === 'gesserit' || allianceEngine.allyOf(state, 'gesserit') === intruderId) return;
  if (territoryId === 'polarSink' || advisors.fighters(state, 'gesserit', territoryId) === 0 || !decisionProvider.chooseIntrusion) return;
  if (await decisionProvider.chooseIntrusion(state, 'gesserit', { territoryId, intruderId })) {
    advisors.setAdvisors(state, territoryId, true);
    await observe(decisionProvider, { type: 'advisorFlip', territoryId, toAdvisors: true, cause: 'intrusion' }, state);
  }
}

// --- CHOAM windows ---------------------------------------------------------
// Offer CHOAM a worthless card's effect at its moment. options: the legal
// choices (targets); the answer must be one of them (or true for Kulon).
async function choamEffectWindow(state, decisionProvider, cardId, options, context = {}) {
  if (!state.factions.choam?.treacheryHand.includes(cardId) || !decisionProvider.chooseChoamEffect || !options.length) return null;
  if (state.choamEffects?.treacheryBlockedPhase === state.meta.phase) return null; // stopped by Karama this phase
  const pick = await decisionProvider.chooseChoamEffect(state, 'choam', { cardId, options, context });
  if (pick == null || pick === false) return null;
  const same = o => JSON.stringify(o) === JSON.stringify(pick);
  const chosen = options.find(same);
  if (chosen === undefined) return null;
  const args = typeof chosen === 'string' ? (cardId === 'jubbaCloak' ? { territoryId: chosen } : { factionId: chosen }) : (chosen === true ? {} : chosen);
  const played = choam.playWorthlessEffect(state, cardId, args);
  if (played) await observe(decisionProvider, { type: 'choamEffect', ...played }, state);
  return played;
}

// End of a phase: CHOAM may cash duplicates (3 each) and worthless cards (2 each);
// then, once a turn, trade a card with its ally. CHOAM is asked only when its
// hand has changed since it was last asked.
function initChoamBlock(state) { choam.initChoamEffects(state).treacheryBlockedPhase = state.meta.phase; }

async function choamEndOfPhase(state, decisionProvider, cardLookup) {
  const ch = state.factions.choam;
  if (!ch) return;
  const sfs = ch.specialFactionState ??= {};
  const dup = choam.duplicateSurplus(state, cardLookup), worthless = choam.worthlessInHand(state, cardLookup);
  const sig = ch.treacheryHand.slice().sort().join(',');
  // Karama against CHOAM's treachery advantage: no discards for spice and no worthless effects this phase.
  if ((dup.length || worthless.length) && sig !== sfs.lastDiscardOffer && state.choamEffects?.treacheryBlockedPhase !== state.meta.phase
      && await karamaStops(state, decisionProvider, 'choam', 'choamTreachery')) {
    initChoamBlock(state);
  }
  if ((dup.length || worthless.length) && sig !== sfs.lastDiscardOffer && decisionProvider.chooseChoamDiscards && state.choamEffects?.treacheryBlockedPhase !== state.meta.phase) {
    sfs.lastDiscardOffer = sig;
    const picks = (await decisionProvider.chooseChoamDiscards(state, 'choam', { duplicates: dup, worthless })) ?? [];
    const done = [];
    for (const id of picks) { const got = choam.discardForSpice(state, id, cardLookup); if (got) done.push({ cardId: id, spice: got }); }
    if (done.length) {
      sfs.lastDiscardOffer = ch.treacheryHand.slice().sort().join(',');
      await observe(decisionProvider, { type: 'choamDiscards', discards: done, revealed: done.filter(d => d.spice === 3).map(d => d.cardId) }, state);
    }
  }
  // CHOAM Karama power: discard any treachery cards for 3 spice each.
  if (cardEffects.holdsKarama(state, 'choam') && ch.treacheryHand.length > 1 && decisionProvider.chooseKaramaPower && sfs.karamaOfferTurn !== state.meta.turn) {
    sfs.karamaOfferTurn = state.meta.turn;
    const pick = await decisionProvider.chooseKaramaPower(state, 'choam', { kind: 'sellCards', hand: ch.treacheryHand.slice() });
    if (Array.isArray(pick) && pick.length) {
      cardEffects.playKarama(state, 'choam', 'sellCards');
      const sold = pick.filter(c => ch.treacheryHand.includes(c));
      for (const c of sold) { ch.treacheryHand = ch.treacheryHand.filter(x => x !== c); state.decks.treacheryDiscard.push(c); }
      ch.spice += 3 * sold.length; state.spiceBank.totalInCirculation -= 3 * sold.length; logSpice(state, 'choam', 3 * sold.length, 'karama');
      await observe(decisionProvider, { type: 'karamaPower', factionId: 'choam', kind: 'sellCards', count: sold.length }, state);
    }
  }
  const ally = allianceEngine.allyOf(state, 'choam');
  if (ally && sfs.allyTradeTurn !== state.meta.turn && ch.treacheryHand.length && state.factions[ally].treacheryHand.length
      && decisionProvider.chooseChoamAllyTrade) {
    const give = await decisionProvider.chooseChoamAllyTrade(state, 'choam', ally);
    if (give && ch.treacheryHand.includes(give)) {
      const back = await decisionProvider.chooseChoamAllyTradeResponse(state, ally, { offered: give });
      if (back && choam.swapCards(state, 'choam', give, ally, back)) {
        sfs.allyTradeTurn = state.meta.turn;
        await observe(decisionProvider, { type: 'choamTrade', ally }, state);
      }
    }
  }
}

async function observe(decisionProvider, event, state) {
  logEvent(state, event);
  if (decisionProvider.observe) await decisionProvider.observe(event, state);
}

function findBattleTerritories(state) {
  const territories = {};
  for (const factionId of Object.keys(state.factions)) {
    for (const territoryId of Object.keys(state.factions[factionId].forces.onBoard)) {
      if (territoryId === 'polarSink') continue; // free haven, never a battle site
      if (advisors.fighters(state, factionId, territoryId) === 0) continue; // advisors never fight
      territories[territoryId] = territories[territoryId] ?? [];
      territories[territoryId].push(factionId);
    }
  }
  const allied = (a, b) => allianceEngine.allyOf(state, a) === b;
  return Object.entries(territories)
    .map(([territoryId, factions]) => {
      for (let i = 0; i < factions.length; i++) {
        for (let j = i + 1; j < factions.length; j++) {
          if (!allied(factions[i], factions[j])) return [territoryId, [factions[i], factions[j]]];
        }
      }
      return null; // only allies here (or one faction): no battle
    })
    .filter(Boolean);
}

async function runBattlePhase(state, decisionProvider, cardLookup) {
  const results = [];
  cardLookup = cardLookup ?? {};
  // Universal Stewards: advisors alone in a territory become fighters before battles.
  for (const t of advisors.universalStewards(state)) await observe(decisionProvider, { type: 'advisorFlip', territoryId: t, toAdvisors: false, cause: 'alone' }, state);
  battleEngine.resetKwisatzHaderachPhaseLock(state);
  state.battle = { leaderTerritory: {} }; // which territory each leader fought in this phase
  const participants = new Set();

  // Resolve territories one at a time, re-checking after each battle since
  // a resolved battle can remove a faction entirely.
  let battleSites = findBattleTerritories(state);
  let guard = 0;
  while (battleSites.length > 0 && guard++ < 60) {
    const [territoryId, factionsPresent] = battleSites[0];
    let [aggressorId, defenderId] = factionsPresent; // aggressor order (First Player priority) awaits sector data
    // Juice of Sapho: the defender may make themselves the aggressor (who wins ties).
    if (rcards.holds(state, defenderId, 'juiceOfSapho') && decisionProvider.chooseJuiceOfSapho
        && (await decisionProvider.chooseJuiceOfSapho(state, defenderId, { use: 'aggressor', territoryId, opponentId: aggressorId })) === 'aggressor') {
      rcards.useCard(state, defenderId, 'juiceOfSapho');
      [aggressorId, defenderId] = [defenderId, aggressorId];
      await observe(decisionProvider, { type: 'richeseCard', cardId: 'juiceOfSapho', factionId: aggressorId, use: 'aggressor', territoryId }, state);
    }
    participants.add(aggressorId);
    participants.add(defenderId);
    const opponentOf = f => (f === aggressorId ? defenderId : aggressorId);
    const fighting = [aggressorId, defenderId];
    // Announce the battle before anything is decided, so the camera can go there first.
    await observe(decisionProvider, { type: 'battleStart', territoryId, aggressorId, defenderId }, state);
    // Negotiation window: before battle plans (the fighters and anyone else).
    await runNegotiationWindow(state, decisionProvider, { kind: 'battle', territoryId, fighters: [aggressorId, defenderId] });

    // 0. Truthtrance: a combatant may ask the opponent one factual question.
    for (const f of fighting) {
      if (!decisionProvider.chooseTruthtrance || !cardEffects.canPlayTruthtrance(state, f, opponentOf(f)).ok) continue;
      const question = await decisionProvider.chooseTruthtrance(state, f, territoryId, opponentOf(f));
      if (question) {
        const record = cardEffects.playTruthtrance(state, f, opponentOf(f), question, cardLookup);
        await observe(decisionProvider, { type: 'truthtrance', territoryId, ...record }, state);
      }
    }
    // Karama: the target of a faction advantage may cancel it as it is used.
    const karamaCancels = async (f, purpose, extra = {}) => {
      if (!cardEffects.holdsKarama(state, f) || !decisionProvider.chooseKaramaCancel) return false;
      if (state.choamEffects?.kullWahad?.includes(f)) return false; // blocked by Kull Wahad this phase
      if (!(await decisionProvider.chooseKaramaCancel(state, f, purpose, { territoryId, ...extra }))) return false;
      // CHOAM's Kull Wahad: stop the Karama as it is played (the card stays in hand).
      if (f !== 'choam' && await choamEffectWindow(state, decisionProvider, 'kullWahad', [f], { purpose })) return false;
      cardEffects.playKarama(state, f, purpose);
      await observe(decisionProvider, { type: 'karama', factionId: f, purpose, territoryId }, state);
      return true;
    };

    // 1. Bene Gesserit Voice, always before Atreides Prescience.
    const allyOf = f => allianceEngine.allyOf(state, f);
    // The faction a power works for: itself, or its ally (alliance advantage).
    const beneficiary = power => fighting.find(f => f === power) ?? fighting.find(f => allyOf(f) === power) ?? null;
    let voice = null;
    const voiced = state.factions.gesserit ? beneficiary('gesserit') : null;
    if (voiced && decisionProvider.chooseVoice) {
      const target = opponentOf(voiced);
      const command = await decisionProvider.chooseVoice(state, 'gesserit', territoryId, target);
      if (command && ['play', 'notPlay'].includes(command.command) && battleEngine.VOICE_CATEGORIES.includes(command.category)) {
        voice = { ...command, target };
        if (await karamaCancels(target, 'voice', { voice: command })) voice = null;
      }
    }
    const voiceFor = f => (voice?.target === f ? voice : null);
    // Public facts about this battle (Voice is spoken aloud at the table).
    state.meta.currentBattle = { territoryId, aggressorId, defenderId, voice };

    // CHOAM alliance: CHOAM may pay for some or all of its ally's forces in this battle.
    const choamAlly = state.factions.choam ? allianceEngine.allyOf(state, 'choam') : null;
    if (choamAlly && fighting.includes(choamAlly) && !fighting.includes('choam') && state.factions.choam.spice > 0 && decisionProvider.chooseChoamBattleSupport) {
      const max = Math.min(state.factions.choam.spice, state.factions[choamAlly].forces.onBoard[territoryId] ?? 0);
      const n = Math.max(0, Math.min(max, Math.floor((await decisionProvider.chooseChoamBattleSupport(state, 'choam', { allyId: choamAlly, territoryId, max })) ?? 0)));
      if (n) {
        state.meta.currentBattle.support = { [choamAlly]: n };
        await observe(decisionProvider, { type: 'choamSupport', allyId: choamAlly, amount: n, territoryId }, state);
      }
    }

    // Residual Poison: before plans, kill one of the opponent's available leaders at random.
    for (const f of fighting) {
      if (!rcards.holds(state, f, 'residualPoison') || !decisionProvider.chooseResidualPoison) continue;
      if (await decisionProvider.chooseResidualPoison(state, f, { territoryId, opponentId: opponentOf(f) })) {
        const r = rcards.playResidualPoison(state, f, opponentOf(f), random);
        await observe(decisionProvider, { type: 'richeseCard', cardId: 'residualPoison', factionId: f, opponentId: opponentOf(f), leaderId: r?.leaderId, territoryId }, state);
      }
    }

    // Karama against the Ixians' Cyborgs: in this battle they count as normal forces.
    if (fighting.includes('ixians') && (state.factions.ixians.forces.starredOnBoard?.[territoryId] ?? 0) > 0) {
      const opp = opponentOf('ixians');
      if (cardEffects.holdsKarama(state, opp) && decisionProvider.chooseKaramaCancel && await decisionProvider.chooseKaramaCancel(state, opp, 'cyborgs', { territoryId, ownerId: 'ixians' })) {
        cardEffects.playKarama(state, opp, 'cyborgs');
        state.meta.currentBattle.cyborgsNormal = true;
        await observe(decisionProvider, { type: 'karama', factionId: opp, purpose: 'cyborgs', targetId: 'ixians', territoryId }, state);
      }
    }
    // Karama against CHOAM's Forces: no share of the battle spice from this battle.
    if (state.factions.choam && !fighting.includes('choam')) {
      for (const f of fighting) {
        if (cardEffects.holdsKarama(state, f) && decisionProvider.chooseKaramaCancel && await decisionProvider.chooseKaramaCancel(state, f, 'choamForces', { territoryId, ownerId: 'choam' })) {
          cardEffects.playKarama(state, f, 'choamForces');
          state.meta.currentBattle.choamForcesBlocked = true;
          await observe(decisionProvider, { type: 'karama', factionId: f, purpose: 'choamForces', targetId: 'choam' }, state);
          break;
        }
      }
    }

    // Every plan is made to obey any Voice, then checked against the rules;
    // a plan that breaks them is replaced by a minimal legal one.
    // A Richese No-Field token here is revealed with the Battle Plans: both sides
    // plan first (Richese knowing its value), then the token turns over and the
    // plans are checked against the forces actually present.
    const nfHere = fighting.includes('richese') ? noField.noFieldAt(state, territoryId) : null;
    if (nfHere) state.meta.currentBattle.noField = true;   // Atreides may not see Richese's dial
    const planFor = async (f, intel) => {
      let plan = await decisionProvider.chooseBattlePlan(state, f, territoryId, opponentOf(f), intel, voiceFor(f));
      plan = battleEngine.enforceVoice(state, f, { ...plan, territoryId }, voiceFor(f), cardLookup);
      if (f === 'ixians') {
        const st = Math.min(plan.supportedStarredCount ?? 0, plan.starredForcesCommitted ?? 0);
        plan = { ...plan, supportedStarredCount: st, supportedOrdinaryCount: 0, spiceCommitted: st };
      }
      return nfHere ? plan : checkPlan(f, plan);
    };
    const checkPlan = (f, plan) => {
      const check = battleEngine.canDeclareBattlePlan(state, territoryId, f, plan, cardLookup);
      return check.ok ? plan : { ...battleEngine.fallbackPlan(state, territoryId, f, cardLookup), refused: check.reason };
    };

    // 2. Atreides Prescience: the opponent locks first (they must play what
    // they reveal anyway), then Atreides sees the named element and plans.
    const plans = {};
    let prescience = null;
    let seer = state.factions.atreides ? beneficiary('atreides') : null;
    // Atreides Karama power: see the opponent's entire battle plan before making their own.
    let fullSight = null;
    if (fighting.includes('atreides') && cardEffects.holdsKarama(state, 'atreides') && decisionProvider.chooseKaramaPower
        && await decisionProvider.chooseKaramaPower(state, 'atreides', { kind: 'seePlan', territoryId, opponentId: opponentOf('atreides') })) {
      cardEffects.playKarama(state, 'atreides', 'seePlan');
      const opp = opponentOf('atreides');
      plans[opp] = await planFor(opp);
      fullSight = { full: true, plan: plans[opp], opponentId: opp, forFaction: 'atreides' };
      await observe(decisionProvider, { type: 'karamaPower', factionId: 'atreides', kind: 'seePlan', targetId: opp, territoryId }, state);
      plans.atreides = await planFor('atreides', fullSight);
      seer = null;
    }
    if (seer && await karamaCancels(opponentOf(seer), 'prescience')) seer = null;
    if (fullSight) {
      // both plans made
    } else if (seer) {
      const opp = opponentOf(seer);
      let element = await decisionProvider.choosePrescienceElement(state, 'atreides', territoryId, opp);
      if (nfHere && opp === 'richese' && element === 'number') element = 'weapon'; // No-Field: the dial stays hidden
      plans[opp] = await planFor(opp);
      prescience = { ...revealPlanElement(plans[opp], element), opponentId: opp, forFaction: seer };
      plans[seer] = await planFor(seer, prescience);
    } else {
      plans[aggressorId] = await planFor(aggressorId);
      plans[defenderId] = await planFor(defenderId);
    }
    if (nfHere) {
      const r = noField.revealNoField(state);
      await observe(decisionProvider, { type: 'noFieldReveal', cause: 'battle', ...r }, state);
      for (const f of fighting) plans[f] = checkPlan(f, plans[f]);
    }

    // Traitors: once plans are revealed, each side holding a traitor card for
    // the opposing leader (or whose Harkonnen ally does) may reveal it.
    const traitorCalls = {};
    let traitor = null;
    for (const f of fighting) {
      // The Cheap Hero traitor matches any Cheap Hero the opponent plays.
      const theirLeader = plans[opponentOf(f)].leaderId
        ?? (plans[opponentOf(f)].cheapHeroCardId ? 'cheapHeroTraitor' : null);
      // A leader carrying the Kwisatz Haderach cannot turn traitor (advanced).
      if (opponentOf(f) === 'atreides' && plans.atreides.useKwisatzHaderach) continue;
      const holder = battleEngine.isTraitorAgainst(state, f, theirLeader) ? f
        : allyOf(f) === 'harkonnen' && battleEngine.isTraitorAgainst(state, 'harkonnen', theirLeader) ? 'harkonnen' : null;
      if (!holder) continue;
      // A binding promise not to call a traitor on this faction.
      if (negotiation.traitorCallForbiddenBy(state, holder, opponentOf(f))) continue;
      const reveal = decisionProvider.chooseRevealTraitor
        ? await decisionProvider.chooseRevealTraitor(state, holder, theirLeader, territoryId, opponentOf(f), f)
        : true;
      if (reveal) {
        traitorCalls[f] = true;
        traitor = { revealedBy: holder, forFaction: f, leaderId: theirLeader, against: opponentOf(f) };
        await observe(decisionProvider, { type: 'traitor', territoryId, ...traitor }, state);
      }
    }

    // Portable Snooper: after the reveal, a side with no defence may add it (Voice permitting).
    for (const f of fighting) {
      if (plans[f].defenseCardId || !rcards.holds(state, f, 'portableSnooper') || !decisionProvider.choosePortableSnooper) continue;
      const v = voiceFor(f);
      if (v?.command === 'notPlay' && ['poisonDefense'].includes(v.category)) continue;
      if (await decisionProvider.choosePortableSnooper(state, f, { territoryId, opponentPlan: plans[opponentOf(f)] })) {
        plans[f] = { ...plans[f], defenseCardId: 'portableSnooper' };
        await observe(decisionProvider, { type: 'richeseCard', cardId: 'portableSnooper', factionId: f, territoryId }, state);
      }
    }
    // Stone Burner: its player now chooses to kill both leaders or reduce both to 0.
    for (const f of fighting) {
      if (cardLookup[plans[f].weaponCardId]?.category !== 'stoneBurner') continue;
      const mode = decisionProvider.chooseStoneBurnerMode ? await decisionProvider.chooseStoneBurnerMode(state, f, { territoryId, opponentPlan: plans[opponentOf(f)], ownPlan: plans[f] }) : 'kill';
      plans[f] = { ...plans[f], stoneBurnerMode: mode === 'zero' ? 'zero' : 'kill' };
    }

    // Poison Tooth: once plans are revealed, its owner may withhold it.
    for (const f of fighting) {
      if (cardLookup[plans[f].weaponCardId]?.category !== 'poisonTooth' || traitorCalls[f] || traitorCalls[opponentOf(f)]) continue;
      const use = decisionProvider.choosePoisonToothUse
        ? await decisionProvider.choosePoisonToothUse(state, f, territoryId, opponentOf(f), plans[f], plans[opponentOf(f)]) : true;
      if (!use) plans[f] = { ...plans[f], poisonToothWithheld: true };
    }

    const forcesBefore = Object.fromEntries(fighting.map(f => [f, state.factions[f].forces.onBoard[territoryId] ?? 0]));
    const outcome = battleEngine.resolveBattle(state, territoryId, aggressorId, defenderId, plans[aggressorId], plans[defenderId], cardLookup, traitorCalls);
    for (const f of fighting) if (plans[f].leaderId) state.battle.leaderTerritory[plans[f].leaderId] = territoryId;

    // 3. The winner may keep or discard each card they played.
    let discarded = [];
    const winner = outcome.winnerFactionId;
    if (winner && decisionProvider.chooseCardsToDiscard) {
      const hand = state.factions[winner].treacheryHand;
      const played = [plans[winner].weaponCardId, plans[winner].defenseCardId, plans[winner].cheapHeroCardId].filter(id => id && hand.includes(id));
      if (played.length) {
        discarded = ((await decisionProvider.chooseCardsToDiscard(state, winner, played)) ?? []).filter(id => played.includes(id));
        // Always discarded, even by the winner: Artillery Strike, and a Poison Tooth that was used.
        for (const id of played) {
          const c = cardLookup[id]?.category;
          if ((['artilleryStrike', 'mirrorWeapon', 'stoneBurner', 'portableSnooper'].includes(c) || (c === 'poisonTooth' && !plans[winner].poisonToothWithheld)) && !discarded.includes(id)) discarded.push(id);
        }
        state.factions[winner].treacheryHand = hand.filter(id => !discarded.includes(id));
        state.decks.treacheryDiscard.push(...discarded);
      }
    }

    // Public card knowledge: cards the winner played and kept are now known
    // to be in their hand. Known cards that have since been discarded or
    // used are forgotten. The AI reads only this record, never real hands.
    recordKnownCards(state, winner, winner ? [plans[winner].weaponCardId, plans[winner].defenseCardId, plans[winner].cheapHeroCardId] : []);

    // Tech Tokens: the winner takes one of the loser's tokens (their choice).
    // Before any Face Dancer reveal: that battle still counts as a win.
    let techToken = null;
    const loser = outcome.loserFactionId;
    if (winner && loser && winner !== loser && techTokens.tokensOwnedBy(state, loser).length) {
      const owned = techTokens.tokensOwnedBy(state, loser);
      const asked = owned.length > 1 && decisionProvider.chooseTechTokenToTake
        ? await decisionProvider.chooseTechTokenToTake(state, winner, owned, loser) : null;
      const pick = owned.includes(asked) ? asked : techTokens.defaultTokenChoice(state, winner, owned);
      techToken = techTokens.transferTechToken(state, loser, winner, pick);
      await observe(decisionProvider, { type: 'techTokenTaken', territoryId, ...techToken }, state);
    }

    // Tleilaxu Face Dancers: when ANOTHER faction wins with a leader that is
    // one of their Face Dancers, the Tleilaxu may reveal it. The win stands,
    // but the leader dies (no spice for it), the winner's remaining forces
    // there go back to reserves, and Tleilaxu forces from reserve take their place.
    let faceDancer = null;
    const tl = state.factions.tleilaxu;
    const fdWinner = outcome.winnerFactionId;
    if (tl && fdWinner && fdWinner !== 'tleilaxu' && plans[fdWinner].leaderId) {
      const match = (tl.faceDancers ?? []).find(fd => !fd.revealed && fd.leaderId === plans[fdWinner].leaderId);
      if (match && !negotiation.traitorCallForbiddenBy(state, 'tleilaxu', fdWinner) && decisionProvider.chooseRevealFaceDancer
          && await decisionProvider.chooseRevealFaceDancer(state, 'tleilaxu', { territoryId, leaderId: match.leaderId, winnerId: fdWinner })) {
        match.revealed = true;
        const wf = state.factions[fdWinner];
        if (wf.leaders.available.includes(match.leaderId)) battleEngine.killLeader(state, fdWinner, match.leaderId, 0);
        const here = wf.forces.onBoard[territoryId] ?? 0, starredHere = wf.forces.starredOnBoard?.[territoryId] ?? 0;
        if (here) {
          wf.forces.reserve += here;
          wf.forces.starredReserve = (wf.forces.starredReserve ?? 0) + starredHere;
          delete wf.forces.onBoard[territoryId];
          if (wf.forces.starredOnBoard) delete wf.forces.starredOnBoard[territoryId];
        }
        // Replaced up to that number by Tleilaxu forces from reserves and/or anywhere on the planet.
        const board = Object.fromEntries(Object.entries(tl.forces.onBoard).filter(([t, n]) => t !== territoryId && n > 0));
        const src = decisionProvider.chooseFaceDancerSources
          ? await decisionProvider.chooseFaceDancerSources(state, 'tleilaxu', { territoryId, count: here, reserve: tl.forces.reserve, board }) : null;
        let placed = 0;
        const fromReserve = Math.max(0, Math.min(src?.reserve ?? here, tl.forces.reserve, here));
        if (fromReserve) { tl.forces.reserve -= fromReserve; placed += fromReserve; }
        for (const [t, n0] of Object.entries(src?.from ?? {})) {
          const n = Math.max(0, Math.min(n0, board[t] ?? 0, here - placed));
          if (!n) continue;
          tl.forces.onBoard[t] -= n; if (!tl.forces.onBoard[t]) delete tl.forces.onBoard[t];
          placed += n;
        }
        if (placed) tl.forces.onBoard[territoryId] = (tl.forces.onBoard[territoryId] ?? 0) + placed;
        faceDancer = { leaderId: match.leaderId, winnerId: fdWinner, returned: here, placed };
        if (tl.faceDancers.every(fd => fd.revealed)) recycleFaceDancers(state);
        await observe(decisionProvider, { type: 'faceDancer', territoryId, ...faceDancer }, state);
      }
    }

    // Ixians: surviving Suboids may be exchanged, one for one, for Cyborgs lost in this battle.
    if (fighting.includes('ixians') && outcome.winnerFactionId === 'ixians' && decisionProvider.chooseSuboidExchange
        && !(await karamaStops(state, decisionProvider, 'ixians', 'suboidExchange', { territoryId }))) {
      const ixB = state.factions.ixians;
      const lost = Math.min(plans.ixians.starredForcesCommitted ?? 0, ixB.starredRevivalTanks ?? 0);
      const suboids = (ixB.forces.onBoard[territoryId] ?? 0) - (ixB.forces.starredOnBoard?.[territoryId] ?? 0);
      const max = Math.min(lost, suboids);
      const n = max > 0 ? Math.max(0, Math.min(max, (await decisionProvider.chooseSuboidExchange(state, 'ixians', { territoryId, max })) ?? 0)) : 0;
      if (n) {
        ixB.forces.starredOnBoard[territoryId] = (ixB.forces.starredOnBoard[territoryId] ?? 0) + n;
        ixB.starredRevivalTanks -= n;
        await observe(decisionProvider, { type: 'suboidExchange', territoryId, count: n }, state);
      }
    }

    // 4. A captured leader Harkonnen used goes home after one battle.
    if (fighting.includes('harkonnen') && plans.harkonnen.leaderId) battleEngine.returnCapturedLeader(state, plans.harkonnen.leaderId);

    // 5. Harkonnen captures a random leader from the faction it beat.
    let capture = null;
    if (winner === 'harkonnen' && outcome.loserFactionId && decisionProvider.chooseCaptureAction) {
      const candidates = battleEngine.captureCandidates(state, outcome.loserFactionId, territoryId);
      if (candidates.length) {
        const leaderId = candidates[Math.floor(random() * candidates.length)];
        if (await karamaCancels(outcome.loserFactionId, 'capture', { leaderId })) {
          capture = { leaderId, from: outcome.loserFactionId, action: 'prevented' };
        } else {
          const action = (await decisionProvider.chooseCaptureAction(state, 'harkonnen', leaderId, outcome.loserFactionId)) === 'keep' ? 'keep' : 'kill';
          battleEngine.applyCapture(state, outcome.loserFactionId, leaderId, action);
          capture = { leaderId, from: outcome.loserFactionId, action };
        }
      }
    }
    battleEngine.returnAllCapturedIfNeeded(state);

    // CHOAM's Auditor: after a battle it led, CHOAM sees 2 random cards of the
    // opponent (1 if the Auditor died), unless the opponent pays 1 spice per card.
    let audit = null;
    if (fighting.includes('choam') && plans.choam.leaderId === 'auditor' && !outcome.explosion
        && !(await karamaStops(state, decisionProvider, 'choam', 'auditor', { territoryId }))) {
      const opp = opponentOf('choam');
      const survived = state.factions.choam.leaders.available.includes('auditor');
      const size = choam.auditSize(state, opp, survived);
      if (size > 0) {
        const pay = state.factions[opp].spice >= size && decisionProvider.chooseCancelAudit
          ? await decisionProvider.chooseCancelAudit(state, opp, { cost: size }) : false;
        if (pay && choam.payToCancelAudit(state, opp, size)) audit = { factionId: opp, cancelled: true, cost: size };
        else audit = { factionId: opp, count: size, cards: choam.performAudit(state, opp, size, random) };
        await observe(decisionProvider, { type: 'audit', territoryId, ...audit }, state);
      }
    }

    // Plans are revealed after a battle in the physical game.
    const reveal = plan => ({
      forces: plan.forcesCommitted, spice: plan.spiceCommitted, leaderId: plan.leaderId,
      cheapHero: Boolean(plan.cheapHeroCardId), weapon: plan.weaponCardId, defense: plan.defenseCardId,
      refused: plan.refused ?? null,
      // Everything needed to replay the arithmetic for the player.
      starred: plan.starredForcesCommitted ?? 0, supportedStarred: plan.supportedStarredCount ?? 0,
      supportedOrdinary: plan.supportedOrdinaryCount ?? 0, leaderValue: plan.leaderFightingValue ?? 0,
      kwisatzHaderach: Boolean(plan.useKwisatzHaderach), forcesPresent: forcesBefore[plan === plans[aggressorId] ? aggressorId : defenderId]
    });
    results.push({ territoryId, aggressorId, defenderId, prescience, voice, discarded, capture, traitorCard: traitor, faceDancer, techToken, audit,
      plans: { [aggressorId]: reveal(plans[aggressorId]), [defenderId]: reveal(plans[defenderId]) }, ...outcome });
    await observe(decisionProvider, { type: 'battle', ...results[results.length - 1] }, state);

    battleSites = findBattleTerritories(state);
  }

  state.meta.lastBattleParticipants = Array.from(participants).slice(0, 2);
  delete state.meta.currentBattle;
  return results;
}

function runSpiceCollectionPhase(state) {
  const turnOrder = state.meta.turnOrder ?? Object.keys(state.factions);
  return spiceCollectionEngine.resolveSpiceCollectionPhase(state, turnOrder);
}

function runMentatPausePhase(state, territoriesData) {
  const result = victoryEngine.resolveMentatPause(state, territoriesData);
  if (result.gameOver) {
    state.victory.achieved = true;
    state.victory.winningFactions = result.winners;
    state.victory.method = result.method;
  }
  return result;
}

// --- Setup-time decisions ------------------------------------------

// Runs once, straight after initializeGame(). Every faction except
// Harkonnen (who keeps all four automatically) picks one traitor from its
// dealt hand; the other three go to the bottom of the traitor deck.
async function runTraitorSelection(state, decisionProvider) {
  const results = [];
  for (const factionId of Object.keys(state.factions)) {
    const pending = state.factions[factionId].pendingTraitorHand;
    if (!pending) continue;
    const choice = await decisionProvider.chooseTraitor(state, factionId, pending);
    const result = traitorDeckEngine.selectTraitor(state, factionId, choice);
    state.decks.traitorDeck = [...state.decks.traitorDeck, ...result.returnedToDeck];
    results.push({ factionId, kept: result.kept });
  }
  return results;
}

// Every one-off decision made during setup: traitors, then (if Bene
// Gesserit is playing) their secret Prediction.
async function runSetupDecisions(state, decisionProvider) {
  if (state.factions.ixians) {
    const seated = Object.keys(state.factions);
    for (const f of seated) { const c = state.factions[f].treacheryHand.shift(); if (c) state.decks.treacheryDeck.push(c); }
    shuffleInPlace(state.decks.treacheryDeck);
    const drawn = state.decks.treacheryDeck.splice(-seated.length);
    const pick = decisionProvider.chooseIxianStartingCard ? await decisionProvider.chooseIxianStartingCard(state, 'ixians', drawn) : null;
    const kept = drawn.includes(pick) ? pick : drawn[0];
    const rest = shuffleInPlace(drawn.filter(c => c !== kept));
    state.factions.ixians.treacheryHand.unshift(kept);
    for (const f of seated.filter(x => x !== 'ixians')) state.factions[f].treacheryHand.unshift(rest.shift());
  }
  // The Fremen split their 10 starting forces between Sietch Tabr, False
  // Wall South and False Wall West as they choose.
  if (state.factions.fremen && decisionProvider.chooseFremenPlacement) {
    const p = await decisionProvider.chooseFremenPlacement(state, 'fremen');
    const allowed = ['sietchTabr', 'falseWallSouth', 'falseWallWest'];
    if (p && Object.keys(p).every(k => allowed.includes(k)) && Object.values(p).every(n => Number.isInteger(n) && n >= 0)
        && Object.values(p).reduce((a, b) => a + b, 0) === 10) {
      state.factions.fremen.forces.onBoard = Object.fromEntries(Object.entries(p).filter(([, n]) => n > 0));
    }
  }
  const traitors = await runTraitorSelection(state, decisionProvider);
  // The Tleilaxu draw 3 Face Dancers once everyone else has chosen.
  if (state.factions.tleilaxu) {
    shuffleInPlace(state.decks.traitorDeck);
    state.factions.tleilaxu.faceDancers = state.decks.traitorDeck.splice(0, 3).map(c => ({ ...c, revealed: false }));
    state.factions.tleilaxu.traitorHand = [];
  }
  let prediction = null;
  if (state.factions.gesserit) {
    const choice = await decisionProvider.choosePrediction(state, 'gesserit');
    if (setupEngine.canSetPrediction(state, choice.factionId, choice.turn).ok) {
      setupEngine.setPrediction(state, choice.factionId, choice.turn);
      prediction = choice;
    }
  }
  return { traitors, prediction };
}

// --- Full turn orchestration -----------------------------------------

// Runs exactly one phase's logic (not advancing past it), returns what
// happened. Used directly by the UI's "step one phase" control, and by
// runFullTurn() below in a loop, so both share one code path rather than
// the UI reimplementing phase dispatch separately.
async function runOnePhaseLogic(state, decisionProvider, territoriesData, cardLookup) {
  const phase = phaseEngine.currentPhase(state);
  const turn = state.meta.turn; // stamped before anything can advance it
  let result = null;

  // Amal: at the start of any phase, a holder may make everyone discard half their spice.
  if (!['setup', 'victoryCheck', 'nexus'].includes(phase) && decisionProvider.chooseAmal) {
    for (const f of state.meta.turnOrder ?? Object.keys(state.factions)) {
      if (cardEffects.holdsCard(state, f, 'amal') && await decisionProvider.chooseAmal(state, f, { phase })) {
        const r = cardEffects.playAmal(state, f);
        await observe(decisionProvider, { type: 'amal', ...r }, state);
      }
    }
  }

  switch (phase) {
    case 'storm': result = await runStormPhase(state, decisionProvider); break;
    case 'spiceBlow': result = await runSpiceBlowPhase(state, decisionProvider); break;
    case 'nexus': result = null; break; // handled inside runSpiceBlowPhase, this step is a no-op pass-through
    case 'charity':
      // Karama against CHOAM's charity: only normal charity for CHOAM, others paid by the Bank.
      if (state.factions.choam && choam.inflationStatus(state) !== 'cancel' && await karamaStops(state, decisionProvider, 'choam', 'choamCharity')) state.meta.choamCharityBlocked = true;
      result = runCharityPhase(state);
      delete state.meta.choamCharityBlocked;
      break;
    case 'bidding': result = await runBiddingPhase(state, decisionProvider); break;
    case 'revival': result = await runRevivalPhase(state, decisionProvider); break;
    case 'shipment':
    case 'movement':
      // Both phases share one combined runner (ship-then-move per
      // faction, per the rulebook's own phase description), only run
      // it once when we hit 'shipment', 'movement' becomes a no-op pass.
      result = phase === 'shipment' ? await runShipmentMovementPhase(state, decisionProvider) : null;
      break;
    case 'battle': result = await runBattlePhase(state, decisionProvider, cardLookup); break;
    case 'spiceCollection': {
      result = runSpiceCollectionPhase(state);
      // Report each harvest so it can be shown territory by territory.
      const harvests = [
        ...result.blowCollections.filter(b => b.collections.some(c => c.collected > 0)).map(b => ({ territoryId: b.territoryId, collections: b.collections.filter(c => c.collected > 0), remaining: b.remaining })),
        ...result.strongholdCollections.filter(c => c.collected > 0).map(c => ({ territoryId: c.strongholdId, collections: [{ factionId: c.factionId, collected: c.collected }], remaining: 0, stronghold: true }))
      ];
      for (const h of harvests) await observe(decisionProvider, { type: 'harvest', ...h }, state);
      if (!harvests.length) await observe(decisionProvider, { type: 'harvest', none: true }, state);
      break;
    }
    case 'mentatPause': {
      // Bribe spice in front of the shields joins each faction's normal spice.
      const collected = negotiation.collectHeldSpice(state);
      if (Object.keys(collected).length) await observe(decisionProvider, { type: 'bribesCollected', collected }, state);
      await faceDancerSwap(state, decisionProvider);
      // CHOAM's Trip to Gamont: one force of another faction goes home, before the victory check.
      if (state.factions.choam) {
        const opts = Object.entries(state.factions).filter(([f]) => f !== 'choam')
          .flatMap(([f, x]) => Object.keys(x.forces.onBoard).map(t => ({ factionId: f, territoryId: t })));
        await choamEffectWindow(state, decisionProvider, 'tripToGamont', opts);
      }
      result = runMentatPausePhase(state, territoriesData);
      // CHOAM's Inflation: flip or retire a placed token; otherwise CHOAM may place it.
      if (state.factions.choam && !state.victory.achieved) {
        const moved = choam.advanceInflation(state);
        if (moved) await observe(decisionProvider, { type: 'inflation', status: moved }, state);
        else if (choam.inflationStatus(state) === 'unused' && decisionProvider.chooseInflation) {
          const side = await decisionProvider.chooseInflation(state, 'choam');
          if (side && !(await karamaStops(state, decisionProvider, 'choam', 'inflation')) && choam.placeInflation(state, side)) await observe(decisionProvider, { type: 'inflation', status: side, placed: true }, state);
        }
      }
      if (state.negotiation) {
        const ending = state.negotiation.promises.filter(p => p.status === 'active' && state.meta.turn >= p.untilTurn);
        negotiation.expirePromises(state);
        for (const p of ending) await observe(decisionProvider, { type: 'promiseEnded', promiseId: p.id, by: p.by, to: p.to, text: negotiation.describePromise(p), status: p.status }, state);
      }
      break;
    }
    case 'victoryCheck': result = null; break; // victory already resolved inside mentatPause
    default:
      throw new Error(`turnEngine has no runner for phase "${phase}"`);
  }

  // Semuta Drug: take a card another player has just discarded.
  if (!state.victory.achieved) {
    const holder = Object.keys(state.factions).find(f => rcards.holds(state, f, 'semutaDrug'));
    if (holder && state.factions[holder].treacheryHand.length <= biddingEngine.handLimitFor(holder) && decisionProvider.chooseSemuta) {
      const cards = rcards.semutaChoices(state, holder);
      const pick = cards.length ? await decisionProvider.chooseSemuta(state, holder, { cards }) : null;
      if (pick && rcards.playSemuta(state, holder, pick)) await observe(decisionProvider, { type: 'richeseCard', cardId: 'semutaDrug', factionId: holder, taken: pick }, state);
    }
    rcards.markSemuta(state, holder ?? null);
    // Richese alliance: give the ally a Richese cache card from hand (their hand permitting).
    const rAlly = state.factions.richese ? allianceEngine.allyOf(state, 'richese') : null;
    const gifts = rAlly ? state.factions.richese.treacheryHand.filter(c => cardLookup?.[c]?.cache) : [];
    const sig = gifts.slice().sort().join(',') + '|' + rAlly;
    if (gifts.length && state.factions[rAlly].treacheryHand.length < biddingEngine.handLimitFor(rAlly) && decisionProvider.chooseGiveCacheCard
        && state.factions.richese.specialFactionState?.lastGiftOffer !== sig) {
      (state.factions.richese.specialFactionState ??= {}).lastGiftOffer = sig;
      const give = await decisionProvider.chooseGiveCacheCard(state, 'richese', { allyId: rAlly, cards: gifts });
      if (give && gifts.includes(give)) {
        state.factions.richese.treacheryHand = state.factions.richese.treacheryHand.filter(c => c !== give);
        state.factions[rAlly].treacheryHand.push(give);
        await observe(decisionProvider, { type: 'richeseGift', allyId: rAlly }, state);
      }
    }
  }

  // CHOAM: end-of-phase card window and ally trade, then effects that expire with the phase.
  if (state.factions.choam && !state.victory.achieved && !['nexus', 'movement', 'victoryCheck'].includes(phase)) {
    await choamEndOfPhase(state, decisionProvider, cardLookup ?? {});
  }
  choam.clearPhaseEffects(state, phase);
  advisors.cleanAdvisors(state);
  if (phase === 'revival') { delete state.meta.tleilaxuRevivalBlocked; delete state.meta.choamRevivalBlocked; }
  if (phase === 'shipment') delete state.meta.ixianMoveLimited;

  // Tech Tokens pay out at the end of their phase (Shipment and Movement
  // share one runner, so Heighliners pay once, at the end of 'shipment').
  if (state.techTokens && ['charity', 'revival', 'shipment'].includes(phase)) {
    for (const paid of techTokens.payTechTokens(state, phase)) {
      await observe(decisionProvider, { type: 'techIncome', ...paid }, state);
    }
  }

  return { phase, result, turn };
}

// Steps exactly one phase forward, including advancing phaseEngine past
// it, and returns the single log entry. This is the function the UI's
// "Step One Phase" control calls directly.
async function stepOnePhase(state, decisionProvider, territoriesData, cardLookup) {
  const entry = await runOnePhaseLogic(state, decisionProvider, territoriesData, cardLookup);
  if (!state.victory.achieved) {
    phaseEngine.nextPhase(state);
  }
  return entry;
}

async function runFullTurn(state, decisionProvider, territoriesData, cardLookup) {
  const log = [];

  while (true) {
    const entry = await runOnePhaseLogic(state, decisionProvider, territoriesData, cardLookup);
    log.push(entry);

    if (state.victory.achieved) break;

    const turnBefore = state.meta.turn;
    phaseEngine.nextPhase(state);
    if (state.meta.turn !== turnBefore) break; // completed exactly one full turn
  }

  return log;
}

export {
  passiveDecisionProvider,
  runStormPhase,
  runSpiceBlowPhase,
  runCharityPhase,
  runBiddingPhase,
  runRevivalPhase,
  runShipmentMovementPhase,
  runBattlePhase,
  runSpiceCollectionPhase,
  runMentatPausePhase,
  stepOnePhase,
  runTraitorSelection,
  runSetupDecisions,
  runNexusDiplomacy,
  runNegotiationWindow,
  runFullTurn,
  findBattleTerritories,
  revealPlanElement
};
