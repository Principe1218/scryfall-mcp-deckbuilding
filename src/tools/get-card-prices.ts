import { cardManaValue, cardTypeLine, extractPrimaryCardType } from '../utils/card-faces.js';
import { ScryfallClient } from '../services/scryfall-client.js';
import { validateGetCardPricesParams } from '../utils/validators.js';
import { formatCardPrices, formatPrinting } from '../utils/formatters.js';
import { pricesOutput } from '../types/tool-outputs.js';
import { 
  ScryfallAPIError, 
  ValidationError,
  RateLimitError 
} from '../types/mcp-types.js';
import { MagicFormat, Prices, ScryfallCard } from '../types/scryfall-api.js';
import { excludeLogicalCardFromQuery, isSameLogicalCard } from '../utils/card-identity.js';
import { currentRequestSignal } from '../services/request-context.js';
import { resolveCardName } from '../services/card-lookup.js';

type Category = 'Lower' | 'Higher';

function unavailableComparison(category: Category, error: unknown): string {
  const retry = error instanceof RateLimitError && error.retryAfter !== undefined
    ? ` Retry after ${error.retryAfter}s.` : '';
  return `\n\n${category}-priced comparisons unavailable.${retry}`;
}

const getPriceForCurrency = (prices: Prices, currency: string): string | undefined =>
  prices[currency as keyof Prices] ?? undefined;

function formatLegality(card: ScryfallCard, format: MagicFormat) {
  const legality = card.legalities[format];
  const heading = `\n\n**${format.toUpperCase()} Legality:** ${legality || 'Unknown'}`;
  if (legality === 'legal' || legality === 'banned' || legality === 'restricted') {
    return heading + ` - This card is ${legality} in ${format}`;
  }
  return heading;
}

function priceErrorMessage(error: unknown, identifier: string) {
  if (error instanceof ValidationError) return `Validation error: ${error.message}`;
  if (error instanceof RateLimitError) {
    const retry = error.retryAfter ? ` Retry after ${error.retryAfter}s.` : '';
    return `Rate limit exceeded.${retry} Please wait and try again.`;
  }
  if (error instanceof ScryfallAPIError) {
    switch (error.status) {
      case 404: return `Card not found: "${identifier}". Please check the card name, set code, or ID.`;
      case 422: return 'Invalid card identifier format. Use card name, "SET/NUMBER", or Scryfall UUID.';
      case 429: return 'Rate limit exceeded. Please wait a moment and try again.';
      default: return `Scryfall API error: ${error.message}`;
    }
  }
  return `Unexpected error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`;
}

/**
 * MCP Tool for retrieving card price information
 */
export class GetCardPricesTool {
  readonly name = 'get_card_prices';
  readonly outputSchema = pricesOutput;
  readonly description = 'Get current price information for a Magic: The Gathering card by name, set/number, or Scryfall ID';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      card_identifier: {
        type: 'string',
        description: 'Card name, set/number, or Scryfall ID'
      },
      currency: {
        type: 'string',
        enum: ['usd', 'eur', 'tix'],
        description: 'Currency type for prices',
        default: 'usd'
      },
      format_context: {
        type: 'string',
        enum: ['standard', 'modern', 'legacy', 'vintage', 'commander', 'pioneer'],
        description: 'Show price relevance for specific format'
      },
      include_alternatives: {
        type: 'boolean',
        description: 'Include lower- and higher-priced same-type, same-mana-value candidates; not verified upgrades',
        default: false
      },
      include_history: {
        type: 'boolean',
        description: 'Include price trend data (not implemented in Scryfall API)',
        default: false
      }
    },
    required: ['card_identifier']
  };

  constructor(private readonly scryfallClient: ScryfallClient) {}

  private async comparePrices(card: ScryfallCard, currency: string, currentPrice: number,
    category: Category, format?: MagicFormat) {
    const type = extractPrimaryCardType(cardTypeLine(card));
    const operator = category === 'Lower' ? '<' : '>';
    const clauses = [
      type ? `t:${type}` : '',
      `cmc:${cardManaValue(card)}`,
      `${currency}${operator}${currentPrice}`,
      format ? `f:${format}` : '',
    ];
    const { data } = await this.scryfallClient.searchCards({
      query: excludeLogicalCardFromQuery(clauses.filter(Boolean).join(' '), card),
      limit: 3,
      unique: 'cards',
    });
    const candidates = data.filter(alt => {
      if (isSameLogicalCard(alt, card)) return false;
      const price = Number.parseFloat(getPriceForCurrency(alt.prices, currency) ?? '');
      return category === 'Lower' ? price < currentPrice : price > currentPrice;
    }).slice(0, 3);
    if (!candidates.length) return '';
    const rows = candidates.map(alt =>
      `- ${alt.name}: ${currency.toUpperCase()} ${getPriceForCurrency(alt.prices, currency)}`);
    return `\n\n*${category}-Priced Candidates:*\n${rows.join('\n')}`;
  }

  private async getAlternatives(card: ScryfallCard, currency: string, format?: MagicFormat) {
    const currentPrice = Number.parseFloat(getPriceForCurrency(card.prices, currency) ?? '');
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
      return '\n\n**Heuristic price comparisons:** Price data not available for comparison.';
    }

    let text = '\n\n**Heuristic price comparisons:** Same primary type and mana value; not verified functional alternatives or upgrades.';
    for (const category of ['Lower', 'Higher'] as const) {
      try {
        text += await this.comparePrices(card, currency, currentPrice, category, format);
      } catch (error) {
        currentRequestSignal()?.throwIfAborted();
        text += unavailableComparison(category, error);
        // Avoid waiting through the shared throttle window for the second search.
        if (category === 'Lower' && error instanceof RateLimitError) {
          return text + unavailableComparison('Higher', error);
        }
      }
    }
    return text;
  }

  async execute(args: unknown) {
    let identifier = 'unknown';
    try {
      const params = validateGetCardPricesParams(args);
      identifier = params.card_identifier;
      const { card, fuzzy } = await resolveCardName(this.scryfallClient, identifier, 'card_prices');
      let text = fuzzy ? `Fuzzy match: ${identifier} -> ${card.name}\n\n` : '';
      text += formatCardPrices(card, params.currency);
      if (params.format_context) text += formatLegality(card, params.format_context);
      if (params.include_alternatives) {
        text += await this.getAlternatives(card, params.currency, params.format_context);
      }
      if (params.include_history) {
        text += '\n\nNote: Price history is not available through the Scryfall API.';
      }

      return {
        structuredContent: {
          ...formatPrinting(card), fuzzy, currency: params.currency, prices: card.prices, legalities: card.legalities,
        },
        content: [{ type: 'text', text }],
      };
    } catch (error) {
      currentRequestSignal()?.throwIfAborted();
      return { content: [{ type: 'text', text: priceErrorMessage(error, identifier) }], isError: true };
    }
  }
}
