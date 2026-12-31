import { ValidationError } from '../types/mcp-types.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import { isSameLogicalCard } from '../utils/card-identity.js';
import { validateCardIdentifier } from '../utils/validators.js';
import { matchesPrintingName, type DeckCardEntry } from './deck-list.js';

export const commanderNamesInput = {
  type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', minLength: 1, maxLength: 200 },
  description: 'Exact names of all active commanders, including partners. Defaults format to Commander.',
};

export function validateCommanderNames(value: unknown): string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) {
    throw new ValidationError('Provide one or two commander names.');
  }
  return value.map((name: unknown) => {
    if (typeof name !== 'string') throw new ValidationError('Commander names must be strings.');
    validateCardIdentifier(name);
    return name.trim();
  });
}

function potentialCommander(card: ScryfallCard) {
  const front = card.card_faces?.[0] ?? card;
  const type = front.type_line ?? '';
  return /can be your commander/i.test(front.oracle_text ?? '')
    || (/\blegendary\b/i.test(type) && (/\b(creature|background)\b/i.test(type)
      || (front.power !== undefined && front.toughness !== undefined)));
}

function markCommanders(entries: DeckCardEntry[], lookup: (entry: DeckCardEntry) => ScryfallCard | undefined,
  fuzzy: Set<string>, designations?: string[]) {
  const marked = entries.filter(entry => entry.commander);
  if (!designations) return marked;
  const selected = new Set<DeckCardEntry>();
  for (const name of designations) {
    const matches = entries.filter(entry => {
      const card = lookup(entry);
      return card && !fuzzy.has(entry.name) && matchesPrintingName(card, name);
    });
    if (matches.length !== 1 || selected.has(matches[0])) {
      throw new ValidationError('Each commander name must match a distinct active card exactly.');
    }
    selected.add(matches[0]);
  }
  if (marked.length && (marked.length !== selected.size || marked.some(entry => !selected.has(entry)))) {
    throw new ValidationError('Commander names conflict with deck markings.');
  }
  if (!marked.length) {
    for (const entry of selected) entry.commander = true;
    marked.push(...selected);
  }
  return marked;
}

export function identifyCommanders(entries: DeckCardEntry[], cards: Map<string, ScryfallCard>,
  fuzzy: Set<string>, designations?: string[]) {
  const lookup = (entry: DeckCardEntry) => cards.get(entry.printing ?? entry.name);
  const marked = markCommanders(entries, lookup, fuzzy, designations);
  const confirmed = marked.length > 0 && marked.length <= 2 && marked.every(entry => {
    const leader = lookup(entry);
    if (!leader || entry.quantity !== 1 || fuzzy.has(entry.name)) return false;
    // Another printing or alias must not become an unprotected replacement target.
    return !entries.some(other => {
      const card = lookup(other);
      return other !== entry && card && isSameLogicalCard(card, leader);
    });
  });
  const names = marked.map(entry => lookup(entry)?.name ?? entry.name);
  const candidates = confirmed ? [] : [...new Set([...cards.values()].filter(potentialCommander).map(card => card.name))];
  const protected_cards = [...new Set([...names, ...candidates])];
  const possible = protected_cards.length ? ' Possible commanders: ' + protected_cards.join(' / ') + '.' : '';
  const guidance = confirmed
    ? 'Never cut or replace the designated commander(s): ' + names.join(' + ') + '.'
    : 'Confirm the commander(s) before recommending cuts. Mark them under Commander followed by Deck for the mainboard.'
      + possible;
  return { confirmed, names, candidates, protected_cards, guidance };
}
