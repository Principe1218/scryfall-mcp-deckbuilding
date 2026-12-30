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
- In Commander, alternatives fall back to the target’s identity when no deck context is given. Other formats remain unrestricted unless colors are supplied. Preserve both search filters and local identity checks.
- Keep `content` and `structuredContent` consistent. Update [output schemas](src/types/tool-outputs.ts) and [SDK contract tests](tests/structured-results.test.ts) together. Tool errors use `isError`. Empty successful searches remain valid.
- The current role and synergy logic is heuristic. Commander ranges are guidelines. Combo candidates are unverified. A successful query test only confirms a result count.

## Stabilization audit

The first pass at `b4b03a6` covered all 15 tools registered in [server.ts](src/server.ts).
The [SDK suite](tests/structured-results.test.ts) checks successful calls and tool errors for every tool,
plus selected empty results. A separate one-off probe used the compiled server, the SDK's in-memory
transport and synthetic Scryfall responses. Each tool returned nonempty text and schema-valid structured
content for one representative request. This checks response shape. Card accuracy and agreement between
text and structured values still need review.

The probe changed one top-level field at a time in a valid request. It tried a wrong type
(`{}`, or a string for object fields), explicit `null`, an unknown string for enums and one above
each numeric maximum. All 30 invalid enum strings and all 11 over-limit values produced tool errors.
Of 109 fields, five accepted the wrong type. Of 109 null cases, 18 succeeded and one caused an SDK error.
The table lists only exceptions. A dash means no exception in that column.

| Tool | Wrong type accepted | Explicit null accepted or failed at SDK |
| --- | --- | --- |
| `search_cards` | — | — |
| `show_card_search` | — | `limit` |
| `get_card` | — | — |
| `get_card_prices` | — | — |
| `random_card` | — | — |
| `search_sets` | — | — |
| `query_rules` | — | `section`, `exact_match` |
| `build_scryfall_query` | — | — |
| `validate_brawl_commander` | — | — |
| `batch_card_analysis` | `currency` | `format` (SDK error), `currency`, `include_suggestions` |
| `search_format_staples` | `tier` | `tier`, `role` |
| `search_alternatives` | — | `format`, `preserve_function` |
| `find_synergistic_cards` | — | `synergy_type`, `format`, `exclude_colors`, `include_lands`, `arena_only` |
| `analyze_deck_composition` | `strategy` | `format`, `strategy` |
| `suggest_mana_base` | `strategy`, `budget` | `strategy`, `budget` |

### Open findings

1. **Batch analysis can return invalid structured output.** Call `batch_card_analysis` with
   `{"card_list":["Lightning Bolt"],"analysis_type":"prices","format":false}`.
   The [validator](src/tools/batch-card-analysis.ts) skips falsy values and echoes the supplied format.
   The SDK rejects the result with `-32602` because `data/format` must be a string. Zero and null also
   reproduce this. Reject invalid formats before lookup with `isError: true` and no structured content.
2. **Two tools fail when arguments are omitted.** Compare `client.callTool({ name: "random_card" })`
   with the same call including `arguments: {}`. Repeat for `search_sets`. Both tools accept the empty
   object but reject omitted arguments. [Dispatch](src/server.ts) passes undefined to object validators.
   Test both forms and preserve missing-required-input errors for the other tools.
3. **Invalid options silently select defaults.** For example, `batch_card_analysis` uses USD for
   `currency: {}`, and `suggest_mana_base` uses moderate pricing for `budget: {}`. Check each field
   in the table against existing caller expectations before tightening validation. Keep documented
   defaults for omitted values and preserve valid case and whitespace normalization.

### Next checks

- Turn the reproductions into permanent SDK regression tests before fixing the validators. Check that
  the tested tool names match `listTools()` so a new tool cannot silently escape coverage.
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

**Audit baseline at `b4b03a6`.** Node 24 type checking, lint, TypeScript compilation and
`npm run test:coverage` passed. All 1,100 tests passed across 62 files with 90.08% statement coverage.
The one-off audit probes are separate from those totals. The findings above remain open.
