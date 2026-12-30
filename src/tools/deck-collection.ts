import { isCardName, usdCents } from '../services/card-lookup.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import type { Inventory } from '../utils/collection.js';
import { formatPriceEvidence } from '../utils/formatters.js';
import type { DeckCardEntry } from './deck-list.js';

function specified(entry: DeckCardEntry) {
  return !!entry.printing || !isCardName(entry.name);
}

function allocate(inventory: Inventory, entry: DeckCardEntry, card: ScryfallCard) {
  const exact = specified(entry);
  const owned = inventory.reserve(card, entry.quantity, exact);
  const missing = entry.quantity - owned;
  const cents = usdCents(card);
  return {
    name: card.name, requested: entry.quantity, owned, missing,
    ...(exact && { printing: card.set + '/' + card.collector_number }),
    unit_usd: cents === undefined ? null : cents / 100,
    subtotal_usd: cents === undefined && missing ? null : (cents ?? 0) * missing / 100,
    evidence: formatPriceEvidence(card), scryfall_uri: card.scryfall_uri,
  };
}

export function allocateCollection(inventory: Inventory, entries: DeckCardEntry[], cards: Map<string, ScryfallCard>,
  fuzzy: Set<string>) {
  // Reserve specific editions before any name-only request can consume them.
  const ordered = [...entries];
  ordered.sort((a, b) => Number(specified(b)) - Number(specified(a)));
  let unresolved = 0;
  const items = [];
  for (const entry of ordered) {
    const identifier = entry.printing ?? entry.name;
    const card = cards.get(identifier);
    if (!card || fuzzy.has(identifier)) {
      unresolved += entry.quantity;
      continue;
    }
    items.push(allocate(inventory, entry, card));
  }
  const purchases = items.filter(item => item.missing > 0);
  const owned = items.reduce((sum, row) => sum + row.owned, 0);
  const missing = purchases.reduce((sum, row) => sum + row.missing, 0);
  const unpriced = purchases.reduce((sum, row) => sum + (row.unit_usd === null ? row.missing : 0), 0);
  const cents = purchases.reduce((sum, row) => sum + Math.round((row.subtotal_usd ?? 0) * 100), 0);
  const known_usd = (unresolved || unpriced) && missing === unpriced ? null : cents / 100;
  return {
    owned, missing, unresolved, unpriced, complete: !unpriced && !unresolved, known_usd,
    items, purchases, notes: inventory.notes, owned_only: inventory.ownedOnly,
  };
}

export function formatCollection(report: ReturnType<typeof allocateCollection>) {
  const lines = ['**Collection and purchases**', ...report.notes,
    'Active copies owned ' + report.owned + ', missing ' + report.missing + ', unpriced missing ' + report.unpriced + '.'];
  if (report.unresolved) lines.push('Unresolved or fuzzy copies excluded from purchases: ' + report.unresolved + '.');
  for (const row of report.purchases) {
    const label = row.name + (row.printing ? ' (' + row.printing + ')' : '');
    const price = row.subtotal_usd === null ? 'price unknown' : '$' + row.subtotal_usd.toFixed(2);
    lines.push('• Buy ' + row.missing + 'x ' + label + ' — ' + price + ' (' + row.owned + '/' + row.requested + ' owned).');
  }
  if (report.known_usd !== null) lines.push('Known nonfoil purchase subtotal $' + report.known_usd.toFixed(2) + ' USD before shipping and tax.');
  return lines.join('\n') + '\n\n';
}
