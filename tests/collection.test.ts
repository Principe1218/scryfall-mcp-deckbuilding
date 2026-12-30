import { expect, it, vi } from 'vitest';
import { AnalyzeDeckCompositionTool } from '../src/tools/analyze-deck-composition.js';
import { FindSynergisticCardsTool } from '../src/tools/find-synergistic-cards.js';
import { SearchAlternativesTool } from '../src/tools/search-alternatives.js';
import { SearchFormatStaplesTool } from '../src/tools/search-format-staples.js';
import { SuggestManaBaseTool } from '../src/tools/suggest-mana-base.js';
import { ScryfallAPIError } from '../src/types/mcp-types.js';

function card(name: string, usd: string | null, set = 'abc') {
  return { name, id: name + set, oracle_id: name, type_line: 'Instant', cmc: 2, oracle_text: 'Draw two cards.',
    color_identity: [], prices: { usd }, rarity: 'rare', set, collector_number: '1', games: ['paper'],
    legalities: { modern: 'legal', commander: 'legal' }, scryfall_uri: 'https://scryfall.com/card/' + set + '/1/name' };
}

function fixture() {
  const getCard = vi.fn(async ({ identifier }: { identifier: string }) => {
    if (identifier === 'Unknown') throw new ScryfallAPIError('Not found', 404);
    if (identifier === 'abc/1') return card('Draw', '1.05');
    return card(identifier, identifier === 'Unpriced' ? null : '9.10', 'xyz');
  });
  const searchCards = vi.fn(async () => ({ data: [card('Popular', '1.00'), card('Owned', '2.00')], total_cards: 2, has_more: false }));
  return { client: { getCard, searchCards } as never, getCard, searchCards };
}

const manabox = '\uFEFFBinder Name,Binder Type,Name,Set code,Collector number,Quantity,Purchase price\r\n'
  + '"Private, ""binder""",binder,Draw,ABC,1,1,999\r\nOther,binder,Draw,ZZZ,1,1,5\r\n'
  + 'Wishlist,list,Draw,ABC,1,99,2\r\nOther,binder,"Leader, One",xyz,1,1,1';
const moxfield = '"Count","Tradelist Count","Name","Edition","Collector Number","Proxy","Tags"\n'
  + '2,1,Owned,ABC,1,False,"private\nnotes"\n1,0,Popular,abc,1,True,';

it('reserves requested printings first, excludes list and sideboard entries and prices only missing copies', async () => {
  const { client, getCard } = fixture();
  const result = await new AnalyzeDeckCompositionTool(client).execute({
    deck_list: 'Commander\nLeader, One\nDeck\n2 Draw\n2 Draw (ABC) 1\nUnpriced\nSideboard\nOther',
    collection_csv: manabox,
  });
  expect(result.structuredContent?.collection).toMatchObject({
    owned: 3, missing: 3, unpriced: 1, known_usd: 10.15, complete: false,
    purchases: expect.arrayContaining([
      expect.objectContaining({ name: 'Draw', printing: 'abc/1', missing: 1, subtotal_usd: 1.05 }),
      expect.objectContaining({ name: 'Draw', missing: 1, subtotal_usd: 9.1 }),
      expect.objectContaining({ name: 'Unpriced', missing: 1, subtotal_usd: null }),
    ]),
  });
  expect(result.content[0].text).toContain('$10.15');
  expect(JSON.stringify([result, getCard.mock.calls])).not.toContain('Private');
});

it('keeps unknown copies out of purchases and distinguishes covered from unpriced lists', async () => {
  const { client } = fixture();
  const tool = new AnalyzeDeckCompositionTool(client);
  const run = (deck_list: string) => tool.execute({ deck_list, collection_csv: moxfield });
  expect((await run('2 Owned')).structuredContent?.collection).toMatchObject({ owned: 2, missing: 0, known_usd: 0, complete: true });
  expect((await run('Owned\nUnknown')).structuredContent?.collection).toMatchObject({ unresolved: 1, purchases: [], complete: false });
  expect((await run('Unpriced')).structuredContent?.collection?.known_usd).toBeNull();
});

it.each(['Name,Count\n"Secret"bad,2', '', 'Name,Price\nSecret,1', 'Name,Count\nSecret,-1', 'Name,Quantity\n"Secret,1',
  'Name,Quantity\nSecret,1.5', 'Name,Quantity\nSecret,1,extra', 'Name,Count,Quantity\nSecret,1,2',
  'Name,Count\nSecret,9007199254740992', 'Name,Count\nSecret,1\n' + 'x'.repeat(2_097_152),
])('rejects invalid CSV before lookup without echoing values %#', async collection_csv => {
  const { client, getCard } = fixture();
  const r = await new AnalyzeDeckCompositionTool(client).execute({ deck_list: 'Draw', collection_csv });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).not.toContain('Secret');
  expect(getCard).not.toHaveBeenCalled();
});

it('filters candidates before the display limit, skips proxies and keeps stock private between requests', async () => {
  const { client, searchCards } = fixture();
  const opts = { owned_only: true, collection_csv: moxfield, limit: 1, format: 'modern' };
  const staples = new SearchFormatStaplesTool(client);
  const results = [
    await staples.execute(opts),
    await new SearchAlternativesTool(client).execute({ ...opts, target_card: 'Draw', direction: 'cheaper' }),
    await new FindSynergisticCardsTool(client).execute({ ...opts, focus_card: 'Draw' }),
  ];
  for (const r of results) {
    expect(r.structuredContent).toMatchObject({ recommendations: ['Owned'], cards: [{ owned_quantity: 2 }] });
    expect(r.content[0].text).not.toContain('Popular');
    expect(r.content[0].text).toContain('Owned — 2');
  }
  expect(JSON.stringify(searchCards.mock.calls)).not.toMatch(/private|Owned/);
  expect((await staples.execute({ format: 'modern', limit: 1 })).structuredContent?.cards[0].name).toBe('Popular');
});

it('requires explicit collection data for owned-only searches before resolving commanders', async () => {
  const { client, getCard } = fixture();
  const r = await new FindSynergisticCardsTool(client).execute({ commander: 'Chief', owned_only: true });
  expect(r.isError).toBe(true);
  expect(getCard).not.toHaveBeenCalled();
});

it('limits swaps to enough spare owned copies', async () => {
  const { client } = fixture();
  const tool = new AnalyzeDeckCompositionTool(client);
  const run = (quantity: number) => tool.execute({ deck_list: quantity + ' Draw', format: 'modern',
    max_card_price: 3, collection_csv: moxfield, owned_only: true });
  expect((await run(2)).structuredContent?.pricing.swaps[0].to).toBe('Owned');
  expect((await run(3)).structuredContent?.pricing.swaps).toEqual([]);
});

it('caps basic land recommendations at available quantities and keeps all slots accounted for', async () => {
  const forest = { ...card('Forest', '0.12'), type_line: 'Basic Land — Forest', color_identity: ['G'] };
  const client = { searchCards: async () => ({ data: [forest] }) };
  const r = await new SuggestManaBaseTool(client as never).execute({ format: 'commander', color_requirements: 'G',
    named_lands: true, owned_only: true, collection_csv: 'Name,Quantity\nForest,3' });
  const report = r.structuredContent!;
  expect(report.land_recommendations.basics[0]).toMatchObject({ name: 'Forest', count: 3 });
  expect(r.content[0].text).toContain('Owned copies: 3');
  expect(report.land_pricing?.unfilled_slots).toBe(report.land_count - 3);
});

it('merges duplicate names and normalizes Unicode, punctuation and CSV escapes', async () => {
  const { client } = fixture();
  const r = await new AnalyzeDeckCompositionTool(client).execute({
    deck_list: '4 Mage’s "Familiar"',
    collection_csv: 'Name,Count\n"Mage\'s ""Familiar""",2\n"MAGE’S ""FAMILIAR""",1',
  });
  expect(r.structuredContent?.collection).toMatchObject({ owned: 3, missing: 1, known_usd: 9.1 });
});

it('does not apply fuzzy matches to a shopping list', async () => {
  const getCard = async ({ match }: { match?: string }) => {
    if (match === 'exact') throw new ScryfallAPIError('Not found', 404);
    return card('Owned', '3.00');
  };
  const r = await new AnalyzeDeckCompositionTool({ getCard } as never).execute({
    deck_list: 'Owner', collection_csv: moxfield,
  });
  expect(r.structuredContent?.warnings).toContain('Fuzzy match: Owner -> Owned');
  expect(r.structuredContent?.collection).toMatchObject({ owned: 0, unresolved: 1, purchases: [], complete: false });
});

it('preserves unowned candidates in annotation mode and returns an empty owned-only sample', async () => {
  const { client } = fixture();
  const tool = new SearchFormatStaplesTool(client);
  const opts = { collection_csv: 'Name,Quantity\nDifferent,3', format: 'modern' };
  const all = await tool.execute(opts);
  expect(all.structuredContent?.cards).toMatchObject([{ owned_quantity: 0 }, { owned_quantity: 0 }]);
  const none = await tool.execute({ ...opts, owned_only: true });
  expect(none.structuredContent?.recommendations).toEqual([]);
  expect(none.content[0].text).toContain('Found 0 cards');
});

it('rejects collection matching when named lands are disabled before looking up the deck', async () => {
  const { client, getCard, searchCards } = fixture();
  const result = await new SuggestManaBaseTool(client).execute({
    deck_list: 'Commander\nChief\nDeck\nDraw', named_lands: false, collection_csv: moxfield,
  });
  expect(result.content[0].text).toContain('Collection matching requires named Commander lands');
  expect(getCard).not.toHaveBeenCalled();
  expect(searchCards).not.toHaveBeenCalled();
});
