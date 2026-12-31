import { effectText } from './card-roles.js';

// Each row describes a resource, the cards that supply it and a compatible use.
// Keep costs and trigger conditions separate from the effects they enable.
type Predicate = (card: Facts) => boolean;
interface Facts { text: string; effects: string; type: string; artifact: boolean; creature: boolean }
type Rule = [string, Predicate, Predicate];
const ability = (pattern: RegExp): Predicate => card => pattern.test(card.text);
const effect = (pattern: RegExp): Predicate => card => pattern.test(card.effects);
const kind = (pattern: RegExp): Predicate => card => pattern.test(card.type);
const tapped = ability(/whenever [^,.\n]{1,65} becomes tapped, (?:proliferate|draw|create|put|you gain)/);
const tapCost = ability(/\{t\}[^:.\n]{0,90}:/);
const proliferate = effect(/(?:^|[,:.] |then |may )proliferate\b(?! twice instead)/m);
const counted = new Set(['charge', 'loyalty', 'energy', 'experience', 'poison', 'oil', 'shield', 'quest']);
function counters(card: Facts) {
  if (/\byou get \{e\}/.test(card.effects)) return true;
  for (const match of card.effects.matchAll(/(?:put|enters with|move|gets?) [^.\n]{1,70} (\S{1,30}) counters?\b/g)) {
    if (counted.has(match[1]) || /^[+-]\d+\/[+-]\d+$/.test(match[1])) return true;
  }
  return false;
}
const token = effect(/\bcreate [^.\n]{1,110}tokens?\b/);
const artifactToken = effect(/\bcreate [^.\n]{1,100}(?:artifact|treasure|food|clue|blood|map|powerstone) [^.\n]{0,40}tokens?\b/);
const creatureToken = effect(/\bcreate [^.\n]{1,110}creature tokens?\b/);
const artifactTeam = effect(/(?:each|other|all) artifact creatures? you control/);
const creatureTeam = effect(/(?:each|other|all) creatures? you control/);
const artifactSacrifice = ability(/sacrifice (?:an|another|two other) artifacts?[^:.\n]{0,25}:/);
const rules: Rule[] = [
  ['proliferate replacement', proliferate, ability(/if you would proliferate, proliferate twice instead/)],
  ['existing counters for proliferation', card => counters(card) || card.type.includes('planeswalker'), proliferate],
  ['artifact tap cost', card => card.artifact && tapped(card), ability(/tap [^:,.\n]{0,30}untapped artifacts? you control:|\bimprovise\b/)],
  ['creature tap cost', card => card.creature && tapped(card), ability(/\b(?:crew \d+|convoke)\b|tap [^:,.\n]{0,30}untapped creatures? you control:/)],
  ['artifact untap', effect(/untap (?:target artifact|all artifacts you control)/), card => card.artifact && (tapped(card) || tapCost(card))],
  ['creature untap', effect(/untap (?:target creature|all creatures you control)/), card => card.creature && (tapped(card) || tapCost(card))],
  ['artifact creature distribution', card => card.artifact && card.creature, artifactTeam],
  ['creature tokens for team bonuses', creatureToken, creatureTeam],
  ['tokens for multiplication', token, ability(/tokens? would be created under your control, twice/)],
  ['artifact tokens for sacrifice', artifactToken, artifactSacrifice],
  ['artifact tokens entering', artifactToken, ability(/whenever (?:another |an )artifact (?:you control enters|enters under your control)/)],
  ['creature tokens entering', creatureToken, ability(/whenever (?:another |a )creature you control enters/)],
  ['artifact spell discount', card => card.artifact && !card.type.includes('land'), effect(/artifact spells you cast cost/)],
  ['additional land drops', effect(/play (?:an|one|two) additional lands?|land card[^.]{0,60}onto the battlefield/), ability(/whenever a land (?:you control enters|enters under your control)/)],
  ['blink and return', effect(/exile [^.]{1,60}creature you control[^.]{0,60}return/), ability(/when [^,.\n]{1,55} enters, (?:draw|create|put|you gain)/)],
  ['equipment spells', kind(/\bequipment\b/), ability(/whenever you cast (?:an? )?equipment spell/)],
  ['enchantment spells', kind(/\benchantment\b/), ability(/whenever you cast an enchantment spell/)],
  ['discard outlets', ability(/discard (?:a|two) cards?:/), ability(/whenever you discard a card, (?:draw|create|put)/)],
  ['combat evasion', effect(/(?:gains?|have) (?:flying|trample)|can.t be blocked/), ability(/whenever [^,.\n]{1,60} deals combat damage to a player,/)],
];

function counterDistribution(card: Facts, provides: Set<string>, needs: Set<string>) {
  for (const match of card.effects.matchAll(/put [^.\n]{1,30} ([+-]\d+\/[+-]\d+|\w+) counters? on each (artifact )?creature you control/g)) {
    provides.add((match[2] ?? '') + 'creature ' + match[1] + ' counters');
  }
  if (!card.creature) return;
  for (const match of card.text.matchAll(/remove [^:.\n]{1,30} ([+-]\d+\/[+-]\d+|\w+) counters? from [^:.\n]{1,55}:/g)) {
    needs.add('creature ' + match[1] + ' counters');
    if (card.artifact) needs.add('artifact creature ' + match[1] + ' counters');
  }
}

export function mechanicalTraits(text: string, type: string) {
  const front = type.split(' // ')[0];
  const facts = { text, effects: effectText(text), type: front, artifact: /\bartifact\b/.test(front), creature: /\bcreature\b/.test(front) };
  const provides = new Set<string>();
  const needs = new Set<string>();
  for (const [label, source, payoff] of rules) {
    if (source(facts)) provides.add(label);
    if (payoff(facts)) needs.add(label);
  }
  counterDistribution(facts, provides, needs);
  const subtypes = front.split(' — ')[1]?.split(' ') ?? [];
  if (facts.creature) for (const subtype of subtypes) provides.add('type bonus: ' + subtype);
  for (const match of text.matchAll(/\b(\w+)s(?: and (\w+)s)? you control get \+/g)) {
    for (const subtype of match.slice(1)) if (subtype) needs.add('type bonus: ' + subtype);
  }
  return { provides, needs };
}
