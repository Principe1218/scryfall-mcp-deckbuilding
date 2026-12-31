import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const text = { type: 'string' };
const integer = { type: 'integer' };
const flag = { type: 'boolean' };
const strings = { type: 'array', items: text };
const prices = { type: 'object', additionalProperties: { type: ['string', 'null'] } };
const legalities = { type: 'object', additionalProperties: text };
const printing = {
  id: text, oracle_id: text, scryfall_uri: text, name: text, printed_name: text,
  lang: text, set: text, collector_number: text,
};
const printingFields = ['id', 'name', 'lang', 'set', 'collector_number', 'scryfall_uri'];

export const cardOutput = {
  type: 'object',
  properties: {
    ...printing, fuzzy: flag, type_line: text, mana_cost: text, oracle_text: text, power: text, toughness: text,
    rarity: text, set_name: text, arena_id: integer, prices, price_fetched_at: text, legalities,
    image_url: text, color_identity: strings, games: strings,
  },
  required: [...printingFields, 'type_line', 'set_name', 'rarity', 'prices', 'legalities'],
} satisfies Tool['outputSchema'];

export const cardDetailOutput = {
  ...cardOutput,
  properties: {
    ...cardOutput.properties,
    rulings: {
      type: 'object',
      properties: {
        status: { enum: ['complete', 'partial', 'rate_limited', 'unavailable'] },
        url: text, retry_after_seconds: integer, message: text,
        entries: {
          type: 'array', items: {
            type: 'object',
            properties: { source: { const: 'wotc' }, published_at: text, comment: text },
            required: ['source', 'published_at', 'comment'],
          },
        },
      },
      required: ['status', 'entries', 'message'],
    },
  },
} satisfies Tool['outputSchema'];

export const searchOutput = {
  type: 'object',
  properties: {
    total_cards: integer, has_more: flag, warnings: strings,
    cards: { type: 'array', items: cardOutput },
    page_info: {
      type: 'object', properties: { current_page: integer, total_pages: integer, next_page: text },
      required: ['current_page'],
    },
  },
  required: ['total_cards', 'has_more', 'cards', 'page_info'],
} satisfies Tool['outputSchema'];

export const pricesOutput = {
  type: 'object',
  properties: { ...printing, prices, price_fetched_at: text, currency: text, fuzzy: flag, legalities },
  required: [...printingFields, 'prices', 'currency', 'fuzzy'],
} satisfies Tool['outputSchema'];

export const setsOutput = {
  type: 'object',
  properties: {
    sets: { type: 'array', items: {
      type: 'object',
      properties: { name: text, code: text, type: text, released_at: text, card_count: integer, digital: flag, icon_url: text },
      required: ['name', 'code', 'type', 'card_count', 'digital'],
    } },
  },
  required: ['sets'],
} satisfies Tool['outputSchema'];

export const widgetOutput = {
  type: 'object',
  properties: {
    query: text, totalCards: integer, hasMore: flag,
    cards: { type: 'array', items: {
      type: 'object',
      properties: {
        id: text, name: text, manaCost: text, typeLine: text, set: text, rarity: text,
        imageUrl: text, artist: text, scryfallUrl: text,
      },
      required: ['id', 'name', 'typeLine', 'set', 'rarity', 'scryfallUrl'],
    } },
  },
  required: ['query', 'totalCards', 'hasMore', 'cards'],
} satisfies Tool['outputSchema'];

export const rulesOutput = {
  type: 'object',
  properties: {
    query: text, effective_date: { type: ['string', 'null'] }, total_matches: integer,
    results: { type: 'array', maxItems: 10, items: {
      type: 'object', properties: { line_number: integer, section: text, line: text, context: strings },
      required: ['line_number', 'section', 'line', 'context'],
    } },
  },
  required: ['query', 'effective_date', 'total_matches', 'results'],
} satisfies Tool['outputSchema'];

export const brawlOutput = {
  type: 'object',
  properties: {
    name: text, format: text, color_identity: strings, is_valid: flag, commander_eligible: flag,
    format_legal: flag, arena_available: flag, issues: strings,
  },
  required: ['name', 'format', 'color_identity', 'is_valid', 'commander_eligible', 'format_legal', 'arena_available', 'issues'],
} satisfies Tool['outputSchema'];

export const queryOutput = {
  type: 'object',
  properties: {
    status: { enum: ['generated', 'partial', 'unrecognized'] }, query: text, unmatched: strings,
    confidence: { type: 'number', description: 'Heuristic interpretation confidence' },
    tested: flag, total_cards: integer, alternatives: strings, warning: text,
  },
  required: ['status', 'unmatched', 'confidence', 'tested'],
} satisfies Tool['outputSchema'];

const numeric = { type: 'number' };
const counts = { type: 'object', additionalProperties: integer };
const arrayOf = (items: object) => ({ type: 'array', items });
const recordOf = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: 'object' as const, properties, required });

const deckCard = recordOf({
  ...printing, owned_quantity: integer, roles: strings, oracle_text: text, mana_value: numeric, mana_cost: text,
  type_line: text, color_identity: strings, prices, price_fetched_at: text,
}, ['name', 'roles', 'oracle_text', 'mana_value', 'type_line', 'color_identity']);
const report = { warnings: strings, recommendations: strings };
const row = recordOf({
  name: text, quantity: integer, set: text, printing: text, original: text, line: integer, tags: strings, annotations: strings,
}, ['name', 'quantity', 'line', 'tags', 'annotations']);
const rows = arrayOf(row);
const manaSources = recordOf({
  conditional_sources: strings, modeled_rocks: integer,
  casting_with_rock: arrayOf(recordOf({ cost: text, turn: integer, probability: numeric })),
  library_size: integer, listed: integer, land_slots: integer, tapped_slots: integer,
  pip_counts: { type: 'object', additionalProperties: numeric }, omitted_spells: integer,
  requirements: arrayOf(recordOf({
    colors: text, pips: integer, turn: integer, cost: text, sources: integer, untapped: integer,
    target: integer, shortfall: integer,
  })),
  trials: integer, casting: arrayOf(recordOf({ cost: text, turn: integer, probability: numeric })),
  assumptions: strings,
});
const commanderEstimate = recordOf({
  method: { const: 'karsten' }, explanation: text, land_count: integer,
  average_cmc: numeric, cheap_draw_ramp_count: integer, modal_land_credit: numeric,
});
const deckPricing = {
  currency: { const: 'usd' }, known_total: { type: ['number', 'null'] }, complete: flag, priced: integer,
  specified_copies: integer, estimated_copies: integer, unpriced: integer, unresolved: integer,
  missing: arrayOf(recordOf({ name: text, quantity: integer, evidence: text, specified: flag })),
  budget_status: { enum: ['not_requested', 'over', 'within', 'unknown'] },
  over_budget_by: numeric, projected_over_budget_by: numeric,
  over_cap: arrayOf(recordOf({ name: text, price: numeric, quantity: integer })),
  savings_usd: numeric, projected_known_total: { type: ['number', 'null'] }, notes: strings,
  swaps: arrayOf(recordOf({
    from: text, from_usd: numeric, from_evidence: text, specified: flag,
    to: text, to_usd: numeric, to_evidence: text, scryfall_uri: text,
    quantity: integer, savings_usd: numeric, query: text, reason: text,
  })),
};
const optionalScore = { type: ['integer', 'null'], minimum: 0, maximum: 100 };
const grade = recordOf({ score: optionalScore, reason: text });
const bracketSignal = recordOf({ name: text, quantity: integer, reason: text });
const commanderBracket = recordOf({
  classification: recordOf({ bracket: { type: 'integer', minimum: 1, maximum: 5 }, label: text }),
  floor: { type: 'integer', minimum: 1, maximum: 5 }, label: text, provisional: flag, guidance: text, denial_guide: text,
  game_changers: arrayOf(recordOf({ name: text, quantity: integer, permanent_fast_mana: flag })),
  mass_land_denial: arrayOf(bracketSignal), extra_turns: arrayOf(bracketSignal), reasons: strings,
  combos: arrayOf(recordOf({ cards: strings, reason: text, source: text })),
});
const deckFields = {
  assessment: recordOf({
    strategies: arrayOf(recordOf({ strategy: text, distinct: integer, commander: flag, linked: integer, confidence: text, examples: strings })),
    commander_links: integer, recognized_nonlands: integer, distinct_nonlands: integer,
    creature_concentration: recordOf({ subtype: text, copies: integer, creatures: integer }),
    archetype: text, basis: text, method: text, strength: optionalScore,
    mana: grade, consistency: grade, interaction: grade, synergy: grade,
  }, ['archetype', 'basis', 'method', 'strength', 'mana', 'consistency', 'interaction', 'synergy']),
  pricing: recordOf({ ...deckPricing, budget_usd: numeric, max_card_price: numeric }, Object.keys(deckPricing)),
  ...report, role_counts: counts, requested_cards: integer, total_cards: integer, mana_curve: counts,
  type_breakdown: counts, color_breakdown: counts, rarity_breakdown: counts,
  playable_land_sources: integer, average_cmc: numeric, recommendations_omitted: flag,
  cards: arrayOf(recordOf({ ...deckCard.properties, resolution: text, confidence: text, requested_name: text, quantity: integer, commander: flag },
    [...deckCard.required, 'requested_name', 'quantity', 'commander'])),
  sections: recordOf({ commander: rows, mainboard: rows, sideboard: rows, companion: rows, maybeboard: rows }),
  diagnostics: arrayOf(recordOf({ line: integer, message: text })),
  unresolved: strings, unpriced: strings,
  quotes: arrayOf(recordOf({ name: text, price: numeric, quantity: integer, evidence: text, specified: flag })),
  synergy: recordOf({
    distinct: integer, linked: integer,
    cards: arrayOf(recordOf({
      name: text, score: integer, partners: { ...strings, deprecated: true }, synergizes_with: strings,
      roles: strings, reasons: strings, cautions: strings, examples_truncated: flag,
      relationships: arrayOf(recordOf({ card: text, receives: strings, enables: strings, kind: text, contribution: numeric })),
    }, ['name', 'score', 'partners', 'synergizes_with', 'reasons', 'cautions'])),
  }),
  key_cards: arrayOf(recordOf({ name: text, reasons: strings })),
};
const collectionRow = recordOf({
  name: text, printing: text, requested: integer, owned: integer, missing: integer,
  unit_usd: { type: ['number', 'null'] }, subtotal_usd: { type: ['number', 'null'] }, evidence: text, scryfall_uri: text,
}, ['name', 'requested', 'owned', 'missing', 'unit_usd', 'subtotal_usd', 'evidence']);
export const deckOutput = recordOf({
  collection: recordOf({
    owned: integer, missing: integer, unresolved: integer, unpriced: integer, complete: flag, owned_only: flag,
    known_usd: { type: ['number', 'null'] }, items: arrayOf(collectionRow), purchases: arrayOf(collectionRow), notes: strings,
  }),
  commanders: recordOf({ confirmed: flag, color_identity: { type: ['string', 'null'] }, names: strings, candidates: strings, protected_cards: strings, guidance: text }),
  ...deckFields, detail_level: text, format: text, strategy: text, commander_bracket: commanderBracket,
  mana_sources: manaSources,
  land_estimate: recordOf({ ...commanderEstimate.properties, dedicated_lands: integer }),
}, Object.keys(deckFields).filter(key => !['cards', 'sections', 'quotes', 'color_breakdown', 'rarity_breakdown'].includes(key)));

const batchFields = {
  ...report, analysis_type: text, total_cards: integer,
  cards: arrayOf(recordOf({ ...deckCard.properties, requested_name: text, legalities },
    [...deckCard.required, 'requested_name'])),
};
export const batchOutput = recordOf({
  ...batchFields, format: text, legality: { type: 'object', additionalProperties: counts },
  pricing: recordOf({ currency: text, known_total: numeric, priced: integer, unpriced: integer }),
  composition: recordOf({ mana_curve: counts, color_symbols: counts, color_identity: counts, multiple_costs: flag }),
  synergy: recordOf({ types: counts, keywords: counts, mechanics: counts }),
}, Object.keys(batchFields));

const candidates = { ...report, cards: arrayOf(deckCard), query: text, sampled: integer, evidence: text };
export const staplesOutput = recordOf({ ...candidates, tier: text, format: text });
export const alternativesOutput = recordOf({ ...candidates, target: deckCard, direction: text, fuzzy: flag });
const synergyFields = {
  ...report, focus_card: text, query_count: integer, failed_searches: integer, filtered_printings: integer,
  cards: arrayOf(recordOf({ ...deckCard.properties, layer: text, query: text, evidence: text },
    [...deckCard.required, 'layer', 'evidence'])),
};
export const synergyOutput = recordOf({ ...synergyFields, focus: deckCard }, Object.keys(synergyFields));

const lands = arrayOf(recordOf({
  name: text, count: integer, owned_quantity: integer, reason: text, unfilled: flag, usd: numeric, set: text, collector_number: text,
  scryfall_uri: text, price_fetched_at: text, produces: strings, tapped: flag,
}, ['name', 'count', 'reason']));
const manaFields = {
  ...report, land_count: integer, color_distribution: counts, verification_query: text,
  land_recommendations: recordOf({ basics: lands, duals: lands, utility: lands, budget_alternatives: lands }),
};
export const manaOutput = recordOf({
  ...manaFields,
  land_pricing: recordOf({
    queries: strings, max_price: { type: ['number', 'null'] }, known_usd: numeric, unfilled_slots: integer,
  }),
  mana_sources: manaSources,
  land_estimate: { anyOf: [
    commanderEstimate,
    recordOf({ method: { const: 'strategy' }, explanation: text, land_count: integer }),
  ] },
}, Object.keys(manaFields));
