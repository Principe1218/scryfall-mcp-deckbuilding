import type { ScryfallCard } from '../types/scryfall-api.js';
import { ValidationError } from '../types/mcp-types.js';

const maxBytes = 2 * 1024 * 1024;
const maxRows = 25_000;

export const collectionInputs = {
  collection_csv: {
    type: 'string', maxLength: maxBytes,
    description: 'Optional ManaBox or Moxfield CSV text. Processed in memory by this server for this request. Use local stdio for private collections.',
  },
  owned_only: {
    type: 'boolean', default: false,
    description: 'Require collection_csv and restrict recommendations to owned cards. Deck analysis still reports all missing copies.',
  },
};

function invalid(row: number, message: string): never {
  throw new ValidationError('Collection CSV record ' + row + ' — ' + message);
}

function quoted(csv: string, start: number, row: number) {
  const parts: string[] = [];
  let from = start + 1;
  while (from <= csv.length) {
    const end = csv.indexOf('"', from);
    if (end < 0) invalid(row, 'Unclosed quote.');
    parts.push(csv.slice(from, end));
    if (csv[end + 1] !== '"') return { value: parts.join('"'), next: end + 1 };
    from = end + 2;
  }
  return invalid(row, 'Unclosed quote.');
}

function field(csv: string, start: number, row: number) {
  if (csv[start] === '"') return quoted(csv, start, row);
  let next = start;
  while (next < csv.length && !',\r\n'.includes(csv[next])) {
    if (csv[next] === '"') invalid(row, 'Unexpected quote.');
    next++;
  }
  return { value: csv.slice(start, next), next };
}

function afterRecord(csv: string, end: number, row: number) {
  if (csv[end] === '\r' && csv[end + 1] === '\n') return end + 2;
  if (end === csv.length || csv[end] === '\r' || csv[end] === '\n') return end + 1;
  return invalid(row, 'Expected comma or newline.');
}

function* records(csv: string) {
  let start = csv.startsWith('\uFEFF') ? 1 : 0;
  let record = 1;
  let fields: string[] = [];
  while (start <= csv.length) {
    const { value, next } = field(csv, start, record);
    fields.push(value.trim());
    if (fields.length > 64) invalid(record, 'Maximum 64 columns.');
    if (csv[next] === ',') {
      start = next + 1;
      continue;
    }
    start = afterRecord(csv, next, record);
    if (fields.length > 1 || fields[0]) yield { fields, record };
    fields = [];
    record++;
    if (record > maxRows + 1 && start < csv.length) invalid(record, 'Maximum 25,000 data rows.');
  }
}

function columns(header: string[]) {
  const keys = header.map(key => key.toLowerCase().replaceAll(/[\s_-]/g, ''));
  function column(...aliases: string[]) {
    const matches = keys.filter(key => aliases.includes(key));
    if (matches.length > 1) invalid(1, 'Ambiguous column headers.');
    return keys.indexOf(matches[0]);
  }
  const name = column('name', 'cardname');
  const count = column('quantity', 'count');
  if (name < 0 || count < 0) invalid(1, 'Expected Name and Quantity or Count headers.');
  return { name, count, width: keys.length, set: column('edition', 'setcode', 'set'),
    number: column('collectornumber'), proxy: column('proxy'), binder: column('bindertype') };
}

function key(name: string) {
  return name.normalize('NFC').toLowerCase().replaceAll('’', "'").replaceAll(/\s+/g, ' ').trim();
}

type Stock = Map<string, Map<string, number>>;

function addRow(stock: Stock, header: ReturnType<typeof columns>, fields: string[], row: number) {
  if (fields.length !== header.width) invalid(row, 'Column count differs from header.');
  const name = key(fields[header.name]);
  const raw = fields[header.count];
  if (!name || !/^\d+$/.test(raw) || Number(raw) > 1_000_000) invalid(row, 'Expected a name and 0–1,000,000 copies.');
  const binder = fields[header.binder]?.toLowerCase();
  if (binder && !['binder', 'collection'].includes(binder)) return false;
  const proxy = fields[header.proxy]?.toLowerCase();
  if (proxy && !['false', '0', 'no', 'n'].includes(proxy)) return false;
  const set = fields[header.set]?.toLowerCase();
  const number = fields[header.number]?.toLowerCase();
  const printing = set && number ? set + '/' + number : '';
  const copies = stock.get(name) ?? new Map<string, number>();
  copies.set(printing, (copies.get(printing) ?? 0) + Number(raw));
  stock.set(name, copies);
  return true;
}

export class Inventory {
  private readonly stock: Stock = new Map();
  readonly notes: string[];

  constructor(csv: string, readonly ownedOnly: boolean) {
    let header: ReturnType<typeof columns> | undefined;
    let excluded = 0;
    for (const { fields, record } of records(csv)) {
      if (!header) header = columns(fields);
      else if (!addRow(this.stock, header, fields, record)) excluded++;
    }
    if (!header) invalid(1, 'Missing header.');
    this.notes = [ownedOnly ? 'Owned only. Matching by card name within sampled candidates. Printing and finish may differ.'
      : 'Ownership counts combine printings by name unless a deck printing is specified. Finish is ignored.'];
    if (excluded) this.notes.push('Excluded proxy or non-binder rows: ' + excluded + '.');
  }

  private holdings(card: ScryfallCard) {
    const names = new Set([key(card.name), key(card.name.split(' // ')[0])]);
    if (card.printed_name) names.add(key(card.printed_name));
    return [...names].flatMap(name => this.stock.get(name) ?? []);
  }

  available(card: ScryfallCard, exact = false) {
    let count = 0;
    const printing = (card.set + '/' + card.collector_number).toLowerCase();
    for (const holdings of this.holdings(card)) {
      if (exact) count += holdings.get(printing) ?? 0;
      else for (const copies of holdings.values()) count += copies;
    }
    return count;
  }

  reserve(card: ScryfallCard, quantity: number, exact: boolean) {
    const printing = (card.set + '/' + card.collector_number).toLowerCase();
    let remaining = quantity;
    for (const holdings of this.holdings(card)) {
      for (const [id, copies] of holdings) {
        if (exact && id !== printing) continue;
        const taken = Math.min(remaining, copies);
        holdings.set(id, copies - taken);
        remaining -= taken;
        if (!remaining) return quantity;
      }
    }
    return quantity - remaining;
  }

  allows(card: ScryfallCard) {
    return !this.ownedOnly || this.available(card) > 0;
  }
}

export function readCollection(args: unknown) {
  if (!args || typeof args !== 'object') return;
  const { collection_csv: csv, owned_only: only = false } = args as Record<string, unknown>;
  if (typeof only !== 'boolean') throw new ValidationError('owned_only must be a boolean.');
  if (csv === undefined && !only) return;
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > maxBytes) {
    throw new ValidationError('Provide collection_csv as CSV text up to 2 MiB. Required for owned_only.');
  }
  return new Inventory(csv, only);
}

export function ownership(inventory: Inventory | undefined, card: ScryfallCard) {
  return inventory ? { owned_quantity: inventory.available(card) } : {};
}

export function formatOwnership(cards: { name: string; owned_quantity?: number }[]) {
  if (!cards.length || cards[0].owned_quantity === undefined) return '';
  return '\n\nOwned copies by name\n' + cards.map(card => '• ' + card.name + ' — ' + card.owned_quantity).join('\n');
}
