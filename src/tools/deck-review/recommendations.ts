import type { ScryfallClient } from '../../services/scryfall-client.js';
import { ValidationError } from '../../types/mcp-types.js';
import { cardManaValue, hasModalLandBack, isFrontFaceLand } from '../../utils/card-faces.js';
import { isSameLogicalCard } from '../../utils/card-identity.js';
import { functionalRoles } from '../../utils/card-roles.js';
import { combinedIdentity } from '../../utils/commander-rules.js';
import { commanderBracket, knownPairs } from '../commander-bracket.js';
import { matchesPrintingName } from '../deck-list.js';
import { identifyKeyCards } from '../key-cards.js';
import type { ManaEntry } from '../suggest-mana-base/sources.js';
import { copyLimit, offColor } from './legality.js';
import { commanderDeck, count, exactCards, type CommanderList } from './resolve.js';

function selected(rows: ManaEntry[], name: string) {
  const matches = rows.filter(row => matchesPrintingName(row.card, name));
  if (!matches.length) throw new ValidationError('Card not found in active deck: ' + name);
  return matches;
}

function withoutTarget(entries: ManaEntry[], replace?: string) {
  if (!replace) return entries;
  const targets = selected(entries, replace);
  if (targets.length !== 1 || targets[0].commander) throw new ValidationError('Choose one unambiguous mainboard card to replace.');
  return entries.map(row => row === targets[0] ? { ...row, quantity: row.quantity - 1 } : row).filter(row => row.quantity);
}

interface Options extends CommanderList {
  candidates: string[]; target_bracket: number; replace?: string; theme_first?: boolean; setup_turns?: number;
}

function bracket(rows: ManaEntry[], options: Options) {
  return commanderBracket(rows, knownPairs(rows), count(rows) !== 100, options.setup_turns, options.theme_first);
}

function explain(result: ReturnType<typeof commanderBracket>) {
  const fast = result.game_changers.filter(row => row.permanent_fast_mana);
  return [
    count(result.game_changers) + ' Game Changers including ' + count(fast) + ' permanent fast mana',
    ...result.mass_land_denial.map(row => 'Land denial: ' + row.name),
    ...result.combos.map(row => 'Known combo: ' + row.cards.join(' + ')),
    ...result.extra_turns.map(row => 'Extra turns: ' + row.name),
  ];
}

export async function filterAdditions(client: ScryfallClient, options: Options) {
  const entries = await commanderDeck(client, options);
  const base = withoutTarget(entries, options.replace);
  const identity = combinedIdentity(entries.filter(row => row.commander).map(row => row.card));
  const before = bracket(entries, options);
  const candidates = await exactCards(client, options.candidates.map(name => ({ name, quantity: 1 })));
  const recommendations: string[] = [];
  const acceptedRows: ManaEntry[] = [];
  const evaluations = options.candidates.map(name => {
    const card = candidates.get(name);
    if (!card || card.legalities?.commander !== 'legal' || !Array.isArray(card.color_identity)) {
      return { name, accepted: false, reasons: ['Unresolved, missing identity or illegal in Commander.'] };
    }
    const same = entries.filter(row => isSameLogicalCard(card, row.card));
    if (offColor(card, identity) || same.some(row => row.commander) || count(same) >= copyLimit(card, 'commander')) {
      return { name, accepted: false, reasons: ['Outside identity, protected leader or copy limit reached.'] };
    }
    const after = bracket([...base, { card, quantity: 1 }], options);
    const projected = after.classification.bracket;
    const accepted = projected <= options.target_bracket;
    if (accepted && !acceptedRows.some(row => isSameLogicalCard(card, row.card))) {
      recommendations.push(card.name);
      acceptedRows.push({ card, quantity: 1 });
    }
    return { name: card.name, accepted, projected, floor: after.floor, change: projected - before.classification.bracket,
      reasons: explain(after) };
  });
  const together = bracket([...base, ...acceptedRows], options);
  const combined = acceptedRows.length > 1 ? {
    projected: together.classification.bracket, exceeds_target: together.classification.bracket > options.target_bracket,
    reasons: explain(together),
  } : undefined;
  return { current: before.classification.bracket, target: options.target_bracket, recommendations, evaluations, combined,
    guidance: 'Each candidate is evaluated independently. Recheck combined changes. Estimate uses local pairs and pace, not a complete combo or legality check.' };
}

const floors = new Map([['card draw', 8], ['land ramp', 4], ['mana production', 4], ['targeted removal', 6], ['board wipe', 2], ['protection', 2]]);

function protectedNames(rows: ManaEntry[], keep: string[]) {
  const pieces = new Set(knownPairs(rows).flatMap(pair => pair.cards));
  const names = new Set<string>();
  for (const name of keep) for (const row of selected(rows, name)) names.add(row.card.name);
  for (const { card, commander } of rows) {
    if (commander || pieces.has(card.name.split(' // ')[0]) || isFrontFaceLand(card) || hasModalLandBack(card) || functionalRoles(card).includes('finisher')) names.add(card.name);
  }
  return names;
}

const focus: Record<string, string[]> = {
  control: ['counterspell', 'card draw', 'board wipe', 'targeted removal'],
  combo: ['tutor', 'card draw', 'protection', 'recursion'],
  ramp: ['land ramp', 'mana production'], midrange: ['repeatable engine', 'recursion'],
  tribal: ['token creation', 'haste'], aggro: ['haste', 'direct damage'],
};

function cutScore(row: ManaEntry, strategy: string, synergy: number, redundant: string[]) {
  const mana = cardManaValue(row.card);
  const reasons = [synergy + ' synergy points', 'mana value ' + mana];
  const threshold = strategy === 'aggro' ? 3 : 5;
  if (mana >= threshold) reasons.push('High on the mana curve');
  let score = Math.max(0, mana - threshold + 1) - synergy;
  if (redundant.length) {
    score += 2;
    reasons.push('Redundant roles: ' + redundant.join(', '));
  }
  if (functionalRoles(row.card).some(role => focus[strategy]?.includes(role))) {
    score -= 4;
    reasons.push('Supports ' + strategy);
  }
  if (strategy === 'aggro' && mana <= 2) {
    score -= 3;
    reasons.push('Early play in aggro');
  }
  return { name: row.card.name, score, reasons };
}

interface Cuts extends CommanderList { keep?: string[]; limit?: number; strategy?: string }

export async function suggestCuts(client: ScryfallClient, input: Cuts) {
  const rows = await commanderDeck(client, input);
  const size = count(rows);
  if (size < 100) throw new ValidationError('Provide a complete or oversized Commander list before requesting cuts.');
  const strategy = input.strategy ?? 'unknown';
  const { keyCards, synergy } = identifyKeyCards(rows, strategy);
  const protectedCards = protectedNames(rows, input.keep ?? []);
  for (const key of keyCards) protectedCards.add(key.name);
  const totals = new Map<string, number>();
  for (const row of rows) {
    for (const role of functionalRoles(row.card)) totals.set(role, (totals.get(role) ?? 0) + row.quantity);
  }
  const ranked = rows.filter(row => !protectedCards.has(row.card.name)).map(row => {
    const links = synergy.cards.find(card => card.name === row.card.name);
    const redundant = functionalRoles(row.card).filter(role => (totals.get(role) ?? 0) > (floors.get(role) ?? 1));
    return cutScore(row, strategy, links?.score ?? 0, redundant);
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { cuts: pickCuts(rows, ranked, totals, input.limit ?? Math.max(1, Math.min(10, size - 100))),
    protected_cards: [...protectedCards], excess: size - 100,
    guidance: 'Heuristic one-copy candidates. Replace cuts at 100 cards. Use keep for essential cards and additional combo pieces.' };
}

function pickCuts(rows: ManaEntry[], ranked: ReturnType<typeof cutScore>[], totals: Map<string, number>, limit: number) {
  const cuts: ReturnType<typeof cutScore>[] = [];
  for (const candidate of ranked) {
    if (cuts.length >= limit) break;
    if (cuts.some(row => row.name === candidate.name)) continue;
    const roles = functionalRoles(selected(rows, candidate.name)[0].card);
    if (roles.some(role => (totals.get(role) ?? 0) <= (floors.get(role) ?? 1))) continue;
    cuts.push(candidate);
    for (const role of roles) totals.set(role, (totals.get(role) ?? 0) - 1);
  }
  return cuts;
}
