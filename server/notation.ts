import type { Button, Direction, InputFrame, ParsedToken } from '../shared/types.js';

const VALID_DIRECTIONS = new Set<Direction>([
  'n',
  'f',
  'b',
  'd',
  'u',
  'df',
  'db',
  'uf',
  'ub',
]);

const VALID_BUTTONS = new Set<Button>(['1', '2', '3', '4']);

/**
 * Parses standard Tekken notation strings like:
 * - "2,1"
 * - "f,f+2"
 * - "d+3+4"
 * - "f,n,d,df+2"
 * - "uf+4, b+2,1"
 * - "df+1,df+2"
 * - "ws+4"
 */
export function parseTekkenNotation(notation: string): ParsedToken[] {
  const cleaned = notation
    .replace(/\(CH\)/gi, '')
    .replace(/>/g, ',')
    .replace(/~/g, ',')
    .replace(/:/g, ',')
    .replace(/\bqcf\+/gi, 'd,df,f+')
    .replace(/\bqcb\+/gi, 'd,db,b+')
    .replace(/\bqcf\b/gi, 'd,df,f')
    .replace(/\bqcb\b/gi, 'd,db,b')
    .replace(/d\/f/gi, 'df')
    .replace(/d\/b/gi, 'db')
    .replace(/u\/f/gi, 'uf')
    .replace(/u\/b/gi, 'ub')
    .trim();

  const rawParts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const tokens: ParsedToken[] = [];

  for (const part of rawParts) {
    const lower = part.toLowerCase();

    if (lower === 'n') {
      tokens.push({
        raw: part,
        direction: 'n',
        buttons: [],
        isNeutral: true,
        display: 'n',
      });
      continue;
    }

    // Handle ws+X or fc+X prefixes gracefully
    let isWhileStanding = false;
    let body = lower;
    if (body.startsWith('ws+')) {
      isWhileStanding = true;
      body = body.slice(3);
    } else if (body.startsWith('fc+')) {
      body = body.slice(3);
    }

    const pieces = body.split('+').map((s) => s.trim()).filter(Boolean);
    let direction: Direction | null = null;
    const buttons: Button[] = [];

    for (const piece of pieces) {
      if (VALID_DIRECTIONS.has(piece as Direction)) {
        direction = piece as Direction;
      } else if (VALID_BUTTONS.has(piece as Button)) {
        buttons.push(piece as Button);
      } else {
        // Handle compact forms like "12" or "34" if ever present
        for (const ch of piece) {
          if (VALID_BUTTONS.has(ch as Button)) {
            buttons.push(ch as Button);
          }
        }
      }
    }

    buttons.sort();

    tokens.push({
      raw: part,
      direction,
      buttons,
      isWhileStanding,
      display: part,
    });
  }

  return tokens;
}

export interface TokenMatchResult {
  matched: boolean;
  reason?: string;
}

/**
 * Checks whether an incoming InputFrame satisfies the expected ParsedToken.
 */
export function matchesToken(frame: InputFrame, token: ParsedToken): TokenMatchResult {
  if (token.isNeutral) {
    if (frame.direction === 'n' && frame.buttons.length === 0) {
      return { matched: true };
    }
    return { matched: false };
  }

  // Direction-only token (like the first "f" in "f,f+2" or "d" in "f,n,d,df+2")
  if (token.direction && token.buttons.length === 0) {
    if (frame.direction === token.direction) {
      return { matched: true };
    }
    return { matched: false };
  }

  // Button-only token (like "1" in "2,1"): accept regardless of slight neutral/direction drift unless strictly mismatched
  if (!token.direction && token.buttons.length > 0) {
    const hasAll = token.buttons.every((b) => frame.buttons.includes(b));
    const exactCount = frame.buttons.length === token.buttons.length;
    if (hasAll && exactCount) {
      return { matched: true };
    }
    if (frame.buttons.length > 0) {
      return {
        matched: false,
        reason: `Pressed ${frame.buttons.join('+')} instead of ${token.display}`,
      };
    }
    return { matched: false };
  }

  // Direction + Button token (like "df+2" or "d+3+4")
  if (token.direction && token.buttons.length > 0) {
    const dirOk = frame.direction === token.direction;
    const btnsOk =
      token.buttons.every((b) => frame.buttons.includes(b)) &&
      frame.buttons.length === token.buttons.length;

    if (dirOk && btnsOk) {
      return { matched: true };
    }

    // Only produce diagnostic when the user actually pressed a button
    if (frame.buttons.length > 0) {
      if (!dirOk && btnsOk) {
        return {
          matched: false,
          reason: `Pressed ${frame.direction === 'n' ? 'neutral' : frame.direction}+${frame.buttons.join('+')} instead of ${token.display} (check your direction!).`,
        };
      }
      if (dirOk && !btnsOk) {
        return {
          matched: false,
          reason: `Direction ${token.direction} was right, but pressed ${frame.buttons.join('+')} instead of ${token.buttons.join('+')}.`,
        };
      }
      return {
        matched: false,
        reason: `Got ${frame.direction === 'n' ? '' : frame.direction + '+'}${frame.buttons.join('+')} instead of ${token.display}.`,
      };
    }
  }

  return { matched: false };
}

export function formatInputFrame(frame: InputFrame): string {
  const dirPart = frame.direction === 'n' ? '' : frame.direction;
  const btnPart = frame.buttons.join('+');
  if (dirPart && btnPart) return `${dirPart}+${btnPart}`;
  if (dirPart) return dirPart;
  if (btnPart) return btnPart;
  return 'n';
}
