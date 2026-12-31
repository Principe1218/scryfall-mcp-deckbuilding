# Scryfall MCP Server

Scryfall-backed MCP server for Magic: The Gathering search, rules lookup, pricing, set discovery, and deckbuilding workflows.

The project currently supports:

- `stdio` as the primary transport for local MCP clients
- local-first Streamable HTTP via `src/http.ts`
- 20 MCP tools, 3 resources, and 2 prompts

## What It Exposes

### Tools

- `search_cards`: Run Scryfall card searches with paging, sorting, and optional price filtering.
- `get_card`: Fetch one card by name, set/collector number, or Scryfall ID, with optional official rulings.
- `get_card_prices`: Return price data with optional format context and alternatives.
- `random_card`: Get a random card with optional filters.
- `search_sets`: Search and filter Magic sets.
- `query_rules`: Search the local comprehensive rules file with context.
- `build_scryfall_query`: Convert natural language into an explainable Scryfall query.
- `search_format_staples`: Rank format-legal candidates by role, versatility and mana efficiency. The results are heuristics without tournament metagame data.
- `search_alternatives`: Find candidates by Oracle role, card type, mana value and price. Cheaper candidates cost at most 80% of the target price. Upgrade candidates cost at least 120%. Caller-supplied price bounds can narrow either search. Both comparisons require a target USD price. Verify that a candidate fills the intended role before treating it as a functional replacement.
- `find_synergistic_cards`: Find synergy pieces for a card, theme, or archetype. Combo mode checks complementary effects on a pair of cards. Only Commander, Brawl, and Standard Brawl infer color identity from the focus card. Set `color_identity` explicitly to override or constrain any search.
- `batch_card_analysis`: Analyze multiple cards for legality, prices, synergy, or composition. Legality suggestions account for restricted-card copy limits. Price categories use the selected currency.
- `validate_brawl_commander`: Check Brawl and Standard Brawl commander eligibility, format legality, and Arena availability. Arena availability is checked across printings of the same Oracle card. Eligible types include legendary Vehicles and legendary Spacecraft with a power/toughness box.
- `analyze_deck_composition`: Evaluate deck lists for curve, colors, structural issues and likely key cards.
- `suggest_mana_base`: Recommend land counts and fixing packages from color requirements.
- `show_card_search`: Render a ChatGPT Apps widget for visual Scryfall card search results.
- `validate_deck_legality` checks the deck, command zone and sideboard against the format.
- `find_deck_combos` checks a deck against Commander Spellbook with the user's consent.
- `filter_commander_additions` screens proposed changes against a target bracket.
- `suggest_deck_cuts` ranks potential cuts while protecting leaders and essential cards.
- `compare_decks` reports card changes and differences in cost, mana, scores and bracket.

### Structured results

All 20 tools advertise `outputSchema` through `tools/list` and return `structuredContent` alongside text on success. Check `isError` first. A valid search with no matches returns an empty list.

Omit optional inputs to use their defaults. Explicit `null`, invalid types and blank enum values return a tool error without `structuredContent`. For `random_card` and `search_sets`, omitting `arguments` is equivalent to passing `{}`. Other tools require at least one input.

The six deckbuilding tools expose `warnings` and `recommendations` as string arrays. For candidate searches, recommendations are the displayed card names in order. The corresponding `cards` include printing identifiers, inferred `roles` and Oracle text. Use `id` to look up the exact printing and `oracle_id` to group editions when available. Synergy candidates include their search query and supporting evidence. Mana plans include a `verification_query` for `search_cards` and grouped land recommendations with counts and reasons.

- `search_cards` also accepts `format: "json"` to serialize the same object into text. Use `include_multilingual: true` and `unique: "prints"` together to see localized printings. Card results include Scryfall `id`, `scryfall_uri`, `set`, `collector_number`, `lang`, and, when supplied, `oracle_id` and `printed_name`. The structured `legalities` map preserves banned and unavailable statuses. Human-readable lists of playable formats include legal and restricted entries.
- `get_card` accepts 3–8 alphanumeric characters in `set`. For an exact printing, pass a Scryfall ID or a set and collector number such as `plg25/1`. A selected face retains its printing ID. The default view includes both faces’ text and printed costs when present. A name that differs from the returned name, printed name and face names is flagged with `fuzzy: true` and a match notice.
- `build_scryfall_query` reports `generated`, `partial`, or `unrecognized` in `status`. Review `unmatched` before using a partial interpretation. The `tested` flag records whether Scryfall returned a result count.

### Resources

- `card-database://bulk`: First page of the cached Oracle snapshot.
- `set-database://all`: Cached set list snapshot.
- `ui://widget/card-search.html`: ChatGPT Apps widget template for `show_card_search`.

#### Reading a complete Oracle snapshot

Read `card-database://bulk` with MCP `resources/read`. Small snapshots still return the complete `data` array in one response. Larger snapshots return up to 250 cards and 512 KiB of serialized card data per page, before MCP framing. `total_cards` counts the whole snapshot.

While `has_more` is true, read the exact URI in `next_page` and append that page’s `data` in order. Each page gives its one-based `page`, `page_count`, `snapshot_id`, and Scryfall `updated_at`. An expired link means you should discard the partial result and restart at the root URI. Compare the assembled count with `total_cards`. A single card larger than the page limit produces an explicit error.

### Prompts

- `analyze_card`
- `build_deck`

## Transports

Run `npm run build` after changing the source and before using `npm start`, `npm run start:http`, or an MCP client configured to run `dist/index.js`. Restart an already connected server to load the new build. The development commands below run TypeScript directly.

### STDIO

Recommended for Claude Desktop, Codex, MCP Inspector, and most local MCP clients.

```bash
npm run dev
```

```bash
npm start
```

### Northflank with WorkOS OAuth 2.1

Follow the [Northflank deployment guide](NORTHFLANK.md) to run the Node.js 24
gateway and the private Streamable HTTP server in one container. Use
`Dockerfile.northflank` for this deployment. The default Dockerfile and stdio
entrypoint remain available for tunnel deployments.

### Streamable HTTP

Available as a separate entrypoint for local or explicitly controlled environments.

```bash
npm run dev:http
```

```bash
npm run start:http
```

For local MCP testing:

```bash
npm run dev:http:local
npm run smoke:http
```

The smoke test checks `/health`, performs MCP `initialize`, sends `notifications/initialized`, and verifies `tools/list`.
It also calls `validate_brawl_commander` and `search_cards`, then closes its MCP session, including when a check fails.

HTTP requests retain a default 1 MiB body limit (`HTTP_MAX_BODY_BYTES`). Before SDK
or tool validation, the HTTP entrypoint also rejects request JSON containing more
than 10,000 array elements and object keys in total. This applies across the whole
request, including batches; SDK 1.32.2 additionally caps batches at 100 messages.
The structural guard is iterative and applies to this project's low-level `Server`
handlers; it does not rely on the opt-in `McpServer.maxToolInputElements` option.

Current HTTP behavior:

- binds to `127.0.0.1` by default
- serves `POST|GET|DELETE` on `/mcp`
- serves `GET /health`
- rejects non-loopback `Origin` headers by default unless `HTTP_ALLOWED_ORIGINS` is set
- requires both `HTTP_AUTH_TOKEN` and `HTTP_TRUST_PROXY_TLS=true` for non-loopback bindings and for requests with public hosts or forwarding headers, including requests to a loopback listener
- limits active and initializing sessions with `HTTP_MAX_SESSIONS` (default `100`)

Keep the default listener local. A proxy can rewrite the host and strip forwarding headers. The server cannot distinguish that traffic from local requests.

### ChatGPT App Development

Do **not** publish the unauthenticated local listener through a tunnel. Anyone able to reach it could start sessions and consume your Scryfall request budget. HTTPS alone leaves that access open.

For remote testing, place an authenticating HTTPS gateway in front of the private listener. The standalone HTTP listener accepts a single static bearer token and does not implement an OAuth flow. Follow the [ChatGPT authentication guide](https://developers.openai.com/apps-sdk/build/auth) to authenticate and authorize callers at the gateway.

1. Set a private, randomly generated `HTTP_AUTH_TOKEN` on the server and set `HTTP_TRUST_PROXY_TLS=true` only after configuring TLS on the gateway. The flag records your assertion. It does not enable TLS.
2. Keep the upstream port private. The gateway must reject unauthorized callers before forwarding, replace the upstream Authorization header with `Bearer <HTTP_AUTH_TOKEN>` only for authorized requests, and keep `/health` private. Keep that server token out of URLs, widgets, and client-facing code.
3. Verify that anonymous requests cannot initialize MCP or read health information. Connect the gateway’s HTTPS `/mcp` URL using [ChatGPT Developer Mode](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt). Refresh the app after changing tool descriptors, widget resources, or metadata.

The current ChatGPT-facing widget is `show_card_search`, which returns concise `structuredContent` for the model and renders `ui://widget/card-search.html` in ChatGPT. The widget is read-only against Scryfall, uses Scryfall image URLs, and keeps its CSP resource allowlist limited to `https://cards.scryfall.io`. If a follow-up search fails, the widget displays the error so you can correct the query or retry.

## Setup

### Prerequisites

- Node.js `^20.19.0`, `^22.13.0`, or `>=24.0.0`
- npm

### Install

Use Git with SHA-256 support. For an existing checkout, review `.gitmodules` and run
`git submodule update --init --checkout -- .agent-standards` before starting Codex
and after pulling a new submodule revision. The root `AGENTS.md` points to the
local project guide in `REPOSITORY.md` and the shared instructions in `.agent-standards/`.

```bash
git clone --recurse-submodules https://github.com/Principe1218/scryfall-mcp-deckbuilding.git scryfall-mcp-deckbuilding
cd scryfall-mcp-deckbuilding
npm install
cp .env.example .env
```

The documented `npm run dev*`, `npm start`, and `npm run inspector` commands preload `.env`. Explicit process environment variables take precedence over values in that file. MCP clients that launch `dist/index.js` directly should provide overrides through their own `env` configuration.

### Validate

```bash
npm run lint
npm run type-check
npm test
npm run test:coverage
```

Lint rejects warnings. Tests capture application warning, error, and fatal logs;
failure-path tests declare expected diagnostics with `expectLog` from
`tests/helpers/expected-logs.ts`. Missing or unexpected diagnostics fail the test.

### Build

```bash
npm run build
```

## Common Commands

```bash
npm run dev
npm run dev:http
npm start
npm run start:http
npm test
npm run test:watch
npm run test:ui
npm run test:coverage
npm run lint
npm run lint:fix
npm run type-check
npm run inspector
```

## Configuration

See [.env.example](./.env.example) for the canonical values. The main variables in active use are:

- `SCRYFALL_USER_AGENT`
- `RATE_LIMIT_MS`
- `RATE_LIMIT_QUEUE_MAX`
- `SCRYFALL_TIMEOUT_MS`
- `CACHE_MAX_SIZE`
- `CACHE_MAX_MEMORY_MB`
- `LOG_LEVEL`
- `NODE_ENV`
- `HEALTHCHECK_DEEP`
- `HTTP_HOST`
- `HTTP_PORT`
- `HTTP_MCP_PATH`
- `HTTP_HEALTH_PATH`
- `HTTP_MAX_BODY_BYTES`
- `HTTP_SESSION_IDLE_MS`
- `HTTP_SESSION_CLEANUP_INTERVAL_MS`
- `HTTP_ALLOWED_ORIGINS`
- `HTTP_AUTH_TOKEN`
- `HTTP_TRUST_PROXY_TLS`
- `HTTP_MAX_SESSIONS`

Operational notes:

- Page numbers, result limits, `query_rules.context_lines` and `suggest_mana_base.deck_size` require whole numbers within the tool's published bounds. Omit an optional count to use its default.
- `search_cards` shares cached and pending Scryfall pages across different page sizes. For example, the first eight 20-card pages fit in one upstream page. Each caller receives only its requested results.
- `query_rules` accepts up to 2,000 characters and 32 distinct words. Flexible search recognizes questions such as “What does flying do?” and “How does first strike work?” It prioritizes matching headings and subrules, accepts `702.9a.`, and keeps `702.9` separate from `702.90`. Other searches require each term and support symbols such as `+1/+1` and `{T}`. Use `exact_match: true` for literal phrases. Numeric section filters search the numbered rules body. Results include the bundled rules’ effective date and up to ten matches with context. Scans yield periodically to support cancellation.
- Search price bounds apply to the complete query, including all `OR` branches. Search inputs support mana-symbol braces, split-card separators, Unicode names, and the Scryfall self-reference operator (`o:~`). Tabs and line breaks can separate query terms. A first-page Scryfall search returning `404/not_found` produces a successful empty list for search consumers.
- `build_scryfall_query` keeps the primary query and the `search_cards` example aligned. `optimize_for` prioritizes optional suggestions. Broader and narrower searches are labeled alternatives. Structured `format` and `price_budget` filters apply to every suggestion. `max_results` is an integer from 1 through 175 and sets the example's page size. It can trigger a narrower suggestion without changing primary eligibility.
- Query testing is off by default. With `test_query: true`, the tool tests a recognized primary query and at most one visible alternative after zero or unusually many matches. Counts and unavailable verification are reported separately. Set `include_alternatives: false` to test only the primary query. Parsing confidence is a heuristic about interpretation.
- A partial interpretation names unrecognized words. For recognized fallback terms such as “infect” and “ninjutsu”, the tool can test an approximate Oracle text search with `test_query: true`. “Black or red cards that give creatures infect” searches for granting language without forcing the source to be a creature. Check `tested` and `total_cards`. Other unmapped terms skip automatic testing. Unsupported exclusions or ambiguous alternatives such as “red creatures or blue instants” ask for clarification. Use `search_cards` with explicit grouping for those requests.
- “Green creature spells under $5” becomes `c:g t:creature is:spell usd<5`. “Permanent spells” combines `is:spell` with `is:permanent`, which includes battles. The counterspell role in `search_format_staples` uses Scryfall’s `function:counterspell` tag.
- “Non-legendary creatures” excludes `t:legendary`. “Mono-red or mono-blue” means `(c=r OR c=u)`. “Mana value between 2 and 4” includes both endpoints. “Power 3+” means `pow>=3`.
- Numeric price constraints require monetary context such as `$`, `€`, `tix` or `price`. “Under” and “over” are strict. “At most” and “at least” include the boundary. “Between $20 and $5” covers $5 through $20. Qualitative terms such as “budget” use an estimated threshold when no amount is given.
- Numeric mana requests such as “mana value at most 3” use `cmc<=3`. A specific cost such as “mana cost {2}{U}” uses `mana=2U`. Use `search_cards` directly for alternative mana costs such as `(mana=2U OR mana=3U)`, complex mana symbols or nested Boolean criteria. Colors support whole words, exclusions, exact colors, alternatives and multicolor requests.
- Use “Modern and Legacy” for legality in both formats, “Modern or Legacy” for either, and “Standard Brawl” for `standardbrawl`. Put optional preferences last, for example “blue creatures, preferably under $3”. Archetype hints guide suggestions when explicit filters exist. Conflicting bounds or ambiguous format combinations return a diagnostic before searching.
- “Flying or trample” matches either [keyword ability](https://scryfall.com/docs/syntax#oracle). “No flying” becomes `-kw:flying`, so a card can still mention flying in its text. For text searches, use `search_cards` with `o:flying`. In “Modern or Legacy, preferably Standard or Pioneer”, the preferred suggestion requires legality in at least one format from each pair. Explicit price bounds take precedence over qualitative descriptions such as “cheap”.
- In “power 4 and toughness at least 1 and at most 3”, both bounds apply to toughness. “Power 3 and under” includes 3. “Power at least 3, $5 or less” keeps both the power minimum and the price ceiling. “Without instants or sorceries” excludes both types.
- With `format: "modern"`, “cards, preferably blue” searches for Modern-legal cards and suggests a blue subset. A structured `price_budget` can also supply the required filter.
- `search_format_staples` samples up to 175 matching cards for `top`, `competitive` and `budget`. Commander uses EDHREC order. Other formats sample newest printings first, which can miss older staples. Role fit comes first. Top then favors the number of recognized effects, while competitive prefers cheaper casting costs. Neither uses a price floor. Budget caps prices at $5 and ranks by role fit, mana efficiency and versatility. Commander popularity breaks ties before price. Removal uses `otag:removal` alongside Oracle clauses. Fringe sorts by name. An explicit `max_price` can narrow any tier.
- `search_alternatives` defaults to `preserve_function: true`. The tool searches for a recognized primary effect and checks the returned Oracle text. Targeted removal must share a target type. More shared roles and closer mana values rank higher within the sample. Unrecognized effects fall back to type and mana value with a warning. Check timing, color requirements and extra costs before swapping cards. Set `preserve_function: false` to drop the role, type and mana-value constraints.
- `analyze_deck_composition` highlights up to eight nonland cards. Entries under a `Commander` header come first. Other signals include distinct supporting cards, win conditions, potential repeatable draw, role coverage, early creatures in aggro decks and copy count. The report gives reasons and combines printings of the same Oracle card. Rarity and price do not affect selection.
- For example, pass `{"focus_card":"Sanguine Bond","format":"commander","synergy_type":"combo"}` to `find_synergistic_cards`. Combo mode searches both directions for life gain and life loss, sacrifice and recurring creatures, sacrifice and death-triggered tokens, tap mana and untap effects, or library depletion and empty-library wins. It checks candidate text against the complementary pattern. It does not verify repeatability, costs, timing or a complete combo. Unsupported cards receive an explicit message without generic theme results.
- `find_synergistic_cards` counts eligible cards once across printings, excludes the focus card, and groups results by the search that found them. It samples up to three distinct queries before stopping on a full result set (one for a limit of one, two for two). For default, mechanic and archetype searches with a resolved focus, complementary effects rank first within the sample. Ties favor one result per productive query before second choices. Explicit tribal, keyword, theme and combo searches retain their query order. It tries up to 15 primary queries and, for a theme with no eligible matches, up to 6 fallback queries. With `synergy_type: "theme"`, a fuzzy match to a different card name cannot set the deck’s colors. It contributes Oracle-derived queries only if the requested theme has no eligible hits. An explicit `color_identity` takes precedence.
- Deck composition includes the Arena Deck and Commander sections and skips Sideboard and Companion. Each card contributes to every applicable type in the breakdown. Land advice counts each card once if its front is a land or it has a playable modal land back. Transforming into a land does not count as a land drop. Curve advice uses the nonland average mana value. Displayed curves include lands, and batch analysis groups all mana values of seven or more into one `7+` bucket.
- Synergy searches examine Oracle text across faces and show the query behind each candidate. Extra upkeeps can repeat drawbacks. Check the conditions and timing before using a suggestion. An unsupported pattern, a failed search, and a search with no results have distinct messages.
- Batch composition counts each nonland card once on the mana curve and reports color symbols across printed costs. For a modal double-faced card these include both alternatives. The symbol count can exceed the mana required for one cast. Reversible printings repeat one card’s characteristics, so the tool counts their cost once.
- Brawl guidance uses `f:brawl game:arena` for 100 cards or `f:standardbrawl game:arena` for 60 cards. For a commander with no colors in its identity, see the basic-land exception in `query_rules` under `903.12e`. Standard mana suggestions reserve slots for fixing and supply a color- and format-filtered search so players can check the current card pool.
- Scryfall API calls are globally serialized by the shared rate limiter. Batch tools may schedule multiple local lookups, but upstream Scryfall request completion remains one-at-a-time by design.
- The minimum interval between request starts is 100 ms for general API endpoints and 500 ms for `/cards/search`, `/cards/named`, `/cards/random`, and `/cards/collection`. Set `RATE_LIMIT_MS` higher to slow requests further.
- HTTP 429 responses stop pending lookups for that batch. Other callers keep their shared lookups. The server honors the throttle window before starting another request and leaves retries to the caller.
- After a 429, the shared API queue waits at least 30 seconds. A longer `Retry-After` in seconds or HTTP-date form extends the wait, including on a non-JSON error response.
- `card-database://bulk` checks for updates daily. Snapshots can remain available for up to 48 hours after a successful build or revalidation, subject to cache capacity. Rebuilds stream to a temporary file. Snapshots that exceed the cache budget stay on disk with the same expiry. MCP reads use the page index built during streaming.
- The server reads `jsonl_download_uri` from Oracle Cards metadata, decompresses the gzip stream, and parses one card per line. Invalid or truncated archives cannot replace a complete snapshot. Older JSON array downloads remain supported.
- Set snapshots refresh weekly. The serialized snapshot and its underlying set data can remain available for up to four weeks, subject to cache capacity. Reconstructing the response from retained data preserves its original timestamp.
- When a scheduled set or bulk refresh fails, reads can serve a retained snapshot. The next read after five minutes retries the refresh.
- Concurrent set-cache misses share one upstream fetch while applying each caller's filters separately. Set searches reject impossible dates. `released_after` and `released_before` both exclude the specified date.
- Card detail output includes Scryfall source links and artist attribution when available. Consumers that render Scryfall image URLs should preserve copyright, artist, and source context and should not crop, distort, recolor, watermark, or imply ownership of card images.
- Non-English `get_card` lookups use Scryfall language codes, including `zhs`, `zht`, and `grc`, with its localized set/collector endpoint. Name and UUID lookups first resolve a printing, then request that printing in the selected language; unavailable translations return a lookup error.
- `get_card_prices`, alternative targets, batch pricing, budget suggestions and deck cost advice share six-hour price lookups. Quotes identify the printing and the server retrieval time where available. Search pages have a separate 30-minute lifetime. Card details retain their 24-hour cache, but stale prices are omitted from details and prompts after six hours.
- When requested price comparisons fail, `get_card_prices` retains the base price and identifies unavailable comparison categories. A throttled comparison stops further comparison requests and includes available retry guidance.
- Batch and deck analysis resolve names exactly first. Both disclose substitutions after a confirmed exact miss. Lists with more than four unique entries use Scryfall collections for uncached names in groups of up to 75. More than four set/collector identifiers also qualify for batching. UUIDs, small printing groups and unaccounted responses use individual lookups. Explicit printing misses never trigger fuzzy lookup. Duplicate copies still count toward totals. Deck lists are bounded to 64 KiB, 100 distinct name and printing combinations, 10,000 total cards, and 1,000 copies per entry.
- Batch and deck mana curves exclude front-face lands and include zero-cost spells and spells with modal land backs. Format-specific batch legality reports name the cards in each banned, restricted, and not-legal group.
- `analyze_deck_composition` uses Commander guidelines for Commander and the mana planner’s land estimate with the measured average nonland mana value for other formats. Unknown and tribal strategies use midrange ratios. Lists shorter than 40 cards use the format’s default deck size. The analyzer suggests changes when the count differs by more than two lands.
- In `analyze_deck_composition`, `1 Lightning Bolt (LEA) 161` requests that exact printing. Different editions are priced separately, and a missing printing remains unresolved. A name that disagrees with the requested printing produces a validation error. The report identifies name-based estimates and unavailable nonfoil USD prices.
- Cancelling an MCP tool, prompt, or resource read stops its queued Scryfall work. A lookup or resource read shared with another active caller continues until that caller completes or cancels. Bulk resource cancellation stops the stream and cleans up the incomplete snapshot; shutdown waits for active bulk rebuild cleanup.
- The stdio server shuts down when its client closes input. Malformed HTTP URLs or Host headers return HTTP 400 without terminating the server.
- Prompt validation errors use the MCP invalid-parameters error code. `analyze_card` preserves the requested format’s status, including restricted, banned, illegal and unknown cards. `build_deck` reports the card's `banned` or `not_legal` status and identifies formats with no legality information. Upstream prompt errors include safe status or retry information.
- `suggest_mana_base` defaults to 100 cards for Commander and Brawl and 60 for Standard Brawl and the other supported formats. You can supply `deck_size` explicitly. The tool returns heuristic land counts and cycle categories. Verify individual cards for legality and color compatibility. All allocated slots are included, with a generic fixing category when no specific cycle is available. Use `special_requirements: ["utility_lands"]` to reserve about 5% of land slots from basics while preserving fixing. Other special requirements are unsupported.
- Deck-scale tools may return partial analysis or an explicit retry-after message when Scryfall throttles the underlying card lookups.
- An in-flight MCP POST keeps its session alive. The idle interval (`HTTP_SESSION_IDLE_MS`) starts again when the last POST finishes. A standalone GET event stream can expire after this interval. Cleanup checks run every `HTTP_SESSION_CLEANUP_INTERVAL_MS`.
- Requests with expired or unknown HTTP session IDs return 404; clients recover by initializing a new session without the old ID. Requests missing a required session ID return 400.
- Protect remote access at an authenticating HTTPS gateway, including when forwarding to loopback. Browser origin allowlists do not authenticate callers. See [ChatGPT App Development](#chatgpt-app-development).
- `GET /health` is a readiness check: it returns HTTP 503 when a required service is degraded, including while the Scryfall circuit breaker is open.

Example local HTTP startup:

```bash
HTTP_HOST=127.0.0.1 HTTP_PORT=3000 npm run start:http
```

## Example Tool Calls

### `get_card` with official rulings

```json
{
  "identifier": "Thassa's Oracle",
  "include_rulings": true,
  "include_image": false
}
```

By default `get_card` omits rulings and makes no rulings request. When enabled, the tool checks the resolved printing, including when a face or translation is selected. It returns dated Wizards of the Coast entries (`source: "wotc"`) in text and `structuredContent.rulings.entries`. Scryfall editorial notes are excluded. The rulings apply to the card as a whole. Check the returned name if the match was fuzzy.

| `rulings.status` | Meaning |
| --- | --- |
| `complete` | The list was checked. An empty array means no official rulings were listed. |
| `partial` | Scryfall indicated more pages. Only the first was checked. |
| `rate_limited` | Card details remain available. Respect `retry_after_seconds` when provided. |
| `unavailable` | The rulings request failed or returned invalid data. Card details remain available. |

A cache miss costs at most one extra request. Results include the [Scryfall rulings](https://scryfall.com/docs/api/rulings) API link on success. The server caches successful pages for 24 hours per printing, including empty lists. Concurrent lookups share the request. During a shared cooldown the server can use cached rulings and skips uncached ones.

### `build_scryfall_query`

```json
{
  "natural_query": "blue counterspells under $20 for modern",
  "optimize_for": "precision"
}
```

### `search_cards`

```json
{
  "query": "c:r t:instant mv=1",
  "limit": 10,
  "order": "name"
}
```

### `search_sets`

```json
{
  "type": "expansion",
  "released_after": "2020-01-01"
}
```

### `find_synergistic_cards`

```json
{
  "focus_card": "Obeka, Splitter of Seconds",
  "synergy_type": "theme",
  "format": "commander",
  "color_identity": "UBR",
  "limit": 12
}
```

For commander-like workflows, pass `color_identity` when the focus is a theme rather than a resolvable card. When the focus resolves to a card, the tool infers that card's color identity and filters final results by requested legality, Arena availability, and color identity.

### `analyze_deck_composition`

```json
{
  "deck_list": "4 Lightning Bolt\n4 Monastery Swiftspear\n20 Mountain",
  "format": "modern",
  "strategy": "aggro"
}
```

The example connects Lightning Bolt to Monastery Swiftspear through prowess. Four copies of each still form one distinct pair.

- `role_counts` counts active copies. Interaction includes counterspells, bounce, targeted removal, damage that can hit creatures or planeswalkers, board wipes and graveyard hate. A copy contributes once to interaction even if it qualifies twice. Other categories can overlap. Engines include potentially repeatable draw, token creation and recursion.
- `synergy.linked` counts distinct cards with a mechanical link, including lands. A card’s raw score counts distinct linked cards once per Oracle identity. Read `synergizes_with` for examples. The deprecated `partners` alias retains its five-name limit. Commander pairing uses separate eligibility checks under CR 702.124.
- Use `detail_level: "summary"` for counts, strategies, scores, top links, pricing totals, bracket, warnings and recommendations. It omits inventory rows, cards, sections, quotes, detailed mana sources and color and rarity breakdowns. The default `standard` keeps these fields and shows up to five related cards per row. `full` adds all directed relationships. Each row lists the effects it receives and enables, an evidence category and its scoring weight. Full reports can grow quadratically.
- Gameplay rows group editions of an Oracle card within the same commander designation. Mixed rows have no single printing price. Use `quotes` for individual costs and `sections` for the submitted lines. The text response shows at most five sample quotes.
- Oracle text matching covers common effects such as life gain, drawing cards, creature tokens, sacrifice, spellcasting, artifact entry, attacks, extra upkeeps and self-mill. The score measures detected connections. Timing, resource availability and conditional effects can change whether they work in play. A score of zero means no supported interaction was found.

Paste plain text or an Arena, [ManaBox](https://www.manabox.app/guides/decks/import-export/), Moxfield or Archidekt text export with one card per line. For example,

```text
Commander
1 Tymna the Weaver
1 Thrasios, Triton Hero
Deck
1x Sol Ring [Ramp{top}]
1 Opt (ELD) 59 *F* #Draw
Sideboard
1 Negate
Maybeboard
1 Arcane Signet
```

`sections` preserves the original rows, quantities, line numbers, tags and annotations for commander, mainboard, sideboard, companion and maybeboard. Only commander and mainboard cards are looked up and counted. A trailing `//COMMANDER`, a `*CMDR*` flag or `[Commander]` category can mark an individual mainboard entry as a commander. Finish annotations are metadata. Prices remain nonfoil USD estimates.

Use `Front / Back` or `Front // Back` for multi-face cards. A front-face retry must match the submitted combined name. A spaced double slash after an exact printing introduces a note. Other ambiguous text remains part of the lookup. Supply `commander_names` for unmarked lists. Contradictory selections fail validation.

A set without a collector number triggers a name lookup and a line-specific diagnostic. Check `diagnostics` and `unresolved` before using the results. If any active cards are missing, `total_cards` counts only analyzed copies, `requested_cards` includes missing copies and `recommendations_omitted` is true.

### Deck review

Use the same text exports as deck analysis. Mark each commander under `Commander` and start the mainboard with `Deck`. The Commander review tools also accept `commander_names` for unmarked active cards. Resolve any ambiguous leader before suggesting changes. Exact review accepts up to 150 entries and 64 KiB per list. Comparison inherits the composition limit of 100 distinct entries per list.

#### Check legality

Call `validate_deck_legality` with `deck_list` and `format`. Supported formats are `commander`, `brawl`, `standardbrawl`, `standard`, `modern`, `pioneer`, `legacy` and `vintage`. Brawl uses 100 cards and Standard Brawl uses 60. Use section headings for Brawl leaders.

The result includes `active_cards`, `violations` and `unknown`. A definite violation makes the status `illegal`. Otherwise unresolved checks make it `indeterminate`. A `legal` result covers the implemented checks only. These include Scryfall format status, size, restricted cards, copy limits across printings, basic lands, recognized Oracle copy exceptions, leader eligibility and color identity. Sideboard and companion cards count toward constructed copy limits. Maybeboard cards are ignored. Companion conditions, pregame choices, exceptional deck construction rules and event or Arena availability may require manual review.

#### Find combos

Only when the player requests the lookup and explicitly consents, call `find_deck_combos` with `deck_list` and `share_with_spellbook: true`. The server sends canonical active names, quantities and commander designations to [Commander Spellbook](https://commanderspellbook.com/) in one POST. It omits list annotations, inactive sections, printing metadata and prices. Other tools never call Spellbook.

The first page covers up to 25 variants. `included` and `almost` use catalog status `OK` and local card checks. Inspect missing pieces, mana, starting zones, prerequisites, steps, effects and the infinite-effect flag. A match does not establish that the combo is playable in the current game. Check `skipped` and `truncated` before drawing conclusions. Credit Commander Spellbook and link each reported combo. Follow the [terms for tool results](https://commanderspellbook.com/terms/). See the [API schema](https://backend.commanderspellbook.com/schema/).

#### Screen changes and suggest cuts

Pass search results through `filter_commander_additions` before recommending them for a bracket. For example, the following partial list screens two alternatives for one slot.

```json
{
  "deck_list": "Commander\nTalrand, Sky Summoner\nDeck\n35 Island\nOpt",
  "replace": "Opt",
  "candidates": ["Ponder", "Rhystic Study"],
  "target_bracket": 2
}
```

Supply up to 25 candidates and a ceiling from 1 to 5. Optional `setup_turns` and `theme_first` refine the estimate. Each candidate is evaluated independently. Check `combined.exceeds_target` before using several accepted additions together. This uses the existing local bracket signals and known pairs. Recheck the complete revised list for legality, bracket and additional combos.

For a complete or oversized Commander list, call `suggest_deck_cuts` with `deck_list`, optional `strategy`, `limit` (1–25) and `keep` (exact names of essential cards, including any additional combo pieces). The heuristic protects leaders, lands, known pairs, finishers and detected key cards. Each selection recomputes links and role counts on the remaining list. Each scarce role costs six points, a lost commander link five and fixing four. Role counts can overlap. Review `impact` for projected counts and `links_lost` before accepting a recommendation. Cuts do not rerun casting simulations, optimize a budget or guarantee bracket eligibility. Higher scores favor removal. It can return fewer candidates than requested. At 100 cards, replace each cut.

#### Compare revisions

Pass two lists as `before` and `after` with the same `format` to `compare_decks`. Mark commanders in each list. The tool groups active cards across printings, separates command-zone changes and reports after-minus-before differences. Review the score explanations and provisional flags. A missing price on either side makes the USD difference null. Validate legality separately.

### Commander context

Use either `commander` (one exact name or printing) or `commander_names` (one or two exact names) with `find_synergistic_cards`, `search_alternatives`, `search_format_staples` or `suggest_mana_base`. Both inputs default to Commander. Supply every active commander. The server cannot infer an omitted partner from a standalone search.

Commander requests check each resolved leader's legality and eligibility and validate pairs, including named partners, matching Partner groups, Friends forever, Backgrounds and Doctor's companions. The tools combine Scryfall color identities in WUBRG order (`C` for colorless). An explicit `color_identity` or mana `color_requirements` can narrow that set. Pregame color choices are not inferred.

- `find_synergistic_cards` uses the first commander as the focus unless you specify `focus_card`. Attack triggers prioritize additional combats and haste. Per-creature triggers also look for token producers and team buffs. Explicit tribal, theme, keyword and combo requests keep their respective search modes.
- `search_alternatives` accepts `{"target_card":"Phyrexian Arena","direction":"cheaper","commander":"Ingris Stingerquill"}`. Commander searches require either `commander` or `commander_names` for all three directions. Colors alone are rejected. The search uses the leaders’ combined identity and blocks either leader across printings. Other formats remain unrestricted unless colors are supplied.
- `search_format_staples` accepts `{"commander":"Ingris Stingerquill","tier":"budget","role":"removal"}`. Candidate rankings are heuristics within the sampled pool.
- `suggest_mana_base` infers colors and defaults to 100 cards for Commander. Pass `C` for colorless.
- `analyze_deck_composition` with `format: "commander"` checks the active count against 100 including commanders. It reports estimated `role_counts` and Commander ranges for ramp, draw, targeted removal, wipes, protection and lands. Counts can overlap. These are starting points for a complete deck, not legality requirements.

#### Commander land counts

For a 100-card Commander plan, try `suggest_mana_base` with
`{"format":"commander","color_requirements":"BR","strategy":"aggro","average_cmc":2.9,"cheap_draw_ramp_count":10}`.
This gives 38 lands. Supply both numbers for the 99 cards outside the command zone. Count each qualifying nonland copy once, even if it provides both draw and ramp. Use zero if there are none. Omitting either number or using a different deck size keeps the strategy estimate.

The optional `land_estimate` explains the calculation in both tools. The estimate adapts [Frank Karsten’s analysis](https://www.tcgplayer.com/content/article/How-Many-Lands-Do-You-Need-in-Your-Deck-An-Updated-Analysis/cd1c1a24-d439-4a8e-b369-b936edb0b38a/) using `31.42 + 3.13 × average nonland mana value − 0.28 × cheap draw/ramp count`. The planner assumes zero modal land credit. After any credit, the tools round to the nearest dedicated land and apply a 30–50 range as a guardrail for extreme inputs.

With 100 resolved active cards, one marked commander and known mainboard spell mana values, `analyze_deck_composition` derives these inputs by quantity. Its estimate excludes the commander even though the overall deck average includes it. Oracle text heuristics look for draw, selection or acceleration at mana value two or less, plus one-mana cycling at any mana value. Conditional effects can be misclassified. Spell-front modal lands contribute their spell mana value and get 0.74 land credit at mythic rarity or 0.38 otherwise. Each still counts once in `playable_land_sources`. Other resolved Commander lists retain the general 36–38 guideline. Unresolved cards suppress recommendations.

#### Commander mana sources and casting consistency

Pass a `deck_list` to `suggest_mana_base` to plan from actual costs. The list defaults to Commander and accepts the same text exports as deck analysis. Mark the commander or partners, supply `commander` or `commander_names`, or provide `color_requirements`. The planner uses exact lookups and stops if an active card cannot be resolved. Inactive sections are excluded.

```json
{
  "deck_list": "Commander\nJudith, the Scourge Diva\nDeck\nDark Ritual\nSign in Blood\nLightning Bolt\nCommand Tower\nSwamp\nMountain"
}
```

Both the planner and `analyze_deck_composition` with `format: "commander"` return `mana_sources` for resolved lists that fit the library. The figures describe the submitted cards, before any suggested changes.

- **Demand** includes commander costs and weights mainboard spells by quantity. A hybrid symbol splits its weight evenly. Explicit `{C}` needs a colorless source. Generic mana can come from any modeled source.
- **Allocation** weights each pip by `1 + 1/turn` and converts basics to flexible slots where needed. Choose fixing that covers the indicated groups and untapped requirements. Providing `color_intensity` replaces automatic allocation, with omitted colors weighted at 5. Supplying either land-count input selects the manual land-count path described above.
- **Source targets** use the smallest count giving at least a 90% chance of drawing the required sources in seven cards plus one draw per turn. This is a planning threshold. Each group shows its most demanding cost, with turn-one untapped needs shown separately. A dual counts toward both colors and once toward their union. Targets can exceed available slots.
- **Casting** uses 4,096 reproducible simulated draws for complete libraries of 99 cards or 98 with partners. Each probability estimates whether the lands can pay the full printed front cost on curve, assuming the spell is available. A land pays one mana, and a tapped land must be played before the casting turn. The model assumes optimal sequencing and ignores mulligans, ramp, fetching, spending restrictions and alternate costs. It treats spell/land modal cards as available lands and conditional tapped lands as tapped.
- `conditional_sources` lists lands with excluded opponent-dependent or restricted abilities. Independent abilities remain usable. These checks cover common Oracle wording only. `casting_with_rock` adds a conservative second scenario for simple two-generic-mana noncreature artifacts. It requires two untapped lands and a rock by turn two. From turn three the additional line can use one rock and untapped lands. Life payments are assumed available. No eligible rock produces an empty comparison. Both scenarios use identical seeded library positions for lands.
- The casting model covers turns 1–7, generic costs, ordinary colored and colorless symbols, and two-color hybrid symbols. Later fixed costs still contribute pip weights. Missing costs, variable costs, snow, Phyrexian and two-brid symbols are skipped. Partial lists show demand and source counts without casting probabilities.

#### Named Commander lands

`suggest_mana_base` looks up paper printings when a Commander plan has fixing or utility slots. Use `named_lands: true` to price a basics-only plan or `named_lands: false` for categories without land searches. Other formats retain their existing categories.

```json
{
  "format": "commander",
  "color_requirements": "BR",
  "budget": "budget",
  "max_price": 2,
  "special_requirements": ["utility_lands"]
}
```

The per-copy USD ceilings are $5 for `budget`, $15 for `moderate` (default) and $50 for `expensive`. `no_limit` removes the tier ceiling. An optional `max_price` enables named lands and can lower the ceiling. These limits apply to each printing. The package subtotal can exceed them.

- The tool samples up to 175 basics and 175 nonbasics through cached Scryfall searches. It checks paper availability, Commander legality, color identity and nonfoil USD quotes. A paper listing does not establish seller inventory. Prices exclude shipping and tax.
- Treat the result as a replacement for the dedicated land slots. Keep one copy of each recommended nonbasic across the whole package. The plan can repeat ordinary basics and Wastes. It does not subtract owned cards or lands already in the deck.
- Fixing favors direct mana abilities, untapped access and needed colors. Utility is inferred from Oracle text. Review life costs, entry conditions and other restrictions using the printing links. Fetches and conditional effects can be missed. Casting estimates still describe the submitted list.
- `land_pricing` reports the searches, effective ceiling, quantity-weighted `known_usd` subtotal and `unfilled_slots`. Rows marked `unfilled` preserve the slot count when a suitable quote is missing. They have no price and are excluded from the subtotal.

### Deck assessment

`analyze_deck_composition` returns an `assessment` with an archetype, the evidence behind it and four scores. A supplied strategy takes precedence. Otherwise the tool checks known pairs, commander themes with at least three linked cards, shared creature types, early creatures, interaction density, ramp and midrange patterns in that order. When none match it reports `unknown` and uses balanced targets.

The following targets are project heuristics. Each component is rounded to 0–100. Strength is their equally weighted, rounded mean. It measures role coverage and does not predict wins, validate legality or set a Commander bracket.

| Component | Calculation |
| --- | --- |
| Consistency | Nonland draw or tutor copies divided by a target of 10% of the list, or 15% for control and combo. A copy counts once. |
| Interaction | Interaction copies divided by a target of 8% for aggro, 10% for combo, 20% for control and 12% otherwise. Both copy targets round up. |
| Mana | Start at 100 and subtract the absolute land-count error as a percentage of the planner target. Use dedicated lands when the tailored Commander estimate is available. Average with the weakest modeled source coverage when available. |
| Synergy | Sum of the best supported weight per distinct nonland divided by distinct nonlands, scaled to 100. Direct, multiplier and catalog pairs earn 1, conditional effects 0.5, broad support 0.25, undetected 0. |

Inspect `assessment.strategies`, `commander_links`, `creature_concentration` and `recognized_nonlands` alongside the scores. A recognized card has a role or a link. Theme confidence is high with three linked examples or one linked example in a commander theme. Confidence describes detected evidence only. Counter distribution, proliferation, tapping, untapping, artifact tokens and type-specific payoffs depend on compatible resources. CR 603.2e requires an actual tap transition. Untapping permits another use if a tap outlet exists. CR 701.34a requires an existing counter. No general timing, replacement ordering, competing resource or anti-synergy solver is implemented.

Scores are `null` for unresolved cards, fuzzy matches, import diagnostics or insufficient size. Constructed lists need at least 60 active copies. Commander and Brawl require 100, Standard Brawl 60, with one or two marked leaders. These are assessment prerequisites only.

### Commander identification and cut protection

For `analyze_deck_composition`, use `format: "commander"` and mark one or both commanders under a `Commander` heading followed by `Deck`. For a flat list, pass `commander_names` with one or two exact names of active cards. This defaults the format to Commander and preserves card counts. Imported sections retain their original layout.

Check `commanders.confirmed` before suggesting cuts and keep every card in `commanders.protected_cards`. Confirmation requires an unambiguous designation and valid leader or pair. It does not certify the whole deck. The tool returns `commanders.color_identity` for confirmed leaders and `null` otherwise. For uncertain lists, it reports possible leaders and limits budget swaps to reprints. Pass confirmed `commanders.names` as `commander_names` to protect all leaders in alternative searches.

### Commander bracket estimate

`commander_bracket.classification` gives a suggested `bracket` and `label`. The project maps the player’s typical `setup_turns` before opponents can lose to a starting bracket. Fewer than five suggests 5, five or six suggests 4, seven suggests 3, and eight or more suggests 2. With `theme_first: true`, nine or more turns or an unspecified pace suggests 1. With neither input the starting point is 2. The reported estimate never falls below the detected floor. These pace boundaries are heuristics.

With `format: "commander"`, `commander_bracket.floor` is the lowest bracket suggested by detected signals. A floor of 1 leaves both Exhibition and Battlecruiser open. Discuss intent, game pace and theme before choosing a bracket. Partial lists still show evidence with `provisional: true`.

The local snapshot follows [Wizards’ December 14, 2026 update](https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-december-14-2026). It contains 59 Game Changers including 12 permanent fast mana cards. Brackets 1–2 allow none, bracket 3 allows three with no permanent fast mana, and bracket 4 allows six including up to three permanent fast mana cards. Exceeding either bracket 4 limit or detecting [mass land denial](https://magic.wizards.com/en/news/announcements/introducing-commander-brackets-beta) suggests bracket 5.

Known two-card pairs and signals of multiple extra turns suggest at least bracket 4. The tool checks seven curated pairs and links matches to [Commander Spellbook](https://commanderspellbook.com/). It uses card names and Oracle wording locally. Conditional effects, recurred turns and unlisted combos can change the assessment. Review the evidence and check for guidance updates before relying on the snapshot.

### Collection matching and purchase lists

Pass a ManaBox or Moxfield collection export as UTF-8 `collection_csv` text. For privacy, use local stdio and strip columns you do not need. The MCP client and server receive the input, including over HTTP. The server keeps inventory in memory for one call and does not store the CSV or send it to Scryfall. Normal deck, commander and search lookups still use Scryfall.

```json
{
  "deck_list": "3 Phyrexian Arena (APC) 47\n2 Swamp",
  "format": "modern",
  "collection_csv": "Count,Name,Edition,Collector Number\n1,Phyrexian Arena,APC,47\n2,Swamp,DMU,279"
}
```

In this `analyze_deck_composition` example, the purchase list needs two more copies of the requested Phyrexian Arena printing. Any printing of Swamp counts for a name-only request.

- Include `Name` and either ManaBox `Quantity` or Moxfield `Count`. For printing matches include `Set code` or `Edition` plus `Collector number`. Column order and capitalization are flexible. Use comma delimiters and quote names containing commas, doubling embedded quotes.
- Export owned cards only. The importer sums duplicate rows and ignores trade counts, purchase prices, finishes and conditions. It skips marked proxies and, when `Binder Type` is present, nonempty types other than binder or collection. Blank types count. A file without those columns cannot distinguish wishlists or proxies.
- Limits are 2 MiB of CSV, 25,000 data rows, 64 columns and 0–1,000,000 copies per row. The HTTP limit applies to the entire JSON request and defaults to 1 MiB. For large exports remove unused columns or pass the relevant subset.
- `collection.items` covers resolved active deck entries. Explicit printings reserve matching stock first. Name-only entries use remaining copies across editions. Names match case-insensitively, including the front name of a double-faced card. Use English names for reliable matching. Fuzzy and unresolved copies are reported separately.
- `collection.purchases` lists only missing copies with per-copy and extended nonfoil USD estimates and printing evidence. `known_usd` excludes unknown quotes. It is zero for a fully owned list and null if no missing cost can be priced. Check `complete` before relying on the subtotal. The budget and swaps still measure the full submitted deck value.
- `search_format_staples`, `search_alternatives`, `find_synergistic_cards` and named Commander lands in `suggest_mana_base` show `owned_quantity` by name. Set `owned_only: true` to filter sampled candidates before ranking and display. An empty result can mean the sample missed an owned card. Existing legality, identity and price constraints still apply.
- With `owned_only`, a Commander land package uses up to the available basic copies and leaves gaps unfilled. It represents a replacement package. In deck analysis, only budget swaps with enough spare inventory qualify, and cheaper reprints require the suggested edition. The submitted deck and its purchase list remain intact.

### Current deck cost and budget swaps

`analyze_deck_composition` estimates the active deck's nonfoil USD cost. Quantities include commanders and mainboard copies. Inactive sections, shipping and tax are excluded. A set plus collector number selects a printing. Name-based lookups estimate the returned printing, which may have no quote. Finish annotations do not select foil or etched prices.

```json
{
  "format": "commander",
  "deck_list": "Commander\nJudith, the Scourge Diva\nDeck\nPhyrexian Arena (APC) 47\nDamnation\n2 Swamp",
  "budget_usd": 25,
  "max_card_price": 10,
  "swap_limit": 3
}
```

- `pricing.known_total` sums available quotes in cents and is `null` when none are available. `pricing.missing` lists resolved entries without a usable price. `pricing.unresolved` counts missing card copies. The existing top-level `unresolved` list identifies them. `complete` concerns price coverage of the submitted cards, independent of deck size or legality.
- `budget_usd` applies to the active deck and `max_card_price` to each copy. Both accept non-negative amounts with up to two decimal places. `budget_status` applies to the total. Incomplete pricing can establish that a deck is over budget but cannot establish affordability. `over_cap` identifies known per-copy violations.
- With a format and a known violation, the tool searches up to three entries, prioritizing per-copy violations and then extended cost. Set `swap_limit` from 0 to 5. Zero disables extra searches. Unresolved cards suppress swaps. A failed Scryfall search leaves the subtotal available.
- Each search samples up to 175 cards. The tool prefers cheaper printings of the same card. Commanders, lands, variable X costs and cards without recognized roles only receive reprint suggestions. Other candidates must match the primary role, type and mana value within one, fit the format and avoid duplicates. Commander and Brawl use marked commander identities or fall back to the target's identity. Brawl also requires Arena availability.
- `pricing.swaps` compares nonfoil USD quotes for the same quantity, including printing evidence and estimated savings. Check each role match for costs, restrictions and deck synergy. `projected_known_total` applies the suggested swaps only to priced copies. Unknown prices remain outstanding. The original list and analysis stay unchanged.

## Claude Desktop Integration

Add the built stdio entrypoint to your Claude Desktop configuration.

macOS path: `~/Library/Application Support/Claude/claude_desktop_config.json`

Windows path: `%APPDATA%/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "scryfall": {
      "command": "node",
      "args": ["/absolute/path/to/scryfall-mcp/dist/index.js"]
    }
  }
}
```

## Deck analysis troubleshooting

Tool failures carry a request ID in MCP metadata or the error text. Review line diagnostics, unresolved entries, throttling guidance and incomplete price totals before drawing conclusions. Unexpected exceptions omit raw messages and stacks. An upstream timeout or authorization problem is distinct from an expired MCP session. If the client returns only `-32603`, correlate UTC time and request ID with gateway status, session state, upstream latency and 429s, response bytes, memory, restarts and transport errors. Do not log deck bodies or authorization values. Local tests cannot establish the cause of a hosted failure.

## Operational Notes

- Rate limiting is enforced in-process with a 100 ms default minimum interval between general Scryfall API requests and a 500 ms minimum for Scryfall's 2/sec card endpoints.
- Search responses, card details, prices, sets, and bulk snapshots are cached with bounded in-memory limits.
- The bulk card resource reads indexed pages from memory or disk. In-process callers of `CardDatabaseResource.getData()` can still request the complete serialized snapshot and must budget memory for it.
- Set filtering is derived from one canonical cached `/sets` dataset to avoid incorrect filtered cache reuse.
- The monitoring report counts tool responses with `isError: true` under `TOOL_RESULT_ERROR`. Tool and prompt dispatcher logs omit caller argument objects, including in serialized failure details.
- Health checks are available through `ScryfallMCPServer.healthCheck()` and the HTTP `/health` endpoint.
- If an MCP connector reports a JSON-RPC/SSE deserialization error, compare it against the raw HTTP smoke path:

```bash
npm run dev:http:local
npm run smoke:http
```

If the smoke command succeeds, capture the connector error text and the smoke output together; that separates local endpoint framing from connector-specific parsing.

## Documentation Map

Current source-of-truth docs:

- [PURPOSE.md](./PURPOSE.md)
- [CONTRIBUTING.md](./CONTRIBUTING.md)
- [SECURITY.md](./SECURITY.md)
- [SCRYFALL_COMPLIANCE.md](./SCRYFALL_COMPLIANCE.md)

## License

MIT
