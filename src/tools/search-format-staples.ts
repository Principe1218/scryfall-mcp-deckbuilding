import { staplesOutput } from '../types/tool-outputs.js';
import { deckCard } from '../utils/deck-results.js';
import { cardRoles, type CardRole } from '../utils/card-roles.js';
import { cardManaValue, isFrontFaceLand } from '../utils/card-faces.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import { ScryfallClient } from '../services/scryfall-client.js';
import { validateCount, validateOptionalChoice } from '../utils/validators.js';
import { ValidationError } from '../types/mcp-types.js';
import { formatSearchResultsAsText } from '../utils/formatters.js';
import { normalizeLowercaseString, normalizeTrimmedString } from '../utils/input-normalization.js';

interface SearchFormatStaplesInput {
  format: string;
  tier?: string;
  role?: string;
  color_identity?: string;
  max_price?: number;
  limit?: number;
}

/**
 * MCP Tool for finding format-legal candidates with transparent heuristics
 */
export class SearchFormatStaplesTool {
  readonly outputSchema = staplesOutput;
  readonly name = 'search_format_staples';
  readonly description = 'Search format-legal candidates using role and mana efficiency heuristics; not tournament metagame data';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      format: {
        type: 'string',
        enum: ['standard', 'modern', 'legacy', 'vintage', 'commander', 'pioneer', 'brawl', 'standardbrawl'],
        description: 'Magic format to analyze'
      },
      tier: {
        type: 'string',
        enum: ['top', 'competitive', 'budget', 'fringe'],
        default: 'competitive',
        description: 'Top favors versatility, competitive favors mana efficiency, budget caps at $5, fringe sorts by name. No tournament data.'
      },
      role: {
        type: 'string',
        enum: ['removal', 'threats', 'utility', 'lands', 'ramp', 'draw', 'counterspells'],
        description: 'Card role in deck archetypes'
      },
      color_identity: {
        type: 'string',
        description: 'Color identity filter (e.g., "wr", "grixis", "colorless")'
      },
      max_price: {
        type: 'number',
        minimum: 0,
        description: 'Maximum price in USD'
      },
      limit: {
        type: 'integer',
        default: 20,
        minimum: 1,
        maximum: 100,
        description: 'Number of results to return'
      }
    },
    required: ['format']
  };

  constructor(private readonly scryfallClient: ScryfallClient) {}

  private normalizeColorIdentityQuery(colorIdentity: string): string {
    const normalized = colorIdentity.toLowerCase();
    
    const colorMappings: Record<string, string> = {
      grixis: 'id:ubr',
      esper: 'id:wub',
      bant: 'id:gwu',
      naya: 'id:rgw',
      jund: 'id:brg',
      mardu: 'id:rwb',
      temur: 'id:gur',
      abzan: 'id:wbg',
      jeskai: 'id:urw',
      sultai: 'id:bug',
      colorless: 'id:c'
    };

    if (colorMappings[normalized]) {
      return colorMappings[normalized];
    }

    if (/^[wubrgc]+$/.test(normalized)) {
      return `id:${normalized}`;
    }

    throw new ValidationError('Color identity must be a supported color or color combination');
  }

  /**
   * Validate parameters
   */
  private validateParams(args: unknown): {
    format: string;
    tier: string;
    role?: string;
    color_identity?: string;
    max_price?: number;
    limit: number;
  } {
    if (!args || typeof args !== 'object') {
      throw new ValidationError('Invalid parameters');
    }

    const params = args as SearchFormatStaplesInput;
    const normalizedFormat = normalizeLowercaseString(params.format);
    const normalizedTier = normalizeLowercaseString(params.tier);
    const normalizedRole = normalizeLowercaseString(params.role);
    const normalizedColorIdentity = normalizeTrimmedString(params.color_identity);

    if (!normalizedFormat || typeof normalizedFormat !== 'string') {
      throw new ValidationError('Format is required and must be a string');
    }

    const validFormats = this.inputSchema.properties.format.enum;
    if (!validFormats.includes(normalizedFormat)) {
      throw new ValidationError(`Format must be one of: ${validFormats.join(', ')}`);
    }

    const tier = (typeof normalizedTier === 'string' ? normalizedTier : undefined) || 'competitive';
    const validTiers = this.inputSchema.properties.tier.enum;
    if (!validTiers.includes(tier)) {
      throw new ValidationError(`Tier must be one of: ${validTiers.join(', ')}`);
    }

    const role = validateOptionalChoice(normalizedRole, 'Role', this.inputSchema.properties.role.enum);

    if (params.max_price !== undefined) {
      if (typeof params.max_price !== 'number' || params.max_price < 0) {
        throw new ValidationError('Max price must be a non-negative number');
      }
    }

    if (params.color_identity !== undefined) {
      if (typeof normalizedColorIdentity !== 'string' || !normalizedColorIdentity) {
        throw new ValidationError('Color identity must be a supported color or color combination');
      }
      this.normalizeColorIdentityQuery(normalizedColorIdentity);
    }

    const limit = validateCount(params.limit, 'Limit', this.inputSchema.properties.limit);

    return {
      format: normalizedFormat,
      tier,
      role,
      color_identity: typeof normalizedColorIdentity === 'string' ? normalizedColorIdentity : undefined,
      max_price: params.max_price,
      limit
    };
  }

  async execute(args: unknown) {
    try {
      // Validate parameters
      const params = this.validateParams(args);

      // Build search query
      const query = this.buildSearchQuery(params);

      const ranked = params.tier === 'top' || params.tier === 'competitive';
      const results = await this.scryfallClient.searchCards({
        query,
        limit: ranked ? 175 : params.limit,
        ...searchOrder(params.format, params.tier),
      });

      const data = ranked ? rankStaples(results.data, params.tier, params.role) : results.data;
      const evidence = describeTier(params.format, params.tier, data.length);
      const responseText = [
        `**Heuristic candidate search:** ${evidence}; this is not tournament metagame data.`,
        '',
        formatSearchResultsAsText({ ...results, data }, 1, params.limit, { allowPageNavigation: false }),
      ].join('\n');

      const cards = data.slice(0, params.limit).map(deckCard);
      return {
        structuredContent: {
          cards, query, evidence, format: params.format, tier: params.tier, sampled: results.data.length,
          recommendations: cards.map(card => card.name), warnings: ['Heuristic candidates only. No tournament data.', ...results.warnings ?? []],
        },
        content: [
          {
            type: 'text',
            text: responseText
          }
        ]
      };

    } catch (error) {
      // Handle validation errors
      if (error instanceof ValidationError) {
        return {
          content: [
            {
              type: 'text',
              text: `Validation error: ${error.message}`
            }
          ],
          isError: true
        };
      }

      // Generic error handling
      return {
        content: [
          {
            type: 'text',
            text: `Unexpected error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`
          }
        ],
        isError: true
      };
    }
  }

  /**
   * Build Scryfall search query based on parameters
   */
  private buildSearchQuery(params: {
    format: string;
    tier: string;
    role?: string;
    color_identity?: string;
    max_price?: number;
  }): string {
    let query = `f:${params.format}`;

    // Add role-specific search terms
    if (params.role) {
      query += ` ${this.getRoleSearchTerms(params.role)}`;
    }

    // Add color identity filter
    if (params.color_identity) {
      const colorFilter = this.normalizeColorIdentityQuery(params.color_identity);
      if (colorFilter) {
        query += ` ${colorFilter}`;
      }
    }

    // Add price filter
    if (params.max_price !== undefined) {
      query += ` usd<=${params.max_price}`;
    }

    if (params.tier === 'budget') query += ' usd<=5';

    return query;
  }

  /**
   * Get search terms for specific card roles
   */
  private getRoleSearchTerms(role: string): string {
    switch (role) {
      case 'removal':
        return '(o:"destroy target" OR o:"exile target" OR o:"damage to any target" OR o:"damage to target creature" OR o:"destroy all creatures" OR o:"exile all creatures" OR o:"-X/-X")';
      case 'threats':
        return '(t:creature OR t:planeswalker) (pow>=3 OR loy>=3)';
      case 'utility':
        return '(t:artifact OR t:enchantment OR (t:instant AND (o:draw OR o:search)))';
      case 'lands':
        return 't:land';
      case 'ramp':
        return '-t:land (o:"add " OR (o:"search your library" o:"onto the battlefield"))';
      case 'draw':
        return 'o:"draw "';
      case 'counterspells':
        return 'function:counterspell';
      default:
        return '';
    }
  }
}

function searchOrder(format: string, tier: string) {
  if (tier === 'budget') return { order: 'usd', direction: 'asc' };
  if (tier === 'fringe') return { order: 'name' };
  if (format === 'commander') return { order: 'edhrec' };
  return { order: 'released', direction: 'desc' };
}

function describeTier(format: string, tier: string, size: number): string {
  if (tier === 'budget') return 'cards priced at most $5, lowest USD price first';
  if (tier === 'fringe') return 'ordered by name';
  const source = format === 'commander' ? 'EDHREC rank' : 'newest printings first';
  const preference = tier === 'top' ? 'versatility then mana efficiency' : 'mana efficiency then versatility';
  return `sampled ${size} by ${source}, ranked by role fit, then ${preference}`;
}

const roleGroups: Record<string, CardRole[]> = {
  removal: ['targeted removal', 'board wipe', 'direct damage'],
  draw: ['card draw'],
  ramp: ['mana production', 'land ramp'],
  counterspells: ['counterspell'],
};

function rankStaples(cards: ScryfallCard[], tier: string, role?: string): ScryfallCard[] {
  const requested = role ? roleGroups[role] : undefined;
  const ranked = cards.map(card => {
    const effects = cardRoles(card);
    const fit = requested ? effects.some(effect => requested.includes(effect)) : effects.length > 0;
    const land = isFrontFaceLand(card);
    // Zero mana on a land isn't a casting-cost advantage over spells.
    const efficiency = land ? 0 : Math.max(0, 6 - cardManaValue(card));
    return { card, fit: Number(fit), efficiency, versatility: effects.length };
  });
  ranked.sort((a, b) => {
    const efficiency = b.efficiency - a.efficiency;
    const versatility = b.versatility - a.versatility;
    if (a.fit !== b.fit) return b.fit - a.fit;
    return tier === 'top' ? versatility || efficiency : efficiency || versatility;
  });
  return ranked.map(item => item.card);
}
