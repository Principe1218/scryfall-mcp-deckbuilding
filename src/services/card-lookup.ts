import type { ScryfallClient } from './scryfall-client.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import { CACHE_DURATIONS, ScryfallAPIError } from '../types/mcp-types.js';
import { SET_NUMBER } from '../utils/card-identity.js';

export type CardCacheType = 'card_details' | 'card_prices';
export const CARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export { SET_NUMBER };

export function isCardName(identifier: string): boolean {
  return !CARD_ID.test(identifier) && !SET_NUMBER.test(identifier);
}

export interface CollectionResponse {
  data: ScryfallCard[];
  not_found?: Array<{ name?: string; set?: string; collector_number?: string }>;
}

export function collectionIdentifier(name: string) {
  if (!SET_NUMBER.test(name)) return { name };
  const [set, collector_number] = name.split('/');
  return { set, collector_number };
}

function printingKey(item: { set?: string; collector_number?: string }) {
  if (typeof item.set !== 'string' || typeof item.collector_number !== 'string') return;
  return (item.set + '/' + item.collector_number).toLowerCase();
}

// Collection responses can be reordered or incomplete. Only explicit misses
// permit fuzzy fallback. Ambiguous or unaccounted names still need /named.
export function matchCollection(names: string[], response: CollectionResponse) {
  const matches = new Map<string, ScryfallCard | null>();
  const missing = new Set(response.not_found?.map(item => printingKey(item) ?? item.name?.trim().toLowerCase()));
  for (const name of names) {
    const key = name.toLowerCase();
    const byPrinting = SET_NUMBER.test(key);
    const candidates = response.data.filter(card => byPrinting ? printingKey(card) === key :
      card.name?.toLowerCase() === key || card.card_faces?.some(face => face.name?.toLowerCase() === key));
    if (missing.has(key)) {
      if (candidates.length === 0) matches.set(key, null);
    } else if (candidates.length === 1) {
      matches.set(key, candidates[0]);
    }
  }
  return matches;
}

// Metadata follows the cached object without mutating Scryfall's JSON or
// keeping evicted cards alive. Cache hits must never reset the retrieval time.
const observations = new WeakMap<ScryfallCard, number>();

export function recordCardFetch(card: ScryfallCard): void {
  observations.set(card, Date.now());
}

export function priceObservation(card: ScryfallCard) {
  const fetched = observations.get(card);
  return {
    fetchedAt: fetched === undefined ? undefined : new Date(fetched).toISOString(),
    expired: fetched !== undefined && Date.now() - fetched >= CACHE_DURATIONS.card_prices,
  };
}

// Leave headroom for the deck analyzer's 10,000-copy limit.
export function usdCents(card: ScryfallCard): number | undefined {
  const usd = card.prices?.usd;
  if (!usd || !/^\d+(?:\.\d{1,2})?$/.test(usd) || priceObservation(card).expired) return;
  const cents = Math.round(Number(usd) * 100);
  if (cents > 0 && Number.isSafeInteger(cents * 10_000)) return cents;
}

/** Use the same lookup mode and freshness policy for a named quote and its comparisons. */
export async function resolveCardName(client: ScryfallClient, identifier: string, cacheType: CardCacheType,
  options: { allowFuzzy?: boolean; exactMiss?: boolean } = {}) {
  if (!options.exactMiss) {
    try {
      const card = await client.getCard({ identifier, match: 'exact' }, cacheType);
      return { card, fuzzy: false };
    } catch (error) {
      if (!(error instanceof ScryfallAPIError && error.status === 404) ||
          options.allowFuzzy === false || !isCardName(identifier)) throw error;
    }
  }
  return { card: await client.getCard({ identifier }, cacheType), fuzzy: true };
}
