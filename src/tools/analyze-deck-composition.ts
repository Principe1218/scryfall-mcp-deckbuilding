import { estimateFromDeck } from './suggest-mana-base/commander-lands.js';
import { functionalRoles } from '../utils/card-roles.js';
import { deckOutput } from '../types/tool-outputs.js';
import { deckCard, fuzzyWarnings } from '../utils/deck-results.js';
import { identifyKeyCards } from './key-cards.js';
import { ScryfallClient } from '../services/scryfall-client.js';
import { isCardName, priceObservation } from '../services/card-lookup.js';
import { currentRequestSignal } from '../services/request-context.js';
import { RateLimitError, ValidationError } from '../types/mcp-types.js';
import { Color, Rarity, ScryfallCard } from '../types/scryfall-api.js';
import { normalizeLowercaseString } from '../utils/input-normalization.js';
import { defaultDeckSize } from '../utils/deck-size.js';
import { calculateLandCount } from './suggest-mana-base/planner.js';
import { hasModalLandBack, isFrontFaceLand, cardManaValue, cardTypeLine } from '../utils/card-faces.js';
import { formatPriceEvidence } from '../utils/formatters.js';
import { DeckCardEntry, parseDeckList } from './deck-list.js';
export { type DeckCardEntry, parseDeckListEntries } from './deck-list.js';
import {
  FetchCardsMapResult,
  fetchCardMapWithDiagnostics,
  formatFuzzyResolutions,
} from './batch-card-analysis/fetcher.js';

interface AnalyzeDeckCompositionInput {
  deck_list: string;
  format?: string;
  strategy?: string;
}

interface DeckAnalysisParams {
  deck_list: string;
  format?: string;
  strategy: string;
}

interface PriceEntry {
  name: string;
  price: number;
  quantity: number;
  evidence: string;
  specified: boolean;
}

interface DeckCompositionAnalysis {
  roles: ReturnType<typeof emptyRoleCounts>;
  requestedCards: number;
  totalCards: number;
  manaCurve: Record<number, number>;
  typeBreakdown: Record<string, number>;
  playableLandSources: number;
  landEstimate?: ReturnType<typeof estimateFromDeck>;
  colorBreakdown: Partial<Record<Color, number>>;
  rarityBreakdown: Partial<Record<Rarity, number>>;
  averageCMC: number;
  quotes: PriceEntry[];
  unpriced: string[];
  keyCards: ReturnType<typeof identifyKeyCards>;
}

interface DeckFetchWarnings {
  rateLimitError?: RateLimitError;
  analyzedCardNames: number;
  totalCardNames: number;
  fuzzyResolutions: FetchCardsMapResult['fuzzyResolutions'];
  unresolvedEntries: DeckCardEntry[];
  recommendationsOmitted: boolean;
}

const MAX_DECK_LIST_BYTES = 64 * 1024;
const MAX_UNIQUE_CARD_NAMES = 100;
const MAX_TOTAL_CARDS = 10_000;
const MAX_CARD_QUANTITY = 1_000;
const MAX_MANA_CURVE_BAR_WIDTH = 40;

// Comprehensive Rules 205.2a. Values preserve the labels used in deck reports.
const CARD_TYPE_LABELS = new Map([
  ['artifact', 'artifacts'], ['battle', 'battles'], ['conspiracy', 'conspiracies'],
  ['creature', 'creatures'], ['dungeon', 'dungeons'], ['enchantment', 'enchantments'],
  ['instant', 'instants'], ['kindred', 'kindreds'], ['land', 'lands'],
  ['phenomenon', 'phenomena'], ['plane', 'planes'], ['planeswalker', 'planeswalkers'],
  ['scheme', 'schemes'], ['sorcery', 'sorceries'], ['vanguard', 'vanguards'],
]);

function faceTypeWords(typeLine: string): string[] {
  return typeLine.split(/—| - /, 1)[0].trim().toLowerCase().split(/\s+/);
}

function deckEntryLabel(entry: DeckCardEntry): string {
  if (!entry.printing) return entry.name;
  const [set, number] = entry.printing.split('/');
  return `${entry.name} (${set.toUpperCase()}) ${number}`;
}

function matchesPrintingName(card: ScryfallCard, name: string): boolean {
  const normalize = (value: string) => value.toLowerCase().replaceAll('’', "'")
    .split(/\/{2,}/).map(face => face.trim()).join(' // ');
  const expected = normalize(name);
  return [card, ...card.card_faces ?? []].some(face =>
    normalize(face.name) === expected || (face.printed_name && normalize(face.printed_name) === expected));
}

/**
 * MCP Tool for analyzing deck composition, mana curve, and balance
 */
export class AnalyzeDeckCompositionTool {
  readonly outputSchema = deckOutput;
  readonly name = 'analyze_deck_composition';
  readonly description = 'Analyze deck composition, mana curve, card types, and provide balance recommendations';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      deck_list: {
        type: 'string',
        maxLength: MAX_DECK_LIST_BYTES,
        description: 'Deck list with one card per line, optionally prefixed by a quantity. Arena, Moxfield and Archidekt text exports supported. (SET) number selects a printing. Only commander and mainboard count.'
      },
      format: {
        type: 'string',
        enum: ['standard', 'modern', 'legacy', 'vintage', 'commander', 'pioneer', 'brawl', 'standardbrawl'],
        description: 'Format to analyze for (affects recommendations)'
      },
      strategy: {
        type: 'string',
        enum: ['aggro', 'midrange', 'control', 'combo', 'ramp', 'tribal', 'unknown'],
        default: 'unknown',
        description: 'Deck strategy archetype'
      }
    },
    required: ['deck_list']
  };

  constructor(private readonly scryfallClient: ScryfallClient) {}

  /**
   * Validate parameters
   */
  private validateParams(args: unknown): DeckAnalysisParams {
    if (!args || typeof args !== 'object') {
      throw new ValidationError('Invalid parameters');
    }

    const params = args as AnalyzeDeckCompositionInput;
    const normalizedFormat = normalizeLowercaseString(params.format);
    const normalizedStrategy = normalizeLowercaseString(params.strategy);

    if (!params.deck_list || typeof params.deck_list !== 'string') {
      throw new ValidationError('Deck list is required and must be a string');
    }

    if (Buffer.byteLength(params.deck_list, 'utf-8') > MAX_DECK_LIST_BYTES) {
      throw new ValidationError(`Deck list cannot exceed ${MAX_DECK_LIST_BYTES} UTF-8 bytes`);
    }

    if (normalizedFormat) {
      const validFormats = ['standard', 'modern', 'legacy', 'vintage', 'commander', 'pioneer', 'brawl', 'standardbrawl'];
      if (typeof normalizedFormat !== 'string' || !validFormats.includes(normalizedFormat)) {
        throw new ValidationError(`Format must be one of: ${validFormats.join(', ')}`);
      }
    }

    const strategy = (typeof normalizedStrategy === 'string' ? normalizedStrategy : undefined) || 'unknown';
    const validStrategies = ['aggro', 'midrange', 'control', 'combo', 'ramp', 'tribal', 'unknown'];
    if (!validStrategies.includes(strategy)) {
      throw new ValidationError(`Strategy must be one of: ${validStrategies.join(', ')}`);
    }

    return {
      deck_list: params.deck_list,
      format: typeof normalizedFormat === 'string' ? normalizedFormat : undefined,
      strategy
    };
  }

  async execute(args: unknown) {
    try {
      const params = this.validateParams(args);
      
      // Parse deck list
      const parsed = parseDeckList(params.deck_list);
      const deckEntries = parsed.entries;
      
      if (deckEntries.length === 0) {
        return {
          content: [{
            type: 'text',
            text: 'No valid card names found in deck list. Please provide one card per line, optionally prefixed by a quantity.'
          }],
          isError: true
        };
      }

      this.validateDeckEntries(deckEntries);

      // Fetch card data
      const fetchResult = await this.fetchCardData(deckEntries);
      const cardData = fetchResult.cards;

      if (fetchResult.fatalError) {
        throw fetchResult.fatalError;
      }

      if (fetchResult.rateLimitError && cardData.size === 0) {
        return {
          content: [{
            type: 'text',
            text: this.formatRateLimitFailure(fetchResult.rateLimitError)
          }],
          isError: true
        };
      }
      
      if (cardData.size === 0) {
        return {
          content: [{
            type: 'text',
            text: 'Unable to fetch data for any cards in the deck list. Check names and printings. ' + deckEntries.map(deckEntryLabel).join(', ')
          }],
          isError: true
        };
      }

      // Analyze composition
      const analysis = this.analyzeComposition(deckEntries, cardData, params);
      
      // Generate recommendations
      const recommendationsOmitted = analysis.totalCards !== analysis.requestedCards;
      const recommendations = recommendationsOmitted
        ? []
        : this.generateRecommendations(analysis, params);
      
      // Format response
      const report = buildDeckReport(parsed, fetchResult, analysis, params, recommendations);
      const responseText = this.formatAnalysisResponse(analysis, recommendations, params, {
        rateLimitError: fetchResult.rateLimitError,
        analyzedCardNames: cardData.size,
        totalCardNames: deckEntries.length,
        fuzzyResolutions: fetchResult.fuzzyResolutions,
        unresolvedEntries: deckEntries.filter(entry => fetchResult.notFound.includes(entry.printing ?? entry.name)),
        recommendationsOmitted,
      });
      
      return {
        structuredContent: report,
        content: [{
          type: 'text',
          text: responseText + formatImportNotes(report)
        }]
      };

    } catch (error) {
      currentRequestSignal()?.throwIfAborted();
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

  private validateDeckEntries(deckEntries: DeckCardEntry[]): void {
    if (deckEntries.length > MAX_UNIQUE_CARD_NAMES) {
      throw new ValidationError(
        `Deck list cannot contain more than ${MAX_UNIQUE_CARD_NAMES} unique card names or printings`
      );
    }

    let totalCards = 0;
    for (const entry of deckEntries) {
      if (!Number.isSafeInteger(entry.quantity) || entry.quantity < 1) {
        throw new ValidationError(`Quantity for "${entry.name}" must be a positive safe integer`);
      }
      if (entry.quantity > MAX_CARD_QUANTITY) {
        throw new ValidationError(
          `Card quantity cannot exceed ${MAX_CARD_QUANTITY} copies per entry (received ${entry.quantity} for "${entry.name}")`
        );
      }

      totalCards += entry.quantity;
      if (!Number.isSafeInteger(totalCards) || totalCards > MAX_TOTAL_CARDS) {
        throw new ValidationError(`Deck list cannot contain more than ${MAX_TOTAL_CARDS} total cards`);
      }
    }
  }

  /**
   * Fetch card data for all cards in the deck
   */
  private async fetchCardData(deckEntries: DeckCardEntry[]): Promise<FetchCardsMapResult> {
    return fetchCardMapWithDiagnostics(
      this.scryfallClient,
      [...new Set(deckEntries.map(entry => entry.printing ?? entry.name))],
      { match: 'exact', fallbackToFuzzy: true, cacheType: 'card_prices' }
    );
  }

  private formatRateLimitFailure(error: RateLimitError): string {
    const retry = error.retryAfter ? ` Retry after ${error.retryAfter}s.` : '';
    return `Rate limit exceeded.${retry} No deck analysis was produced.`;
  }

  private recordCardDetails(analysis: DeckCompositionAnalysis, card: ScryfallCard, quantity: number): void {
    const faceTypes = cardTypeLine(card).split(' // ').map(faceTypeWords);
    const colors = card.color_identity || [];
    const rarity = card.rarity || 'common';

    // A card contributes its quantity once to each applicable type, even across faces.
    for (const type of new Set(faceTypes.flat())) {
      const label = CARD_TYPE_LABELS.get(type);
      if (label) {
        analysis.typeBreakdown[label] = (analysis.typeBreakdown[label] || 0) + quantity;
      }
    }

    // Color breakdown
    for (const color of colors) {
      analysis.colorBreakdown[color] = (analysis.colorBreakdown[color] || 0) + quantity;
    }

    // Rarity breakdown
    analysis.rarityBreakdown[rarity] = (analysis.rarityBreakdown[rarity] || 0) + quantity;
  }

  private recordPrice(analysis: DeckCompositionAnalysis, card: ScryfallCard, entry: DeckCardEntry): void {
    const { quantity } = entry;
    const price = card.prices?.usd ? Number(card.prices.usd) : Number.NaN;
    const evidence = formatPriceEvidence(card);
    if (Number.isFinite(price) && !priceObservation(card).expired) {
      analysis.quotes.push({
        name: card.name, quantity, price, evidence, specified: !!entry.printing || !isCardName(entry.name),
      });
    } else {
      analysis.unpriced.push(card.name + (evidence ? ' (' + evidence + ')' : ''));
    }
  }

  /**
   * Analyze deck composition
   */
  private analyzeComposition(deckEntries: DeckCardEntry[], cardData: Map<string, ScryfallCard>, params: DeckAnalysisParams): DeckCompositionAnalysis {
    const analysis: DeckCompositionAnalysis = {
      roles: emptyRoleCounts(),
      requestedCards: deckEntries.reduce((sum, entry) => sum + entry.quantity, 0),
      totalCards: 0,
      manaCurve: {},
      typeBreakdown: {},
      playableLandSources: 0,
      colorBreakdown: {},
      rarityBreakdown: {},
      averageCMC: 0,
      quotes: [],
      unpriced: [],
      keyCards: []
    };

    const resolved: { card: ScryfallCard; quantity: number; commander?: boolean }[] = [];
    let totalCMC = 0;
    let nonlandCount = 0;
    
    // Analyze each card
    for (const entry of deckEntries) {
      const card = cardData.get(entry.printing ?? entry.name);
      if (!card) continue;
      if (entry.printing && !matchesPrintingName(card, entry.name)) {
        throw new ValidationError(`Printing ${entry.printing} is "${card.name}". Check the supplied name "${entry.name}".`);
      }

      const quantity = entry.quantity;
      analysis.totalCards += quantity;
      const cmc = cardManaValue(card);
      const frontLand = isFrontFaceLand(card);
      if (frontLand || hasModalLandBack(card)) analysis.playableLandSources += quantity;
      if (!frontLand) {
        analysis.manaCurve[cmc] = (analysis.manaCurve[cmc] || 0) + quantity;
        totalCMC += cmc * quantity;
        nonlandCount += quantity;
      }
      
      resolved.push({ card, quantity, commander: entry.commander });
      this.recordCardDetails(analysis, card, quantity);
      countRoles(analysis.roles, card, quantity);
      this.recordPrice(analysis, card, entry);
    }
    
    if (params.format === 'commander' && analysis.totalCards === 100 && analysis.requestedCards === 100) {
      analysis.landEstimate = estimateFromDeck(resolved);
    }
    analysis.keyCards = identifyKeyCards(resolved, params.strategy);
    analysis.averageCMC = nonlandCount > 0 ? totalCMC / nonlandCount : 0;
    
    analysis.quotes.sort((a, b) => b.price - a.price);
    
    return analysis;
  }

  /**
   * Generate recommendations based on analysis
   */
  private generateRecommendations(analysis: DeckCompositionAnalysis, params: DeckAnalysisParams): string[] {
    const recommendations: string[] = [];
    const { strategy, format } = params;
    
    // Mana curve recommendations
    if (analysis.averageCMC > 4 && strategy === 'aggro') {
      recommendations.push('⚡ Mana curve too high for aggro - consider more 1-2 mana cards');
    } else if (analysis.averageCMC < 2.5 && strategy === 'control') {
      recommendations.push('🏰 Mana curve too low for control - consider more high-impact cards');
    }
    
    if (format === 'commander') {
      recommendations.push(...commanderAdvice(analysis));
    } else {
      this.addBalanceAdvice(analysis, params, recommendations);
    }

    // Color balance recommendations
    const colorCount = Object.keys(analysis.colorBreakdown).length;
    if (colorCount > 3) {
      recommendations.push('🎨 Consider focusing on fewer colors for better consistency');
    }

    // Expensive cards warning
    const expensive = analysis.quotes.filter(card => card.price > 5);
    if (expensive.length > 5) {
      const totalCost = expensive.reduce((sum, card) => sum + (card.price * card.quantity), 0);
      recommendations.push(`💰 Deck contains ${expensive.length} expensive cards (total: $${totalCost.toFixed(2)})`);
    }

    return recommendations;
  }

  private addBalanceAdvice(analysis: DeckCompositionAnalysis, params: DeckAnalysisParams, recommendations: string[]) {
    const { strategy, format } = params;
    const landCount = analysis.playableLandSources;
    // Short lists are partial builds below the planner's minimum deck size.
    const expectedLands = calculateLandCount({
      format,
      deck_size: analysis.requestedCards < 40 ? defaultDeckSize(format) : analysis.requestedCards,
      strategy,
      average_cmc: analysis.averageCMC,
    });
    
    if (landCount < expectedLands - 2) {
      recommendations.push(`🌍 Consider adding ${expectedLands - landCount} more lands`);
    } else if (landCount > expectedLands + 2) {
      recommendations.push(`🌍 Consider reducing lands by ${landCount - expectedLands}`);
    }
    
    // Creature count recommendations
    const creatureCount = analysis.typeBreakdown.creatures || 0;
    const totalNonLands = analysis.totalCards - landCount;
    
    if (strategy === 'aggro' && creatureCount < totalNonLands * 0.6) {
      recommendations.push('⚔️ Aggro decks typically want 60%+ creatures');
    } else if (strategy === 'control' && creatureCount > totalNonLands * 0.3) {
      recommendations.push('🛡️ Control decks typically want fewer creatures');
    }
  }

  /**
   * Format analysis response
   */
  private formatAnalysisResponse(
    analysis: DeckCompositionAnalysis,
    recommendations: string[],
    params: DeckAnalysisParams,
    warnings?: DeckFetchWarnings
  ): string {
    let response = '**Deck Composition Analysis**\n\n';
    const sizeWarning = commanderSizeWarning(params.format, analysis.requestedCards);
    if (sizeWarning) response += sizeWarning + '\n\n';
    response += this.formatWarnings(warnings);
    response += this.formatOverview(analysis, params);
    response += this.formatDistributions(analysis);
    if (warnings?.recommendationsOmitted) {
      response += `⚠️ **Recommendations omitted:** one or more requested cards could not be analyzed.\n\n`;
    }

    // Recommendations
    if (recommendations.length > 0) {
      response += `💡 **Recommendations:**\n`;
      for (const rec of recommendations) {
        response += `${rec}\n`;
      }
      response += '\n';
    }

    return response + this.formatPricesAndKeyCards(analysis);
  }

  private formatWarnings(warnings?: DeckFetchWarnings): string {
    let response = '';
    if (warnings?.rateLimitError) {
      const retry = warnings.rateLimitError.retryAfter ? ` Retry after ${warnings.rateLimitError.retryAfter}s.` : '';
      const missed = Math.max(0, warnings.totalCardNames - warnings.analyzedCardNames);
      response += `⚠️ **Partial analysis:** Rate limit exceeded.${retry} `;
      response += `${missed} card name${missed === 1 ? '' : 's'} `;
      response += `${missed === 1 ? 'was' : 'were'} not analyzed.\n\n`;
    }

    if (warnings) response += formatFuzzyResolutions(warnings.fuzzyResolutions);

    if (warnings?.unresolvedEntries.length) {
      response += `⚠️ **Cards not found:**\n`;
      for (const entry of warnings.unresolvedEntries) {
        response += `• ${entry.quantity}x ${deckEntryLabel(entry)}\n`;
      }
      response += '\n';
    }
    return response;
  }

  private formatOverview(analysis: DeckCompositionAnalysis, params: DeckAnalysisParams): string {
    let response = '';
    // Basic stats
    response += `📊 **Overview:**\n`;
    response += `• Total Cards: ${analysis.requestedCards}\n`;
    if (analysis.totalCards !== analysis.requestedCards) {
      response += `• Analyzed Cards: ${analysis.totalCards} of ${analysis.requestedCards}\n`;
    }
    response += `• Average Nonland CMC: ${analysis.averageCMC.toFixed(2)}\n`;
    response += `• Playable land sources: ${analysis.playableLandSources}\n`;
    if (params.strategy !== 'unknown') {
      response += `• Strategy: ${params.strategy}\n`;
    }
    if (params.format) {
      response += `• Format: ${params.format}\n`;
    }
    response += '\n';
    return response;
  }

  private formatDistributions(analysis: DeckCompositionAnalysis): string {
    let response = '';
    // Mana curve
    response += `⚡ **Nonland Mana Curve:**\n`;
    const displayedManaValues = Object.entries(analysis.manaCurve)
      .filter(([manaValue]) => Number(manaValue) < 7)
      .sort(([left], [right]) => Number(left) - Number(right));
    const highManaCount = Object.entries(analysis.manaCurve)
      .filter(([manaValue]) => Number(manaValue) >= 7)
      .reduce((sum, [, quantity]) => sum + quantity, 0);
    for (const [manaValue, count] of [...displayedManaValues, ['7+', highManaCount] as const]) {
      if (count > 0) {
        const bar = '█'.repeat(Math.min(MAX_MANA_CURVE_BAR_WIDTH, Math.max(1, Math.floor(count / 2))));
        response += `• ${manaValue} CMC: ${count} ${bar}\n`;
      }
    }
    response += '\n';
    
    // Type breakdown
    response += `🃏 **Card Types:**\n`;
    for (const [type, count] of Object.entries(analysis.typeBreakdown)) {
      response += `• ${type}: ${count}\n`;
    }
    response += '\n';
    
    // Color breakdown
    if (Object.keys(analysis.colorBreakdown).length > 0) {
      response += `🎨 **Color Identity:**\n`;
      const colorNames = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
      for (const [color, count] of Object.entries(analysis.colorBreakdown)) {
        const colorName = colorNames[color as keyof typeof colorNames] || color;
        response += `• ${colorName}: ${count}\n`;
      }
      response += '\n';
    }
    return response;
  }

  private formatPricesAndKeyCards(analysis: DeckCompositionAnalysis): string {
    let response = '';
    const shown = analysis.quotes.filter((card, index) => card.specified || (index < 5 && card.price > 5));
    if (shown.length > 0) {
      response += '💰 **Requested printings and top prices over $5 (USD, nonfoil)**\n';
      for (const card of shown) {
        const source = card.specified ? 'requested printing' : 'name-based estimate';
        const evidence = [source, card.evidence].filter(Boolean).join(' · ');
        response += `• ${card.quantity}x ${card.name}: $${card.price.toFixed(2)} each (${evidence})\n`;
      }
      response += '\n';
    }
    if (analysis.unpriced.length) {
      response += 'USD price unavailable for ' + analysis.unpriced.join(', ') + '.\n\n';
    }
    
    // Key cards
    if (analysis.keyCards.length > 0) {
      response += `⭐ **Key Cards:**\n`;
      for (const { name, reasons } of analysis.keyCards) {
        response += `• ${name} — ${reasons.join(', ')}\n`;
      }
    }
    
    return response;
  }
}

function buildDeckReport(
  parsed: ReturnType<typeof parseDeckList>, fetch: FetchCardsMapResult,
  analysis: DeckCompositionAnalysis, params: DeckAnalysisParams, recommendations: string[]
) {
  const { sections, entries, diagnostics } = parsed;
  const unresolved: string[] = [];
  const cards = entries.flatMap(entry => {
    const card = fetch.cards.get(entry.printing ?? entry.name);
    if (!card) {
      unresolved.push(deckEntryLabel(entry));
      return [];
    }
    return [{ ...deckCard(card), requested_name: entry.name, quantity: entry.quantity, commander: !!entry.commander }];
  });
  for (const row of [...sections.commander, ...sections.mainboard]) {
    if (!fetch.cards.has(row.printing ?? row.name)) {
      diagnostics.push({ line: row.line, message: 'Could not resolve ' + deckEntryLabel(row) + '. Check spelling and printing or retry.' });
    }
  }
  const warnings = fuzzyWarnings(fetch.fuzzyResolutions);
  const sizeWarning = commanderSizeWarning(params.format, analysis.requestedCards);
  if (sizeWarning) warnings.unshift(sizeWarning);
  if (fetch.rateLimitError) warnings.push('Rate limit exceeded. Analysis is partial.');
  warnings.push(...diagnostics.map(d => 'Line ' + d.line + ': ' + d.message));
  return {
    ...(analysis.landEstimate && { land_estimate: analysis.landEstimate }),
    cards, sections, diagnostics, warnings, unresolved, recommendations, role_counts: analysis.roles,
    format: params.format, strategy: params.strategy, recommendations_omitted: unresolved.length > 0,
    requested_cards: analysis.requestedCards, total_cards: analysis.totalCards, mana_curve: analysis.manaCurve,
    type_breakdown: analysis.typeBreakdown, color_breakdown: analysis.colorBreakdown,
    rarity_breakdown: analysis.rarityBreakdown, playable_land_sources: analysis.playableLandSources,
    average_cmc: analysis.averageCMC, quotes: analysis.quotes, unpriced: analysis.unpriced, key_cards: analysis.keyCards,
  };
}

function formatImportNotes({ sections, diagnostics }: ReturnType<typeof buildDeckReport>) {
  const notes = diagnostics.map(d => 'Line ' + d.line + ': ' + d.message);
  for (const zone of ['sideboard', 'companion', 'maybeboard'] as const) {
    const count = sections[zone].reduce((sum, row) => sum + row.quantity, 0);
    if (count) notes.push(zone + ': ' + count + ' excluded from analysis.');
  }
  return notes.length ? '\n**Import notes**\n' + notes.join('\n') + '\n' : '';
}

function emptyRoleCounts() {
  return { ramp: 0, draw: 0, removal: 0, board_wipes: 0, protection: 0 };
}

function countRoles(counts: ReturnType<typeof emptyRoleCounts>, card: ScryfallCard, quantity: number) {
  const roles = functionalRoles(card);
  if (roles.includes('land ramp') || roles.includes('mana production')) counts.ramp += quantity;
  if (roles.includes('card draw')) counts.draw += quantity;
  if (roles.includes('targeted removal')) counts.removal += quantity;
  if (roles.includes('board wipe')) counts.board_wipes += quantity;
  if (roles.includes('protection')) counts.protection += quantity;
}

function commanderSizeWarning(format: string | undefined, size: number) {
  if (format !== 'commander' || size === 100) return;
  return 'Commander deck size: ' + size + '/100 cards including commanders. Check the list before adjusting lands.';
}

function commanderAdvice(analysis: DeckCompositionAnalysis) {
  const { ramp, draw, removal, board_wipes, protection } = analysis.roles;
  return [
    'Commander guidelines (estimated counts / typical range, adjust for strategy):',
    'Ramp ' + ramp + '/10–12, draw ' + draw + '/10–12, targeted removal ' + removal + '/8–10.',
    'Board wipes ' + board_wipes + '/2–3, protection ' + protection + '/3–5.',
    analysis.landEstimate?.explanation ?? ('General guideline for playable lands ' + analysis.playableLandSources
      + '/36–38. A tailored estimate needs 100 cards with one marked commander and known mainboard spell mana values.'),
  ];
}
