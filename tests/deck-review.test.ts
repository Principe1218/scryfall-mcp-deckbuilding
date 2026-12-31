import { afterEach, expect, it, vi } from 'vitest';
import { deckReviewTools } from '../src/tools/deck-review/index.js';
import { ScryfallAPIError } from '../src/types/mcp-types.js';
import type { ScryfallClient } from '../src/services/scryfall-client.js';

function card(name: string) {
  const base = {
    name, id: name, oracle_id: name, type_line: 'Creature', cmc: 2, oracle_text: '', mana_cost: '{2}',
    legalities: { commander: 'legal', modern: 'legal', vintage: 'legal', brawl: 'legal', standardbrawl: 'legal' },
    color_identity: ['U'], games: ['arena'], prices: { usd: '1.00' }, rarity: 'common',
  };
  switch (name) {
    case 'A':
    case 'B': return { ...base, type_line: 'Legendary Creature', oracle_text: 'Partner' };
    case 'Walker': return { ...base, type_line: 'Legendary Planeswalker', color_identity: [] };
    case 'Mountain': return { ...base, type_line: 'Basic Land — Mountain', cmc: 0, color_identity: ['R'] };
    case 'Island': return { ...base, type_line: 'Basic Land — Island', cmc: 0 };
    case 'Banned': return { ...base, legalities: { commander: 'banned' } };
    case 'Restricted': return { ...base, legalities: { vintage: 'restricted' } };
    case 'Rat': return { ...base, oracle_text: 'A deck can have any number of cards named Rat.' };
    case 'Seven': return { ...base, oracle_text: 'A deck can have up to seven cards named Seven.' };
    case 'abc/1': return { ...base, name: 'Filler', oracle_id: 'Filler' };
    case 'Heavy': return { ...base, cmc: 8 };
    case 'Unknown': return { ...base, prices: {} };
    case 'Missing': throw new ScryfallAPIError('Not found', 404);
    default: return base;
  }
}
function fixture() {
  const getCard = vi.fn(async ({ identifier }: { identifier: string }) => card(identifier));
  const tools = deckReviewTools({ getCard } as unknown as ScryfallClient);
  const call = (name: string, args: object) => tools.find(tool => tool.name === name)!.execute(args);
  return { call, getCard };
}
const deck_list = 'Commander\nA\nB\nDeck\n97 Island\nHeavy';
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['commander', deck_list, 'legal'],
  ['commander', 'Commander\nA\nDeck\n99 Rat', 'legal'],
  ['commander', 'Commander\nA\nDeck\n8 Seven\n91 Island', 'illegal'],
  ['commander', 'Commander\nA\nDeck\n98 Island\nMissing', 'indeterminate'],
  ['commander', 'Commander\nA\nDeck\n99 Island\nSideboard\nFiller', 'illegal'],
  ['commander', 'Commander\nA\nDeck\n99 Island\nMaybeboard\nMissing', 'legal'],
  ['commander', '100 Island', 'illegal'],
  ['commander', 'Commander\nA\nHeavy\nDeck\n98 Island', 'illegal'],
  ['commander', 'Commander\nA\nDeck\n97 Island\nFiller\nFiller (ABC) 1', 'illegal'],
  ['vintage', '58 Island\n2 Restricted', 'illegal'],
  ['modern', '56 Island\n4 Filler\nSideboard\nFiller (ABC) 1', 'illegal'],
  ['modern', '61 Island\nSideboard\n15 Mountain', 'legal'],
  ['modern', '60 Island\nSideboard\n16 Mountain', 'illegal'],
  ['modern', '60 Island\nCompanion\nFiller', 'indeterminate'],
  ['standardbrawl', 'Commander\nWalker\nDeck\n59 Island', 'legal'],
  ['brawl', 'Commander\nWalker\nDeck\n98 Island\nMountain', 'illegal'],
])('checks %s deck %#', async (format, deck_list, status) => {
  const result = await fixture().call('validate_deck_legality', { format, deck_list });
  expect(result.structuredContent).toMatchObject({ status });
  expect(result.content[0].text).toContain(status);
});

it('reports independent legality failures together', async () => {
  const result = await fixture().call('validate_deck_legality', { format: 'commander', deck_list: 'A\nMountain\nBanned', commander_names: ['A'] });
  expect(result.structuredContent?.violations).toEqual(expect.arrayContaining([
    expect.stringContaining('100'), expect.stringContaining('outside U'), expect.stringContaining('banned'),
  ]));
});

it('evaluates each replacement after removing the target and uses existing Game Changers', async () => {
  const { call } = fixture();
  const args = { deck_list: deck_list.replace('97 Island', '94 Island\nMana Drain\nRhystic Study\nForce of Will'),
    candidates: ['Cyclonic Rift', 'Filler', 'A', 'Mountain', 'Missing', 'Banned'], target_bracket: 3 };
  const result = await call('filter_commander_additions', args);
  expect(result.structuredContent).toMatchObject({ current: 3, recommendations: ['Filler'] });
  expect(result.structuredContent?.evaluations).toContainEqual(expect.objectContaining({ name: 'Cyclonic Rift', projected: 4, change: 1 }));
  expect((await call('filter_commander_additions', { ...args, replace: 'Mana Drain' })).structuredContent?.recommendations)
    .toEqual(['Cyclonic Rift', 'Filler']);
  expect((await call('filter_commander_additions', { ...args, replace: 'B' })).isError).toBe(true);
});

it('protects both leaders, lands, known combo pieces and user selections, and prioritizes excess mana', async () => {
  const result = await fixture().call('suggest_deck_cuts', {
    deck_list: deck_list + '\nFiller\nFavorite\nExquisite Blood\nSanguine Bond', keep: ['Favorite'], limit: 5,
  });
  expect(result.structuredContent).toMatchObject({
    protected_cards: expect.arrayContaining(['A','B','Island','Favorite','Exquisite Blood','Sanguine Bond']),
    cuts: [{ name: 'Heavy' }, { name: 'Filler' }],
  });
});
it.each([{ deck_list: '100 Island' }, { deck_list: 'Commander\nA\nDeck\nHeavy' },
  { deck_list, keep: ['typo'] }, { deck_list: deck_list + '\nMissing' }])('withholds unsafe cuts %#', async args => {
  expect((await fixture().call('suggest_deck_cuts', args)).isError).toBe(true);
});

it('compares cards by identity and withholds incomplete price deltas', async () => {
  const { call } = fixture();
  const args = { format: 'commander', before: deck_list, after: deck_list.replace('Heavy', 'Mana Drain') };
  const result = await call('compare_decks', args);
  expect(result.structuredContent).toMatchObject({
    delta: { bracket: 1, cards: 0, usd: 0, strength: expect.any(Number), mana: expect.any(Number) },
    changes: [{ name: 'Heavy', change: -1 }, { name: 'Mana Drain', change: 1 }],
  });
  const partial = await call('compare_decks', { ...args, after: deck_list.replace('Heavy', 'Unknown') });
  expect(result.content[0].text).toContain('usd change: 0');
  expect(partial.content[0].text).toContain('usd change: unavailable');
  expect(partial.structuredContent).toMatchObject({ after: { usd: null }, delta: { usd: null } });
  const same = await call('compare_decks', { format: 'modern', before: 'Filler', after: 'Filler (ABC) 1' });
  expect(same.structuredContent?.changes).toEqual([]);
});

const variant = {
  id: '1-2', status: 'OK', manaNeeded: '{U}', easyPrerequisites: '', notablePrerequisites: 'Two untapped lands',
  uses: ['A','Heavy'].map(name => ({ card: { name }, quantity: 1, mustBeCommander: name === 'A', zoneLocations: ['B'] })),
  produces: [{ feature: { name: 'Infinite mana' } }], requires: [], description: 'Repeat the sequence.',
};
it('requires consent before any lookup, strips metadata and ignores inactive sections and unchecked variants', async () => {
  const { call, getCard } = fixture();
  const almost = { ...variant, id: '1-3', uses: [...variant.uses, { ...variant.uses[1], card: { name: 'Piece' } }] };
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ next: 'more', results: {
    included: [variant, { ...variant, status: 'NW' },
      { ...variant, uses: variant.uses.map(use => ({ ...use, mustBeCommander: true })) }], almostIncluded: [almost],
  } }));
  vi.stubGlobal('fetch', fetch);
  const args = { deck_list: deck_list + ' #private\nSideboard\nPiece' };
  expect((await call('find_deck_combos', args)).isError).toBe(true);
  expect(getCard).not.toHaveBeenCalled();
  const result = await call('find_deck_combos', { ...args, share_with_spellbook: true });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
    commanders: [{ card: 'A', quantity: 1 }, { card: 'B', quantity: 1 }],
    main: [{ card: 'Island', quantity: 97 }, { card: 'Heavy', quantity: 1 }],
  });
  expect(result.structuredContent).toMatchObject({
    included: [{ infinite: true, steps: variant.description, prerequisites: expect.arrayContaining(['{U}']) }],
    almost: [{ missing: ['Piece'] }], skipped: 2, truncated: true,
  });
  expect(result.content[0].text).toContain('Commander Spellbook');
});
it.each([429,503,200])('rejects failed or malformed Spellbook responses %s', async status => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status })));
  const result = await fixture().call('find_deck_combos', { deck_list, share_with_spellbook: true });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
});

it('flags a combined bracket increase even when individual cards fit', async () => {
  const result = await fixture().call('filter_commander_additions', {
    deck_list: deck_list.replace('97 Island', '95 Island\nRhystic Study\nForce of Will'),
    candidates: ['Cyclonic Rift', 'Mana Drain'], target_bracket: 3,
  });
  expect(result.structuredContent).toMatchObject({
    recommendations: ['Cyclonic Rift', 'Mana Drain'], combined: { projected: 4, exceeds_target: true },
  });
  expect(result.content[0].text).toContain('exceeds target');
});

it('blocks an intentional pair under bracket four', async () => {
  const result = await fixture().call('filter_commander_additions', {
    deck_list: deck_list.replace('Heavy', 'Exquisite Blood'), candidates: ['Sanguine Bond'], target_bracket: 3,
  });
  expect(result.structuredContent).toMatchObject({ recommendations: [], evaluations: [{ floor: 4 }] });
});

it('refuses mismatched printings and preserves cancellation of an upstream request', async () => {
  const { call } = fixture();
  const result = await call('suggest_deck_cuts', { deck_list: deck_list + '\nHeavy (ABC) 1' });
  expect(result.isError).toBe(true);
  const controller = new AbortController();
  const { withRequestSignal } = await import('../src/services/request-context.js');
  vi.stubGlobal('fetch', vi.fn(async () => {
    controller.abort();
    throw controller.signal.reason;
  }));
  const pending = withRequestSignal(controller.signal, () => call('find_deck_combos', { deck_list, share_with_spellbook: true }));
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
