import { readFileSync } from 'node:fs';
import { ScryfallAPIError } from '../../src/types/mcp-types.js';
import type { ScryfallClient } from '../../src/services/scryfall-client.js';
import type { ScryfallCard } from '../../src/types/scryfall-api.js';

export const original = readFileSync('tests/fixtures/decks/kilo-apogee-mind.txt', 'utf8');
export const records: ScryfallCard[] = JSON.parse(readFileSync('tests/fixtures/decks/kilo.json', 'utf8'));

export function fixture() {
  const cards = new Map<string, ScryfallCard>();
  for (const item of records) {
    const key = item.set + '/' + item.collector_number;
    const card = { ...item, id: key, prices: { usd: item.set === 'aa1' ? null : '1.00' }, rarity: 'common' } as ScryfallCard;
    for (const name of [key, item.name, item.name.split(' // ')[0]]) cards.set(name, card);
  }
  let calls = 0;
  const client = { getCard({ identifier }: { identifier: string }) {
    calls++;
    const card = cards.get(identifier);
    if (!card) throw new ScryfallAPIError('Not found', 404);
    return Promise.resolve(card);
  } } as unknown as ScryfallClient;
  return { cards, client, calls: () => calls };
}
