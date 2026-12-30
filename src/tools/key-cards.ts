import type { ScryfallCard } from '../types/scryfall-api.js';
import { cardManaValue, cardOracleText, cardTypeLine, isFrontFaceLand } from '../utils/card-faces.js';
import { cardRoles, type CardRole } from '../utils/card-roles.js';
import { cardOracleId } from '../utils/card-identity.js';

interface Profile {
  name: string;
  copies: number;
  commander: boolean;
  text: string;
  type: string;
  roles: CardRole[];
  mana: number;
}

const payoffs: [RegExp, (other: Profile) => boolean, string][] = [
  [/whenever [^.\n]*creature [^.\n]*(?:enters|dies)|tokens you control/, other => other.roles.includes('token creation'), 'token makers'],
  [/whenever you gain life/, other => other.roles.includes('life gain'), 'life gain sources'],
  [/whenever you draw/, other => other.roles.includes('card draw'), 'draw effects'],
  [/whenever [^.\n]*dies/, other => /sacrifice (?:a|another) creature:/.test(other.text), 'sacrifice outlets'],
  [/whenever you cast [^.\n]*(?:instant|sorcery|noncreature)|\bprowess\b/, other => /instant|sorcery/.test(other.type), 'instants and sorceries'],
  [/whenever [^.\n]*artifact|artifacts you control/, other => other.type.includes('artifact'), 'artifacts'],
];

function rank(profile: Profile, deck: Profile[], strategy: string) {
  const reasons: string[] = [];
  let score = 0;
  if (profile.commander) reasons.push('listed commander');
  for (const [pattern, supports, label] of payoffs) {
    if (!pattern.test(profile.text)) continue;
    const count = deck.filter(other => other !== profile && supports(other)).length;
    if (!count) continue;
    score += 4 + Math.min(count, 5);
    reasons.push(`${label} (${count} distinct)`);
  }
  if (/\byou win the game\b/.test(profile.text)) {
    score += 6;
    reasons.push('win condition');
  }
  if (profile.roles.includes('card draw') && /whenever |at the beginning of |: draw /.test(profile.text)) {
    score += 4;
    reasons.push('potential repeatable draw');
  }
  if (profile.roles.length) {
    score += Math.min(profile.roles.length, 3);
    reasons.push(profile.roles.join(', '));
  }
  if (strategy === 'aggro' && profile.mana <= 2 && profile.type.includes('creature')) {
    score += 2;
    reasons.push('early threat');
  }
  if (profile.copies > 1) {
    score += Math.min(profile.copies - 1, 3);
    reasons.push(`${profile.copies} copies`);
  }
  return { name: profile.name, commander: profile.commander, score, reasons };
}

export function identifyKeyCards(entries: { card: ScryfallCard; quantity: number; commander?: boolean }[], strategy: string): string[] {
  const profiles = new Map<string, Profile>();
  for (const { card, quantity, commander = false } of entries) {
    if (isFrontFaceLand(card)) continue;
    const key = cardOracleId(card) ?? card.name.toLowerCase();
    const existing = profiles.get(key);
    if (existing) {
      existing.copies += quantity;
      existing.commander ||= commander;
      continue;
    }
    profiles.set(key, {
      commander, name: card.name, copies: quantity, text: cardOracleText(card).toLowerCase(),
      type: cardTypeLine(card).toLowerCase(), mana: cardManaValue(card), roles: cardRoles(card),
    });
  }
  const deck = [...profiles.values()];
  const ranked = deck.map(profile => rank(profile, deck, strategy)).filter(item => item.commander || item.score > 0);
  ranked.sort((a, b) => Number(b.commander) - Number(a.commander) || b.score - a.score || a.name.localeCompare(b.name));
  return ranked.slice(0, 8).map(item => `${item.name} — ${item.reasons.join(', ')}`);
}
