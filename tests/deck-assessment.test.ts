import { expect, it } from 'vitest';
import { AnalyzeDeckCompositionTool } from '../src/tools/analyze-deck-composition.js';
import { ScryfallAPIError } from '../src/types/mcp-types.js';

const cards: Record<string, [string, string, number]> = {
  Chief: ['Legendary Creature', '', 3],
  Island: ['Basic Land — Island', '', 0],
  Personal: ['Sorcery', 'Return all lands you control to their owners’ hands.', 3],
  Reset: ['Sorcery', 'Exile all permanents.', 9],
  Rock: ['Artifact', '{T}: Add {G}.', 3],
  Forest: ['Basic Land — Forest', '', 0],
  Scout: ['Creature — Elf', 'Haste', 1],
  Bear: ['Creature — Bear', '', 2],
  Answer: ['Instant', 'Destroy target artifact.', 2],
  Study: ['Sorcery', 'Draw two cards.', 2],
  Payoff: ['Enchantment', 'Whenever you draw a card, you gain 1 life.', 3],
  Collapse: ['Sorcery', 'Destroy all lands.', 4],
  Stretch: ['Sorcery', 'Target player takes two extra turns after this one.', 10],
  Warp: ['Sorcery', 'Target player takes an extra turn after this one.', 5],
  Repeat: ['Sorcery', 'Take an extra turn after this one.', 6],
  Fake: ['Sorcery', 'If an opponent would begin an extra turn, that player skips that turn instead.', 2],
};

async function analyze(deck_list: string, format = 'commander', strategy = 'unknown') {
  const getCard = async ({ identifier: name }: { identifier: string }) => {
    if (name === 'Missing') throw new ScryfallAPIError('Not found', 404);
    const [type_line, oracle_text, cmc] = cards[name] ?? ['Enchantment', '', 3];
    const mana_cost = name === 'Study' ? '{1}{U}' : undefined;
    return { id: name, name, legalities: { commander: 'legal' }, mana_cost, type_line, oracle_text, cmc, prices: {}, color_identity: [], rarity: 'common' };
  };
  const result = await new AnalyzeDeckCompositionTool({ getCard } as never).execute({ deck_list, format, strategy });
  expect(result.isError).toBeUndefined();
  return { report: result.structuredContent!, text: result.content[0].text };
}

it.each([
  ['Sol Ring\nFake\nPanoptic Mirror', 1],
  ['Mana Drain\nEntomb\nDisplacer Kitten', 3],
  ['Ancient Tomb', 4],
  ['Mana Drain\nEntomb\nForce of Will\nDemonic Tutor', 4],
  ['Ancient Tomb\nChrome Mox\nMana Vault\nEntomb\nForce of Will\nMana Drain', 4],
  ['Ancient Tomb\nChrome Mox\nMana Vault\nMox Amber', 5],
  ['Mana Drain\nEntomb\nForce of Will\nDemonic Tutor\nFarewell\nHumility\nRhystic Study', 5],
  ['Collapse', 5],
  ['Personal', 1],
  ['Reset', 5],
  ['Tergrid, God of Fright // Tergrid’s Lantern', 3],
  ['Winter Orb', 5],
  ['Warp', 1],
  ['Stretch', 4],
  ['Warp\nRepeat', 4],
  ["Thassa's Oracle\nDemonic Consultation", 4],
])('reports the provisional rules floor for %s', async (deck, floor) => {
  const { report } = await analyze(deck);
  expect(report.commander_bracket).toMatchObject({ floor, provisional: true });
  expect(report.assessment.strength).toBeNull();
});

it('shows commander and mainboard evidence even on partial lookup and ignores sideboards', async () => {
  const { report, text } = await analyze('Commander\nVito, Thorn of the Dusk Rose\nDeck\nExquisite Blood\nMissing\nSideboard\nBlood Moon');
  expect(report.commander_bracket).toMatchObject({ floor: 4, mass_land_denial: [], provisional: true,
    combos: [{ source: expect.stringContaining('commanderspellbook.com') }] });
  expect(text).toContain('Exquisite Blood');
  expect(report.assessment.strength).toBeNull();
});

it('explains four bounded scores, separates brackets and honors strategy overrides', async () => {
  const list = '22 Forest\n14 Scout\n10 Bear\n6 Study\n6 Answer\n2 Payoff';
  const { report, text } = await analyze(list, 'modern');
  expect(report.commander_bracket).toBeUndefined();
  const a = report.assessment;
  expect(a.archetype).toBe('aggro');
  expect(a.strength).toBe(Math.round((a.mana.score! + a.interaction.score! + a.consistency.score! + a.synergy.score!) / 4));
  expect(text).toContain(a.mana.reason);
  const control = (await analyze(list, 'modern', 'control')).report.assessment;
  expect(control.archetype).toBe('control');
  expect(control.interaction.score).toBeLessThan(a.interaction.score!);
});

it('keeps assessment separate from Game Changers and discounts missing colored sources', async () => {
  const list = 'Commander\nChief\nDeck\n37 Forest\n61 Study\n';
  const basic = (await analyze(list + 'Neutral')).report;
  const changed = (await analyze(list + 'Mana Drain')).report;
  expect(changed.commander_bracket).toMatchObject({ floor: 3, label: 'Clash', provisional: false });
  expect(changed.assessment.strength).toBe(basic.assessment.strength);
  const fixed = (await analyze(list.replace('Forest', 'Island') + 'Neutral')).report;
  expect(fixed.assessment.mana.score).toBeGreaterThan(basic.assessment.mana.score!);
  expect(basic.assessment.mana.reason).toContain('{1}{U}');
});

it.each([
  ['24 Forest\n18 Scout\n18 Study', 'tribal'],
  ['24 Forest\n12 Answer\n24 Study', 'control'],
  ['25 Forest\n10 Rock\n25 Neutral', 'ramp'],
  ['24 Forest\n12 Scout\n6 Answer\n18 Neutral', 'midrange'],
])('infers strategy from %s', async (deck, expected) => {
  const { report } = await analyze(deck, 'modern');
  expect(report.assessment.archetype).toBe(expected);
});

it('withholds scores for a Commander list without a marked leader', async () => {
  const { report } = await analyze('100 Forest');
  expect(report.commander_bracket?.provisional).toBe(true);
  expect(report.assessment.mana.score).toBeNull();
});

it('includes a documented combo in nonland coverage even without matching general triggers', async () => {
  const { report } = await analyze('24 Forest\nHeliod, Sun-Crowned\nWalking Ballista\n34 Neutral', 'modern');
  expect(report.assessment.synergy.score).toBe(67);
});

it.each([
  [9, true, 1], [9, false, 2], [8, true, 2], [7, false, 3], [6, false, 4], [5, false, 4], [4, false, 5],
] as const)('classifies %i setup turns with theme_first %s', async (setup_turns, theme_first, bracket) => {
  const getCard = async ({ identifier: name }: { identifier: string }) => ({
    id: name, name, type_line: 'Creature', cmc: 1, prices: {}, color_identity: [], rarity: 'common',
  });
  const tool = new AnalyzeDeckCompositionTool({ getCard } as never);
  const run = (name: string) => tool.execute({ deck_list: 'Commander\nChief\nDeck\n' + name, setup_turns, theme_first });
  expect((await run('Scout')).structuredContent?.commander_bracket).toMatchObject({
    floor: 1, provisional: true, classification: { bracket },
  });
  expect((await run('Winter Orb')).structuredContent?.commander_bracket?.classification).toEqual({ bracket: 5, label: 'Unlimited' });
});
