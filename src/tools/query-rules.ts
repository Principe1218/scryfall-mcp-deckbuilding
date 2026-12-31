import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { ValidationError } from '../types/mcp-types.js';
import { rulesOutput } from '../types/tool-outputs.js';
import { mcpLogger } from '../services/logger.js';
import { currentRequestSignal } from '../services/request-context.js';
import { validateCount } from '../utils/validators.js';

const RULES_PATH = fileURLToPath(new URL('../../mtgrules.txt', import.meta.url));
const MAX_QUERY_LENGTH = 2000;
const MAX_QUERY_TERMS = 32;
const EFFECTIVE_DATE_PATTERN = /^These rules are effective as of (.+)\.$/m;
const WORD_START_PATTERN = /^[\p{L}\p{M}\p{N}_]/u;

function ruleSearchTerms(query: string): string {
  let end = query.length;
  while (end > 0 && query[end - 1] === '?') end--;
  const question = query.slice(0, end).toLowerCase().trim();
  const subject = /^(?:what (?:does|do)|how (?:does|do)) (.+) (?:do|mean|work)$/.exec(question)?.[1]
    ?? question.replace(/^what (?:is|are) /, '');
  return subject.replace(/^rule (?=\d{3}\b)/, '').trim() || query;
}

interface RuleHit {
  lineNumber: number;
  line: string;
  context: string[];
  section: string;
}

function ruleMatcher(terms: string, exact: boolean, ruleNumber?: string) {
  if (exact) {
    const phrase = terms.toLowerCase();
    return (line: string) => line.toLowerCase().includes(phrase);
  }
  if (ruleNumber) {
    // Include lettered subrules of 702.9 without selecting 702.90.
    const number = ruleNumber.replace('.', String.raw`\.`);
    const suffix = /[a-z]$/.test(number) ? String.raw`\b` : String.raw`(?!\d)`;
    const pattern = new RegExp(String.raw`\b${number}${suffix}`, 'i');
    return (line: string) => pattern.test(line);
  }
  const words = [...new Set(terms.split(/\s+/).filter(Boolean))];
  const patterns = words.map(word => {
    const boundary = WORD_START_PATTERN.test(word) ? String.raw`(?<![\p{L}\p{M}\p{N}_])` : '';
    const literal = word.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    return new RegExp(boundary + literal, 'iu');
  });
  return (line: string) => patterns.every(pattern => pattern.test(line));
}

// The contents repeats chapter headings. Glossary lists can also look like rules.
class RulePosition {
  region = 'Introduction';
  private headings = 0;
  private chapter = '';
  private section = '';

  advance(line: string) {
    if (line === 'Contents') this.region = 'Contents';
    else if (this.region === 'Contents' && line === '1. Game Concepts') {
      this.headings++;
      if (this.headings === 2) this.region = 'Rules';
    } else if (this.region === 'Rules' && line === 'Glossary') this.region = 'Glossary';
    else if (this.region === 'Glossary' && line === 'Credits') this.region = 'Credits';

    if (this.region !== 'Rules') return;
    const heading = /^(\d{1,3})\.\s/.exec(line)?.[1];
    if (!heading) return;
    if (heading.length === 3) this.section = heading;
    else {
      this.chapter = heading;
      this.section = '';
    }
  }

  includes(section?: string) {
    return !section || (this.region === 'Rules' && (section === this.chapter || section === this.section));
  }

  label() {
    if (this.region !== 'Rules') return this.region;
    return this.section || this.chapter;
  }
}

function ruleHit(lines: string[], index: number, radius: number, section: string): RuleHit {
  const start = Math.max(0, index - radius);
  const context = lines.slice(start, index + radius + 1)
    .map((line, offset) => (start + offset === index ? '>>> ' : '    ') + line);
  return { lineNumber: index + 1, line: lines[index], context, section };
}

const RESULT_LIMIT = 10;

// Definitions and their subrules can appear after a full page of cross-references.
class RuleResults {
  readonly hits: RuleHit[] = [];
  private preferredCount = 0;

  constructor(private preferredNumber: string | undefined, private readonly subject?: string) {}

  private priority(line: string) {
    const prefix = /^(\d{3}(?:\.\d+[a-z]?)?)\.?\s/i.exec(line);
    if (!prefix) return;
    if (!this.preferredNumber && this.subject && line.slice(prefix[0].length).trimStart().toLowerCase() === this.subject) {
      this.preferredNumber = prefix[1];
    }
    const number = prefix[1].toLowerCase();
    if (number === this.preferredNumber) return 'definition';
    if (number.replace(/[a-z]$/, '') === this.preferredNumber) return 'subrule';
  }

  add(lines: string[], index: number, radius: number, position: RulePosition) {
    const priority = position.region === 'Rules' ? this.priority(lines[index]) : undefined;
    if (!priority && this.hits.length >= RESULT_LIMIT) return;
    if (priority === 'subrule' && this.preferredCount >= RESULT_LIMIT) return;
    const hit = ruleHit(lines, index, radius, position.label());
    if (!priority) {
      this.hits.push(hit);
      return;
    }
    this.hits.splice(priority === 'definition' ? 0 : this.preferredCount, 0, hit);
    this.preferredCount++;
    if (this.hits.length > RESULT_LIMIT) this.hits.pop();
  }
}

/**
 * MCP Tool for searching Magic: The Gathering comprehensive rules
 */
export class QueryRulesTool {
  readonly name = 'query_rules';
  readonly outputSchema = rulesOutput;
  readonly description = 'Search Magic: The Gathering comprehensive rules for specific interactions and rule clarifications';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        maxLength: MAX_QUERY_LENGTH,
        description: 'Search term or rules question'
      },
      section: {
        type: 'string',
        description: 'Specific rule section (e.g., "7" for Additional Rules)',
        pattern: String.raw`^[1-9]\d*$`
      },
      context_lines: {
        type: 'integer',
        default: 3,
        minimum: 1,
        maximum: 10,
        description: 'Lines of context around matches'
      },
      exact_match: {
        type: 'boolean',
        default: false,
        description: 'Require exact phrase matching'
      }
    },
    required: ['query']
  };

  private rulesContent: string | null = null;
  private rulesLines: string[] = [];
  private rulesEffectiveDate: string | null = null;

  constructor() {
    this.loadRulesFile();
  }

  private isValidParams(
    value: unknown
  ): value is {
    query: string;
    section?: string;
    context_lines?: number;
    exact_match?: boolean;
  } {
    return !!value && typeof value === 'object';
  }

  /**
   * Load the MTG rules file into memory
   */
  private loadRulesFile(): void {
    try {
      this.rulesContent = readFileSync(RULES_PATH, 'utf-8');
      this.rulesLines = this.rulesContent.split('\n');
      this.rulesEffectiveDate = EFFECTIVE_DATE_PATTERN.exec(this.rulesContent)?.[1] ?? null;
    } catch (error) {
      mcpLogger.warn({ operation: 'rules_load', error }, 'Could not load MTG rules file');
      this.rulesContent = null;
      this.rulesLines = [];
      this.rulesEffectiveDate = null;
    }
  }

  /**
   * Validate parameters using Zod-like validation
   */
  private validateParams(args: unknown): {
    query: string;
    section?: string;
    context_lines: number;
    exact_match: boolean;
  } {
    if (!args || typeof args !== 'object') {
      throw new ValidationError('Invalid parameters');
    }

    if (!this.isValidParams(args)) {
      throw new ValidationError('Invalid parameters');
    }

    const params = args;

    if (!params.query || typeof params.query !== 'string' || params.query.trim().length === 0) {
      throw new ValidationError('Query is required and must be a non-empty string');
    }

    if (params.query.length > MAX_QUERY_LENGTH) {
      throw new ValidationError(`Query cannot exceed ${MAX_QUERY_LENGTH} characters`);
    }
    if (new Set(params.query.toLowerCase().trim().split(/\s+/)).size > MAX_QUERY_TERMS) {
      throw new ValidationError(`Query cannot exceed ${MAX_QUERY_TERMS} distinct words`);
    }

    if (params.section !== undefined && (typeof params.section !== 'string' || !/^[1-9]\d*$/.test(params.section))) {
      throw new ValidationError('Section must be a positive number as string');
    }

    const contextLines = validateCount(params.context_lines, 'Context lines', this.inputSchema.properties.context_lines);

    const { exact_match: exactMatch = this.inputSchema.properties.exact_match.default } = params;
    if (typeof exactMatch !== 'boolean') {
      throw new ValidationError('Exact match must be a boolean');
    }

    return {
      query: params.query.trim(),
      section: params.section,
      context_lines: contextLines,
      exact_match: exactMatch
    };
  }

  /**
   * Search for rules matching the query
   */
  private async searchRules(params: {
    query: string;
    section?: string;
    context_lines: number;
    exact_match: boolean;
  }): Promise<{ results: RuleHit[]; totalMatches: number }> {
    const terms = params.exact_match ? params.query : ruleSearchTerms(params.query);
    const ruleNumber = /^(\d{3}(?:\.\d+[a-z]?)?)\.?$/i.exec(terms)?.[1].toLowerCase();
    const matches = ruleMatcher(terms, params.exact_match, ruleNumber);
    const results = new RuleResults(ruleNumber, params.exact_match ? undefined : terms);
    const position = new RulePosition();
    let totalMatches = 0;
    for (let i = 0; i < this.rulesLines.length; i++) {
      if (i % 256 === 0) {
        await yieldToEventLoop();
        currentRequestSignal()?.throwIfAborted();
      }
      const line = this.rulesLines[i];
      position.advance(line);
      if (!position.includes(params.section) || !matches(line)) continue;
      totalMatches++;
      results.add(this.rulesLines, i, params.context_lines, position);
    }
    return { results: results.hits, totalMatches };
  }

  async execute(args: unknown) {
    try {
      // Check if rules file is available
      if (!this.rulesContent) {
        return {
          content: [
            {
              type: 'text',
              text: 'MTG rules file is not available. Please ensure mtgrules.txt is present in the project root.'
            }
          ],
          isError: true
        };
      }

      // Validate parameters
      const params = this.validateParams(args);

      // Search for matching rules
      const { results, totalMatches } = await this.searchRules(params);
      const structuredContent = {
        query: params.query, total_matches: totalMatches, effective_date: this.rulesEffectiveDate,
        results: results.map(({ lineNumber, ...hit }) => ({ line_number: lineNumber, ...hit })),
      };

      // Handle no results
      if (results.length === 0) {
        let message = `No rules found matching "${params.query}"`;
        if (params.section) {
          message += ` in section ${params.section}`;
        }
        message += '. Try adjusting your search terms or removing section filters.';

        return {
          structuredContent,
          content: [
            {
              type: 'text',
              text: message + this.formatCorpusMetadata()
            }
          ]
        };
      }

      // Format results
      let responseText = `Found ${totalMatches} rule${totalMatches === 1 ? '' : 's'} matching "${params.query}"`;
      if (params.section) {
        responseText += ` in section ${params.section}`;
      }
      responseText += ':\n\n';

      for (const result of results) {
        responseText += `**Section ${result.section}, Line ${result.lineNumber}:**\n`;
        responseText += result.context.join('\n') + '\n\n';
      }

      if (totalMatches > results.length) {
        responseText += `... and ${totalMatches - results.length} more results. Refine your search for more specific results.\n`;
      }

      return {
        structuredContent,
        content: [
          {
            type: 'text',
            text: responseText.trimEnd() + this.formatCorpusMetadata()
          }
        ]
      };

    } catch (error) {
      // Handle validation errors
      if (error instanceof ValidationError) {
        return {
          content: [
            {
              type: 'text',
              text: `Validation error: ${error.message}`
            }
          ],
          isError: true
        };
      }

      // Generic error handling
      return {
        content: [
          {
            type: 'text',
            text: `Unexpected error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`
          }
        ],
        isError: true
      };
    }
  }

  private formatCorpusMetadata(): string {
    return this.rulesEffectiveDate
      ? `\n\n**Rules corpus effective:** ${this.rulesEffectiveDate}`
      : '';
  }
}
