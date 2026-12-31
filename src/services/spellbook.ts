import { z } from 'zod';
import { APP_VERSION } from '../version.js';
import { ValidationError } from '../types/mcp-types.js';
import { RateLimiter } from './rate-limiter.js';
import { currentRequestSignal } from './request-context.js';
import type { ManaEntry } from '../tools/suggest-mana-base/sources.js';

// Keep requests below Spellbook's 80/minute guidance across sessions in this process.
const limiter = new RateLimiter(800);
const source = 'https://commanderspellbook.com/';
const label = z.string().min(1).max(256);
const named = z.object({ name: label });
const state = z.string().max(1024).optional();
const variant = z.object({
  id: z.string().regex(/^[\w-]{1,128}$/), status: z.string(),
  uses: z.array(z.object({
    card: named, quantity: z.int().positive(), zoneLocations: z.array(label), mustBeCommander: z.boolean(),
    battlefieldCardState: state, exileCardState: state, libraryCardState: state, graveyardCardState: state,
  })).min(1),
  requires: z.array(z.object({ template: named, quantity: z.int().positive() })),
  produces: z.array(z.object({ feature: named })).min(1),
  manaNeeded: z.string(), easyPrerequisites: z.string(), notablePrerequisites: z.string(),
  description: z.string(),
});
const page = z.object({
  next: z.string().nullable(),
  results: z.object({ included: z.array(variant), almostIncluded: z.array(variant) }),
});

async function readPage(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    if (response.status === 429) throw new ValidationError('Commander Spellbook rate limit reached. Retry later.');
    throw new ValidationError('Commander Spellbook unavailable. Retry later.');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2_000_000) throw new ValidationError('Commander Spellbook response exceeded the size limit.');
      chunks.push(value);
    }
    return page.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } finally {
    await reader.cancel();
  }
}

function combo(v: z.infer<typeof variant>, entries: ManaEntry[]) {
  const missing: string[] = [];
  const prerequisites = [v.manaNeeded, v.easyPrerequisites, v.notablePrerequisites].filter(Boolean);
  for (const use of v.uses) {
    const name = use.card.name;
    const matches = entries.filter(row => row.card.name === name || row.card.card_faces?.some(face => face.name === name));
    if (use.mustBeCommander && !matches.some(row => row.commander)) return;
    const copies = matches
      .reduce((sum, row) => sum + row.quantity, 0);
    if (copies < use.quantity) missing.push(name);
    const states = [use.battlefieldCardState, use.exileCardState, use.libraryCardState, use.graveyardCardState];
    prerequisites.push([use.quantity + 'x ' + name, use.zoneLocations.join('/'), use.mustBeCommander ? 'commander' : '', ...states].filter(Boolean).join(' '));
  }
  for (const req of v.requires) prerequisites.push(req.quantity + 'x ' + req.template.name);
  const results = v.produces.map(row => row.feature.name);
  return {
    url: source + 'combo/' + v.id + '/', cards: v.uses.map(use => use.card.name), missing, prerequisites,
    results, infinite: results.some(result => /\binfinite\b/i.test(result)), steps: v.description,
  };
}

async function requestDeck(entries: ManaEntry[]) {
  const caller = currentRequestSignal();
  const timeout = AbortSignal.timeout(10000);
  const group = (leader: boolean) => entries.filter(row => !!row.commander === leader)
    .map(row => ({ card: row.card.name, quantity: row.quantity }));
  try {
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    return await limiter.execute(async () => {
      const response = await fetch('https://backend.commanderspellbook.com/find-my-combos?limit=25', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'ScryfallDeckbuilderMCP/' + APP_VERSION },
        body: JSON.stringify({ commanders: group(true), main: group(false) }),
      });
      return readPage(response);
    }, { signal });
  } catch (error) {
    caller?.throwIfAborted();
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Commander Spellbook lookup failed or returned invalid data. Retry later.');
  }
}

export async function findCombos(entries: ManaEntry[]) {
  const { results, next } = await requestDeck(entries);
  const verified = (rows: z.infer<typeof variant>[]) => rows.filter(row => row.status === 'OK')
    .map(row => combo(row, entries)).filter(row => row !== undefined);
  const included = verified(results.included).filter(row => !row.missing.length);
  const almost = verified(results.almostIncluded).filter(row => row.missing.length === 1);
  const skipped = results.included.length + results.almostIncluded.length - included.length - almost.length;
  return { source, included, almost, skipped, truncated: next !== null,
    guidance: 'Commander Spellbook catalog matches only. Check zones, templates and prerequisites. Missing cards are not recommendations.' };
}
