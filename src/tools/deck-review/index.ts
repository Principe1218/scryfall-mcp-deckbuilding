import { z } from 'zod';
import type { ToolContract } from '../../types/mcp-registry.js';
import { ValidationError } from '../../types/mcp-types.js';
import type { ScryfallClient } from '../../services/scryfall-client.js';
import { currentRequestSignal } from '../../services/request-context.js';
import { findCombos } from '../../services/spellbook.js';
import { suggestionErrorMessage } from '../../utils/deck-results.js';
import { MAX_DECK_LIST_BYTES } from '../deck-list.js';
import { commanderDeck } from './resolve.js';
import { formats, validateDeck } from './legality.js';
import { filterAdditions, suggestCuts } from './recommendations.js';
import { compareDecks } from './compare.js';

const list = z.string().min(1).max(MAX_DECK_LIST_BYTES).regex(/\S/).describe('One card per line. Use //COMMANDER after a card or use Commander then Deck headers.');
const name = z.string().trim().min(1).max(200);
const commander = { deck_list: list, commander_names: z.array(name).min(1).max(2).optional().describe('Exact active commander names if unmarked.') };
const format = z.enum(formats);
const number = z.number();
const text = z.string();
const strings = z.array(text);
const flag = z.boolean();
const combo = z.object({ url: text, cards: strings, missing: strings, prerequisites: strings, results: strings, infinite: flag, steps: text });
const nullable = number.nullable();
const snapshot = z.object({
  cards: number, archetype: text, strength: nullable, consistency: nullable, mana: nullable, interaction: nullable,
  synergy: nullable, average_mana_value: number, land_sources: number, usd: nullable, unpriced: number,
  bracket: nullable, provisional: flag, reasons: strings,
});

function reviewTool<I extends z.ZodObject, O extends z.ZodObject>(
  name: string, description: string, input: I, output: O, run: (args: z.output<I>) => Promise<z.input<O>>,
  render: (report: z.output<O>) => string,
): ToolContract {
  return {
    name, description,
    inputSchema: z.toJSONSchema(input, { target: 'draft-7', io: 'input' }) as ToolContract['inputSchema'],
    outputSchema: z.toJSONSchema(output, { target: 'draft-7' }) as ToolContract['outputSchema'],
    async execute(args) {
      try {
        const parsed = input.safeParse(args);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          throw new ValidationError((issue.path.join('.') || 'Input') + ': ' + issue.message);
        }
        const structuredContent = output.parse(await run(parsed.data));
        return { structuredContent, content: [{ type: 'text', text: render(structuredContent) }] };
      } catch (error) {
        currentRequestSignal()?.throwIfAborted();
        const message = suggestionErrorMessage(error);
        return { isError: true, content: [{ type: 'text', text: message }] };
      }
    },
  };
}

function formatCombo(row: z.output<typeof combo>) {
  return [
    '[' + row.cards.join(' + ') + '](' + row.url + ')',
    row.missing.length ? 'Missing: ' + row.missing.join(', ') : 'Included',
    ...row.prerequisites, row.steps, ...row.results,
  ].join('\n');
}

export function deckReviewTools(client: ScryfallClient) {
  return [
    reviewTool('validate_deck_legality', 'Check format, size, copy limits, sideboard, leaders and identity. Review unknown conditions manually.',
      z.strictObject({ ...commander, format }),
      z.object({ format, status: z.enum(['legal', 'illegal', 'indeterminate']), active_cards: number, violations: strings, unknown: strings }),
      args => validateDeck(client, args),
      report => [
        report.format + ' · ' + report.status + ' · ' + report.active_cards + ' active cards',
        ...report.violations.map(item => 'Violation: ' + item),
        ...report.unknown.map(item => 'Review: ' + item),
      ].join('\n')),
    reviewTool('find_deck_combos', 'Only on user request with permission to share active card names, quantities and commander designations with Commander Spellbook. Finds catalog combos and missing pieces.',
      z.strictObject({ ...commander, share_with_spellbook: z.literal(true).describe('Requires explicit user consent to send this deck to Commander Spellbook.') }),
      z.object({ source: text, included: z.array(combo), almost: z.array(combo), skipped: number, truncated: flag, guidance: text }),
      async args => findCombos(await commanderDeck(client, args)),
      report => [
        '[Commander Spellbook](' + report.source + ') · ' + report.included.length + ' included · ' + report.almost.length + ' near matches',
        report.guidance, ...[...report.included, ...report.almost].map(formatCombo),
        report.skipped + ' unchecked or inconsistent results omitted.' + (report.truncated ? ' More results exist.' : ''),
      ].join('\n')),
    reviewTool('filter_commander_additions', 'Screen candidate additions independently against a Commander bracket ceiling. Only recommend accepted cards. Optionally model replacing one mainboard card.',
      z.strictObject({ ...commander, candidates: z.array(name).min(1).max(25), target_bracket: z.int().min(1).max(5),
        replace: name.optional(), theme_first: flag.optional(), setup_turns: z.int().min(0).optional() }),
      z.object({ current: number, target: number, recommendations: strings, guidance: text,
        combined: z.object({ projected: number, exceeds_target: flag, reasons: strings }).optional(),
        evaluations: z.array(z.object({ name: text, accepted: flag, reasons: strings, projected: number.optional(), floor: number.optional(), change: number.optional() })) }),
      args => filterAdditions(client, args),
      report => [
        'Current bracket ' + report.current + ' · target ceiling ' + report.target,
        ...report.evaluations.map(row => [row.accepted ? 'Accept' : 'Exclude', row.name,
          row.projected && 'bracket ' + row.projected, ...row.reasons].filter(Boolean).join(' · ')),
        report.combined && 'Together: bracket ' + report.combined.projected + (report.combined.exceeds_target ? ' exceeds target' : ''),
        report.guidance,
      ].filter(Boolean).join('\n')),
    reviewTool('suggest_deck_cuts', 'Rank sequential one-copy cuts with remaining role counts and lost links for complete or oversized Commander decks. Put essential cards and known combo pieces in keep.',
      z.strictObject({ ...commander, keep: z.array(name).max(150).optional(), limit: z.int().min(1).max(25).optional(),
        strategy: z.enum(['aggro','midrange','control','combo','ramp','tribal','unknown']).optional() }),
      z.object({ cuts: z.array(z.object({ name: text, score: number, reasons: strings, links_lost: number, mana_value_removed: number,
        impact: z.array(z.object({ role: text, remaining: number })) })), protected_cards: strings, excess: number, guidance: text }),
      args => suggestCuts(client, args),
      report => [
        report.excess + ' cards over 100 · ' + report.cuts.length + ' suggested cuts', report.guidance,
        ...report.cuts.map(row => [row.name, 'score ' + row.score, ...row.reasons].join(' · ')),
        'Protected: ' + report.protected_cards.join(', '),
      ].join('\n')),
    reviewTool('compare_decks', 'Compare two active lists in the same format. Reports card, score, mana, USD and bracket changes. Mark leaders in each list.',
      z.strictObject({ before: list, after: list, format }),
      z.object({ before: snapshot, after: snapshot, delta: z.record(text, nullable), guidance: text,
        changes: z.array(z.object({ name: text, commander: flag, change: number })) }),
      args => compareDecks(client, args),
      report => [
        report.guidance,
        ...report.changes.map(row => (row.change > 0 ? '+' : '') + row.change + ' ' + row.name + (row.commander ? ' (commander)' : '')),
        ...Object.entries(report.delta).map(([key, value]) => key + ' change: ' + (typeof value === 'number' ? value.toString() : 'unavailable')),
        'Before · ' + report.before.archetype, ...report.before.reasons,
        'After · ' + report.after.archetype, ...report.after.reasons,
      ].join('\n')),
  ];
}
