import type { ScryfallClient } from '../services/scryfall-client.js';
import type { ScryfallCard } from '../types/scryfall-api.js';
import { ScryfallAPIError, ValidationError } from '../types/mcp-types.js';
import { validateCardIdentifier } from './validators.js';
import { combinedIdentity, commanderIssue, orderedColors } from './commander-rules.js';

export const commanderNamesInput = {
  type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', minLength: 1, maxLength: 200 },
  description: 'Exact names of all active commanders, including partners. Resolves exact leaders and combines their colors. Defaults format to Commander.',
};

export function validateCommanderNames(value: unknown): string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) {
    throw new ValidationError('Provide one or two commander names.');
  }
  const names = value.map((name: unknown) => {
    if (typeof name !== 'string') throw new ValidationError('Commander names must be strings.');
    validateCardIdentifier(name);
    return name.trim();
  });
  if (names.length === 2 && names[0].toLowerCase() === names[1].toLowerCase()) {
    throw new ValidationError('Commanders must be distinct cards.');
  }
  return names;
}

export const commanderInput = {
  type: 'string', maxLength: 200, description: 'Exact commander name or printing. Supplies deck identity and defaults format to Commander.',
};

export function normalizeColorIdentity(value: string | undefined): string | undefined {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === 'c' || normalized === 'colorless') return 'c';

  const namedIdentities: Record<string, string> = {
    white: 'w',
    blue: 'u',
    black: 'b',
    red: 'r',
    green: 'g',
    azorius: 'wu',
    dimir: 'ub',
    rakdos: 'br',
    gruul: 'rg',
    selesnya: 'gw',
    orzhov: 'wb',
    izzet: 'ur',
    golgari: 'bg',
    boros: 'rw',
    simic: 'gu',
    esper: 'wub',
    grixis: 'ubr',
    jund: 'brg',
    naya: 'rgw',
    bant: 'gwu',
    abzan: 'wbg',
    jeskai: 'urw',
    sultai: 'bgu',
    mardu: 'rwb',
    temur: 'gur',
  };

  const colors = new Set<string>();
  for (const word of normalized.split(/[^a-z]+/)) {
    const symbols = Object.hasOwn(namedIdentities, word) ? namedIdentities[word] : word;
    if (!/^[wubrg]+$/.test(symbols)) return undefined;
    for (const color of symbols) colors.add(color);
  }

  return colors.size > 0
    ? orderedColors([...colors].join(''))
    : undefined;
}

export function identityOf(card: ScryfallCard) {
  if (!Array.isArray(card.color_identity)) throw new ValidationError('Card identity unavailable. Specify color_identity.');
  return combinedIdentity([card]);
}

export function fitsIdentity(card: ScryfallCard, identity?: string) {
  if (!identity) return true;
  return card.color_identity?.every(color => identity.includes(color.toLowerCase())) ?? false;
}

function deckIdentity(allowed: string, requested: unknown, name: string) {
  if (requested === undefined) return allowed;
  const identity = normalizeColorIdentity(typeof requested === 'string' ? requested : undefined);
  if (!identity || (identity !== 'c' && [...identity].some(color => !allowed.includes(color)))) {
    throw new ValidationError('Requested colors must fit the color identity of ' + name + ' (' + allowed.toUpperCase() + ').');
  }
  return identity;
}

function commanderIdentifiers(input: Record<string, unknown>) {
  const names = validateCommanderNames(input.commander_names);
  if (input.commander === undefined) return names;
  if (names) throw new ValidationError('Supply either commander or commander_names, not both.');
  if (typeof input.commander !== 'string') throw new ValidationError('Commander must be a card name.');
  const identifier = input.commander.trim();
  validateCardIdentifier(identifier);
  return [identifier];
}

async function resolveCommanders(client: ScryfallClient, identifiers: string[], format: string) {
  const leaders: ScryfallCard[] = [];
  for (const identifier of identifiers) {
    try {
      leaders.push(await client.getCard({ identifier, match: 'exact' }));
    } catch (error) {
      if (error instanceof ScryfallAPIError && error.status === 404) {
        throw new ValidationError('Commander not found. Check the exact name or printing of ' + identifier + '.');
      }
      throw error;
    }
  }
  if (format === 'commander') {
    const issue = commanderIssue(leaders);
    if (issue) throw new ValidationError(issue);
  }
  return leaders;
}

export async function commanderContext(client: ScryfallClient | undefined, args: unknown, mode: 'search' | 'mana' | 'synergy' = 'search') {
  if (!args || typeof args !== 'object') return { args };
  const input = args as Record<string, unknown>;
  const identifiers = commanderIdentifiers(input);
  if (!identifiers) return { args };
  if (!client) throw new ValidationError('Commander lookup requires a Scryfall client.');
  const format = input.format === undefined ? 'commander' : input.format;
  if (typeof format !== 'string' || !['commander', 'brawl', 'standardbrawl'].includes(format.trim().toLowerCase())) {
    throw new ValidationError('Use commander only with Commander or Brawl formats.');
  }
  const normalized = format.trim().toLowerCase();
  if (input.commander_names && normalized !== 'commander') throw new ValidationError('Commander names require Commander format.');
  const leaders = await resolveCommanders(client, identifiers, normalized);
  const [card] = leaders;
  const allowed = leaders.length > 1 ? combinedIdentity(leaders) : identityOf(card);
  const requested = mode === 'mana' ? input.color_requirements : input.color_identity;
  const identity = deckIdentity(allowed, requested, leaders.map(leader => leader.name).join(' + '));
  const resolved = { ...input, format };
  if (mode === 'mana') return { card, leaders, args: { ...resolved, color_requirements: identity.toUpperCase() } };
  const focus = mode === 'synergy' && input.focus_card === undefined ? { focus_card: card.name } : {};
  return { card, leaders, args: { ...resolved, ...focus, color_identity: identity } };
}
