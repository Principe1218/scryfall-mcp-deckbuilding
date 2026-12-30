import type { ScryfallCard } from '../types/scryfall-api.js';
import { cardManaValue, cardOracleText, isFrontFaceLand } from './card-faces.js';

// The search clause finds a broad pool. Check the actual text before assigning a role.
// More specific effects come before incidental effects such as drawing a card.
export const roles = {
  'board wipe': { pattern: /(?:destroy|exile) all (?:nonland |other )?(?:creatures|permanents|artifacts|enchantments)|damage to each creature/, query: '(o:"destroy all" OR o:"exile all" OR o:"damage to each creature")' },
  counterspell: { pattern: /counter target [^.\n]*spell/, query: 'o:"counter target"' },
  'targeted removal': { pattern: /(?:destroy|exile) (?:up to [a-z]+ )?target (?:[a-z-]+ ){0,4}(?:creature|permanent|planeswalker|artifact|enchantment|land)\b(?! card| spell)/, query: '(o:"destroy target" OR o:"exile target" OR o:"up to")' },
  'direct damage': { pattern: /deals? [^.\n]*damage to (?:any target|target (?:creature|player|opponent|planeswalker))/, query: 'o:"damage to"' },
  protection: { pattern: /(?:gains?|have|has) (?:hexproof|indestructible|protection from)|target creature [^.\n]*phases out/, query: '(o:hexproof OR o:indestructible OR o:"protection from" OR o:"phases out")' },
  'land ramp': { pattern: /search your library for [^.\n]*(?:land|forest|plains|swamp|mountain|island)[^.\n]*onto the battlefield/, query: '(o:"search your library" o:"onto the battlefield")' },
  'mana production': { pattern: /\badd (?:\{|[a-z0-9]+ mana|an amount of mana)/, query: 'o:"add "' },
  recursion: { pattern: /return [^.\n]*from (?:your |a |the )?graveyard to (?:your hand|the battlefield)/, query: '(o:return o:graveyard)' },
  tutor: { pattern: /search your library for [^.\n]*card/, query: 'o:"search your library"' },
  'token creation': { pattern: /\bcreate [^.\n]*tokens?\b/, query: '(o:create o:token)' },
  'card draw': { pattern: /\bdraw (?:a|two|three|four|five|seven|x|that many|\d+) cards?\b/, query: 'o:"draw "' },
  'life gain': { pattern: /\bgain (?:\d+|x|that much) life\b|\blifelink\b/, query: '(o:gain OR o:lifelink)' },
  haste: { pattern: /\bhaste\b/, query: 'o:haste' },
} as const;

export type CardRole = keyof typeof roles;
const roleNames = Object.keys(roles) as CardRole[];

export function cardRoles(card: ScryfallCard): CardRole[] {
  const text = cardOracleText(card).toLowerCase();
  // Replacement effects and trigger conditions mention a draw without providing one.
  const drawEffects = text.replaceAll(/\b(?:would|whenever you|when you|opponents?) draw\b/g, '');
  const matches = roleNames.filter(role => roles[role].pattern.test(role === 'card draw' ? drawEffects : text));
  // A search for a land is not evidence of an unrestricted tutor.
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
  const text = cardOracleText(card).toLowerCase();
  for (const clause of text.split(/[.\n]/)) {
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
