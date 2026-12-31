import type { ScryfallCard } from '../../types/scryfall-api.js';
import { cardManaCost, cardTypeLine, hasModalLandBack, isFrontFaceLand } from '../../utils/card-faces.js';
import { castingChances, castingWithRock, LAST_TURN, type ManaLand, requirements, SAMPLE_COUNT, sourceTarget, type SpellCost, supplies } from './casting.js';

export interface ManaEntry {
  card: ScryfallCard;
  quantity: number;
  commander?: boolean;
}

const basics: Record<string, string> = {
  Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G', Wastes: 'C',
};

function printedMana(text: string, identity: string) {
  const colors = new Set<string>();
  for (const clause of text.matchAll(/\badd ([^.\n]+)/gi)) {
    for (const symbol of clause[1].matchAll(/\{([WUBRGC])\}/g)) colors.add(symbol[1]);
    if (/any color/i.test(clause[1])) {
      const available = /commander's color identity/i.test(clause[1]) ? identity : 'WUBRG';
      for (const color of available) colors.add(color);
    }
  }
  return colors;
}

export function landSource(card: ScryfallCard, identity: string): ManaLand {
  const index = isFrontFaceLand(card) ? 0 : 1;
  const face = card.card_faces?.[index];
  const text = face?.oracle_text ?? card.oracle_text ?? '';
  const type = face?.type_line ?? cardTypeLine(card).split(' // ')[index] ?? '';
  const colors = printedMana(text, identity);
  for (const [name, symbol] of Object.entries(basics)) {
    if (type.split(/\s+/).includes(name) || card.name === name) colors.add(symbol);
  }
  const bothLands = index === 0 && hasModalLandBack(card);
  if ((!face || bothLands) && !/commander's color identity/i.test(text)) {
    for (const color of card.produced_mana ?? []) colors.add(color);
  }
  const tapped = /\benters (?:the battlefield )?tapped\b/i.test(text);
  return { colors: [...colors].sort((a, b) => a.localeCompare(b)).join(''), tapped };
}

function parseCost(cost: string): SpellCost | undefined {
  if (!cost.startsWith('{') || !cost.endsWith('}')) return;
  let turn = 0;
  const pips: string[] = [];
  for (const symbol of cost.slice(1, -1).split('}{')) {
    if (/^\d+$/.test(symbol)) {
      turn += Number(symbol);
    } else if (/^[WUBRGC](?:\/[WUBRGC])?$/.test(symbol)) {
      pips.push(symbol.replace('/', ''));
      turn++;
    } else {
      return;
    }
  }
  if (turn > 0 && Number.isSafeInteger(turn)) return { cost, turn, pips };
}

function spellDemand(entries: ManaEntry[]) {
  const pip_counts: Record<string, number> = {};
  const weights: Record<string, number> = {};
  const costs = new Map<string, SpellCost>();
  let omitted = 0;
  for (const { card, quantity } of entries) {
    if (isFrontFaceLand(card)) continue;
    const front = card.card_faces?.[0]?.mana_cost ?? cardManaCost(card).split(' // ')[0].trim();
    const parsed = parseCost(front);
    if (!parsed) {
      omitted += quantity;
      continue;
    }
    if (parsed.turn <= LAST_TURN) costs.set(front, parsed);
    else omitted += quantity;
    for (const pip of parsed.pips) {
      for (const color of pip) {
        const share = quantity / pip.length;
        pip_counts[color] = (pip_counts[color] ?? 0) + share;
        weights[color] = (weights[color] ?? 0) + share * (1 + 1 / parsed.turn);
      }
    }
  }
  const sorted = [...costs.values()].sort((a, b) => a.turn - b.turn || a.cost.localeCompare(b.cost));
  return { pip_counts, weights, costs: sorted, omitted };
}

function sourceNeeds(costs: SpellCost[], lands: ManaLand[], size: number) {
  const targets = new Map<string, { colors: string; turn: number; pips: number; target: number; cost: string }>();
  for (const { cost, turn, pips } of costs) {
    for (const { colors, count } of requirements(pips)) {
      const target = sourceTarget(size, turn, count);
      const key = colors + (turn === 1 ? '-untapped' : '');
      if (target > (targets.get(key)?.target ?? 0)) targets.set(key, { colors, turn, pips: count, target, cost });
    }
  }
  return [...targets.values()].map(need => {
    const sources = lands.filter(land => supplies(land, need.colors));
    const untapped = sources.filter(land => !land.tapped).length;
    const available = need.turn === 1 ? untapped : sources.length;
    return { ...need, sources: sources.length, untapped, shortfall: Math.max(0, need.target - available) };
  });
}

function castingNote(complete: boolean, trials: number) {
  if (!complete) return 'Partial list. Casting probabilities require the full library.';
  if (!trials) return 'No supported costs to simulate.';
  return `Mana availability in ${trials} simulated hands of seven with a draw each turn, optimal sequencing, no mulligans or ramp. Does not require drawing the spell.`;
}

function simpleRocks(library: ManaEntry[], identity: string) {
  return library.flatMap(({ card, quantity }) => {
    if (cardManaCost(card) !== '{2}' || !/^Artifact(?: —|$)/.test(cardTypeLine(card))) return [];
    const text = card.oracle_text ?? '';
    if (/enters tapped|opponent|only if|spend this mana|activate only/i.test(text)) return [];
    const abilities = text.split('\n').filter(line => /^\{T\}: Add (?:\{[WUBRGC]\}|one mana of any color)/.test(line));
    const colors = [...printedMana(abilities.join('\n'), identity)].sort((a, b) => a.localeCompare(b)).join('');
    return colors ? new Array<ManaLand>(quantity).fill({ colors, tapped: false }) : [];
  }).sort((a, b) => a.colors.localeCompare(b.colors));
}

function modeledLand(card: ScryfallCard, identity: string, conditional: string[]) {
  const source = landSource(card, identity);
  const index = isFrontFaceLand(card) ? 0 : 1;
  const text = card.card_faces?.[index]?.oracle_text ?? card.oracle_text ?? '';
  const abilities = text.split('\n').filter(line => /\badd\b/i.test(line));
  const usable = abilities.filter(line => !/opponent controls|only if you control|spend this mana only|activate only if/i.test(line));
  const unstable = /if you control no artifacts, sacrifice/i.test(text);
  if (!unstable && abilities.length === usable.length) return source;
  conditional.push(card.name);
  const colors = unstable ? '' : [...printedMana(usable.join('\n'), identity)].sort((a, b) => a.localeCompare(b)).join('');
  return { ...source, colors };
}

export function analyzeSources(entries: ManaEntry[]) {
  const commanders = entries.filter(entry => entry.commander);
  const commanderCount = commanders.reduce((sum, entry) => sum + entry.quantity, 0);
  const size = 100 - Math.max(1, commanderCount);
  const library = entries.filter(entry => !entry.commander);
  const listed = library.reduce((sum, entry) => sum + entry.quantity, 0);
  if (commanderCount > 2 || listed > size) return;
  const identity = commanders.flatMap(entry => entry.card.color_identity ?? []).join('');
  const lands: ManaLand[] = [];
  const conditional_sources: string[] = [];
  for (const { card, quantity } of library) {
    if (!isFrontFaceLand(card) && !hasModalLandBack(card)) continue;
    const land = modeledLand(card, identity, conditional_sources);
    if (land.colors) lands.push(...new Array<ManaLand>(quantity).fill(land));
  }
  lands.sort((a, b) => a.colors.localeCompare(b.colors) || Number(a.tapped) - Number(b.tapped));
  const { pip_counts, weights, costs, omitted } = spellDemand(entries);
  const complete = listed === size;
  const trials = complete && costs.length ? SAMPLE_COUNT : 0;
  const rocks = simpleRocks(library, identity);
  const report = {
    conditional_sources, library_size: size, listed, pip_counts, omitted_spells: omitted, land_slots: lands.length,
    tapped_slots: lands.filter(land => land.tapped).length,
    requirements: sourceNeeds(costs, lands, size),
    trials,
    modeled_rocks: rocks.length,
    casting_with_rock: complete ? castingWithRock(size, lands, rocks, costs) : [],
    casting: complete ? castingChances(size, lands, costs) : [],
    assumptions: [
      'Printed front costs on turns 1–7, including commanders. Hybrid symbols split pip weight and accept either color.',
      'Targets give 90% odds of seeing the required sources alone. Turn one needs untapped sources. Overlapping groups share lands.',
      'Counts use identified mana lands in the submitted list. Modal lands count as lands. Conditional tapped lands are treated as tapped. Recognized opponent, board and spending-dependent mana abilities are excluded. Other restrictions and fetches are not modeled.',
      castingNote(complete, trials),
      'Separate rock scenario allows one simple two-mana artifact cast on turn two from two untapped lands. Only untapped lands count for this additional line. Ignores life costs.',
    ],
  };
  return { report, weights };
}

export type SourceReport = NonNullable<ReturnType<typeof analyzeSources>>['report'];

export function sourceSummary(report: SourceReport) {
  const lines = [
    `Mana sources in submitted list (${report.listed}/${report.library_size} library cards): ${report.land_slots} slots, ${report.tapped_slots} tapped.`,
    'Pips: ' + (Object.entries(report.pip_counts).sort(([a], [b]) => a.localeCompare(b)).map(([color, count]) => color + ' ' + count).join(', ') || 'none')
      + `. Skipped ${report.omitted_spells} costs outside the casting model.`,
  ];
  if (report.conditional_sources.length) lines.push('Restricted or excluded mana: ' + report.conditional_sources.join(', '));
  for (const row of report.requirements) {
    lines.push(`${[...row.colors].join('/')} for ${row.cost} on turn ${row.turn}: ${row.sources} sources (${row.untapped} untapped), target ${row.target}, short ${row.shortfall}.`);
  }
  if (report.casting.length) {
    lines.push('On-curve mana: ' + report.casting.map(row =>
      `${row.cost} T${row.turn} ${Number((100 * row.probability).toFixed(1))}%`).join(', '));
  }
  return [...lines, ...report.assumptions];
}
