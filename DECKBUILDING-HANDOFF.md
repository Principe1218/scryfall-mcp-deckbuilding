# Scryfall MCP deckbuilding handoff

**Resume with P2B — mana planning and current-price budgeting.** P1, P2A and P2A.1 are committed on `main`. The last feature commit is `f1d61b3`. The repository guidance was updated afterward in `610d236`. The working tree was clean before this handoff.

Start with [AGENTS.md](AGENTS.md), [REPOSITORY.md](REPOSITORY.md) and the applicable files in [agent-rules](agent-rules/). Check `git status -sb` and recent commits in case this handoff has aged. The [README](README.md#commander-context) describes the current user-facing contracts. Read [SCRYFALL_COMPLIANCE.md](SCRYFALL_COMPLIANCE.md) before changing upstream requests.

## Completed work

| Phase | Commits | What is in place |
| --- | --- | --- |
| P1 | `78b152b`, `e9e22d4` | More accurate deck and mana analysis, shared role detection, key-card reasons, legality and identity filtering, role-aware alternatives and diversified synergy searches. |
| P2A | `ebe1f8e` | Arena, Moxfield, Archidekt and plain-text imports, multiple commanders, five preserved sections, tags, printing details and line diagnostics. All 15 tools advertise output schemas and return structured results alongside text on success. |
| P2A.1 | `f1d61b3` | Shared Commander context across four suggestion tools, identity-safe alternatives, budget staple ranking, removal tags, attack-trigger support, Commander size warnings and role benchmarks, fuzzy lookup disclosure and bounded Oracle query fallback. Includes the subsequent SonarLint refactors. |

### Contracts to preserve

- Only commanders and mainboard cards count toward composition. Keep sideboard, companion and maybeboard rows available. Distinguish missing cards from missing prices. Incomplete card resolution suppresses recommendations.
- A single exact `commander` supplies identity and defaults the format to Commander. This does not certify eligibility. Partner lists parse correctly, but suggestion tools need the combined identity supplied explicitly without a commander.
- In Commander, alternatives fall back to the target’s identity when no deck context is given. Other formats remain unrestricted unless colors are supplied. Preserve both search filters and local identity checks.
- Keep `content` and `structuredContent` consistent. Update [output schemas](src/types/tool-outputs.ts) and [SDK contract tests](tests/structured-results.test.ts) together. Tool errors use `isError`. Empty successful searches remain valid.
- The current role and synergy logic is heuristic. Commander ranges are guidelines. Combo candidates are unverified. A successful query test only confirms a result count.

## Remaining roadmap

The order below is proposed. Historical pricing is explicitly deferred.

| Order | Phase | Scope | Complexity |
| --- | --- | --- | --- |
| 1 | P2B | Commander land estimates, colored sources, casting consistency and named lands within budget | Large |
| 2 | P2B | Current deck cost, missing quotes, budget constraints and suggested swaps with estimated savings | Medium–large |
| 3 | P2C | Expand role classification and contextual synergy scoring across the deck | Large |
| 4 | P2D | Infer archetype and provide explainable deck scores and Commander Bracket estimates | Large |
| 5 | P3A | Collection-aware recommendations from ManaBox or Moxfield CSV | Large |
| 6 | P3A | Optional official rulings alongside card lookup | Small–medium |
| Deferred | P3B | Historical prices | Large |

**Historical pricing decision.** Keep `get_card_prices.include_history` transparent about unavailable history. Moxfield and/or Card Kingdom are theoretical options. No provider has been selected or integrated. Revisit only after confirming authorized access, reuse terms, actual historical coverage and reliable printing/finish matching. Current-price budgeting can proceed independently.

## P2B starting point

The original report was a black-red aggro Commander deck with average mana value 2.9. The planner produced 36 lands, 16 Swamps, 16 Mountains and four generic fixing slots. The [planner](src/tools/suggest-mana-base/planner.ts) adjusts strategy ratios only below 2.5 or above 4 average mana value, then clamps Commander to 36–40. Manual `color_intensity` already works. There is no automatic deck-wide pip analysis. The [deck analyzer](src/tools/analyze-deck-composition.ts) separately reports a 36–38 Commander guideline.

### Suggested implementation order

1. **Make land estimates explainable.** Start in [suggest-mana-base.ts](src/tools/suggest-mana-base.ts), its [types](src/tools/suggest-mana-base/types.ts), planner and [formatter](src/tools/suggest-mana-base/formatter.ts). Evaluate the proposed Karsten-style estimate `31.42 + 3.13 × average spell mana value − 0.28 × cheap draw/ramp count`. Verify the original source and definitions before adoption. Decide how to handle commanders, modal lands, overlapping roles and missing inputs. Keep the current behavior available when inputs are insufficient. Share the resulting estimate with deck analysis.
2. **Calculate colored source needs.** Reuse [deck parsing](src/tools/deck-list.ts), [face helpers](src/utils/card-faces.ts) and [roles](src/utils/card-roles.ts). Weight pips by copies and consider early turns, repeated symbols, hybrid costs and tapped lands. Document manual override precedence. Distinguish sources from slots because a dual can supply two colors but occupies one slot.
3. **Recommend real lands.** Verify identity, legality, availability and price before naming a land. Keep counts balanced, respect singleton exceptions and explain unfilled slots. Retain the verification query. Preserve Brawl and 60-card behavior.
4. **Build current-price budgeting.** Reuse [card lookup and quote freshness](src/services/card-lookup.ts), [batch analysis](src/tools/batch-card-analysis/analyzers.ts) and [alternatives](src/tools/search-alternatives.ts). Multiply by quantity, distinguish exact printings from estimates, show unknown prices separately and calculate savings against comparable quotes. Preserve function, identity and legality when proposing swaps.

### Later phases

- **P2C** — Improve detection of interaction, protection, recursion, graveyard hate, finishers and repeatable engines. Distinguish enablers, payoffs, costs and drawbacks. Rank by mechanical fit before popularity. Preserve explicit tribal and combo searches.
- **P2D** — Use role coverage and strategy to explain consistency, mana, interaction and synergy scores. For Brackets, verify current guidance and data sources first. Surface Game Changers, mass land denial, extra turns and known two-card combos with evidence. Keep bracket estimates separate from legality and deck strength.
- **P3A** — Let players filter to owned cards or see missing quantities and purchases. Keep collection data local where possible. Make rulings optional and account for request limits.

## Regression and verification checklist

Use [Commander examples](tests/commander-context.test.ts), [deckbuilding priorities](tests/deckbuilding-priorities.test.ts), [parser tests](tests/analyze-deck-composition-parser.test.ts), [Brawl mana tests](tests/suggest-mana-base-brawl.test.ts) and [color contracts](tests/color-contract-remediation.test.ts). Add deterministic fixtures for new behavior. Live rankings, counts and prices change.

| Example | Expected behavior |
| --- | --- |
| Ingris Stingerquill | Favor extra combats, team haste and token creation. Crashing Drawbridge can help despite defender. Toughness alone should not suggest prevention. |
| Cheaper Phyrexian Arena alternatives with Ingris | Stay within black-red identity. A draw replacement such as Words of War is insufficient evidence of card draw. |
| Budget black-red removal | Respect the lower of $5 and the caller’s cap. Rank role fit and efficiency ahead of price. |
| Black or red cards that give creatures infect | Test the granting effect when requested. Avoid forcing the source to be a creature. Keep partial interpretation visible. |
| Commander list with 99 active cards and one sideboard card | Warn about 99/100 before land advice. Avoid generic 60% creature advice. |
| P2B acceptance cases | Vary cheap ramp/draw at fixed mana value, skew black versus red pips, test colorless and missing quotes, and verify all recommended land slots sum to the plan. |

Run from the repository root with Node 24 and installed dependencies.

```sh
npm run type-check
npm run lint
npm run build
npm run test:coverage
git diff --check
```

The build compiles and runs Vitest. HTTP integration tests need localhost listeners. Verify changed tools over stdio and HTTP with the compiled server when feasible.

**Last verification before handoff.** P2A.1 passed 960 tests in 54 files with 88.45% statement coverage, plus type checking, lint and live stdio/HTTP checks. After the final three SonarLint refactors, type checking, lint and 155 targeted tests passed. The full suite and SonarLint were not rerun after those refactors. Recheck the baseline before attributing failures to P2B.

## Suggested next prompt

> Read DECKBUILDING-HANDOFF.md and the repository guidance. Start P2B with the Commander land-count estimator and its regression tests. Explain the assumptions in both text and structured results, preserve existing non-Commander behavior, and keep historical pricing deferred.
