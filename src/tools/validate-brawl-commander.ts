import { ScryfallClient } from '../services/scryfall-client.js';
import { ValidationError, ScryfallAPIError } from '../types/mcp-types.js';
import { validateCardIdentifier } from '../utils/validators.js';
import { COLORLESS_BRAWL_LANDS, formatBrawlCardPool, formatCard } from '../utils/formatters.js';
import { ScryfallCard } from '../types/scryfall-api.js';
import { brawlOutput } from '../types/tool-outputs.js';
import { defaultDeckSize } from '../utils/deck-size.js';
import { cardOracleId } from '../utils/card-identity.js';
import { normalizeLowercaseString, normalizeTrimmedString } from '../utils/input-normalization.js';

interface ValidateBrawlCommanderInput {
  card_identifier: string;
  format: 'brawl' | 'standardbrawl';
}

/**
 * MCP Tool for validating if a card can be a legal Brawl commander
 */
export class ValidateBrawlCommanderTool {
  readonly name = 'validate_brawl_commander';
  readonly outputSchema = brawlOutput;
  readonly description = 'Validate if a card can be a legal commander in Brawl or Standard Brawl formats';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      card_identifier: {
        type: 'string',
        description: 'Card name, set code+collector number, or Scryfall ID to validate'
      },
      format: {
        type: 'string',
        enum: ['brawl', 'standardbrawl'],
        description: 'Arena format to validate for (brawl = 100 cards, standardbrawl = 60 cards)'
      }
    },
    required: ['card_identifier', 'format']
  };

  constructor(private readonly scryfallClient: ScryfallClient) {}

  /**
   * Validate parameters
   */
  private validateParams(args: unknown): {
    card_identifier: string;
    format: 'brawl' | 'standardbrawl';
  } {
    if (!args || typeof args !== 'object') {
      throw new ValidationError('Invalid parameters');
    }

    const params = args as ValidateBrawlCommanderInput;
    const normalizedIdentifier = normalizeTrimmedString(params.card_identifier);
    const normalizedFormat = normalizeLowercaseString(params.format);

    if (!normalizedIdentifier || typeof normalizedIdentifier !== 'string') {
      throw new ValidationError('Card identifier is required and must be a string');
    }

    if (!normalizedFormat || typeof normalizedFormat !== 'string') {
      throw new ValidationError('Format is required and must be a string');
    }

    const validFormats = ['brawl', 'standardbrawl'];
    if (!validFormats.includes(normalizedFormat)) {
      throw new ValidationError(`Format must be one of: ${validFormats.join(', ')}`);
    }

    return {
      card_identifier: normalizedIdentifier,
      format: normalizedFormat as 'brawl' | 'standardbrawl'
    };
  }

  async execute(args: unknown) {
    let cardFetched = false;
    try {
      const { card_identifier, format } = this.validateParams(args);
      validateCardIdentifier(card_identifier);
      const card = await this.scryfallClient.getCard({ identifier: card_identifier });
      cardFetched = true;
      const arenaAvailable = await this.resolveArenaAvailability(card);
      const validation = validateBrawlLeader(card, format, arenaAvailable);
      const formatted = formatCard(card);
      const text = formatBrawlResponse(formatted, format, validation);
      return {
        structuredContent: {
          name: formatted.name, format, color_identity: formatted.color_identity ?? [],
          is_valid: validation.isValid, commander_eligible: validation.commanderEligible,
          format_legal: validation.formatLegal, arena_available: validation.arenaAvailable, issues: validation.issues,
        },
        content: [{ type: 'text', text }],
      };
    } catch (error) {
      const text = brawlErrorMessage(error, args, cardFetched);
      return { content: [{ type: 'text', text }], isError: true };
    }
  }

  private async resolveArenaAvailability(card: ScryfallCard): Promise<boolean> {
    if (card.games?.includes('arena')) {
      return true;
    }

    const oracleId = cardOracleId(card);
    if (!oracleId) {
      return false;
    }

    const arenaPrintings = await this.scryfallClient.searchCards({
      query: `oracleid:${oracleId} game:arena`,
      limit: 1,
      unique: 'cards',
    });
    return arenaPrintings.data.length > 0;
  }
}

function brawlErrorMessage(error: unknown, args: unknown, cardFetched: boolean) {
  if (error instanceof ValidationError) return 'Validation error: ' + error.message;
  if (error instanceof ScryfallAPIError) {
    if (error.status !== 404 || cardFetched) return 'Scryfall API error: ' + error.message;
    const identifier = args && typeof args === 'object' && 'card_identifier' in args && typeof args.card_identifier === 'string'
      ? args.card_identifier : 'unknown';
    return `Card not found: "${identifier}". Please check the card name or identifier.`;
  }
  return 'Unexpected error: ' + (error instanceof Error ? error.message : 'Unknown error occurred');
}

function formatBrawlResponse(
  card: ReturnType<typeof formatCard>,
  format: ValidateBrawlCommanderInput['format'],
  validation: ReturnType<typeof validateBrawlLeader>,
) {
  const label = format === 'brawl' ? 'Brawl' : 'Standard Brawl';
  const size = defaultDeckSize(format);
  const identity = card.color_identity?.join('');
  const lines = [
    `**Brawl Commander Validation: ${card.name}**\n`,
    `**Format:** ${label} (${size} cards)`,
    `**Card Type:** ${card.type_line}`,
    `**Color Identity:** ${identity || 'Colorless'}`,
    `**Arena Availability:** ${validation.arenaAvailable ? '✅ Available' : '❌ Not Available'}`,
    `**Format Legality:** ${validation.formatLegal ? '✅ Legal' : '❌ Not Legal'}`,
    `**Commander Eligible:** ${validation.commanderEligible ? '✅ Yes' : '❌ No'}\n`,
  ];
  if (validation.isValid) {
    lines.push(
      '✅ **VALID COMMANDER**\n',
      `${card.name} can be used as a commander in ${label}.\n`,
      '**Deck Building Constraints:**',
      `- Deck size: ${size} cards (including commander)`,
      identity ? `- Color identity: ${identity} only` : `- Color identity: Colorless. ${COLORLESS_BRAWL_LANDS}`,
      `- Card pool: ${formatBrawlCardPool(format)}`,
      '- Platform: Arena only',
      '- Singleton: No duplicates except basic lands',
    );
  } else {
    lines.push('❌ **INVALID COMMANDER**\n', '**Issues Found:**', ...validation.issues.map(issue => '- ' + issue));
  }
  return lines.join('\n') + '\n';
}

export function brawlEligibility(card: ScryfallCard) {
  const issues: string[] = [];
  // Commander eligibility is evaluated from the card's front face. This is
  // relevant to transforming and modal double-faced cards in the command zone.
  const commanderFace = card.card_faces?.[0] ?? card;
  const typeLine = commanderFace.type_line?.toLowerCase() ?? '';
  const isLegendary = typeLine.includes('legendary');
  const isCreature = typeLine.includes('creature');
  const isPlaneswalker = typeLine.includes('planeswalker');
  const isVehicle = /\bvehicle\b/.test(typeLine);
  const isSpacecraft = /\bspacecraft\b/.test(typeLine);
  const hasPrintedPowerAndToughness = commanderFace.power !== undefined && commanderFace.toughness !== undefined;

  const commanderEligible = isLegendary && (
    isCreature ||
    isPlaneswalker ||
    isVehicle ||
    (isSpacecraft && hasPrintedPowerAndToughness)
  );

  if (!isLegendary) {
    issues.push('Card must be legendary');
  }
  if (!commanderEligible && !isCreature && !isPlaneswalker && !isVehicle && !isSpacecraft) {
    issues.push('Card must be a creature or planeswalker, a Vehicle, or a Spacecraft with printed power and toughness');
  }
  if (!commanderEligible && isSpacecraft && !hasPrintedPowerAndToughness) {
    issues.push('A Spacecraft commander must have one or more printed power/toughness boxes');
  }

  return { commanderEligible, issues };
}

function validateBrawlLeader(
  card: ScryfallCard,
  format: 'brawl' | 'standardbrawl',
  arenaAvailable: boolean,
): {
  isValid: boolean;
  commanderEligible: boolean;
  formatLegal: boolean;
  arenaAvailable: boolean;
  issues: string[];
} {
  const { issues, commanderEligible } = brawlEligibility(card);

  // Check format legality
  const legalities = card.legalities || {};
  const formatLegal = legalities[format] === 'legal';

  if (!formatLegal) {
    issues.push(`Card is not legal in ${format} (status: ${legalities[format] || 'unknown'})`);
  }

  // Arena availability can be satisfied by any Arena printing of this Oracle card.
  if (!arenaAvailable) {
    issues.push('Card is not available in Arena');
  }

  const isValid = commanderEligible && formatLegal && arenaAvailable;

  return {
    isValid,
    commanderEligible,
    formatLegal,
    arenaAvailable,
    issues
  };
}
