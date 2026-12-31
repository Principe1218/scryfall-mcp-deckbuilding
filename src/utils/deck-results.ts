import { RateLimitError, ValidationError } from '../types/mcp-types.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import { priceObservation } from '../services/card-lookup.js';
import { cardManaCost, cardManaValue, cardOracleText, cardTypeLine } from './card-faces.js';
import { cardRoles } from './card-roles.js';
import { formatPrinting } from './formatters.js';

export function deckCard(card: ScryfallCard) {
  return {
    ...formatPrinting(card),
    type_line: cardTypeLine(card), mana_value: cardManaValue(card), mana_cost: cardManaCost(card),
    color_identity: card.color_identity ?? [], roles: cardRoles(card), oracle_text: cardOracleText(card),
    prices: priceObservation(card).expired ? {} : card.prices,
  };
}

export function fuzzyWarnings(matches: { requestedName: string; resolvedName: string }[]) {
  return matches.map(match => 'Fuzzy match: ' + match.requestedName + ' -> ' + match.resolvedName);
}

export function suggestionErrorMessage(error: unknown) {
  if (error instanceof RateLimitError) {
    const retry = error.retryAfter ? ` Retry after ${error.retryAfter}s.` : '';
    return 'Rate limit exceeded.' + retry;
  }
  if (error instanceof ValidationError) return 'Validation error: ' + error.message;
  return 'Unexpected error: ' + (error instanceof Error ? error.message : 'Unknown error occurred');
}
