import type { ScryfallClient } from '../../services/scryfall-client.js';
import { ValidationError } from '../../types/mcp-types.js';
import type { ScryfallCard } from '../../types/scryfall-api.js';
import { fetchCardMapWithDiagnostics } from '../batch-card-analysis/fetcher.js';
import { type DeckCardEntry, matchesPrintingName, MAX_DECK_LIST_BYTES, parseDeckList } from '../deck-list.js';
import { estimateFromDeck } from './commander-lands.js';
import { analyzeSources, type ManaEntry } from './sources.js';
import { combinedIdentity, commanderIssue } from '../../utils/commander-rules.js';
import { isSameLogicalCard } from '../../utils/card-identity.js';

export function validateManaList(list: unknown, format: string | undefined, size: number) {
  if (list === undefined) return;
  if (format !== 'commander' || size !== 100) {
    throw new ValidationError('deck_list requires a 100-card Commander plan.');
  }
  if (typeof list !== 'string' || !list.trim() || Buffer.byteLength(list) > MAX_DECK_LIST_BYTES) {
    throw new ValidationError(`Supply a nonempty deck_list of up to ${MAX_DECK_LIST_BYTES} UTF-8 bytes.`);
  }
  return list;
}

function includeCommanders(entries: ManaEntry[], commanders: ScryfallCard[]) {
  const marked = entries.filter(entry => entry.commander);
  if (marked.length && (marked.length !== commanders.length ||
      marked.some(entry => !commanders.some(card => isSameLogicalCard(entry.card, card))))) {
    throw new ValidationError('Commander designations and deck_list disagree.');
  }
  for (const card of commanders) {
    const existing = entries.find(entry => isSameLogicalCard(entry.card, card));
    if (existing) existing.commander = true;
    else entries.unshift({ card, commander: true, quantity: 1 });
  }
}

function leaderIdentity(entries: ManaEntry[]) {
  const leaders = entries.filter(entry => entry.commander);
  if (!leaders.length) return;
  for (const leader of leaders) {
    if (leader.quantity !== 1 || entries.some(other => other !== leader && isSameLogicalCard(leader.card, other.card))) {
      throw new ValidationError('Include only one copy of each commander.');
    }
  }
  const cards = leaders.map(entry => entry.card);
  const issue = commanderIssue(cards);
  if (issue) throw new ValidationError(issue);
  return combinedIdentity(cards).toUpperCase();
}

export async function manaDeck(client: ScryfallClient | undefined, list: string | undefined, commanders?: ScryfallCard[]) {
  if (!list) return;
  if (!client) throw new ValidationError('Deck analysis requires a Scryfall client.');
  const { entries } = parseDeckList(list);
  const total = entries.reduce((count, entry) => count + entry.quantity, 0);
  if (!total || total > 100) throw new ValidationError('Supply 1–100 active cards including any commanders.');
  const marked = entries.filter(entry => entry.commander);
  if (marked.some(entry => entry.quantity !== 1) || marked.length > 2) {
    throw new ValidationError('Mark at most two distinct commanders, one copy each.');
  }
  const resolved = await resolveEntries(client, entries);
  if (commanders) includeCommanders(resolved, commanders);
  const identity = leaderIdentity(resolved);
  const sources = analyzeSources(resolved);
  if (!sources) throw new ValidationError('Mark one or two commanders and include at most 100 active cards.');
  return { ...sources, estimate: estimateFromDeck(resolved), identity };
}

async function resolveEntries(client: ScryfallClient, entries: DeckCardEntry[]): Promise<ManaEntry[]> {
  const names = [...new Set(entries.map(entry => entry.printing ?? entry.name))];
  const result = await fetchCardMapWithDiagnostics(client, names, { match: 'exact' });
  if (result.fatalError) throw result.fatalError;
  if (result.rateLimitError) throw result.rateLimitError;
  return entries.map(({ name, printing, quantity, commander }) => {
    const card = result.cards.get(printing ?? name);
    if (!card || (printing && !matchesPrintingName(card, name))) {
      throw new ValidationError(`Cannot resolve ${name}. Check the exact name and printing before planning lands.`);
    }
    return { card, quantity, commander };
  });
}
