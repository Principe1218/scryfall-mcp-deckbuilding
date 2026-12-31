import type { ScryfallClient } from '../../services/scryfall-client.js';
import type { ScryfallCard } from '../../types/scryfall-api.js';
import { ValidationError } from '../../types/mcp-types.js';
import { validateCardIdentifier } from '../../utils/validators.js';
import { fetchCardMapWithDiagnostics } from '../batch-card-analysis/fetcher.js';
import { matchesPrintingName, MAX_DECK_LIST_BYTES, parseDeckList, type DeckCardEntry } from '../deck-list.js';
import type { ManaEntry } from '../suggest-mana-base/sources.js';
import { identifyCommanders } from '../deck-commanders.js';

export function parseReviewList(list: string) {
  if (Buffer.byteLength(list) > MAX_DECK_LIST_BYTES) throw new ValidationError('Deck list exceeds the byte limit.');
  const parsed = parseDeckList(list);
  if (!parsed.entries.length) throw new ValidationError('Provide at least one active card.');
  return parsed;
}

export function count(rows: { quantity: number }[]) {
  return rows.reduce((sum, row) => sum + row.quantity, 0);
}

export async function exactCards(client: ScryfallClient, entries: DeckCardEntry[]) {
  if (entries.length > 150 || count(entries) > 10000) throw new ValidationError('Maximum 150 entries and 10000 copies.');
  for (const row of entries) {
    validateCardIdentifier(row.printing ?? row.name);
    if (!Number.isSafeInteger(row.quantity) || row.quantity < 1 || row.quantity > 1000) {
      throw new ValidationError('Use 1 to 1000 copies per row.');
    }
  }
  const keys = [...new Set(entries.map(row => row.printing ?? row.name))];
  const result = await fetchCardMapWithDiagnostics(client, keys, { match: 'exact', fallbackToFuzzy: false });
  if (result.fatalError) throw result.fatalError;
  if (result.rateLimitError) throw result.rateLimitError;
  return result.cards;
}

export function resolveRows(rows: DeckCardEntry[], cards: Map<string, ScryfallCard>, unknown: string[], lines?: Map<string, number[]>): ManaEntry[] {
  return rows.flatMap(row => {
    const card = cards.get(row.printing ?? row.name);
    if (!card || (row.printing && !matchesPrintingName(card, row.name))) {
      const numbers = lines?.get(row.printing ?? row.name);
      const prefix = numbers ? 'Line ' + numbers.join(', ') + ': ' : '';
      unknown.push(prefix + 'Check exact card or printing for ' + row.name);
      return [];
    }
    return [{ card, quantity: row.quantity, commander: row.commander }];
  });
}

export interface CommanderList { deck_list: string; commander_names?: string[] }

export async function commanderDeck(client: ScryfallClient, input: CommanderList) {
  const { entries, diagnostics, lines } = parseReviewList(input.deck_list);
  const cards = await exactCards(client, entries);
  const unknown = diagnostics.map(row => row.message);
  const leaders = identifyCommanders(entries, cards, new Set(), input.commander_names);
  const rows = resolveRows(entries, cards, unknown, lines);
  if (unknown.length) throw new ValidationError(unknown.join(' '));
  if (!leaders.confirmed) throw new ValidationError(leaders.guidance);
  return rows;
}
