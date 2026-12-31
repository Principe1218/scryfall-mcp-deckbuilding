import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { parseDeckList } from '../src/tools/deck-list.js';
import { AnalyzeDeckCompositionTool } from '../src/tools/analyze-deck-composition.js';
import { GetCardTool } from '../src/tools/get-card.js';

const original = readFileSync('tests/fixtures/decks/kilo-apogee-mind.txt', 'utf8');

it('imports the untouched export with exact printing keys', () => {
  const { entries, sections, diagnostics } = parseDeckList(original);
  expect(entries).toHaveLength(87);
  expect(entries.reduce((n, e) => n + e.quantity, 0)).toBe(100);
  expect(diagnostics).toEqual([]);
  expect(sections.commander).toMatchObject([{ line: 1, printing: 'eoc/3' }]);
  expect(entries[0].commander).toBe(true);
  expect(entries[4].name).toBe('Arcee, Sharpshooter // Arcee, Acrobatic Coupe');
  expect(entries.every(entry => entry.printing)).toBe(true);
});

it('resolves both faces by validating a front lookup and rejects an invented back', async () => {
  const getCard = vi.fn(async ({ identifier }) => identifier === 'Fire' ? {
    name: 'Fire // Ice', type_line: 'Instant', cmc: 4, prices: {}, color_identity: ['U','R'],
  } : undefined);
  const tool = new AnalyzeDeckCompositionTool({ getCard } as never);
  const result = await tool.execute({ deck_list: '1x Fire / Ice\r\n1 Fire // Bogus' });
  expect(result.structuredContent).toMatchObject({ total_cards: 1, diagnostics: [{ line: 2 }] });
});

it('keeps private exceptions out of card and deck responses', async () => {
  const client = { getCard: vi.fn().mockRejectedValue(new Error('Bearer private')) } as never;
  for (const tool of [new GetCardTool(client), new AnalyzeDeckCompositionTool(client)]) {
    const result = await tool.execute({ identifier: 'Opt', deck_list: 'Opt' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private');
  }
});

it('keeps inline notes distinct from commander and face delimiters', () => {
  const parsed = parseDeckList('  1x Fire // Ice (APC) 128 // removal\r\n1 Opt (ELD) 59 *E*\nSideboard\n1 Opt //COMMANDER');
  expect(parsed.entries).toEqual([
    { name: 'Fire // Ice', printing: 'apc/128', quantity: 1 },
    { name: 'Opt', printing: 'eld/59', quantity: 1 },
  ]);
  expect(parsed.sections.mainboard[0]).toMatchObject({ line: 1, annotations: ['removal'], original: expect.stringMatching(/^  1x/) });
  expect(parsed.sections.sideboard).toHaveLength(1);
});
