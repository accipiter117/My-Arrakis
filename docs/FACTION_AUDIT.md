# Faction ability audit

Every base-six ability from docs/faction-reference.md (GF9 2019 rulebook),
checked against the engine. Advanced rules are always on.

Status: LIVE = implemented and tested. BLOCKED = needs the board's storm
sector data. NOT YET = not built (reason given).

## Atreides
- LIVE: sees each treachery card before bidding
- LIVE: sees the top Spice card (house rule: from the end of the Spice Blow)
- LIVE: battle Prescience (one element), also in an ally's battles
- LIVE (advanced): Kwisatz Haderach after 7 forces lost; +2, one territory a turn
- LIVE (advanced): a leader carrying the Kwisatz Haderach cannot turn traitor

## Harkonnen
- LIVE: keeps all 4 traitors (usable for an ally too)
- LIVE: 2 starting cards, a free card with every purchase, hand limit 8
- LIVE (advanced): captured leaders (kill for 2 spice, or keep and use once)

## Emperor
- LIVE: receives other factions' treachery card payments
- LIVE (advanced): 5 Sardaukar, worth 2 (1 against the Fremen); 1 revived a turn
- LIVE (alliance): may pay for up to 3 extra revivals for the ally

## Fremen
- LIVE: chooses starting split between Sietch Tabr, False Wall South, False Wall West
- LIVE: free shipment onto the Great Flat or within two territories of it
- LIVE: moves 2 territories (3 with ornithopters)
- LIVE: never eaten by worms (nor the ally); may ride the worm after the Nexus
- LIVE: special victory (sietches held or empty, no Harkonnen/Atreides/Emperor in Tuek's)
- LIVE (advanced): controls the storm with the Storm cards (previews the next)
- LIVE (advanced): 3 Fedaykin, worth 2
- LIVE (advanced): forces fight at full strength without spice
- LIVE (alliance): the ally revives 3 forces free
- LIVE (advanced): storm losses halved (rounded up)

## Spacing Guild
- LIVE: receives other factions' shipping payments
- LIVE: ships at half price (rounded up); so does the ally
- LIVE: special victory if nobody has won by the end of the last turn (shared with ally)
- LIVE (advanced): may ship planet to planet, or back to reserves at 1 spice per 2
- LIVE (advanced): may act at any point in the Shipment and Movement order (the AI acts last)

## Bene Gesserit
- LIVE: secret Prediction (faction and turn; not the Fremen or Guild special wins)
- LIVE: Spiritual Advisors: 1 free force to the Polar Sink whenever another faction ships from off-planet (not the Fremen, who ship from the deep desert)
- LIVE: the Voice (play / don't play a card category), also in an ally's battles
- LIVE (advanced): always receives CHOAM Charity
- LIVE (advanced): any worthless card can be used as a Karama
- LIVE (advanced): advisors as non-combatant coexisting forces, with the flip
  rules between advisors and fighters on shipment, intrusion and declaring
  battle (js/advisors.js; tests/advisors.sim.js).

## All factions
- LIVE: Karama cancels the Voice, Prescience, or a Harkonnen capture
- LIVE (advanced): each faction's once-per-game Karama power, for nine factions
  (turnEngine chooseKaramaPower): Atreides see a whole battle plan, Harkonnen take
  cards blind, Emperor free revival, Fremen call a worm, Guild stop a shipment,
  Tleilaxu stop a revival, Ixians move the HMS, Richese buy from the cache, CHOAM sell
  cards (tests/karama.sim.js).
- NOT YET (advanced): the Bene Gesserit once-per-game Karama power. The only
  advanced-rules gap left; GF9's wording is disputed and docs/faction-reference.md
  does not define it. (Their worthless-cards-as-Karama ability is live.)
- LIVE: storm damage on sand territories the storm passes over (see rulesConfig stormDamageBySector)
- LIVE: storm blocking: nothing ships into, or moves into, out of or through, a
  territory whose sector the storm is in; the Polar Sink is never in storm
  (js/movementEngine.js territoryInStorm)
- LIVE: Weather Control (js/turnEngine.js, before the storm moves) and Family
  Atomics (js/stormEngine.js useFamilyAtomics: the Shield Wall falls and Arrakeen,
  Carthag and Imperial Basin lose its protection)

## Advanced game rules (always on)
- LIVE: spice-backed battle strength (unbacked forces count half)
- LIVE: double Spice Blow (two piles)
- LIVE: increased spice flow from strongholds
- LIVE: Storm cards controlled by the Fremen after the first storm
- LIVE: all faction advanced abilities above except those marked
