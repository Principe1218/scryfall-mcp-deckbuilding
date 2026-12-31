import type { ScryfallClient } from '../../services/scryfall-client.js';
import type { ScryfallCard } from '../../types/scryfall-api.js';
import { ValidationError } from '../../types/mcp-types.js';
import { cardOracleId } from '../../utils/card-identity.js';
import { defaultDeckSize } from '../../utils/deck-size.js';
import { combinedIdentity, commanderIssue } from '../../utils/commander-rules.js';
import { identifyCommanders } from '../deck-commanders.js';
import { brawlEligibility } from '../validate-brawl-commander.js';
import type { ManaEntry } from '../suggest-mana-base/sources.js';
import { count, exactCards, parseReviewList, resolveRows, type CommanderList } from './resolve.js';

export const formats = ['commander', 'brawl', 'standardbrawl', 'modern', 'standard', 'pioneer', 'legacy', 'vintage'] as const;
export type Format = typeof formats[number];
interface Findings { violations: string[]; unknown: string[] }
const numbers = new Map(['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'].map((word, i) => [word, i]));

function isSingleton(format: Format) {
  return ['commander', 'brawl', 'standardbrawl'].includes(format);
}

function basic(card: ScryfallCard) {
  return /\bBasic\b.*\bLand\b/.test(card.card_faces?.[0]?.type_line ?? card.type_line ?? '');
}

export function copyLimit(card: ScryfallCard, format: Format) {
  if (card.legalities?.[format] === 'restricted') return 1;
  const text = card.card_faces?.[0]?.oracle_text ?? card.oracle_text ?? '';
  if (basic(card) || /a deck can have any number of cards named/i.test(text)) return Infinity;
  const limit = /a deck can have up to (\w+) cards named/i.exec(text)?.[1];
  if (limit) return numbers.get(limit.toLowerCase()) ?? Number(limit);
  return isSingleton(format) ? 1 : 4;
}

function checkPool(rows: ManaEntry[], format: Format, report: Findings) {
  const totals = new Map<string, ManaEntry>();
  for (const row of rows) {
    const key = cardOracleId(row.card) ?? row.card.name.toLowerCase();
    const previous = totals.get(key);
    if (previous) previous.quantity += row.quantity;
    else totals.set(key, { ...row });
  }
  for (const { card, quantity } of totals.values()) {
    const status = card.legalities?.[format];
    if (!status) report.unknown.push('Missing legality for ' + card.name);
    else if (status !== 'legal' && status !== 'restricted') report.violations.push(card.name + ' is ' + status + ' in ' + format);
    const limit = copyLimit(card, format);
    if (Number.isNaN(limit)) report.unknown.push('Check copy limit for ' + card.name);
    if (quantity > limit) report.violations.push(card.name + ' has ' + quantity + ' copies, maximum ' + limit);
  }
}

const landColors = new Map([['Plains','w'], ['Island','u'], ['Swamp','b'], ['Mountain','r'], ['Forest','g']]);

function basicLandTypes(card: ScryfallCard) {
  const types = (card.card_faces?.[0]?.type_line ?? card.type_line ?? '').split(' — ')[1]?.split(' ') ?? [];
  return types.filter(type => landColors.has(type));
}

export function offColor(card: ScryfallCard, identity: string) {
  const land = basicLandTypes(card).flatMap(type => landColors.get(type) ?? []);
  return [...card.color_identity, ...land].some(color => !identity.includes(color.toLowerCase()));
}

function checkColors(rows: ManaEntry[], identity: string, format: Format, report: Findings) {
  const basics = new Set<string>();
  for (const { card } of rows) {
    if (!Array.isArray(card.color_identity)) {
      report.unknown.push('Missing color identity for ' + card.name);
      continue;
    }
    if (!offColor(card, identity)) continue;
    if (format !== 'commander' && identity === 'c' && basic(card)) {
      basicLandTypes(card).forEach(type => basics.add(type));
    } else report.violations.push(card.name + ' is outside ' + identity.toUpperCase() + ' color identity');
  }
  if (basics.size > 1) report.violations.push('Colorless Brawl permits basics of only one basic land type.');
}

function checkLeaders(rows: ManaEntry[], format: Format, report: Findings) {
  const leaders = rows.filter(row => row.commander);
  if (!leaders.length || leaders.some(row => row.quantity !== 1)) {
    report.violations.push('Designate each commander exactly once.');
    return;
  }
  const cards = leaders.map(row => row.card);
  if (cards.some(card => !card.legalities?.[format] || !Array.isArray(card.color_identity))) {
    report.unknown.push('Incomplete commander data.');
    return;
  }
  if (format === 'commander') {
    const issue = commanderIssue(cards);
    if (issue) report.violations.push(issue);
  } else if (cards.length !== 1 || !brawlEligibility(cards[0]).commanderEligible) {
    report.violations.push('Brawl requires one eligible commander.');
  }
  if (cards.some(card => /(?:choose a color before the game begins|before the game begins, choose a color)/i.test(card.oracle_text ?? ''))) {
    report.unknown.push('Confirm pregame color choices.');
    return;
  }
  checkColors(rows, combinedIdentity(cards), format, report);
}

export async function validateDeck(client: ScryfallClient, input: CommanderList & { format: Format }) {
  const { format } = input;
  const { entries, sections, diagnostics, lines } = parseReviewList(input.deck_list);
  const singleton = isSingleton(format);
  if (input.commander_names && format !== 'commander') throw new ValidationError('Use commander_names only for Commander.');
  const extra = [...sections.sideboard, ...sections.companion];
  const cards = await exactCards(client, [...entries, ...extra]);
  if (input.commander_names) identifyCommanders(entries, cards, new Set(), input.commander_names);
  const report: Findings = { violations: [], unknown: diagnostics.map(row => row.message) };
  const active = resolveRows(entries, cards, report.unknown, lines);
  const side = resolveRows(extra, cards, report.unknown);
  const size = count(entries);
  checkStructure(format, size, sections, report);
  checkPool([...active, ...side], format, report);
  const leaderCount = count(entries.filter(row => row.commander));
  if (singleton && count(active.filter(row => row.commander)) === leaderCount) {
    checkLeaders([...active, ...side], format, report);
  }
  let status: 'legal' | 'indeterminate' | 'illegal' = 'legal';
  if (report.unknown.length) status = 'indeterminate';
  if (report.violations.length) status = 'illegal';
  return { format, status, active_cards: size, ...report };
}

function checkStructure(format: Format, size: number, sections: ReturnType<typeof parseReviewList>['sections'], report: Findings) {
  const required = defaultDeckSize(format);
  const singleton = isSingleton(format);
  const expected = singleton ? 'exactly ' : 'at least ';
  if (size < required || (singleton && size > required)) {
    report.violations.push('Expected ' + expected + required + ' active cards, found ' + size);
  }
  if (singleton && sections.sideboard.length) report.violations.push('This format has no sideboard. Move notes to Maybeboard.');
  if (!singleton && count(sections.sideboard) + count(sections.companion) > 15) report.violations.push('Sideboard including companion exceeds 15 cards.');
  if (!singleton && sections.commander.length) report.violations.push('This format has no command zone.');
  if (count(sections.companion) > 1) report.violations.push('Only one companion is allowed.');
  if (sections.companion.length) report.unknown.push('Manually verify the companion condition.');
}
