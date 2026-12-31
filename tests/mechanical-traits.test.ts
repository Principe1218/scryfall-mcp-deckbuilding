import { expect, it } from 'vitest';
import type { ScryfallCard } from '../src/types/scryfall-api.js';
import { connections, synergyProfile } from '../src/utils/card-synergy.js';
import { commanderIssue } from '../src/utils/commander-rules.js';
import { landSource } from '../src/tools/suggest-mana-base/sources.js';
import { knownPairs } from '../src/tools/commander-bracket.js';

function makeCard(name: string, oracle_text: string, type_line = 'Creature — Human') {
  return { id: name, name, type_line, oracle_text, legalities: { commander: 'legal' }, color_identity: [] } as unknown as ScryfallCard;
}

it.each([
  ['aristocrats', 'Sacrifice a creature: Scry 1.', 'Whenever another creature you control dies, each opponent loses 1 life.', 'Creature'],
  ['landfall', 'You may play an additional land on each of your turns.', 'Whenever a land you control enters, draw a card.', 'Enchantment'],
  ['spellslinger', 'Deal 2 damage to any target.', 'Whenever you cast an instant or sorcery spell, draw a card.', 'Instant'],
  ['tribal', '', 'Other Goblins you control get +1/+1.', 'Creature — Goblin'],
  ['reanimation', 'Mill three cards.', 'Return target creature card from your graveyard to the battlefield.', 'Sorcery'],
  ['blink', 'Exile target creature you control, then return it to the battlefield.', 'When this creature enters, draw a card.', 'Instant'],
  ['equipment', 'Equip {2}', 'Whenever you cast an Equipment spell, draw a card.', 'Artifact — Equipment'],
  ['enchantress', 'Enchant creature', 'Whenever you cast an enchantment spell, draw a card.', 'Enchantment — Aura'],
])('links a real resource and payoff for %s', (_, text, payoff, type) => {
  const source = synergyProfile(makeCard('Source', text, type));
  const target = synergyProfile(makeCard('Target', payoff));
  const unrelated = synergyProfile(makeCard('Other', '', 'Creature — Bird'));
  expect(connections(source, [target, unrelated]).synergizes_with).toEqual(['Target']);
  expect(connections(source, [unrelated]).score).toBe(0);
});

it.each([
  ['', ''], ['Counter target spell.', 'Proliferate.'],
  ['Remove a charge counter from this creature: Draw a card.', 'Proliferate.'],
  ['(Put a charge counter on this creature.)', 'Proliferate.'],
  ['Target opponent creates a Treasure token.', 'Sacrifice an artifact: Draw a card.'],
  ['Players can’t put any charge counters on permanents.', 'Proliferate.'],
  ['Target opponent may put a charge counter on this creature.', 'Proliferate.'],
  ['Players can’t put charge counters on permanents.', 'Proliferate.'],
  ['Target opponent proliferates.', 'Put a charge counter on this creature.'],
  ['Put a +1/+1 counter on each artifact creature you control.', 'Remove a charge counter from this creature: Draw a card.'],
])('rejects unsupported links %#', (text, payoff) => {
  const source = synergyProfile(makeCard('One', text));
  const target = synergyProfile(makeCard('Two', payoff));
  expect(connections(source, [target]).score).toBe(0);
});

it('checks five-color fixing separately from leader pairing', () => {
  const land = makeCard('Tower', "{T}: Add one mana of any color in your commander's color identity.", 'Land');
  expect(landSource(land, 'WUBRG').colors).toBe('BGRUW');
  const leader = (name: string, text: string) => makeCard(name, text, 'Legendary Creature — Human');
  const background = makeCard('Story', '', 'Legendary Enchantment — Background');
  expect(commanderIssue([leader('A', 'Partner'), leader('B', 'Partner')])).toBeUndefined();
  expect(commanderIssue([leader('A', 'Choose a Background'), background])).toBeUndefined();
  expect(commanderIssue([leader('A', 'Partner'), background])).toBeTruthy();
});

it('requires both pieces of a documented mana loop', () => {
  const rows = ['Basalt Monolith', 'Rings of Brighthearth'].map(name => ({ card: makeCard(name, '', 'Artifact'), quantity: 1 }));
  expect(knownPairs(rows)).toMatchObject([{ reason: expect.stringContaining('two extra mana') }]);
  expect(knownPairs(rows.slice(1))).toEqual([]);
});
