import { expect, it, vi } from 'vitest';
import { ScryfallClient } from '../src/services/scryfall-client.js';
import { AnalyzeDeckCompositionTool } from '../src/tools/analyze-deck-composition.js';
import { validateDeck } from '../src/tools/deck-review/legality.js';
import { filterAdditions, suggestCuts } from '../src/tools/deck-review/recommendations.js';
import { fixture, original, records } from './helpers/kilo.js';

const args = { deck_list: original, format: 'commander' as const };

it('preserves overlapping types, curve, color identity, library and missing prices', async () => {
  const { client } = fixture();
  const tool = new AnalyzeDeckCompositionTool(client);
  const full = await tool.execute({ ...args, detail_level: 'full' });
  const report = full.structuredContent!;
  expect(report).toMatchObject({
    total_cards: 100, requested_cards: 100, unresolved: [], diagnostics: [],
    commanders: { names: ['Kilo, Apogee Mind'], color_identity: 'WUR', confirmed: true },
    mana_sources: { library_size: 99, listed: 99 },
    pricing: { complete: false, priced: 99, known_total: 99, missing: [{ name: 'Sword of Truth and Justice' }] },
    assessment: { creature_concentration: { subtype: 'Robot', copies: 29, creatures: 34 }, archetype: 'proliferation' },
    type_breakdown: { lands: 37, artifacts: 52, creatures: 34, instants: 7, sorceries: 3, enchantments: 2, planeswalkers: 1 },
    role_counts: { ramp: 10, removal: 3, board_wipes: 0 },
  });
  expect(report.cards).toHaveLength(87);
  expect(report.cards).toEqual(expect.arrayContaining(['Island','Mountain','Plains'].map((name, i) =>
    expect.objectContaining({ name, quantity: i === 0 ? 6 : 5 }))));
  expect(report.mana_curve).toEqual({ 1: 5, 2: 23, 3: 19, 4: 8, 5: 6, 7: 1, 9: 1 });
  expect(report.average_cmc).toBeCloseTo(186 / 63, 6);
  const summary = await tool.execute({ ...args, detail_level: 'summary' });
  expect(summary.structuredContent?.assessment).toEqual(report.assessment);
  expect(JSON.stringify(summary)).not.toContain('oracle_text');
  expect(JSON.stringify(summary).length).toBeLessThan(JSON.stringify(full).length / 3);
  expect((await tool.execute({ ...args, detail_level: 'invalid' })).isError).toBe(true);
});

it('explains single-commander interactions without treating them as combo evidence', async () => {
  const tool = new AnalyzeDeckCompositionTool(fixture().client);
  const report = (await tool.execute({ ...args, detail_level: 'full' })).structuredContent!;
  const row = (name: string) => report.synergy.cards.find(card => card.name.startsWith(name))!;
  for (const [name, target, label] of [
    ['Kilo', 'Clock of Omens', 'artifact tap cost'], ['Kilo', 'Clock of Omens', 'artifact untap'],
    ['Kilo', 'Tekuthal', 'proliferate replacement'], ['Kilo', 'Darksteel Reactor', 'existing counters'],
    ['Kilo', 'Steel Overseer', 'existing counters'], ['Kilo', 'Thousand-Year Elixir', 'creature untap'],
    ['Kilo', 'Unwinding Clock', 'artifact untap'], ['Tekuthal', 'Throne of Geth', 'proliferate replacement'],
    ['Steel Overseer', 'Arcee', 'artifact creature +1/+1 counters'], ['Steel Overseer', 'Kilo', 'artifact creature distribution'],
    ['Mondrak', 'Mechan Assembler', 'tokens for multiplication'], ["Cathars' Crusade", 'Mechan Assembler', 'creature tokens entering'],
    ['Throne of Geth', 'Mechan Assembler', 'artifact tokens for sacrifice'],
  ]) {
    const source = row(name);
    expect(source.synergizes_with).toContain(row(target).name);
    if (!('relationships' in source)) throw new Error('Missing full evidence');
    const link = source.relationships.find(item => item.card === row(target).name)!;
    expect([...link.enables, ...link.receives].join(' ')).toContain(label);
    expect(link.contribution).toBeGreaterThan(0);
  }
  expect(report.commander_bracket?.combos).toEqual([]);
  expect(row('Metalhead').roles).toEqual(expect.arrayContaining(['sacrifice outlet', 'bounce', 'counter generation']));
  expect(row('Vandalblast').roles).toContain('conditional mass removal');
  expect(row('Tekuthal').roles).toContain('conditional self protection');
  expect(row('Krang, Utrom').roles).toEqual(expect.arrayContaining(['finisher', 'protection']));
  expect(row('Clock of Omens').roles).toEqual(expect.arrayContaining(['tap outlet', 'untap support', 'repeatable engine']));
  const weaker = (await tool.execute({ ...args, deck_list: original.replace('1 Clock of Omens (M13) 202', '1 Island') })).structuredContent!;
  expect(weaker.assessment.commander_links).toBeLessThan(report.assessment.commander_links);
});

function extended() {
  const data = fixture();
  const base = data.cards.get('Island')!;
  for (const name of ['Forest', 'Mana Crypt', 'Evolution Sage', 'Contagion Clasp']) {
    const green = ['Forest', 'Evolution Sage'].includes(name);
    data.cards.set(name, { ...base, name, oracle_id: name, id: name, color_identity: green ? ['G'] : [],
      type_line: name === 'Forest' ? 'Basic Land — Forest' : 'Artifact',
      legalities: { ...base.legalities, commander: name === 'Mana Crypt' ? 'banned' : 'legal' } });
  }
  return data;
}

const replaceIsland = (name: string) => original.replace('6 Island', '1 ' + name + '\n5 Island');
it.each([
  [original, 'legal'], [original.replace('6 Island', '5 Island'), 'illegal'], [original + '1 Island', 'illegal'],
  ...['Sol Ring', 'Forest', 'Evolution Sage', 'Mana Crypt', 'Kilo, Apogee Mind'].map(name => [replaceIsland(name), 'illegal']),
  [original.replace(' //COMMANDER', ''), 'illegal'], [replaceIsland('Unknown'), 'indeterminate'],
  [original.replace('(M13) 202', '(M13) 9999'), 'indeterminate'], [original + 'Sideboard\n1 Island', 'illegal'],
  [original + 'Maybeboard\n1 Mana Crypt', 'legal'],
])('checks legality mutation %#', async (deck_list, status) => {
  expect((await validateDeck(extended().client, { ...args, deck_list })).status).toBe(status);
});

it('explains independent failures and rejects conflicting markings', async () => {
  const { client } = extended();
  await expect(validateDeck(client, { ...args, commander_names: ['Steel Overseer'] })).rejects.toThrow(/conflict/);
  const result = await validateDeck(client, { ...args, deck_list: original + 'Forest\nMana Crypt\nSol Ring' });
  expect(result.violations.length).toBeGreaterThanOrEqual(4);
  const candidates = ['Sol Ring', 'Forest', 'Evolution Sage', 'Contagion Clasp', 'Mana Crypt'];
  const filtered = await filterAdditions(client, { ...args, candidates, target_bracket: 3 });
  expect(filtered.recommendations).toEqual(['Contagion Clasp']);
  for (const [i, reason] of ['Duplicate', 'identity', 'identity', 'Game Changers', 'banned'].entries()) {
    expect(filtered.evaluations[i].reasons.join(' ')).toContain(reason);
  }
});

it.each(['-2','0','1.5','2xx'])('diagnoses malformed quantity %s', async value => {
  await expect(validateDeck(fixture().client, { ...args, deck_list: original.replace('6 Island', value + ' Island') }))
    .rejects.toThrow(/Line 30/);
});

it('preserves critical components and reports replacement versus excess', async () => {
  const { client } = fixture();
  const result = await suggestCuts(client, { ...args, keep: ['Metalhead'], limit: 5 });
  expect(result.excess).toBe(0);
  expect(result.protected_cards).toEqual(expect.arrayContaining(['Kilo, Apogee Mind', 'Metalhead']));
  for (const cut of result.cuts) {
    expect(['Steel Overseer','Arcane Signet','Fellwar Stone','Clock of Omens',...result.protected_cards]).not.toContain(cut.name);
  }
  expect(await suggestCuts(client, { deck_list: original + '1 Island' })).toMatchObject({ excess: 1, cuts: [{}] });
});

it('shares concurrent cold printing groups, preserves reordered prices and reuses the warm cache', async () => {
  const { cards } = fixture();
  const client = new ScryfallClient(undefined, undefined, 'Fixture/1.0');
  const batches: number[] = [];
  const fetch = vi.fn((_url: string, init: RequestInit) => {
    const { identifiers } = JSON.parse(String(init.body)) as { identifiers: typeof records };
    batches.push(identifiers.length);
    const data = identifiers.map(id => cards.get(id.set + '/' + id.collector_number)).reverse();
    return Promise.resolve(Response.json({ data, not_found: [] }));
  });
  vi.stubGlobal('fetch', fetch);
  try {
    const run = () => new AnalyzeDeckCompositionTool(client).execute(args);
    const results = await Promise.all([run(), run()]);
    for (const result of [...results, await run()]) {
      expect(result.structuredContent).toMatchObject({ total_cards: 100, pricing: { priced: 99 } });
    }
    expect(batches).toEqual([75, 12]);
  } finally {
    client.destroy();
    vi.unstubAllGlobals();
  }
});

it('combines editions for gameplay while keeping each requested cost', async () => {
  const { cards, client } = fixture();
  const island = cards.get('Island')!;
  cards.set('abc/7', { ...island, id: 'abc/7', set: 'abc', collector_number: '7', prices: { ...island.prices, usd: '2.00' } });
  const result = await new AnalyzeDeckCompositionTool(client).execute({ deck_list: '2 Island (J25) 86\n1 Island (ABC) 7' });
  expect(result.structuredContent).toMatchObject({
    cards: [{ name: 'Island', quantity: 3, resolution: 'multiple entries' }],
    pricing: { priced: 3, specified_copies: 3, known_total: 4 },
    synergy: { distinct: 1 },
  });
  expect(result.structuredContent?.quotes).toHaveLength(2);
});

it('models rocks only after turn two and records conditional exclusions', async () => {
  const tool = new AnalyzeDeckCompositionTool(fixture().client);
  const report = (await tool.execute(args)).structuredContent!.mana_sources!;
  expect(report.conditional_sources).toEqual(expect.arrayContaining(['Exotic Orchard', 'Spire of Industry', 'Glimmervoid']));
  expect(report.modeled_rocks).toBe(5);
  const early = report.casting.filter(row => row.turn < 3);
  expect(report.casting_with_rock.filter(row => row.turn < 3)).toEqual(early);
  const leader = (rows: typeof early) => rows.find(row => row.cost === '{U}{R}{W}')!.probability;
  expect(leader(report.casting_with_rock)).toBeGreaterThan(leader(report.casting));
  expect((await tool.execute(args)).structuredContent!.mana_sources!.casting_with_rock).toEqual(report.casting_with_rock);
});

it('resolves all six face variants to one Oracle identity', async () => {
  const { cards, client } = fixture();
  const card = cards.get('bot/7')!;
  const tool = new AnalyzeDeckCompositionTool(client);
  for (const name of [card.name, card.name.replace(' // ', ' / '), card.name.split(' // ')[0]]) {
    for (const suffix of ['', ' (BOT) 7']) {
      const result = await tool.execute({ deck_list: name + suffix });
      expect(result.structuredContent?.cards).toMatchObject([{ oracle_id: card.oracle_id }]);
    }
  }
});

it('keeps an explicit printing miss out of fuzzy lookup and pricing', async () => {
  const { cards } = fixture();
  const client = new ScryfallClient(undefined, undefined, 'Fixture/1.0');
  const fetch = vi.fn(() => Promise.resolve(Response.json({
    data: ['eoc/3', 'bot/7', 'm13/202', 'm20/239'].map(key => cards.get(key)),
    not_found: [{ set: 'abc', collector_number: '999' }],
  })));
  vi.stubGlobal('fetch', fetch);
  try {
    const deck_list = ['Kilo, Apogee Mind (EOC) 3 //COMMANDER','Arcee, Sharpshooter (BOT) 7',
      'Clock of Omens (M13) 202','Steel Overseer (M20) 239','Arcane Signet (ABC) 999'].join('\n');
    const result = await new AnalyzeDeckCompositionTool(client).execute({ deck_list });
    expect(result.structuredContent).toMatchObject({
      diagnostics: [{ line: 5 }], pricing: { complete: false, unresolved: 1, priced: 4 },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    client.destroy();
    vi.unstubAllGlobals();
  }
});
