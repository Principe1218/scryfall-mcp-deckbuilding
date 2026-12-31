# Scryfall MCP deckbuilding handoff

**Original roadmap closed at `b4b03a6`.** All planned features through P3A are on `main`.
Pricing covers current quotes only. The [stabilization audit](#open-findings) is in progress.

Start with [AGENTS.md](AGENTS.md), [REPOSITORY.md](REPOSITORY.md) and the applicable files in [agent-rules](agent-rules/). Check `git status -sb` and recent commits. The [README](README.md#commander-context) describes the current user-facing contracts. Read [SCRYFALL_COMPLIANCE.md](SCRYFALL_COMPLIANCE.md) before changing upstream requests.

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

### Contracts to preserve

- Only commanders and mainboard cards count toward composition. Keep sideboard, companion and maybeboard rows available. Distinguish missing cards from missing prices. Incomplete card resolution suppresses recommendations.
- A single exact `commander` supplies identity and defaults the format to Commander. This does not certify eligibility. Partner lists parse correctly, but suggestion tools need the combined identity supplied explicitly without a commander.
- Commander alternatives require `commander` or `commander_names`. For partners pass both exact names and combined colors. Names alone use the target’s color identity. Other formats remain unrestricted unless colors are supplied. Preserve both search filters and local identity checks.
- Keep `content` and `structuredContent` consistent. Update [output schemas](src/types/tool-outputs.ts) and [SDK contract tests](tests/structured-results.test.ts) together. Tool errors use `isError`. Empty successful searches remain valid.
- The current role and synergy logic is heuristic. Commander ranges are guidelines. Combo candidates are unverified. A successful query test only confirms a result count.

## Stabilization audit

### Input validation and MCP contracts — resolved

The first pass at `b4b03a6` identified three issues. The [SDK regression suite](tests/structured-results.test.ts)
now checks the following behavior against all 15 tools in [the registry](src/server.ts).

- Invalid batch formats, including false, zero, null and blank strings, fail before card lookup.
  The client receives a tool error without structured content and can continue using the session.
- Omitting `arguments` is equivalent to passing `{}`. Only `random_card` and `search_sets` accept both.
- All 109 top-level inputs reject explicit null and a sample wrong type. Enum checks cover unknown
  strings, blanks, false and zero. Numeric checks cover advertised bounds and fractional integer inputs.
  Omit optional fields to use defaults.

The test checks the example names against `listTools()` and uses synthetic Scryfall responses.
Compiled stdio and loopback HTTP checks each exercised one invalid call per tool followed by a successful
local rules lookup. No live Scryfall requests were needed.

### Next checks

- Compare text and structured values for partial results, missing quotes, empty searches, throttling
  and incomplete decks. Check nested objects and arrays separately from the top-level probes.
- Exercise representative Commander, Brawl and 60-card lists. Verify the examples below, then check
  request counts, cache reuse and behavior over stdio and HTTP. No live Scryfall calls were made in this pass.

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

**Validation pass.** Node 24 type checking, lint, TypeScript compilation and `npm run test:coverage`
passed. All 1,102 tests passed across 62 files with 90.45% statement coverage.
