import { ValidationError } from '../types/mcp-types.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import { isSameLogicalCard } from '../utils/card-identity.js';
import { combinedIdentity, commanderIssue, potentialCommander } from '../utils/commander-rules.js';
import { matchesPrintingName, type DeckCardEntry } from './deck-list.js';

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
  const resolved = marked.length > 0 && marked.length <= 2 && marked.every(entry => {
    const leader = lookup(entry);
    if (!leader || entry.quantity !== 1 || fuzzy.has(entry.name)) return false;
    // Another printing or alias must not become an unprotected replacement target.
    return !entries.some(other => {
      const card = lookup(other);
      return other !== entry && card && isSameLogicalCard(card, leader);
    });
  });
  const leaders = marked.flatMap(entry => lookup(entry) ?? []);
  const issue = resolved ? commanderIssue(leaders) : 'Confirm one or two distinct commanders using exact names.';
  const confirmed = !issue;
  const color_identity = confirmed ? combinedIdentity(leaders).toUpperCase() : null;
  const names = marked.map(entry => lookup(entry)?.name ?? entry.name);
  const candidates = confirmed ? [] : [...new Set([...cards.values()].filter(potentialCommander).map(card => card.name))];
  const protected_cards = [...new Set([...names, ...candidates])];
  const possible = protected_cards.length ? ' Possible commanders: ' + protected_cards.join(' / ') + '.' : '';
  const guidance = confirmed
    ? 'Never cut or replace the designated commander(s): ' + names.join(' + ') + '. Color identity: ' + color_identity + '.'
    : issue + ' Withhold cuts until confirmed. Mark them under Commander followed by Deck for the mainboard.'
      + possible;
  return { confirmed, color_identity, names, candidates, protected_cards, guidance };
}
