import { expect, it, vi } from 'vitest';
import { commanderIssue, combinedIdentity } from '../src/utils/commander-rules.js';
import type { ScryfallCard } from '../src/types/scryfall-api.js';
import { AnalyzeDeckCompositionTool } from '../src/tools/analyze-deck-composition.js';
import { SearchAlternativesTool } from '../src/tools/search-alternatives.js';
import { SearchFormatStaplesTool } from '../src/tools/search-format-staples.js';
import { FindSynergisticCardsTool } from '../src/tools/find-synergistic-cards.js';
import { SuggestManaBaseTool } from '../src/tools/suggest-mana-base.js';
import { RateLimitError, ScryfallAPIError } from '../src/types/mcp-types.js';

function card(name: string, oracle_text = '', type_line = 'Legendary Creature — Human', extra: object = {}) {
  return { id: name, oracle_id: name, name, oracle_text, type_line, color_identity: [] as ScryfallCard['color_identity'], cmc: 2,
    legalities: { commander: 'legal' }, prices: {}, rarity: 'rare', ...extra } as ScryfallCard;
}

it.each([
  [card('Vehicle', '', 'Legendary Artifact — Vehicle'), true],
  [card('Ship', '', 'Legendary Artifact — Spacecraft'), false],
  [card('Ship', '', 'Legendary Artifact — Spacecraft', { power: '4', toughness: '5' }), true],
  [card('Walker', '', 'Legendary Planeswalker — Test'), false],
  [card('Walker', 'Walker can be your commander.', 'Legendary Planeswalker — Test'), true],
  [card('Back', '', 'Legendary Creature', { card_faces: [{ type_line: 'Land' }, { type_line: 'Legendary Creature' }] }), false],
  [card('Banned', '', 'Legendary Creature', { legalities: { commander: 'banned' } }), false],
  [card('Unknown', '', 'Legendary Creature', { legalities: {} }), false],
  [card('Background', '', 'Legendary Enchantment — Background'), false],
] as const)('checks single leader %j', (leader, valid) => {
  expect(!commanderIssue([leader])).toBe(valid);
});

const doctor = card('Doctor', '', 'Legendary Creature — Time Lord Doctor');
const companion = card('Companion', 'Doctor’s companion (Reminder.)');
const background = card('Book', '', 'Legendary Enchantment — Background');
it.each([
  [card('A', 'Partner (Reminder.)'), card('B', 'Flying\nPartner'), true],
  [card('A', 'Partner'), card('B', 'Partner with A'), false],
  [card('A', 'Partner with B (Reminder.)'), card('B', 'Partner with A'), true],
  [card('A', 'Partner with B'), card('B', 'Partner with C'), false],
  [card('A', 'Partner—Friends forever'), card('B', 'Friends forever'), true],
  [card('A', 'Partner—Survivors'), card('B', 'Partner—Character select'), false],
  [card('A', 'Partner—Father & son'), card('B', 'Partner—Father & son'), true],
  [card('A', 'Choose a Background'), background, true],
  [card('A', 'Partner'), background, false],
  [companion, doctor, true],
  [companion, card('Other', '', 'Legendary Creature — Human Time Lord Doctor'), false],
  [card('A', 'Partner'), card('B', 'Partner', 'Legendary Creature', { oracle_id: 'A' }), false],
  [card('A', 'Partner'), card('B', 'Partner', 'Creature'), false],
] as const)('validates both partner orders %#', (a, b, valid) => {
  expect(!commanderIssue([a, b])).toBe(valid);
  expect(!commanderIssue([b, a])).toBe(valid);
});

const a = card('North', 'Partner\nWhenever a creature you control attacks, draw a card.', undefined, { color_identity: ['G','B'] });
const b = card('South', 'Partner', undefined, { color_identity: ['G','U'] });
const spell = card('Draw', 'Draw a card.', 'Instant', { color_identity: ['U'] });
const cards = [a, b, spell, card('Other')];
function fixture() {
  const getCard = vi.fn(async ({ identifier }: { identifier: string }) => {
    const match = cards.find(c => c.name === identifier);
    if (!match) throw new ScryfallAPIError('Not found', 404);
    return match;
  });
  const searchCards = vi.fn(async ({ query }: { query: string }) => ({ query, data: [a, b, spell], total_cards: 3, has_more: false }));
  return { client: { getCard, searchCards } as never, getCard, searchCards };
}

it('normalizes combined colors without mutating input cards', () => {
  expect(combinedIdentity([b,a])).toBe('ubg');
  expect(combinedIdentity([a,b,card('Third', '', undefined, { color_identity: ['R','W'] })])).toBe('wubrg');
  expect(combinedIdentity([doctor])).toBe('c');
  expect(a.color_identity).toEqual(['G','B']);
});

it('resolves partners for each suggestion tool and never recommends an active leader', async () => {
  const { client, getCard, searchCards } = fixture();
  const args = { commander_names: ['North', 'South'] };
  const result = await new SearchAlternativesTool(client).execute({ ...args, target_card: 'Draw', direction: 'similar', preserve_function: false });
  expect(result.structuredContent).toMatchObject({ recommendations: [], query: expect.stringContaining('ci<=ubg') });
  expect(getCard.mock.calls.map(([arg]) => arg)).toEqual(['North', 'South', 'Draw'].map(identifier => ({ identifier, match: 'exact' })));
  const staples = await new SearchFormatStaplesTool(client).execute(args);
  expect(staples.structuredContent).toMatchObject({ recommendations: ['Draw'], query: expect.stringContaining('id:ubg') });
  searchCards.mockClear();
  const synergy = await new FindSynergisticCardsTool(client).execute(args);
  expect(synergy.isError).toBeFalsy();
  expect(searchCards).toHaveBeenCalled();
  for (const [call] of searchCards.mock.calls) expect(call.query).toContain('ci<=ubg');
  expect(synergy.structuredContent?.recommendations).not.toContain('South');
  const deck_list = 'North\nSouth\nDraw';
  const plan = await new SuggestManaBaseTool(client).execute({ ...args, deck_list });
  expect(plan.structuredContent).toMatchObject({ verification_query: 't:land ci<=ubg f:commander', mana_sources: { library_size: 98, listed: 1 } });
  const deck = await new AnalyzeDeckCompositionTool(client).execute({ ...args, deck_list });
  expect(deck.structuredContent?.commanders).toMatchObject({ confirmed: true, color_identity: 'UBG', protected_cards: args.commander_names });
});

it.each([['North','Other'], ['North','Missing'], ['North','North'], ['Draw']])(
  'rejects invalid leadership before candidate search %#', async (...commander_names) => {
    const { client, searchCards } = fixture();
    const args = { commander_names, target_card: 'Draw', direction: 'similar' };
    const result = await new SearchAlternativesTool(client).execute(args);
    expect(result.isError).toBe(true);
    expect(searchCards).not.toHaveBeenCalled();
  });

it('preserves diagnostics and protects disputed leaders', async () => {
  const { client } = fixture();
  const result = await new AnalyzeDeckCompositionTool(client).execute({
    deck_list: 'Commander\nNorth\nOther\nDeck\n98 Draw', format: 'commander',
  });
  expect(result.structuredContent).toMatchObject({
    commanders: { confirmed: false, color_identity: null, protected_cards: ['North','Other'] },
    commander_bracket: { provisional: true }, warnings: expect.arrayContaining([expect.stringContaining('cannot be paired')]),
  });
  expect(result.content[0].text).toContain('cannot be paired');
});

it('rejects contradictory commander inputs and colors outside the combined identity', async () => {
  const { client, getCard, searchCards } = fixture();
  const tool = new SearchFormatStaplesTool(client);
  const commander_names = ['North', 'South'];
  expect((await tool.execute({ commander_names, commander: 'North' })).isError).toBe(true);
  expect(getCard).not.toHaveBeenCalled();
  expect((await tool.execute({ commander_names, color_identity: 'W' })).isError).toBe(true);
  expect(searchCards).not.toHaveBeenCalled();
});

it('stops when the second exact leader lookup is throttled', async () => {
  const { client, getCard, searchCards } = fixture();
  getCard.mockResolvedValueOnce(a).mockRejectedValueOnce(new RateLimitError('Wait', 47));
  const result = await new SearchAlternativesTool(client).execute({
    commander_names: ['North', 'South'], target_card: 'Draw', direction: 'similar',
  });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain('Retry after 47s');
  expect(getCard).toHaveBeenCalledTimes(2);
  expect(searchCards).not.toHaveBeenCalled();
});

it('keeps upstream warnings when no eligible alternatives remain', async () => {
  const { client, searchCards } = fixture();
  searchCards.mockImplementationOnce(async ({ query }) => ({
    query, data: [a], total_cards: 1, has_more: false, warnings: ['Limited sample'],
  }));
  const result = await new SearchAlternativesTool(client).execute({
    commander_names: ['North', 'South'], target_card: 'Draw', direction: 'similar',
  });
  expect(result.structuredContent).toMatchObject({ cards: [], warnings: expect.arrayContaining(['Limited sample']) });
  expect(result.content[0].text).toContain('Limited sample');
});
