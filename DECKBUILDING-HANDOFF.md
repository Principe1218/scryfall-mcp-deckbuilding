# Scryfall MCP deckbuilding handoff

**Original roadmap closed at `b4b03a6`.** All planned features through P3A are on `main`.
Pricing covers current quotes only. See the [stabilization audit](#stabilization-audit) and [deck review](README.md#deck-review).

Start with [AGENTS.md](AGENTS.md), [REPOSITORY.md](REPOSITORY.md) and the applicable files in [agent-rules](.agent-standards/agent-rules/). Check `git status -sb` and recent commits. The [README](README.md#commander-context) describes the current user-facing contracts. Read [SCRYFALL_COMPLIANCE.md](SCRYFALL_COMPLIANCE.md) before changing upstream requests.

## Completed work

| Phase | Commits | What is in place |
| --- | --- | --- |
| P1 | `78b152b`, `e9e22d4` | More accurate deck and mana analysis, shared role detection, key-card reasons, legality and identity filtering, role-aware alternatives and diversified synergy searches. |
| P2A | `ebe1f8e` | Arena, Moxfield, Archidekt and plain-text imports, multiple commanders, five preserved sections, tags, printing details and line diagnostics. All 15 tools advertise output schemas and return structured results alongside text on success. |
| P2A.1 | `f1d61b3` | Shared Commander context across four suggestion tools, identity-safe alternatives, budget staple ranking, removal tags, attack-trigger support, Commander size warnings and role benchmarks, fuzzy lookup disclosure and bounded Oracle query fallback. Includes the subsequent SonarLint refactors. |
| P2B | `1bfd24b`, `fe27c64`, `12db659` | Commander land estimates, colored sources, casting simulations and budgeted named lands. |
| P2B | `b6a40b0` | Current deck cost, missing quotes, budget limits and swaps with estimated savings. |
| P2C | `c56d764` | Expanded card roles and contextual synergy scoring with partner evidence. |
| P2D | `4308a59` | Archetype inference, explained strength, consistency, mana, interaction and synergy scores, and Commander bracket estimates. |
| P3A | `e4c4903` | ManaBox and Moxfield collection matching, owned-only filters and missing-copy purchase lists. |
| P3A | `08b3fb0` | Optional official rulings with caching and rate-limit handling. |

### P4 deck review

The five tools in [deck-review](src/tools/deck-review/index.ts) add legality checks, opt-in Commander Spellbook lookup, bracket screening, protected cuts and revision comparisons. The [behavior tests](tests/deck-review.test.ts) use synthetic data. Keep Spellbook calls user-initiated and separate from local bracket estimates. Check both independent and combined additions. Pass extra combo pieces through `keep`.

### Contracts to preserve

- Only commanders and mainboard cards count toward composition. Keep sideboard, companion and maybeboard rows available. Distinguish missing cards from missing prices. Incomplete card resolution suppresses recommendations.
- Use either `commander` or `commander_names`. Commander suggestions validate leaders and pairs and derive combined colors in WUBRG order. Explicit colors can narrow the identity.
- Commander alternatives require all leaders. Protect each across printings and preserve both query and local identity checks. Uncertain designations suppress role swaps.
- Keep `content` and `structuredContent` consistent. Update [output schemas](src/types/tool-outputs.ts) and [SDK contract tests](tests/structured-results.test.ts) together. Tool errors use `isError`. Empty successful searches remain valid.
- The current role and synergy logic is heuristic. Commander ranges are guidelines. Synergy candidates are unverified. Spellbook results identify catalog matches with prerequisites. A successful query test only confirms a result count.

## Stabilization audit

### Input validation and MCP contracts — resolved

The first pass at `b4b03a6` identified three issues. The [SDK regression suite](tests/structured-results.test.ts)
now checks the following behavior against all 20 tools in [the registry](src/server.ts).

- Invalid batch formats, including false, zero, null and blank strings, fail before card lookup.
  The client receives a tool error without structured content and can continue using the session.
- Omitting `arguments` is equivalent to passing `{}`. Only `random_card` and `search_sets` accept both.
- All top-level inputs reject explicit null and a sample wrong type. Enum checks cover unknown
  strings, blanks, false and zero. Numeric checks cover advertised bounds and fractional integer inputs.
  Omit optional fields to use defaults.

The test checks the example names against `listTools()` and uses synthetic Scryfall responses.
Compiled stdio and loopback HTTP checks each exercised one invalid call per tool followed by a successful
local rules lookup. No live Scryfall requests were needed.

### Commander stabilization

[Commander tests](tests/commander-rules.test.ts) cover eligibility, partner combinations and protected targets.
SDK fixtures cover nested inputs, partial results, missing quotes and throttling. A synthetic 100-card list
uses two collection batches (75 and 25) and no additional requests when reordered on a warm cache.
Compiled stdio and in-memory HTTP both recovered after a missing-commander error.
Run the complete suite with localhost listeners in CI. These checks used no live Scryfall calls.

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

**Earlier baseline before Commander stabilization.** Node 24 type checking, lint, TypeScript compilation and `npm run test:coverage`
passed. All 1,102 tests passed across 62 files with 90.45% statement coverage.
