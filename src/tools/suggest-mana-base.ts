import type { ScryfallClient } from '../services/scryfall-client.js';
import { commanderContext, commanderInput } from '../utils/commander.js';
import { manaOutput } from '../types/tool-outputs.js';
import { defaultDeckSize } from '../utils/deck-size.js';
import { validateCount } from '../utils/validators.js';
import { ValidationError } from '../types/mcp-types.js';
import { formatManaBaseResponse, manaAdvice } from './suggest-mana-base/formatter.js';
import {
  calculateColorDistribution,
  planLands,
  generateLandRecommendations
} from './suggest-mana-base/planner.js';
import {
  ManaBaseParams,
  SuggestManaBaseInput
} from './suggest-mana-base/types.js';
import {
  normalizeLowercaseString,
  normalizeStringArray,
  normalizeTrimmedString
} from '../utils/input-normalization.js';

const MANA_BASE_FORMATS = ['standard', 'modern', 'legacy', 'vintage', 'commander', 'pioneer', 'brawl', 'standardbrawl'];

/**
 * MCP Tool for suggesting mana base composition and land recommendations
 */
export class SuggestManaBaseTool {
  readonly outputSchema = manaOutput;
  readonly name = 'suggest_mana_base';
  readonly description = 'Estimate land counts and fixing categories, with a Scryfall query to check individual candidates';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      commander: commanderInput,
      color_requirements: {
        type: 'string',
        description: 'Color requirements (e.g., WU, RBG, WUBRG or C for colorless)'
      },
      deck_size: {
        type: 'integer',
        minimum: 40,
        maximum: 250,
        description: 'Total deck size. Defaults to 100 for Commander and Brawl and 60 for other formats.'
      },
      format: {
        type: 'string',
        enum: MANA_BASE_FORMATS,
        description: 'Format to suggest lands for'
      },
      strategy: {
        type: 'string',
        enum: ['aggro', 'midrange', 'control', 'combo', 'ramp'],
        default: 'midrange',
        description: 'Deck strategy archetype'
      },
      average_cmc: {
        type: 'number',
        minimum: 0,
        maximum: 10,
        description: 'Average mana value of nonlands. For Commander exclude the commander and use spell fronts.'
      },
      cheap_draw_ramp_count: {
        type: 'integer', minimum: 0, maximum: 99,
        description: 'For 100-card Commander with average_cmc, count mainboard draw/ramp spells costing ≤2 or one-mana cyclers once per copy.'
      },
      budget: {
        type: 'string',
        enum: ['budget', 'moderate', 'expensive', 'no_limit'],
        default: 'moderate',
        description: 'Budget constraint for land recommendations'
      },
      special_requirements: {
        type: 'array',
        items: { type: 'string', enum: ['utility_lands'] },
        description: 'Request utility_lands to reserve about 5% of land slots for utility lands.'
      },
      color_intensity: {
        type: 'object',
        properties: {
          W: { type: 'number', minimum: 0, maximum: 10 },
          U: { type: 'number', minimum: 0, maximum: 10 },
          B: { type: 'number', minimum: 0, maximum: 10 },
          R: { type: 'number', minimum: 0, maximum: 10 },
          G: { type: 'number', minimum: 0, maximum: 10 }
        },
        description: 'Color intensity requirements (1-10 scale)'
      }
    },
    anyOf: [{ required: ['color_requirements'] }, { required: ['commander'] }]
  };

  constructor(private readonly scryfallClient?: ScryfallClient) {}

  private validateColors(value: unknown): string {
    const normalizedColorRequirements = normalizeTrimmedString(value);
    if (!normalizedColorRequirements || typeof normalizedColorRequirements !== 'string') {
      throw new ValidationError('Color requirements are required');
    }

    const validColors = new Set(['W', 'U', 'B', 'R', 'G']);
    const colors = normalizedColorRequirements.toUpperCase();
    if (colors === 'C') return colors;
    for (const color of colors) {
      if (!validColors.has(color)) {
        throw new ValidationError(`Invalid color: ${color}. Use W, U, B, R, G or C alone`);
      }
    }
    return [...new Set(colors)].join('');
  }

  private validateIntensity(intensity: ManaBaseParams['color_intensity'], colors: string): void {
    if (intensity === undefined) return;
    if (!intensity || typeof intensity !== 'object' || Array.isArray(intensity)) {
      throw new ValidationError('Color intensity must be an object');
    }

    const validIntensityColors = new Set(['W', 'U', 'B', 'R', 'G']);
    for (const [color, value] of Object.entries(intensity)) {
      if (!validIntensityColors.has(color)) {
        throw new ValidationError(`Invalid color intensity key: ${color}`);
      }

      if (typeof value !== 'number' || value < 0 || value > 10) {
        throw new ValidationError(`Color intensity for ${color} must be between 0 and 10`);
      }
    }

    if (colors.split('').every((color) => (intensity[color] ?? 5) === 0)) {
      throw new ValidationError('At least one required color intensity must be greater than 0');
    }
  }

  private validateRequirements(value: unknown): string[] {
    const requirements = normalizeStringArray(value);
    if (requirements === undefined) return [];
    if (!Array.isArray(requirements) || requirements.some(item => normalizeLowercaseString(item) !== 'utility_lands')) {
      throw new ValidationError('Other special requirements are not supported. Use utility_lands or omit special_requirements.');
    }
    return requirements.length ? ['utility_lands'] : [];
  }

  private validateParams(args: unknown): ManaBaseParams {
    if (!args || typeof args !== 'object') {
      throw new ValidationError('Invalid parameters');
    }

    const params = args as SuggestManaBaseInput;
    const normalizedColors = this.validateColors(params.color_requirements);
    const normalizedFormat = normalizeLowercaseString(params.format);
    const normalizedStrategy = normalizeLowercaseString(params.strategy);
    const normalizedBudget = normalizeLowercaseString(params.budget);

    if (params.format !== undefined &&
        (typeof normalizedFormat !== 'string' || !MANA_BASE_FORMATS.includes(normalizedFormat))) {
      throw new ValidationError(`Format must be one of: ${MANA_BASE_FORMATS.join(', ')}`);
    }

    const format = typeof normalizedFormat === 'string' ? normalizedFormat : undefined;
    const deckSize = validateCount(params.deck_size, 'Deck size', {
      ...this.inputSchema.properties.deck_size, default: defaultDeckSize(format),
    });

    if (params.average_cmc !== undefined) {
      if (typeof params.average_cmc !== 'number' || !Number.isFinite(params.average_cmc) || params.average_cmc < 0 || params.average_cmc > 10) {
        throw new ValidationError('Average CMC must be between 0 and 10');
      }
    }

    this.validateIntensity(params.color_intensity, normalizedColors);

    const strategy = (typeof normalizedStrategy === 'string' ? normalizedStrategy : undefined) || 'midrange';
    const validStrategies = this.inputSchema.properties.strategy.enum;
    if (!validStrategies.includes(strategy)) {
      throw new ValidationError(`Strategy must be one of: ${validStrategies.join(', ')}`);
    }

    const budget = (typeof normalizedBudget === 'string' ? normalizedBudget : undefined) || 'moderate';
    const validBudgets = this.inputSchema.properties.budget.enum;
    if (!validBudgets.includes(budget)) {
      throw new ValidationError(`Budget must be one of: ${validBudgets.join(', ')}`);
    }

    return {
      color_requirements: normalizedColors,
      deck_size: deckSize,
      format,
      strategy,
      average_cmc: params.average_cmc,
      cheap_draw_ramp_count: params.cheap_draw_ramp_count === undefined ? undefined
        : validateCount(params.cheap_draw_ramp_count, 'Cheap draw/ramp count', {
          ...this.inputSchema.properties.cheap_draw_ramp_count, default: 0,
        }),
      budget,
      color_intensity: params.color_intensity,
      special_requirements: this.validateRequirements(params.special_requirements)
    };
  }

  async execute(args: unknown) {
    try {
      const context = await commanderContext(this.scryfallClient, args, 'mana');
      const params = this.validateParams(context.args);
      const estimate = planLands(params);
      const landCount = estimate.land_count;
      const colorDistribution = calculateColorDistribution(params, landCount);
      const landRecommendations = generateLandRecommendations(params, colorDistribution);
      const advice = manaAdvice(params);
      if (params.format === 'commander') advice.tips.unshift(estimate.explanation);
      const responseText = formatManaBaseResponse(
        params,
        landCount,
        colorDistribution,
        landRecommendations,
        advice
      );

      return {
        structuredContent: {
          ...(params.format === 'commander' && { land_estimate: estimate }),
          land_count: landCount, color_distribution: colorDistribution, land_recommendations: landRecommendations,
          verification_query: advice.landQuery, recommendations: advice.tips,
          warnings: ['Land counts and cycles are estimates. Verify individual lands with search_cards.'],
        },
        content: [{
          type: 'text',
          text: responseText
        }]
      };
    } catch (error) {
      if (error instanceof ValidationError) {
        return {
          content: [{
            type: 'text',
            text: `Validation error: ${error.message}`
          }],
          isError: true
        };
      }

      return {
        content: [{
          type: 'text',
          text: `Unexpected error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`
        }],
        isError: true
      };
    }
  }
}
