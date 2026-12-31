import { describe, expect, it, vi } from 'vitest';
import { AnalyzeDeckCompositionTool } from '../src/tools/analyze-deck-composition.js';
import { recordCardFetch } from '../src/services/card-lookup.js';
import { RateLimitError, ScryfallAPIError } from '../src/types/mcp-types.js';
import type { ScryfallCard } from '../src/types/scryfall-api.js';

function card(name: string, usd: string | null, extra: object = {}) {
  return {
    id: name, oracle_id: name, name, type_line: 'Enchantment', cmc: 3, oracle_text: 'Draw a card.',
    color_identity: ['B'], prices: { usd }, set: 'abc', collector_number: '1', games: ['paper'],
    legalities: { commander: 'legal', modern: 'legal' }, scryfall_uri: 'https://scryfall.com/card/abc/1/test',
    ...extra,
  } as ScryfallCard;
}
const chief = card('Chief', '0.11', { color_identity: ['B', 'R'], type_line: 'Legendary Creature' });
const engine = card('Engine', '10.29');
const cheap = card('Affordable', '1.30', { color_identity: ['R'] });
function fixture(pool: ScryfallCard[] = [], extra: Record<string, ScryfallCard> = {}) {
  const cards = new Map(Object.entries({
    Chief: chief, Engine: engine, 'abc/1': engine, Missing: card('Missing', null), ...extra,
  }));
  const getCard = vi.fn(async ({ identifier }: { identifier: string }) => {
    const match = cards.get(identifier);
    if (!match) throw new ScryfallAPIError('Not found', 404);
    return match;
  });
  const searchCards = vi.fn(async ({ query }: { query: string }) => ({ query, data: pool }));
  const tool = new AnalyzeDeckCompositionTool({ getCard, searchCards } as never);
  return { tool, searchCards, getCard };
}
const deck = { deck_list: 'Commander\nChief\nDeck\nEngine', format: 'commander' };

describe('current deck budget', () => {
  it('prices quantities, separates requested and estimated copies and excludes inactive sections', async () => {
    const { tool, searchCards } = fixture();
    const result = await tool.execute({
      deck_list: 'Commander\nChief\nDeck\n2 Engine (ABC) 1\nEngine\nSideboard\nEngine\nMaybeboard\nEngine\nCompanion\nEngine',
      budget_usd: 30.98,
    });
    expect(result.structuredContent?.pricing).toMatchObject({
      currency: 'usd', known_total: 30.98, priced: 4, specified_copies: 2, estimated_copies: 2,
      budget_status: 'within', over_budget_by: 0, complete: true, projected_known_total: 30.98,
    });
    expect(result.content[0].text).toContain('Estimated total $30.98');
    expect(searchCards).not.toHaveBeenCalled();
  });

  it('leaves totals unavailable when all prices are unknown', async () => {
    const { tool } = fixture();
    const result = await tool.execute({ deck_list: 'Missing', budget_usd: 20 });
    expect(result.structuredContent?.pricing).toMatchObject({
      known_total: null, projected_known_total: null, budget_status: 'unknown', priced: 0, unpriced: 1,
    });
    expect(result.content[0].text).toContain('No current USD quotes');
    expect(result.content[0].text).not.toContain('$0.00');
  });

  it('distinguishes unresolved copies, missing quotes and stale quotes without claiming affordability', async () => {
    const stale = card('Stale', '8.99');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 7 * 3600_000);
    recordCardFetch(stale);
    clock.mockRestore();
    const { tool, searchCards } = fixture([cheap], { Stale: stale });
    const result = await tool.execute({ ...deck, deck_list: 'Engine\n2 Missing\nStale\n3 Unknown', budget_usd: 20, max_card_price: 2 });
    expect(result.structuredContent?.pricing).toMatchObject({
      known_total: 10.29, complete: false, budget_status: 'unknown', unresolved: 3, unpriced: 3,
      missing: [{ name: 'Missing', quantity: 2 }, { name: 'Stale', quantity: 1 }], swaps: [],
    });
    expect(result.structuredContent?.recommendations_omitted).toBe(true);
    expect(result.content[0].text).not.toContain('Within budget');
    expect(searchCards).not.toHaveBeenCalled();
  });

  it('requires the same role, nearby cost, primary type, fresh quote, paper legality and commander colors', async () => {
    const stale = card('Stale', '0.01');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 7 * 3600_000);
    recordCardFetch(stale);
    clock.mockRestore();
    const { tool, searchCards } = fixture([
      stale, card('Blue', '0.10', { color_identity: ['U'] }), card('Unpriced', null),
      card('Banned', '0.10', { legalities: { commander: 'banned' } }),
      card('Online', '0.10', { games: ['arena'] }), card('Wrong type', '0.10', { type_line: 'Instant' }),
      card('Too slow', '0.10', { cmc: 6 }), card('Wrong role', '0.10', { oracle_text: 'Create a Treasure token.' }),
      card('Already present', '0.10'), card('Above cap', '1.31'), cheap,
    ], { 'Already present': card('Already present', '0.10') });
    const result = await tool.execute({ ...deck, deck_list: deck.deck_list + '\nAlready present', max_card_price: 1.30, budget_usd: 1 });
    expect(result.structuredContent?.pricing).toMatchObject({
      known_total: 10.5, budget_status: 'over', over_budget_by: 9.5, projected_over_budget_by: 0.51,
      over_cap: [{ name: 'Engine', price: 10.29, quantity: 1 }], savings_usd: 8.99, projected_known_total: 1.51,
      swaps: [{ from: 'Engine', to: 'Affordable', quantity: 1, savings_usd: 8.99, reason: expect.stringContaining('card draw') }],
    });
    expect(result.content[0].text).toContain('Estimated savings $8.99');
    expect(searchCards.mock.calls[0][0].query).toContain('ci<=br');
    expect(searchCards.mock.calls[0][0].query).toContain('is:nonfoil');
  });

  it('rejects incidental draw, damage-based wipes and unrelated effects on variable costs', async () => {
    const { tool } = fixture([
      card('Tribal', '0.50', { oracle_text: 'Draw a card for each Elf you control.' }),
      card('Conditional wipe', '0.11', { type_line: 'Sorcery', oracle_text: 'If no one does, destroy all creatures.' }),
      card('Counters', '0.11', { oracle_text: 'At the beginning of your end step, draw a card for each age counter on this enchantment.' }),
      card('Small wipe', '0.20', { type_line: 'Sorcery', oracle_text: 'Destroy all creatures with mana value 3 or less.' }),
      card('Cave', '0.50', { type_line: 'Sorcery', oracle_text: 'Deal 2 damage to each creature.' }),
      card('Life', '0.50', { oracle_text: 'You gain 1 life.' }),
    ], {
      Arena: card('Arena', '10', { oracle_text: 'At the beginning of your upkeep, you draw a card and you lose 1 life.' }),
      Wipe: card('Wipe', '11', { type_line: 'Sorcery', oracle_text: 'Destroy all creatures.' }),
      Variable: card('Variable', '12', { mana_cost: '{X}{B}{B}', oracle_text: 'All creatures get -X/-X. You gain 1 life.' }),
    });
    const result = await tool.execute({ ...deck, deck_list: 'Commander\nChief\nDeck\nArena\nWipe\nVariable', budget_usd: 5 });
    expect(result.structuredContent?.pricing.swaps).toEqual([]);
    expect(result.structuredContent?.pricing.notes).toHaveLength(3);
  });

  it('prefers cheaper printings, extends savings across copies and respects the search limit', async () => {
    const reprint = card('Engine', '2.02', { set: 'xyz', id: 'printing-2' });
    const { tool, searchCards } = fixture([cheap, reprint]);
    const result = await tool.execute({ deck_list: '3 Engine (ABC) 1\nChief', format: 'modern', budget_usd: 0, swap_limit: 1 });
    expect(result.structuredContent?.pricing).toMatchObject({
      known_total: 30.98, savings_usd: 24.81, projected_known_total: 6.17,
      swaps: [{ specified: true, from: 'Engine', to: 'Engine', quantity: 3, to_evidence: 'XYZ #1', savings_usd: 24.81 }],
    });
    expect(searchCards).toHaveBeenCalledTimes(1);
  });

  it('protects commanders and limits singleton substitutions across suggestions', async () => {
    const { tool } = fixture([cheap, card('Other leader', '0.01', { type_line: chief.type_line })], {
      Another: card('Another', '10.20'),
    });
    const result = await tool.execute({ ...deck, deck_list: deck.deck_list + '\nAnother', budget_usd: 0 });
    expect(result.structuredContent?.pricing.swaps).toMatchObject([{ from: 'Engine', to: 'Affordable' }]);
  });

  it('retains totals if a swap request is throttled and stops further searches', async () => {
    const { tool, searchCards } = fixture();
    searchCards.mockRejectedValueOnce(new RateLimitError('Wait', 30));
    const result = await tool.execute({ ...deck, budget_usd: 1 });
    expect(result.structuredContent?.pricing).toMatchObject({ known_total: 10.4, swaps: [], notes: [expect.stringContaining('rate limit')] });
    expect(searchCards).toHaveBeenCalledTimes(1);
  });

  it('skips searches without a format, without constraints or when disabled', async () => {
    const { tool, searchCards } = fixture();
    for (const args of [deck, { ...deck, swap_limit: 0, budget_usd: 1 }, { deck_list: 'Engine', max_card_price: 1 }]) {
      expect((await tool.execute(args)).isError).toBeUndefined();
    }
    expect(searchCards).not.toHaveBeenCalled();
  });

  it.each([{ budget_usd: -1 }, { max_card_price: 0.001 }, { swap_limit: 6 }, { budget_usd: '5' }, { max_card_price: Infinity }])(
    'rejects invalid constraints before lookup %j', async extra => {
      const { tool, getCard } = fixture();
      expect((await tool.execute({ ...deck, ...extra })).isError).toBe(true);
      expect(getCard).not.toHaveBeenCalled();
    });
});

it('protects a named leader in a flat list and keeps the mainboard eligible', async () => {
  const { tool } = fixture([cheap, card('Other leader', '0.01', { type_line: chief.type_line })]);
  const result = await tool.execute({ deck_list: 'Engine\nChief', commander_names: ['chief'], budget_usd: 0 });
  expect(result.structuredContent).toMatchObject({
    format: 'commander', total_cards: 2, commanders: { confirmed: true, protected_cards: ['Chief'] },
    pricing: { swaps: [{ from: 'Engine', to: 'Affordable' }] },
  });
  expect(result.content[0].text).toContain('Never cut or replace');
});

it('protects both marked commanders and allows only reprint searches for uncertain lists', async () => {
  const { tool, searchCards } = fixture([cheap], {
    Chief: { ...chief, oracle_text: 'Partner' },
    Partner: card('Partner', '2.00', { type_line: 'Legendary Creature', oracle_text: 'Partner' }),
  });
  const leaders = ['Chief', 'Partner'];
  const result = await tool.execute({ ...deck, deck_list: 'Commander\nChief\nPartner\nDeck\nEngine' });
  expect(result.structuredContent?.commanders).toMatchObject({ confirmed: true, protected_cards: leaders });
  for (const deck_list of ['Chief\nPartner\nEngine', 'Commander\n2 Chief\nDeck\nPartner\nEngine']) {
    const unknown = await tool.execute({ ...deck, deck_list, budget_usd: 0 });
    expect(unknown.structuredContent?.commanders).toMatchObject({ confirmed: false, candidates: expect.arrayContaining(leaders) });
    expect(unknown.structuredContent?.pricing.swaps).toEqual([]);
  }
  expect(searchCards).toHaveBeenCalled();
  for (const [args] of searchCards.mock.calls) expect(args.query).not.toContain(' OR ');
  const flat = await tool.execute({ deck_list: 'Chief\nPartner\nEngine', commander_names: leaders });
  expect(flat.structuredContent?.commanders).toMatchObject({ confirmed: true, protected_cards: leaders });
});

it.each([{ commander_names: ['Engine'] }, { commander_names: ['Absent'] }, { commander_names: [' '] },
  { commander_names: [] }, { commander_names: ['Chief', 'Chief'] }, { commander_names: ['Chief', 'Engine', 'Other'] }, { setup_turns: -1 },
  { setup_turns: 3.5 }, { theme_first: 'yes' }, { format: 'modern', setup_turns: 7 }])(
  'rejects conflicting or invalid Commander context %j', async options => {
    const { tool } = fixture();
    expect((await tool.execute({ ...deck, ...options })).isError).toBe(true);
  });
