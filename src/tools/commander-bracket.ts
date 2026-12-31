import { cardOracleText } from '../utils/card-faces.js';
import type { ManaEntry } from './suggest-mana-base/sources.js';

const labels = ['Exhibition', 'Battlecruiser', 'Clash', 'High-Power', 'Unlimited'];
const guidance = 'https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-december-14-2026';
const denialGuide = 'https://magic.wizards.com/en/news/announcements/introducing-commander-brackets-beta';

// Snapshot of the five categories in the December update. Use canonical English front names.
const fastMana = new Set([
  'Ancient Tomb', 'Chrome Mox', "Gaea's Cradle", 'Gemstone Caverns', 'Grim Monolith',
  "Lion's Eye Diamond", 'Mana Vault', "Mishra's Workshop", 'Mox Amber', 'Mox Diamond', 'Mox Opal', "Serra's Sanctum",
]);
const gameChangers = new Set([
  ...fastMana,
  'Aura Shards', 'Braids, Cabal Minion', 'Cyclonic Rift', 'Drannith Magistrate', 'Farewell',
  'Fierce Guardianship', 'Force of Will', 'Glacial Chasm', 'Grand Arbiter Augustin IV', 'Humility',
  'Narset, Parter of Veils', 'Notion Thief', 'Opposition Agent', 'Orcish Bowmasters',
  "Teferi's Protection", 'Tergrid, God of Fright', 'The Tabernacle at Pendrell Vale',
  'Crop Rotation', 'Demonic Consultation', 'Demonic Tutor', 'Enlightened Tutor', 'Entomb', 'Gamble',
  'Gifts Ungiven', 'Imperial Seal', 'Intuition', 'Mystical Tutor', 'Natural Order', 'Survival of the Fittest',
  'Tainted Pact', 'Vampiric Tutor', 'Worldly Tutor',
  "Bolas's Citadel", 'Field of the Dead', 'Griselbrand', "Jeska's Will", 'Mana Drain', 'Necropotence',
  'Rhystic Study', 'Seedborn Muse', 'Smothering Tithe', 'Sylvan Primordial', 'The One Ring',
  'Ad Nauseam', 'Displacer Kitten', "Thassa's Oracle", 'Underworld Breach',
]);

const pairs = [
  ['Rings of Brighthearth', 'Basalt Monolith', '4131-4235', 'Both on battlefield, Monolith untapped and two extra mana. Copy the untap and tap between resolutions for repeatable net colorless mana.'],
  ["Thassa's Oracle", 'Demonic Consultation', '742-1295', 'Empty the library before the Oracle trigger resolves.'],
  ["Thassa's Oracle", 'Tainted Pact', '1295-3093', 'Repeated names in the library can stop the exile sequence.'],
  ['Exquisite Blood', 'Sanguine Bond', '690-3966', 'Life gain or opposing life loss can start a drain loop.'],
  ['Exquisite Blood', 'Vito, Thorn of the Dusk Rose', '314-3966', 'Life gain or opposing life loss can start a drain loop.'],
  ['Heliod, Sun-Crowned', 'Walking Ballista', '1274-3693', 'Requires lifelink and enough counters to keep Ballista alive.'],
  ['Helm of Obedience', 'Rest in Peace', '3002-5065', 'The graveyard replacement can exile an opposing library.'],
];

export function knownPairs(entries: ManaEntry[]) {
  const names = new Set(entries.map(({ card }) => card.name.split(' // ')[0]));
  return pairs.filter(([a, b]) => names.has(a) && names.has(b)).map(([a, b, id, reason]) => ({
    cards: [a, b], reason, source: 'https://commanderspellbook.com/combo/' + id + '/',
  }));
}

const denialExamples = new Set(['Armageddon', 'Ruination', 'Sunder', 'Winter Orb', 'Blood Moon']);
const denialPatterns = [
  /\b(?:destroy|exile|return) all (?:nonbasic |basic )?lands\b(?! you control| from | in )/i,
  /\b(?:destroy|exile|return) all permanents\b(?! you control)/i,
  /\bnonbasic lands are mountains\b/i,
  /\blands (?:your opponents control )?(?:don['’]t|do not) untap\b/i,
  /\bplayers can['’]t untap more than one land\b/i,
];
const extraTurn = /\b(?:takes?|gets?) (?:an|one|two|three|x|\d+) extra turns?\b/i;

function evidence(entries: ManaEntry[], patterns: RegExp[], examples = new Set<string>()) {
  return entries.flatMap(({ card, quantity }) => {
    if (examples.has(card.name)) return [{ name: card.name, quantity, reason: 'Wizards example of mass land denial' }];
    const line = cardOracleText(card).split(/[.\n]/).find(sentence => patterns.some(pattern => pattern.test(sentence)));
    return line ? [{ name: card.name, quantity, reason: line.trim() }] : [];
  });
}

function total(rows: { quantity: number }[]) {
  return rows.reduce((sum, row) => sum + row.quantity, 0);
}

function bracketFloor(changers: number, fast: number, denial: boolean, combo: boolean, multipleTurns: boolean) {
  if (denial || changers > 6 || fast > 3) return 5;
  if (combo || multipleTurns || fast || changers > 3) return 4;
  return changers ? 3 : 1;
}

export function commanderBracket(entries: ManaEntry[], combos: ReturnType<typeof knownPairs>, provisional: boolean,
  setupTurns?: number, themeFirst?: boolean) {
  const game_changers = entries.flatMap(({ card, quantity }) => {
    const name = card.name.split(' // ')[0];
    return gameChangers.has(name) ? [{ name, quantity, permanent_fast_mana: fastMana.has(name) }] : [];
  });
  const fast = total(game_changers.filter(row => row.permanent_fast_mana));
  const mass_land_denial = evidence(entries, denialPatterns, denialExamples);
  const extra_turns = evidence(entries, [extraTurn]);
  const turns = total(extra_turns);
  const multipleTurns = turns > 1 || extra_turns.some(row => /(?:two|three|[2-9]) extra turns\b/i.test(row.reason));
  const floor = bracketFloor(total(game_changers), fast, !!mass_land_denial.length, !!combos.length, multipleTurns);
  const reasons = [
    total(game_changers) + ' Game Changers including ' + fast + ' permanent fast mana. Limits for brackets 1–2, 3 and 4 are 0/0, 3/0 and 6/3 respectively.',
    'Only detected signals are considered. Confirm intent, speed and table expectations separately from legality and strength.',
    'Combo coverage is limited to ' + pairs.length + ' known pairs. No match cannot rule out other combos. Check prerequisites, conditional turns and land effects.',
  ];
  if (floor === 1) reasons.push('Brackets 1 and 2 share restrictions. Theme and intended play decide between them.');
  if (mass_land_denial.length) reasons.push('Mass land denial suggests bracket 5.');
  if (combos.length) reasons.push('Intentional two-card combos suggest at least bracket 4.');
  if (turns) reasons.push('Planning multiple extra turns, including through recursion, suggests bracket 4 or higher. Multiple turns or effects are a proxy for intent.');
  // Approximate setup windows are conversation guides, separate from card restrictions.
  let pace = 2;
  if (setupTurns !== undefined) {
    if (setupTurns < 5) pace = 5;
    else if (setupTurns < 7) pace = 4;
    else if (setupTurns < 8) pace = 3;
    else if (setupTurns >= 9 && themeFirst) pace = 1;
    reasons.push('Estimated from ' + setupTurns + ' setup turns and the detected floor.');
  } else if (themeFirst) pace = 1;
  if (floor === 1 && setupTurns === undefined && themeFirst === undefined) {
    reasons.push('Battlecruiser is a starting point. Supply setup_turns and theme_first to refine it.');
  }
  const estimated = Math.max(floor, pace);
  const classification = { bracket: estimated, label: labels[estimated - 1] };
  return { classification, floor, label: labels[floor - 1], provisional, guidance, denial_guide: denialGuide, game_changers, mass_land_denial, extra_turns, combos, reasons };
}

export function formatBracket(bracket: ReturnType<typeof commanderBracket>) {
  const label = bracket.provisional ? 'provisional' : 'estimated';
  const estimate = bracket.classification;
  const lines = ['**Commander bracket (' + label + ') ' + estimate.bracket + ' ' + estimate.label + '**',
    '**Commander bracket floor (' + label + ') ' + bracket.floor + ' — ' + bracket.label + '**', ...bracket.reasons];
  for (const row of bracket.game_changers) {
    lines.push(row.quantity + 'x ' + row.name + ' — Game Changer' + (row.permanent_fast_mana ? ' (permanent fast mana)' : ''));
  }
  for (const row of bracket.mass_land_denial) lines.push('Land denial — ' + row.name + ' — ' + row.reason);
  for (const row of bracket.extra_turns) lines.push('Extra turns — ' + row.quantity + 'x ' + row.name + ' — ' + row.reason);
  for (const pair of bracket.combos) lines.push('[' + pair.cards.join(' + ') + '](' + pair.source + ') — ' + pair.reason);
  lines.push('[Wizards guidance, December 2026](' + guidance + ')');
  return lines.join('\n') + '\n\n';
}
