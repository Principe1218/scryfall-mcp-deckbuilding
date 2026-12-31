import type { ScryfallCard } from '../types/scryfall-api.js';
import { isSameLogicalCard } from './card-identity.js';

function normalize(text: string) {
  return text.toLowerCase().replaceAll('’', "'").trim();
}

// CR 903.3 and 702.124 use the front face. Color identity uses the entire card.
function profile(card: ScryfallCard) {
  const face = card.card_faces?.[0] ?? card;
  const [types, subtypes = ''] = (face.type_line ?? '').split(' — ');
  const legendary = /\bLegendary\b/.test(types);
  // Grist's characteristic-defining ability applies outside the battlefield.
  const creature = legendary && (/\bCreature\b/.test(types) || face.name === 'Grist, the Hunger Tide');
  const background = legendary && /\bEnchantment\b/.test(types) && /\bBackground\b/.test(subtypes);
  const spacecraft = /\bSpacecraft\b/.test(subtypes) && !!face.power && !!face.toughness;
  const text = normalize(face.oracle_text ?? '');
  const abilities = text.split('\n').map(line => line.split(' (')[0].trim());
  const explicit = abilities.some(line => line.endsWith(' can be your commander.'));
  const eligible = explicit || creature || (legendary && (/\bVehicle\b/.test(subtypes) || spacecraft));
  return { name: normalize(face.name ?? card.name), legendary, creature, background, eligible, abilities,
    doctor: creature && (subtypes === 'Time Lord Doctor' || subtypes === 'Doctor Time Lord') };
}

type Profile = ReturnType<typeof profile>;

function partnerGroup(ability: string) {
  if (ability === 'partner') return ability;
  if (ability === 'friends forever') return 'friends forever';
  const prefix = /^partner\s*[—-]/u.exec(ability);
  if (prefix) return ability.slice(prefix[0].length).trim();
}

function compatible(a: Profile, b: Profile) {
  if (!a.legendary || !b.legendary) return false;
  if (a.background) return b.abilities.includes('choose a background');
  if (b.background) return a.abilities.includes('choose a background');
  if (a.creature && b.doctor && a.abilities.includes("doctor's companion")) return true;
  if (b.creature && a.doctor && b.abilities.includes("doctor's companion")) return true;
  if (a.abilities.includes('partner with ' + b.name) && b.abilities.includes('partner with ' + a.name)) return true;
  const groups = new Set(a.abilities.map(partnerGroup).filter(Boolean));
  return b.abilities.some(line => groups.has(partnerGroup(line)));
}

export function potentialCommander(card: ScryfallCard) {
  const front = profile(card);
  return front.eligible || front.background;
}

export function commanderIssue(cards: ScryfallCard[]): string | undefined {
  if (cards.length < 1 || cards.length > 2) return 'Designate one commander or a legal pair.';
  for (const card of cards) {
    if (card.legalities?.commander !== 'legal') {
      return card.name + ' has Commander legality ' + (card.legalities?.commander ?? 'unknown') + '.';
    }
    if (!Array.isArray(card.color_identity) || card.color_identity.some(symbol => !/^[WUBRG]$/.test(symbol))) {
      return 'Missing or invalid color identity for ' + card.name + '.';
    }
  }
  const [first, second] = cards;
  if (!second) return profile(first).eligible ? undefined : first.name + ' cannot lead a Commander deck alone.';
  if (isSameLogicalCard(first, second)) return 'Commanders must be distinct cards.';
  if (!compatible(profile(first), profile(second))) return first.name + ' and ' + second.name + ' cannot be paired as commanders.';
}

export function orderedColors(symbols: string) {
  const colors = symbols.toLowerCase();
  return [...'wubrg'].filter(color => colors.includes(color)).join('');
}

export function combinedIdentity(cards: ScryfallCard[]) {
  return orderedColors(cards.flatMap(card => card.color_identity).join('')) || 'c';
}
