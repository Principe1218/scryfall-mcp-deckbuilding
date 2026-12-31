import type { ScryfallClient } from '../../services/scryfall-client.js';
import { ValidationError } from '../../types/mcp-types.js';
import { AnalyzeDeckCompositionTool } from '../analyze-deck-composition.js';
import type { Format } from './legality.js';

async function analyze(tool: AnalyzeDeckCompositionTool, deck_list: string, format: Format) {
  const result = await tool.execute({ deck_list, format });
  const report = result.structuredContent;
  if (!report?.cards) throw new ValidationError('Deck analysis failed. Check card names, quantities and service availability.');
  if (report.unresolved.length || report.diagnostics.length || report.warnings.some(w => w.startsWith('Fuzzy match:'))) {
    throw new ValidationError('Resolve missing cards, uncertain names and import diagnostics before comparing decks.');
  }
  return { ...report, cards: report.cards };
}

type Report = Awaited<ReturnType<typeof analyze>>;
function snapshot(report: Report) {
  const { assessment, commander_bracket, pricing } = report;
  return {
    cards: report.total_cards, archetype: assessment.archetype, strength: assessment.strength,
    consistency: assessment.consistency.score, mana: assessment.mana.score, interaction: assessment.interaction.score,
    synergy: assessment.synergy.score, average_mana_value: report.average_cmc, land_sources: report.playable_land_sources,
    usd: pricing.complete ? pricing.known_total : null, unpriced: pricing.unpriced,
    bracket: commander_bracket?.classification.bracket ?? null, provisional: commander_bracket?.provisional ?? false,
    reasons: [assessment.basis, assessment.consistency.reason, assessment.mana.reason, assessment.interaction.reason,
      assessment.synergy.reason, ...commander_bracket?.reasons ?? []],
  };
}

function changes(a: Report, b: Report) {
  const diff = new Map<string, { name: string; commander: boolean; change: number }>();
  for (const [report, sign] of [[a, -1], [b, 1]] as const) {
    for (const card of report.cards) {
      const key = (card.oracle_id ?? card.name) + '/' + card.commander;
      const change = (diff.get(key)?.change ?? 0) + sign * card.quantity;
      diff.set(key, { name: card.name, commander: card.commander, change });
    }
  }
  return [...diff.values()].filter(row => row.change !== 0);
}

export async function compareDecks(client: ScryfallClient, input: { before: string; after: string; format: Format }) {
  const tool = new AnalyzeDeckCompositionTool(client);
  const a = await analyze(tool, input.before, input.format);
  const b = await analyze(tool, input.after, input.format);
  const before = snapshot(a);
  const after = snapshot(b);
  const delta: Record<string, number | null> = {};
  for (const key of ['cards','strength','consistency','mana','interaction','synergy','average_mana_value','land_sources','usd','bracket'] as const) {
    const from = before[key];
    const to = after[key];
    delta[key] = from === null || to === null ? null : Number((to - from).toFixed(3));
  }
  return { before, after, delta, changes: changes(a, b),
    guidance: 'After minus before. Scores and brackets are estimates. Null means unavailable. Command zone changes describe the supplied lists only.' };
}
