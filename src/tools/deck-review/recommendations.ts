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
    const reject = (reason: string) => ({ name, accepted: false, reasons: [reason] });
    if (!card) return reject('Unresolved card. Check spelling.');
    if (!card.legalities?.commander) return reject('Missing Commander legality.');
    if (card.legalities.commander !== 'legal') return reject('Commander status: ' + card.legalities.commander);
    if (!Array.isArray(card.color_identity)) return reject('Missing color identity.');
    const same = entries.filter(row => isSameLogicalCard(card, row.card));
    if (offColor(card, identity)) return reject('Outside ' + identity.toUpperCase() + ' color identity.');
    if (same.some(row => row.commander)) return reject('Protected commander.');
    if (count(same) >= copyLimit(card, 'commander')) return reject('Duplicate exceeds copy limit.');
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

const floors = new Map([['card draw', 10], ['ramp', 10], ['targeted removal', 8], ['board wipe', 2],
  ['protection', 3], ['team protection', 2], ['interaction', 10], ['repeatable engine', 2]]);

function coverageRoles(row: ManaEntry): string[] {
  const roles: string[] = functionalRoles(row.card);
  if (roles.includes('protection') && row.card.type_line?.includes('Instant')) roles.push('instant protection');
  if (roles.includes('land ramp') || roles.includes('mana production')) roles.push('ramp');
  if (roles.some(role => ['bounce', 'forced sacrifice', 'counterspell', 'board wipe', 'targeted removal', 'graveyard hate'].includes(role))) {
    roles.push('interaction');
  }
  return roles;
}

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

type Links = ReturnType<typeof identifyKeyCards>['synergy']['cards'][number];

function cutScore(row: ManaEntry, strategy: string, links: Links, totals: Map<string, number>, leaders: Set<string>) {
  const mana = cardManaValue(row.card);
  const roles = coverageRoles(row);
  const deficits = roles.filter(role => (totals.get(role) ?? 0) <= (floors.get(role) ?? 1));
  const lost = row.quantity === 1 ? links.relationships : [];
  const synergy = lost.reduce((sum, link) => sum + link.contribution, 0);
  const reasons = [synergy + ' weighted links lost', 'mana value ' + mana];
  const threshold = strategy === 'aggro' ? 3 : 5;
  if (mana >= threshold) reasons.push('High on the mana curve');
  let score = Math.max(0, mana - threshold + 1) - Math.min(8, synergy);
  if (lost.some(link => leaders.has(link.card))) {
    score -= 5;
    reasons.push('Loses a commander interaction');
  }
  if (deficits.length) {
    score -= 6 * deficits.length;
    reasons.push('Replace scarce effects: ' + deficits.join(', '));
  }
  if (roles.includes('mana fixing')) {
    score -= 4;
    reasons.push('Reduces color fixing');
  }
  if (!deficits.length) reasons.push('No additional modeled role shortfall');
  if (roles.some(role => focus[strategy]?.includes(role))) {
    score -= 4;
    reasons.push('Supports ' + strategy);
  }
  if (strategy === 'aggro' && mana <= 2) {
    score -= 3;
    reasons.push('Early play in aggro');
  }
  const impact = roles.map(role => ({ role, remaining: (totals.get(role) ?? 0) - 1 }));
  return { name: row.card.name, score, reasons, impact, links_lost: lost.length, mana_value_removed: mana };
}

interface Cuts extends CommanderList { keep?: string[]; limit?: number; strategy?: string }

export async function suggestCuts(client: ScryfallClient, input: Cuts) {
  const rows = await commanderDeck(client, input);
  const size = count(rows);
  if (size < 100) throw new ValidationError('Provide a complete or oversized Commander list before requesting cuts.');
  const strategy = input.strategy ?? 'unknown';
  const { keyCards } = identifyKeyCards(rows, strategy);
  const protectedCards = protectedNames(rows, input.keep ?? []);
  for (const key of keyCards) protectedCards.add(key.name);
  const remaining = rows.map(row => ({ ...row }));
  const leaders = new Set(rows.filter(row => row.commander).map(row => row.card.name));
  const cuts: ReturnType<typeof cutScore>[] = [];
  const limit = input.limit ?? Math.max(1, Math.min(10, size - 100));
  while (cuts.length < limit) {
    const candidates = remaining.filter(row => !protectedCards.has(row.card.name) && !cuts.some(cut => cut.name === row.card.name));
    if (!candidates.length) break;
    const next = bestCut(remaining, candidates, strategy, leaders);
    cuts.push(next);
    const index = remaining.findIndex(row => row.card.name === next.name);
    if (--remaining[index].quantity === 0) remaining.splice(index, 1);
  }
  return { cuts, protected_cards: [...protectedCards], excess: size - 100,
    guidance: 'Sequential one-copy estimates. Replace cuts at 100 cards. Use keep for essential cards and additional combo pieces.' };
}

function bestCut(rows: ManaEntry[], candidates: ManaEntry[], strategy: string, leaders: Set<string>) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    for (const role of coverageRoles(row)) totals.set(role, (totals.get(role) ?? 0) + row.quantity);
  }
  const { synergy } = identifyKeyCards(rows, strategy);
  const ranked = candidates.map(row => {
    const links = synergy.cards.find(card => card.name === row.card.name);
    if (!links) throw new ValidationError('Resolve duplicate card aliases before ranking cuts.');
    return cutScore(row, strategy, links, totals, leaders);
  });
  ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return ranked[0];
}
