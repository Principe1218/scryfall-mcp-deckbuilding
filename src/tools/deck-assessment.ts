import { cardManaValue, cardTypeLine, isFrontFaceLand } from '../utils/card-faces.js';
import { functionalRoles } from '../utils/card-roles.js';
import { defaultDeckSize } from '../utils/deck-size.js';
import type { DeckCompositionAnalysis } from './analyze-deck-composition.js';
import { commanderBracket, formatBracket, knownPairs } from './commander-bracket.js';
import { calculateLandCount } from './suggest-mana-base/planner.js';
import type { ManaEntry } from './suggest-mana-base/sources.js';

interface Context {
  format?: string;
  strategy: string;
  uncertain: boolean;
  setup_turns?: number;
  theme_first?: boolean;
}

function deckSignals(entries: ManaEntry[]) {
  let early = 0;
  let creatures = 0;
  let access = 0;
  const tribes = new Map<string, number>();
  const nonlands = new Set<string>();
  for (const { card, quantity } of entries) {
    if (isFrontFaceLand(card)) continue;
    nonlands.add(card.name);
    const roles = functionalRoles(card);
    if (roles.includes('card draw') || roles.includes('tutor')) access += quantity;
    const [types, subtypes] = cardTypeLine(card).split(' // ')[0].split(/ — | - /);
    if (!/\bcreature\b/i.test(types)) continue;
    creatures += quantity;
    if (cardManaValue(card) <= 2) early += quantity;
    for (const subtype of subtypes?.split(' ') ?? []) {
      tribes.set(subtype, (tribes.get(subtype) ?? 0) + quantity);
    }
  }
  const groups = [...tribes];
  groups.sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b));
  return { early, creatures, access, nonlands, tribe: groups[0] };
}

function inferStrategy(deck: DeckCompositionAnalysis, signals: ReturnType<typeof deckSignals>, combo: boolean) {
  const { early, creatures, tribe } = signals;
  const { totalCards: size, roles } = deck;
  if (combo) return ['combo', 'A documented two-card pair is present. Confirm the intended win condition.'];
  if (tribe && tribe[1] >= size * 0.25 && tribe[1] >= creatures * 0.65) {
    return ['tribal', tribe[1] + ' of ' + creatures + ' creatures share the ' + tribe[0] + ' subtype.'];
  }
  if (early >= size * 0.2 && creatures >= size * 0.35) return ['aggro', early + ' creatures cost two or less.'];
  if (roles.interaction >= size * 0.16 && creatures <= size * 0.25) {
    return ['control', roles.interaction + ' interaction copies and only ' + creatures + ' creatures.'];
  }
  if (roles.ramp >= size * 0.12 && deck.averageCMC >= 3) return ['ramp', roles.ramp + ' ramp copies and average mana value at least 3.'];
  if (creatures >= size * 0.2 && roles.interaction >= size * 0.08) {
    return ['midrange', creatures + ' creatures supported by ' + roles.interaction + ' interaction copies.'];
  }
  return ['unknown', 'No dominant pattern detected. Using balanced targets.'];
}

function coverage(count: number, target: number) {
  return Math.min(100, Math.round(100 * count / Math.max(1, target)));
}

function manaGrade(deck: DeckCompositionAnalysis, strategy: string, format?: string) {
  const target = deck.landEstimate?.land_count ?? calculateLandCount({
    format, strategy, deck_size: deck.totalCards, average_cmc: deck.averageCMC,
  });
  const actual = deck.landEstimate?.dedicated_lands ?? deck.playableLandSources;
  const label = deck.landEstimate ? 'dedicated lands' : 'playable lands';
  const balance = coverage(Math.max(0, target - Math.abs(target - actual)), target);
  const needs = deck.manaSources?.requirements ?? [];
  const reason = actual + '/' + target + ' ' + label + '. Land balance ' + balance + '/100 based on absolute distance from target.';
  if (!needs.length) return { score: balance, reason: reason + ' No colored-source adjustment available.' };
  const weakest = needs.reduce(
    (a, b) => a.shortfall / a.target >= b.shortfall / b.target ? a : b,
    needs[0],
  );
  const worst = coverage(weakest.target - weakest.shortfall, weakest.target);
  return {
    score: Math.round((balance + worst) / 2),
    reason: reason + ' Averaged with weakest modeled source coverage ' + worst + '/100 for ' + weakest.cost
      + ' on turn ' + weakest.turn + ' (' + weakest.colors + ', short ' + weakest.shortfall + ').',
  };
}

function synergyGrade(deck: DeckCompositionAnalysis, nonlands: Set<string>, pairs: ReturnType<typeof knownPairs>) {
  const members = new Set(pairs.flatMap(pair => pair.cards));
  const spells = deck.synergy.cards.filter(row => nonlands.has(row.name));
  const linked = spells.filter(row => row.score || members.has(row.name.split(' // ')[0])).length;
  const points = spells.reduce((sum, row) => {
    const best = members.has(row.name.split(' // ')[0]) ? 1 : Math.max(0, ...row.relationships.map(link => link.contribution));
    return sum + best;
  }, 0);
  const reason = linked + '/' + spells.length + ' distinct nonlands linked. Best evidence per card totals ' + points
    + ' points. Direct or documented pair 1, conditional 0.5, broad support 0.25. Undetected interactions may exist.';
  return { score: coverage(points, spells.length), reason };
}

function grades(deck: DeckCompositionAnalysis, signals: ReturnType<typeof deckSignals>,
  strategy: string, pairs: ReturnType<typeof knownPairs>, format?: string) {
  const { access, nonlands } = signals;
  const size = deck.totalCards;
  const accessTarget = Math.ceil(size * (['combo', 'control'].includes(strategy) ? 0.15 : 0.1));
  const interactionRate: Record<string, number> = { control: 0.2, aggro: 0.08, combo: 0.1 };
  const interactionTarget = Math.ceil(size * (interactionRate[strategy] ?? 0.12));
  const answers = deck.roles.interaction;
  const consistency = { score: coverage(access, accessTarget), reason: access + '/' + accessTarget + ' draw or tutor copies, counted once each.' };
  const interaction = { score: coverage(answers, interactionTarget), reason: answers + '/' + interactionTarget + ' interaction copies for this strategy.' };
  const synergy = synergyGrade(deck, nonlands, pairs);
  const mana = manaGrade(deck, strategy, format);
  const strength = Math.round((consistency.score + interaction.score + synergy.score + mana.score) / 4);
  return { strength, consistency, interaction, synergy, mana };
}

function completeness(deck: DeckCompositionAnalysis, entries: ManaEntry[], context: Context) {
  if (context.uncertain || deck.requestedCards !== deck.totalCards) return 'Resolve missing cards, fuzzy matches or import diagnostics first.';
  const size = defaultDeckSize(context.format);
  if (['commander', 'brawl', 'standardbrawl'].includes(context.format ?? '')) {
    if (deck.totalCards !== size) return 'Expected exactly ' + size + ' active cards.';
    const leaders = entries.filter(row => row.commander).reduce((sum, row) => sum + row.quantity, 0);
    if (leaders < 1 || leaders > 2) return 'Check commander markings.';
  }
  if (deck.totalCards < size) return 'Expected at least ' + size + ' active cards.';
  return '';
}

const themes: [string, RegExp][] = [
  ['proliferation', /^proliferat/], ['counters', /counter|board scaling/],
  ['tap and untap', /tap outlet|untap support/], ['tokens', /token creation/],
  ['alternative win', /alternative win/], ['finishers', /^finisher$/],
  ['recursion', /recursion/], ['sacrifice', /sacrifice outlet/],
];

function dimensions(deck: DeckCompositionAnalysis, signals: ReturnType<typeof deckSignals>) {
  const cards = deck.synergy.cards;
  const leaders = new Set(deck.commanders?.names);
  const evidence = themes.map(([strategy, pattern]) => ({
    strategy, matches: cards.filter(row => row.roles.some(role => pattern.test(role))),
  }));
  evidence.push({ strategy: 'artifact synergy', matches: cards.filter(row =>
    row.relationships.some(link => link.receives.some(label => label.includes('artifact')))) });
  const strategies = evidence.filter(row => row.matches.length).map(({ strategy, matches }) => {
    const commander = matches.some(row => leaders.has(row.name));
    const linked = matches.filter(row => row.score).length;
    const confidence = linked >= 3 || (commander && linked > 0) ? 'high' : 'limited';
    return { strategy, distinct: matches.length, commander, linked, confidence, examples: matches.slice(0, 3).map(row => row.name) };
  });
  const leaderLinks = cards.filter(row => leaders.has(row.name)).flatMap(row => row.synergizes_with);
  return {
    strategies, commander_links: new Set(leaderLinks).size,
    recognized_nonlands: cards.filter(row => signals.nonlands.has(row.name) && (row.roles.length || row.score)).length,
    distinct_nonlands: signals.nonlands.size,
    creature_concentration: signals.tribe ? { subtype: signals.tribe[0], copies: signals.tribe[1], creatures: signals.creatures } : undefined,
  };
}

export function assessDeck(entries: ManaEntry[], deck: DeckCompositionAnalysis, context: Context) {
  const pairs = knownPairs(entries);
  const incomplete = completeness(deck, entries, context);
  const signals = deckSignals(entries);
  const evidence = dimensions(deck, signals);
  let archetype = context.strategy;
  let basis = 'Strategy supplied by caller.';
  if (archetype === 'unknown') {
    [archetype, basis] = inferStrategy(deck, signals, pairs.length > 0);
    const focus = evidence.strategies.find(row => row.commander && row.linked >= 3);
    if (focus && archetype !== 'combo') {
      archetype = focus.strategy;
      basis = 'Commander mechanic supported by ' + focus.linked + ' linked cards with this role.';
    }
    if (incomplete) basis = 'Provisional inference from resolved cards. ' + basis;
  }
  const skipped = { score: null, reason: incomplete };
  const scores = incomplete
    ? { strength: null, consistency: skipped, interaction: skipped, mana: skipped, synergy: skipped }
    : grades(deck, signals, archetype, pairs, context.format);
  const method = 'Heuristic role coverage. Strength is the rounded mean of four scores out of 100. No win rate or legality is implied.';
  const commander_bracket = context.format === 'commander' ? commanderBracket(entries, pairs, !!incomplete, context.setup_turns, context.theme_first) : undefined;
  return { assessment: { archetype, basis, method, ...evidence, ...scores }, commander_bracket };
}

export function formatAssessment({ assessment: a, commander_bracket }: ReturnType<typeof assessDeck>) {
  const lines = ['**Deck assessment**', 'Archetype — ' + a.archetype + '. ' + a.basis];
  if (a.strength === null) {
    lines.push('Scores withheld. ' + a.mana.reason);
  } else {
    lines.push('Strength ' + a.strength + '/100. ' + a.method);
    for (const key of ['consistency', 'mana', 'interaction', 'synergy'] as const) {
      lines.push('• ' + key + ' ' + a[key].score + '/100 — ' + a[key].reason);
    }
  }
  return lines.join('\n') + '\n\n' + (commander_bracket ? formatBracket(commander_bracket) : '');
}
