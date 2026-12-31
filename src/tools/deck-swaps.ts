import type { Inventory } from '../utils/collection.js';
import { CARD_ID, usdCents } from '../services/card-lookup.js';
import type { ScryfallClient } from '../services/scryfall-client.js';
import type { MagicFormat, ScryfallCard } from '../types/scryfall-api.js';
import { cardManaCost, cardManaValue, cardOracleText, cardTypeLine, extractPrimaryCardType, hasModalLandBack, isFrontFaceLand } from '../utils/card-faces.js';
import { cardOracleId, isSameLogicalCard } from '../utils/card-identity.js';
import { functionalRoles, rankAlternatives, roles } from '../utils/card-roles.js';
import { orderedColors } from '../utils/commander-rules.js';
import { fitsIdentity, identityOf } from '../utils/commander.js';
import { formatPriceEvidence } from '../utils/formatters.js';

export interface PricedEntry {
  card: ScryfallCard;
  cents: number;
  quantity: number;
  commander: boolean;
  specified: boolean;
  evidence: string;
}

function allowedColors(leaders: ScryfallCard[], target: ScryfallCard) {
  if (!leaders.length) return identityOf(target);
  const colors = leaders.map(identityOf).join('').replaceAll('c', '');
  return orderedColors(colors) || 'c';
}

function replacementCriteria(target: PricedEntry, singleton: boolean) {
  const { card, quantity, commander } = target;
  if (commander || quantity > (singleton ? 1 : 4) || isFrontFaceLand(card) || hasModalLandBack(card)) return;
  if (cardManaCost(card).includes('{X}')) return;
  const type = extractPrimaryCardType(cardTypeLine(card));
  const functions = functionalRoles(card);
  if (!type || !functions.length) return;
  return { type, functions, mana: cardManaValue(card) };
}

function swapQuery(card: ScryfallCard, format: MagicFormat, cap: number, identity: string | undefined,
  criteria: ReturnType<typeof replacementCriteria>) {
  const id = cardOracleId(card);
  const same = id && CARD_ID.test(id) ? 'oracleid:' + id : '!' + JSON.stringify(card.name);
  const filters = ['game:paper', 'is:nonfoil', 'f:' + format, 'usd>0', 'usd<=' + cap / 100, 'prefer:usd-low'];
  if (identity) filters.push('ci<=' + identity);
  if (format === 'brawl' || format === 'standardbrawl') filters.push('game:arena');
  if (!criteria) return [...filters, same].join(' ');
  const { type, functions, mana } = criteria;
  const similar = `t:${type} mv>=${Math.max(0, mana - 1)} mv<=${mana + 1} ${roles[functions[0]].query}`;
  return [...filters, `(${same} OR (${similar}))`].join(' ');
}

function preservesEffects(target: ScryfallCard, candidate: ScryfallCard) {
  const original = cardOracleText(target).toLowerCase();
  const replacement = cardOracleText(candidate).toLowerCase();
  const recurringDraw = /at the beginning of your (?:upkeep|end step), (?:you )?draw (?:a card|two cards)(?=\.| and |,)/;
  if (recurringDraw.test(original) && !recurringDraw.test(replacement)) return false;
  const wipe = /\b(?:destroy|exile) all (?:creatures|artifacts|enchantments|nonland permanents)\./.exec(original);
  if (wipe && !replacement.split('\n').some(line => line.startsWith(wipe[0]))) return false;
  return !cardManaCost(candidate).includes('{X}');
}

function roleMatch(cards: ScryfallCard[], target: ScryfallCard, occupied: ScryfallCard[],
  criteria: ReturnType<typeof replacementCriteria>) {
  if (!criteria) return;
  const options = cards.filter(card =>
    !occupied.some(other => isSameLogicalCard(card, other) || card.name === other.name)
    && !isFrontFaceLand(card) && extractPrimaryCardType(cardTypeLine(card)) === criteria.type
    && Math.abs(cardManaValue(card) - criteria.mana) <= 1
    && preservesEffects(target, card));
  return rankAlternatives(options, criteria.functions, target)[0];
}

function comparable(card: ScryfallCard, format: MagicFormat, identity: string | undefined, limit: number) {
  if (card.legalities?.[format] !== 'legal' || !fitsIdentity(card, identity)) return false;
  if (!card.games?.includes('paper') || card.digital || card.oversized || card.nonfoil === false) return false;
  if ((format === 'brawl' || format === 'standardbrawl') && !card.games.includes('arena')) return false;
  if (!card.set || !card.collector_number || !card.scryfall_uri?.startsWith('https://scryfall.com/card/')) return false;
  return (usdCents(card) ?? Infinity) <= limit;
}

export async function cheaperSwap(client: ScryfallClient, target: PricedEntry, format: MagicFormat,
  leaders: ScryfallCard[], occupied: ScryfallCard[],
  options: { max_card_price?: number; inventory?: Inventory; reprintsOnly?: boolean }) {
  const { max_card_price: maxPrice, inventory, reprintsOnly } = options;
  const { card, quantity, cents } = target;
  const limit = Math.min(cents - 1, Math.round((maxPrice ?? Infinity) * 100));
  if (limit < 1) return;
  const singleton = ['commander', 'brawl', 'standardbrawl'].includes(format);
  const identity = singleton ? allowedColors(leaders, card) : undefined;
  const criteria = reprintsOnly ? undefined : replacementCriteria(target, singleton);
  const query = swapQuery(card, format, limit, identity, criteria);
  const result = await client.searchCards({
    query, order: format === 'commander' ? 'edhrec' : 'usd', direction: 'asc', unique: 'cards', limit: 175,
  });
  const candidates = result.data.filter(other => comparable(other, format, identity, limit)
    && (!inventory?.ownedOnly || inventory.available(other, isSameLogicalCard(card, other)) >= quantity));
  candidates.sort((a, b) => Number(a.prices.usd) - Number(b.prices.usd));
  const reprint = candidates.find(other => isSameLogicalCard(card, other) && other.id !== card.id
    && (other.set !== card.set || other.collector_number !== card.collector_number));
  const best = reprint ?? roleMatch(candidates, card, occupied, criteria);
  if (!best) return;
  if (inventory?.ownedOnly) inventory.reserve(best, quantity, !!reprint);
  const price = usdCents(best);
  if (price === undefined) return;
  return {
    card: best,
    swap: {
      from: card.name, from_usd: cents / 100, from_evidence: target.evidence, specified: target.specified,
      to: best.name, to_usd: price / 100, to_evidence: formatPriceEvidence(best), scryfall_uri: best.scryfall_uri,
      quantity, savings_usd: (cents - price) * quantity / 100, query,
      reason: reprint ? 'Same card, cheaper printing' : 'Heuristic role match for ' + criteria?.functions[0],
    },
  };
}
