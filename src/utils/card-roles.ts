import type { ScryfallCard } from '../types/scryfall-api.js';
import { cardManaValue, cardOracleText, cardTypeLine, isFrontFaceLand } from './card-faces.js';

export function anyPattern(...patterns: RegExp[]) {
  return { test: (text: string) => patterns.some(pattern => pattern.test(text)) };
}

// The search clause finds a broad pool. Check the actual text before assigning a role.
// More specific effects come before incidental effects such as drawing a card.
export const roles = {
  'board wipe': { pattern: /(?:destroy|exile) all (?:nonland |other )?(?:creatures|permanents|artifacts|enchantments)|damage to each creature/, query: '(o:"destroy all" OR o:"exile all" OR o:"damage to each creature")' },
  counterspell: { pattern: /counter target [^.\n]*spell/, query: 'o:"counter target"' },
  bounce: { pattern: /return (?:up to one other )?target (?:artifact or )?(?:[a-z-]+ ){0,3}(?:creature|permanent|artifact|enchantment) to its owner['’]s hand/, query: 'o:"return target" o:hand' },
  'graveyard hate': {
    pattern: anyPattern(
      /exile all (?:cards (?:in|from) )?(?:all )?graveyards/,
      /exile target player['’]s graveyard/,
      /exile (?:up to \w+ )?target cards? (?:in|from) (?:a|an opponent['’]s|target player['’]s) graveyard/,
      /cards in graveyards can['’]t/,
    ),
    query: 'o:graveyard (o:exile OR o:"can’t")',
  },
  'targeted removal': {
    pattern: anyPattern(
      /owner of target permanent shuffles it into their library/,
      /target creature gets -\d+\/-\d+/,
      /(?:destroy|exile) (?:up to [a-z]+ )?target (?:[a-z-]+ ){0,4}(?:creature|permanent|planeswalker|artifact|enchantment|land)\b(?! card| spell)/,
    ),
    query: '(o:"owner of target permanent" OR o:"destroy target" OR o:"exile target" OR o:"up to" OR o:"target creature gets -")',
  },
  'direct damage': { pattern: /deals? [^.\n]*damage to (?:any target|target (?:creature|player|opponent|planeswalker))/, query: 'o:"damage to"' },
  protection: {
    pattern: anyPattern(
      /equipped creature has [^.\n]{0,45}(?:shroud|hexproof|protection from)/,
      /artifact creatures you control have [^.\n]{1,65}indestructible/,
      /(?:gains?|have|has) (?:hexproof|indestructible|protection from)/,
      /(?:target creature(?: you control)? phases|creatures you control phase) out/,
      /(?:creatures|permanents) you control gain [^.\n,]{1,50}indestructible/,
    ),
    query: '(o:shroud OR o:hexproof OR o:indestructible OR o:"protection from" OR o:"phases out" OR o:"phase out")',
  },
  'land ramp': { pattern: /search your library for [^.\n]*(?:land|forest|plains|swamp|mountain|island)[^.\n]*onto the battlefield/, query: '(o:"search your library" o:"onto the battlefield")' },
  'mana production': { pattern: /\badd (?:\{|[a-z0-9]+ mana|an amount of mana)/, query: 'o:"add "' },
  'sacrifice outlet': { pattern: /sacrifice (?:an?|another) (?:artifact|creature):/, query: 'o:"sacrifice" (o:"creature:" OR o:"artifact:")' },
  finisher: { pattern: /other artifact creatures you control have flying, trample|\byou win the game\b|(?:creatures you control|other creatures you control) get \+(?:[3-9]|x)\/\+(?:[3-9]|x) and gain trample/, query: '(o:"you win the game" OR (o:"creatures you control get" o:trample))' },
  recursion: {
    pattern: anyPattern(
      /you may (?:cast|play) [^.\n]{0,70}from your graveyard/,
      /(?:return|put) [^.\n]*from (?:your |a |the )?graveyard (?:to your hand|(?:on)?to the battlefield)/,
    ),
    query: '(o:graveyard (o:return OR o:put OR o:cast OR o:play))',
  },
  tutor: { pattern: /search your library for [^.\n]*card/, query: 'o:"search your library"' },
  'token creation': { pattern: /\bcreate [^.\n]*tokens?\b/, query: '(o:create o:token)' },
  'card draw': { pattern: /\bdraw (?:(?:a|two|three|four|five|seven|x|that many|\d+) cards?\b|cards equal to)/, query: 'o:"draw "' },
  'life gain': { pattern: /\bgain (?:\d+|x|that much) life\b|\blifelink\b/, query: '(o:gain OR o:lifelink)' },
  'repeatable engine': { pattern: /(?:whenever |at the beginning of |: )/, query: '(o:whenever OR o:"at the beginning" OR o:":")' },
  'conditional mass removal': { pattern: /destroy target artifact you don['’]t control\.\noverload/, query: 'o:"destroy target" kw:overload' },
  'conditional self protection': { pattern: /put an indestructible counter on (?!target |another |each )/, query: 'o:"indestructible counter"' },
  'counter generation': { pattern: /(?:put|enters with) [^.\n]{1,80} counters?\b/, query: 'o:counter' },
  'board scaling': { pattern: /counters? on each (?:artifact )?creature you control/, query: 'o:"counter on each"' },
  'counter consumption': { pattern: /remove [^.\n:]{1,50} counters? from [^.\n:]{1,85}:/, query: 'o:remove o:counter' },
  'counter movement': { pattern: /move [^.\n]{1,60} counters? from/, query: 'o:move o:counter' },
  'counter multiplier': { pattern: /double the number of [^.\n]{0,45}counters|twice that many [^.\n]{0,45}counters/, query: 'o:counter (o:double OR o:twice)' },
  'proliferate multiplier': { pattern: /proliferate twice instead/, query: 'o:"proliferate twice"' },
  proliferation: { pattern: /(?:^|[,:.] |then |may )proliferate\b(?! twice instead)/m, query: 'o:proliferate' },
  'tap outlet': { pattern: /tap [^.\n:]{1,40}untapped (?:artifacts|creatures) you control:|\b(?:crew \d+|improvise|convoke)\b/, query: '(o:untapped OR kw:crew OR kw:convoke OR kw:improvise)' },
  'untap support': { pattern: /untap (?:target|all) (?:artifact|creature)/, query: 'o:untap' },
  'cost reduction': { pattern: /spells you cast cost [^.\n]{1,45}less/, query: 'o:"cost" o:less' },
  'mana fixing': { pattern: /add [^.\n]{1,75}any color|add \{[wubrg]\} or \{[wubrg]\}/, query: 'o:add' },
  'team protection': { pattern: /(?:creatures|permanents) you control (?:gain|have) [^.\n]{0,50}(?:hexproof|indestructible)/, query: 'o:"you control" (o:hexproof OR o:indestructible)' },
  'equipment protection': { pattern: /equipped creature has [^.\n]{0,45}(?:shroud|hexproof|protection from)/, query: 'o:"equipped creature" (o:hexproof OR o:shroud OR o:"protection from")' },
  'forced sacrifice': { pattern: /(?:target|each) (?:opponent|player) sacrifices (?:a|an|two) /, query: 'o:sacrifices' },
  'alternative win': { pattern: /\byou win the game\b/, query: 'o:"you win the game"' },
  'card selection': { pattern: /\b(?:scry|surveil) \d+/, query: '(o:scry OR o:surveil)' },
  haste: { pattern: /\bhaste\b/, query: 'o:haste' },
} as const;

export type CardRole = keyof typeof roles;
const roleNames = Object.keys(roles) as CardRole[];

// Trigger conditions and activation costs describe inputs, not the effects supplied.
export function effectText(text: string) {
  return text.replaceAll(/\b(?:can['’]t|cannot|don['’]t|doesn['’]t|may not) (?:put|create|draw|proliferate|gain|untap)\b/g, '')
    .replaceAll(/\b(?:target|each|an) opponent (?:may )?(?:put|create|draw|proliferate|gain|untap)\b/g, '')
    .replaceAll(/\b(?:when|whenever|if) [^,.\n]{1,160}, /g, '')
    .replaceAll(/^[^:.\n]{1,120}: /gm, '')
    .replaceAll(/\b(?:would|opponents?|target player) (?:draw|gain|create)\b/g, '');
}

function repeatable(card: ScryfallCard, text: string) {
  if (/\b(?:instant|sorcery)\b/i.test(cardTypeLine(card).split(' // ')[0])) return false;
  return text.split('\n').some(line => {
    if (!roles['repeatable engine'].pattern.test(line)) return false;
    const [cost, effect] = line.split(': ');
    if (effect && (cost.includes('sacrifice this') || cost.includes('sacrifice ' + card.name.toLowerCase()))) return false;
    const result = effectText(effect ?? line);
    if (/\b(?:proliferate|untap target|put [^.\n]{1,60}counter on each)\b/.test(result)) return true;
    return roles['card draw'].pattern.test(result) || roles['token creation'].pattern.test(result)
      || roles.recursion.pattern.test(result);
  });
}

export function rulesText(card: ScryfallCard) {
  const text = cardOracleText(card).toLowerCase().replaceAll(/\([^()\n]*\)/g, '');
  return text.replaceAll(/ +/g, (spaces: string, offset: number) =>
    text[offset + spaces.length] === '\n' ? '' : spaces);
}

export function cardRoles(card: ScryfallCard): CardRole[] {
  const text = rulesText(card);
  const effects = effectText(text);
  const matches = roleNames.filter(role => {
    if (role === 'repeatable engine') return repeatable(card, text);
    if (['sacrifice outlet', 'tap outlet', 'counter consumption'].includes(role)) return roles[role].pattern.test(text);
    return roles[role].pattern.test(effects);
  });
  return matches.filter(role => role !== 'tutor' || !matches.includes('land ramp'));
}

export function functionalRoles(card: ScryfallCard): CardRole[] {
  const matches = cardRoles(card);
  if (isFrontFaceLand(card)) return matches.filter(role => role !== 'mana production');
  return matches;
}

// Shared removal text alone is insufficient if the cards hit disjoint targets.
export function removalTargets(card: ScryfallCard): Set<string> {
  const targets = new Set<string>();
  const text = rulesText(card);
  for (const clause of text.split(/[.\n]/)) {
    if (clause.includes('target creature gets -')) targets.add('creature');
    if (!/(destroy|exile) (?:up to [a-z]+ )?target /.test(clause)) continue;
    for (const type of clause.match(/\b(?:artifact|creature|enchantment|planeswalker|land)\b/g) ?? []) {
      targets.add(type);
    }
    if (!/\bpermanent\b/.test(clause)) continue;
    for (const type of ['artifact', 'creature', 'enchantment', 'planeswalker']) targets.add(type);
    if (!clause.includes('nonland')) targets.add('land');
  }
  return targets;
}

export function rankAlternatives(cards: ScryfallCard[], target: CardRole[], focus: ScryfallCard): ScryfallCard[] {
  const mana = cardManaValue(focus);
  const targets = target[0] === 'targeted removal' ? removalTargets(focus) : new Set<string>();
  const ranked = cards.map(card => {
    const matches = functionalRoles(card);
    const compatible = !targets.size || [...removalTargets(card)].some(type => targets.has(type));
    return {
      card, primary: compatible && matches.includes(target[0]),
      overlap: target.filter(role => matches.includes(role)).length,
      distance: Math.abs(cardManaValue(card) - mana),
    };
  }).filter(item => item.primary);
  ranked.sort((a, b) => b.overlap - a.overlap || a.distance - b.distance);
  return ranked.map(item => item.card);
}
