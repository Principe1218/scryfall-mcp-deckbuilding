import type { ScryfallClient } from '../../services/scryfall-client.js';
import { ValidationError } from '../../types/mcp-types.js';
import type { ScryfallCard } from '../../types/scryfall-api.js';
import { fetchCardMapWithDiagnostics } from '../batch-card-analysis/fetcher.js';
import { type DeckCardEntry, matchesPrintingName, MAX_DECK_LIST_BYTES, parseDeckList } from '../deck-list.js';
import { estimateFromDeck } from './commander-lands.js';
import { analyzeSources, type ManaEntry } from './sources.js';
import { identityOf } from '../../utils/commander.js';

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

function includeCommander(entries: ManaEntry[], commander: ScryfallCard) {
  const marked = entries.filter(entry => entry.commander);
  if (!marked.length) {
    entries.unshift({ card: commander, commander: true, quantity: 1 });
  } else if (marked.length !== 1 || marked[0].card.name !== commander.name) {
    throw new ValidationError('Commander and deck_list disagree. For partners use combined color_requirements without commander.');
  }
}

export async function manaDeck(client: ScryfallClient | undefined, list: string | undefined, commander?: ScryfallCard) {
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
  if (commander) includeCommander(resolved, commander);
  const sources = analyzeSources(resolved);
  if (!sources) throw new ValidationError('Mark one or two commanders and include at most 100 active cards.');
  const leaders = resolved.filter(entry => entry.commander);
  const colors = leaders.map(entry => identityOf(entry.card)).join('').replaceAll('c', '');
  const identity = leaders.length ? colors.toUpperCase() || 'C' : undefined;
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
